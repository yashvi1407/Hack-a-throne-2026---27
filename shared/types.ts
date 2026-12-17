export type DocumentType =
  | 'Passport'
  | 'Visa'
  | 'National Identity Card'
  | 'Driving Licence'
  | 'Travel Permit';

export const DOCUMENT_TYPES: readonly DocumentType[] = [
  'Passport',
  'Visa',
  'National Identity Card',
  'Driving Licence',
  'Travel Permit',
] as const;

export type RiskLevel = 'Low' | 'Medium' | 'High';

export type ReviewStatus =
  | 'Pending Review'
  | 'Cleared'
  | 'Escalated'
  | 'Rejected';

export const REVIEW_STATUSES: readonly ReviewStatus[] = [
  'Pending Review',
  'Cleared',
  'Escalated',
  'Rejected',
] as const;

export type CheckStatus = 'Passed' | 'Failed' | 'Warning' | 'Missing';

export type ModuleStatus = 'Passed' | 'Warning' | 'Failed' | 'Incomplete';

export type PassportRulePreset =
  | 'icao_standard'
  | 'alphanumeric_6_12'
  | 'synthetic_allowed'
  | 'numeric_8_10';

export interface OcrFields {
  full_name: string;
  document_number: string;
  nationality: string;
  issuing_country: string;
  date_of_birth: string;
  gender: string;
  issue_date: string;
  expiry_date: string;
  // Visa-specific
  visa_number: string;
  visa_type: string;
  entry_info: string;
  stay_duration: string;
  // Licence / ID / Permit-specific
  issuing_authority: string;
  document_class: string;
  // Passport MRZ
  mrz_line_1: string;
  mrz_line_2: string;
}

export interface OcrExtractionResult {
  status: 'Success' | 'Partial' | 'Unreadable';
  engine?: 'Local Tesseract OCR' | 'Local Tesseract OCR + Gemini Assist';
  detected_document_type: string;
  confidence: number;
  readability_notes: string;
  fields: OcrFields;
  raw_text_snippet: string;
  missing_fields: string[];
  preprocessing_applied: string[];
  manually_edited: boolean;
  specimen_watermark_detected: boolean;
  portrait_bbox: BoundingBox | null;
}

export interface BoundingBox {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
}

export interface ValidationCheck {
  rule_id: string;
  category: 'Required Fields' | 'Date & Expiry' | 'Format Rule' | 'MRZ Integrity' | 'Visa Consistency';
  field: string;
  label: string;
  observed_value: string;
  status: CheckStatus;
  message: string;
}

export interface DocumentValidationResult {
  status: 'Passed' | 'Warning' | 'Failed';
  expiry_check: 'Valid' | 'Expiring Soon' | 'Expired' | 'Missing' | 'Invalid Format';
  field_check: 'Passed' | 'Incomplete' | 'Invalid';
  passed_count: number;
  warning_count: number;
  failed_count: number;
  missing_count: number;
  checks: ValidationCheck[];
  authenticity_notice: string;
}

export interface SuspiciousRegion {
  id: string;
  label: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  score: number;
  severity: 'Moderate' | 'High';
  source: 'Heuristic ELA' | 'Heuristic Noise' | 'Heuristic Stamp';
  detail: string;
}

export interface MetadataFindings {
  format: string;
  width: number;
  height: number;
  file_size_bytes: number;
  color_space: string;
  has_exif: boolean;
  has_xmp: boolean;
  has_icc: boolean;
  software: string | null;
  make: string | null;
  model: string | null;
  date_time_original: string | null;
  modify_date: string | null;
  dpi: number | null;
  editing_software_detected: boolean;
  status: 'Nominal' | 'Notice' | 'Suspicious';
  findings: string[];
  raw_tags: Record<string, string>;
}

export interface HeuristicForensics {
  ela_mean: number;
  ela_p99: number;
  ela_hotspot_ratio: number;
  laplacian_sharpness: number;
  noise_variance_ratio: number;
  portrait_edge_discontinuity: number | null;
  stamp_candidate_count: number;
  stamp_high_saturation_ratio: number;
  suspicious_regions: SuspiciousRegion[];
  photo_replacement_status: 'No Anomaly' | 'Warning' | 'Unavailable';
  photo_replacement_notes: string;
  text_manipulation_status: 'No Anomaly' | 'Warning';
  text_manipulation_notes: string;
  stamp_check_status: 'No Stamp Detected' | 'No Anomaly' | 'Warning';
  stamp_check_notes: string;
  photo_reference_comparison: {
    provided: boolean;
    outcome: 'Match' | 'No Match' | 'Inconclusive' | 'Not Provided' | 'Unavailable';
    similarity_score: number | null;
    notes: string;
  };
}

export interface AiVisualTamperingReview {
  status: 'No Anomaly' | 'Warning' | 'Suspicious' | 'Unavailable' | 'Skipped';
  findings: Array<{
    category: 'Photo Replacement' | 'Text Manipulation' | 'Stamp Appearance' | 'Layout & Alignment';
    severity: 'Low' | 'Medium' | 'High';
    observation: string;
  }>;
  summary: string;
  disclaimer: string;
  unavailable_reason?: string | null;
  retry_after_seconds?: number | null;
  from_cache?: boolean;
}

export interface TamperingDetectionResult {
  status: 'Clear' | 'Warning' | 'Flagged';
  has_ela_map: boolean;
  heuristic_forensics: HeuristicForensics;
  metadata_analysis: MetadataFindings;
  ai_visual_review: AiVisualTamperingReview;
  findings: string[];
  methodology_notice: string;
}

export interface FaceVerificationResult {
  status: 'Match' | 'No Match' | 'Inconclusive' | 'Not Run' | 'Unavailable';
  similarity_score: number | null;
  document_faces_detected: number;
  reference_faces_detected: number;
  document_face_quality: 'Good' | 'Fair' | 'Poor' | 'Missing';
  reference_face_quality: 'Good' | 'Fair' | 'Poor' | 'Missing';
  comparison_notes: string;
  quality_warnings: string[];
  disclaimer: string;
  unavailable_reason?: string | null;
}

export interface AiAvailabilityStatus {
  status: 'ok' | 'cached' | 'skipped' | 'unavailable';
  message: string | null;
  retry_after_seconds: number | null;
  gemini_calls_used: number;
}

export interface RiskFactor {
  id: string;
  source_module: 'OCR Extraction' | 'Document Validation' | 'Tampering Detection' | 'Face Verification';
  evidence_type:
    | 'Deterministic Rule'
    | 'Heuristic Forensics'
    | 'AI Visual Review'
    | 'Face Comparison'
    | 'Missing Evidence';
  points: number;
  title: string;
  detail: string;
}

export interface ModuleRiskSummary {
  module_name: 'OCR Extraction' | 'Document Validation' | 'Tampering Detection' | 'Face Verification';
  status: ModuleStatus;
  points_added: number;
  summary: string;
}

export interface RiskAssessmentResult {
  risk_score: number;
  risk_level: RiskLevel;
  requires_human_review: boolean;
  reasons: string[];
  missing_evidence_notes: string[];
  factors: RiskFactor[];
  module_summary: ModuleRiskSummary[];
  thresholds_used: {
    low_max: number;
    medium_max: number;
  };
  disclaimer: string;
}

export interface ScreeningLogEntry {
  id: number;
  screening_id: string;
  module_name: string;
  result: string;
  remarks: string;
  created_at: string;
}

export interface ScreeningRecord {
  id: number;
  screening_id: string;
  document_type: DocumentType;
  document_reference_id: string;
  holder_name: string;
  document_sha256_prefix: string;
  is_synthetic_specimen: boolean;
  specimen_label: string;
  screening_date: string;
  ocr_extraction: OcrExtractionResult;
  document_validation: DocumentValidationResult;
  tampering_detection: TamperingDetectionResult;
  face_verification: FaceVerificationResult;
  risk_assessment: RiskAssessmentResult;
  risk_score: number;
  risk_level: RiskLevel;
  screening_status: ReviewStatus;
  reviewer_notes: string;
  reviewed_at: string | null;
  has_session_previews?: boolean;
  has_ela_preview?: boolean;
  has_preprocessed_preview?: boolean;
  has_portrait_crop?: boolean;
  has_reference_preview?: boolean;
  ai_availability?: AiAvailabilityStatus;
  logs?: ScreeningLogEntry[];
}

export interface ScreeningSummaryRow {
  screening_id: string;
  document_type: DocumentType;
  document_reference_id: string;
  holder_name: string;
  is_synthetic_specimen: boolean;
  specimen_label: string;
  screening_date: string;
  risk_score: number;
  risk_level: RiskLevel;
  screening_status: ReviewStatus;
  face_status: FaceVerificationResult['status'];
  tampering_status: TamperingDetectionResult['status'];
  validation_status: DocumentValidationResult['status'];
}

export interface DashboardStats {
  total_screened: number;
  low_risk: number;
  medium_risk: number;
  high_risk: number;
  pending_review: number;
  by_document_type: Record<DocumentType, number>;
}

export interface ScreeningConfig {
  passport_rule_preset: PassportRulePreset;
  expiry_warning_days: number;
  low_risk_max: number;
  medium_risk_max: number;
  face_match_threshold: number;
  weights: {
    expired_document: number;
    expiring_soon: number;
    invalid_format_field: number;
    mrz_checksum_mismatch: number;
    visa_inconsistency: number;
    editing_software_metadata: number;
    ela_tampering_anomaly: number;
    ai_visual_suspicious: number;
    face_mismatch: number;
    face_inconclusive: number;
    missing_required_field: number;
  };
}

export const DEFAULT_SCREENING_CONFIG: ScreeningConfig = {
  passport_rule_preset: 'synthetic_allowed',
  expiry_warning_days: 90,
  low_risk_max: 30,
  medium_risk_max: 60,
  face_match_threshold: 75,
  weights: {
    expired_document: 30,
    expiring_soon: 8,
    invalid_format_field: 12,
    mrz_checksum_mismatch: 25,
    visa_inconsistency: 15,
    editing_software_metadata: 18,
    ela_tampering_anomaly: 22,
    ai_visual_suspicious: 18,
    face_mismatch: 35,
    face_inconclusive: 10,
    missing_required_field: 6,
  },
};

export interface SpecimenDefinition {
  key: 'valid_passport' | 'valid_visa' | 'tampered_passport' | 'expired_licence';
  title: string;
  subtitle: string;
  document_type: DocumentType;
  expected_outcome: string;
  has_reference_face: boolean;
  reference_face_note: string;
}

export const SPECIMEN_CATALOG: readonly SpecimenDefinition[] = [
  {
    key: 'valid_passport',
    title: 'Valid Passport + Matching Face',
    subtitle: 'Republic of Aurelia · Mira Solis · Expires 2032',
    document_type: 'Passport',
    expected_outcome: 'Expected Low Risk · Valid MRZ · Face Match',
    has_reference_face: true,
    reference_face_note: 'Includes simulated checkpoint capture of same synthetic traveler',
  },
  {
    key: 'valid_visa',
    title: 'Valid Entry Visa',
    subtitle: 'Aurelia Multi-Entry Business Visa · 90-day stay',
    document_type: 'Visa',
    expected_outcome: 'Expected Low Risk · Consistent visa dates',
    has_reference_face: false,
    reference_face_note: 'Document-only screening (tests missing face handling)',
  },
  {
    key: 'tampered_passport',
    title: 'Altered Passport + Mismatched Face',
    subtitle: 'Recompressed DOB patch, editing metadata, different traveler',
    document_type: 'Passport',
    expected_outcome: 'Expected High Risk · ELA hotspot · Face No Match',
    has_reference_face: true,
    reference_face_note: 'Includes portrait of a different synthetic traveler (Daniel)',
  },
  {
    key: 'expired_licence',
    title: 'Expired Driving Licence',
    subtitle: 'Elena Sato · Expired 2023-08-14 · Missing authority field',
    document_type: 'Driving Licence',
    expected_outcome: 'Expected Medium Risk · Expired · Incomplete field',
    has_reference_face: false,
    reference_face_note: 'Document-only screening',
  },
] as const;

export function createEmptyOcrFields(): OcrFields {
  return {
    full_name: '',
    document_number: '',
    nationality: '',
    issuing_country: '',
    date_of_birth: '',
    gender: '',
    issue_date: '',
    expiry_date: '',
    visa_number: '',
    visa_type: '',
    entry_info: '',
    stay_duration: '',
    issuing_authority: '',
    document_class: '',
    mrz_line_1: '',
    mrz_line_2: '',
  };
}
