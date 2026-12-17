import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { SpecimenDefinition } from '../../shared/types.ts';
import { computeMrzCheckDigit } from '../modules/documentValidation.ts';

const PORTRAIT_FILES = {
  mira: 'specimen_portrait_mira_1797508485293.jpg',
  daniel: 'specimen_portrait_daniel_1797508488242.jpg',
  elena: 'specimen_portrait_elena_1797508487618.jpg',
} as const;

async function loadPortraitBuffer(key: keyof typeof PORTRAIT_FILES): Promise<Buffer> {
  const filename = PORTRAIT_FILES[key];
  const candidates = [
    path.resolve(process.cwd(), 'src', 'assets', 'images', filename),
    path.resolve(process.cwd(), 'dist', 'src', 'assets', 'images', filename),
  ];
  for (const candidate of candidates) {
    try {
      return await fs.readFile(candidate);
    } catch {
      // try next candidate
    }
  }
  // Fallback solid neutral silhouette SVG if generated portrait is missing
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#d1d5db"/><circle cx="150" cy="145" r="56" fill="#64748b"/><path d="M55 380 C55 270 245 270 245 380 Z" fill="#475569"/></svg>`
    )
  )
    .jpeg({ quality: 92 })
    .toBuffer();
}

function padMrz(str: string, len: number): string {
  return str
    .toUpperCase()
    .replace(/[^A-Z0-9<]/g, '<')
    .padEnd(len, '<')
    .slice(0, len);
}

function buildPassportMrz(params: {
  issuing: string;
  surname: string;
  given: string;
  docNumber: string;
  nationality: string;
  dobYYMMDD: string;
  gender: 'F' | 'M';
  expYYMMDD: string;
}): { line1: string; line2: string } {
  const line1 = padMrz(`P<${params.issuing}${params.surname}<<${params.given}`, 44);
  const docField = padMrz(params.docNumber.replace(/[^A-Z0-9]/g, ''), 9);
  const docCd = computeMrzCheckDigit(docField);
  const dobCd = computeMrzCheckDigit(params.dobYYMMDD);
  const expCd = computeMrzCheckDigit(params.expYYMMDD);
  const opt = padMrz('', 14);
  const optCd = computeMrzCheckDigit(opt);
  const composite = computeMrzCheckDigit(
    `${docField}${docCd}${params.dobYYMMDD}${dobCd}${params.expYYMMDD}${expCd}${opt}${optCd}`
  );
  const line2 = `${docField}${docCd}${padMrz(params.nationality, 3)}${params.dobYYMMDD}${dobCd}${params.gender}${params.expYYMMDD}${expCd}${opt}${optCd}${composite}`;
  return { line1, line2 };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function guillocheLines(w: number, h: number, stroke: string): string {
  const lines: string[] = [];
  for (let i = 0; i < 14; i += 1) {
    const y = 70 + i * 38;
    lines.push(
      `<path d="M 0 ${y} Q ${w * 0.25} ${y - 26} ${w * 0.5} ${y} T ${w} ${y}" fill="none" stroke="${stroke}" stroke-width="1" opacity="0.22" />`
    );
  }
  return lines.join('');
}

async function generateValidPassportBase(): Promise<Buffer> {
  const w = 1000;
  const h = 680;
  const mrz = buildPassportMrz({
    issuing: 'AUR',
    surname: 'SOLIS',
    given: 'MIRA',
    docNumber: 'SYN482910',
    nationality: 'AUR',
    dobYYMMDD: '960418',
    gender: 'F',
    expYYMMDD: '320510',
  });

  const svg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f1f5f9"/>
          <stop offset="55%" stop-color="#e8eef6"/>
          <stop offset="100%" stop-color="#f3f6fb"/>
        </linearGradient>
      </defs>
      <rect width="${w}" height="${h}" rx="18" fill="url(#bg)"/>
      ${guillocheLines(w, h, '#94a3b8')}
      <rect x="0" y="0" width="${w}" height="82" fill="#0b1f3a"/>
      <rect x="0" y="82" width="${w}" height="4" fill="#c8a24a"/>
      <text x="44" y="38" fill="#ffffff" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="bold" letter-spacing="2">REPUBLIC OF AURELIA</text>
      <text x="44" y="64" fill="#cbd5e1" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" letter-spacing="1.5">PASSPORT  ·  SYNTHETIC TEST SPECIMEN</text>
      <text x="${w - 44}" y="50" text-anchor="end" fill="#e2c77d" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" font-weight="bold" letter-spacing="2">SPECIMEN</text>

      <!-- Subtle portrait frame -->
      <rect x="44" y="122" width="236" height="308" fill="#cbd5e1" stroke="#64748b" stroke-width="1.5"/>

      <!-- Fields -->
      <text x="320" y="142" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">TYPE / CODE</text>
      <text x="320" y="168" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="21" font-weight="bold">P / AUR</text>

      <text x="610" y="142" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">PASSPORT NO.</text>
      <text x="610" y="168" fill="#0f172a" font-family="DejaVu Sans Mono, monospace" font-size="22" font-weight="bold">SYN482910</text>

      <text x="320" y="214" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">SURNAME / GIVEN NAMES</text>
      <text x="320" y="242" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="bold">MIRA SOLIS</text>

      <text x="320" y="286" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">NATIONALITY</text>
      <text x="320" y="312" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">AURELIAN (AUR)</text>

      <text x="320" y="356" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">DATE OF BIRTH</text>
      <text x="320" y="382" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">1996-04-18</text>

      <text x="610" y="356" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">GENDER</text>
      <text x="610" y="382" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">F</text>

      <text x="320" y="426" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">DATE OF ISSUE</text>
      <text x="320" y="452" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">2022-05-10</text>

      <text x="610" y="426" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">DATE OF EXPIRY</text>
      <text x="610" y="452" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">2032-05-10</text>

      <text x="44" y="460" fill="#64748b" font-family="DejaVu Sans, Arial, sans-serif" font-size="11">FICTIONAL DEMO DOCUMENT · NOT FOR OFFICIAL USE</text>

      <!-- MRZ zone -->
      <rect x="0" y="510" width="${w}" height="170" fill="#ffffff"/>
      <line x1="0" y1="510" x2="${w}" y2="510" stroke="#cbd5e1" stroke-width="1"/>
      <text x="44" y="578" fill="#0f172a" font-family="DejaVu Sans Mono, monospace" font-size="24" letter-spacing="3.2">${escapeXml(mrz.line1)}</text>
      <text x="44" y="626" fill="#0f172a" font-family="DejaVu Sans Mono, monospace" font-size="24" letter-spacing="3.2">${escapeXml(mrz.line2)}</text>
    </svg>
  `);

  const portrait = await loadPortraitBuffer('mira');
  const portraitResized = await sharp(portrait)
    .resize(230, 302, { fit: 'cover', position: 'top' })
    .toBuffer();

  return sharp(svg)
    .composite([{ input: portraitResized, left: 47, top: 125 }])
    .withExif({
      IFD0: {
        Make: 'AureliaDocScan',
        Model: 'DS-900 Specimen Scanner',
        Software: 'AureliaCapture 1.0',
      },
    })
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

async function generateTamperedPassport(): Promise<Buffer> {
  // Real-world JPEG splice scenario: an original passport saved at Q=76 is reopened,
  // edited with a fresh uncompressed altered DOB patch & digital red stamp overlay,
  // then re-saved at Q=98 with editing software EXIF. ELA at Q=90 exposes the fresh Q=98 edits!
  const cleanBase = await generateValidPassportBase();
  const baseQ76 = await sharp(cleanBase)
    .jpeg({ quality: 76, chromaSubsampling: '4:4:4', mozjpeg: false })
    .toBuffer();

  // Altered DOB patch: 2001-09-22 disagrees with MRZ 960418, with slight mismatched background box
  const patchSvg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="230" height="48">
      <rect width="230" height="48" fill="#f1f5fb" stroke="#dce4ef" stroke-width="1"/>
      <text x="8" y="34" fill="#090d16" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="bold">2001-09-22</text>
    </svg>
  `);
  // Add subtle high-frequency uncompressed texture/sharpening simulating pasted edit
  const patchUncompressed = await sharp(patchSvg).sharpen({ sigma: 1.8 }).png().toBuffer();

  // Fresh digitally overlaid hyper-saturated red circular stamp
  const stampSvg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="176" height="176">
      <g transform="rotate(-11 88 88)">
        <circle cx="88" cy="88" r="72" fill="#f4f6fa" fill-opacity="0.88" stroke="#e11d48" stroke-width="5"/>
        <circle cx="88" cy="88" r="59" fill="none" stroke="#e11d48" stroke-width="2"/>
        <text x="88" y="75" text-anchor="middle" fill="#e11d48" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="bold">PORT ENTRY</text>
        <text x="88" y="98" text-anchor="middle" fill="#e11d48" font-family="DejaVu Sans Mono, monospace" font-size="15" font-weight="bold">14 NOV 2026</text>
        <text x="88" y="118" text-anchor="middle" fill="#e11d48" font-family="DejaVu Sans, Arial, sans-serif" font-size="10" font-weight="bold">SPECIMEN OVERLAY</text>
      </g>
    </svg>
  `);
  const stampUncompressed = await sharp(stampSvg).sharpen({ sigma: 1.5 }).png().toBuffer();

  return sharp(baseQ76)
    .composite([
      { input: patchUncompressed, left: 312, top: 354 },
      { input: stampUncompressed, left: 786, top: 192 },
    ])
    .withExif({
      IFD0: {
        Make: 'AureliaDocScan',
        Model: 'DS-900 Specimen Scanner',
        Software: 'Adobe Photoshop 24.5',
        DateTime: '2026:11:14 19:42:11',
      },
      IFD2: {
        DateTimeOriginal: '2022:05:10 09:15:00',
      },
    })
    .jpeg({ quality: 98, chromaSubsampling: '4:4:4', mozjpeg: false })
    .toBuffer();
}

async function generateValidVisa(): Promise<Buffer> {
  const w = 1000;
  const h = 620;
  const svg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <defs>
        <linearGradient id="vbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f0f6f8"/>
          <stop offset="50%" stop-color="#e5f0f4"/>
          <stop offset="100%" stop-color="#f5f8fa"/>
        </linearGradient>
      </defs>
      <rect width="${w}" height="${h}" rx="16" fill="url(#vbg)"/>
      ${guillocheLines(w, h, '#0f4c5c')}
      <rect x="0" y="0" width="${w}" height="76" fill="#0f3460"/>
      <text x="44" y="36" fill="#ffffff" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="bold" letter-spacing="2">AURELIA ENTRY VISA</text>
      <text x="44" y="59" fill="#cbd5e1" font-family="DejaVu Sans, Arial, sans-serif" font-size="12" letter-spacing="1.4">SYNTHETIC TEST SPECIMEN · NOT A VALID TRAVEL DOCUMENT</text>
      <text x="${w - 44}" y="46" text-anchor="end" fill="#e2c77d" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" font-weight="bold">SPECIMEN</text>

      <rect x="44" y="114" width="210" height="270" fill="#cbd5e1" stroke="#475569" stroke-width="1.2"/>

      <text x="294" y="136" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">VISA NUMBER</text>
      <text x="294" y="164" fill="#0f172a" font-family="DejaVu Sans Mono, monospace" font-size="23" font-weight="bold">SYN-774021</text>

      <text x="610" y="136" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">VISA TYPE</text>
      <text x="610" y="164" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="21" font-weight="bold">Business (B-2)</text>

      <text x="294" y="216" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">HOLDER FULL NAME</text>
      <text x="294" y="244" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="23" font-weight="bold">ELENA SATO</text>

      <text x="294" y="294" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">NUMBER OF ENTRIES</text>
      <text x="294" y="320" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">Multiple</text>

      <text x="610" y="294" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">DURATION OF STAY</text>
      <text x="610" y="320" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">90 Days</text>

      <text x="294" y="372" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">VALID FROM (ISSUE DATE)</text>
      <text x="294" y="398" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">2026-06-01</text>

      <text x="610" y="372" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">VALID UNTIL (EXPIRY DATE)</text>
      <text x="610" y="398" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">2028-06-01</text>

      <text x="294" y="450" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">ISSUING COUNTRY</text>
      <text x="294" y="476" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="bold">Republic of Aurelia</text>

      <text x="44" y="560" fill="#64748b" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">CONSULAR STICKER SPECIMEN · SYNTHETIC DATA FOR AUTOMATED SCREENING DEMO</text>
    </svg>
  `);

  const portrait = await loadPortraitBuffer('elena');
  const portraitResized = await sharp(portrait)
    .resize(204, 264, { fit: 'cover', position: 'top' })
    .toBuffer();

  return sharp(svg)
    .composite([{ input: portraitResized, left: 47, top: 117 }])
    .withExif({
      IFD0: {
        Make: 'AureliaDocScan',
        Model: 'VS-200 Specimen',
        Software: 'AureliaCapture 1.0',
      },
    })
    .jpeg({ quality: 91, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

async function generateExpiredLicence(): Promise<Buffer> {
  const w = 960;
  const h = 600;
  const svg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <rect width="${w}" height="${h}" rx="18" fill="#f8fafc"/>
      <rect x="0" y="0" width="${w}" height="74" fill="#1e3a5f"/>
      <text x="40" y="34" fill="#ffffff" font-family="DejaVu Sans, Arial, sans-serif" font-size="21" font-weight="bold" letter-spacing="1.5">DRIVING LICENCE</text>
      <text x="40" y="56" fill="#cbd5e1" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">REPUBLIC OF AURELIA · SYNTHETIC TEST SPECIMEN</text>
      <text x="${w - 40}" y="44" text-anchor="end" fill="#e2e8f0" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" font-weight="bold">SPECIMEN</text>

      <rect x="40" y="114" width="214" height="274" fill="#cbd5e1" stroke="#64748b" stroke-width="1.2"/>

      <text x="292" y="136" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">LICENCE NUMBER</text>
      <text x="292" y="164" fill="#0f172a" font-family="DejaVu Sans Mono, monospace" font-size="23" font-weight="bold">SYN-309144</text>

      <text x="292" y="216" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">FULL NAME</text>
      <text x="292" y="244" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="23" font-weight="bold">ELENA SATO</text>

      <text x="292" y="294" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">DATE OF BIRTH</text>
      <text x="292" y="320" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">1992-11-03</text>

      <text x="580" y="294" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">LICENCE CLASS</text>
      <text x="580" y="320" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">B (Passenger)</text>

      <text x="292" y="372" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">DATE OF ISSUE</text>
      <text x="292" y="398" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">2018-08-14</text>

      <text x="580" y="372" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">DATE OF EXPIRY</text>
      <text x="580" y="398" fill="#0f172a" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="bold">2023-08-14</text>

      <text x="292" y="450" fill="#475569" font-family="DejaVu Sans, Arial, sans-serif" font-size="12">ISSUING AUTHORITY</text>
      <text x="292" y="476" fill="#94a3b8" font-family="DejaVu Sans, Arial, sans-serif" font-size="16">—</text>

      <text x="40" y="544" fill="#64748b" font-family="DejaVu Sans, Arial, sans-serif" font-size="11">FICTIONAL EXPIRED SPECIMEN · FOR VALIDATION RULE TESTING ONLY</text>
    </svg>
  `);

  const portrait = await loadPortraitBuffer('elena');
  const portraitResized = await sharp(portrait)
    .resize(208, 268, { fit: 'cover', position: 'top' })
    .toBuffer();

  return sharp(svg)
    .composite([{ input: portraitResized, left: 43, top: 117 }])
    .jpeg({ quality: 91, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

async function generateCheckpointFaceVariant(key: 'mira' | 'daniel'): Promise<Buffer> {
  const raw = await loadPortraitBuffer(key);
  const meta = await sharp(raw).metadata();
  const w = meta.width ?? 600;
  const h = meta.height ?? 800;

  // Simulate realistic live checkpoint camera framing (slight crop, gentle warmth shift, subtle rotation)
  const cropW = Math.floor(w * 0.86);
  const cropH = Math.floor(h * 0.86);
  const left = Math.floor((w - cropW) * 0.55);
  const top = Math.floor((h - cropH) * 0.42);

  return sharp(raw)
    .extract({ left, top, width: cropW, height: cropH })
    .rotate(2, { background: { r: 214, g: 212, b: 208, alpha: 1 } })
    .modulate({ brightness: 1.04, saturation: 1.06, hue: 4 })
    .resize(540, 680, { fit: 'cover', position: 'center' })
    .jpeg({ quality: 84 })
    .toBuffer();
}

const specimenCache = new Map<string, Buffer>();

export type SpecimenAssetKey =
  | `${SpecimenDefinition['key']}_doc`
  | 'valid_passport_face'
  | 'tampered_passport_face';

export async function getSpecimenAsset(assetKey: SpecimenAssetKey): Promise<Buffer> {
  const cached = specimenCache.get(assetKey);
  if (cached) {
    return cached;
  }

  let buf: Buffer;
  switch (assetKey) {
    case 'valid_passport_doc':
      buf = await generateValidPassportBase();
      break;
    case 'valid_passport_face':
      buf = await generateCheckpointFaceVariant('mira');
      break;
    case 'valid_visa_doc':
      buf = await generateValidVisa();
      break;
    case 'tampered_passport_doc':
      buf = await generateTamperedPassport();
      break;
    case 'tampered_passport_face':
      buf = await generateCheckpointFaceVariant('daniel');
      break;
    case 'expired_licence_doc':
      buf = await generateExpiredLicence();
      break;
  }

  specimenCache.set(assetKey, buf);
  return buf;
}
