import { ArrowRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  DOCUMENT_TYPES,
  SPECIMEN_CATALOG,
  type DashboardStats,
  type RiskLevel,
  type ScreeningSummaryRow,
  type SpecimenDefinition,
} from '../../shared/types';
import { formatTimestamp } from '../lib/api';
import { StackedBar, StatusText, riskTextClass } from './StatusText';

export function DashboardView({
  stats,
  recent,
  loading,
  onStartNew,
  onLaunchSpecimen,
  onOpenRecord,
  onOpenHistory,
}: {
  stats: DashboardStats | null;
  recent: ScreeningSummaryRow[];
  loading: boolean;
  onStartNew: () => void;
  onLaunchSpecimen: (key: SpecimenDefinition['key']) => void;
  onOpenRecord: (screeningId: string) => void;
  onOpenHistory: () => void;
}) {
  const [riskFilter, setRiskFilter] = useState<'All' | RiskLevel>('All');

  const filteredRecent = useMemo(() => {
    if (riskFilter === 'All') return recent;
    return recent.filter((r) => r.risk_level === riskFilter);
  }, [recent, riskFilter]);

  const total = stats?.total_screened ?? 0;
  const low = stats?.low_risk ?? 0;
  const medium = stats?.medium_risk ?? 0;
  const high = stats?.high_risk ?? 0;

  return (
    <div className="space-y-6">
      {/* Intro heading row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight text-balance">
            Identity and travel document screening
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
            Screen passports, visas, identity cards, licences, and permits across OCR extraction, deterministic validation rules, image forensics, face comparison, and explainable risk scoring.
          </p>
        </div>
        <button
          type="button"
          onClick={onStartNew}
          className="px-4 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
        >
          Start New Screening
        </button>
      </div>

      {/* 4-column hairline-divided KPI strip (full-width row, single elevation) */}
      <section aria-label="Screening summary metrics" className="bg-white border border-slate-200 rounded-md">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-200">
          <div className="p-6">
            <p className="text-xs font-medium text-slate-500">Total documents screened</p>
            <p className="font-mono font-tabular text-3xl font-semibold text-slate-900 mt-2">
              {loading ? '—' : total}
            </p>
            <p className="text-xs text-slate-500 font-tabular mt-1">
              {stats?.pending_review ?? 0} awaiting officer review
            </p>
          </div>
          <div className="p-6">
            <p className="text-xs font-medium text-slate-500">Low-risk cases</p>
            <p className="font-mono font-tabular text-3xl font-semibold text-emerald-700 mt-2">
              {loading ? '—' : low}
            </p>
            <p className="text-xs text-slate-500 font-tabular mt-1">
              Score 0–30 · {total > 0 ? `${Math.round((low / total) * 100)}% of total` : 'No cases yet'}
            </p>
          </div>
          <div className="p-6">
            <p className="text-xs font-medium text-slate-500">Medium-risk cases</p>
            <p className="font-mono font-tabular text-3xl font-semibold text-amber-700 mt-2">
              {loading ? '—' : medium}
            </p>
            <p className="text-xs text-slate-500 font-tabular mt-1">
              Score 31–60 · {total > 0 ? `${Math.round((medium / total) * 100)}% of total` : 'No cases yet'}
            </p>
          </div>
          <div className="p-6">
            <p className="text-xs font-medium text-slate-500">High-risk cases</p>
            <p className="font-mono font-tabular text-3xl font-semibold text-red-700 mt-2">
              {loading ? '—' : high}
            </p>
            <p className="text-xs text-slate-500 font-tabular mt-1">
              Score 61–100 · {total > 0 ? `${Math.round((high / total) * 100)}% of total` : 'No cases yet'}
            </p>
          </div>
        </div>
      </section>

      {/* Main 2-column split (items-stretch) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Left: Recent screenings table or synthetic specimen launch pad */}
        <section className="xl:col-span-8 bg-white border border-slate-200 rounded-md flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Recent screenings</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Stored in local SQLite with masked reference IDs
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded border border-slate-200" role="group" aria-label="Filter recent screenings by risk">
                {(['All', 'Low', 'Medium', 'High'] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setRiskFilter(level)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      riskFilter === level
                        ? 'bg-white text-slate-900 border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900 border border-transparent'
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
              {total > 0 && (
                <button
                  type="button"
                  onClick={onOpenHistory}
                  className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  View all
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="p-6 space-y-3">
              {[0, 1, 2, 3].map((row) => (
                <div key={row} className="h-10 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : recent.length === 0 ? (
            <div className="p-6 flex-1 flex flex-col justify-between">
              <div className="py-4">
                <h3 className="text-sm font-semibold text-slate-900">No documents screened yet</h3>
                <p className="text-sm text-slate-600 mt-1 max-w-xl leading-relaxed">
                  To avoid fabricated results, the database starts empty. Upload an identity document or run one of the four synthetic test specimens below through the live pipeline.
                </p>
              </div>
              <div className="border-t border-slate-200 pt-4">
                <p className="text-xs font-medium text-slate-500 mb-3">
                  Quick-start synthetic test specimens (fictional records)
                </p>
                <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                  {SPECIMEN_CATALOG.map((spec) => (
                    <div key={spec.key} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">{spec.title}</p>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {spec.document_type} · {spec.expected_outcome}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onLaunchSpecimen(spec.key)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-blue-50 border border-slate-200 rounded transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
                      >
                        <span>Load specimen</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : filteredRecent.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No recent screenings match the {riskFilter} risk filter.
            </div>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 pl-6 pr-3">ID</th>
                    <th className="py-2.5 px-3">Document</th>
                    <th className="py-2.5 px-3">Holder</th>
                    <th className="py-2.5 px-3">Screened</th>
                    <th className="py-2.5 px-3 text-right">Score</th>
                    <th className="py-2.5 px-3">Risk</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 pl-3 pr-6 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredRecent.map((row) => (
                    <tr key={row.screening_id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2.5 pl-6 pr-3 font-mono font-tabular text-xs font-medium text-slate-900 whitespace-nowrap">
                        {row.screening_id}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="text-slate-900">{row.document_type}</span>
                        <span className="block text-xs text-slate-500 font-mono font-tabular">
                          {row.document_reference_id}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 max-w-[160px] truncate">
                        {row.holder_name}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 font-tabular whitespace-nowrap">
                        {formatTimestamp(row.screening_date)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono font-tabular font-semibold whitespace-nowrap ${riskTextClass(row.risk_level)}`}>
                        {row.risk_score}
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                        <StatusText label={row.risk_level} />
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                        <StatusText label={row.screening_status} showIcon={false} />
                      </td>
                      <td className="py-2.5 pl-3 pr-6 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenRecord(row.screening_id)}
                          className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] cursor-pointer"
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right: Risk distribution & pipeline scope */}
        <section className="xl:col-span-4 bg-white border border-slate-200 rounded-md flex flex-col divide-y divide-slate-200">
          <div className="p-6">
            <h2 className="text-base font-semibold text-slate-900">Risk distribution</h2>
            <div className="mt-4">
              <StackedBar
                ariaLabel={`Risk distribution: ${low} low, ${medium} medium, ${high} high`}
                segments={[
                  { value: low, color: '#047857' },
                  { value: medium, color: '#B45309' },
                  { value: high, color: '#B91C1C' },
                ]}
              />
            </div>
            <dl className="mt-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <dt className="text-emerald-700 font-medium">Low risk (0–30)</dt>
                <dd className="font-mono font-tabular text-slate-900">{low}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-amber-700 font-medium">Medium risk (31–60)</dt>
                <dd className="font-mono font-tabular text-slate-900">{medium}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-red-700 font-medium">High risk (61–100)</dt>
                <dd className="font-mono font-tabular text-slate-900">{high}</dd>
              </div>
            </dl>
          </div>

          <div className="p-6">
            <h2 className="text-sm font-semibold text-slate-900">Volume by document type</h2>
            <dl className="mt-3 space-y-2 text-xs">
              {DOCUMENT_TYPES.map((dt) => (
                <div key={dt} className="flex items-center justify-between">
                  <dt className="text-slate-600">{dt}</dt>
                  <dd className="font-mono font-tabular text-slate-900">
                    {stats?.by_document_type[dt] ?? 0}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="p-6 bg-slate-50 flex-1">
            <h2 className="text-sm font-semibold text-slate-900">Screening pipeline</h2>
            <ol className="mt-2.5 space-y-1.5 text-xs text-slate-600 leading-relaxed">
              <li><span className="font-mono font-tabular text-slate-900">1.</span> Image preprocessing and structured OCR extraction</li>
              <li><span className="font-mono font-tabular text-slate-900">2.</span> Rule validation, expiry, visa consistency, and MRZ check digits</li>
              <li><span className="font-mono font-tabular text-slate-900">3.</span> Error Level Analysis, EXIF metadata, and AI visual review</li>
              <li><span className="font-mono font-tabular text-slate-900">4.</span> Face detection, quality check, and similarity scoring</li>
            </ol>
            <p className="text-xs text-slate-500 mt-4 leading-relaxed">
              This system provides assistive screening indicators only. It never replaces authorized government verification or makes automated immigration decisions.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
