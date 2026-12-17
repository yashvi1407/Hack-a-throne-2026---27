import { ArrowRight, ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  DEFAULT_SCREENING_CONFIG,
  REVIEW_STATUSES,
  type PassportRulePreset,
  type ReviewStatus,
  type ScreeningConfig,
  type ScreeningRecord,
} from '../../shared/types';
import {
  formatTimestamp,
  saveReviewDecision,
  updateScreeningConfig,
} from '../lib/api';
import { AiUnavailableBanner, EmptyRecordState, RiskScoreGauge, StatusText } from './StatusText';

const PASSPORT_PRESET_LABELS: Record<PassportRulePreset, string> = {
  synthetic_allowed: 'Standard alphanumeric or synthetic test ID (SYN-...)',
  icao_standard: 'Strict ICAO (1–2 letters + 6–8 digits)',
  alphanumeric_6_12: 'Alphanumeric (6–12 characters)',
  numeric_8_10: 'Numeric only (8–10 digits)',
};

const WEIGHT_LABELS: Array<{ key: keyof ScreeningConfig['weights']; label: string }> = [
  { key: 'expired_document', label: 'Expired document' },
  { key: 'expiring_soon', label: 'Expiring soon' },
  { key: 'invalid_format_field', label: 'Invalid field format (each)' },
  { key: 'mrz_checksum_mismatch', label: 'MRZ check-digit or cross-check mismatch' },
  { key: 'visa_inconsistency', label: 'Visa consistency failure' },
  { key: 'editing_software_metadata', label: 'Editing software in metadata' },
  { key: 'ela_tampering_anomaly', label: 'ELA tampering hotspot (severe)' },
  { key: 'ai_visual_suspicious', label: 'AI visual review flagged suspicious' },
  { key: 'face_mismatch', label: 'Face verification no match' },
  { key: 'face_inconclusive', label: 'Face verification inconclusive' },
  { key: 'missing_required_field', label: 'Missing required field (each)' },
];

export function RiskView({
  record,
  config,
  hasHistory,
  onRecordUpdated,
  onConfigUpdated,
  onOpenReport,
  onStartNew,
  onOpenHistory,
}: {
  record: ScreeningRecord | null;
  config: ScreeningConfig;
  hasHistory: boolean;
  onRecordUpdated: (updated: ScreeningRecord) => void;
  onConfigUpdated: (updated: ScreeningConfig) => void;
  onOpenReport: () => void;
  onStartNew: () => void;
  onOpenHistory: () => void;
}) {
  const [decision, setDecision] = useState<ReviewStatus>('Pending Review');
  const [notes, setNotes] = useState('');
  const [savingReview, setSavingReview] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [showConfig, setShowConfig] = useState(false);
  const [draftConfig, setDraftConfig] = useState<ScreeningConfig>(config);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configMsg, setConfigMsg] = useState<string | null>(null);

  useEffect(() => {
    if (record) {
      setDecision(record.screening_status);
      setNotes(record.reviewer_notes);
      setReviewMsg(null);
    }
  }, [record]);

  useEffect(() => {
    setDraftConfig(config);
  }, [config]);

  if (!record) {
    return (
      <EmptyRecordState
        title="No screening loaded for risk assessment"
        description="Run a new screening or select an existing record from Screening History to inspect the explainable risk score and record a human review decision."
        onStartNew={onStartNew}
        onOpenHistory={onOpenHistory}
        hasHistory={hasHistory}
      />
    );
  }

  const risk = record.risk_assessment;

  const handleSaveReview = async () => {
    setSavingReview(true);
    setReviewMsg(null);
    try {
      const updated = await saveReviewDecision(record.screening_id, decision, notes);
      onRecordUpdated(updated);
      setReviewMsg({ type: 'success', text: `Review decision saved as "${updated.screening_status}".` });
    } catch (err) {
      setReviewMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save review decision.',
      });
    } finally {
      setSavingReview(false);
    }
  };

  const handleSaveConfig = async (cfg: ScreeningConfig) => {
    setSavingConfig(true);
    setConfigMsg(null);
    try {
      const saved = await updateScreeningConfig(cfg);
      onConfigUpdated(saved);
      setConfigMsg('Scoring rules saved. New screenings and OCR re-validations will use these weights.');
    } catch (err) {
      setConfigMsg(err instanceof Error ? err.message : 'Failed to save scoring rules.');
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Risk assessment
          </h1>
          <p className="text-xs text-slate-500 mt-1 font-tabular">
            <span className="font-mono text-slate-800 font-medium">{record.screening_id}</span>
            {' · '}
            {record.document_type}
            {' · '}
            {record.holder_name}
            {record.is_synthetic_specimen ? ' · Synthetic test specimen' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenReport}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <span>Generate Report</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <AiUnavailableBanner record={record} onRecordUpdated={onRecordUpdated} />

      {/* Top focal score + module summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-md p-6 flex flex-col items-center justify-center text-center">
          <RiskScoreGauge
            score={risk.risk_score}
            level={risk.risk_level}
            lowMax={risk.thresholds_used.low_max}
            mediumMax={risk.thresholds_used.medium_max}
          />
          <p className="text-xs text-slate-600 mt-4 leading-relaxed">
            {risk.requires_human_review
              ? 'Secondary human review is recommended before any clearance action.'
              : 'No high-risk threshold crossed; review supporting findings before closing.'}
          </p>
        </section>

        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-md flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Module-wise status</h2>
            <span className="text-xs text-slate-500">
              Decision: <span className="text-slate-800 font-medium">{record.screening_status}</span>
            </span>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pl-6 pr-3">Module</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Points</th>
                  <th className="py-2.5 pl-3 pr-6">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {risk.module_summary.map((m) => (
                  <tr key={m.module_name}>
                    <td className="py-3 pl-6 pr-3 font-medium text-slate-900 whitespace-nowrap">
                      {m.module_name}
                    </td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap">
                      <StatusText label={m.status} />
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-tabular text-xs font-semibold text-slate-900 whitespace-nowrap">
                      +{m.points_added}
                    </td>
                    <td className="py-3 pl-3 pr-6 text-xs text-slate-600 leading-relaxed">
                      {m.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-600">
            {risk.disclaimer}
          </div>
        </section>
      </div>

      {/* Detailed contributing factors */}
      <section className="bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
        <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Why this score was generated
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Every point is traceable to a deterministic rule, heuristic forensic signal, or AI-assisted observation (capped at 100).
            </p>
          </div>
          <span className="font-mono font-tabular text-sm font-semibold text-slate-900">
            Total: {risk.risk_score} / 100
          </span>
        </div>

        {risk.factors.length === 0 ? (
          <div className="p-6 text-sm text-slate-600">
            No risk-increasing factors were triggered across the evaluated modules.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pl-6 pr-3">Factor</th>
                  <th className="py-2.5 px-3">Source module</th>
                  <th className="py-2.5 px-3">Evidence type</th>
                  <th className="py-2.5 px-3 text-right">Weight</th>
                  <th className="py-2.5 pl-3 pr-6">Explanation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {risk.factors.map((f) => (
                  <tr key={f.id}>
                    <td className="py-3 pl-6 pr-3 font-medium text-slate-900">{f.title}</td>
                    <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">{f.source_module}</td>
                    <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">{f.evidence_type}</td>
                    <td className="py-3 px-3 text-right font-mono font-tabular text-xs font-semibold text-red-700 whitespace-nowrap">
                      +{f.points}
                    </td>
                    <td className="py-3 pl-3 pr-6 text-xs text-slate-600 leading-relaxed">{f.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {risk.missing_evidence_notes.length > 0 && (
          <div className="p-6 bg-slate-50">
            <h3 className="text-xs font-semibold text-slate-900 mb-1.5">
              Missing evidence notes (not treated as proof of fraud)
            </h3>
            <ul className="space-y-1 text-xs text-slate-600">
              {risk.missing_evidence_notes.map((note, idx) => (
                <li key={idx}>· {note}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Human review panel */}
      <section className="bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
        <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Human officer review</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Record a manual disposition. Automated outputs never approve or deny entry on their own.
            </p>
          </div>
          {record.reviewed_at && (
            <span className="text-xs text-slate-500 font-tabular">
              Last reviewed {formatTimestamp(record.reviewed_at)}
            </span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSaveReview();
          }}
          className="p-6 space-y-4"
        >
          {reviewMsg && (
            <div
              role="status"
              className={`rounded border px-3 py-2 text-xs ${
                reviewMsg.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {reviewMsg.text}
            </div>
          )}

          <div>
            <span className="block text-xs font-medium text-slate-700 mb-2">Disposition</span>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Review disposition">
              {REVIEW_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  role="radio"
                  aria-checked={decision === st}
                  onClick={() => setDecision(st)}
                  className={`px-3 py-2 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    decision === st
                      ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="reviewer-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Reviewer remarks
            </label>
            <textarea
              id="reviewer-notes"
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summarize physical inspection, secondary verification outcome, or reason for escalation..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded focus:outline-none focus:border-[#1D4ED8] focus:ring-1 focus:ring-[#1D4ED8]"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingReview}
              className="px-4 py-2 text-sm font-medium text-white bg-[#0B1F3A] hover:bg-[#132C4F] disabled:opacity-60 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {savingReview ? 'Saving...' : 'Save Review Decision'}
            </button>
          </div>
        </form>
      </section>

      {/* Collapsible configurable scoring rules & thresholds */}
      <section className="bg-white border border-slate-200 rounded-md">
        <button
          type="button"
          onClick={() => setShowConfig((v) => !v)}
          className="w-full px-6 py-4 flex items-center justify-between text-left hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Configure validation rules & scoring weights
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Customize passport format rule, risk thresholds, face match cutoff, and point weights.
            </p>
          </div>
          {showConfig ? (
            <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
          )}
        </button>

        {showConfig && (
          <div className="px-6 py-5 border-t border-slate-200 space-y-5">
            {configMsg && (
              <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                {configMsg}
              </p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="md:col-span-2">
                <label htmlFor="cfg-passport-rule" className="block text-xs font-medium text-slate-700 mb-1">
                  Passport number format rule
                </label>
                <select
                  id="cfg-passport-rule"
                  value={draftConfig.passport_rule_preset}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({
                      ...prev,
                      passport_rule_preset: e.target.value as PassportRulePreset,
                    }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white"
                >
                  {(Object.keys(PASSPORT_PRESET_LABELS) as PassportRulePreset[]).map((k) => (
                    <option key={k} value={k}>
                      {PASSPORT_PRESET_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="cfg-low-max" className="block text-xs font-medium text-slate-700 mb-1">
                  Low-risk max (10–50)
                </label>
                <input
                  id="cfg-low-max"
                  type="number"
                  min={10}
                  max={50}
                  value={draftConfig.low_risk_max}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, low_risk_max: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 text-sm font-mono font-tabular border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="cfg-med-max" className="block text-xs font-medium text-slate-700 mb-1">
                  Medium-risk max (20–90)
                </label>
                <input
                  id="cfg-med-max"
                  type="number"
                  min={20}
                  max={90}
                  value={draftConfig.medium_risk_max}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, medium_risk_max: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 text-sm font-mono font-tabular border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="cfg-expiry-days" className="block text-xs font-medium text-slate-700 mb-1">
                  Expiry warning (days)
                </label>
                <input
                  id="cfg-expiry-days"
                  type="number"
                  min={7}
                  max={365}
                  value={draftConfig.expiry_warning_days}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({
                      ...prev,
                      expiry_warning_days: Number(e.target.value),
                    }))
                  }
                  className="w-full px-3 py-2 text-sm font-mono font-tabular border border-slate-300 rounded"
                />
              </div>
              <div>
                <label htmlFor="cfg-face-thresh" className="block text-xs font-medium text-slate-700 mb-1">
                  Face match cutoff (%)
                </label>
                <input
                  id="cfg-face-thresh"
                  type="number"
                  min={40}
                  max={95}
                  value={draftConfig.face_match_threshold}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({
                      ...prev,
                      face_match_threshold: Number(e.target.value),
                    }))
                  }
                  className="w-full px-3 py-2 text-sm font-mono font-tabular border border-slate-300 rounded"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <p className="text-xs font-semibold text-slate-900 mb-3">Factor point weights (0–60)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {WEIGHT_LABELS.map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-3">
                    <label htmlFor={`w-${item.key}`} className="text-xs text-slate-700 truncate">
                      {item.label}
                    </label>
                    <input
                      id={`w-${item.key}`}
                      type="number"
                      min={0}
                      max={60}
                      value={draftConfig.weights[item.key]}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          weights: {
                            ...prev.weights,
                            [item.key]: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-20 px-2.5 py-1.5 text-xs font-mono font-tabular text-right border border-slate-300 rounded shrink-0"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={savingConfig}
                onClick={() => {
                  const defaults = structuredClone(DEFAULT_SCREENING_CONFIG);
                  setDraftConfig(defaults);
                  void handleSaveConfig(defaults);
                }}
                className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded cursor-pointer"
              >
                Reset Defaults
              </button>
              <button
                type="button"
                disabled={savingConfig}
                onClick={() => void handleSaveConfig(draftConfig)}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded cursor-pointer"
              >
                {savingConfig ? 'Saving...' : 'Save Rules'}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
