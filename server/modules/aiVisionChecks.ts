import crypto from 'node:crypto';
import type {
  AiVisualTamperingReview,
  BoundingBox,
  DocumentType,
  FaceVerificationResult,
  OcrFields,
} from '../../shared/types.ts';
import {
  runStructuredVisionInteraction,
  type VisionImageInput,
} from '../utils/geminiClient.ts';

function sanitizeBbox(raw?: {
  present?: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}): BoundingBox | null {
  if (!raw || !raw.present) return null;
  let x = Number(raw.x ?? 0);
  let y = Number(raw.y ?? 0);
  let width = Number(raw.width ?? 0);
  let height = Number(raw.height ?? 0);
  if (x > 1.5 || y > 1.5 || width > 1.5 || height > 1.5) {
    x /= 1000;
    y /= 1000;
    width /= 1000;
    height /= 1000;
  }
  x = Math.max(0, Math.min(0.95, x));
  y = Math.max(0, Math.min(0.95, y));
  width = Math.max(0, Math.min(1 - x, width));
  height = Math.max(0, Math.min(1 - y, height));
  if (width < 0.05 || height < 0.06) return null;
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(width.toFixed(4)),
    height: Number(height.toFixed(4)),
  };
}

interface RawFaceBlock {
  document_faces_detected: number;
  reference_faces_detected: number;
  document_face_quality: FaceVerificationResult['document_face_quality'];
  reference_face_quality: FaceVerificationResult['reference_face_quality'];
  reliable_comparison: boolean;
  similarity_score: number;
  comparison_notes: string;
  quality_warnings: string[];
}

function mapRawFaceResult(raw: RawFaceBlock, matchThreshold: number): FaceVerificationResult {
  const warnings = [...(raw.quality_warnings ?? [])];
  if (raw.document_faces_detected === 0) {
    warnings.push('No face detected on the identity document.');
  } else if (raw.document_faces_detected > 1) {
    warnings.push(`Multiple faces (${raw.document_faces_detected}) detected in the document image.`);
  }
  if (raw.reference_faces_detected === 0) {
    warnings.push('No face detected in the reference photograph.');
  } else if (raw.reference_faces_detected > 1) {
    warnings.push(`Multiple faces (${raw.reference_faces_detected}) detected in the reference photograph.`);
  }

  const cannotCompare =
    !raw.reliable_comparison ||
    raw.document_faces_detected !== 1 ||
    raw.reference_faces_detected !== 1 ||
    raw.document_face_quality === 'Missing' ||
    raw.reference_face_quality === 'Missing';

  const score = cannotCompare
    ? null
    : Math.max(0, Math.min(100, Math.round(raw.similarity_score)));

  let status: FaceVerificationResult['status'] = 'Inconclusive';
  if (score !== null) {
    status = score >= matchThreshold ? 'Match' : 'No Match';
  }

  return {
    status,
    similarity_score: score,
    document_faces_detected: raw.document_faces_detected,
    reference_faces_detected: raw.reference_faces_detected,
    document_face_quality: raw.document_face_quality,
    reference_face_quality: raw.reference_face_quality,
    comparison_notes: raw.comparison_notes?.trim() || 'Comparison completed.',
    quality_warnings: Array.from(new Set(warnings)),
    disclaimer:
      'Similarity scores are AI-assisted estimates and must not be treated as absolute proof of identity or sole grounds for denial.',
  };
}

const FACE_SCHEMA_BLOCK: Record<string, unknown> = {
  type: 'object',
  properties: {
    document_faces_detected: { type: 'integer', minimum: 0, maximum: 10 },
    reference_faces_detected: { type: 'integer', minimum: 0, maximum: 10 },
    document_face_quality: { type: 'string', enum: ['Good', 'Fair', 'Poor', 'Missing'] },
    reference_face_quality: { type: 'string', enum: ['Good', 'Fair', 'Poor', 'Missing'] },
    reliable_comparison: { type: 'boolean' },
    similarity_score: { type: 'integer', minimum: 0, maximum: 100 },
    comparison_notes: { type: 'string' },
    quality_warnings: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'document_faces_detected',
    'reference_faces_detected',
    'document_face_quality',
    'reference_face_quality',
    'reliable_comparison',
    'similarity_score',
    'comparison_notes',
    'quality_warnings',
  ],
};

export interface CombinedGeminiParams {
  normalizedDocBuffer: Buffer;
  elaVisionBuffer: Buffer;
  referenceFaceBuffer: Buffer | null;
  photoCompareBuffer: Buffer | null;
  documentType: DocumentType;
  isSyntheticSpecimen: boolean;
  matchThreshold: number;
  needsOcrAssist: boolean;
}

export interface CombinedGeminiOutput {
  aiVisualReview: AiVisualTamperingReview;
  portraitBbox: BoundingBox | null;
  faceResult: FaceVerificationResult;
  photoCompareResult: FaceVerificationResult | null;
  ocrAssistFields: Partial<OcrFields> | null;
  fromCache: boolean;
}

/**
 * Consolidates all Gemini-dependent visual tasks (AI tampering review, portrait bbox,
 * optional face verification, optional secondary photo comparison, and optional OCR fallback
 * ONLY when local Tesseract OCR was low-confidence/incomplete) into ONE single API request.
 */
export async function runCombinedGeminiAnalysis(
  params: CombinedGeminiParams
): Promise<CombinedGeminiOutput> {
  const images: VisionImageInput[] = [
    { mimeType: 'image/jpeg', buffer: params.normalizedDocBuffer },
    { mimeType: 'image/jpeg', buffer: params.elaVisionBuffer },
  ];

  const imageDescriptions = [
    'Image 1: Normalized identity document.',
    'Image 2: Error Level Analysis (ELA) heatmap of the document (brighter amber/crimson = elevated local recompression error).',
  ];

  let refIdx = -1;
  if (params.referenceFaceBuffer) {
    images.push({ mimeType: 'image/jpeg', buffer: params.referenceFaceBuffer });
    refIdx = images.length;
    imageDescriptions.push(`Image ${refIdx}: Separately supplied reference face photograph of the traveler.`);
  }

  let cmpIdx = -1;
  if (params.photoCompareBuffer) {
    images.push({ mimeType: 'image/jpeg', buffer: params.photoCompareBuffer });
    cmpIdx = images.length;
    imageDescriptions.push(`Image ${cmpIdx}: Secondary archive photograph for photo-replacement comparison.`);
  }

  // Deterministic input fingerprint for short-lived response caching (prevents duplicate calls on re-runs)
  const hasher = crypto.createHash('sha256');
  hasher.update(
    `v2|${params.documentType}|${params.isSyntheticSpecimen}|${params.needsOcrAssist}|`
  );
  for (const img of images) {
    hasher.update(img.buffer);
  }
  const cacheKey = hasher.digest('hex');

  const properties: Record<string, unknown> = {
    ai_visual_review: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['No Anomaly', 'Warning', 'Suspicious'] },
        summary: { type: 'string' },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              category: {
                type: 'string',
                enum: ['Photo Replacement', 'Text Manipulation', 'Stamp Appearance', 'Layout & Alignment'],
              },
              severity: { type: 'string', enum: ['Low', 'Medium', 'High'] },
              observation: { type: 'string' },
            },
            required: ['category', 'severity', 'observation'],
          },
        },
      },
      required: ['status', 'summary', 'findings'],
    },
    portrait_bbox: {
      type: 'object',
      properties: {
        present: { type: 'boolean' },
        x: { type: 'number' },
        y: { type: 'number' },
        width: { type: 'number' },
        height: { type: 'number' },
      },
      required: ['present', 'x', 'y', 'width', 'height'],
    },
  };
  const required = ['ai_visual_review', 'portrait_bbox'];

  if (refIdx > 0) {
    properties.face_verification = FACE_SCHEMA_BLOCK;
    required.push('face_verification');
  }
  if (cmpIdx > 0) {
    properties.photo_compare = FACE_SCHEMA_BLOCK;
    required.push('photo_compare');
  }
  if (params.needsOcrAssist) {
    properties.ocr_assist = {
      type: 'object',
      properties: {
        full_name: { type: 'string' },
        document_number: { type: 'string' },
        nationality: { type: 'string' },
        issuing_country: { type: 'string' },
        date_of_birth: { type: 'string' },
        gender: { type: 'string' },
        issue_date: { type: 'string' },
        expiry_date: { type: 'string' },
        visa_number: { type: 'string' },
        visa_type: { type: 'string' },
        entry_info: { type: 'string' },
        stay_duration: { type: 'string' },
        issuing_authority: { type: 'string' },
        document_class: { type: 'string' },
        mrz_line_1: { type: 'string' },
        mrz_line_2: { type: 'string' },
      },
      required: [
        'full_name',
        'document_number',
        'nationality',
        'issuing_country',
        'date_of_birth',
        'gender',
        'issue_date',
        'expiry_date',
        'visa_number',
        'visa_type',
        'entry_info',
        'stay_duration',
        'issuing_authority',
        'document_class',
        'mrz_line_1',
        'mrz_line_2',
      ],
    };
    required.push('ocr_assist');
  }

  const instructions: string[] = [
    'You are an assistive multimodal screening module inside an educational document verification prototype. Complete ALL requested JSON sections in one concise, factual response.',
    '1. ai_visual_review: Inspect Image 1 (document) and Image 2 (ELA heatmap). Check for pasted/mismatched text patches, inconsistent font weight/baseline/background boxes, abrupt mismatched lighting/borders around the portrait, overlaid stamps with mismatched artifacts, or printed-vs-MRZ mismatches.',
    params.isSyntheticSpecimen
      ? 'This is a fictional SYNTHETIC SPECIMEN for testing. Do NOT flag the "SPECIMEN" label or fictional country name as tampering; evaluate only genuine visual alteration signs.'
      : 'If the document reads SPECIMEN or SAMPLE, note it objectively without claiming definitive forgery.',
    'Be conservative and factual. Do NOT fabricate findings on clean uniform documents; return status="No Anomaly" and findings=[] when no editing signs exist. Phrase observations cautiously.',
    '2. portrait_bbox: Return normalized [0.0, 1.0] coordinates (x, y, width, height) for the holder portrait photo on Image 1 (or present=false if none).',
  ];

  if (refIdx > 0 || cmpIdx > 0) {
    instructions.push(
      '3. Face comparison (face_verification and/or photo_compare): Count primary visible faces on Image 1 and the target reference photo (ignore tiny watermark ghosts). Rate quality (Good/Fair/Poor/Missing). If either image has 0 faces, >1 primary face, or Poor quality, set reliable_comparison=false. Otherwise compare stable facial structure (tolerating minor lighting/crop/angle shifts) and return similarity_score 0-100 (85-99 clearly same person; 0-35 clearly different; 40-70 uncertain). Never fabricate a match between different people.'
    );
  }

  if (params.needsOcrAssist) {
    instructions.push(
      '4. ocr_assist: Local offline OCR had low confidence or missing fields. Transcribe ONLY clearly legible text from Image 1 into the fields (empty string "" if blank/illegible). Format dates as YYYY-MM-DD. Keep literal printed dates separate from literal MRZ lines without fixing discrepancies.'
    );
  }

  const promptParts = [
    `Document type: ${params.documentType}.`,
    ...imageDescriptions,
    refIdx > 0 ? `For face_verification, compare Image 1's portrait against Image ${refIdx}.` : '',
    cmpIdx > 0 ? `For photo_compare, compare Image 1's portrait against Image ${cmpIdx}.` : '',
    params.needsOcrAssist ? 'Also fill ocr_assist with legible fields from Image 1.' : '',
    'Keep summaries to 1-2 sentences.',
  ].filter(Boolean);

  interface RawCombined {
    ai_visual_review: {
      status: 'No Anomaly' | 'Warning' | 'Suspicious';
      summary: string;
      findings: AiVisualTamperingReview['findings'];
    };
    portrait_bbox?: {
      present: boolean;
      x: number;
      y: number;
      width: number;
      height: number;
    };
    face_verification?: RawFaceBlock;
    photo_compare?: RawFaceBlock;
    ocr_assist?: Partial<OcrFields>;
  }

  const { data: raw, fromCache } = await runStructuredVisionInteraction<RawCombined>({
    images,
    prompt: promptParts.join(' '),
    systemInstruction: instructions.join(' '),
    schema: { type: 'object', properties, required },
    thinkingLevel: 'low',
    cacheKey,
  });

  const aiVisualReview: AiVisualTamperingReview = {
    status: raw.ai_visual_review.status,
    summary: raw.ai_visual_review.summary?.trim() || 'Visual inspection completed.',
    findings: Array.isArray(raw.ai_visual_review.findings)
      ? raw.ai_visual_review.findings.slice(0, 6)
      : [],
    disclaimer:
      'Assistive AI visual observation only — not a verified forensic model prediction or legal proof of alteration.',
    from_cache: fromCache,
  };

  const faceResult =
    refIdx > 0 && raw.face_verification
      ? mapRawFaceResult(raw.face_verification, params.matchThreshold)
      : createNotRunFaceResult();

  const photoCompareResult =
    cmpIdx > 0 && raw.photo_compare
      ? mapRawFaceResult(raw.photo_compare, params.matchThreshold)
      : null;

  return {
    aiVisualReview,
    portraitBbox: sanitizeBbox(raw.portrait_bbox),
    faceResult,
    photoCompareResult,
    ocrAssistFields: params.needsOcrAssist && raw.ocr_assist ? raw.ocr_assist : null,
    fromCache,
  };
}

export function createNotRunFaceResult(): FaceVerificationResult {
  return {
    status: 'Not Run',
    similarity_score: null,
    document_faces_detected: 0,
    reference_faces_detected: 0,
    document_face_quality: 'Missing',
    reference_face_quality: 'Missing',
    comparison_notes: 'No reference face photograph was provided for this screening.',
    quality_warnings: [],
    disclaimer:
      'Upload a reference photograph to run face verification. Absence of a reference photo is recorded as incomplete evidence, not fraud.',
  };
}

export function createUnavailableFaceResult(
  reason: string
): FaceVerificationResult {
  return {
    status: 'Unavailable',
    similarity_score: null,
    document_faces_detected: 0,
    reference_faces_detected: 0,
    document_face_quality: 'Missing',
    reference_face_quality: 'Missing',
    comparison_notes:
      'Gemini-based face verification is temporarily unavailable, and no local biometric embedding model is installed in this runtime. Compare the portraits visually or retry once Gemini is available.',
    quality_warnings: [reason],
    disclaimer:
      'No similarity score was fabricated. Missing AI verification adds 0 risk points and is not treated as proof of fraud.',
    unavailable_reason: reason,
  };
}

export function createSkippedFaceResult(): FaceVerificationResult {
  return {
    status: 'Not Run',
    similarity_score: null,
    document_faces_detected: 0,
    reference_faces_detected: 0,
    document_face_quality: 'Missing',
    reference_face_quality: 'Missing',
    comparison_notes:
      'Gemini AI analysis was disabled for this screening, so automated face comparison was skipped. Compare the displayed portraits manually or re-run with AI enabled.',
    quality_warnings: [],
    disclaimer:
      'Skipped AI checks add 0 risk points and are not treated as proof of fraud.',
  };
}

export function createUnavailableAiVisualReview(
  reason: string,
  retryAfterSeconds: number | null
): AiVisualTamperingReview {
  return {
    status: 'Unavailable',
    findings: [],
    summary:
      'Gemini-based visual tampering review is temporarily unavailable. Deterministic Error Level Analysis (ELA), noise/sharpness metrics, and EXIF metadata checks completed locally above.',
    disclaimer:
      'No AI visual output was simulated. Unavailable AI review adds 0 risk points.',
    unavailable_reason: reason,
    retry_after_seconds: retryAfterSeconds,
  };
}

export function createSkippedAiVisualReview(): AiVisualTamperingReview {
  return {
    status: 'Skipped',
    findings: [],
    summary:
      'Gemini AI visual review was turned off for this screening (0 Gemini API calls used). Local ELA forensics, stamp segmentation, and EXIF metadata analysis completed normally.',
    disclaimer:
      'Skipped AI visual review adds 0 risk points.',
  };
}
