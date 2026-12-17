-- Identity Shield AI — SQLite Database Schema
-- Stores structured screening results, audit logs, and configurable rule weights.
-- Original identity document images and raw biometric images are intentionally NOT stored.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS screening_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  screening_id TEXT NOT NULL UNIQUE,
  document_type TEXT NOT NULL,
  document_reference_id TEXT NOT NULL,
  holder_name TEXT NOT NULL DEFAULT '',
  document_sha256_prefix TEXT NOT NULL DEFAULT '',
  is_synthetic_specimen INTEGER NOT NULL DEFAULT 0,
  specimen_label TEXT NOT NULL DEFAULT '',
  screening_date TEXT NOT NULL,
  extracted_data TEXT NOT NULL,
  validation_results TEXT NOT NULL,
  tampering_results TEXT NOT NULL,
  face_verification_results TEXT NOT NULL,
  risk_assessment TEXT NOT NULL,
  risk_score INTEGER NOT NULL,
  risk_level TEXT NOT NULL,
  screening_status TEXT NOT NULL DEFAULT 'Pending Review',
  reviewer_notes TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS screening_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  screening_id TEXT NOT NULL,
  module_name TEXT NOT NULL,
  result TEXT NOT NULL,
  remarks TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (screening_id) REFERENCES screening_records(screening_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS system_config (
  config_key TEXT PRIMARY KEY,
  config_value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_screening_records_date ON screening_records(screening_date DESC);
CREATE INDEX IF NOT EXISTS idx_screening_records_risk_level ON screening_records(risk_level);
CREATE INDEX IF NOT EXISTS idx_screening_logs_screening_id ON screening_logs(screening_id);
