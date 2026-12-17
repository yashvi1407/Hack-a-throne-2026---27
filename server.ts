import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import sharp from 'sharp';
import {
  DEFAULT_SCREENING_CONFIG,
  DOCUMENT_TYPES,
  REVIEW_STATUSES,
  SPECIMEN_CATALOG,
  type AiAvailabilityStatus,
  type AiVisualTamperingReview,
  type DocumentType,
  type FaceVerificationResult,
  type HeuristicForensics,
  type MetadataFindings,
  type OcrExtractionResult,
  type OcrFields,
  type PassportRulePreset,
  type ReviewStatus,
  type RiskLevel,
  type ScreeningConfig,
  type ScreeningRecord,
  type TamperingDetectionResult,
} from './shared/types.ts';
import {
  deleteScreeningRecord,
  generateNextScreeningId,
  getDashboardStats,
  getScreeningById,
  getScreeningConfig,
  initDatabase,
  insertScreeningRecord,
  listScreenings,
  maskDocumentReference,
  saveScreeningConfig,
  updateScreeningAiResults,
  updateScreeningRevalidation,
  updateScreeningReview,
} from './server/database/db.ts';
import { validateDocument } from './server/modules/documentValidation.ts';
import {
  analyzeImageMetadata,
  applyPortraitBoundaryCheck,
  runHeuristicForensics,
} from './server/modules/imageForensics.ts';
import { expectedFieldKeys, extractDocumentOcr } from './server/modules/ocrExtraction.ts';
import {
  createNotRunFaceResult,
  createSkippedAiVisualReview,
  createSkippedFaceResult,
  createUnavailableAiVisualReview,
  createUnavailableFaceResult,
  runCombinedGeminiAnalysis,
} from './server/modules/aiVisionChecks.ts';
import { computeRiskAssessment } from './server/modules/riskAssessment.ts';
import { GeminiServiceError, getGeminiStatus } from './server/utils/geminiClient.ts';
import {
  cropPortraitRegion,
  ImageValidationError,
  MAX_UPLOAD_BYTES,
  normalizeFaceImage,
  preprocessForOcr,
  validateUploadedImage,
} from './server/utils/imageProcessing.ts';
import {
  deleteEphemeralPreviews,
  getEphemeralPreviews,
  setEphemeralPreviews,
} from './server/utils/ephemeralStore.ts';
import { generateScreeningPdf } from './server/utils/reportGenerator.ts';
import { getSpecimenAsset, type SpecimenAssetKey } from './server/utils/specimenGenerator.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const SCREENING_ID_REGEX = /^SCR-\d{4,6}$/;
const RISK_LEVEL_SET = new Set<RiskLevel>(['Low', 'Medium', 'High']);
const DOC_TYPE_SET = new Set<string>(DOCUMENT_TYPES);
const REVIEW_STATUS_SET = new Set<string>(REVIEW_STATUSES);
const PASSPORT_PRESET_SET = new Set<PassportRulePreset>([
  'icao_standard',
  'alphanumeric_6_12',
  'synthetic_allowed',
  'numeric_8_10',
]);
const ALLOWED_SPECIMEN_ASSETS = new Set<SpecimenAssetKey>([
  'valid_passport_doc',
  'valid_passport_face',
  'valid_visa_doc',
  'tampered_passport_doc',
  'tampered_passport_face',
  'expired_licence_doc',
]);

function computeAiAvailability(
  record: ScreeningRecord,
  geminiCallsUsed = 0
): AiAvailabilityStatus {
  const aiRev = record.tampering_detection.ai_visual_review;
  const face = record.face_verification;
  if (aiRev.status === 'Unavailable' || face.status === 'Unavailable') {
    const live = getGeminiStatus();
    const retryAfter = live.in_cooldown
      ? live.retry_after_seconds
      : aiRev.retry_after_seconds ?? null;
    const message =
      aiRev.unavailable_reason ??
      face.unavailable_reason ??
      live.reason ??
      'Gemini-based features are temporarily unavailable. Local OCR, validation, and image forensics remain active.';
    return {
      status: 'unavailable',
      message,
      retry_after_seconds: retryAfter,
      gemini_calls_used: 0,
    };
  }
  if (aiRev.status === 'Skipped') {
    return {
      status: 'skipped',
      message: 'Gemini AI analysis was disabled for this screening (0 Gemini API calls used).',
      retry_after_seconds: null,
      gemini_calls_used: 0,
    };
  }
  if (aiRev.from_cache) {
    return {
      status: 'cached',
      message: null,
      retry_after_seconds: null,
      gemini_calls_used: 0,
    };
  }
  return {
    status: 'ok',
    message: null,
    retry_after_seconds: null,
    gemini_calls_used: geminiCallsUsed,
  };
}

function attachPreviewFlags(
  record: ScreeningRecord,
  geminiCallsUsed?: number
): ScreeningRecord {
  const bundle = getEphemeralPreviews(record.screening_id);
  return {
    ...record,
    has_session_previews: Boolean(bundle),
    has_ela_preview: Boolean(bundle?.elaPng),
    has_preprocessed_preview: Boolean(bundle?.preprocessedPng),
    has_portrait_crop: Boolean(bundle?.portraitCropJpeg),
    has_reference_preview: Boolean(bundle?.referenceFaceJpeg),
    ai_availability: computeAiAvailability(
      record,
      geminiCallsUsed ?? record.ai_availability?.gemini_calls_used ?? 0
    ),
  };
}

function mergeOcrAssist(
  ocr: OcrExtractionResult,
  assist: Partial<OcrFields> | null,
  documentType: DocumentType
): OcrExtractionResult {
  if (!assist || ocr.manually_edited) return ocr;
  const mergedFields: OcrFields = { ...ocr.fields };
  const wasUnreadable = ocr.status === 'Unreadable';
  let filledCount = 0;

  for (const key of Object.keys(mergedFields) as Array<keyof OcrFields>) {
    const candidate = typeof assist[key] === 'string' ? assist[key].trim().slice(0, 120) : '';
    if (!candidate) continue;
    // Only fill blank fields (or recover from completely unreadable local OCR) so printed-vs-MRZ discrepancies remain intact
    if (!mergedFields[key].trim() || wasUnreadable) {
      if (mergedFields[key] !== candidate) {
        mergedFields[key] = candidate;
        filledCount += 1;
      }
    }
  }

  if (filledCount === 0) return ocr;

  const missingFields = expectedFieldKeys(documentType)
    .filter((item) => !mergedFields[item.key].trim())
    .map((item) => item.label);
  const status: OcrExtractionResult['status'] =
    missingFields.length === 0 ? 'Success' : 'Partial';

  return {
    ...ocr,
    engine: 'Local Tesseract OCR + Gemini Assist',
    status,
    fields: mergedFields,
    missing_fields: missingFields,
    readability_notes: `Local Tesseract OCR completed (${ocr.confidence}% confidence); Gemini filled ${filledCount} blank or illegible field(s) within the single AI request.`,
    preprocessing_applied: [
      ...ocr.preprocessing_applied,
      'Gemini supplemental OCR assist (blank/illegible fields only)',
    ],
  };
}

function buildTamperingResult(params: {
  heuristics: HeuristicForensics;
  metadata: MetadataFindings;
  aiVisualReview: AiVisualTamperingReview;
  photoCompareResult: FaceVerificationResult | null;
}): TamperingDetectionResult {
  const { heuristics, metadata, aiVisualReview, photoCompareResult } = params;

  if (photoCompareResult) {
    heuristics.photo_reference_comparison = {
      provided: true,
      outcome: photoCompareResult.status === 'Not Run' ? 'Not Provided' : photoCompareResult.status,
      similarity_score: photoCompareResult.similarity_score,
      notes: photoCompareResult.comparison_notes,
    };
  }

  const findings: string[] = [];
  if (metadata.editing_software_detected) {
    findings.push(`Metadata software tag indicates editing tool: ${metadata.software}`);
  }
  if (heuristics.text_manipulation_status === 'Warning') {
    findings.push(
      `Heuristic ELA highlighted ${heuristics.suspicious_regions.filter((r) => r.source === 'Heuristic ELA').length} localized recompression hotspot(s).`
    );
  }
  if (heuristics.photo_replacement_status === 'Warning') {
    findings.push('Heuristic portrait boundary or ELA anomaly warrants photo-replacement inspection.');
  }
  if (heuristics.stamp_check_status === 'Warning') {
    findings.push('Heuristic stamp check flagged vivid ink overlapping elevated recompression variance.');
  }
  if (photoCompareResult && photoCompareResult.status === 'No Match') {
    findings.push('Document portrait differs from the secondary comparison photograph.');
  }
  for (const f of aiVisualReview.findings) {
    findings.push(`AI visual note (${f.category}): ${f.observation}`);
  }

  const status: TamperingDetectionResult['status'] =
    metadata.editing_software_detected ||
    aiVisualReview.status === 'Suspicious' ||
    (photoCompareResult && photoCompareResult.status === 'No Match') ||
    heuristics.suspicious_regions.some((r) => r.severity === 'High')
      ? 'Flagged'
      : findings.length > 0
        ? 'Warning'
        : 'Clear';

  return {
    status,
    has_ela_map: true,
    heuristic_forensics: heuristics,
    metadata_analysis: metadata,
    ai_visual_review: aiVisualReview,
    findings,
    methodology_notice:
      'Heuristic image forensics (ELA, noise variance, edge gradients, color segmentation) and metadata inspection are statistical indicators — not verified proof of forgery. AI visual notes are kept strictly separate from deterministic pixel metrics.',
  };
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function buildStructuredExportJson(record: ScreeningRecord) {
  return {
    screening_id: record.screening_id,
    screening_date: record.screening_date,
    document_type: record.document_type,
    document_reference_id: record.document_reference_id,
    is_synthetic_specimen: record.is_synthetic_specimen,
    screening_status: record.screening_status,
    ocr_extraction: {
      status: record.ocr_extraction.status,
      engine: record.ocr_extraction.engine ?? 'Local Tesseract OCR',
      confidence: record.ocr_extraction.confidence,
      name: record.ocr_extraction.fields.full_name,
      passport_number: record.ocr_extraction.fields.document_number,
      visa_number: record.ocr_extraction.fields.visa_number,
      nationality: record.ocr_extraction.fields.nationality,
      date_of_birth: record.ocr_extraction.fields.date_of_birth,
      gender: record.ocr_extraction.fields.gender,
      expiry_date: record.ocr_extraction.fields.expiry_date,
      fields: record.ocr_extraction.fields,
    },
    document_validation: {
      status: record.document_validation.status,
      expiry_check: record.document_validation.expiry_check,
      field_check: record.document_validation.field_check,
      checks: record.document_validation.checks,
      authenticity_notice: record.document_validation.authenticity_notice,
    },
    tampering_detection: {
      status: record.tampering_detection.status,
      findings: record.tampering_detection.findings,
      heuristic_forensics: record.tampering_detection.heuristic_forensics,
      metadata_analysis: record.tampering_detection.metadata_analysis,
      ai_visual_review: record.tampering_detection.ai_visual_review,
    },
    face_verification: record.face_verification,
    risk_assessment: record.risk_assessment,
    reviewer_notes: record.reviewer_notes,
    reviewed_at: record.reviewed_at,
  };
}

async function startServer(): Promise<void> {
  initDatabase();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers (omit X-Frame-Options because AI Studio previews render inside an iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '512kb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 3,
      fields: 10,
      fieldSize: 4096,
    },
  });

  // 1. Dashboard summary + recent screenings
  app.get('/api/dashboard', (_req, res, next) => {
    try {
      const stats = getDashboardStats();
      const recent = listScreenings().slice(0, 10);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ stats, recent });
    } catch (err) {
      next(err);
    }
  });

  // 1b. Current Gemini availability & cooldown snapshot (no outbound API call)
  app.get('/api/ai/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getGeminiStatus());
  });

  // 2. List screenings with optional validated filters
  app.get('/api/screenings', (req, res, next) => {
    try {
      const rawRisk = typeof req.query.riskLevel === 'string' ? req.query.riskLevel : '';
      const rawType = typeof req.query.documentType === 'string' ? req.query.documentType : '';
      const rawSearch = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '';

      const riskLevel = RISK_LEVEL_SET.has(rawRisk as RiskLevel) ? (rawRisk as RiskLevel) : undefined;
      const documentType = DOC_TYPE_SET.has(rawType) ? (rawType as DocumentType) : undefined;

      const items = listScreenings({ riskLevel, documentType, search: rawSearch });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  // 3. Get single screening record with audit logs
  app.get('/api/screenings/:id', (req, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!SCREENING_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid screening ID format.' });
        return;
      }
      const record = getScreeningById(id);
      if (!record) {
        res.status(404).json({ error: 'Screening record not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(attachPreviewFlags(record));
    } catch (err) {
      next(err);
    }
  });

  // 4. Run full 4-module screening pipeline
  app.post(
    '/api/screenings/run',
    upload.fields([
      { name: 'documentImage', maxCount: 1 },
      { name: 'referenceFace', maxCount: 1 },
      { name: 'photoCompareImage', maxCount: 1 },
    ]),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        const docFile = files?.documentImage?.[0];
        const refFaceFile = files?.referenceFace?.[0];
        const photoCompareFile = files?.photoCompareImage?.[0];

        if (!docFile) {
          res.status(400).json({ error: 'Please upload an identity document image (JPG or PNG).' });
          return;
        }

        const rawDocType = typeof req.body?.documentType === 'string' ? req.body.documentType.trim() : 'Passport';
        if (!DOC_TYPE_SET.has(rawDocType)) {
          res.status(400).json({ error: 'Unsupported document type selected.' });
          return;
        }
        const documentType = rawDocType as DocumentType;

        const rawSpecimenKey = typeof req.body?.specimenKey === 'string' ? req.body.specimenKey.trim() : '';
        const specimenDef = SPECIMEN_CATALOG.find((s) => s.key === rawSpecimenKey);

        // Validate uploads (MIME + magic bytes + dimensions)
        const validatedDoc = await validateUploadedImage(docFile, 'Identity document');
        const validatedRefFace = refFaceFile
          ? await validateUploadedImage(refFaceFile, 'Reference face photograph')
          : null;
        const validatedPhotoCompare = photoCompareFile
          ? await validateUploadedImage(photoCompareFile, 'Secondary comparison photograph')
          : null;

        const config = getScreeningConfig();
        const logs: Array<{ module_name: string; result: string; remarks: string }> = [];

        const includeAiAnalysis = req.body?.includeAiAnalysis !== 'false';

        // Local-first pipeline: preprocessing, EXIF metadata, native-resolution ELA forensics,
        // image normalization, and offline Tesseract OCR (0 Gemini calls).
        const preprocessedPromise = preprocessForOcr(validatedDoc);
        const [
          preprocessed,
          metadata,
          forensicsOut,
          normalizedRefFace,
          normalizedPhotoCompare,
          ocrOutcome,
        ] = await Promise.all([
          preprocessedPromise,
          analyzeImageMetadata(validatedDoc),
          runHeuristicForensics(validatedDoc, null),
          validatedRefFace ? normalizeFaceImage(validatedRefFace) : Promise.resolve(null),
          validatedPhotoCompare ? normalizeFaceImage(validatedPhotoCompare) : Promise.resolve(null),
          preprocessedPromise.then((p) => extractDocumentOcr(p, documentType)),
        ]);

        let ocrResult = ocrOutcome.result;
        const isSynthetic = Boolean(specimenDef) || ocrResult.specimen_watermark_detected;
        const specimenLabel = specimenDef
          ? specimenDef.title
          : ocrResult.specimen_watermark_detected
            ? 'Detected Specimen Watermark'
            : '';

        let aiVisualReview: AiVisualTamperingReview;
        let faceResult: FaceVerificationResult;
        let photoCompareResult: FaceVerificationResult | null = null;
        let geminiCallsUsed = 0;

        if (includeAiAnalysis) {
          try {
            // Single consolidated Gemini call covering AI visual review, portrait bbox,
            // optional face verification, optional secondary photo compare, and optional OCR assist.
            const combined = await runCombinedGeminiAnalysis({
              normalizedDocBuffer: preprocessed.normalizedColorBuffer,
              elaVisionBuffer: forensicsOut.elaVisionJpeg,
              referenceFaceBuffer: normalizedRefFace,
              photoCompareBuffer: normalizedPhotoCompare,
              documentType,
              isSyntheticSpecimen: isSynthetic,
              matchThreshold: config.face_match_threshold,
              needsOcrAssist: ocrOutcome.needsAiOcrAssist,
            });

            ocrResult = mergeOcrAssist(ocrResult, combined.ocrAssistFields, documentType);
            if (combined.portraitBbox) {
              ocrResult = { ...ocrResult, portrait_bbox: combined.portraitBbox };
            }
            aiVisualReview = combined.aiVisualReview;
            faceResult = combined.faceResult;
            photoCompareResult = combined.photoCompareResult;
            geminiCallsUsed = combined.fromCache ? 0 : 1;

            logs.push({
              module_name: 'Gemini AI Service',
              result: combined.fromCache ? 'Cached' : 'Completed',
              remarks: combined.fromCache
                ? 'Served identical multimodal analysis from short-lived server cache (0 Gemini API calls used).'
                : `Completed consolidated visual review${normalizedRefFace ? ' + face comparison' : ''}${ocrOutcome.needsAiOcrAssist ? ' + OCR assist' : ''} in 1 Gemini API call.`,
            });
          } catch (err) {
            // Graceful fallback: never abort screening or fabricate AI outputs when Gemini is unavailable
            const msg =
              err instanceof GeminiServiceError
                ? err.message
                : 'Gemini-based features are temporarily unavailable. Local OCR, validation, and image forensics remain active.';
            const retryAfter = err instanceof GeminiServiceError ? err.retryAfterSeconds : null;

            aiVisualReview = createUnavailableAiVisualReview(msg, retryAfter);
            faceResult = normalizedRefFace
              ? createUnavailableFaceResult(msg)
              : createNotRunFaceResult();
            photoCompareResult = normalizedPhotoCompare
              ? createUnavailableFaceResult(msg)
              : null;

            logs.push({
              module_name: 'Gemini AI Service',
              result: 'Unavailable',
              remarks: `${msg}${retryAfter ? ` Suggested retry window: ${retryAfter}s.` : ''} Screening continued with local modules (0 risk points added for unavailable AI checks).`,
            });
          }
        } else {
          aiVisualReview = createSkippedAiVisualReview();
          faceResult = normalizedRefFace ? createSkippedFaceResult() : createNotRunFaceResult();
          photoCompareResult = normalizedPhotoCompare ? createSkippedFaceResult() : null;
          logs.push({
            module_name: 'Gemini AI Service',
            result: 'Skipped',
            remarks: '0 Gemini API calls used (Gemini AI analysis disabled by operator).',
          });
        }

        // Apply portrait boundary discontinuity check and generate portrait crop when bbox is available
        applyPortraitBoundaryCheck(
          forensicsOut.heuristics,
          forensicsOut.grayBuffer,
          forensicsOut.width,
          forensicsOut.height,
          ocrResult.portrait_bbox
        );
        const portraitCropJpeg = await cropPortraitRegion(
          preprocessed.normalizedColorBuffer,
          ocrResult.portrait_bbox
        );

        logs.push({
          module_name: 'OCR Extraction',
          result: ocrResult.status,
          remarks: `${ocrResult.engine ?? 'Local Tesseract OCR'} detected ${ocrResult.detected_document_type} with ${ocrResult.confidence}% confidence; ${ocrResult.missing_fields.length} missing required field(s).`,
        });

        const tamperingResult = buildTamperingResult({
          heuristics: forensicsOut.heuristics,
          metadata,
          aiVisualReview,
          photoCompareResult,
        });

        logs.push({
          module_name: 'Tampering Detection',
          result: tamperingResult.status,
          remarks:
            tamperingResult.findings.length > 0
              ? `Recorded ${tamperingResult.findings.length} finding(s). ELA hotspot ratio: ${forensicsOut.heuristics.ela_hotspot_ratio}x.`
              : `No significant anomalies. ELA mean: ${forensicsOut.heuristics.ela_mean}, hotspot ratio: ${forensicsOut.heuristics.ela_hotspot_ratio}x.`,
        });

        logs.push({
          module_name: 'Face Verification',
          result: faceResult.status,
          remarks:
            faceResult.status === 'Not Run'
              ? faceResult.comparison_notes
              : faceResult.status === 'Unavailable'
                ? 'Gemini face verification temporarily unavailable; portraits remain visible in session for manual visual comparison.'
                : `${faceResult.status}${faceResult.similarity_score !== null ? ` (${faceResult.similarity_score}% similarity)` : ''}. Faces detected: ${faceResult.document_faces_detected} doc / ${faceResult.reference_faces_detected} ref.`,
        });

        // Module 2: Document Validation (deterministic)
        const validationResult = validateDocument(documentType, ocrResult.fields, config);
        logs.push({
          module_name: 'Document Validation',
          result: validationResult.status,
          remarks: `${validationResult.passed_count} passed, ${validationResult.warning_count} warning, ${validationResult.failed_count} failed, ${validationResult.missing_count} missing. Expiry: ${validationResult.expiry_check}.`,
        });

        // Risk Assessment Engine
        const riskAssessment = computeRiskAssessment({
          ocr: ocrResult,
          validation: validationResult,
          tampering: tamperingResult,
          face: faceResult,
          config,
        });
        logs.push({
          module_name: 'Risk Assessment',
          result: `${riskAssessment.risk_level} Risk (${riskAssessment.risk_score}/100)`,
          remarks: riskAssessment.reasons[0] ?? 'Risk score calculated.',
        });

        const screeningId = generateNextScreeningId();
        const rawRef =
          documentType === 'Visa'
            ? ocrResult.fields.visa_number || ocrResult.fields.document_number
            : ocrResult.fields.document_number;
        const maskedRef = maskDocumentReference(rawRef, isSynthetic);
        const screeningDate = new Date().toISOString();

        const initialStatus: ReviewStatus =
          riskAssessment.risk_level === 'High' ? 'Pending Review' : 'Pending Review';

        const saved = insertScreeningRecord({
          screening_id: screeningId,
          document_type: documentType,
          document_reference_id: maskedRef,
          holder_name: ocrResult.fields.full_name.slice(0, 120) || 'Unnamed Holder',
          document_sha256_prefix: validatedDoc.sha256Prefix,
          is_synthetic_specimen: isSynthetic,
          specimen_label: specimenLabel,
          screening_date: screeningDate,
          ocr_extraction: ocrResult,
          document_validation: validationResult,
          tampering_detection: tamperingResult,
          face_verification: faceResult,
          risk_assessment: riskAssessment,
          screening_status: initialStatus,
          logs,
        });

        // Store ephemeral previews in RAM only (never written to disk)
        setEphemeralPreviews(screeningId, {
          documentJpeg: preprocessed.normalizedColorBuffer,
          preprocessedPng: preprocessed.ocrGrayscaleBuffer,
          elaPng: forensicsOut.elaHeatmapPng,
          elaVisionJpeg: forensicsOut.elaVisionJpeg,
          portraitCropJpeg,
          referenceFaceJpeg: normalizedRefFace,
          photoCompareJpeg: normalizedPhotoCompare,
        });

        res.setHeader('Cache-Control', 'no-store');
        res.status(201).json(attachPreviewFlags(saved, geminiCallsUsed));
      } catch (err) {
        next(err);
      }
    }
  );

  // 4b. Retry single consolidated Gemini AI call using ephemeral in-memory previews
  app.post('/api/screenings/:id/retry-ai', async (req, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!SCREENING_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid screening ID format.' });
        return;
      }
      const existing = getScreeningById(id);
      if (!existing) {
        res.status(404).json({ error: 'Screening record not found.' });
        return;
      }
      const bundle = getEphemeralPreviews(id);
      if (!bundle) {
        res.status(410).json({
          error: 'Session images have expired or been purged from memory. Re-upload the document to run AI checks.',
        });
        return;
      }

      const aiStatus = getGeminiStatus();
      if (!aiStatus.configured) {
        res.status(503).json({
          error: aiStatus.reason ?? 'GEMINI_API_KEY is not configured on the server.',
        });
        return;
      }
      if (aiStatus.in_cooldown) {
        res.status(429).json({
          error: `${aiStatus.reason ?? 'Gemini API is temporarily in cooldown.'} Please wait about ${aiStatus.retry_after_seconds}s before retrying.`,
          retry_after_seconds: aiStatus.retry_after_seconds,
        });
        return;
      }

      const config = getScreeningConfig();
      const needsOcrAssist =
        !existing.ocr_extraction.manually_edited &&
        (existing.ocr_extraction.status === 'Unreadable' ||
          existing.ocr_extraction.confidence < 52 ||
          existing.ocr_extraction.missing_fields.length >= 2);

      const combined = await runCombinedGeminiAnalysis({
        normalizedDocBuffer: bundle.documentJpeg,
        elaVisionBuffer: bundle.elaVisionJpeg,
        referenceFaceBuffer: bundle.referenceFaceJpeg,
        photoCompareBuffer: bundle.photoCompareJpeg,
        documentType: existing.document_type,
        isSyntheticSpecimen: existing.is_synthetic_specimen,
        matchThreshold: config.face_match_threshold,
        needsOcrAssist,
      });

      let updatedOcr = mergeOcrAssist(
        existing.ocr_extraction,
        combined.ocrAssistFields,
        existing.document_type
      );
      let portraitCropJpeg = bundle.portraitCropJpeg;
      const heuristicsCopy: HeuristicForensics = structuredClone(
        existing.tampering_detection.heuristic_forensics
      );

      if (combined.portraitBbox) {
        updatedOcr = { ...updatedOcr, portrait_bbox: combined.portraitBbox };
        if (heuristicsCopy.portrait_edge_discontinuity === null) {
          const { data, info } = await sharp(bundle.documentJpeg)
            .removeAlpha()
            .grayscale()
            .raw()
            .toBuffer({ resolveWithObject: true });
          const gray = new Float32Array(info.width * info.height);
          const stride = Math.max(1, info.channels);
          for (let i = 0; i < gray.length; i += 1) {
            gray[i] = data[i * stride];
          }
          applyPortraitBoundaryCheck(
            heuristicsCopy,
            gray,
            info.width,
            info.height,
            combined.portraitBbox
          );
        }
        portraitCropJpeg = await cropPortraitRegion(bundle.documentJpeg, combined.portraitBbox);
        setEphemeralPreviews(id, {
          documentJpeg: bundle.documentJpeg,
          preprocessedPng: bundle.preprocessedPng,
          elaPng: bundle.elaPng,
          elaVisionJpeg: bundle.elaVisionJpeg,
          portraitCropJpeg,
          referenceFaceJpeg: bundle.referenceFaceJpeg,
          photoCompareJpeg: bundle.photoCompareJpeg,
        });
      }

      const tamperingResult = buildTamperingResult({
        heuristics: heuristicsCopy,
        metadata: existing.tampering_detection.metadata_analysis,
        aiVisualReview: combined.aiVisualReview,
        photoCompareResult: combined.photoCompareResult,
      });

      const validationResult = validateDocument(existing.document_type, updatedOcr.fields, config);
      const riskAssessment = computeRiskAssessment({
        ocr: updatedOcr,
        validation: validationResult,
        tampering: tamperingResult,
        face: combined.faceResult,
        config,
      });

      const rawRef =
        existing.document_type === 'Visa'
          ? updatedOcr.fields.visa_number || updatedOcr.fields.document_number
          : updatedOcr.fields.document_number;
      const maskedRef = maskDocumentReference(rawRef, existing.is_synthetic_specimen);
      const callsUsed = combined.fromCache ? 0 : 1;

      const updated = updateScreeningAiResults({
        screening_id: id,
        document_reference_id: maskedRef,
        holder_name: updatedOcr.fields.full_name.slice(0, 120) || 'Unnamed Holder',
        ocr_extraction: updatedOcr,
        document_validation: validationResult,
        tampering_detection: tamperingResult,
        face_verification: combined.faceResult,
        risk_assessment: riskAssessment,
        log_remarks: combined.fromCache
          ? `Restored cached Gemini analysis (0 API calls). Updated risk score: ${riskAssessment.risk_score}/100.`
          : `Completed consolidated Gemini AI retry (1 API call). Updated risk score: ${riskAssessment.risk_score}/100 (${riskAssessment.risk_level} Risk).`,
      });

      if (!updated) {
        res.status(404).json({ error: 'Screening record not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(attachPreviewFlags(updated, callsUsed));
    } catch (err) {
      if (err instanceof GeminiServiceError) {
        res.status(err.statusCode).json({
          error: err.message,
          retry_after_seconds: err.retryAfterSeconds,
        });
        return;
      }
      next(err);
    }
  });

  // 5. Save edited OCR fields & re-run validation + risk scoring
  app.post('/api/screenings/:id/revalidate', (req, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!SCREENING_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid screening ID format.' });
        return;
      }
      const existing = getScreeningById(id);
      if (!existing) {
        res.status(404).json({ error: 'Screening record not found.' });
        return;
      }

      const incoming = req.body?.fields as Record<string, unknown> | undefined;
      if (!incoming || typeof incoming !== 'object') {
        res.status(400).json({ error: 'Missing OCR fields payload.' });
        return;
      }

      const updatedFields: OcrFields = { ...existing.ocr_extraction.fields };
      for (const key of Object.keys(updatedFields) as Array<keyof OcrFields>) {
        if (typeof incoming[key] === 'string') {
          updatedFields[key] = (incoming[key] as string).trim().slice(0, 120);
        }
      }

      const config = getScreeningConfig();
      const validation = validateDocument(existing.document_type, updatedFields, config);
      const missingLabels = validation.checks
        .filter((c) => c.status === 'Missing')
        .map((c) => c.label);

      const updatedOcr = {
        ...existing.ocr_extraction,
        fields: updatedFields,
        missing_fields: missingLabels,
        status:
          missingLabels.length === 0
            ? ('Success' as const)
            : ('Partial' as const),
        manually_edited: true,
      };

      const risk = computeRiskAssessment({
        ocr: updatedOcr,
        validation,
        tampering: existing.tampering_detection,
        face: existing.face_verification,
        config,
      });

      const rawRef =
        existing.document_type === 'Visa'
          ? updatedFields.visa_number || updatedFields.document_number
          : updatedFields.document_number;
      const maskedRef = maskDocumentReference(rawRef, existing.is_synthetic_specimen);

      const updated = updateScreeningRevalidation({
        screening_id: id,
        document_reference_id: maskedRef,
        holder_name: updatedFields.full_name || 'Unnamed Holder',
        ocr_extraction: updatedOcr,
        document_validation: validation,
        risk_assessment: risk,
      });

      if (!updated) {
        res.status(404).json({ error: 'Screening record not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(attachPreviewFlags(updated));
    } catch (err) {
      next(err);
    }
  });

  // 6. Save human review decision
  app.patch('/api/screenings/:id/review', (req, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!SCREENING_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid screening ID format.' });
        return;
      }
      const status = typeof req.body?.screening_status === 'string' ? req.body.screening_status.trim() : '';
      if (!REVIEW_STATUS_SET.has(status)) {
        res.status(400).json({ error: 'Invalid review status.' });
        return;
      }
      const notes =
        typeof req.body?.reviewer_notes === 'string' ? req.body.reviewer_notes.trim().slice(0, 1000) : '';

      const updated = updateScreeningReview({
        screening_id: id,
        screening_status: status as ReviewStatus,
        reviewer_notes: notes,
      });
      if (!updated) {
        res.status(404).json({ error: 'Screening record not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(attachPreviewFlags(updated));
    } catch (err) {
      next(err);
    }
  });

  // 7. Delete screening record
  app.delete('/api/screenings/:id', (req, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!SCREENING_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid screening ID format.' });
        return;
      }
      const removed = deleteScreeningRecord(id);
      deleteEphemeralPreviews(id);
      if (!removed) {
        res.status(404).json({ error: 'Screening record not found.' });
        return;
      }
      res.json({ deleted: true, screening_id: id });
    } catch (err) {
      next(err);
    }
  });

  // 8. Ephemeral RAM-only preview stream (no disk storage, no-store cache)
  app.get('/api/screenings/:id/preview/:kind', (req, res) => {
    const id = String(req.params.id ?? '');
    const kind = String(req.params.kind ?? '');
    if (!SCREENING_ID_REGEX.test(id)) {
      res.status(400).end();
      return;
    }
    const bundle = getEphemeralPreviews(id);
    if (!bundle) {
      res.status(404).json({ error: 'Session image preview expired or purged.' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Content-Disposition', 'inline');
    switch (kind) {
      case 'document':
        res.type('image/jpeg').send(bundle.documentJpeg);
        return;
      case 'preprocessed':
        res.type('image/png').send(bundle.preprocessedPng);
        return;
      case 'ela':
        res.type('image/png').send(bundle.elaPng);
        return;
      case 'portrait':
        if (!bundle.portraitCropJpeg) {
          res.status(404).end();
          return;
        }
        res.type('image/jpeg').send(bundle.portraitCropJpeg);
        return;
      case 'reference':
        if (!bundle.referenceFaceJpeg) {
          res.status(404).end();
          return;
        }
        res.type('image/jpeg').send(bundle.referenceFaceJpeg);
        return;
      default:
        res.status(400).end();
    }
  });

  app.post('/api/screenings/:id/purge-previews', (req, res) => {
    const id = String(req.params.id ?? '');
    if (!SCREENING_ID_REGEX.test(id)) {
      res.status(400).json({ error: 'Invalid screening ID format.' });
      return;
    }
    deleteEphemeralPreviews(id);
    res.json({ purged: true });
  });

  // 9. Structured JSON & PDF report downloads
  app.get('/api/screenings/:id/report.json', (req, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!SCREENING_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid screening ID format.' });
        return;
      }
      const record = getScreeningById(id);
      if (!record) {
        res.status(404).json({ error: 'Screening record not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `attachment; filename="${id}-screening-report.json"`);
      res.type('application/json').send(JSON.stringify(buildStructuredExportJson(record), null, 2));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/screenings/:id/report.pdf', async (req, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!SCREENING_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid screening ID format.' });
        return;
      }
      const record = getScreeningById(id);
      if (!record) {
        res.status(404).json({ error: 'Screening record not found.' });
        return;
      }
      const bundle = getEphemeralPreviews(id);
      const pdfBytes = await generateScreeningPdf(record, bundle?.elaPng ?? null);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `attachment; filename="${id}-screening-report.pdf"`);
      res.type('application/pdf').send(Buffer.from(pdfBytes));
    } catch (err) {
      next(err);
    }
  });

  // 10. Configurable validation rules & scoring weights
  app.get('/api/config/rules', (_req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json(getScreeningConfig());
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/config/rules', (req, res, next) => {
    try {
      const body = req.body as Partial<ScreeningConfig> | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid configuration payload.' });
        return;
      }
      const d = DEFAULT_SCREENING_CONFIG;
      const preset = PASSPORT_PRESET_SET.has(body.passport_rule_preset as PassportRulePreset)
        ? (body.passport_rule_preset as PassportRulePreset)
        : d.passport_rule_preset;

      const lowMax = clampInt(body.low_risk_max, 10, 50, d.low_risk_max);
      const medMax = clampInt(body.medium_risk_max, lowMax + 10, 90, Math.max(lowMax + 10, d.medium_risk_max));
      const bw = body.weights ?? d.weights;

      const sanitized: ScreeningConfig = {
        passport_rule_preset: preset,
        expiry_warning_days: clampInt(body.expiry_warning_days, 7, 365, d.expiry_warning_days),
        low_risk_max: lowMax,
        medium_risk_max: medMax,
        face_match_threshold: clampInt(body.face_match_threshold, 40, 95, d.face_match_threshold),
        weights: {
          expired_document: clampInt(bw.expired_document, 0, 60, d.weights.expired_document),
          expiring_soon: clampInt(bw.expiring_soon, 0, 30, d.weights.expiring_soon),
          invalid_format_field: clampInt(bw.invalid_format_field, 0, 40, d.weights.invalid_format_field),
          mrz_checksum_mismatch: clampInt(bw.mrz_checksum_mismatch, 0, 50, d.weights.mrz_checksum_mismatch),
          visa_inconsistency: clampInt(bw.visa_inconsistency, 0, 40, d.weights.visa_inconsistency),
          editing_software_metadata: clampInt(bw.editing_software_metadata, 0, 40, d.weights.editing_software_metadata),
          ela_tampering_anomaly: clampInt(bw.ela_tampering_anomaly, 0, 45, d.weights.ela_tampering_anomaly),
          ai_visual_suspicious: clampInt(bw.ai_visual_suspicious, 0, 45, d.weights.ai_visual_suspicious),
          face_mismatch: clampInt(bw.face_mismatch, 0, 60, d.weights.face_mismatch),
          face_inconclusive: clampInt(bw.face_inconclusive, 0, 30, d.weights.face_inconclusive),
          missing_required_field: clampInt(bw.missing_required_field, 0, 20, d.weights.missing_required_field),
        },
      };

      res.json(saveScreeningConfig(sanitized));
    } catch (err) {
      next(err);
    }
  });

  // 11. Synthetic specimen asset endpoint (strict allowlist, no path traversal)
  app.get('/api/specimens/:assetKey', async (req, res, next) => {
    try {
      const key = String(req.params.assetKey ?? '') as SpecimenAssetKey;
      if (!ALLOWED_SPECIMEN_ASSETS.has(key)) {
        res.status(404).json({ error: 'Unknown synthetic specimen.' });
        return;
      }
      const buf = await getSpecimenAsset(key);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.type('image/jpeg').send(buf);
    } catch (err) {
      next(err);
    }
  });

  // Return JSON 404 for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Centralized error handler (never expose internal stack traces)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Uploaded file exceeds the 8 MB limit.' });
        return;
      }
      res.status(400).json({ error: `Upload error: ${err.message}` });
      return;
    }
    if (err instanceof ImageValidationError || err instanceof GeminiServiceError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('[server error]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'An unexpected server error occurred while processing the request.' });
  });

  // Serve Vite dev middleware or built production bundle
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(500).send('Production bundle not built. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Identity Shield AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Identity Shield AI server:', err);
  process.exit(1);
});
