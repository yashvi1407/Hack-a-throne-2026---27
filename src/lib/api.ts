import type {
  DashboardStats,
  DocumentType,
  OcrFields,
  ReviewStatus,
  RiskLevel,
  ScreeningConfig,
  ScreeningRecord,
  ScreeningSummaryRow,
  SpecimenDefinition,
} from '../../shared/types';

async function parseApiResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) {
        message = body.error;
      }
    } catch {
      // keep fallback message
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function fetchDashboard(): Promise<{
  stats: DashboardStats;
  recent: ScreeningSummaryRow[];
}> {
  const res = await fetch('/api/dashboard', { cache: 'no-store' });
  return parseApiResponse(res);
}

export async function fetchScreenings(params?: {
  riskLevel?: RiskLevel | '';
  documentType?: DocumentType | '';
  search?: string;
}): Promise<ScreeningSummaryRow[]> {
  const qs = new URLSearchParams();
  if (params?.riskLevel) qs.set('riskLevel', params.riskLevel);
  if (params?.documentType) qs.set('documentType', params.documentType);
  if (params?.search?.trim()) qs.set('search', params.search.trim());
  const query = qs.toString();
  const res = await fetch(`/api/screenings${query ? `?${query}` : ''}`, { cache: 'no-store' });
  const data = await parseApiResponse<{ items: ScreeningSummaryRow[] }>(res);
  return data.items;
}

export async function fetchScreeningById(screeningId: string): Promise<ScreeningRecord> {
  const res = await fetch(`/api/screenings/${encodeURIComponent(screeningId)}`, { cache: 'no-store' });
  return parseApiResponse(res);
}

export async function runScreeningPipeline(params: {
  documentType: DocumentType;
  documentFile: File;
  referenceFaceFile?: File | null;
  photoCompareFile?: File | null;
  specimenKey?: SpecimenDefinition['key'] | null;
  includeAiAnalysis?: boolean;
}): Promise<ScreeningRecord> {
  const form = new FormData();
  form.append('documentType', params.documentType);
  form.append('documentImage', params.documentFile);
  if (params.referenceFaceFile) {
    form.append('referenceFace', params.referenceFaceFile);
  }
  if (params.photoCompareFile) {
    form.append('photoCompareImage', params.photoCompareFile);
  }
  if (params.specimenKey) {
    form.append('specimenKey', params.specimenKey);
  }
  if (params.includeAiAnalysis === false) {
    form.append('includeAiAnalysis', 'false');
  }
  const res = await fetch('/api/screenings/run', {
    method: 'POST',
    body: form,
  });
  return parseApiResponse(res);
}

export async function retryAiChecks(screeningId: string): Promise<ScreeningRecord> {
  const res = await fetch(`/api/screenings/${encodeURIComponent(screeningId)}/retry-ai`, {
    method: 'POST',
  });
  return parseApiResponse(res);
}

export async function revalidateScreening(
  screeningId: string,
  fields: OcrFields
): Promise<ScreeningRecord> {
  const res = await fetch(`/api/screenings/${encodeURIComponent(screeningId)}/revalidate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  return parseApiResponse(res);
}

export async function saveReviewDecision(
  screeningId: string,
  screeningStatus: ReviewStatus,
  reviewerNotes: string
): Promise<ScreeningRecord> {
  const res = await fetch(`/api/screenings/${encodeURIComponent(screeningId)}/review`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      screening_status: screeningStatus,
      reviewer_notes: reviewerNotes,
    }),
  });
  return parseApiResponse(res);
}

export async function deleteScreening(screeningId: string): Promise<void> {
  const res = await fetch(`/api/screenings/${encodeURIComponent(screeningId)}`, {
    method: 'DELETE',
  });
  await parseApiResponse(res);
}

export async function purgeSessionPreviews(screeningId: string): Promise<void> {
  const res = await fetch(`/api/screenings/${encodeURIComponent(screeningId)}/purge-previews`, {
    method: 'POST',
  });
  await parseApiResponse(res);
}

export async function fetchScreeningConfig(): Promise<ScreeningConfig> {
  const res = await fetch('/api/config/rules', { cache: 'no-store' });
  return parseApiResponse(res);
}

export async function updateScreeningConfig(config: ScreeningConfig): Promise<ScreeningConfig> {
  const res = await fetch('/api/config/rules', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return parseApiResponse(res);
}

export async function fetchSpecimenAsFile(
  assetKey: string,
  filename: string
): Promise<File> {
  const res = await fetch(`/api/specimens/${encodeURIComponent(assetKey)}`);
  if (!res.ok) {
    throw new Error('Could not load synthetic specimen image.');
  }
  const blob = await res.blob();
  return new File([blob], filename, { type: 'image/jpeg' });
}

export async function downloadReportFile(screeningId: string, format: 'pdf' | 'json'): Promise<void> {
  const res = await fetch(`/api/screenings/${encodeURIComponent(screeningId)}/report.${format}`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    let message = `Failed to download ${format.toUpperCase()} report.`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${screeningId}-screening-report.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function previewUrl(
  screeningId: string,
  kind: 'document' | 'preprocessed' | 'ela' | 'portrait' | 'reference'
): string {
  return `/api/screenings/${encodeURIComponent(screeningId)}/preview/${kind}`;
}
