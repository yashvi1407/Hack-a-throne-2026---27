import type {
  DocumentValidationResult,
  FaceVerificationResult,
  ModuleRiskSummary,
  ModuleStatus,
  OcrExtractionResult,
  RiskAssessmentResult,
  RiskFactor,
  RiskLevel,
  ScreeningConfig,
  TamperingDetectionResult,
} from '../../shared/types.ts';

function statusFromPoints(points: number, isIncomplete: boolean): ModuleStatus {
  if (isIncomplete && points === 0) {
    return 'Incomplete';
  }
  if (points >= 20) {
    return 'Failed';
  }
  if (points > 0) {
    return 'Warning';
  }
  return 'Passed';
}

export function computeRiskAssessment(params: {
  ocr: OcrExtractionResult;
  validation: DocumentValidationResult;
  tampering: TamperingDetectionResult;
  face: FaceVerificationResult;
  config: ScreeningConfig;
}): RiskAssessmentResult {
  const { ocr, validation, tampering, face, config } = params;
  const w = config.weights;
  const factors: RiskFactor[] = [];
  const missingEvidenceNotes: string[] = [];

  // Module 1: OCR Extraction
  let ocrPoints = 0;
  if (ocr.status === 'Unreadable') {
    ocrPoints += 15;
    factors.push({
      id: 'OCR_UNREADABLE',
      source_module: 'OCR Extraction',
      evidence_type: 'Missing Evidence',
      points: 15,
      title: 'Document image unreadable or severely degraded',
      detail: ocr.readability_notes || 'OCR could not extract sufficient legible text. Manual inspection required.',
    });
  } else if (ocr.status === 'Partial' && ocr.missing_fields.length > 0) {
    missingEvidenceNotes.push(
      `OCR left ${ocr.missing_fields.length} field(s) blank (${ocr.missing_fields.join(', ')}). Missing fields indicate incomplete capture rather than confirmed fraud.`
    );
  }

  // Module 2: Document Validation
  let valPoints = 0;
  if (validation.expiry_check === 'Expired') {
    valPoints += w.expired_document;
    factors.push({
      id: 'VAL_EXPIRED',
      source_module: 'Document Validation',
      evidence_type: 'Deterministic Rule',
      points: w.expired_document,
      title: 'Document has expired',
      detail:
        validation.checks.find((c) => c.rule_id === 'DATE_EXPIRY_STATUS')?.message ??
        'Expiry date is in the past.',
    });
  } else if (validation.expiry_check === 'Expiring Soon') {
    valPoints += w.expiring_soon;
    factors.push({
      id: 'VAL_EXPIRING_SOON',
      source_module: 'Document Validation',
      evidence_type: 'Deterministic Rule',
      points: w.expiring_soon,
      title: 'Document expires soon',
      detail:
        validation.checks.find((c) => c.rule_id === 'DATE_EXPIRY_STATUS')?.message ??
        'Document is approaching its expiry date.',
    });
  }

  const mrzFailures = validation.checks.filter(
    (c) => c.category === 'MRZ Integrity' && c.status === 'Failed'
  );
  if (mrzFailures.length > 0) {
    const pts = Math.min(w.mrz_checksum_mismatch + (mrzFailures.length - 1) * 10, 45);
    valPoints += pts;
    factors.push({
      id: 'VAL_MRZ_MISMATCH',
      source_module: 'Document Validation',
      evidence_type: 'Deterministic Rule',
      points: pts,
      title: 'MRZ checksum or cross-check mismatch',
      detail: mrzFailures.map((f) => `${f.label}: ${f.message}`).join(' '),
    });
  }

  const visaFailures = validation.checks.filter(
    (c) => c.category === 'Visa Consistency' && c.status === 'Failed'
  );
  if (visaFailures.length > 0) {
    valPoints += w.visa_inconsistency;
    factors.push({
      id: 'VAL_VISA_INCONSISTENCY',
      source_module: 'Document Validation',
      evidence_type: 'Deterministic Rule',
      points: w.visa_inconsistency,
      title: 'Visa date or duration inconsistency',
      detail: visaFailures.map((f) => f.message).join(' '),
    });
  }

  const formatFailures = validation.checks.filter(
    (c) =>
      (c.category === 'Format Rule' || c.category === 'Date & Expiry') &&
      c.rule_id !== 'DATE_EXPIRY_STATUS' &&
      c.status === 'Failed'
  );
  if (formatFailures.length > 0) {
    const pts = Math.min(formatFailures.length * w.invalid_format_field, 30);
    valPoints += pts;
    factors.push({
      id: 'VAL_FORMAT_ERROR',
      source_module: 'Document Validation',
      evidence_type: 'Deterministic Rule',
      points: pts,
      title: `${formatFailures.length} invalid field format or date rule(s)`,
      detail: formatFailures.map((f) => `${f.label}: ${f.message}`).join(' '),
    });
  }

  if (validation.missing_count > 0) {
    const pts = Math.min(validation.missing_count * w.missing_required_field, 18);
    valPoints += pts;
    factors.push({
      id: 'VAL_MISSING_FIELDS',
      source_module: 'Document Validation',
      evidence_type: 'Missing Evidence',
      points: pts,
      title: `${validation.missing_count} required field(s) missing`,
      detail: 'Incomplete fields prevent full rule validation and require manual entry or re-capture; missing data is not proof of forgery.',
    });
  }

  // Module 3: Document Tampering Detection
  let tampPoints = 0;
  if (tampering.metadata_analysis.editing_software_detected) {
    tampPoints += w.editing_software_metadata;
    factors.push({
      id: 'TAMP_EDITING_SOFTWARE',
      source_module: 'Tampering Detection',
      evidence_type: 'Heuristic Forensics',
      points: w.editing_software_metadata,
      title: 'Image editing software detected in metadata',
      detail: `Metadata reports software "${tampering.metadata_analysis.software ?? 'Unknown editor'}". Editing tools may be used legitimately for cropping or during tampering.`,
    });
  } else if (!tampering.metadata_analysis.has_exif) {
    missingEvidenceNotes.push(
      'Camera EXIF metadata is absent. Messaging apps and scanners routinely strip EXIF tags, so absence alone adds 0 risk points.'
    );
  }

  const highElaRegions = tampering.heuristic_forensics.suspicious_regions.filter(
    (r) => r.source === 'Heuristic ELA' || r.source === 'Heuristic Noise'
  );
  if (
    tampering.heuristic_forensics.text_manipulation_status === 'Warning' ||
    tampering.heuristic_forensics.photo_replacement_status === 'Warning' ||
    highElaRegions.length > 0
  ) {
    const isSevere =
      tampering.heuristic_forensics.ela_hotspot_ratio >= 3.2 ||
      highElaRegions.some((r) => r.severity === 'High');
    const pts = isSevere ? w.ela_tampering_anomaly : Math.round(w.ela_tampering_anomaly * 0.55);
    tampPoints += pts;
    factors.push({
      id: 'TAMP_ELA_ANOMALY',
      source_module: 'Tampering Detection',
      evidence_type: 'Heuristic Forensics',
      points: pts,
      title: 'Localized compression or noise inconsistency (ELA heuristic)',
      detail: `Detected ${highElaRegions.length} localized region(s) with elevated recompression/noise variance (hotspot ratio ${tampering.heuristic_forensics.ela_hotspot_ratio.toFixed(2)}x). Heuristic indicator only.`,
    });
  }

  if (tampering.heuristic_forensics.stamp_check_status === 'Warning') {
    const pts = 6;
    tampPoints += pts;
    factors.push({
      id: 'TAMP_STAMP_HEURISTIC',
      source_module: 'Tampering Detection',
      evidence_type: 'Heuristic Forensics',
      points: pts,
      title: 'Unusual ink/stamp saturation or edge sharpness',
      detail: tampering.heuristic_forensics.stamp_check_notes,
    });
  }

  if (tampering.ai_visual_review.status === 'Suspicious') {
    tampPoints += w.ai_visual_suspicious;
    factors.push({
      id: 'TAMP_AI_SUSPICIOUS',
      source_module: 'Tampering Detection',
      evidence_type: 'AI Visual Review',
      points: w.ai_visual_suspicious,
      title: 'AI visual inspection flagged potential alteration',
      detail: tampering.ai_visual_review.summary,
    });
  } else if (tampering.ai_visual_review.status === 'Warning') {
    const pts = Math.round(w.ai_visual_suspicious * 0.5);
    tampPoints += pts;
    factors.push({
      id: 'TAMP_AI_WARNING',
      source_module: 'Tampering Detection',
      evidence_type: 'AI Visual Review',
      points: pts,
      title: 'AI visual inspection noted minor visual anomalies',
      detail: tampering.ai_visual_review.summary,
    });
  } else if (tampering.ai_visual_review.status === 'Unavailable') {
    missingEvidenceNotes.push(
      'Gemini-based AI visual tampering review was temporarily unavailable (0 points added). Local ELA and metadata heuristics still ran.'
    );
  } else if (tampering.ai_visual_review.status === 'Skipped') {
    missingEvidenceNotes.push(
      'Gemini AI visual tampering review was skipped by user option (0 points added). Local ELA and metadata heuristics still ran.'
    );
  }

  if (
    tampering.heuristic_forensics.photo_reference_comparison.provided &&
    tampering.heuristic_forensics.photo_reference_comparison.outcome === 'No Match'
  ) {
    tampPoints += 20;
    factors.push({
      id: 'TAMP_PHOTO_SWAP_REF',
      source_module: 'Tampering Detection',
      evidence_type: 'Face Comparison',
      points: 20,
      title: 'Document portrait differs from secondary photo reference',
      detail: tampering.heuristic_forensics.photo_reference_comparison.notes,
    });
  }

  // Module 4: Face Verification
  let facePoints = 0;
  if (face.status === 'Not Run') {
    missingEvidenceNotes.push(
      face.comparison_notes ||
        'Face verification was not run because no reference face photograph was uploaded. No fraud penalty was applied.'
    );
  } else if (face.status === 'Unavailable') {
    missingEvidenceNotes.push(
      'Gemini-based face verification was temporarily unavailable (0 points added; no local embedding model available). Perform manual visual face comparison or retry when AI service recovers.'
    );
  } else if (face.status === 'No Match') {
    facePoints += w.face_mismatch;
    factors.push({
      id: 'FACE_MISMATCH',
      source_module: 'Face Verification',
      evidence_type: 'Face Comparison',
      points: w.face_mismatch,
      title: 'Document portrait does not match reference face',
      detail: `Estimated similarity ${face.similarity_score ?? 0}% (match threshold ${config.face_match_threshold}%). ${face.comparison_notes}`,
    });
  } else if (face.status === 'Inconclusive') {
    facePoints += w.face_inconclusive;
    factors.push({
      id: 'FACE_INCONCLUSIVE',
      source_module: 'Face Verification',
      evidence_type: 'Missing Evidence',
      points: w.face_inconclusive,
      title: 'Face verification inconclusive',
      detail: face.comparison_notes || 'Image quality, angle, or multiple/missing faces prevented a reliable comparison.',
    });
  }

  const rawTotal = ocrPoints + valPoints + tampPoints + facePoints;
  const riskScore = Math.max(0, Math.min(100, rawTotal));

  let riskLevel: RiskLevel = 'Low';
  if (riskScore > config.medium_risk_max) {
    riskLevel = 'High';
  } else if (riskScore > config.low_risk_max) {
    riskLevel = 'Medium';
  }

  const moduleSummary: ModuleRiskSummary[] = [
    {
      module_name: 'OCR Extraction',
      status: ocr.status === 'Unreadable' ? 'Failed' : ocr.status === 'Partial' ? 'Incomplete' : 'Passed',
      points_added: ocrPoints,
      summary:
        ocr.status === 'Success'
          ? `Extracted fields with ${ocr.confidence}% estimated confidence.`
          : ocr.status === 'Partial'
            ? `Extracted with ${ocr.missing_fields.length} missing field(s) (${ocr.confidence}% confidence).`
            : 'Image readability too low for reliable extraction.',
    },
    {
      module_name: 'Document Validation',
      status: statusFromPoints(valPoints, validation.missing_count > 0),
      points_added: valPoints,
      summary: `${validation.passed_count} passed, ${validation.warning_count} warning, ${validation.failed_count} failed, ${validation.missing_count} missing.`,
    },
    {
      module_name: 'Tampering Detection',
      status: statusFromPoints(
        tampPoints,
        tampering.ai_visual_review.status === 'Unavailable' ||
          tampering.ai_visual_review.status === 'Skipped'
      ),
      points_added: tampPoints,
      summary:
        tampering.findings.length > 0
          ? `${tampering.findings.length} forensic/visual observation(s) recorded.${
              tampering.ai_visual_review.status === 'Unavailable'
                ? ' (AI review unavailable.)'
                : ''
            }`
          : tampering.ai_visual_review.status === 'Unavailable'
            ? 'Local ELA and metadata checks clear; AI visual review temporarily unavailable.'
            : tampering.ai_visual_review.status === 'Skipped'
              ? 'Local ELA and metadata checks clear; AI visual review skipped.'
              : 'No significant compression, metadata, or visual anomalies detected.',
    },
    {
      module_name: 'Face Verification',
      status:
        face.status === 'Not Run' || face.status === 'Unavailable'
          ? 'Incomplete'
          : face.status === 'Match'
            ? 'Passed'
            : face.status === 'Inconclusive'
              ? 'Warning'
              : 'Failed',
      points_added: facePoints,
      summary:
        face.status === 'Not Run'
          ? 'Skipped — no automated comparison run.'
          : face.status === 'Unavailable'
            ? 'Temporarily unavailable — manual comparison recommended.'
            : face.similarity_score !== null
              ? `${face.status} (${face.similarity_score}% estimated similarity).`
              : `${face.status} — comparison could not produce a score.`,
    },
  ];

  const reasons =
    factors.length > 0
      ? factors.map((f) => `${f.title} (+${f.points})`)
      : ['No rule failures, tampering anomalies, or biometric mismatches were detected in supplied inputs.'];

  return {
    risk_score: riskScore,
    risk_level: riskLevel,
    requires_human_review: riskLevel === 'High' || ocr.status === 'Unreadable',
    reasons,
    missing_evidence_notes: missingEvidenceNotes,
    factors,
    module_summary: moduleSummary,
    thresholds_used: {
      low_max: config.low_risk_max,
      medium_max: config.medium_risk_max,
    },
    disclaimer:
      'Explainable rule-based screening score using configurable prototype weights. This score is not a statistically validated fraud probability and must never be used to make automated legal or immigration decisions.',
  };
}
