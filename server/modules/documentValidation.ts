import type {
  DocumentType,
  DocumentValidationResult,
  OcrFields,
  PassportRulePreset,
  ScreeningConfig,
  ValidationCheck,
} from '../../shared/types.ts';

const PASSPORT_RULE_PATTERNS: Record<
  PassportRulePreset,
  { regex: RegExp; description: string }
> = {
  icao_standard: {
    regex: /^[A-Z]{1,2}[0-9]{6,8}$/,
    description: '1–2 uppercase letters followed by 6–8 digits (e.g., A1234567)',
  },
  alphanumeric_6_12: {
    regex: /^[A-Z0-9]{6,12}$/,
    description: '6–12 uppercase letters or digits',
  },
  synthetic_allowed: {
    regex: /^(SYN-[A-Z0-9]{4,10}|[A-Z]{1,3}[0-9]{5,9}|[A-Z0-9]{6,12})$/,
    description: 'Standard alphanumeric (6–12 chars) or synthetic test ID (SYN-...)',
  },
  numeric_8_10: {
    regex: /^[0-9]{8,10}$/,
    description: '8–10 digits only',
  },
};

const GENERIC_DOC_NUMBER_REGEX = /^(SYN-[A-Z0-9]{3,12}|[A-Z0-9][A-Z0-9-]{4,17}[A-Z0-9])$/;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIsoDate(raw: string): Date | null {
  const trimmed = raw.trim();
  const match = ISO_DATE_REGEX.exec(trimmed);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d;
}

function mrzCharValue(ch: string): number {
  if (ch >= '0' && ch <= '9') {
    return ch.charCodeAt(0) - 48;
  }
  if (ch >= 'A' && ch <= 'Z') {
    return ch.charCodeAt(0) - 55;
  }
  if (ch === '<') {
    return 0;
  }
  return -1;
}

export function computeMrzCheckDigit(input: string): number {
  const weights = [7, 3, 1];
  let sum = 0;
  const upper = input.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    const val = mrzCharValue(upper[i]);
    if (val < 0) {
      return -1;
    }
    sum += val * weights[i % 3];
  }
  return sum % 10;
}

function requiredFieldsForType(docType: DocumentType): Array<{ key: keyof OcrFields; label: string }> {
  switch (docType) {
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

export function validateDocument(
  documentType: DocumentType,
  fields: OcrFields,
  config: ScreeningConfig
): DocumentValidationResult {
  const checks: ValidationCheck[] = [];
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  // 1. Required fields
  const reqList = requiredFieldsForType(documentType);
  for (const item of reqList) {
    const val = (fields[item.key] ?? '').trim();
    if (!val) {
      checks.push({
        rule_id: `REQ_${item.key.toUpperCase()}`,
        category: 'Required Fields',
        field: item.key,
        label: item.label,
        observed_value: '—',
        status: 'Missing',
        message: `${item.label} was not extracted and is required for ${documentType} validation.`,
      });
    } else {
      checks.push({
        rule_id: `REQ_${item.key.toUpperCase()}`,
        category: 'Required Fields',
        field: item.key,
        label: item.label,
        observed_value: val,
        status: 'Passed',
        message: `${item.label} is present.`,
      });
    }
  }

  // 2. Document / Passport / Visa number format
  const primaryNumberKey: keyof OcrFields = documentType === 'Visa' ? 'visa_number' : 'document_number';
  const primaryNumber = (fields[primaryNumberKey] ?? '').trim().toUpperCase();
  if (primaryNumber) {
    if (documentType === 'Passport') {
      const rule = PASSPORT_RULE_PATTERNS[config.passport_rule_preset] ?? PASSPORT_RULE_PATTERNS.synthetic_allowed;
      const ok = rule.regex.test(primaryNumber);
      checks.push({
        rule_id: 'FMT_PASSPORT_NUMBER',
        category: 'Format Rule',
        field: 'document_number',
        label: 'Passport Number Format',
        observed_value: primaryNumber,
        status: ok ? 'Passed' : 'Failed',
        message: ok
          ? `Matches active rule (${rule.description}).`
          : `Does not match configured rule: expected ${rule.description}.`,
      });
    } else {
      const ok = GENERIC_DOC_NUMBER_REGEX.test(primaryNumber);
      checks.push({
        rule_id: 'FMT_DOCUMENT_NUMBER',
        category: 'Format Rule',
        field: primaryNumberKey,
        label: `${documentType} Number Format`,
        observed_value: primaryNumber,
        status: ok ? 'Passed' : 'Failed',
        message: ok
          ? 'Matches expected alphanumeric identifier structure (6–18 characters).'
          : 'Unexpected identifier format; expected 6–18 uppercase alphanumeric characters.',
      });
    }
  }

  // 3. Date of Birth check
  const dobRaw = fields.date_of_birth.trim();
  const dobDate = dobRaw ? parseIsoDate(dobRaw) : null;
  if (dobRaw) {
    if (!dobDate) {
      checks.push({
        rule_id: 'DATE_DOB_FORMAT',
        category: 'Date & Expiry',
        field: 'date_of_birth',
        label: 'Date of Birth Format',
        observed_value: dobRaw,
        status: 'Failed',
        message: 'Must be a valid calendar date formatted as YYYY-MM-DD.',
      });
    } else {
      const ageYears = (todayUtc.getTime() - dobDate.getTime()) / (365.25 * 24 * 3600 * 1000);
      if (dobDate > todayUtc || ageYears > 125) {
        checks.push({
          rule_id: 'DATE_DOB_RANGE',
          category: 'Date & Expiry',
          field: 'date_of_birth',
          label: 'Date of Birth Plausibility',
          observed_value: dobRaw,
          status: 'Failed',
          message:
            dobDate > todayUtc
              ? 'Date of birth is in the future.'
              : 'Date of birth implies an implausible age over 125 years.',
        });
      } else {
        checks.push({
          rule_id: 'DATE_DOB_FORMAT',
          category: 'Date & Expiry',
          field: 'date_of_birth',
          label: 'Date of Birth',
          observed_value: dobRaw,
          status: 'Passed',
          message: `Valid calendar date (approximate age ${Math.floor(ageYears)}).`,
        });
      }
    }
  }

  // 4. Issue Date check
  const issueRaw = fields.issue_date.trim();
  const issueDate = issueRaw ? parseIsoDate(issueRaw) : null;
  if (issueRaw && !issueDate) {
    checks.push({
      rule_id: 'DATE_ISSUE_FORMAT',
      category: 'Date & Expiry',
      field: 'issue_date',
      label: 'Issue Date Format',
      observed_value: issueRaw,
      status: 'Failed',
      message: 'Must be a valid calendar date formatted as YYYY-MM-DD.',
    });
  } else if (issueDate && dobDate && issueDate < dobDate) {
    checks.push({
      rule_id: 'DATE_ISSUE_ORDER',
      category: 'Date & Expiry',
      field: 'issue_date',
      label: 'Issue Date vs Birth Date',
      observed_value: issueRaw,
      status: 'Failed',
      message: 'Issue date precedes the holder date of birth.',
    });
  } else if (issueDate && issueDate > todayUtc) {
    checks.push({
      rule_id: 'DATE_ISSUE_FUTURE',
      category: 'Date & Expiry',
      field: 'issue_date',
      label: 'Issue Date Plausibility',
      observed_value: issueRaw,
      status: 'Warning',
      message: 'Issue date is set in the future relative to the screening clock.',
    });
  }

  // 5. Expiry Date check
  const expiryRaw = fields.expiry_date.trim();
  const expiryDate = expiryRaw ? parseIsoDate(expiryRaw) : null;
  let expiryCheck: DocumentValidationResult['expiry_check'] = 'Missing';
  if (!expiryRaw) {
    expiryCheck = 'Missing';
  } else if (!expiryDate) {
    expiryCheck = 'Invalid Format';
    checks.push({
      rule_id: 'DATE_EXPIRY_FORMAT',
      category: 'Date & Expiry',
      field: 'expiry_date',
      label: 'Expiry Date Format',
      observed_value: expiryRaw,
      status: 'Failed',
      message: 'Expiry date must be formatted as YYYY-MM-DD.',
    });
  } else {
    const daysRemaining = Math.floor((expiryDate.getTime() - todayUtc.getTime()) / (24 * 3600 * 1000));
    if (daysRemaining < 0) {
      expiryCheck = 'Expired';
      checks.push({
        rule_id: 'DATE_EXPIRY_STATUS',
        category: 'Date & Expiry',
        field: 'expiry_date',
        label: 'Document Expiry',
        observed_value: expiryRaw,
        status: 'Failed',
        message: `Document expired ${Math.abs(daysRemaining)} days ago.`,
      });
    } else if (daysRemaining <= config.expiry_warning_days) {
      expiryCheck = 'Expiring Soon';
      checks.push({
        rule_id: 'DATE_EXPIRY_STATUS',
        category: 'Date & Expiry',
        field: 'expiry_date',
        label: 'Document Expiry',
        observed_value: expiryRaw,
        status: 'Warning',
        message: `Document expires in ${daysRemaining} days (within ${config.expiry_warning_days}-day threshold).`,
      });
    } else {
      expiryCheck = 'Valid';
      checks.push({
        rule_id: 'DATE_EXPIRY_STATUS',
        category: 'Date & Expiry',
        field: 'expiry_date',
        label: 'Document Expiry',
        observed_value: expiryRaw,
        status: 'Passed',
        message: `Document is within its validity period (${daysRemaining} days remaining).`,
      });
    }

    if (issueDate && expiryDate <= issueDate) {
      checks.push({
        rule_id: 'DATE_EXPIRY_ORDER',
        category: 'Date & Expiry',
        field: 'expiry_date',
        label: 'Expiry vs Issue Date',
        observed_value: `${issueRaw} -> ${expiryRaw}`,
        status: 'Failed',
        message: 'Expiry date must occur after the issue date.',
      });
    }
  }

  // 6. Gender format check
  const genderRaw = fields.gender.trim().toUpperCase();
  if (genderRaw) {
    const validGender = ['M', 'F', 'X', 'MALE', 'FEMALE', 'OTHER', 'UNSPECIFIED'].includes(genderRaw);
    checks.push({
      rule_id: 'FMT_GENDER',
      category: 'Format Rule',
      field: 'gender',
      label: 'Gender Code',
      observed_value: fields.gender.trim(),
      status: validGender ? 'Passed' : 'Warning',
      message: validGender
        ? 'Recognized ICAO/standard gender marker.'
        : 'Non-standard gender marker; verify against document visual zone.',
    });
  }

  // 7. Passport MRZ ICAO 9303 check digits & visual cross-check
  const mrz2 = fields.mrz_line_2.replace(/\s+/g, '').toUpperCase();
  if (documentType === 'Passport' && mrz2.length > 0) {
    if (mrz2.length !== 44) {
      checks.push({
        rule_id: 'MRZ_LENGTH',
        category: 'MRZ Integrity',
        field: 'mrz_line_2',
        label: 'MRZ Line 2 Length',
        observed_value: `${mrz2.length} chars`,
        status: 'Warning',
        message: 'TD3 passport MRZ line 2 should be 44 characters; OCR may have truncated or inserted spaces.',
      });
    } else {
      const mrzDocNum = mrz2.slice(0, 9);
      const mrzDocCheck = mrz2[9];
      const mrzDob = mrz2.slice(13, 19);
      const mrzDobCheck = mrz2[19];
      const mrzExp = mrz2.slice(21, 27);
      const mrzExpCheck = mrz2[27];

      const docDigitOk = String(computeMrzCheckDigit(mrzDocNum)) === mrzDocCheck;
      const dobDigitOk = String(computeMrzCheckDigit(mrzDob)) === mrzDobCheck;
      const expDigitOk = String(computeMrzCheckDigit(mrzExp)) === mrzExpCheck;

      const allDigitsOk = docDigitOk && dobDigitOk && expDigitOk;
      checks.push({
        rule_id: 'MRZ_CHECK_DIGITS',
        category: 'MRZ Integrity',
        field: 'mrz_line_2',
        label: 'MRZ Check Digits (ICAO 9303)',
        observed_value: `Doc:${docDigitOk ? 'OK' : 'ERR'} DOB:${dobDigitOk ? 'OK' : 'ERR'} Exp:${expDigitOk ? 'OK' : 'ERR'}`,
        status: allDigitsOk ? 'Passed' : 'Failed',
        message: allDigitsOk
          ? 'Passport number, date of birth, and expiry MRZ check digits passed weighted 7-3-1 verification.'
          : 'One or more MRZ check digits failed verification. Check for OCR noise or altered digits.',
      });

      // Cross-check visual DOB vs MRZ DOB
      if (dobRaw && dobDate) {
        const expectedYYMMDD = `${dobRaw.slice(2, 4)}${dobRaw.slice(5, 7)}${dobRaw.slice(8, 10)}`;
        const matches = expectedYYMMDD === mrzDob;
        checks.push({
          rule_id: 'MRZ_DOB_CROSSCHECK',
          category: 'MRZ Integrity',
          field: 'date_of_birth',
          label: 'Visual vs MRZ Date of Birth',
          observed_value: `${expectedYYMMDD} vs ${mrzDob}`,
          status: matches ? 'Passed' : 'Failed',
          message: matches
            ? 'Printed date of birth matches the machine-readable zone.'
            : 'Printed date of birth disagrees with the MRZ encoding (potential tampering or OCR error).',
        });
      }

      // Cross-check visual Expiry vs MRZ Expiry
      if (expiryRaw && expiryDate) {
        const expectedExp = `${expiryRaw.slice(2, 4)}${expiryRaw.slice(5, 7)}${expiryRaw.slice(8, 10)}`;
        const matches = expectedExp === mrzExp;
        checks.push({
          rule_id: 'MRZ_EXP_CROSSCHECK',
          category: 'MRZ Integrity',
          field: 'expiry_date',
          label: 'Visual vs MRZ Expiry Date',
          observed_value: `${expectedExp} vs ${mrzExp}`,
          status: matches ? 'Passed' : 'Failed',
          message: matches
            ? 'Printed expiry date matches the machine-readable zone.'
            : 'Printed expiry date disagrees with the MRZ encoding.',
        });
      }
    }
  }

  // 8. Visa consistency checks
  if (documentType === 'Visa') {
    const entryRaw = fields.entry_info.trim().toLowerCase();
    if (entryRaw) {
      const validEntry = /(single|double|multiple|multi|transit|01|02|mult)/.test(entryRaw);
      checks.push({
        rule_id: 'VISA_ENTRY_TYPE',
        category: 'Visa Consistency',
        field: 'entry_info',
        label: 'Visa Entry Category',
        observed_value: fields.entry_info.trim(),
        status: validEntry ? 'Passed' : 'Warning',
        message: validEntry
          ? 'Recognized entry category (single, double, multiple, or transit).'
          : 'Unusual entry category text; confirm against visa sticker.',
      });
    }

    const stayRaw = fields.stay_duration.trim();
    const stayMatch = /(\d{1,3})/.exec(stayRaw);
    if (stayRaw) {
      if (!stayMatch) {
        checks.push({
          rule_id: 'VISA_STAY_FORMAT',
          category: 'Visa Consistency',
          field: 'stay_duration',
          label: 'Stay Duration Format',
          observed_value: stayRaw,
          status: 'Warning',
          message: 'Stay duration does not contain a numeric day count.',
        });
      } else {
        const stayDays = Number(stayMatch[1]);
        const isMonths = /month/i.test(stayRaw);
        const normalizedDays = isMonths ? stayDays * 30 : stayDays;
        if (normalizedDays <= 0 || normalizedDays > 730) {
          checks.push({
            rule_id: 'VISA_STAY_RANGE',
            category: 'Visa Consistency',
            field: 'stay_duration',
            label: 'Stay Duration Range',
            observed_value: stayRaw,
            status: 'Failed',
            message: 'Stay duration is outside normal 1–730 day bounds.',
          });
        } else if (issueDate && expiryDate) {
          const validityDays = Math.floor(
            (expiryDate.getTime() - issueDate.getTime()) / (24 * 3600 * 1000)
          );
          const consistent = normalizedDays <= validityDays;
          checks.push({
            rule_id: 'VISA_STAY_VS_WINDOW',
            category: 'Visa Consistency',
            field: 'stay_duration',
            label: 'Stay Duration vs Validity Window',
            observed_value: `${normalizedDays}d stay / ${validityDays}d window`,
            status: consistent ? 'Passed' : 'Failed',
            message: consistent
              ? 'Authorized stay duration fits inside the visa issue-to-expiry window.'
              : 'Authorized stay duration exceeds the total visa validity period.',
          });
        } else {
          checks.push({
            rule_id: 'VISA_STAY_RANGE',
            category: 'Visa Consistency',
            field: 'stay_duration',
            label: 'Stay Duration Range',
            observed_value: stayRaw,
            status: 'Passed',
            message: `Parsed stay duration of approximately ${normalizedDays} days.`,
          });
        }
      }
    }
  }

  const passedCount = checks.filter((c) => c.status === 'Passed').length;
  const warningCount = checks.filter((c) => c.status === 'Warning').length;
  const failedCount = checks.filter((c) => c.status === 'Failed').length;
  const missingCount = checks.filter((c) => c.status === 'Missing').length;

  const status: DocumentValidationResult['status'] =
    failedCount > 0 ? 'Failed' : warningCount > 0 || missingCount > 0 ? 'Warning' : 'Passed';

  const fieldCheck: DocumentValidationResult['field_check'] =
    failedCount > 0 ? 'Invalid' : missingCount > 0 ? 'Incomplete' : 'Passed';

  return {
    status,
    expiry_check: expiryCheck,
    field_check: fieldCheck,
    passed_count: passedCount,
    warning_count: warningCount,
    failed_count: failedCount,
    missing_count: missingCount,
    checks,
    authenticity_notice:
      'Passing structural and date rules does not confirm that a document is officially authentic. Official verification requires authorized government registry access.',
  };
}
