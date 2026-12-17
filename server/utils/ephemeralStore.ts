export interface EphemeralPreviewBundle {
  createdAt: number;
  documentJpeg: Buffer;
  preprocessedPng: Buffer;
  elaPng: Buffer;
  elaVisionJpeg: Buffer;
  portraitCropJpeg: Buffer | null;
  referenceFaceJpeg: Buffer | null;
  photoCompareJpeg: Buffer | null;
}

const MAX_ENTRIES = 16;
const TTL_MS = 45 * 60 * 1000; // 45 minutes in RAM only — never written to disk

const store = new Map<string, EphemeralPreviewBundle>();

function pruneExpired(): void {
  const now = Date.now();
  for (const [key, bundle] of store.entries()) {
    if (now - bundle.createdAt > TTL_MS) {
      store.delete(key);
    }
  }
}

export function setEphemeralPreviews(
  screeningId: string,
  bundle: Omit<EphemeralPreviewBundle, 'createdAt'>
): void {
  pruneExpired();
  if (store.has(screeningId)) {
    store.delete(screeningId);
  }
  store.set(screeningId, { ...bundle, createdAt: Date.now() });
  while (store.size > MAX_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) {
      store.delete(oldestKey);
    } else {
      break;
    }
  }
}

export function getEphemeralPreviews(screeningId: string): EphemeralPreviewBundle | null {
  pruneExpired();
  const found = store.get(screeningId);
  if (!found) {
    return null;
  }
  // Refresh LRU recency
  store.delete(screeningId);
  store.set(screeningId, found);
  return found;
}

export function deleteEphemeralPreviews(screeningId: string): void {
  store.delete(screeningId);
}
