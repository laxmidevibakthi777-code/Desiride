export type VerifierLang = 'hi' | 'hinglish' | 'en';
export type CheckStatus = 'pass' | 'warn' | 'fail';
export type LineType = 'mobile' | 'landline' | 'toll_free' | 'shortcode' | 'invalid';
export type RiskLevel = 'low' | 'medium' | 'high';
export type VerificationVerdict = 'valid' | 'caution' | 'invalid';
export type TrustTier = 0 | 1 | 2 | 3;

export interface VerificationCheckItem {
  id:
    | 'cleanup'
    | 'format'
    | 'length'
    | 'dotPrefix'
    | 'operator'
    | 'circle'
    | 'fraudPattern'
    | 'entropy'
    | 'duplicateRisk'
    | 'reachability';
  status: CheckStatus;
  value: string;
  label: Record<VerifierLang, string>;
  detail: Record<VerifierLang, string>;
}

export interface TelecomSeriesInfo {
  operator: string;
  circle: string;
  mnpCaveat: true;
  matchedPrefix: string;
}

export interface ServerRiskMeta {
  checkCount?: number;
  linkedAccounts?: number;
  riskLevel?: RiskLevel;
  flagged?: boolean;
}

export interface MobileVerificationReport {
  rawInput: string;
  extractedDigits: string;
  digits10: string;
  e164: string | null;
  formattedNational: string;
  maskedDisplay: string;
  lineType: LineType;
  telecom: TelecomSeriesInfo | null;
  uniqueDigitCount: number;
  entropyBits: number;
  trustScore: number; // 0..100
  riskLevel: RiskLevel;
  verdict: VerificationVerdict;
  isValidForUse: boolean;
  checks: VerificationCheckItem[];
  telUri: string | null;
  smsUri: string | null;
  whatsappUri: string | null;
  summaryMessage: Record<VerifierLang, string>;
  checkedAt: number;
}

export interface BulkVerificationRow {
  rowIndex: number;
  raw: string;
  isDuplicate: boolean;
  duplicateOfRow: number | null;
  occurrenceCount: number;
  report: MobileVerificationReport;
}

export interface BulkVerificationSummary {
  totalParsed: number;
  uniqueCount: number;
  validCount: number;
  cautionCount: number;
  invalidCount: number;
  duplicateCount: number;
  truncated: boolean;
  rows: BulkVerificationRow[];
}

export interface MaskedHistoryEntry {
  id: string;
  maskedDisplay: string;
  trustScore: number;
  verdict: VerificationVerdict;
  operator: string;
  circle: string;
  riskLevel: RiskLevel;
  checkedAt: number;
}

const KNOWN_DUMMY_NUMBERS = new Set([
  '9876543210',
  '9876501234',
  '9123456789',
  '6789012345',
  '7890123456',
  '8901234567',
  '9012345678',
  '9988776655',
  '9876598765',
  '9000012345',
  '8000012345',
  '7000012345',
  '6000012345',
]);

// Original India DoT MSC prefix allocation map (2-digit and 3-digit ranges).
// Always surfaced with MNP porting caveat because users may port carriers/circles.
const PREFIX_3_MAP: Record<string, { operator: string; circle: string }> = {
  '983': { operator: 'Airtel / Vi', circle: 'Bihar & Jharkhand / UP East' },
  '993': { operator: 'Airtel / BSNL', circle: 'Bihar & Jharkhand' },
  '943': { operator: 'BSNL', circle: 'Bihar & Jharkhand / Odisha' },
  '941': { operator: 'BSNL', circle: 'UP East / Rajasthan' },
  '945': { operator: 'BSNL', circle: 'UP East' },
  '942': { operator: 'BSNL', circle: 'Maharashtra & Goa / Gujarat' },
  '944': { operator: 'BSNL', circle: 'Tamil Nadu / Kerala / Karnataka' },
  '981': { operator: 'Airtel / Vi', circle: 'Delhi NCR' },
  '982': { operator: 'Vi / Airtel', circle: 'Mumbai / Maharashtra & Gujarat' },
  '984': { operator: 'Airtel / Vi', circle: 'Tamil Nadu / Karnataka / AP & TG' },
  '986': { operator: 'Airtel / Vi', circle: 'Mumbai / UP East / North East' },
  '987': { operator: 'Airtel / Vi', circle: 'Delhi NCR / Punjab / UP West' },
  '988': { operator: 'Airtel / Vi', circle: 'Karnataka / Punjab' },
  '989': { operator: 'Vi / Airtel', circle: 'UP East / Maharashtra / Delhi NCR' },
  '990': { operator: 'Airtel / Vi', circle: 'Karnataka / West Bengal' },
  '991': { operator: 'Airtel / Vi', circle: 'Delhi NCR / UP East / AP & TG' },
  '992': { operator: 'Vi / Airtel', circle: 'Rajasthan / Gujarat / Maharashtra' },
  '994': { operator: 'Airtel / Vi', circle: 'Tamil Nadu / AP & TG / Kerala' },
  '995': { operator: 'Airtel / Vi', circle: 'Delhi NCR / UP East / Assam' },
  '996': { operator: 'Airtel / Vi', circle: 'Mumbai / Maharashtra / AP & TG' },
  '997': { operator: 'Airtel / Vi', circle: 'Maharashtra / Gujarat / Delhi NCR' },
  '998': { operator: 'Airtel / Vi', circle: 'Karnataka / Punjab / UP East' },
  '999': { operator: 'Airtel / Vi', circle: 'Delhi NCR / Kerala / Gujarat' },
  '971': { operator: 'Airtel / Vi', circle: 'Delhi NCR / UP West' },
  '972': { operator: 'Vi / Airtel', circle: 'Gujarat / Maharashtra' },
  '973': { operator: 'Airtel / Vi', circle: 'Karnataka / West Bengal' },
  '974': { operator: 'Airtel / Vi', circle: 'Karnataka / Kerala' },
  '975': { operator: 'Vi / Airtel', circle: 'UP West / MP & CG' },
  '976': { operator: 'Vi / Airtel', circle: 'Maharashtra & Goa' },
  '977': { operator: 'Airtel / Vi', circle: 'Odisha / Bihar & Jharkhand' },
  '979': { operator: 'Airtel / Vi', circle: 'UP East / Tamil Nadu' },
  '960': { operator: 'Airtel / Vi', circle: 'Rajasthan / Karnataka' },
  '961': { operator: 'Airtel / Vi', circle: 'Delhi NCR / Bihar & Jharkhand' },
  '962': { operator: 'Vi / Airtel', circle: 'UP West / Gujarat' },
  '963': { operator: 'Airtel / Vi', circle: 'Maharashtra / Karnataka' },
  '964': { operator: 'Airtel / Vi', circle: 'AP & TG / Punjab' },
  '965': { operator: 'Airtel / Vi', circle: 'Delhi NCR / UP East' },
  '966': { operator: 'Airtel / Vi', circle: 'Karnataka / AP & TG' },
  '967': { operator: 'Airtel / Vi', circle: 'Bihar & Jharkhand / UP East' },
  '968': { operator: 'Airtel / Vi', circle: 'Maharashtra / MP & CG' },
  '969': { operator: 'Airtel / Vi', circle: 'UP East / Bihar & Jharkhand' },
  '950': { operator: 'Airtel / Vi', circle: 'AP & TG / West Bengal' },
  '951': { operator: 'Airtel / Vi', circle: 'UP East / Gujarat' },
  '952': { operator: 'Airtel / Vi', circle: 'Maharashtra / Bihar & Jharkhand' },
  '953': { operator: 'Airtel / Vi', circle: 'Bihar & Jharkhand / Rajasthan' },
  '954': { operator: 'Airtel / Vi', circle: 'UP East / Delhi NCR' },
  '955': { operator: 'Airtel / Vi', circle: 'UP East / Rajasthan' },
  '956': { operator: 'Airtel / Vi', circle: 'Delhi NCR / UP East' },
  '957': { operator: 'Airtel / Vi', circle: 'Bihar & Jharkhand / UP East' },
  '958': { operator: 'Airtel / Vi', circle: 'Delhi NCR / MP & CG' },
  '959': { operator: 'Airtel / Vi', circle: 'Mumbai / Delhi NCR / Karnataka' },
  '890': { operator: 'Jio / Airtel', circle: 'UP East / Maharashtra' },
  '880': { operator: 'Airtel / Jio', circle: 'Delhi NCR / UP East' },
  '870': { operator: 'Jio / Vi', circle: 'UP East / Bihar & Jharkhand' },
  '860': { operator: 'Jio / Airtel', circle: 'Maharashtra / UP East' },
  '850': { operator: 'Jio / Airtel', circle: 'AP & TG / Delhi NCR' },
  '840': { operator: 'Airtel / Jio', circle: 'Bihar & Jharkhand / UP East' },
  '830': { operator: 'Jio / Vi', circle: 'Gujarat / Maharashtra' },
  '820': { operator: 'Jio / Airtel', circle: 'UP West / Rajasthan' },
  '810': { operator: 'Jio / Airtel', circle: 'Delhi NCR / Maharashtra' },
  '800': { operator: 'Airtel / Jio', circle: 'UP East / Karnataka' },
  '790': { operator: 'Jio', circle: 'UP East / Bihar & Jharkhand' },
  '780': { operator: 'Jio / Airtel', circle: 'UP East / Gujarat' },
  '770': { operator: 'Jio / Airtel', circle: 'Maharashtra / UP East' },
  '760': { operator: 'Jio / Vi', circle: 'Odisha / MP & CG' },
  '750': { operator: 'Jio / Airtel', circle: 'Maharashtra / UP East' },
  '740': { operator: 'Jio / Airtel', circle: 'Delhi NCR / UP East' },
  '730': { operator: 'Jio / Airtel', circle: 'UP East / Maharashtra' },
  '720': { operator: 'Jio / Airtel', circle: 'Maharashtra / Bihar & Jharkhand' },
  '700': { operator: 'Jio / Airtel', circle: 'Pan-India (East / North)' },
  '630': { operator: 'Jio / Airtel', circle: 'AP & TG / UP East' },
  '635': { operator: 'Jio', circle: 'Gujarat' },
  '636': { operator: 'Jio', circle: 'Karnataka' },
  '637': { operator: 'Jio', circle: 'Rajasthan / Odisha' },
  '638': { operator: 'Jio', circle: 'UP East / Tamil Nadu' },
  '639': { operator: 'Jio', circle: 'UP East / UP West' },
  '620': { operator: 'Jio', circle: 'Bihar & Jharkhand' },
  '626': { operator: 'Jio', circle: 'MP & CG' },
  '628': { operator: 'Jio', circle: 'Punjab / Bihar & Jharkhand' },
  '629': { operator: 'Jio', circle: 'West Bengal / Bihar & Jharkhand' },
};

const PREFIX_2_MAP: Record<string, { operator: string; circle: string }> = {
  '60': { operator: 'Jio', circle: 'North / East India' },
  '61': { operator: 'Jio', circle: 'North / Central India' },
  '62': { operator: 'Jio', circle: 'Bihar, MP & East India' },
  '63': { operator: 'Jio', circle: 'UP, Gujarat & South India' },
  '64': { operator: 'Jio / Airtel', circle: 'Pan-India Allocation' },
  '65': { operator: 'Jio / Airtel', circle: 'Pan-India Allocation' },
  '66': { operator: 'Jio / Airtel', circle: 'Pan-India Allocation' },
  '67': { operator: 'Jio / Airtel', circle: 'Pan-India Allocation' },
  '68': { operator: 'Jio / Airtel', circle: 'Pan-India Allocation' },
  '69': { operator: 'Jio / Airtel', circle: 'North East & East India' },
  '70': { operator: 'Jio / Airtel / Vi', circle: 'Pan-India Allocation' },
  '71': { operator: 'Jio / Airtel', circle: 'Pan-India Allocation' },
  '72': { operator: 'Jio / Airtel / Vi', circle: 'Maharashtra / UP / Bihar' },
  '73': { operator: 'Jio / Airtel / Vi', circle: 'UP / Maharashtra / South' },
  '74': { operator: 'Jio / Airtel / Vi', circle: 'Delhi NCR / UP / Karnataka' },
  '75': { operator: 'Jio / Airtel / BSNL', circle: 'Pan-India Allocation' },
  '76': { operator: 'Jio / Airtel / Vi', circle: 'Pan-India Allocation' },
  '77': { operator: 'Jio / Airtel / Vi', circle: 'Pan-India Allocation' },
  '78': { operator: 'Jio / Airtel / Vi', circle: 'Pan-India Allocation' },
  '79': { operator: 'Jio / Airtel / Vi', circle: 'UP / Bihar / Gujarat' },
  '80': { operator: 'Airtel / Jio / Vi', circle: 'Pan-India Allocation' },
  '81': { operator: 'Airtel / Jio / Vi', circle: 'Pan-India Allocation' },
  '82': { operator: 'Airtel / Jio / Vi', circle: 'Pan-India Allocation' },
  '83': { operator: 'Jio / Airtel / Vi', circle: 'Pan-India Allocation' },
  '84': { operator: 'Airtel / Jio / Vi', circle: 'Pan-India Allocation' },
  '85': { operator: 'Jio / Airtel / BSNL', circle: 'Pan-India Allocation' },
  '86': { operator: 'Jio / Airtel / Vi', circle: 'Pan-India Allocation' },
  '87': { operator: 'Jio / Airtel / Vi', circle: 'Pan-India Allocation' },
  '88': { operator: 'Airtel / Jio / Vi', circle: 'Pan-India Allocation' },
  '89': { operator: 'Jio / Airtel / Vi', circle: 'Pan-India Allocation' },
  '90': { operator: 'Airtel / Vi / BSNL', circle: 'Pan-India Allocation' },
  '91': { operator: 'Airtel / Vi / BSNL', circle: 'Pan-India Allocation' },
  '92': { operator: 'Vi / Airtel', circle: 'Pan-India Allocation' },
  '93': { operator: 'Vi / Reliance / Jio', circle: 'Pan-India Allocation' },
  '94': { operator: 'BSNL', circle: 'Pan-India BSNL Series' },
  '95': { operator: 'Airtel / Vi', circle: 'Pan-India Allocation' },
  '96': { operator: 'Airtel / Vi', circle: 'Pan-India Allocation' },
  '97': { operator: 'Airtel / Vi', circle: 'Pan-India Allocation' },
  '98': { operator: 'Airtel / Vi', circle: 'Pan-India Allocation' },
  '99': { operator: 'Airtel / Vi', circle: 'Pan-India Allocation' },
};

export function lookupIndianTelecomSeries(digits10: string): TelecomSeriesInfo | null {
  if (!/^[6-9]\d{9}$/.test(digits10)) return null;
  const p3 = digits10.slice(0, 3);
  if (PREFIX_3_MAP[p3]) {
    return {
      ...PREFIX_3_MAP[p3],
      mnpCaveat: true,
      matchedPrefix: p3,
    };
  }
  const p2 = digits10.slice(0, 2);
  if (PREFIX_2_MAP[p2]) {
    return {
      ...PREFIX_2_MAP[p2],
      mnpCaveat: true,
      matchedPrefix: p2,
    };
  }
  return {
    operator: 'Indian Mobile Carrier',
    circle: 'India (DoT Series)',
    mnpCaveat: true,
    matchedPrefix: digits10.slice(0, 1),
  };
}

export function cleanToIndianDigits(rawInput: string): {
  extractedDigits: string;
  digits10: string;
  hadFormatting: boolean;
} {
  const trimmed = String(rawInput || '').trim();
  const hadFormatting = /[^\d]/.test(trimmed);
  let digits = trimmed.replace(/[^\d]/g, '');

  // Strip international 0091 prefix
  if (digits.length === 14 && digits.startsWith('0091')) {
    digits = digits.slice(4);
  } else if (digits.length === 13 && digits.startsWith('091')) {
    digits = digits.slice(3);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  return {
    extractedDigits: digits,
    digits10: digits.length > 10 ? digits.slice(-10) : digits,
    hadFormatting,
  };
}

export function formatNationalIndian(digits10: string): string {
  if (digits10.length !== 10) return digits10;
  return `+91 ${digits10.slice(0, 5)} ${digits10.slice(5)}`;
}

export function maskIndianPhone(digitsOrE164: string): string {
  const { digits10 } = cleanToIndianDigits(digitsOrE164);
  if (digits10.length < 4) return digits10;
  return `+91 ••••• ${digits10.slice(-5)}`;
}

export function detectLineType(rawDigits: string): LineType {
  if (!rawDigits) return 'invalid';
  if (/^(1800|1860)\d{6,8}$/.test(rawDigits)) return 'toll_free';
  if (rawDigits.length >= 3 && rawDigits.length <= 6) return 'shortcode';
  if (rawDigits.length === 10 && /^[6-9]\d{9}$/.test(rawDigits)) return 'mobile';
  if (
    (rawDigits.length === 11 && /^0[1-9]/.test(rawDigits)) ||
    ((rawDigits.length === 10 || rawDigits.length === 11) && /^[1-5]/.test(rawDigits))
  ) {
    return 'landline';
  }
  return 'invalid';
}

export function computeShannonEntropy(digits: string): number {
  if (!digits.length) return 0;
  const counts = new Map<string, number>();
  for (const ch of digits) {
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / digits.length;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(2));
}

function hasSequentialRun(digits: string, minRun = 7): boolean {
  let asc = 1;
  let desc = 1;
  for (let i = 1; i < digits.length; i += 1) {
    const prev = digits.charCodeAt(i - 1) - 48;
    const curr = digits.charCodeAt(i) - 48;
    if ((prev + 1) % 10 === curr) {
      asc += 1;
      desc = 1;
    } else if ((prev + 9) % 10 === curr) {
      desc += 1;
      asc = 1;
    } else {
      asc = 1;
      desc = 1;
    }
    if (asc >= minRun || desc >= minRun) return true;
  }
  return false;
}

export function detectFraudPattern(digits10: string): {
  blocked: boolean;
  warning: boolean;
  code: string;
} {
  if (digits10.length !== 10) return { blocked: false, warning: false, code: 'incomplete' };
  if (KNOWN_DUMMY_NUMBERS.has(digits10)) {
    return { blocked: true, warning: false, code: 'dummy_placeholder' };
  }
  if (/^(\d)\1{9}$/.test(digits10)) {
    return { blocked: true, warning: false, code: 'all_same_digits' };
  }
  if (/(\d)\1{6,}/.test(digits10)) {
    return { blocked: true, warning: false, code: 'long_repeat_run' };
  }
  if (/^(\d\d)\1{4}$/.test(digits10)) {
    return { blocked: true, warning: false, code: 'repeating_2digit_cycle' };
  }
  if (/^(\d\d\d)\1{2}\d$/.test(digits10)) {
    return { blocked: true, warning: false, code: 'repeating_3digit_cycle' };
  }
  if (hasSequentialRun(digits10, 7)) {
    return { blocked: true, warning: false, code: 'sequential_run' };
  }
  if (/(\d)\1{4,}/.test(digits10)) {
    return { blocked: false, warning: true, code: 'moderate_repeat_run' };
  }
  if (/^(\d{4,5})\1/.test(digits10)) {
    return { blocked: false, warning: true, code: 'mirrored_half' };
  }
  return { blocked: false, warning: false, code: 'clean' };
}

/**
 * Extracts Indian mobile number candidates from freeform text, CSV, or pasted lists.
 */
export function extractIndianCandidates(rawText: string, maxItems = 100): string[] {
  const tokens = String(rawText || '')
    .split(/[\n\r,;|\t]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const token of tokens) {
    if (out.length >= maxItems) break;
    // Try extracting a phone-like fragment if token contains extra text
    const match = token.match(/(?:\+?91[\s-]?)?0?[6-9][\d\s-]{8,14}\d/);
    out.push(match ? match[0].trim() : token);
  }
  return out;
}

/**
 * Runs DesiShield's complete 10-point Indian Mobile Number Verification.
 */
export function verifyIndianMobileNumber(
  rawInput: string,
  serverMeta?: ServerRiskMeta,
  now: number = Date.now()
): MobileVerificationReport {
  const { extractedDigits, digits10, hadFormatting } = cleanToIndianDigits(rawInput);
  const lineType = detectLineType(extractedDigits);
  const isTenDigitMobile = extractedDigits.length === 10 && /^[6-9]\d{9}$/.test(extractedDigits);
  const effectiveDigits = isTenDigitMobile ? extractedDigits : digits10;
  const fraud = detectFraudPattern(effectiveDigits);
  const uniqueDigitCount = new Set(effectiveDigits.split('')).size;
  const entropyBits = computeShannonEntropy(effectiveDigits);
  const telecom = isTenDigitMobile ? lookupIndianTelecomSeries(effectiveDigits) : null;

  let score = 0;
  const checks: VerificationCheckItem[] = [];

  // 1. Smart Extraction & Cleanup
  const cleanupOk = extractedDigits.length > 0;
  if (cleanupOk) score += 8;
  checks.push({
    id: 'cleanup',
    status: cleanupOk ? 'pass' : 'fail',
    value: cleanupOk ? extractedDigits : '—',
    label: {
      hi: '1. नंबर सफाई और निकासी',
      hinglish: '1. Smart Cleanup & Extract',
      en: '1. Smart Cleanup & Extract',
    },
    detail: cleanupOk
      ? hadFormatting
        ? {
            hi: 'स्पेस, डैश या +91 हटाकर शुद्ध अंक निकाले गए।',
            hinglish: 'Spaces, dashes ya +91 hata kar clean digits nikale.',
            en: 'Removed spaces, dashes, or country prefix cleanly.',
          }
        : {
            hi: 'अंक साफ़ रूप में मिले।',
            hinglish: 'Digits seedha clean format mein mile.',
            en: 'Input contained clean numeric digits.',
          }
      : {
          hi: 'कोई अंक नहीं मिला।',
          hinglish: 'Koi digit nahi mila.',
          en: 'No numeric digits detected.',
        },
  });

  // 2. E.164 & National Formatting
  const e164 = isTenDigitMobile ? `+91${effectiveDigits}` : null;
  const formattedNational = isTenDigitMobile ? formatNationalIndian(effectiveDigits) : effectiveDigits || '—';
  const maskedDisplay = isTenDigitMobile ? maskIndianPhone(effectiveDigits) : '';
  if (e164) score += 10;
  checks.push({
    id: 'format',
    status: e164 ? 'pass' : 'fail',
    value: e164 || '—',
    label: {
      hi: '2. E.164 मानक प्रारूप',
      hinglish: '2. E.164 Standard Format',
      en: '2. E.164 Standard Format',
    },
    detail: e164
      ? {
          hi: `मानक रूप: ${formattedNational}`,
          hinglish: `Standard format: ${formattedNational}`,
          en: `Normalized format: ${formattedNational}`,
        }
      : {
          hi: 'सही +91 10-अंकों का मोबाइल नंबर आवश्यक है।',
          hinglish: 'Sahi +91 10-digit mobile number zaroori hai.',
          en: 'Requires a valid +91 10-digit Indian mobile number.',
        },
  });

  // 3. Exact 10-Digit Mobile Length Check
  const lengthStatus: CheckStatus =
    extractedDigits.length === 10 && lineType === 'mobile'
      ? 'pass'
      : lineType === 'landline' || lineType === 'toll_free' || lineType === 'shortcode'
        ? 'fail'
        : 'fail';
  if (lengthStatus === 'pass') score += 14;
  checks.push({
    id: 'length',
    status: lengthStatus,
    value: `${extractedDigits.length} digits (${lineType})`,
    label: {
      hi: '3. लंबाई और लाइन प्रकार',
      hinglish: '3. Length & Line Type',
      en: '3. Length & Line Type',
    },
    detail:
      lineType === 'mobile'
        ? {
            hi: 'सटीक 10-अंकों की मोबाइल लाइन।',
            hinglish: 'Exact 10-digit mobile line.',
            en: 'Exact 10-digit Indian mobile number.',
          }
        : lineType === 'toll_free'
          ? {
              hi: 'यह टोल-फ्री नंबर है, व्यक्तिगत मोबाइल नहीं।',
              hinglish: 'Yeh toll-free number hai, personal mobile nahi.',
              en: 'Detected toll-free helpline, not a personal mobile.',
            }
          : lineType === 'landline'
            ? {
                hi: 'यह लैंडलाइन जैसा नंबर है।',
                hinglish: 'Yeh landline number lag raha hai.',
                en: 'Detected landline prefix, not a mobile number.',
              }
            : lineType === 'shortcode'
              ? {
                  hi: 'यह शॉर्टकोड है (कम से कम 10 अंक चाहिए)।',
                  hinglish: 'Yeh shortcode hai (10 digits chahiye).',
                  en: 'Detected shortcode; 10 mobile digits required.',
                }
              : {
                  hi: `10 अंक चाहिए (अभी ${extractedDigits.length} अंक हैं)।`,
                  hinglish: `10 digits chahiye (abhi ${extractedDigits.length} hain).`,
                  en: `10 digits required (found ${extractedDigits.length}).`,
                },
  });

  // 4. DoT / TRAI Valid Prefix Check (6, 7, 8, 9)
  const prefixOk = extractedDigits.length >= 10 && /^[6-9]/.test(extractedDigits);
  if (prefixOk && isTenDigitMobile) score += 14;
  checks.push({
    id: 'dotPrefix',
    status: prefixOk ? 'pass' : 'fail',
    value: extractedDigits ? `Starts with ${extractedDigits[0]}` : '—',
    label: {
      hi: '4. DoT / TRAI सीरीज़ जाँच',
      hinglish: '4. DoT / TRAI Series Check',
      en: '4. DoT / TRAI Series Check',
    },
    detail: prefixOk
      ? {
          hi: 'वैध भारतीय मोबाइल सीरीज़ (6, 7, 8 या 9)।',
          hinglish: 'Valid Indian mobile series (6, 7, 8 ya 9).',
          en: 'Valid Indian mobile leading series (6, 7, 8, or 9).',
        }
      : {
          hi: 'भारतीय मोबाइल नंबर 6, 7, 8 या 9 से शुरू होना चाहिए।',
          hinglish: 'Indian mobile number 6, 7, 8 ya 9 se shuru hona chahiye.',
          en: 'Indian mobile numbers must begin with 6, 7, 8, or 9.',
        },
  });

  // 5. Original Operator Series Lookup
  if (telecom) score += 8;
  checks.push({
    id: 'operator',
    status: telecom ? 'pass' : 'fail',
    value: telecom ? `${telecom.operator} (${telecom.matchedPrefix}xx)` : 'Unknown',
    label: {
      hi: '5. मूल ऑपरेटर सीरीज़',
      hinglish: '5. Original Operator Series',
      en: '5. Original Operator Series',
    },
    detail: telecom
      ? {
          hi: 'मूल आवंटित नेटवर्क (MNP पोर्टिंग के बाद अलग हो सकता है)।',
          hinglish: 'Original allotted network (MNP porting se badal sakta hai).',
          en: 'Original DoT allocation (carrier may differ after MNP porting).',
        }
      : {
          hi: 'अमान्य नंबर होने से ऑपरेटर जाँच लागू नहीं।',
          hinglish: 'Invalid number hone se operator check skipped.',
          en: 'Operator lookup requires a valid 10-digit mobile.',
        },
  });

  // 6. Original Telecom Circle Lookup
  if (telecom) score += 8;
  checks.push({
    id: 'circle',
    status: telecom ? 'pass' : 'fail',
    value: telecom ? telecom.circle : 'Unknown',
    label: {
      hi: '6. मूल टेलीकॉम सर्किल',
      hinglish: '6. Original Telecom Circle',
      en: '6. Original Telecom Circle',
    },
    detail: telecom
      ? {
          hi: 'मूल आवंटन क्षेत्र (रोमिंग या MNP से अलग हो सकता है)।',
          hinglish: 'Original allotment region (roaming/MNP se alag ho sakta hai).',
          en: 'Original DoT circle region (may differ if roaming or ported).',
        }
      : {
          hi: 'सर्किल पहचान के लिए वैध नंबर डालें।',
          hinglish: 'Circle pehchan ke liye valid number daalein.',
          en: 'Circle lookup requires a valid 10-digit mobile.',
        },
  });

  // 7. Anti-Fraud & Dummy Pattern Scan
  const fraudStatus: CheckStatus = !isTenDigitMobile
    ? 'fail'
    : fraud.blocked
      ? 'fail'
      : fraud.warning
        ? 'warn'
        : 'pass';
  if (fraudStatus === 'pass') score += 18;
  else if (fraudStatus === 'warn') score += 9;
  checks.push({
    id: 'fraudPattern',
    status: fraudStatus,
    value: fraud.code,
    label: {
      hi: '7. डमी / फ़र्ज़ी पैटर्न स्कैन',
      hinglish: '7. Fraud & Dummy Pattern Scan',
      en: '7. Fraud & Dummy Pattern Scan',
    },
    detail:
      fraudStatus === 'pass'
        ? {
            hi: 'कोई नकली, क्रमिक या दोहराया हुआ पैटर्न नहीं मिला।',
            hinglish: 'Koi dummy, repeated ya sequential pattern nahi mila.',
            en: 'No dummy, repeated, cyclic, or sequential patterns found.',
          }
        : fraudStatus === 'warn'
          ? {
              hi: 'कुछ अंक बार-बार दोहराए गए हैं — कृपया नंबर दोबारा जाँच लें।',
              hinglish: 'Kuch digits baar-baar repeat hain — kripya re-check karein.',
              en: 'Repeated digit cluster detected — please double-check.',
            }
          : {
              hi: 'यह टेस्ट, डमी या दोहराया हुआ पैटर्न नंबर है — अमान्य।',
              hinglish: 'Yeh test, dummy ya repeated pattern number hai — blocked.',
              en: 'Detected sample, dummy, repeated, or sequential fake number.',
            },
  });

  // 8. Digit Diversity / Shannon Entropy
  const entropyStatus: CheckStatus = !isTenDigitMobile
    ? 'fail'
    : uniqueDigitCount <= 1 || entropyBits < 0.55
      ? 'fail'
      : uniqueDigitCount <= 4 || entropyBits < 2.2
        ? 'warn'
        : 'pass';
  if (entropyStatus === 'pass') score += 10;
  else if (entropyStatus === 'warn') score += 5;
  checks.push({
    id: 'entropy',
    status: entropyStatus,
    value: `${uniqueDigitCount} unique · ${entropyBits} bits`,
    label: {
      hi: '8. अंक विविधता (एन्ट्रॉपी)',
      hinglish: '8. Digit Diversity (Entropy)',
      en: '8. Digit Diversity (Entropy)',
    },
    detail:
      entropyStatus === 'pass'
        ? {
            hi: 'अंकों का वितरण स्वाभाविक और वास्तविक जैसा है।',
            hinglish: 'Digits ka distribution natural lag raha hai.',
            en: 'Natural digit diversity consistent with real mobile numbers.',
          }
        : entropyStatus === 'warn'
          ? {
              hi: 'सामान्य से कम अलग अंक हैं — सावधानी से सत्यापित करें।',
              hinglish: 'Normal se kam unique digits hain — dhyan se verify karein.',
              en: 'Lower-than-usual digit variety — worth double-checking.',
            }
          : {
              hi: 'बहुत कम अलग अंक — संदिग्ध / कृत्रिम नंबर।',
              hinglish: 'Bahut kam unique digits — suspicious/fake number.',
              en: 'Very low digit variety — likely synthetic or placeholder.',
            },
  });

  // 9. Server Duplicate & Risk Check
  const checkCount = serverMeta?.checkCount ?? 0;
  const linkedAccounts = serverMeta?.linkedAccounts ?? 0;
  const riskLevel: RiskLevel =
    fraud.blocked || !isTenDigitMobile || serverMeta?.flagged || linkedAccounts >= 3
      ? 'high'
      : fraud.warning || entropyStatus === 'warn' || linkedAccounts === 2 || checkCount >= 10
        ? 'medium'
        : 'low';
  const dupStatus: CheckStatus = riskLevel === 'low' ? 'pass' : riskLevel === 'medium' ? 'warn' : 'fail';
  if (dupStatus === 'pass') score += 6;
  else if (dupStatus === 'warn') score += 3;
  checks.push({
    id: 'duplicateRisk',
    status: dupStatus,
    value:
      serverMeta && (checkCount > 0 || linkedAccounts > 0)
        ? `${riskLevel.toUpperCase()} (${linkedAccounts} accts · ${checkCount} checks)`
        : `${riskLevel.toUpperCase()}`,
    label: {
      hi: '9. डुप्लीकेट और जोखिम जाँच',
      hinglish: '9. Duplicate & Risk Check',
      en: '9. Duplicate & Risk Check',
    },
    detail:
      dupStatus === 'pass'
        ? {
            hi: 'कम जोखिम — कोई डुप्लीकेट खाता दुरुपयोग नहीं मिला।',
            hinglish: 'Low risk — koi duplicate account misuse nahi mila.',
            en: 'Low risk — no duplicate-account or spam flags detected.',
          }
        : dupStatus === 'warn'
          ? {
              hi: 'मध्यम जोखिम — इस नंबर की पहले कई बार जाँच हुई है।',
              hinglish: 'Medium risk — is number par repeat checks ya caution hai.',
              en: 'Medium risk — repeat checks or caution flags present.',
            }
          : {
              hi: 'उच्च जोखिम — अमान्य पैटर्न या कई खातों से जुड़ा है।',
              hinglish: 'High risk — fake pattern ya multiple accounts se linked hai.',
              en: 'High risk — invalid pattern or excessive linked accounts.',
            },
  });

  // 10. Direct Reachability Links
  const telUri = e164 ? `tel:${e164}` : null;
  const smsUri = e164 ? `sms:${e164}` : null;
  const whatsappUri = e164 ? `https://wa.me/91${effectiveDigits}` : null;
  if (e164 && !fraud.blocked) score += 4;
  checks.push({
    id: 'reachability',
    status: e164 && !fraud.blocked ? 'pass' : 'fail',
    value: e164 ? 'Call · WhatsApp · SMS' : 'Unavailable',
    label: {
      hi: '10. सीधा संपर्क लिंक',
      hinglish: '10. Direct Reachability Links',
      en: '10. Direct Reachability Links',
    },
    detail:
      e164 && !fraud.blocked
        ? {
            hi: 'एक-टैप कॉल या व्हाट्सएप से नंबर की उपलब्धता जाँचें।',
            hinglish: 'One-tap Call ya WhatsApp se reachability check karein.',
            en: 'Ready for one-tap Call, SMS, or WhatsApp confirmation.',
          }
        : {
            hi: 'वैध नंबर के बिना संपर्क लिंक बंद हैं।',
            hinglish: 'Valid number ke bina contact links disabled hain.',
            en: 'Reachability links require a valid non-dummy mobile number.',
          },
  });

  const clampedScore = Math.max(0, Math.min(100, score));
  const hasCriticalFail = !isTenDigitMobile || fraud.blocked || entropyStatus === 'fail';
  const verdict: VerificationVerdict = hasCriticalFail
    ? 'invalid'
    : riskLevel === 'medium' || fraud.warning || entropyStatus === 'warn' || clampedScore < 85
      ? 'caution'
      : 'valid';

  const summaryMessage: Record<VerifierLang, string> =
    verdict === 'valid'
      ? {
          hi: `मान्य भारतीय मोबाइल: ${formattedNational} (स्कोर ${clampedScore}/100)`,
          hinglish: `Valid Indian mobile: ${formattedNational} (Score ${clampedScore}/100)`,
          en: `Valid Indian mobile: ${formattedNational} (Score ${clampedScore}/100)`,
        }
      : verdict === 'caution'
        ? {
            hi: `सावधानी: ${formattedNational} में कम विविधता या दोहराए अंक हैं (${clampedScore}/100)।`,
            hinglish: `Caution: ${formattedNational} mein kam diversity ya repeated digits hain (${clampedScore}/100).`,
            en: `Caution: ${formattedNational} has repeated digits or risk flags (${clampedScore}/100).`,
          }
        : !rawInput.trim()
          ? {
              hi: 'कृपया 10-अंकों का भारतीय मोबाइल नंबर दर्ज करें।',
              hinglish: 'Kripya 10-digit Indian mobile number daalein.',
              en: 'Enter a 10-digit Indian mobile number.',
            }
          : extractedDigits.length < 10
            ? {
                hi: `${10 - extractedDigits.length} अंक और दर्ज करें (कुल 10 अंक चाहिए)।`,
                hinglish: `${10 - extractedDigits.length} digits aur daalein (total 10 chahiye).`,
                en: `Enter ${10 - extractedDigits.length} more digit${10 - extractedDigits.length === 1 ? '' : 's'} (10 required).`,
              }
            : lineType === 'toll_free'
              ? {
                  hi: 'टोल-फ्री नंबर मान्य नहीं है — अपना मोबाइल नंबर डालें।',
                  hinglish: 'Toll-free number valid nahi hai — apna mobile daalein.',
                  en: 'Toll-free helplines are not accepted — enter a mobile number.',
                }
              : lineType === 'landline'
                ? {
                    hi: 'भारतीय मोबाइल नंबर 6, 7, 8 या 9 से शुरू होना चाहिए।',
                    hinglish: 'Indian mobile number 6, 7, 8 ya 9 se shuru hona chahiye.',
                    en: 'Indian mobile numbers must start with 6, 7, 8, or 9.',
                  }
                : extractedDigits.length > 10
                  ? {
                      hi: `ठीक 10 अंक चाहिए (अभी ${extractedDigits.length} अंक हैं — अतिरिक्त अंक हटाएँ)।`,
                      hinglish: `Exact 10 digits chahiye (abhi ${extractedDigits.length} digits hain — extra digits hatayein).`,
                      en: `Exact 10 digits required (found ${extractedDigits.length} digits).`,
                    }
                  : {
                      hi: 'यह अमान्य/डमी पैटर्न नंबर है — कृपया अपना सही चालू मोबाइल नंबर डालें।',
                      hinglish: 'Yeh invalid/dummy pattern number hai — kripya apna asli number daalein.',
                      en: 'Invalid or dummy pattern number — please enter your real active mobile.',
                    };

  return {
    rawInput,
    extractedDigits,
    digits10: effectiveDigits,
    e164,
    formattedNational,
    maskedDisplay,
    lineType,
    telecom,
    uniqueDigitCount,
    entropyBits,
    trustScore: hasCriticalFail ? Math.min(clampedScore, 54) : clampedScore,
    riskLevel,
    verdict,
    isValidForUse: verdict !== 'invalid',
    checks,
    telUri,
    smsUri,
    whatsappUri,
    summaryMessage,
    checkedAt: now,
  };
}

/**
 * Verifies a batch of up to maxCount Indian phone numbers, highlighting duplicates.
 */
export function verifyBulkNumbers(
  rawTextOrItems: string | string[],
  maxCount = 100,
  serverMetaMap?: Record<string, ServerRiskMeta>
): BulkVerificationSummary {
  const allItems = Array.isArray(rawTextOrItems)
    ? rawTextOrItems.map((s) => String(s || '').trim()).filter(Boolean)
    : extractIndianCandidates(rawTextOrItems, maxCount + 1);

  const truncated = allItems.length > maxCount;
  const items = allItems.slice(0, maxCount);

  const firstSeen = new Map<string, number>();
  const counts = new Map<string, number>();
  const rows: BulkVerificationRow[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i];
    const prelim = cleanToIndianDigits(raw);
    const key = prelim.digits10 || raw.toLowerCase();
    const prevCount = counts.get(key) || 0;
    counts.set(key, prevCount + 1);

    const isDuplicate = firstSeen.has(key);
    const duplicateOfRow = isDuplicate ? firstSeen.get(key)! : null;
    if (!isDuplicate) firstSeen.set(key, i + 1);

    const meta = prelim.digits10 ? serverMetaMap?.[`+91${prelim.digits10}`] : undefined;
    const report = verifyIndianMobileNumber(raw, meta);
    rows.push({
      rowIndex: i + 1,
      raw,
      isDuplicate,
      duplicateOfRow,
      occurrenceCount: prevCount + 1,
      report,
    });
  }

  // Backfill total occurrences per key
  for (const row of rows) {
    const key = cleanToIndianDigits(row.raw).digits10 || row.raw.toLowerCase();
    row.occurrenceCount = counts.get(key) || 1;
  }

  let validCount = 0;
  let cautionCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;
  for (const row of rows) {
    if (row.isDuplicate) duplicateCount += 1;
    if (row.report.verdict === 'valid') validCount += 1;
    else if (row.report.verdict === 'caution') cautionCount += 1;
    else invalidCount += 1;
  }

  return {
    totalParsed: rows.length,
    uniqueCount: firstSeen.size,
    validCount,
    cautionCount,
    invalidCount,
    duplicateCount,
    truncated,
    rows,
  };
}

/**
 * Escapes CSV cell values safely against formula injection (=, +, -, @, tab, CR).
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function serializeBulkResultsToCsv(rows: BulkVerificationRow[]): string {
  const header = [
    'Row',
    'Input',
    'E164',
    'National Format',
    'Line Type',
    'Verdict',
    'Trust Score',
    'Risk Level',
    'Operator (Original)',
    'Circle (Original)',
    'Duplicate',
  ]
    .map(escapeCsvCell)
    .join(',');

  const body = rows.map((row) =>
    [
      row.rowIndex,
      row.raw,
      row.report.e164 || '',
      row.report.formattedNational,
      row.report.lineType,
      row.report.verdict,
      row.report.trustScore,
      row.report.riskLevel,
      row.report.telecom?.operator || '',
      row.report.telecom?.circle || '',
      row.isDuplicate ? `Yes (row ${row.duplicateOfRow})` : 'No',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [header, ...body].join('\n');
}

export function createMaskedHistoryEntry(report: MobileVerificationReport): MaskedHistoryEntry {
  return {
    id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    maskedDisplay: report.maskedDisplay || report.rawInput.slice(0, 12),
    trustScore: report.trustScore,
    verdict: report.verdict,
    operator: report.telecom?.operator || '—',
    circle: report.telecom?.circle || '—',
    riskLevel: report.riskLevel,
    checkedAt: report.checkedAt,
  };
}
