import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createWorker, type Worker } from 'tesseract.js';
import {
  createEmptyOcrFields,
  type DocumentType,
  type OcrExtractionResult,
  type OcrFields,
} from '../../shared/types.ts';
import type { PreprocessedDocument } from '../utils/imageProcessing.ts';

const BUNDLED_LANG_PATH = path.resolve(
  process.cwd(),
  'node_modules',
  '@tesseract.js-data',
  'eng',
  '4.0.0_best_int'
);
const CACHE_DIR = path.resolve(process.cwd(), 'data', 'tessdata');

let workerPromise: Promise<Worker> | null = null;
let ocrQueue: Promise<unknown> = Promise.resolve();

async function getOcrWorker(): Promise<Worker> {
  if (!workerPromise) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const useBundled = fs.existsSync(path.join(BUNDLED_LANG_PATH, 'eng.traineddata.gz'));
    workerPromise = createWorker(
      'eng',
      1,
      useBundled
        ? { langPath: BUNDLED_LANG_PATH, cachePath: CACHE_DIR, gzip: true }
        : { cachePath: CACHE_DIR }
    ).catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

function enqueueOcr<T>(fn: () => Promise<T>): Promise<T> {
  const next = ocrQueue.then(fn, fn);
  ocrQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

const MONTH_MAP: Record<string, string> = {
  JAN: '01', JANUARY: '01',
  FEB: '02', FEBRUARY: '02',
  MAR: '03', MARCH: '03',
  APR: '04', APRIL: '04',
  MAY: '05',
  JUN: '06', JUNE: '06',
  JUL: '07', JULY: '07',
  AUG: '08', AUGUST: '08',
  SEP: '09', SEPT: '09', SEPTEMBER: '09',
  OCT: '10', OCTOBER: '10',
  NOV: '11', NOVEMBER: '11',
  DEC: '12', DECEMBER: '12',
};

function normalizeDateToken(raw: string): string | null {
  const s = raw.trim();
  // YYYY-MM-DD or YYYY/MM/DD
  let m = /\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(s);
  if (m) {
    const [, y, mo, d] = m;
    if (Number(mo) >= 1 && Number(mo) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
  }
  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  m = /\b(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2})\b/.exec(s);
  if (m) {
    const [, d, mo, y] = m;
    if (Number(mo) >= 1 && Number(mo) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
  }
  // DD MMM YYYY (e.g. 18 APR 1996 or 18 APRIL 1996)
  m = /\b(\d{1,2})\s+([A-Za-z]{3,9})[,\s]+((?:19|20)\d{2})\b/.exec(s);
  if (m) {
    const mo = MONTH_MAP[m[2].toUpperCase()];
    const d = Number(m[1]);
    if (mo && d >= 1 && d <= 31) {
      return `${m[3]}-${mo}-${String(d).padStart(2, '0')}`;
    }
  }
  // MMM DD, YYYY
  m = /\b([A-Za-z]{3,9})\s+(\d{1,2})[,\s]+((?:19|20)\d{2})\b/.exec(s);
  if (m) {
    const mo = MONTH_MAP[m[1].toUpperCase()];
    const d = Number(m[2]);
    if (mo && d >= 1 && d <= 31) {
      return `${m[3]}-${mo}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

function extractAllDates(text: string): string[] {
  const results: string[] = [];
  const pattern =
    /\b(?:(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.](?:19|20)\d{2}|\d{1,2}\s+[A-Za-z]{3,9}[,\s]+(?:19|20)\d{2}|[A-Za-z]{3,9}\s+\d{1,2}[,\s]+(?:19|20)\d{2})\b/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const norm = normalizeDateToken(match[0]);
    if (norm) results.push(norm);
  }
  return results;
}

function extractMrzLines(lines: string[]): { line1: string; line2: string } {
  const cleaned = lines.map((l) =>
    l
      .toUpperCase()
      .replace(/[«‹]/g, '<')
      .replace(/[»›]/g, '>')
      .replace(/\s+/g, '')
      .replace(/[^A-Z0-9<]/g, '')
  );

  let line1 = '';
  let line2 = '';

  for (let i = 0; i < cleaned.length; i += 1) {
    const cur = cleaned[i];
    if (!line1 && cur.startsWith('P<') && cur.length >= 30 && (cur.match(/</g)?.length ?? 0) >= 5) {
      // ICAO 9303 TD3 line 1 uses '<' exclusively as trailing filler; strip dense filler OCR slips (I/K/L/1) after 4+ '<'
      const normalized = cur.replace(/(<{4,})[<IKL1]+$/, '');
      line1 = normalized.slice(0, 44).padEnd(44, '<');
      if (i + 1 < cleaned.length) {
        const next = cleaned[i + 1];
        if (next.length >= 30 && /\d{6}/.test(next)) {
          line2 = next.slice(0, 44);
        }
      }
      break;
    }
  }

  if (!line2) {
    const cand = cleaned.find(
      (c) => c.length >= 36 && !c.startsWith('P<') && /\d{6}[0-9<][MFX<]\d{6}/.test(c)
    );
    if (cand) line2 = cand.slice(0, 44);
  }

  return { line1, line2 };
}

function parseMrzYYMMDD(yymmdd: string, isExpiry: boolean): string {
  if (!/^\d{6}$/.test(yymmdd)) return '';
  const yy = Number(yymmdd.slice(0, 2));
  const mm = yymmdd.slice(2, 4);
  const dd = yymmdd.slice(4, 6);
  const currentYY = new Date().getUTCFullYear() % 100;
  const year = isExpiry ? 2000 + yy : yy <= currentYY ? 2000 + yy : 1900 + yy;
  return `${year}-${mm}-${dd}`;
}

function cleanValueSegment(raw: string): string {
  return raw
    .replace(/^[\s:|/\\\-—_.,;~§[\](){}]+/, '')
    .replace(/[\s:|/\\\-—_.,;~]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingNoise(raw: string): string {
  // Remove leading single-char OCR artifacts produced by portrait borders next to fields (e.g. "[A j) ELENA SATO" or "\ / ELENA SATO")
  const tokens = raw.trim().split(/\s+/);
  let start = 0;
  while (start < tokens.length - 1) {
    const t = tokens[start];
    if (/^[^A-Za-z0-9]+$/.test(t) || /^[\\/|[\](){}§~]+$/.test(t)) {
      start += 1;
      continue;
    }
    break;
  }
  return cleanValueSegment(tokens.slice(start).join(' '));
}

function findLineIndex(lines: string[], regex: RegExp): number {
  return lines.findIndex((l) => regex.test(l));
}

function isLikelyLabelLine(line: string): boolean {
  const upper = line.toUpperCase();
  return /\b(FICTIONAL|SPECIMEN|CONSULAR|PASSPORT NO|VISA NUMBER|LICENCE NUMBER|LICENSE NUMBER|DATE OF BIRTH|DATE OF ISSUE|DATE OF EXPIRY|VALID FROM|VALID UNTIL|ISSUING AUTHORITY|ISSUING COUNTRY|NATIONALITY|SURNAME|GIVEN NAME|FULL NAME|GENDER|NUMBER OF ENTRIES|DURATION OF STAY|TYPE\s*\/\s*CODE|NOT FOR OFFICIAL|FOR VALIDATION)\b/.test(
    upper
  );
}

function detectDocumentTypeFromText(rawText: string, selected: DocumentType): string {
  const u = rawText.toUpperCase();
  if (/PASSPORT|^P<[A-Z]{3}/m.test(u)) return 'Passport';
  if (/ENTRY VISA|VISA NUMBER|DURATION OF STAY/.test(u)) return 'Visa';
  if (/DRIVING LICEN[CS]E|DRIVER'?S? LICEN[CS]E/.test(u)) return 'Driving Licence';
  if (/NATIONAL ID|IDENTITY CARD|ID CARD/.test(u)) return 'National Identity Card';
  if (/TRAVEL PERMIT|RESIDENCE PERMIT|ENTRY PERMIT/.test(u)) return 'Travel Permit';
  return selected;
}

export function expectedFieldKeys(
  documentType: DocumentType
): Array<{ key: keyof OcrFields; label: string }> {
  switch (documentType) {
    case 'Passport':
      return [
        { key: 'full_name', label: 'Full Name' },
        { key: 'document_number', label: 'Passport Number' },
        { key: 'nationality', label: 'Nationality' },
        { key: 'date_of_birth', label: 'Date of Birth' },
        { key: 'gender', label: 'Gender' },
        { key: 'expiry_date', label: 'Date of Expiry' },
      ];
    case 'Visa':
      return [
        { key: 'visa_number', label: 'Visa Number' },
        { key: 'visa_type', label: 'Visa Type' },
        { key: 'entry_info', label: 'Entry Information' },
        { key: 'stay_duration', label: 'Stay Duration' },
        { key: 'expiry_date', label: 'Expiry Date' },
      ];
    case 'National Identity Card':
      return [
        { key: 'full_name', label: 'Full Name' },
        { key: 'document_number', label: 'ID Number' },
        { key: 'nationality', label: 'Nationality' },
        { key: 'date_of_birth', label: 'Date of Birth' },
        { key: 'expiry_date', label: 'Date of Expiry' },
      ];
    case 'Driving Licence':
      return [
        { key: 'full_name', label: 'Full Name' },
        { key: 'document_number', label: 'Licence Number' },
        { key: 'date_of_birth', label: 'Date of Birth' },
        { key: 'expiry_date', label: 'Date of Expiry' },
        { key: 'issuing_authority', label: 'Issuing Authority' },
      ];
    case 'Travel Permit':
      return [
        { key: 'full_name', label: 'Full Name' },
        { key: 'document_number', label: 'Permit Number' },
        { key: 'issuing_country', label: 'Issuing Country' },
        { key: 'expiry_date', label: 'Date of Expiry' },
      ];
  }
}

function parseFieldsFromRawText(rawText: string, documentType: DocumentType): OcrFields {
  const fields = createEmptyOcrFields();
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // 1. Extract MRZ lines first (literal — never silently fix discrepancies against visual zone!)
  const { line1, line2 } = extractMrzLines(lines);
  fields.mrz_line_1 = line1;
  fields.mrz_line_2 = line2;

  // Exclude MRZ lines when scanning visual-zone fields
  const visualLines = lines.filter((l) => {
    const compact = l.toUpperCase().replace(/\s+/g, '');
    return !(compact.startsWith('P<') && compact.length >= 28) && !(compact.length >= 34 && (compact.match(/</g)?.length ?? 0) >= 6);
  });
  const visualText = visualLines.join('\n');

  const getNextNonLabelLine = (idx: number): string => {
    if (idx < 0 || idx + 1 >= visualLines.length) return '';
    const candidate = visualLines[idx + 1];
    if (isLikelyLabelLine(candidate)) return '';
    return candidate;
  };

  // Helper: read inline value after label separator OR next line
  const valueForLabel = (labelRegex: RegExp): string => {
    const idx = findLineIndex(visualLines, labelRegex);
    if (idx < 0) return '';
    const line = visualLines[idx];
    const inlineMatch = new RegExp(`${labelRegex.source}\\s*[:\\-]\\s*(.+)$`, 'i').exec(line);
    if (inlineMatch && inlineMatch[1].trim().length > 0) {
      return stripLeadingNoise(inlineMatch[1]);
    }
    return stripLeadingNoise(getNextNonLabelLine(idx));
  };

  // 2. Document / Passport / Visa / Licence Number
  const docNumRegex = /\b(SYN-?[A-Z0-9]{4,10}|[A-Z]{1,3}-?[0-9]{5,9}|[A-Z0-9]{7,12})\b/;
  if (documentType === 'Visa') {
    const idx = findLineIndex(visualLines, /VISA\s*(?:NUMBER|NO\.?)/i);
    if (idx >= 0) {
      const valLine = getNextNonLabelLine(idx) || visualLines[idx];
      const numMatch = /\b(SYN-[A-Z0-9]{4,10}|[A-Z]{1,3}-?\d{5,10})\b/.exec(valLine.toUpperCase());
      if (numMatch) {
        fields.visa_number = numMatch[1];
        fields.document_number = numMatch[1];
      }
      // Same line often holds Visa Type right after Visa Number (e.g. "SYN-774021 Business (B-2)")
      if (numMatch && valLine !== visualLines[idx]) {
        const rest = cleanValueSegment(valLine.slice(valLine.toUpperCase().indexOf(numMatch[1]) + numMatch[1].length));
        if (rest && !isLikelyLabelLine(rest)) {
          fields.visa_type = rest;
        }
      }
    }
    if (!fields.visa_type) {
      const vt = valueForLabel(/VISA\s*TYPE/i);
      if (vt && !docNumRegex.test(vt)) fields.visa_type = vt;
    }
  } else {
    const labelRe =
      documentType === 'Passport'
        ? /PASSPORT\s*(?:NO\.?|NUMBER)/i
        : documentType === 'Driving Licence'
          ? /LICEN[CS]E\s*(?:NO\.?|NUMBER)/i
          : documentType === 'Travel Permit'
            ? /PERMIT\s*(?:NO\.?|NUMBER)/i
            : /(?:ID|IDENTITY|CARD)\s*(?:NO\.?|NUMBER)/i;
    const idx = findLineIndex(visualLines, labelRe);
    if (idx >= 0) {
      const valLine = getNextNonLabelLine(idx) || visualLines[idx];
      const m = docNumRegex.exec(valLine.toUpperCase().replace(/^[A-Z]\s*\/\s*[A-Z]{3}\s*/, ''));
      if (m) fields.document_number = m[1];
    }
  }

  // 3. Full Name (Surname / Given Names / Holder Full Name / Full Name)
  const nameIdx = findLineIndex(visualLines, /(?:SURNAME\s*\/\s*GIVEN\s*NAMES?|HOLDER\s+FULL\s+NAME|FULL\s+NAME|^NAME\b)/i);
  if (nameIdx >= 0) {
    let candidate = valueForLabel(/(?:SURNAME\s*\/\s*GIVEN\s*NAMES?|HOLDER\s+FULL\s+NAME|FULL\s+NAME|^NAME\b)/i);
    // Drop leading portrait-edge OCR artifacts (symbols, digits, punctuation-bearing fragments, or stray mixed-case like "xX" / "ey.")
    const nameTokens = candidate.split(/\s+/).filter(Boolean);
    let tStart = 0;
    while (tStart < nameTokens.length - 1) {
      const tok = nameTokens[tStart];
      const restHasCaps = nameTokens.slice(tStart + 1).some((nt) => /^[A-Z]{2,}$/.test(nt));
      const isArtifact =
        /^[^A-Za-z]+$/.test(tok) ||
        /^[a-z][A-Z][.,:;!?]*$/.test(tok) ||
        /^[A-Za-z]{1,3}[.,:;!?]+$/.test(tok) ||
        (/^[a-z]{1,3}$/.test(tok) && restHasCaps) ||
        (/^[A-Za-z]$/.test(tok) && restHasCaps);
      if (isArtifact) {
        tStart += 1;
        continue;
      }
      break;
    }
    candidate = nameTokens.slice(tStart).join(' ');
    // Drop trailing OCR stamp/watermark tokens and stray trailing digits after the name text
    candidate = candidate
      .replace(/\b(?:ENTRY|PORT|EXIT|SPECIMEN|OVERLAY)\b.*$/i, '')
      .replace(/\s+\d+.*$/, '')
      .replace(/[\\/|]+.*$/, '');
    candidate = cleanValueSegment(candidate);
    if (candidate.length >= 2 && /[A-Za-z]{2,}/.test(candidate)) {
      fields.full_name = candidate;
    }
  }

  // 4. Nationality
  const natIdx = findLineIndex(visualLines, /NATIONALITY/i);
  if (natIdx >= 0) {
    let nat = valueForLabel(/NATIONALITY/i);
    nat = nat
      .replace(/\b(?:SPECIMEN|SECMEN|OVERLAY|OVER|PORT|ENTRY)\b.*$/i, '')
      .replace(/[\\/|].*$/, '');
    nat = cleanValueSegment(nat);
    if (nat && /[A-Za-z]{2,}/.test(nat)) {
      fields.nationality = nat;
    }
  }

  // 5. Issuing Country
  const icIdx = findLineIndex(visualLines, /ISSUING\s+COUNTRY/i);
  if (icIdx >= 0) {
    const ic = valueForLabel(/ISSUING\s+COUNTRY/i);
    if (ic && /[A-Za-z]{2,}/.test(ic)) fields.issuing_country = ic;
  } else {
    // Keep match on a single line (spaces only, never crossing newlines into next header line)
    const republicMatch = /\b(REPUBLIC OF [A-Z][A-Za-z ]{2,24}|KINGDOM OF [A-Z][A-Za-z ]{2,24}|UNITED STATES|INDIA|CANADA|UNITED KINGDOM|AUSTRALIA)\b/i.exec(
      visualText
    );
    if (republicMatch) {
      const cleanedCountry = cleanValueSegment(
        republicMatch[1]
          .replace(/\b(?:SPECIMEN|PASSPORT|VISA|LICENCE|LICENSE|PERMIT|CARD)\b.*$/i, '')
          .replace(/\s+[A-Za-z]$/, '')
      );
      if (cleanedCountry.length >= 3) {
        fields.issuing_country = cleanedCountry;
      }
    }
  }

  // 6. Issuing Authority
  const iaIdx = findLineIndex(visualLines, /ISSUING\s+AUTHORITY/i);
  if (iaIdx >= 0) {
    const ia = valueForLabel(/ISSUING\s+AUTHORITY/i);
    if (ia && /[A-Za-z]{2,}/.test(ia) && !isLikelyLabelLine(ia)) {
      fields.issuing_authority = ia;
    }
  }

  // 7. Date of Birth, Gender, Licence/Document Class
  const dobIdx = findLineIndex(visualLines, /(?:DATE|NATE)\s+OF\s+(?:BIRTH|RIRTH)|\bDOB\b/i);
  if (dobIdx >= 0) {
    const dobLine = getNextNonLabelLine(dobIdx);
    const combined = `${visualLines[dobIdx]} ${dobLine}`;
    const dates = extractAllDates(combined);
    if (dates.length > 0) {
      fields.date_of_birth = dates[0];
    }
    if (/GENDER|\bSEX\b/i.test(visualLines[dobIdx]) && dobLine) {
      const gMatch = /\b(MALE|FEMALE|M|F|X)\b/i.exec(
        dobLine.replace(dates[0] ?? '', '').trim()
      );
      if (gMatch) fields.gender = gMatch[1].toUpperCase();
    }
    if (/CLASS|CATEGORY/i.test(visualLines[dobIdx]) && dobLine && dates[0]) {
      const rest = cleanValueSegment(dobLine.slice(dobLine.indexOf(dates[0]) + dates[0].length));
      if (rest) fields.document_class = rest;
    }
  }

  // Standalone Gender / Class fallback
  if (!fields.gender) {
    const gVal = valueForLabel(/^(?:GENDER|SEX)\b/i);
    const gMatch = /\b(MALE|FEMALE|M|F|X)\b/i.exec(gVal);
    if (gMatch) fields.gender = gMatch[1].toUpperCase();
  }
  if (!fields.document_class && (documentType === 'Driving Licence' || documentType === 'Travel Permit')) {
    const cVal = valueForLabel(/(?:LICEN[CS]E|PERMIT|DOCUMENT)\s*(?:CLASS|CATEGORY)/i);
    if (cVal) fields.document_class = cVal;
  }

  // 8. Issue Date & Expiry Date (often paired on the same row: "DATE OF ISSUE   DATE OF EXPIRY")
  const pairedIdx = findLineIndex(
    visualLines,
    /(?:DATE\s+OF\s+ISSUE|VALID\s+FROM).*(?:DATE\s+OF\s+EXPIRY|VALID\s+UNTIL|EXPIRY\s+DATE)/i
  );
  if (pairedIdx >= 0) {
    const nextLine = pairedIdx + 1 < visualLines.length ? visualLines[pairedIdx + 1] : '';
    const dates = extractAllDates(nextLine);
    if (dates.length >= 2) {
      fields.issue_date = dates[0];
      fields.expiry_date = dates[1];
    } else if (dates.length === 1) {
      // If only 1 date matched (e.g. a 1-digit OCR slip on issue date), keep the later one as expiry
      const single = dates[0];
      const year = Number(single.slice(0, 4));
      if (year >= new Date().getUTCFullYear() - 5) {
        fields.expiry_date = single;
      } else {
        fields.issue_date = single;
      }
    }
  } else {
    const issIdx = findLineIndex(visualLines, /(?:DATE\s+OF\s+ISSUE|ISSUE\s+DATE|VALID\s+FROM)/i);
    if (issIdx >= 0) {
      const dates = extractAllDates(`${visualLines[issIdx]} ${visualLines[issIdx + 1] ?? ''}`);
      if (dates.length > 0) fields.issue_date = dates[0];
    }
    const expIdx = findLineIndex(visualLines, /(?:DATE\s+OF\s+EXPIRY|EXPIRY\s+DATE|VALID\s+UNTIL|EXPIRES)/i);
    if (expIdx >= 0) {
      const dates = extractAllDates(`${visualLines[expIdx]} ${visualLines[expIdx + 1] ?? ''}`);
      if (dates.length > 0) fields.expiry_date = dates[dates.length - 1];
    }
  }

  // Fallback chronological date assignment when labels were obscured (only for still-empty DOB/Expiry)
  const allVisualDates = Array.from(new Set(extractAllDates(visualText))).sort();
  if (!fields.date_of_birth && documentType !== 'Visa' && allVisualDates.length >= 2) {
    // Earliest date is typically DOB
    const earliest = allVisualDates[0];
    if (earliest !== fields.issue_date && earliest !== fields.expiry_date) {
      fields.date_of_birth = earliest;
    }
  }
  if (!fields.expiry_date && allVisualDates.length >= 1) {
    const latest = allVisualDates[allVisualDates.length - 1];
    if (latest !== fields.date_of_birth && latest !== fields.issue_date) {
      fields.expiry_date = latest;
    }
  }

  // 9. Visa-specific fields (Entry Info & Stay Duration)
  if (documentType === 'Visa') {
    let entryIdx = findLineIndex(
      visualLines,
      /(?:NUMBER\s+OF\s+ENTRIES|ENTR(?:Y|IES)\s+(?:TYPE|INFO|INFORMATION)|\bENTRIES\b)/i
    );
    if (entryIdx < 0) {
      entryIdx = visualLines.findIndex(
        (l) => /\bENTRY\b/i.test(l) && !/\bENTRY\s+VISA\b/i.test(l)
      );
    }
    if (entryIdx >= 0) {
      const nextLine = getNextNonLabelLine(entryIdx);
      const combined = `${visualLines[entryIdx]} ${nextLine}`;
      const eMatch = /\b(MULTIPLE|MULTI|DOUBLE|SINGLE|TRANSIT)\b/i.exec(combined);
      if (eMatch) {
        const w = eMatch[1];
        fields.entry_info = w[0].toUpperCase() + w.slice(1).toLowerCase();
      }
      const sMatch = /\b(\d{1,3}\s*(?:DAYS?|MONTHS?))\b/i.exec(combined);
      if (sMatch) fields.stay_duration = sMatch[1];
    }
    if (!fields.stay_duration) {
      const sMatch = /\b(\d{1,3}\s*(?:DAYS?|MONTHS?))\b/i.exec(visualText);
      if (sMatch) fields.stay_duration = sMatch[1];
    }
  }

  // 10. MRZ fallback ONLY for completely empty fields (NEVER overwrite a readable printed visual-zone field!)
  if (line1.length >= 30 && line1.startsWith('P<')) {
    if (!fields.issuing_country) {
      fields.issuing_country = line1.slice(2, 5).replace(/</g, '');
    }
    if (!fields.full_name) {
      const namePart = line1.slice(5).replace(/<+$/, '');
      const [surname, given] = namePart.split('<<');
      const givenClean = (given ?? '').replace(/</g, ' ').trim();
      const surnameClean = (surname ?? '').replace(/</g, ' ').trim();
      const combined = `${givenClean} ${surnameClean}`.trim();
      if (combined) fields.full_name = combined;
    }
  }
  if (line2.length >= 28) {
    if (!fields.document_number) {
      fields.document_number = line2.slice(0, 9).replace(/</g, '');
    }
    if (!fields.nationality) {
      fields.nationality = line2.slice(10, 13).replace(/</g, '');
    }
    if (!fields.date_of_birth) {
      const mrzDob = parseMrzYYMMDD(line2.slice(13, 19), false);
      if (mrzDob) fields.date_of_birth = mrzDob;
    }
    if (!fields.gender) {
      const g = line2[20];
      if (g === 'M' || g === 'F' || g === 'X') fields.gender = g;
    }
    if (!fields.expiry_date) {
      const mrzExp = parseMrzYYMMDD(line2.slice(21, 27), true);
      if (mrzExp) fields.expiry_date = mrzExp;
    }
  }

  return fields;
}

export interface LocalOcrOutcome {
  result: OcrExtractionResult;
  needsAiOcrAssist: boolean;
}

export async function extractDocumentOcr(
  preprocessed: PreprocessedDocument,
  selectedType: DocumentType
): Promise<LocalOcrOutcome> {
  // Suppress faint colored guilloche lines and boost crisp text contrast strictly for Tesseract
  const tesseractInput = await sharp(preprocessed.normalizedColorBuffer)
    .resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: false })
    .grayscale()
    .linear(1.38, -58)
    .png({ compressionLevel: 5 })
    .toBuffer();

  const recognition = await enqueueOcr(async () => {
    const worker = await getOcrWorker();
    try {
      return await worker.recognize(tesseractInput);
    } catch (err) {
      // Reset worker handle on unexpected crash so subsequent runs recover
      workerPromise = null;
      throw err;
    }
  });

  const rawText = (recognition.data.text ?? '').trim();
  const confidence = Math.max(0, Math.min(100, Math.round(recognition.data.confidence ?? 0)));

  const fields = parseFieldsFromRawText(rawText, selectedType);
  const missingFields = expectedFieldKeys(selectedType)
    .filter((item) => !fields[item.key].trim())
    .map((item) => item.label);

  const detectedType = detectDocumentTypeFromText(rawText, selectedType);
  const specimenDetected = /\b(SPECIMEN|SYNTHETIC\s+TEST|FICTIONAL\s+DEMO|NOT\s+A\s+VALID\s+TRAVEL|NOT\s+FOR\s+OFFICIAL)\b/i.test(
    rawText
  );

  const alphanumericCount = rawText.replace(/[^A-Za-z0-9]/g, '').length;
  let status: OcrExtractionResult['status'] = 'Success';
  if (alphanumericCount < 15 || confidence < 25) {
    status = 'Unreadable';
  } else if (missingFields.length > 0) {
    status = 'Partial';
  }

  const readabilityNotes =
    status === 'Unreadable'
      ? `Local Tesseract OCR extracted minimal legible text (${confidence}% confidence). Check focus, lighting, and glare, or edit fields manually.`
      : status === 'Partial'
        ? `Local Tesseract OCR extracted text (${confidence}% mean confidence) with ${missingFields.length} required field(s) missing. Review and correct before finalizing.`
        : `Local Tesseract OCR extracted all required fields cleanly (${confidence}% mean confidence) with zero external API calls.`;

  // Only ask Gemini for supplemental OCR fill if local OCR had severe issues (unreadable, low confidence, or >=2 missing required fields)
  const needsAiOcrAssist =
    status === 'Unreadable' || confidence < 52 || missingFields.length >= 2;

  return {
    result: {
      status,
      engine: 'Local Tesseract OCR',
      detected_document_type: detectedType,
      confidence,
      readability_notes: readabilityNotes,
      fields,
      raw_text_snippet: rawText.slice(0, 600),
      missing_fields: missingFields,
      preprocessing_applied: [
        ...preprocessed.stepsApplied,
        'Background-tint suppression (linear contrast stretch)',
        'Local Tesseract.js OCR engine (offline)',
      ],
      manually_edited: false,
      specimen_watermark_detected: specimenDetected,
      portrait_bbox: null,
    },
    needsAiOcrAssist,
  };
}
