import { ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ScreeningConfig, ScreeningRecord } from '../../shared/types';
import { formatFileSize, previewUrl } from '../lib/api';
import { AiUnavailableBanner, EmptyRecordState, MeterBar, StatusText } from './StatusText';

type VerificationTab = 'all' | 'validation' | 'tampering' | 'face';

export function VerificationView({
  record,
  config,
  hasHistory,
  onRecordUpdated,
  onNext,
  onStartNew,
  onOpenHistory,
}: {
  record: ScreeningRecord | null;
  config: ScreeningConfig;
  hasHistory: boolean;
  onRecordUpdated: (updated: ScreeningRecord) => void;
  onNext: () => void;
  onStartNew: () => void;
  onOpenHistory: () => void;
}) {
  const [tab, setTab] = useState<VerificationTab>('all');
  const [elaFailed, setElaFailed] = useState(false);
  const [docFailed, setDocFailed] = useState(false);
  const [portraitFailed, setPortraitFailed] = useState(false);
  const [refFailed, setRefFailed] = useState(false);

  useEffect(() => {
    const avail = Boolean(record?.has_session_previews);
    setElaFailed(!avail);
    setDocFailed(!avail);
    setPortraitFailed(!avail);
    setRefFailed(!avail);
  }, [record]);

  if (!record) {
    return (
      <EmptyRecordState
        title="No screening loaded for verification"
        description="Complete a screening or choose a case from Screening History to inspect document validation checks, tampering forensics, and face verification."
        onStartNew={onStartNew}
        onOpenHistory={onOpenHistory}
        hasHistory={hasHistory}
      />
    );
  }

  const val = record.document_validation;
  const tamp = record.tampering_detection;
  const h = tamp.heuristic_forensics;
  const meta = tamp.metadata_analysis;
  const ai = tamp.ai_visual_review;
  const face = record.face_verification;
  const metadataEntries = Object.entries(meta.raw_tags);

  const showValidation = tab === 'all' || tab === 'validation';
  const showTampering = tab === 'all' || tab === 'tampering';
  const showFace = tab === 'all' || tab === 'face';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Verification results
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
          onClick={onNext}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <span>Risk Assessment</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <AiUnavailableBanner record={record} onRecordUpdated={onRecordUpdated} />

      {/* 3-module summary strip */}
      <section className="bg-white border border-slate-200 rounded-md">
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Module 2 · Document validation</p>
            <div className="mt-1.5 text-base">
              <StatusText label={val.status} />
            </div>
            <p className="text-xs text-slate-500 font-tabular mt-1">
              {val.passed_count} passed · {val.warning_count} warning · {val.failed_count} failed · {val.missing_count} missing
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Module 3 · Tampering detection</p>
            <div className="mt-1.5 text-base">
              <StatusText label={tamp.status} />
            </div>
            <p className="text-xs text-slate-500 font-tabular mt-1">
              ELA hotspot {h.ela_hotspot_ratio.toFixed(2)}× · {tamp.findings.length} finding(s)
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Module 4 · Face verification</p>
            <div className="mt-1.5 text-base">
              <StatusText label={face.status} />
            </div>
            <p className="text-xs text-slate-500 font-tabular mt-1">
              {face.similarity_score !== null
                ? `Estimated similarity ${face.similarity_score}%`
                : 'No similarity score computed'}
            </p>
          </div>
        </div>
      </section>

      {/* Module filter segmented control */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-md w-fit" role="tablist" aria-label="Filter verification modules">
        {(
          [
            { id: 'all', label: 'All Modules' },
            { id: 'validation', label: 'Document Validation' },
            { id: 'tampering', label: 'Tampering Forensics' },
            { id: 'face', label: 'Face Verification' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === item.id
                ? 'bg-white text-slate-900'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* MODULE 2: DOCUMENT VALIDATION */}
      {showValidation && (
        <section className="bg-white border border-slate-200 rounded-md">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                02. Document validation
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Deterministic rule checks · Expiry status: <span className="text-slate-800 font-medium">{val.expiry_check}</span>
              </p>
            </div>
            <StatusText label={val.status} className="text-sm" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pl-6 pr-3">Category</th>
                  <th className="py-2.5 px-3">Check</th>
                  <th className="py-2.5 px-3">Observed value</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 pl-3 pr-6">Explanation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {val.checks.map((chk) => (
                  <tr key={chk.rule_id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pl-6 pr-3 text-xs text-slate-500 whitespace-nowrap">
                      {chk.category}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                      {chk.label}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-tabular text-xs text-slate-700 max-w-[200px] truncate">
                      {chk.observed_value}
                    </td>
                    <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                      <StatusText label={chk.status} />
                    </td>
                    <td className="py-2.5 pl-3 pr-6 text-xs text-slate-600 leading-relaxed">
                      {chk.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-600">
            {val.authenticity_notice}
          </div>
        </section>
      )}

      {/* MODULE 3: DOCUMENT TAMPERING DETECTION */}
      {showTampering && (
        <section className="bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                03. Document tampering detection
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Heuristic pixel forensics and EXIF metadata are displayed separately from AI visual review.
              </p>
            </div>
            <StatusText label={tamp.status} className="text-sm" />
          </div>

          {/* ELA Heatmap side-by-side */}
          <div className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Error Level Analysis (heuristic recompression map)
              </h3>
              <span className="text-xs text-slate-500">
                Dark navy = low error · Amber/crimson = elevated error · Dashed box = flagged grid zone
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500 mb-1.5">Normalized document</p>
                {record.has_session_previews && !docFailed ? (
                  <div className="bg-slate-100 rounded overflow-hidden flex items-center justify-center min-h-[200px]">
                    <img
                      src={previewUrl(record.screening_id, 'document')}
                      alt="Normalized document for comparison"
                      referrerPolicy="no-referrer"
                      onError={() => setDocFailed(true)}
                      className="max-h-72 w-auto object-contain"
                    />
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded py-12 px-4 text-center text-xs text-slate-500">
                    Session image cleared or expired (not persisted to disk).
                  </div>
                )}
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500 mb-1.5">ELA heatmap (JPEG Q=90 differential)</p>
                {record.has_ela_preview && !elaFailed ? (
                  <div className="bg-[#081426] rounded overflow-hidden flex items-center justify-center min-h-[200px]">
                    <img
                      src={previewUrl(record.screening_id, 'ela')}
                      alt="Error Level Analysis forensic heatmap"
                      referrerPolicy="no-referrer"
                      onError={() => setElaFailed(true)}
                      className="max-h-72 w-auto object-contain"
                    />
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded py-12 px-4 text-center text-xs text-slate-500">
                    ELA heatmap expired from session memory. Quantitative metrics remain recorded below.
                  </div>
                )}
              </div>
            </div>

            {/* Numeric forensic metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-2 border-t border-slate-100">
              <div>
                <p className="text-xs text-slate-500">ELA mean diff</p>
                <p className="font-mono font-tabular text-sm font-semibold text-slate-900 mt-0.5">{h.ela_mean}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">ELA 99th pct</p>
                <p className="font-mono font-tabular text-sm font-semibold text-slate-900 mt-0.5">{h.ela_p99}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Hotspot ratio</p>
                <p className="font-mono font-tabular text-sm font-semibold text-slate-900 mt-0.5">{h.ela_hotspot_ratio.toFixed(2)}×</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Laplacian sharpness</p>
                <p className="font-mono font-tabular text-sm font-semibold text-slate-900 mt-0.5">{h.laplacian_sharpness}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Noise variance ratio</p>
                <p className="font-mono font-tabular text-sm font-semibold text-slate-900 mt-0.5">{h.noise_variance_ratio.toFixed(2)}×</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Portrait edge ratio</p>
                <p className="font-mono font-tabular text-sm font-semibold text-slate-900 mt-0.5">
                  {h.portrait_edge_discontinuity !== null ? `${h.portrait_edge_discontinuity.toFixed(2)}×` : 'N/A'}
                </p>
              </div>
            </div>

            {h.suspicious_regions.length > 0 && (
              <div className="overflow-x-auto pt-2">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Region</th>
                      <th className="py-2 px-3 font-medium">Signal</th>
                      <th className="py-2 px-3 font-medium">Severity</th>
                      <th className="py-2 px-3 font-medium">Coords (x, y, w, h)</th>
                      <th className="py-2 pl-3 font-medium">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {h.suspicious_regions.map((reg) => (
                      <tr key={reg.id}>
                        <td className="py-2 pr-3 font-mono font-medium text-slate-900 whitespace-nowrap">{reg.label}</td>
                        <td className="py-2 px-3 text-slate-700 whitespace-nowrap">{reg.source}</td>
                        <td className="py-2 px-3 whitespace-nowrap"><StatusText label={reg.severity} /></td>
                        <td className="py-2 px-3 font-mono font-tabular text-slate-600 whitespace-nowrap">
                          {Math.round(reg.x * 100)}%, {Math.round(reg.y * 100)}%, {Math.round(reg.width * 100)}%, {Math.round(reg.height * 100)}%
                        </td>
                        <td className="py-2 pl-3 text-slate-600">{reg.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 3 heuristic check pillars */}
          <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            <div className="p-6 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Photo replacement</h3>
                <StatusText label={h.photo_replacement_status} className="text-xs" />
              </div>
              <p className="text-xs text-slate-500">Heuristic check</p>
              <p className="text-xs text-slate-700 leading-relaxed">{h.photo_replacement_notes}</p>
              {h.photo_reference_comparison.provided && (
                <p className="text-xs text-slate-800 pt-2 border-t border-slate-100">
                  Archive photo compare:{' '}
                  <StatusText label={h.photo_reference_comparison.outcome} showIcon={false} />
                  {h.photo_reference_comparison.similarity_score !== null
                    ? ` (${h.photo_reference_comparison.similarity_score}%)`
                    : ''}
                  {' — '}
                  {h.photo_reference_comparison.notes}
                </p>
              )}
            </div>

            <div className="p-6 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Text manipulation</h3>
                <StatusText label={h.text_manipulation_status} className="text-xs" />
              </div>
              <p className="text-xs text-slate-500">Heuristic check</p>
              <p className="text-xs text-slate-700 leading-relaxed">{h.text_manipulation_notes}</p>
            </div>

            <div className="p-6 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Stamp appearance</h3>
                <StatusText label={h.stamp_check_status} className="text-xs" />
              </div>
              <p className="text-xs text-slate-500">
                Heuristic check · {h.stamp_candidate_count} ink tile(s)
              </p>
              <p className="text-xs text-slate-700 leading-relaxed">{h.stamp_check_notes}</p>
            </div>
          </div>

          {/* Metadata Analysis & AI Visual Review side-by-side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            <div className="p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Image metadata analysis</h3>
                <StatusText label={meta.status} className="text-xs" />
              </div>
              <p className="text-xs text-slate-500 font-mono font-tabular">
                {meta.format} · {meta.width}×{meta.height}px · {formatFileSize(meta.file_size_bytes)} · {meta.color_space}
                {meta.dpi ? ` · ${meta.dpi} DPI` : ''}
              </p>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs pt-1">
                <div>
                  <dt className="text-slate-500">EXIF block</dt>
                  <dd className="text-slate-900 font-medium">{meta.has_exif ? 'Present' : 'Absent'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Software tag</dt>
                  <dd className={`font-medium ${meta.editing_software_detected ? 'text-red-700' : 'text-slate-900'}`}>
                    {meta.software ?? 'None'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Device make / model</dt>
                  <dd className="text-slate-900">{[meta.make, meta.model].filter(Boolean).join(' ') || 'None'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Capture / modify date</dt>
                  <dd className="text-slate-900 font-mono font-tabular">
                    {meta.date_time_original?.slice(0, 19) || 'None'}
                  </dd>
                </div>
              </dl>
              <ul className="space-y-1 text-xs text-slate-700 pt-2 border-t border-slate-100">
                {meta.findings.map((f, i) => (
                  <li key={i} className="leading-relaxed">· {f}</li>
                ))}
              </ul>
              {metadataEntries.length > 0 && (
                <details className="pt-1">
                  <summary className="text-xs font-medium text-[#1D4ED8] cursor-pointer">
                    Inspect all extracted header tags ({metadataEntries.length})
                  </summary>
                  <dl className="mt-2 max-h-40 overflow-y-auto border border-slate-200 rounded bg-slate-50 p-3 space-y-1 text-xs">
                    {metadataEntries.map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-3">
                        <dt className="font-mono text-slate-500 shrink-0">{k}</dt>
                        <dd className="font-mono text-slate-800 truncate text-right">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              )}
            </div>

            <div className="p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">AI visual inspection</h3>
                <StatusText label={ai.status} className="text-xs" />
              </div>
              <p className="text-xs text-slate-500">
                Multimodal visual review (assistive, separate from pixel heuristics
                {ai.from_cache ? ' · served from cache' : ''})
              </p>
              <p className="text-sm text-slate-800 leading-relaxed">{ai.summary}</p>
              {ai.findings.length > 0 ? (
                <ul className="divide-y divide-slate-100 border-t border-slate-100">
                  {ai.findings.map((item, idx) => (
                    <li key={idx} className="py-2.5 text-xs space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{item.category}</span>
                        <StatusText label={item.severity} showIcon={false} />
                      </div>
                      <p className="text-slate-600 leading-relaxed">{item.observation}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-500 pt-1">
                  {ai.status === 'Unavailable'
                    ? 'AI visual inspection did not run because Gemini is temporarily unavailable.'
                    : ai.status === 'Skipped'
                      ? 'AI visual inspection was skipped for this screening.'
                      : 'No specific visual alteration findings reported.'}
                </p>
              )}
              <p className="text-xs text-slate-500 pt-2 border-t border-slate-100 leading-relaxed">
                {ai.disclaimer}
              </p>
            </div>
          </div>

          <div className="px-6 py-3.5 bg-slate-50 text-xs text-slate-600">
            {tamp.methodology_notice}
          </div>
        </section>
      )}

      {/* MODULE 4: FACE VERIFICATION */}
      {showFace && (
        <section className="bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                04. Face verification
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Compares document holder portrait against the separately supplied reference photograph.
              </p>
            </div>
            <StatusText label={face.status} className="text-sm" />
          </div>

          <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 grid grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500 mb-1.5">Document portrait</p>
                {record.has_session_previews && !portraitFailed ? (
                  <div className="bg-slate-100 rounded overflow-hidden aspect-[3/4] flex items-center justify-center">
                    <img
                      src={previewUrl(record.screening_id, record.has_portrait_crop ? 'portrait' : 'document')}
                      alt="Extracted document portrait"
                      referrerPolicy="no-referrer"
                      onError={() => setPortraitFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded aspect-[3/4] flex items-center justify-center p-3 text-center text-xs text-slate-500">
                    Not retained
                  </div>
                )}
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500 mb-1.5">Reference photo</p>
                {(record.has_reference_preview || face.status !== 'Not Run') && record.has_session_previews && !refFailed ? (
                  <div className="bg-slate-100 rounded overflow-hidden aspect-[3/4] flex items-center justify-center">
                    <img
                      src={previewUrl(record.screening_id, 'reference')}
                      alt="Reference traveler face photograph"
                      referrerPolicy="no-referrer"
                      onError={() => setRefFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded aspect-[3/4] flex items-center justify-center p-3 text-center text-xs text-slate-500">
                    {face.status === 'Not Run' && !record.has_reference_preview ? 'Not uploaded' : 'Not retained'}
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4">
              {face.similarity_score !== null ? (
                <div>
                  <div className="flex items-baseline justify-between gap-2 mb-1.5">
                    <span className="text-xs font-medium text-slate-500">Estimated facial similarity</span>
                    <span className="font-mono font-tabular text-2xl font-semibold text-slate-900">
                      {face.similarity_score}%
                    </span>
                  </div>
                  <MeterBar
                    value={face.similarity_score}
                    max={100}
                    threshold={config.face_match_threshold}
                    color={face.status === 'Match' ? '#047857' : '#B91C1C'}
                    label={`Facial similarity ${face.similarity_score} percent`}
                  />
                  <p className="text-xs text-slate-500 font-tabular mt-1.5">
                    Configured match threshold: {config.face_match_threshold}% (vertical mark)
                  </p>
                </div>
              ) : (
                <div className="py-2">
                  <p className="text-sm font-medium text-slate-900">
                    {face.status === 'Unavailable'
                      ? 'Automated face comparison temporarily unavailable'
                      : face.status === 'Not Run' && record.has_reference_preview
                        ? 'Automated comparison skipped — AI analysis disabled'
                        : face.status === 'Not Run'
                          ? 'Comparison skipped — no reference photograph provided'
                          : 'Faces could not be reliably compared'}
                  </p>
                </div>
              )}

              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-100 text-xs">
                <div>
                  <dt className="text-slate-500">Doc faces</dt>
                  <dd className="font-mono font-tabular text-sm font-semibold text-slate-900 mt-0.5">
                    {face.document_faces_detected}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Ref faces</dt>
                  <dd className="font-mono font-tabular text-sm font-semibold text-slate-900 mt-0.5">
                    {face.reference_faces_detected}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Doc quality</dt>
                  <dd className="mt-0.5"><StatusText label={face.document_face_quality} showIcon={false} /></dd>
                </div>
                <div>
                  <dt className="text-slate-500">Ref quality</dt>
                  <dd className="mt-0.5"><StatusText label={face.reference_face_quality} showIcon={false} /></dd>
                </div>
              </dl>

              <p className="text-sm text-slate-700 leading-relaxed">{face.comparison_notes}</p>

              {face.quality_warnings.length > 0 && (
                <div className="pt-2 border-t border-slate-100">
                  <p className="text-xs font-medium text-amber-700 mb-1">Quality / detection warnings</p>
                  <ul className="space-y-1 text-xs text-slate-700">
                    {face.quality_warnings.map((w, i) => (
                      <li key={i}>· {w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          <div className="px-6 py-3.5 bg-slate-50 text-xs text-slate-600">
            {face.disclaimer}
          </div>
        </section>
      )}
    </div>
  );
}
