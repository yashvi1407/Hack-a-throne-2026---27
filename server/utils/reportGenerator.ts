import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ScreeningRecord } from '../../shared/types.ts';

function toWinAnsiSafe(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022|\u00B7/g, '|')
    .replace(/\u2192/g, '->')
    .replace(/\u00D7/g, 'x')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = toWinAnsiSafe(text);
  if (!safe) return [''];
  const words = safe.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Break overly long single tokens (e.g. MRZ lines)
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) > maxWidth) {
            if (chunk) lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function generateScreeningPdf(
  record: ScreeningRecord,
  elaPngBuffer: Buffer | null
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Identity Shield AI Screening Report - ${record.screening_id}`);
  pdf.setAuthor('Identity Shield AI');
  pdf.setSubject('Automated Identity Document Screening Report');

  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdf.embedFont(StandardFonts.Courier);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const margin = 44;
  const contentWidth = pageWidth - margin * 2;

  const navy = rgb(0.043, 0.122, 0.227); // #0B1F3A
  const slate900 = rgb(0.059, 0.09, 0.165);
  const slate600 = rgb(0.278, 0.333, 0.412);
  const slate200 = rgb(0.886, 0.91, 0.941);
  const slate50 = rgb(0.973, 0.98, 0.988);
  const emerald = rgb(0.016, 0.471, 0.341);
  const amber = rgb(0.706, 0.325, 0.035);
  const crimson = rgb(0.725, 0.11, 0.11);

  const riskColor =
    record.risk_level === 'Low' ? emerald : record.risk_level === 'Medium' ? amber : crimson;

  let page: PDFPage = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const addFooter = (p: PDFPage, pageNum: number, total: number) => {
    p.drawLine({
      start: { x: margin, y: 32 },
      end: { x: pageWidth - margin, y: 32 },
      thickness: 0.6,
      color: slate200,
    });
    p.drawText(
      toWinAnsiSafe(`Identity Shield AI | ${record.screening_id} | For human-in-the-loop screening assistance only`),
      { x: margin, y: 20, size: 7.5, font: fontRegular, color: slate600 }
    );
    const numLabel = `Page ${pageNum} of ${total}`;
    p.drawText(numLabel, {
      x: pageWidth - margin - fontRegular.widthOfTextAtSize(numLabel, 7.5),
      y: 20,
      size: 7.5,
      font: fontRegular,
      color: slate600,
    });
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < 52) {
      page = pdf.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  const drawSectionHeading = (title: string) => {
    ensureSpace(34);
    y -= 10;
    page.drawText(toWinAnsiSafe(title), {
      x: margin,
      y,
      size: 12,
      font: fontBold,
      color: navy,
    });
    y -= 5;
    page.drawLine({
      start: { x: margin, y },
      end: { x: pageWidth - margin, y },
      thickness: 0.9,
      color: slate200,
    });
    y -= 13;
  };

  const drawParagraph = (text: string, opts?: { size?: number; color?: ReturnType<typeof rgb>; font?: PDFFont; indent?: number }) => {
    const size = opts?.size ?? 9;
    const font = opts?.font ?? fontRegular;
    const color = opts?.color ?? slate900;
    const indent = opts?.indent ?? 0;
    const lines = wrapText(text, font, size, contentWidth - indent);
    for (const line of lines) {
      ensureSpace(size + 5);
      page.drawText(line, { x: margin + indent, y, size, font, color });
      y -= size + 4;
    }
  };

  // Top dark-blue banner
  const bannerH = 66;
  page.drawRectangle({
    x: 0,
    y: pageHeight - bannerH,
    width: pageWidth,
    height: bannerH,
    color: navy,
  });
  page.drawText('Identity Shield AI', {
    x: margin,
    y: pageHeight - 29,
    size: 17,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(
    toWinAnsiSafe(
      `Document Screening & Risk Assessment Report${record.is_synthetic_specimen ? ' (Synthetic Test Specimen)' : ''}`
    ),
    {
      x: margin,
      y: pageHeight - 48,
      size: 9.5,
      font: fontRegular,
      color: rgb(0.796, 0.835, 0.882),
    }
  );
  const idText = record.screening_id;
  page.drawText(idText, {
    x: pageWidth - margin - fontMono.widthOfTextAtSize(idText, 13),
    y: pageHeight - 31,
    size: 13,
    font: fontMono,
    color: rgb(1, 1, 1),
  });
  const dateText = toWinAnsiSafe(new Date(record.screening_date).toUTCString().replace('GMT', 'UTC'));
  page.drawText(dateText, {
    x: pageWidth - margin - fontRegular.widthOfTextAtSize(dateText, 8),
    y: pageHeight - 47,
    size: 8,
    font: fontRegular,
    color: rgb(0.796, 0.835, 0.882),
  });

  y = pageHeight - bannerH - 20;

  // Summary strip
  const boxH = 62;
  page.drawRectangle({
    x: margin,
    y: y - boxH,
    width: contentWidth,
    height: boxH,
    color: slate50,
    borderColor: slate200,
    borderWidth: 0.8,
  });

  const cols = [
    { label: 'Risk Score', value: `${record.risk_score} / 100`, color: riskColor, bold: true },
    { label: 'Risk Category', value: `${record.risk_level} Risk`, color: riskColor, bold: true },
    { label: 'Document Type', value: record.document_type, color: slate900, bold: false },
    { label: 'Review Status', value: record.screening_status, color: slate900, bold: false },
  ];
  const colW = contentWidth / cols.length;
  cols.forEach((c, idx) => {
    const cx = margin + idx * colW + 12;
    page.drawText(c.label, { x: cx, y: y - 18, size: 8, font: fontRegular, color: slate600 });
    page.drawText(toWinAnsiSafe(c.value), {
      x: cx,
      y: y - 39,
      size: c.bold ? 14 : 11,
      font: fontBold,
      color: c.color,
    });
  });

  y -= boxH + 10;
  drawParagraph(
    `Reference ID: ${record.document_reference_id}   |   Document SHA-256 Prefix: ${record.document_sha256_prefix || 'N/A'}   |   Original Image Retention: Not stored on disk (privacy policy)`,
    { size: 8, color: slate600 }
  );
  y -= 2;
  drawParagraph(
    'Important Notice: This report is generated by an automated screening prototype combining deterministic field rules, heuristic image forensics, and AI-assisted visual inspection. It does not prove official authenticity or confirm fraud, and must not be used to make automated legal or immigration decisions.',
    { size: 8, color: slate600 }
  );

  // Module 1: OCR Extraction
  drawSectionHeading('1. OCR Extraction Summary');
  drawParagraph(
    `Status: ${record.ocr_extraction.status}   |   Engine: ${record.ocr_extraction.engine ?? 'Local Tesseract OCR'}   |   Confidence: ${record.ocr_extraction.confidence}%   |   Manually Edited: ${record.ocr_extraction.manually_edited ? 'Yes' : 'No'}`,
    { size: 8.8, font: fontBold, color: slate900 }
  );
  const rawFieldPairs: Array<[string, string]> = [
    ['Full Name', record.ocr_extraction.fields.full_name],
    ['Document / Passport No.', record.ocr_extraction.fields.document_number],
    ['Visa Number', record.ocr_extraction.fields.visa_number],
    ['Visa Type', record.ocr_extraction.fields.visa_type],
    ['Entry Information', record.ocr_extraction.fields.entry_info],
    ['Stay Duration', record.ocr_extraction.fields.stay_duration],
    ['Nationality', record.ocr_extraction.fields.nationality],
    ['Issuing Country', record.ocr_extraction.fields.issuing_country],
    ['Issuing Authority', record.ocr_extraction.fields.issuing_authority],
    ['Document Class', record.ocr_extraction.fields.document_class],
    ['Date of Birth', record.ocr_extraction.fields.date_of_birth],
    ['Gender', record.ocr_extraction.fields.gender],
    ['Date of Issue', record.ocr_extraction.fields.issue_date],
    ['Date of Expiry', record.ocr_extraction.fields.expiry_date],
    ['MRZ Line 1', record.ocr_extraction.fields.mrz_line_1],
    ['MRZ Line 2', record.ocr_extraction.fields.mrz_line_2],
  ];
  const fieldPairs = rawFieldPairs.filter(([, v]) => Boolean(v && v.trim()));

  for (const [label, value] of fieldPairs) {
    ensureSpace(16);
    page.drawText(toWinAnsiSafe(label), { x: margin, y, size: 8.5, font: fontBold, color: slate600 });
    const isMono = label.includes('MRZ') || label.includes('No.') || label.includes('Number');
    page.drawText(toWinAnsiSafe(value).slice(0, 72), {
      x: margin + 155,
      y,
      size: isMono ? 8.2 : 8.5,
      font: isMono ? fontMono : fontRegular,
      color: slate900,
    });
    y -= 13;
  }

  // Module 2: Document Validation
  drawSectionHeading('2. Document Validation Results');
  drawParagraph(
    `Overall: ${record.document_validation.status}   |   Expiry: ${record.document_validation.expiry_check}   |   Passed: ${record.document_validation.passed_count}  Warning: ${record.document_validation.warning_count}  Failed: ${record.document_validation.failed_count}  Missing: ${record.document_validation.missing_count}`,
    { size: 9, font: fontBold }
  );
  for (const chk of record.document_validation.checks) {
    const statusColor =
      chk.status === 'Passed' ? emerald : chk.status === 'Failed' ? crimson : amber;
    const msgLines = wrapText(chk.message, fontRegular, 8, contentWidth - 230);
    const rowH = Math.max(15, msgLines.length * 10 + 4);
    ensureSpace(rowH + 3);
    page.drawText(toWinAnsiSafe(chk.label).slice(0, 30), { x: margin, y, size: 8, font: fontBold, color: slate900 });
    page.drawText(toWinAnsiSafe(chk.status), { x: margin + 165, y, size: 8, font: fontBold, color: statusColor });
    msgLines.forEach((line, idx) => {
      page.drawText(line, { x: margin + 225, y: y - idx * 10, size: 8, font: fontRegular, color: slate600 });
    });
    y -= rowH;
  }
  drawParagraph(record.document_validation.authenticity_notice, { size: 7.8, color: slate600 });

  // Module 3: Document Tampering Detection
  drawSectionHeading('3. Document Tampering Detection (Heuristics & AI Visual Review)');
  const h = record.tampering_detection.heuristic_forensics;
  const m = record.tampering_detection.metadata_analysis;
  drawParagraph(
    `Overall Status: ${record.tampering_detection.status}   |   ELA Mean: ${h.ela_mean}   |   ELA P99: ${h.ela_p99}   |   Hotspot Ratio: ${h.ela_hotspot_ratio}x   |   Laplacian Sharpness: ${h.laplacian_sharpness}`,
    { size: 8.5, font: fontBold }
  );
  drawParagraph(
    `Metadata: ${m.format} ${m.width}x${m.height}px | EXIF: ${m.has_exif ? 'Present' : 'Absent'} | Software: ${m.software ?? 'None detected'} | Editing Software Flag: ${m.editing_software_detected ? 'Yes' : 'No'}`,
    { size: 8.5, color: slate600 }
  );
  drawParagraph(`Photo Replacement (Heuristic): ${h.photo_replacement_status} - ${h.photo_replacement_notes}`, { size: 8.5 });
  drawParagraph(`Text Manipulation (Heuristic): ${h.text_manipulation_status} - ${h.text_manipulation_notes}`, { size: 8.5 });
  drawParagraph(`Stamp Check (Heuristic): ${h.stamp_check_status} - ${h.stamp_check_notes}`, { size: 8.5 });
  const aiRev = record.tampering_detection.ai_visual_review;
  drawParagraph(`AI Visual Review (${aiRev.status}): ${aiRev.summary}`, {
    size: 8.5,
    color: aiRev.status === 'Unavailable' ? amber : slate900,
  });
  if (aiRev.status === 'Unavailable' && aiRev.unavailable_reason) {
    drawParagraph(`AI Availability Notice: ${aiRev.unavailable_reason} (0 risk points added; no AI output fabricated.)`, {
      size: 8,
      color: amber,
    });
  }

  if (elaPngBuffer) {
    try {
      const embedded = await pdf.embedPng(elaPngBuffer);
      const maxImgW = 290;
      const scale = Math.min(1, maxImgW / embedded.width);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      ensureSpace(drawH + 22);
      y -= 4;
      page.drawText('Error Level Analysis (ELA) Heatmap (ephemeral session visualization):', {
        x: margin,
        y,
        size: 8,
        font: fontBold,
        color: slate600,
      });
      y -= drawH + 4;
      page.drawImage(embedded, { x: margin, y, width: drawW, height: drawH });
      y -= 10;
    } catch {
      // Skip embedding if PNG decode fails
    }
  }
  drawParagraph(record.tampering_detection.methodology_notice, { size: 7.8, color: slate600 });

  // Module 4: Face Verification
  drawSectionHeading('4. Face Verification');
  const f = record.face_verification;
  drawParagraph(
    `Outcome: ${f.status}   |   Estimated Similarity: ${f.similarity_score !== null ? `${f.similarity_score}%` : 'N/A'}   |   Faces Detected (Doc / Ref): ${f.document_faces_detected} / ${f.reference_faces_detected}`,
    { size: 9, font: fontBold }
  );
  drawParagraph(f.comparison_notes, {
    size: 8.5,
    color: f.status === 'Unavailable' ? amber : slate900,
  });
  if (f.status === 'Unavailable' && f.unavailable_reason) {
    drawParagraph(`Face Verification Availability Notice: ${f.unavailable_reason}`, {
      size: 8,
      color: amber,
    });
  }
  drawParagraph(f.disclaimer, { size: 7.8, color: slate600 });

  // Risk Assessment Breakdown
  drawSectionHeading('5. Explainable Risk Assessment Breakdown');
  if (record.risk_assessment.factors.length === 0) {
    drawParagraph('No risk-increasing factors were triggered. Total score: 0 / 100 (Low Risk).', { size: 8.8 });
  } else {
    for (const factor of record.risk_assessment.factors) {
      drawParagraph(
        `+${factor.points} pts | [${factor.evidence_type}] ${factor.title} - ${factor.detail}`,
        { size: 8.3 }
      );
    }
  }
  if (record.risk_assessment.missing_evidence_notes.length > 0) {
    y -= 4;
    drawParagraph('Missing Evidence Notes (not treated as proof of fraud):', { size: 8.3, font: fontBold, color: slate600 });
    for (const note of record.risk_assessment.missing_evidence_notes) {
      drawParagraph(`- ${note}`, { size: 8, color: slate600, indent: 8 });
    }
  }

  // Human Review & Audit Trail
  drawSectionHeading('6. Human Review & Audit Log');
  drawParagraph(
    `Decision: ${record.screening_status}   |   Reviewed At: ${record.reviewed_at ? new Date(record.reviewed_at).toUTCString() : 'Not yet reviewed'}`,
    { size: 8.8, font: fontBold }
  );
  if (record.reviewer_notes.trim()) {
    drawParagraph(`Reviewer Notes: ${record.reviewer_notes}`, { size: 8.5 });
  }
  if (record.logs && record.logs.length > 0) {
    y -= 4;
    for (const log of record.logs) {
      const ts = toWinAnsiSafe(log.created_at.slice(0, 19).replace('T', ' '));
      drawParagraph(`[${ts} UTC] ${log.module_name} (${log.result}): ${log.remarks}`, {
        size: 7.8,
        color: slate600,
      });
    }
  }

  const pages = pdf.getPages();
  pages.forEach((p, idx) => addFooter(p, idx + 1, pages.length));

  return pdf.save();
}
