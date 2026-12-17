import { Check, Copy, Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ScreeningRecord, ScreeningSummaryRow } from '../../shared/types';
import {
  downloadReportFile,
  fetchScreenings,
  formatTimestamp,
  previewUrl,
} from '../lib/api';
import { AiUnavailableBanner, EmptyRecordState, StatusText, riskTextClass } from './StatusText';

export function ReportsView({
  record,
  refreshToken,
  onSelectRecordId,
  onRecordUpdated,
  onStartNew,
  onOpenHistory,
}: {
  record: ScreeningRecord | null;
  refreshToken: number;
  onSelectRecordId: (screeningId: string) => void;
  onRecordUpdated: (updated: ScreeningRecord) => void;
  onStartNew: () => void;
  onOpenHistory: () => void;
}) {
  const [options, setOptions] = useState<ScreeningSummaryRow[]>([]);
  const [downloading, setDownloading] = useState<'pdf' | 'json' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [elaFailed, setElaFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchScreenings()
      .then((items) => {
        if (!cancelled) setOptions(items);
      })
      .catch(() => {
        // leave options empty silently
      });
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  useEffect(() => {
    setElaFailed(!record?.has_ela_preview);
    setError(null);
  }, [record]);

  if (!record) {
    return (
      <EmptyRecordState
        title="No screening selected for report export"
        description="Complete a screening or choose an archived record from Screening History to generate a downloadable PDF or JSON report."
        onStartNew={onStartNew}
        onOpenHistory={onOpenHistory}
        hasHistory={options.length > 0}
      />
    );
  }

  const handleDownload = async (format: 'pdf' | 'json') => {
    setDownloading(format);
    setError(null);
    try {
      await downloadReportFile(record.screening_id, format);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloading(null);
    }
  };

  const jsonPreview = JSON.stringify(
    {
      screening_id: record.screening_id,
      document_type: record.document_type,
      document_reference_id: record.document_reference_id,
      is_synthetic_specimen: record.is_synthetic_specimen,
      screening_date: record.screening_date,
      screening_status: record.screening_status,
      ocr_extraction: {
        status: record.ocr_extraction.status,
        engine: record.ocr_extraction.engine ?? 'Local Tesseract OCR',
        name: record.ocr_extraction.fields.full_name,
        document_number: record.ocr_extraction.fields.document_number,
        visa_number: record.ocr_extraction.fields.visa_number,
        nationality: record.ocr_extraction.fields.nationality,
        date_of_birth: record.ocr_extraction.fields.date_of_birth,
        expiry_date: record.ocr_extraction.fields.expiry_date,
      },
      document_validation: {
        status: record.document_validation.status,
        expiry_check: record.document_validation.expiry_check,
        field_check: record.document_validation.field_check,
      },
      tampering_detection: {
        status: record.tampering_detection.status,
        findings: record.tampering_detection.findings,
      },
      face_verification: {
        status: record.face_verification.status,
        similarity_score: record.face_verification.similarity_score,
      },
      risk_assessment: {
        risk_score: record.risk_assessment.risk_score,
        risk_level: record.risk_assessment.risk_level,
        reasons: record.risk_assessment.reasons,
      },
    },
    null,
    2
  );

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonPreview);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Could not copy to clipboard in this browser.');
    }
  };

  const rawFields: Array<[string, string]> = [
    ['Full Name', record.ocr_extraction.fields.full_name],
    ['Document Number', record.ocr_extraction.fields.document_number],
    ['Visa Number', record.ocr_extraction.fields.visa_number],
    ['Visa Type', record.ocr_extraction.fields.visa_type],
    ['Entry Info', record.ocr_extraction.fields.entry_info],
    ['Stay Duration', record.ocr_extraction.fields.stay_duration],
    ['Nationality', record.ocr_extraction.fields.nationality],
    ['Issuing Country', record.ocr_extraction.fields.issuing_country],
    ['Issuing Authority', record.ocr_extraction.fields.issuing_authority],
    ['Date of Birth', record.ocr_extraction.fields.date_of_birth],
    ['Gender', record.ocr_extraction.fields.gender],
    ['Issue Date', record.ocr_extraction.fields.issue_date],
    ['Expiry Date', record.ocr_extraction.fields.expiry_date],
  ];
  const populatedFields = rawFields.filter(([, v]) => Boolean(v.trim()));

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Report generation
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Export an auditable PDF screening dossier or structured JSON payload for the selected record.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {options.length > 0 && (
            <select
              aria-label="Select screening record"
              value={record.screening_id}
              onChange={(e) => onSelectRecordId(e.target.value)}
              className="px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
            >
              {options.map((opt) => (
                <option key={opt.screening_id} value={opt.screening_id}>
                  {opt.screening_id} — {opt.document_type} ({opt.risk_score}/100)
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={downloading !== null}
            onClick={() => void handleDownload('json')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{downloading === 'json' ? 'Exporting...' : 'Download JSON'}</span>
          </button>
          <button
            type="button"
            disabled={downloading !== null}
            onClick={() => void handleDownload('pdf')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{downloading === 'pdf' ? 'Generating PDF...' : 'Download PDF Report'}</span>
          </button>
        </div>
      </div>

      <AiUnavailableBanner record={record} onRecordUpdated={onRecordUpdated} />

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-md px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Printable dossier preview */}
      <article className="bg-white border border-slate-200 rounded-md overflow-hidden max-w-4xl">
        <header className="bg-[#0B1F3A] text-white px-8 py-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-display text-lg font-semibold tracking-[0.01em]">Identity Shield AI</p>
            <p className="text-xs text-slate-300 mt-1">
              Document Screening & Risk Assessment Report
              {record.is_synthetic_specimen ? ' · Synthetic Test Specimen' : ''}
            </p>
          </div>
          <div className="text-left sm:text-right">
            <p className="font-mono font-tabular text-base font-semibold">{record.screening_id}</p>
            <p className="text-xs text-slate-300 font-tabular mt-0.5">
              {formatTimestamp(record.screening_date)}
            </p>
          </div>
        </header>

        <div className="divide-y divide-slate-200">
          {/* Summary band */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-slate-200 bg-slate-50">
            <div className="px-6 py-4">
              <p className="text-xs text-slate-500">Risk score</p>
              <p className={`font-mono font-tabular text-xl font-semibold mt-0.5 ${riskTextClass(record.risk_level)}`}>
                {record.risk_score} / 100
              </p>
            </div>
            <div className="px-6 py-4">
              <p className="text-xs text-slate-500">Category</p>
              <p className={`text-base font-semibold mt-1 ${riskTextClass(record.risk_level)}`}>
                {record.risk_level} Risk
              </p>
            </div>
            <div className="px-6 py-4">
              <p className="text-xs text-slate-500">Document type</p>
              <p className="text-sm font-semibold text-slate-900 mt-1">{record.document_type}</p>
            </div>
            <div className="px-6 py-4">
              <p className="text-xs text-slate-500">Review status</p>
              <p className="text-sm font-semibold text-slate-900 mt-1">{record.screening_status}</p>
            </div>
          </div>

          <div className="px-8 py-4 text-xs text-slate-600 leading-relaxed">
            Reference ID: <span className="font-mono text-slate-900">{record.document_reference_id}</span>
            {' · '}
            SHA-256 prefix: <span className="font-mono text-slate-900">{record.document_sha256_prefix || 'N/A'}</span>
            {' · '}
            Original images are not persisted on disk. This dossier is assistive and does not establish official authenticity or legal entry decisions.
          </div>

          {/* 1. Extracted info */}
          <div className="px-8 py-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
              <h2 className="text-sm font-semibold text-[#0B1F3A]">1. Extracted information</h2>
              <span className="text-xs text-slate-500">
                Engine: {record.ocr_extraction.engine ?? 'Local Tesseract OCR'}
              </span>
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 text-xs">
              {populatedFields.map(([label, val]) => (
                <div key={label}>
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="text-slate-900 font-medium mt-0.5 break-words">{val}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* 2. Module results */}
          <div className="px-8 py-6 space-y-3">
            <h2 className="text-sm font-semibold text-[#0B1F3A]">2. Module summary</h2>
            <div className="divide-y divide-slate-100 text-xs">
              {record.risk_assessment.module_summary.map((m) => (
                <div key={m.module_name} className="py-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-900 w-44">{m.module_name}</span>
                  <StatusText label={m.status} className="w-28" />
                  <span className="text-slate-600 flex-1 min-w-[200px]">{m.summary}</span>
                  <span className="font-mono font-tabular font-semibold text-slate-900">+{m.points_added}</span>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Warnings & contributing factors */}
          <div className="px-8 py-6 space-y-3">
            <h2 className="text-sm font-semibold text-[#0B1F3A]">3. Findings & risk rationale</h2>
            {record.risk_assessment.factors.length === 0 ? (
              <p className="text-xs text-slate-600">No warnings or risk-increasing factors were triggered.</p>
            ) : (
              <ul className="space-y-2 text-xs text-slate-700">
                {record.risk_assessment.factors.map((f) => (
                  <li key={f.id} className="leading-relaxed">
                    <span className="font-mono font-tabular font-semibold text-red-700">+{f.points}</span>
                    {' · '}
                    <span className="font-semibold text-slate-900">{f.title}</span>
                    {' '}
                    <span className="text-slate-500">({f.evidence_type})</span>
                    {' — '}
                    {f.detail}
                  </li>
                ))}
              </ul>
            )}

            {record.has_ela_preview && !elaFailed && (
              <div className="pt-3">
                <p className="text-xs text-slate-500 mb-1.5">
                  Embedded ELA heatmap (included in downloaded PDF while session preview remains active)
                </p>
                <img
                  src={previewUrl(record.screening_id, 'ela')}
                  alt="ELA heatmap included in report"
                  referrerPolicy="no-referrer"
                  onError={() => setElaFailed(true)}
                  className="max-w-sm w-full rounded bg-[#081426]"
                />
              </div>
            )}
          </div>

          {/* 4. Human review & audit log */}
          <div className="px-8 py-6 space-y-3">
            <h2 className="text-sm font-semibold text-[#0B1F3A]">4. Officer review & audit log</h2>
            <p className="text-xs text-slate-700">
              Disposition: <span className="font-semibold text-slate-900">{record.screening_status}</span>
              {record.reviewed_at ? ` · Updated ${formatTimestamp(record.reviewed_at)}` : ' · Not yet reviewed'}
            </p>
            {record.reviewer_notes && (
              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded p-3">
                {record.reviewer_notes}
              </p>
            )}
            {record.logs && record.logs.length > 0 && (
              <div className="pt-2">
                <p className="text-xs font-medium text-slate-500 mb-1.5">SQLite screening_logs</p>
                <ul className="space-y-1 text-xs font-mono font-tabular text-slate-600">
                  {record.logs.map((log) => (
                    <li key={log.id} className="leading-relaxed">
                      <span className="text-slate-400">{log.created_at.slice(0, 19).replace('T', ' ')}</span>
                      {' · '}
                      <span className="text-slate-900">{log.module_name}</span>
                      {' ('}
                      {log.result}
                      {'): '}
                      <span className="font-sans text-slate-600">{log.remarks}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </article>

      {/* Collapsible JSON payload */}
      <section className="bg-white border border-slate-200 rounded-md max-w-4xl">
        <div className="px-6 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Structured JSON output</h2>
          <button
            type="button"
            onClick={() => void handleCopyJson()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy JSON'}</span>
          </button>
        </div>
        <pre className="p-6 text-xs font-mono text-slate-800 bg-slate-50 overflow-x-auto max-h-96 leading-relaxed">
          {jsonPreview}
        </pre>
      </section>
    </div>
  );
}
