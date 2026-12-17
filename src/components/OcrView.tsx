import { ArrowRight, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  DocumentType,
  OcrFields,
  ScreeningRecord,
} from '../../shared/types';
import {
  previewUrl,
  purgeSessionPreviews,
  revalidateScreening,
} from '../lib/api';
import { AiUnavailableBanner, EmptyRecordState, StatusText } from './StatusText';

interface FieldSpec {
  key: keyof OcrFields;
  label: string;
  placeholder?: string;
  mono?: boolean;
  fullWidth?: boolean;
  required?: boolean;
}

function fieldsForDocumentType(docType: DocumentType): FieldSpec[] {
  switch (docType) {
    case 'Passport':
      return [
        { key: 'full_name', label: 'Full Name', required: true, fullWidth: true },
        { key: 'document_number', label: 'Passport Number', mono: true, required: true },
        { key: 'nationality', label: 'Nationality', required: true },
        { key: 'issuing_country', label: 'Issuing Country' },
        { key: 'gender', label: 'Gender', placeholder: 'M / F / X', required: true },
        { key: 'date_of_birth', label: 'Date of Birth', placeholder: 'YYYY-MM-DD', mono: true, required: true },
        { key: 'issue_date', label: 'Date of Issue', placeholder: 'YYYY-MM-DD', mono: true },
        { key: 'expiry_date', label: 'Date of Expiry', placeholder: 'YYYY-MM-DD', mono: true, required: true },
        { key: 'mrz_line_1', label: 'MRZ Line 1', mono: true, fullWidth: true },
        { key: 'mrz_line_2', label: 'MRZ Line 2', mono: true, fullWidth: true },
      ];
    case 'Visa':
      return [
        { key: 'visa_number', label: 'Visa Number', mono: true, required: true },
        { key: 'visa_type', label: 'Visa Type', required: true },
        { key: 'full_name', label: 'Holder Full Name', fullWidth: true },
        { key: 'entry_info', label: 'Entry Information', placeholder: 'Single / Double / Multiple', required: true },
        { key: 'stay_duration', label: 'Stay Duration', placeholder: 'e.g. 90 Days', required: true },
        { key: 'issue_date', label: 'Issue Date', placeholder: 'YYYY-MM-DD', mono: true },
        { key: 'expiry_date', label: 'Expiry Date', placeholder: 'YYYY-MM-DD', mono: true, required: true },
        { key: 'issuing_country', label: 'Issuing Country' },
        { key: 'nationality', label: 'Nationality' },
      ];
    case 'Driving Licence':
      return [
        { key: 'full_name', label: 'Full Name', required: true, fullWidth: true },
        { key: 'document_number', label: 'Licence Number', mono: true, required: true },
        { key: 'document_class', label: 'Licence Class' },
        { key: 'date_of_birth', label: 'Date of Birth', placeholder: 'YYYY-MM-DD', mono: true, required: true },
        { key: 'issue_date', label: 'Date of Issue', placeholder: 'YYYY-MM-DD', mono: true },
        { key: 'expiry_date', label: 'Date of Expiry', placeholder: 'YYYY-MM-DD', mono: true, required: true },
        { key: 'issuing_authority', label: 'Issuing Authority', required: true, fullWidth: true },
        { key: 'issuing_country', label: 'Issuing Country' },
      ];
    case 'National Identity Card':
      return [
        { key: 'full_name', label: 'Full Name', required: true, fullWidth: true },
        { key: 'document_number', label: 'ID Number', mono: true, required: true },
        { key: 'nationality', label: 'Nationality', required: true },
        { key: 'date_of_birth', label: 'Date of Birth', placeholder: 'YYYY-MM-DD', mono: true, required: true },
        { key: 'gender', label: 'Gender', placeholder: 'M / F / X' },
        { key: 'issue_date', label: 'Date of Issue', placeholder: 'YYYY-MM-DD', mono: true },
        { key: 'expiry_date', label: 'Date of Expiry', placeholder: 'YYYY-MM-DD', mono: true, required: true },
        { key: 'issuing_authority', label: 'Issuing Authority', fullWidth: true },
      ];
    case 'Travel Permit':
      return [
        { key: 'full_name', label: 'Full Name', required: true, fullWidth: true },
        { key: 'document_number', label: 'Permit Number', mono: true, required: true },
        { key: 'issuing_country', label: 'Issuing Country', required: true },
        { key: 'document_class', label: 'Permit Category' },
        { key: 'issue_date', label: 'Date of Issue', placeholder: 'YYYY-MM-DD', mono: true },
        { key: 'expiry_date', label: 'Date of Expiry', placeholder: 'YYYY-MM-DD', mono: true, required: true },
        { key: 'issuing_authority', label: 'Issuing Authority', fullWidth: true },
        { key: 'nationality', label: 'Nationality' },
      ];
  }
}

export function OcrView({
  record,
  hasHistory,
  onRecordUpdated,
  onNext,
  onStartNew,
  onOpenHistory,
}: {
  record: ScreeningRecord | null;
  hasHistory: boolean;
  onRecordUpdated: (updated: ScreeningRecord) => void;
  onNext: () => void;
  onStartNew: () => void;
  onOpenHistory: () => void;
}) {
  const [fields, setFields] = useState<OcrFields | null>(null);
  const [viewMode, setViewMode] = useState<'document' | 'preprocessed'>('document');
  const [imgFailed, setImgFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [purging, setPurging] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (record) {
      setFields({ ...record.ocr_extraction.fields });
      setImgFailed(!record.has_session_previews);
      setNotice(null);
    } else {
      setFields(null);
    }
  }, [record]);

  if (!record || !fields) {
    return (
      <EmptyRecordState
        title="No screening loaded for OCR review"
        description="Run a new document screening or select a previously saved record from Screening History to inspect and correct extracted fields."
        onStartNew={onStartNew}
        onOpenHistory={onOpenHistory}
        hasHistory={hasHistory}
      />
    );
  }

  const ocr = record.ocr_extraction;
  const specList = fieldsForDocumentType(record.document_type);

  const handleSave = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const updated = await revalidateScreening(record.screening_id, fields);
      onRecordUpdated(updated);
      setNotice({
        type: 'success',
        text: `Corrections saved. Validation and risk score recalculated (${updated.risk_score}/100, ${updated.risk_level} Risk).`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save corrections.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePurge = async () => {
    setPurging(true);
    try {
      await purgeSessionPreviews(record.screening_id);
      setImgFailed(true);
      onRecordUpdated({
        ...record,
        has_session_previews: false,
        has_ela_preview: false,
        has_preprocessed_preview: false,
        has_portrait_crop: false,
        has_reference_preview: false,
      });
      setNotice({
        type: 'success',
        text: 'Session preview images were cleared from server memory. Structured screening results remain in SQLite.',
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not purge session images.',
      });
    } finally {
      setPurging(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            OCR extraction results
          </h1>
          <p className="text-xs text-slate-500 mt-1 font-tabular">
            <span className="font-mono text-slate-800 font-medium">{record.screening_id}</span>
            {' · '}
            {record.document_type}
            {' · '}
            Estimated confidence <span className="font-mono text-slate-800">{ocr.confidence}%</span>
            {ocr.manually_edited ? ' · Manually edited' : ''}
            {record.is_synthetic_specimen ? ' · Synthetic test specimen' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onNext}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <span>Verification Results</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <AiUnavailableBanner record={record} onRecordUpdated={onRecordUpdated} />

      {notice && (
        <div
          role="status"
          className={`rounded-md border px-4 py-3 text-sm ${
            notice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Document preview & preprocessing steps */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
          <div className="px-6 py-4 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">Document image</h2>
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded border border-slate-200">
              <button
                type="button"
                onClick={() => setViewMode('document')}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                  viewMode === 'document'
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 border border-transparent'
                }`}
              >
                Normalized
              </button>
              <button
                type="button"
                onClick={() => setViewMode('preprocessed')}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                  viewMode === 'preprocessed'
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 border border-transparent'
                }`}
              >
                OCR Grayscale
              </button>
            </div>
          </div>

          <div className="p-6">
            {record.has_session_previews && !imgFailed ? (
              <div className="bg-slate-100 rounded overflow-hidden flex items-center justify-center min-h-[220px]">
                <img
                  src={previewUrl(record.screening_id, viewMode)}
                  alt={viewMode === 'document' ? 'Normalized identity document' : 'Preprocessed grayscale document for OCR'}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="max-h-96 w-auto object-contain"
                />
              </div>
            ) : (
              <div className="bg-slate-50 border border-slate-200 rounded px-6 py-12 text-center">
                <p className="text-sm font-medium text-slate-700">Preview not retained</p>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed max-w-xs mx-auto">
                  For privacy, original identity images are kept only in temporary server memory during the active session and are never written to disk.
                </p>
              </div>
            )}

            {record.has_session_previews && !imgFailed && (
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  disabled={purging}
                  onClick={handlePurge}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-red-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{purging ? 'Clearing...' : 'Clear session image from memory'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Extraction status</span>
              <StatusText label={ocr.status} />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">OCR engine</span>
              <span className="text-slate-900 font-medium text-right">
                {ocr.engine ?? 'Local Tesseract OCR'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Detected type</span>
              <span className="text-slate-900 font-medium">{ocr.detected_document_type}</span>
            </div>
            <div>
              <p className="text-slate-500 mb-1">Readability notes</p>
              <p className="text-slate-700 leading-relaxed">{ocr.readability_notes}</p>
            </div>
            <div>
              <p className="text-slate-500 mb-1">Preprocessing pipeline applied</p>
              <ul className="space-y-1 text-slate-700">
                {ocr.preprocessing_applied.map((step) => (
                  <li key={step}>· {step}</li>
                ))}
              </ul>
            </div>
          </div>

          {ocr.raw_text_snippet && (
            <div className="p-6">
              <p className="text-xs font-medium text-slate-500 mb-2">Raw extracted text snippet</p>
              <pre className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded p-3 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                {ocr.raw_text_snippet}
              </pre>
            </div>
          )}
        </section>

        {/* Right: Editable form */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
          <div className="px-6 py-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Extracted fields</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Review and correct any OCR misreads, then save to re-run validation and risk scoring.
              </p>
            </div>
            {ocr.missing_fields.length > 0 && (
              <span className="text-xs font-medium text-amber-700 whitespace-nowrap shrink-0">
                {ocr.missing_fields.length} required missing
              </span>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSave();
            }}
            className="divide-y divide-slate-200"
          >
            <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {specList.map((spec) => {
                const value = fields[spec.key];
                const isMissing = spec.required && !value.trim();
                return (
                  <div key={spec.key} className={spec.fullWidth ? 'sm:col-span-2' : ''}>
                    <label
                      htmlFor={`ocr-${spec.key}`}
                      className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1"
                    >
                      <span>{spec.label}</span>
                      {isMissing && (
                        <span className="text-amber-700 font-normal">Missing</span>
                      )}
                    </label>
                    <input
                      id={`ocr-${spec.key}`}
                      type="text"
                      value={value}
                      placeholder={spec.placeholder ?? ''}
                      onChange={(e) =>
                        setFields((prev) =>
                          prev ? { ...prev, [spec.key]: e.target.value } : prev
                        )
                      }
                      className={`w-full px-3 py-2 text-sm rounded border bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8] focus:ring-1 focus:ring-[#1D4ED8] ${
                        spec.mono ? 'font-mono font-tabular' : ''
                      } ${isMissing ? 'border-amber-400' : 'border-slate-300'}`}
                    />
                  </div>
                );
              })}
            </div>

            <div className="px-6 py-4 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Dates should use ISO format <span className="font-mono">YYYY-MM-DD</span>. All edits are recorded in the screening audit log.
              </p>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-[#0B1F3A] hover:bg-[#132C4F] disabled:opacity-60 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Corrections & Re-Validate'}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
