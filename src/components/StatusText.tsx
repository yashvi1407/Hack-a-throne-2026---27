import { AlertTriangle, Check, Loader2, Minus, RotateCw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { RiskLevel, ScreeningRecord } from '../../shared/types';
import { retryAiChecks } from '../lib/api';

export type StatusTone = 'positive' | 'warning' | 'danger' | 'neutral';

export function riskTone(level: RiskLevel): StatusTone {
  if (level === 'Low') return 'positive';
  if (level === 'Medium') return 'warning';
  return 'danger';
}

export function riskTextClass(level: RiskLevel): string {
  if (level === 'Low') return 'text-emerald-700';
  if (level === 'Medium') return 'text-amber-700';
  return 'text-red-700';
}

export function genericTone(status: string): StatusTone {
  const s = status.toLowerCase();
  if (
    s === 'passed' ||
    s === 'valid' ||
    s === 'clear' ||
    s === 'no anomaly' ||
    s === 'nominal' ||
    s === 'match' ||
    s === 'success' ||
    s === 'cleared' ||
    s === 'low' ||
    s === 'good'
  ) {
    return 'positive';
  }
  if (
    s === 'failed' ||
    s === 'expired' ||
    s === 'invalid' ||
    s === 'invalid format' ||
    s === 'flagged' ||
    s === 'suspicious' ||
    s === 'no match' ||
    s === 'unreadable' ||
    s === 'rejected' ||
    s === 'high' ||
    s === 'poor'
  ) {
    return 'danger';
  }
  if (
    s === 'warning' ||
    s === 'expiring soon' ||
    s === 'inconclusive' ||
    s === 'partial' ||
    s === 'incomplete' ||
    s === 'missing' ||
    s === 'notice' ||
    s === 'escalated' ||
    s === 'medium' ||
    s === 'moderate' ||
    s === 'fair' ||
    s === 'unavailable'
  ) {
    return 'warning';
  }
  return 'neutral';
}

const TONE_CLASSES: Record<StatusTone, string> = {
  positive: 'text-emerald-700',
  warning: 'text-amber-700',
  danger: 'text-red-700',
  neutral: 'text-slate-600',
};

/**
 * Clean, unboxed semantic status label with explicit icon + text (zero pill capsules).
 */
export function StatusText({
  label,
  tone,
  showIcon = true,
  className = '',
}: {
  label: string;
  tone?: StatusTone;
  showIcon?: boolean;
  className?: string;
}) {
  const resolved = tone ?? genericTone(label);
  return (
    <span className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${TONE_CLASSES[resolved]} ${className}`}>
      {showIcon && resolved === 'positive' && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {showIcon && resolved === 'warning' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {showIcon && resolved === 'danger' && <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {showIcon && resolved === 'neutral' && <Minus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}

/**
 * Accessible SVG semi-circular risk score gauge (0-100) using zero inline styles.
 */
export function RiskScoreGauge({
  score,
  level,
  lowMax,
  mediumMax,
}: {
  score: number;
  level: RiskLevel;
  lowMax: number;
  mediumMax: number;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const cx = 120;
  const cy = 112;
  const r = 88;
  const circumferenceHalf = Math.PI * r;
  const fillLength = (clamped / 100) * circumferenceHalf;

  const arcColor =
    level === 'Low' ? '#047857' : level === 'Medium' ? '#B45309' : '#B91C1C';

  // Threshold tick marks along semi-circle
  const tickCoords = (pct: number) => {
    const angle = Math.PI * (1 - pct / 100);
    return {
      x1: cx + (r - 10) * Math.cos(angle),
      y1: cy - (r - 10) * Math.sin(angle),
      x2: cx + (r + 10) * Math.cos(angle),
      y2: cy - (r + 10) * Math.sin(angle),
    };
  };
  const lowTick = tickCoords(lowMax);
  const medTick = tickCoords(mediumMax);

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox="0 0 240 132"
        className="w-60 h-auto"
        role="img"
        aria-label={`Risk score ${clamped} out of 100, ${level} risk`}
      >
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth="16"
          strokeLinecap="butt"
        />
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={arcColor}
          strokeWidth="16"
          strokeLinecap="butt"
          strokeDasharray={`${fillLength.toFixed(1)} ${circumferenceHalf.toFixed(1)}`}
        />
        <line
          x1={lowTick.x1.toFixed(1)}
          y1={lowTick.y1.toFixed(1)}
          x2={lowTick.x2.toFixed(1)}
          y2={lowTick.y2.toFixed(1)}
          stroke="#FFFFFF"
          strokeWidth="2.5"
        />
        <line
          x1={medTick.x1.toFixed(1)}
          y1={medTick.y1.toFixed(1)}
          x2={medTick.x2.toFixed(1)}
          y2={medTick.y2.toFixed(1)}
          stroke="#FFFFFF"
          strokeWidth="2.5"
        />
        <text
          x={cx}
          y={cy - 18}
          textAnchor="middle"
          fill="#0F172A"
          fontSize="40"
          fontWeight="600"
          fontFamily="IBM Plex Mono, monospace"
        >
          {clamped}
        </text>
        <text
          x={cx}
          y={cy + 2}
          textAnchor="middle"
          fill="#64748B"
          fontSize="12"
          fontFamily="Public Sans, sans-serif"
        >
          out of 100
        </text>
        <text x={cx - r} y={cy + 16} textAnchor="middle" fill="#64748B" fontSize="10" fontFamily="IBM Plex Mono, monospace">
          0
        </text>
        <text x={cx + r} y={cy + 16} textAnchor="middle" fill="#64748B" fontSize="10" fontFamily="IBM Plex Mono, monospace">
          100
        </text>
      </svg>
      <p className={`text-base font-semibold mt-1 ${riskTextClass(level)}`}>
        {level} Risk
      </p>
      <p className="text-xs text-slate-500 font-tabular mt-0.5">
        Low 0–{lowMax} · Medium {lowMax + 1}–{mediumMax} · High {mediumMax + 1}–100
      </p>
    </div>
  );
}

/**
 * Crisp SVG horizontal progress/similarity bar (no inline CSS styles).
 */
export function MeterBar({
  value,
  max = 100,
  threshold,
  color = '#1D4ED8',
  label,
}: {
  value: number;
  max?: number;
  threshold?: number;
  color?: string;
  label: string;
}) {
  const pct = Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0));
  const threshPct = threshold !== undefined ? Math.max(0, Math.min(100, (threshold / max) * 100)) : null;

  return (
    <svg
      viewBox="0 0 200 10"
      preserveAspectRatio="none"
      className="w-full h-2.5 block"
      role="img"
      aria-label={label}
    >
      <rect x="0" y="1" width="200" height="8" rx="1" fill="#E2E8F0" />
      <rect x="0" y="1" width={((pct / 100) * 200).toFixed(1)} height="8" rx="1" fill={color} />
      {threshPct !== null && (
        <line
          x1={((threshPct / 100) * 200).toFixed(1)}
          y1="0"
          x2={((threshPct / 100) * 200).toFixed(1)}
          y2="10"
          stroke="#0F172A"
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

/**
 * Multi-segment SVG stacked horizontal distribution bar.
 */
export function StackedBar({
  segments,
  ariaLabel,
}: {
  segments: Array<{ value: number; color: string }>;
  ariaLabel: string;
}) {
  const total = segments.reduce((acc, s) => acc + Math.max(0, s.value), 0);
  if (total <= 0) {
    return (
      <svg viewBox="0 0 300 12" preserveAspectRatio="none" className="w-full h-3 block" role="img" aria-label={ariaLabel}>
        <rect x="0" y="0" width="300" height="12" rx="1" fill="#E2E8F0" />
      </svg>
    );
  }
  let cursor = 0;
  return (
    <svg viewBox="0 0 300 12" preserveAspectRatio="none" className="w-full h-3 block" role="img" aria-label={ariaLabel}>
      {segments.map((seg, idx) => {
        const w = (Math.max(0, seg.value) / total) * 300;
        const x = cursor;
        cursor += w;
        if (w <= 0) return null;
        return <rect key={idx} x={x.toFixed(2)} y="0" width={w.toFixed(2)} height="12" fill={seg.color} />;
      })}
    </svg>
  );
}

export function EmptyRecordState({
  title,
  description,
  onStartNew,
  onOpenHistory,
  hasHistory,
}: {
  title: string;
  description: string;
  onStartNew: () => void;
  onOpenHistory: () => void;
  hasHistory: boolean;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-md p-10 text-center max-w-2xl mx-auto mt-6">
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      <p className="text-sm text-slate-600 mt-2 leading-relaxed">{description}</p>
      <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
        <button
          type="button"
          onClick={onStartNew}
          className="px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
        >
          Start New Screening
        </button>
        {hasHistory && (
          <button
            type="button"
            onClick={onOpenHistory}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            Select from History
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Clear inline notice shown when Gemini-based checks are temporarily unavailable
 * while local OCR, validation, ELA forensics, and SQLite persistence remain active.
 */
export function AiUnavailableBanner({
  record,
  onRecordUpdated,
}: {
  record: ScreeningRecord;
  onRecordUpdated?: (updated: ScreeningRecord) => void;
}) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const isUnavailable =
    record.ai_availability?.status === 'unavailable' ||
    record.tampering_detection.ai_visual_review.status === 'Unavailable' ||
    record.face_verification.status === 'Unavailable';

  useEffect(() => {
    setRetryError(null);
  }, [record.screening_id, isUnavailable]);

  if (!isUnavailable) {
    return null;
  }

  const detail =
    record.ai_availability?.message ||
    record.tampering_detection.ai_visual_review.unavailable_reason ||
    record.face_verification.unavailable_reason ||
    '';
  const retryAfter =
    record.ai_availability?.retry_after_seconds ??
    record.tampering_detection.ai_visual_review.retry_after_seconds ??
    null;

  const canRetry = Boolean(record.has_session_previews && onRecordUpdated);

  const handleRetry = async () => {
    if (!canRetry || !onRecordUpdated || inFlightRef.current) return;
    inFlightRef.current = true;
    setRetrying(true);
    setRetryError(null);
    try {
      const updated = await retryAiChecks(record.screening_id);
      onRecordUpdated(updated);
    } catch (err) {
      setRetryError(
        err instanceof Error ? err.message : 'Gemini AI checks are still unavailable.'
      );
    } finally {
      inFlightRef.current = false;
      setRetrying(false);
    }
  };

  return (
    <div
      role="status"
      className="bg-amber-50 border border-amber-200 rounded-md px-4 py-3 text-sm text-amber-900"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium text-amber-950">
              Gemini-based AI features are temporarily unavailable.
            </p>
            <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
              {detail ? `${detail} ` : ''}
              Local OCR, document validation, ELA image forensics, and SQLite records completed normally with 0 risk points added for unavailable AI checks.
              {retryAfter && retryAfter > 0 ? ` Suggested wait before retry: ~${retryAfter}s.` : ''}
            </p>
          </div>
        </div>
        {canRetry && (
          <button
            type="button"
            disabled={retrying}
            onClick={() => void handleRetry()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 hover:bg-amber-100/70 disabled:opacity-60 rounded transition-colors whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
          >
            {retrying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{retrying ? 'Retrying...' : 'Retry AI Checks'}</span>
          </button>
        )}
      </div>
      {retryError && (
        <p className="text-xs text-red-800 mt-2 pl-6">{retryError}</p>
      )}
    </div>
  );
}
