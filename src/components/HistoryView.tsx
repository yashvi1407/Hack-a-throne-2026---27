import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  DOCUMENT_TYPES,
  type DocumentType,
  type RiskLevel,
  type ScreeningSummaryRow,
} from '../../shared/types';
import { deleteScreening, fetchScreenings, formatTimestamp } from '../lib/api';
import { StatusText, riskTextClass } from './StatusText';

export function HistoryView({
  refreshToken,
  onOpenRecord,
  onOpenReport,
  onRecordDeleted,
  onStartNew,
}: {
  refreshToken: number;
  onOpenRecord: (screeningId: string) => void;
  onOpenReport: (screeningId: string) => void;
  onRecordDeleted: (screeningId: string) => void;
  onStartNew: () => void;
}) {
  const [rows, setRows] = useState<ScreeningSummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [riskFilter, setRiskFilter] = useState<'' | RiskLevel>('');
  const [typeFilter, setTypeFilter] = useState<'' | DocumentType>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const items = await fetchScreenings({
          riskLevel: riskFilter,
          documentType: typeFilter,
          search,
        });
        if (!cancelled) {
          setRows(items);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load screening history.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [riskFilter, typeFilter, search, refreshToken]);

  const handleConfirmDelete = async (screeningId: string) => {
    setDeletingId(screeningId);
    setError(null);
    try {
      await deleteScreening(screeningId);
      setRows((prev) => prev.filter((r) => r.screening_id !== screeningId));
      setConfirmDeleteId(null);
      onRecordDeleted(screeningId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete screening record.');
    } finally {
      setDeletingId(null);
    }
  };

  const hasFilters = Boolean(search.trim() || riskFilter || typeFilter);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
          Screening history
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Search, filter, inspect, or remove stored screening records and audit trails from SQLite.
        </p>
      </div>

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-md px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-md">
        {/* Filter toolbar */}
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, holder, reference..."
              aria-label="Search screening history"
              className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded focus:outline-none focus:border-[#1D4ED8] focus:ring-1 focus:ring-[#1D4ED8]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded border border-slate-200" role="group" aria-label="Filter by risk category">
              {(
                [
                  { value: '', label: 'All' },
                  { value: 'Low', label: 'Low' },
                  { value: 'Medium', label: 'Medium' },
                  { value: 'High', label: 'High' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => setRiskFilter(opt.value)}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                    riskFilter === opt.value
                      ? 'bg-white text-slate-900 border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900 border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by document type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as '' | DocumentType)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded bg-white"
            >
              <option value="">All document types</option>
              {DOCUMENT_TYPES.map((dt) => (
                <option key={dt} value={dt}>
                  {dt}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Table */}
        {loading ? (
          <div className="p-6 space-y-3">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-semibold text-slate-900">
              {hasFilters ? 'No matching records found' : 'No screening records yet'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {hasFilters
                ? 'Try clearing your search query or switching risk and document filters.'
                : 'Completed screenings will appear here automatically with downloadable reports.'}
            </p>
            {hasFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setRiskFilter('');
                  setTypeFilter('');
                }}
                className="mt-4 px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded cursor-pointer"
              >
                Clear filters
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartNew}
                className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded cursor-pointer"
              >
                Start New Screening
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pl-6 pr-3">Screening ID</th>
                  <th className="py-2.5 px-3">Date & time</th>
                  <th className="py-2.5 px-3">Document type</th>
                  <th className="py-2.5 px-3">Reference ID</th>
                  <th className="py-2.5 px-3">Holder</th>
                  <th className="py-2.5 px-3 text-right">Score</th>
                  <th className="py-2.5 px-3">Risk category</th>
                  <th className="py-2.5 px-3">Review</th>
                  <th className="py-2.5 pl-3 pr-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {rows.map((row) => (
                  <tr key={row.screening_id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-2.5 pl-6 pr-3 font-mono font-tabular text-xs font-medium text-slate-900 whitespace-nowrap">
                      {row.screening_id}
                      {row.is_synthetic_specimen && (
                        <span className="block font-sans text-[11px] font-normal text-slate-400">
                          Specimen
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 font-tabular whitespace-nowrap">
                      {formatTimestamp(row.screening_date)}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-800 whitespace-nowrap">
                      {row.document_type}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-tabular text-xs text-slate-700 whitespace-nowrap">
                      {row.document_reference_id}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-800 max-w-[160px] truncate">
                      {row.holder_name}
                    </td>
                    <td className={`py-2.5 px-3 text-right font-mono font-tabular text-sm font-semibold whitespace-nowrap ${riskTextClass(row.risk_level)}`}>
                      {row.risk_score}
                    </td>
                    <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                      <StatusText label={`${row.risk_level} Risk`} tone={row.risk_level === 'Low' ? 'positive' : row.risk_level === 'Medium' ? 'warning' : 'danger'} />
                    </td>
                    <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                      <StatusText label={row.screening_status} showIcon={false} />
                    </td>
                    <td className="py-2.5 pl-3 pr-6 text-right whitespace-nowrap">
                      {confirmDeleteId === row.screening_id ? (
                        <span className="inline-flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            disabled={deletingId === row.screening_id}
                            onClick={() => void handleConfirmDelete(row.screening_id)}
                            className="font-medium text-red-700 hover:text-red-900 cursor-pointer"
                          >
                            {deletingId === row.screening_id ? 'Deleting...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-3 text-xs">
                          <button
                            type="button"
                            onClick={() => onOpenRecord(row.screening_id)}
                            className="font-medium text-[#1D4ED8] hover:text-[#1E40AF] cursor-pointer"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenReport(row.screening_id)}
                            className="font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                          >
                            Report
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(row.screening_id)}
                            className="text-slate-500 hover:text-red-700 cursor-pointer"
                          >
                            Delete
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
