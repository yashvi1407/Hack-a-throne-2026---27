import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SCREENING_CONFIG,
  type DashboardStats,
  type DocumentType,
  type DocumentValidationResult,
  type FaceVerificationResult,
  type OcrExtractionResult,
  type ReviewStatus,
  type RiskAssessmentResult,
  type RiskLevel,
  type ScreeningConfig,
  type ScreeningLogEntry,
  type ScreeningRecord,
  type ScreeningSummaryRow,
  type TamperingDetectionResult,
} from '../../shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'identity_shield.db');
const SCHEMA_PATH = path.resolve(process.cwd(), 'database', 'schema.sql');

let dbInstance: Database.Database | null = null;

interface RawRecordRow {
  id: number;
  screening_id: string;
  document_type: DocumentType;
  document_reference_id: string;
  holder_name: string;
  document_sha256_prefix: string;
  is_synthetic_specimen: number;
  specimen_label: string;
  screening_date: string;
  extracted_data: string;
  validation_results: string;
  tampering_results: string;
  face_verification_results: string;
  risk_assessment: string;
  risk_score: number;
  risk_level: RiskLevel;
  screening_status: ReviewStatus;
  reviewer_notes: string;
  reviewed_at: string | null;
}

export function initDatabase(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schemaSql);

  dbInstance = db;
  return db;
}

function getDb(): Database.Database {
  return initDatabase();
}

function safeJsonParse<T>(raw: string): T {
  return JSON.parse(raw) as T;
}

function mapRawRow(row: RawRecordRow, logs?: ScreeningLogEntry[]): ScreeningRecord {
  return {
    id: row.id,
    screening_id: row.screening_id,
    document_type: row.document_type,
    document_reference_id: row.document_reference_id,
    holder_name: row.holder_name,
    document_sha256_prefix: row.document_sha256_prefix,
    is_synthetic_specimen: row.is_synthetic_specimen === 1,
    specimen_label: row.specimen_label,
    screening_date: row.screening_date,
    ocr_extraction: safeJsonParse<OcrExtractionResult>(row.extracted_data),
    document_validation: safeJsonParse<DocumentValidationResult>(row.validation_results),
    tampering_detection: safeJsonParse<TamperingDetectionResult>(row.tampering_results),
    face_verification: safeJsonParse<FaceVerificationResult>(row.face_verification_results),
    risk_assessment: safeJsonParse<RiskAssessmentResult>(row.risk_assessment),
    risk_score: row.risk_score,
    risk_level: row.risk_level,
    screening_status: row.screening_status,
    reviewer_notes: row.reviewer_notes,
    reviewed_at: row.reviewed_at,
    logs,
  };
}

export function maskDocumentReference(rawRef: string, isSynthetic: boolean): string {
  const cleaned = rawRef.replace(/[^A-Za-z0-9-]/g, '').trim();
  if (!cleaned) {
    return 'UNREAD';
  }
  if (isSynthetic) {
    return cleaned.slice(0, 20);
  }
  if (cleaned.length <= 4) {
    return '****';
  }
  return `${cleaned.slice(0, 2)}${'*'.repeat(Math.max(2, cleaned.length - 5))}${cleaned.slice(-3)}`;
}

export function generateNextScreeningId(): string {
  const db = getDb();
  const row = db
    .prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM screening_records')
    .get() as { max_id: number };
  const nextNum = (row?.max_id ?? 0) + 1;
  return `SCR-${String(nextNum).padStart(4, '0')}`;
}

export interface InsertScreeningInput {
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
  screening_status: ReviewStatus;
  logs: Array<{ module_name: string; result: string; remarks: string }>;
}

export function insertScreeningRecord(input: InsertScreeningInput): ScreeningRecord {
  const db = getDb();

  const insertRecord = db.prepare(`
    INSERT INTO screening_records (
      screening_id,
      document_type,
      document_reference_id,
      holder_name,
      document_sha256_prefix,
      is_synthetic_specimen,
      specimen_label,
      screening_date,
      extracted_data,
      validation_results,
      tampering_results,
      face_verification_results,
      risk_assessment,
      risk_score,
      risk_level,
      screening_status,
      reviewer_notes,
      reviewed_at
    ) VALUES (
      @screening_id,
      @document_type,
      @document_reference_id,
      @holder_name,
      @document_sha256_prefix,
      @is_synthetic_specimen,
      @specimen_label,
      @screening_date,
      @extracted_data,
      @validation_results,
      @tampering_results,
      @face_verification_results,
      @risk_assessment,
      @risk_score,
      @risk_level,
      @screening_status,
      '',
      NULL
    )
  `);

  const insertLog = db.prepare(`
    INSERT INTO screening_logs (screening_id, module_name, result, remarks, created_at)
    VALUES (@screening_id, @module_name, @result, @remarks, @created_at)
  `);

  const tx = db.transaction(() => {
    insertRecord.run({
      screening_id: input.screening_id,
      document_type: input.document_type,
      document_reference_id: input.document_reference_id,
      holder_name: input.holder_name,
      document_sha256_prefix: input.document_sha256_prefix,
      is_synthetic_specimen: input.is_synthetic_specimen ? 1 : 0,
      specimen_label: input.specimen_label,
      screening_date: input.screening_date,
      extracted_data: JSON.stringify(input.ocr_extraction),
      validation_results: JSON.stringify(input.document_validation),
      tampering_results: JSON.stringify(input.tampering_detection),
      face_verification_results: JSON.stringify(input.face_verification),
      risk_assessment: JSON.stringify(input.risk_assessment),
      risk_score: input.risk_assessment.risk_score,
      risk_level: input.risk_assessment.risk_level,
      screening_status: input.screening_status,
    });

    const now = input.screening_date;
    for (const log of input.logs) {
      insertLog.run({
        screening_id: input.screening_id,
        module_name: log.module_name,
        result: log.result,
        remarks: log.remarks,
        created_at: now,
      });
    }
  });

  tx();
  const created = getScreeningById(input.screening_id);
  if (!created) {
    throw new Error('Failed to retrieve newly created screening record.');
  }
  return created;
}

export function getScreeningById(screeningId: string): ScreeningRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM screening_records WHERE screening_id = ?')
    .get(screeningId) as RawRecordRow | undefined;

  if (!row) {
    return null;
  }

  const logs = db
    .prepare('SELECT id, screening_id, module_name, result, remarks, created_at FROM screening_logs WHERE screening_id = ? ORDER BY id ASC')
    .all(screeningId) as ScreeningLogEntry[];

  return mapRawRow(row, logs);
}

export function listScreenings(filters?: {
  riskLevel?: RiskLevel;
  documentType?: DocumentType;
  search?: string;
}): ScreeningSummaryRow[] {
  const db = getDb();
  const conditions: string[] = [];
  const params: Record<string, string> = {};

  if (filters?.riskLevel) {
    conditions.push('risk_level = @risk_level');
    params.risk_level = filters.riskLevel;
  }
  if (filters?.documentType) {
    conditions.push('document_type = @document_type');
    params.document_type = filters.documentType;
  }
  if (filters?.search && filters.search.trim().length > 0) {
    conditions.push(
      '(LOWER(screening_id) LIKE @search OR LOWER(holder_name) LIKE @search OR LOWER(document_reference_id) LIKE @search)'
    );
    params.search = `%${filters.search.trim().toLowerCase()}%`;
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT
      screening_id,
      document_type,
      document_reference_id,
      holder_name,
      is_synthetic_specimen,
      specimen_label,
      screening_date,
      risk_score,
      risk_level,
      screening_status,
      json_extract(face_verification_results, '$.status') AS face_status,
      json_extract(tampering_results, '$.status') AS tampering_status,
      json_extract(validation_results, '$.status') AS validation_status
    FROM screening_records
    ${whereClause}
    ORDER BY id DESC
    LIMIT 200
  `;

  const rows = db.prepare(sql).all(params) as Array<
    Omit<ScreeningSummaryRow, 'is_synthetic_specimen'> & { is_synthetic_specimen: number }
  >;

  return rows.map((r) => ({
    ...r,
    is_synthetic_specimen: r.is_synthetic_specimen === 1,
  }));
}

export function updateScreeningRevalidation(params: {
  screening_id: string;
  document_reference_id: string;
  holder_name: string;
  ocr_extraction: OcrExtractionResult;
  document_validation: DocumentValidationResult;
  risk_assessment: RiskAssessmentResult;
}): ScreeningRecord | null {
  const db = getDb();
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const res = db
      .prepare(`
        UPDATE screening_records
        SET
          document_reference_id = @document_reference_id,
          holder_name = @holder_name,
          extracted_data = @extracted_data,
          validation_results = @validation_results,
          risk_assessment = @risk_assessment,
          risk_score = @risk_score,
          risk_level = @risk_level
        WHERE screening_id = @screening_id
      `)
      .run({
        screening_id: params.screening_id,
        document_reference_id: params.document_reference_id,
        holder_name: params.holder_name,
        extracted_data: JSON.stringify(params.ocr_extraction),
        validation_results: JSON.stringify(params.document_validation),
        risk_assessment: JSON.stringify(params.risk_assessment),
        risk_score: params.risk_assessment.risk_score,
        risk_level: params.risk_assessment.risk_level,
      });

    if (res.changes > 0) {
      db.prepare(`
        INSERT INTO screening_logs (screening_id, module_name, result, remarks, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        params.screening_id,
        'OCR Correction & Re-Validation',
        params.document_validation.status,
        `Updated extracted fields and recalculated risk score (${params.risk_assessment.risk_score}/100, ${params.risk_assessment.risk_level} Risk).`,
        now
      );
    }
  });

  tx();
  return getScreeningById(params.screening_id);
}

export function updateScreeningAiResults(params: {
  screening_id: string;
  document_reference_id: string;
  holder_name: string;
  ocr_extraction: OcrExtractionResult;
  document_validation: DocumentValidationResult;
  tampering_detection: TamperingDetectionResult;
  face_verification: FaceVerificationResult;
  risk_assessment: RiskAssessmentResult;
  log_remarks: string;
}): ScreeningRecord | null {
  const db = getDb();
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const res = db
      .prepare(`
        UPDATE screening_records
        SET
          document_reference_id = @document_reference_id,
          holder_name = @holder_name,
          extracted_data = @extracted_data,
          validation_results = @validation_results,
          tampering_results = @tampering_results,
          face_verification_results = @face_verification_results,
          risk_assessment = @risk_assessment,
          risk_score = @risk_score,
          risk_level = @risk_level
        WHERE screening_id = @screening_id
      `)
      .run({
        screening_id: params.screening_id,
        document_reference_id: params.document_reference_id,
        holder_name: params.holder_name,
        extracted_data: JSON.stringify(params.ocr_extraction),
        validation_results: JSON.stringify(params.document_validation),
        tampering_results: JSON.stringify(params.tampering_detection),
        face_verification_results: JSON.stringify(params.face_verification),
        risk_assessment: JSON.stringify(params.risk_assessment),
        risk_score: params.risk_assessment.risk_score,
        risk_level: params.risk_assessment.risk_level,
      });

    if (res.changes > 0) {
      db.prepare(`
        INSERT INTO screening_logs (screening_id, module_name, result, remarks, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        params.screening_id,
        'Gemini AI Retry',
        params.tampering_detection.ai_visual_review.status,
        params.log_remarks,
        now
      );
    }
  });

  tx();
  return getScreeningById(params.screening_id);
}

export function updateScreeningReview(params: {
  screening_id: string;
  screening_status: ReviewStatus;
  reviewer_notes: string;
}): ScreeningRecord | null {
  const db = getDb();
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const res = db
      .prepare(`
        UPDATE screening_records
        SET screening_status = ?, reviewer_notes = ?, reviewed_at = ?
        WHERE screening_id = ?
      `)
      .run(params.screening_status, params.reviewer_notes, now, params.screening_id);

    if (res.changes > 0) {
      db.prepare(`
        INSERT INTO screening_logs (screening_id, module_name, result, remarks, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        params.screening_id,
        'Human Review',
        params.screening_status,
        params.reviewer_notes.trim() || `Review status set to ${params.screening_status}.`,
        now
      );
    }
  });

  tx();
  return getScreeningById(params.screening_id);
}

export function deleteScreeningRecord(screeningId: string): boolean {
  const db = getDb();
  const res = db
    .prepare('DELETE FROM screening_records WHERE screening_id = ?')
    .run(screeningId);
  return res.changes > 0;
}

export function getDashboardStats(): DashboardStats {
  const db = getDb();
  const totals = db
    .prepare(`
      SELECT
        COUNT(*) AS total_screened,
        SUM(CASE WHEN risk_level = 'Low' THEN 1 ELSE 0 END) AS low_risk,
        SUM(CASE WHEN risk_level = 'Medium' THEN 1 ELSE 0 END) AS medium_risk,
        SUM(CASE WHEN risk_level = 'High' THEN 1 ELSE 0 END) AS high_risk,
        SUM(CASE WHEN screening_status = 'Pending Review' THEN 1 ELSE 0 END) AS pending_review
      FROM screening_records
    `)
    .get() as {
      total_screened: number;
      low_risk: number | null;
      medium_risk: number | null;
      high_risk: number | null;
      pending_review: number | null;
    };

  const typeRows = db
    .prepare('SELECT document_type, COUNT(*) AS cnt FROM screening_records GROUP BY document_type')
    .all() as Array<{ document_type: DocumentType; cnt: number }>;

  const byType: Record<DocumentType, number> = {
    Passport: 0,
    Visa: 0,
    'National Identity Card': 0,
    'Driving Licence': 0,
    'Travel Permit': 0,
  };
  for (const row of typeRows) {
    if (row.document_type in byType) {
      byType[row.document_type] = row.cnt;
    }
  }

  return {
    total_screened: totals.total_screened ?? 0,
    low_risk: totals.low_risk ?? 0,
    medium_risk: totals.medium_risk ?? 0,
    high_risk: totals.high_risk ?? 0,
    pending_review: totals.pending_review ?? 0,
    by_document_type: byType,
  };
}

export function getScreeningConfig(): ScreeningConfig {
  const db = getDb();
  const row = db
    .prepare('SELECT config_value FROM system_config WHERE config_key = ?')
    .get('screening_config') as { config_value: string } | undefined;

  if (!row) {
    return structuredClone(DEFAULT_SCREENING_CONFIG);
  }

  try {
    const parsed = JSON.parse(row.config_value) as Partial<ScreeningConfig>;
    return {
      ...DEFAULT_SCREENING_CONFIG,
      ...parsed,
      weights: {
        ...DEFAULT_SCREENING_CONFIG.weights,
        ...(parsed.weights ?? {}),
      },
    };
  } catch {
    return structuredClone(DEFAULT_SCREENING_CONFIG);
  }
}

export function saveScreeningConfig(config: ScreeningConfig): ScreeningConfig {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO system_config (config_key, config_value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(config_key) DO UPDATE SET
      config_value = excluded.config_value,
      updated_at = excluded.updated_at
  `).run('screening_config', JSON.stringify(config), now);
  return config;
}
