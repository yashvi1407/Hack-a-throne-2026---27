import { GoogleGenAI } from '@google/genai';

export const GEMINI_VISION_MODEL = 'gemini-4-hydrogen';

export type GeminiErrorKind =
  | 'missing_key'
  | 'auth'
  | 'rate_limit'
  | 'quota_exhausted'
  | 'not_found'
  | 'upstream';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

// Server-side cooldown circuit breaker so repeated user clicks do not spam Gemini during 429/quota exhaustion
let cooldownUntilMs = 0;
let cooldownKind: GeminiErrorKind = 'rate_limit';
let cooldownMessage = '';

// Sequential mutex (max 1 in-flight Gemini request at a time) to prevent burst RPM spikes
let requestQueue: Promise<unknown> = Promise.resolve();

// Bounded short-lived LRU cache keyed by SHA-256 hash of exact inputs (stores ONLY JSON outputs, never images)
const CACHE_MAX_ENTRIES = 24;
const CACHE_TTL_MS = 15 * 60 * 1000;
const responseCache = new Map<string, { createdAt: number; value: unknown }>();
const inFlightByKey = new Map<string, Promise<unknown>>();

function getCached<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > CACHE_TTL_MS) {
    responseCache.delete(key);
    return null;
  }
  responseCache.delete(key);
  responseCache.set(key, entry);
  return entry.value as T;
}

function setCached(key: string, value: unknown): void {
  if (responseCache.has(key)) {
    responseCache.delete(key);
  }
  responseCache.set(key, { createdAt: Date.now(), value });
  while (responseCache.size > CACHE_MAX_ENTRIES) {
    const oldest = responseCache.keys().next().value;
    if (oldest) responseCache.delete(oldest);
    else break;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw new GeminiServiceError(
      'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets to enable Gemini-based AI checks.',
      503,
      'missing_key',
      null
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

export class GeminiServiceError extends Error {
  readonly statusCode: number;
  readonly kind: GeminiErrorKind;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    statusCode: number,
    kind: GeminiErrorKind = 'upstream',
    retryAfterSeconds: number | null = null
  ) {
    super(message);
    this.name = 'GeminiServiceError';
    this.statusCode = statusCode;
    this.kind = kind;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface VisionImageInput {
  mimeType: 'image/jpeg' | 'image/png';
  buffer: Buffer;
}

export interface GeminiStatusSnapshot {
  configured: boolean;
  in_cooldown: boolean;
  retry_after_seconds: number;
  reason: string | null;
}

export function getGeminiStatus(): GeminiStatusSnapshot {
  const configured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const remainingMs = cooldownUntilMs - Date.now();
  if (!configured) {
    return {
      configured: false,
      in_cooldown: false,
      retry_after_seconds: 0,
      reason: 'GEMINI_API_KEY is not configured on the server.',
    };
  }
  if (remainingMs > 0) {
    return {
      configured: true,
      in_cooldown: true,
      retry_after_seconds: Math.ceil(remainingMs / 1000),
      reason: cooldownMessage || 'Gemini API is temporarily in cooldown after a rate limit or quota response.',
    };
  }
  return {
    configured: true,
    in_cooldown: false,
    retry_after_seconds: 0,
    reason: null,
  };
}

function extractRetryAfterSeconds(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const anyErr = err as {
    retryAfter?: unknown;
    headers?: { get?: (k: string) => string | null; [k: string]: unknown };
    response?: { headers?: { get?: (k: string) => string | null; [k: string]: unknown } };
    rawResponse?: { headers?: { get?: (k: string) => string | null; [k: string]: unknown } };
    httpMeta?: { response?: { headers?: { get?: (k: string) => string | null; [k: string]: unknown } } };
    message?: string;
  };

  const headers =
    anyErr.headers ??
    anyErr.response?.headers ??
    anyErr.rawResponse?.headers ??
    anyErr.httpMeta?.response?.headers;
  let raw: string | null = null;
  if (headers) {
    if (typeof headers.get === 'function') {
      raw = headers.get('retry-after') ?? headers.get('Retry-After');
    } else {
      const candidate = headers['retry-after'] ?? headers['Retry-After'];
      if (typeof candidate === 'string') raw = candidate;
    }
  }
  if (raw) {
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(600, Math.ceil(secs));
    }
    const dateMs = Date.parse(raw);
    if (!Number.isNaN(dateMs) && dateMs > Date.now()) {
      return Math.min(600, Math.ceil((dateMs - Date.now()) / 1000));
    }
  }

  // Some Google API error payloads embed "Please retry in 38.4s" or "retryDelay": "45s"
  const msg = typeof anyErr.message === 'string' ? anyErr.message : '';
  const match = /(?:retry\s+in|retryDelay["']?\s*:\s*["']?)(\d+(?:\.\d+)?)s/i.exec(msg);
  if (match) {
    const secs = Number(match[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(600, Math.ceil(secs));
    }
  }
  return null;
}

function classifyUpstreamError(err: unknown): GeminiServiceError {
  if (err instanceof GeminiServiceError) {
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const errObj = err as { status?: unknown; statusCode?: unknown; httpMeta?: { response?: { status?: unknown } } };
  const status =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.statusCode === 'number'
        ? errObj.statusCode
        : typeof errObj?.httpMeta?.response?.status === 'number'
          ? errObj.httpMeta.response.status
          : null;

  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|\b401\b|\b403\b/i.test(msg)) {
    return new GeminiServiceError(
      'Gemini API rejected the configured key. Verify GEMINI_API_KEY in Settings > Secrets.',
      403,
      'auth',
      null
    );
  }

  if (status === 429 || /RESOURCE_EXHAUSTED|\b429\b|quota|Too Many Requests|RATE_LIMIT/i.test(msg)) {
    const retryAfter = extractRetryAfterSeconds(err);
    const isHardQuota =
      /PerDay|daily|GenerateRequestsPerDay|limit:\s*0|exceeded your current quota|check your plan|billing/i.test(
        msg
      );
    if (isHardQuota) {
      const wait = retryAfter ?? 180;
      return new GeminiServiceError(
        'Gemini API quota has been exhausted. Local OCR, validation, and image forensics remain active.',
        429,
        'quota_exhausted',
        wait
      );
    }
    const wait = retryAfter ?? 60;
    return new GeminiServiceError(
      'Gemini API rate limit was reached. Local OCR, validation, and image forensics remain active.',
      429,
      'rate_limit',
      wait
    );
  }

  if (status === 404 || /NOT_FOUND|\b404\b/i.test(msg)) {
    return new GeminiServiceError(
      `Configured AI model (${GEMINI_VISION_MODEL}) was unavailable upstream.`,
      502,
      'not_found',
      null
    );
  }

  return new GeminiServiceError(
    'Gemini AI service encountered a temporary error. Local screening checks remain active.',
    502,
    'upstream',
    30
  );
}

function setCooldown(err: GeminiServiceError): void {
  if (err.kind === 'rate_limit' || err.kind === 'quota_exhausted') {
    const secs = err.retryAfterSeconds ?? (err.kind === 'quota_exhausted' ? 180 : 60);
    cooldownUntilMs = Date.now() + Math.min(600, Math.max(15, secs)) * 1000;
    cooldownKind = err.kind;
    cooldownMessage = err.message;
  } else if (err.kind === 'auth') {
    cooldownUntilMs = Date.now() + 60 * 1000;
    cooldownKind = 'auth';
    cooldownMessage = err.message;
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function enqueueSerial<T>(fn: () => Promise<T>): Promise<T> {
  const next = requestQueue.then(fn, fn);
  requestQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export interface StructuredVisionResult<T> {
  data: T;
  fromCache: boolean;
}

export async function runStructuredVisionInteraction<T>(params: {
  images: VisionImageInput[];
  prompt: string;
  systemInstruction: string;
  schema: Record<string, unknown>;
  thinkingLevel?: 'low' | 'medium';
  cacheKey?: string;
}): Promise<StructuredVisionResult<T>> {
  if (params.cacheKey) {
    const hit = getCached<T>(params.cacheKey);
    if (hit !== null) {
      return { data: hit, fromCache: true };
    }
    const existingFlight = inFlightByKey.get(params.cacheKey);
    if (existingFlight) {
      const data = (await existingFlight) as T;
      return { data, fromCache: true };
    }
  }

  const execute = (): Promise<T> =>
    enqueueSerial(async () => {
      // Re-check cache after waiting in queue
      if (params.cacheKey) {
        const hit = getCached<T>(params.cacheKey);
        if (hit !== null) return hit;
      }

      // Check circuit breaker before touching network
      const remainingMs = cooldownUntilMs - Date.now();
      if (remainingMs > 0) {
        throw new GeminiServiceError(
          cooldownMessage || 'Gemini API is temporarily unavailable due to rate limit or quota.',
          cooldownKind === 'auth' ? 403 : 429,
          cooldownKind,
          Math.ceil(remainingMs / 1000)
        );
      }

      const ai = getGeminiClient();

      const inputBlocks: Array<
        | { type: 'image'; mime_type: 'image/jpeg' | 'image/png'; data: string }
        | { type: 'text'; text: string }
      > = [
        ...params.images.map((img) => ({
          type: 'image' as const,
          mime_type: img.mimeType,
          data: img.buffer.toString('base64'),
        })),
        {
          type: 'text' as const,
          text: params.prompt,
        },
      ];

      // Controlled exponential backoff: at most 2 retries ONLY for short temporary rate limits / 503
      // Hard quota exhaustion and 4xx auth/not_found errors are NEVER retried.
      const maxRetries = 2;

      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          // Disable the SDK's hidden 4-retry backoff so only our single controlled retry loop runs
          const interaction = await ai.interactions.create(
            {
              model: GEMINI_VISION_MODEL,
              input: inputBlocks,
              system_instruction: params.systemInstruction,
              generation_config: {
                thinking_level: params.thinkingLevel ?? 'low',
              },
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: params.schema,
              } as unknown as Record<string, unknown>,
              store: false,
            },
            {
              retries: { strategy: 'none' },
              timeout_ms: 25000,
            }
          );

          const rawText = interaction.output_text?.trim();
          if (!rawText) {
            throw new GeminiServiceError(
              'Gemini AI returned an empty response.',
              502,
              'upstream',
              15
            );
          }

          const cleaned = rawText
            .replace(/^```json\s*/i, '')
            .replace(/^```\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();

          const parsed = JSON.parse(cleaned) as T;
          if (params.cacheKey) {
            setCached(params.cacheKey, parsed);
          }
          // Successful call clears any stale cooldown
          cooldownUntilMs = 0;
          return parsed;
        } catch (err) {
          const classified = classifyUpstreamError(err);

          // Never retry missing key, auth, not_found, or hard daily/plan quota exhaustion
          const canRetry =
            attempt < maxRetries &&
            (classified.kind === 'rate_limit' || classified.kind === 'upstream');

          // If server asked us to wait > 12s, skip sleeping/retrying and open cooldown immediately
          const explicitWait = extractRetryAfterSeconds(err);
          const waitTooLong = explicitWait !== null && explicitWait > 12;

          if (!canRetry || waitTooLong) {
            setCooldown(classified);
            throw classified;
          }

          const baseDelayMs = explicitWait !== null ? explicitWait * 1000 : 2000 * Math.pow(2, attempt);
          const jitterMs = Math.floor(Math.random() * 500);
          await sleep(Math.min(12000, baseDelayMs + jitterMs));
        }
      }

      throw new GeminiServiceError(
        'Gemini AI service did not respond after controlled retries.',
        502,
        'upstream',
        30
      );
    });

  const promise = execute();
  const cacheKey = params.cacheKey;
  if (cacheKey) {
    inFlightByKey.set(cacheKey, promise);
    promise.finally(() => inFlightByKey.delete(cacheKey)).catch(() => undefined);
  }
  const data = await promise;
  return { data, fromCache: false };
}
