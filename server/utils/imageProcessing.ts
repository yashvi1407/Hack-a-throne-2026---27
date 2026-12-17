import crypto from 'node:crypto';
import sharp, { type Metadata } from 'sharp';
import type { BoundingBox } from '../../shared/types.ts';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_DIMENSION = 6000;
const MAX_PIXELS = 24_000_000;
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png']);

export class ImageValidationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ImageValidationError';
    this.statusCode = statusCode;
  }
}

export interface ValidatedImage {
  originalBuffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  sizeBytes: number;
  sha256Prefix: string;
}

function detectMagicMime(buf: Buffer): 'image/jpeg' | 'image/png' | null {
  if (buf.length < 12) {
    return null;
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  return null;
}

export async function validateUploadedImage(
  file: Express.Multer.File,
  label: string
): Promise<ValidatedImage> {
  if (!file.buffer || file.buffer.length === 0) {
    throw new ImageValidationError(`${label} file is empty.`);
  }
  if (file.buffer.length > MAX_UPLOAD_BYTES) {
    throw new ImageValidationError(`${label} exceeds the 8 MB upload limit.`, 413);
  }
  if (!ALLOWED_MIMES.has(file.mimetype.toLowerCase())) {
    throw new ImageValidationError(`${label} must be a JPG, JPEG, or PNG image.`);
  }

  const magicMime = detectMagicMime(file.buffer);
  if (!magicMime) {
    throw new ImageValidationError(
      `${label} file signature does not match a valid JPEG or PNG image.`
    );
  }

  let meta: Metadata;
  try {
    meta = await sharp(file.buffer, { limitInputPixels: MAX_PIXELS }).metadata();
  } catch {
    throw new ImageValidationError(`${label} could not be decoded as a valid image.`);
  }

  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width < 40 || height < 40) {
    throw new ImageValidationError(`${label} dimensions are too small (minimum 40×40 px).`);
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    throw new ImageValidationError(
      `${label} dimensions exceed safe processing limits (max 6000×6000 px).`,
      413
    );
  }

  const sha256Prefix = crypto
    .createHash('sha256')
    .update(file.buffer)
    .digest('hex')
    .slice(0, 16);

  return {
    originalBuffer: file.buffer,
    mimeType: magicMime,
    width,
    height,
    sizeBytes: file.buffer.length,
    sha256Prefix,
  };
}

export interface PreprocessedDocument {
  normalizedColorBuffer: Buffer;
  ocrGrayscaleBuffer: Buffer;
  displayWidth: number;
  displayHeight: number;
  stepsApplied: string[];
}

export async function preprocessForOcr(img: ValidatedImage): Promise<PreprocessedDocument> {
  const stepsApplied: string[] = ['EXIF auto-orientation'];

  let pipeline = sharp(img.originalBuffer, { limitInputPixels: MAX_PIXELS }).rotate();
  const orientedMeta = await pipeline.clone().metadata();
  const curW = orientedMeta.width ?? img.width;
  const curH = orientedMeta.height ?? img.height;

  const maxSide = 1280;
  if (curW > maxSide || curH > maxSide) {
    pipeline = pipeline.resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true });
    stepsApplied.push(`Downscaled to fit ${maxSide}px`);
  }

  const normalizedColorBuffer = await pipeline
    .clone()
    .jpeg({ quality: 88, chromaSubsampling: '4:4:4' })
    .toBuffer();

  const ocrGrayscaleBuffer = await pipeline
    .clone()
    .grayscale()
    .normalize({ lower: 2, upper: 98 })
    .sharpen({ sigma: 1.1, m1: 0.8, m2: 1.5 })
    .png({ compressionLevel: 6 })
    .toBuffer();

  stepsApplied.push('Grayscale luminance conversion', 'Adaptive contrast normalization (2–98%)', 'Unsharp text sharpening');

  const finalMeta = await sharp(normalizedColorBuffer).metadata();

  return {
    normalizedColorBuffer,
    ocrGrayscaleBuffer,
    displayWidth: finalMeta.width ?? curW,
    displayHeight: finalMeta.height ?? curH,
    stepsApplied,
  };
}

export async function normalizeFaceImage(img: ValidatedImage): Promise<Buffer> {
  return sharp(img.originalBuffer, { limitInputPixels: MAX_PIXELS })
    .rotate()
    .resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 86 })
    .toBuffer();
}

export async function cropPortraitRegion(
  normalizedBuffer: Buffer,
  bbox: BoundingBox | null
): Promise<Buffer | null> {
  if (!bbox) {
    return null;
  }
  const meta = await sharp(normalizedBuffer).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (w < 60 || h < 60) {
    return null;
  }

  // Add slight 8% padding around detected portrait for better context
  const padX = bbox.width * 0.08;
  const padY = bbox.height * 0.08;
  const left = Math.max(0, Math.floor((bbox.x - padX) * w));
  const top = Math.max(0, Math.floor((bbox.y - padY) * h));
  const right = Math.min(w, Math.ceil((bbox.x + bbox.width + padX) * w));
  const bottom = Math.min(h, Math.ceil((bbox.y + bbox.height + padY) * h));
  const cropW = right - left;
  const cropH = bottom - top;

  if (cropW < 36 || cropH < 36) {
    return null;
  }

  return sharp(normalizedBuffer)
    .extract({ left, top, width: cropW, height: cropH })
    .resize({ width: 420, height: 520, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 92 })
    .toBuffer();
}
