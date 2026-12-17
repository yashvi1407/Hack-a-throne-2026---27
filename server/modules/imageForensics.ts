import exifr from 'exifr';
import sharp from 'sharp';
import type {
  BoundingBox,
  HeuristicForensics,
  MetadataFindings,
  SuspiciousRegion,
} from '../../shared/types.ts';
import type { ValidatedImage } from '../utils/imageProcessing.ts';

const EDITING_SOFTWARE_KEYWORDS = [
  'photoshop',
  'gimp',
  'canva',
  'affinity',
  'pixelmator',
  'illustrator',
  'paint.net',
  'lightroom',
  'snapseed',
  'picsart',
  'figma',
  'acrobat',
  'inkscape',
  'photopea',
  'corel',
  'fotor',
  'meitu',
  'facetune',
  'remove.bg',
];

function formatTagValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') return val.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 120);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) return val.slice(0, 6).map((v) => String(v)).join(', ').slice(0, 120);
  return '';
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return sorted[idx];
}

function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, v: max };
}

function mapElaColor(normalized: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, normalized));
  if (t < 0.25) {
    const k = t / 0.25;
    return [
      Math.round(8 + k * 10),
      Math.round(20 + k * 34),
      Math.round(38 + k * 70),
    ];
  }
  if (t < 0.5) {
    const k = (t - 0.25) / 0.25;
    return [
      Math.round(18 + k * 11),
      Math.round(54 + k * 91),
      Math.round(108 + k * 76),
    ];
  }
  if (t < 0.78) {
    const k = (t - 0.5) / 0.28;
    return [
      Math.round(29 + k * 216),
      Math.round(145 + k * 13),
      Math.round(184 - k * 173),
    ];
  }
  const k = (t - 0.78) / 0.22;
  return [
    Math.round(245 - k * 25),
    Math.round(158 - k * 120),
    Math.round(11 + k * 27),
  ];
}

export async function analyzeImageMetadata(img: ValidatedImage): Promise<MetadataFindings> {
  const sharpMeta = await sharp(img.originalBuffer).metadata();
  let parsed: Record<string, unknown> | null = null;
  try {
    const res = await exifr.parse(img.originalBuffer, {
      tiff: true,
      xmp: true,
      iptc: true,
      jfif: true,
      icc: false,
      translateValues: true,
      reviveValues: true,
      mergeOutput: true,
    });
    if (res && typeof res === 'object') {
      parsed = res as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }

  const rawTags: Record<string, string> = {};
  if (parsed) {
    for (const [key, value] of Object.entries(parsed)) {
      if (Object.keys(rawTags).length >= 24) break;
      if (key === 'MakerNote' || key === 'UserComment' || key === 'thumbnail') continue;
      const formatted = formatTagValue(value);
      if (formatted) rawTags[key] = formatted;
    }
  }

  let software =
    rawTags.Software ||
    rawTags.CreatorTool ||
    rawTags.ProcessingSoftware ||
    rawTags.HistorySoftwareAgent ||
    null;

  if (!software && img.mimeType === 'image/png') {
    const latin = img.originalBuffer
      .subarray(0, Math.min(img.originalBuffer.length, 65536))
      .toString('latin1');
    const match = /Software\u0000([ -~]{2,80})/i.exec(latin);
    if (match) {
      software = match[1].trim();
      rawTags.Software = software;
    }
  }

  const make = rawTags.Make || null;
  const model = rawTags.Model || null;
  const dateTimeOriginal = rawTags.DateTimeOriginal || rawTags.CreateDate || null;
  const modifyDate = rawTags.ModifyDate || null;
  const dpi =
    typeof sharpMeta.density === 'number' && sharpMeta.density > 0
      ? Math.round(sharpMeta.density)
      : null;

  const hasExif =
    Boolean(sharpMeta.exif && sharpMeta.exif.length > 0) ||
    Boolean(make || model || software || dateTimeOriginal);
  const hasXmp = Boolean(sharpMeta.xmp && sharpMeta.xmp.length > 0);
  const hasIcc = Boolean(sharpMeta.icc && sharpMeta.icc.length > 0);

  const softwareLower = (software ?? '').toLowerCase();
  const editingSoftwareDetected = EDITING_SOFTWARE_KEYWORDS.some((kw) =>
    softwareLower.includes(kw)
  );

  const findings: string[] = [];
  if (editingSoftwareDetected) {
    findings.push(`Image editing or design software marker found: "${software}".`);
  } else if (software) {
    findings.push(`Software tag present: "${software}".`);
  }

  if (!hasExif) {
    findings.push(
      'No EXIF camera metadata embedded. Scanners, screenshots, and messaging apps commonly strip EXIF data, so absence alone is not proof of tampering.'
    );
  }
  if (dateTimeOriginal && modifyDate && dateTimeOriginal !== modifyDate) {
    findings.push('File modification timestamp differs from original capture timestamp.');
  }
  if (img.mimeType === 'image/png') {
    findings.push(
      'PNG is a lossless container without prior JPEG quantization history; it is common for screenshots or edited exports.'
    );
  }
  if (findings.length === 0) {
    findings.push('Metadata headers appear consistent with no editing software signatures detected.');
  }

  const status: MetadataFindings['status'] = editingSoftwareDetected
    ? 'Suspicious'
    : !hasExif || (dateTimeOriginal && modifyDate && dateTimeOriginal !== modifyDate)
      ? 'Notice'
      : 'Nominal';

  return {
    format: img.mimeType === 'image/jpeg' ? 'JPEG' : 'PNG',
    width: img.width,
    height: img.height,
    file_size_bytes: img.sizeBytes,
    color_space: sharpMeta.space ?? 'srgb',
    has_exif: hasExif,
    has_xmp: hasXmp,
    has_icc: hasIcc,
    software,
    make,
    model,
    date_time_original: dateTimeOriginal,
    modify_date: modifyDate,
    dpi,
    editing_software_detected: editingSoftwareDetected,
    status,
    findings,
    raw_tags: rawTags,
  };
}

export interface ForensicsRunOutput {
  heuristics: HeuristicForensics;
  elaHeatmapPng: Buffer;
  elaVisionJpeg: Buffer;
  grayBuffer: Float32Array;
  width: number;
  height: number;
}

export async function runHeuristicForensics(
  img: ValidatedImage,
  portraitBbox: BoundingBox | null = null
): Promise<ForensicsRunOutput> {
  // Preserve native resolution whenever <= 1600px so 8x8 JPEG DCT quantization grids stay aligned!
  const needsDownscale = img.width > 1600 || img.height > 1600;
  let basePipe = sharp(img.originalBuffer).rotate().removeAlpha().toColorspace('srgb');
  if (needsDownscale) {
    basePipe = basePipe.resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
  }

  const origRaw = await basePipe.clone().raw().toBuffer({ resolveWithObject: true });
  const w = origRaw.info.width;
  const h = origRaw.info.height;
  const channels = origRaw.info.channels;
  const origData = origRaw.data;

  // Recompress at JPEG Q=90 (standard 4:4:4) to isolate regions at mismatched compression histories
  const recompressedJpeg = await sharp(origData, { raw: { width: w, height: h, channels } })
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: false })
    .toBuffer();

  const recompRaw = await sharp(recompressedJpeg)
    .removeAlpha()
    .toColorspace('srgb')
    .raw()
    .toBuffer();

  const pixelCount = w * h;
  const diffMap = new Float32Array(pixelCount);
  const gray = new Float32Array(pixelCount);
  const heatmapRgb = Buffer.alloc(pixelCount * 3);

  let diffSum = 0;
  const sampledDiffs: number[] = [];
  const sampleStride = Math.max(1, Math.floor(pixelCount / 20000));

  for (let i = 0; i < pixelCount; i += 1) {
    const o = i * channels;
    const r = origData[o];
    const g = origData[o + 1];
    const b = origData[o + 2];

    const diff =
      (Math.abs(r - recompRaw[o]) +
        Math.abs(g - recompRaw[o + 1]) +
        Math.abs(b - recompRaw[o + 2])) /
      3;
    diffMap[i] = diff;
    diffSum += diff;
    if (i % sampleStride === 0) sampledDiffs.push(diff);
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  const elaMean = diffSum / Math.max(1, pixelCount);
  const elaP99 = percentile(sampledDiffs, 99);
  const elaHotspotRatio = elaP99 / Math.max(1.0, elaMean);

  const scaleCeil = Math.max(8, elaP99 * 1.4);
  for (let i = 0; i < pixelCount; i += 1) {
    const norm = Math.pow(Math.min(1, diffMap[i] / scaleCeil), 0.72);
    const [hr, hg, hb] = mapElaColor(norm);
    const o = i * 3;
    heatmapRgb[o] = hr;
    heatmapRgb[o + 1] = hg;
    heatmapRgb[o + 2] = hb;
  }

  // Laplacian sharpness (global + tiled noise variance)
  const lap = new Float32Array(pixelCount);
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const idx = row + x;
      const val = -4 * gray[idx] + gray[idx - 1] + gray[idx + 1] + gray[idx - w] + gray[idx + w];
      lap[idx] = val;
      lapSum += val;
      lapSqSum += val * val;
      lapCount += 1;
    }
  }
  const lapMean = lapSum / Math.max(1, lapCount);
  const laplacianSharpness = Math.max(0, lapSqSum / Math.max(1, lapCount) - lapMean * lapMean);

  // 16x11 grid so small field-level edits (like DOB patches) are not diluted
  const cols = 16;
  const rows = 11;
  const tileW = w / cols;
  const tileH = h / rows;

  interface TileStat {
    cx: number;
    cy: number;
    elaMean: number;
    elaP95: number;
    noiseVar: number;
    edgeDensity: number;
    vividInkRatio: number;
    inkPixels: number;
  }

  const tiles: TileStat[] = [];
  let totalVividInkPixels = 0;

  for (let cy = 0; cy < rows; cy += 1) {
    const y0 = Math.floor(cy * tileH);
    const y1 = Math.min(h, Math.floor((cy + 1) * tileH));
    for (let cx = 0; cx < cols; cx += 1) {
      const x0 = Math.floor(cx * tileW);
      const x1 = Math.min(w, Math.floor((cx + 1) * tileW));

      let tDiff = 0;
      let tLapSum = 0;
      let tLapSq = 0;
      let tStrongEdge = 0;
      let tInk = 0;
      let tCnt = 0;
      const tDiffs: number[] = [];

      for (let y = y0; y < y1; y += 1) {
        const row = y * w;
        for (let x = x0; x < x1; x += 1) {
          const idx = row + x;
          const d = diffMap[idx];
          tDiff += d;
          if ((x + y) % 2 === 0) tDiffs.push(d);

          const lv = lap[idx];
          tLapSum += lv;
          tLapSq += lv * lv;
          if (Math.abs(lv) > 22) tStrongEdge += 1;

          const o = idx * channels;
          const { h: hue, s, v } = rgbToHsv(origData[o], origData[o + 1], origData[o + 2]);
          // Vivid red/crimson, magenta, or bright violet/cobalt rubber/digital stamp ink
          const isStampHue = hue <= 16 || hue >= 335 || (hue >= 225 && hue <= 295);
          if (isStampHue && s >= 0.65 && v >= 0.3 && v <= 0.94) {
            tInk += 1;
          }
          tCnt += 1;
        }
      }

      totalVividInkPixels += tInk;
      const meanLapTile = tLapSum / Math.max(1, tCnt);
      const varLapTile = Math.max(0, tLapSq / Math.max(1, tCnt) - meanLapTile * meanLapTile);
      tiles.push({
        cx,
        cy,
        elaMean: tDiff / Math.max(1, tCnt),
        elaP95: percentile(tDiffs, 95),
        noiseVar: varLapTile,
        edgeDensity: tStrongEdge / Math.max(1, tCnt),
        vividInkRatio: tInk / Math.max(1, tCnt),
        inkPixels: tInk,
      });
    }
  }

  // Compare ELA normalized against local edge density (so crisp normal printed text does not false-positive,
  // while freshly pasted/recompressed text or patches stand out sharply relative to other text tiles!)
  const interiorTiles = tiles.filter((t) => t.cy >= 1 && t.cy <= rows - 2);
  const textLikeTiles = interiorTiles.filter((t) => t.edgeDensity >= 0.04);
  const baselineTextEla =
    textLikeTiles.length >= 6 ? median(textLikeTiles.map((t) => t.elaMean)) : median(tiles.map((t) => t.elaMean));
  const baselineTextMad = Math.max(
    0.2,
    median(
      (textLikeTiles.length >= 6 ? textLikeTiles : tiles).map((t) =>
        Math.abs(t.elaMean - baselineTextEla)
      )
    )
  );

  const noiseValues = tiles.map((t) => t.noiseVar);
  const medNoise = Math.max(1, median(noiseValues));
  const p95Noise = percentile(noiseValues, 95);
  const noiseVarianceRatio = p95Noise / medNoise;

  const suspiciousRegions: SuspiciousRegion[] = [];
  const stampTiles: TileStat[] = [];

  for (const t of tiles) {
    if (t.vividInkRatio >= 0.035 && t.inkPixels >= 80) {
      stampTiles.push(t);
    }

    // Only inspect interior tiles for ELA text/patch anomalies (ignore outer border frames and header banner)
    if (t.cy < 1 || t.cy > rows - 2) continue;

    // Require ELA to exceed BOTH the text-tile median substantially AND an absolute noise floor
    const ratioToText = t.elaMean / Math.max(0.8, baselineTextEla);
    const zEla = (t.elaMean - baselineTextEla) / (1.4826 * baselineTextMad);

    const isHot =
      img.mimeType === 'image/jpeg'
        ? t.elaMean >= 2.2 && ratioToText >= 2.15 && zEla >= 3.2
        : t.elaMean >= 5.5 && ratioToText >= 2.8 && zEla >= 4.5;

    if (isHot) {
      suspiciousRegions.push({
        id: `ELA_${t.cx}_${t.cy}`,
        label: `Zone ${t.cx + 1},${t.cy + 1}`,
        x: Number((t.cx / cols).toFixed(3)),
        y: Number((t.cy / rows).toFixed(3)),
        width: Number((1 / cols).toFixed(3)),
        height: Number((1 / rows).toFixed(3)),
        score: Number(ratioToText.toFixed(2)),
        severity: ratioToText >= 3.1 || t.elaMean >= 3.6 ? 'High' : 'Moderate',
        source: 'Heuristic ELA',
        detail: `Mean recompression diff ${t.elaMean.toFixed(2)} (${ratioToText.toFixed(1)}× typical printed-text median ${baselineTextEla.toFixed(2)}).`,
      });
    }
  }

  suspiciousRegions.sort((a, b) => b.score - a.score);
  const topRegions = suspiciousRegions.slice(0, 6);

  const stampHighSatRatio = Number((totalVividInkPixels / Math.max(1, pixelCount)).toFixed(4));
  let stampCheckStatus: HeuristicForensics['stamp_check_status'] = 'No Stamp Detected';
  let stampCheckNotes =
    'No concentrated vivid red, magenta, or violet ink clusters were detected (heuristic color segmentation only).';

  if (stampTiles.length > 0) {
    const stampOverlapsEla = stampTiles.some((st) =>
      topRegions.some((r) => r.id === `ELA_${st.cx}_${st.cy}`)
    );
    const maxStampInk = Math.max(...stampTiles.map((s) => s.vividInkRatio));
    if (stampOverlapsEla || (maxStampInk > 0.12 && stampTiles.some((s) => s.elaMean >= 2.0))) {
      stampCheckStatus = 'Warning';
      stampCheckNotes = `Detected ${stampTiles.length} vivid ink cluster tile(s) overlapping elevated recompression variance. Heuristic indicator only — cannot definitively verify stamp forgery without a validated reference model.`;
    } else {
      stampCheckStatus = 'No Anomaly';
      stampCheckNotes = `Detected ${stampTiles.length} vivid ink cluster tile(s) (possible stamp or seal). No abnormal compression mismatch observed; this heuristic check cannot prove stamp authenticity.`;
    }
  }

  const textManipulationStatus: HeuristicForensics['text_manipulation_status'] =
    topRegions.length > 0 ? 'Warning' : 'No Anomaly';
  const textManipulationNotes =
    textManipulationStatus === 'Warning'
      ? `Highlighted ${topRegions.length} localized tile(s) whose JPEG recompression residual diverges sharply from typical printed text on the same document. High-contrast graphics or logos can also elevate ELA values.`
      : 'No localized recompression hotspots exceeded the heuristic threshold relative to comparable printed-text regions.';

  const heuristics: HeuristicForensics = {
    ela_mean: Number(elaMean.toFixed(2)),
    ela_p99: Number(elaP99.toFixed(2)),
    ela_hotspot_ratio: Number(elaHotspotRatio.toFixed(2)),
    laplacian_sharpness: Number(laplacianSharpness.toFixed(1)),
    noise_variance_ratio: Number(noiseVarianceRatio.toFixed(2)),
    portrait_edge_discontinuity: null,
    stamp_candidate_count: stampTiles.length,
    stamp_high_saturation_ratio: stampHighSatRatio,
    suspicious_regions: topRegions,
    photo_replacement_status: 'Unavailable',
    photo_replacement_notes: 'No portrait bounding box detected for boundary discontinuity check.',
    text_manipulation_status: textManipulationStatus,
    text_manipulation_notes: textManipulationNotes,
    stamp_check_status: stampCheckStatus,
    stamp_check_notes: stampCheckNotes,
    photo_reference_comparison: {
      provided: false,
      outcome: 'Not Provided',
      similarity_score: null,
      notes: 'No secondary document-photo comparison image was uploaded.',
    },
  };

  if (portraitBbox) {
    applyPortraitBoundaryCheck(heuristics, gray, w, h, portraitBbox);
  }

  const boxSvgParts = topRegions.map((r) => {
    const bx = Math.round(r.x * w);
    const by = Math.round(r.y * h);
    const bw = Math.round(r.width * w);
    const bh = Math.round(r.height * h);
    const stroke = r.severity === 'High' ? '#FFFFFF' : '#FDE68A';
    return `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="none" stroke="${stroke}" stroke-width="2" stroke-dasharray="5 3" />`;
  });

  const overlaySvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${boxSvgParts.join('')}</svg>`
  );

  const compositedFull = await sharp(heatmapRgb, { raw: { width: w, height: h, channels: 3 } })
    .composite([{ input: overlaySvg, top: 0, left: 0 }])
    .png({ compressionLevel: 6 })
    .toBuffer();

  const [elaHeatmapPng, elaVisionJpeg] = await Promise.all([
    w > 920
      ? sharp(compositedFull).resize({ width: 920, withoutEnlargement: true }).png({ compressionLevel: 6 }).toBuffer()
      : Promise.resolve(compositedFull),
    sharp(compositedFull).resize({ width: 720, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer(),
  ]);

  return {
    heuristics,
    elaHeatmapPng,
    elaVisionJpeg,
    grayBuffer: gray,
    width: w,
    height: h,
  };
}

export function applyPortraitBoundaryCheck(
  heuristics: HeuristicForensics,
  gray: Float32Array,
  w: number,
  h: number,
  portraitBbox: BoundingBox | null
): void {
  if (!portraitBbox) {
    return;
  }
  const px0 = Math.max(8, Math.floor(portraitBbox.x * w));
  const py0 = Math.max(8, Math.floor(portraitBbox.y * h));
  const px1 = Math.min(w - 9, Math.ceil((portraitBbox.x + portraitBbox.width) * w));
  const py1 = Math.min(h - 9, Math.ceil((portraitBbox.y + portraitBbox.height) * h));

  if (px1 - px0 <= 36 || py1 - py0 <= 36) {
    return;
  }

  let borderGrad = 0;
  let borderCnt = 0;
  let surroundGrad = 0;
  let surroundCnt = 0;

  const gradAt = (x: number, y: number): number => {
    const idx = y * w + x;
    const gx = gray[idx + 1] - gray[idx - 1];
    const gy = gray[idx + w] - gray[idx - w];
    return Math.sqrt(gx * gx + gy * gy);
  };

  for (let x = px0; x <= px1; x += 2) {
    borderGrad += gradAt(x, py0) + gradAt(x, py1);
    borderCnt += 2;
    surroundGrad += gradAt(x, py0 - 6) + gradAt(x, py1 + 6);
    surroundCnt += 2;
  }
  for (let y = py0; y <= py1; y += 2) {
    borderGrad += gradAt(px0, y) + gradAt(px1, y);
    borderCnt += 2;
    surroundGrad += gradAt(px0 - 6, y) + gradAt(px1 + 6, y);
    surroundCnt += 2;
  }

  const avgBorder = borderGrad / Math.max(1, borderCnt);
  // Floor surround gradient at 12 so clean uniform pastel backgrounds do not exaggerate normal portrait frames
  const avgSurround = Math.max(12, surroundGrad / Math.max(1, surroundCnt));
  const ratio = Number((avgBorder / avgSurround).toFixed(2));
  heuristics.portrait_edge_discontinuity = ratio;

  const portraitElaOverlap = heuristics.suspicious_regions.some(
    (r) =>
      r.x < portraitBbox.x + portraitBbox.width &&
      r.x + r.width > portraitBbox.x &&
      r.y < portraitBbox.y + portraitBbox.height &&
      r.y + r.height > portraitBbox.y
  );

  if (portraitElaOverlap || ratio > 7.5) {
    heuristics.photo_replacement_status = 'Warning';
    heuristics.photo_replacement_notes = portraitElaOverlap
      ? 'Localized compression anomaly overlaps the portrait region. Inspect portrait borders manually (heuristic signal; printed document photos can also have distinct textures).'
      : `Very sharp gradient discontinuity (${ratio}×) along the portrait perimeter. May reflect a hard printed border or a spliced photograph.`;
  } else {
    heuristics.photo_replacement_status = 'No Anomaly';
    heuristics.photo_replacement_notes = `Portrait perimeter gradient ratio (${ratio}×) is within typical bounds and no ELA hotspot overlaps the portrait.`;
  }
}
