export type PhoneValidationReason =
  | 'empty'
  | 'too_short'
  | 'invalid_prefix'
  | 'repeated_digits'
  | 'repeating_pattern'
  | 'sequential_dummy'
  | 'valid';

export interface PhoneAnalysisResult {
  isValid: boolean;
  reason: PhoneValidationReason;
  digits10: string;
  e164: string | null;
  formattedDisplay: string;
  maskedDisplay: string;
  messageHi: string;
  messageEn: string;
}

export interface OtpChallengeRecord {
  phoneE164: string;
  salt: string;
  hashHex: string;
  issuedAt: number;
  expiresAt: number;
  attemptsUsed: number;
  maxAttempts: number;
  locked: boolean;
}

export interface OtpRateLimitState {
  phoneE164: string;
  timestamps: number[];
}

export const OTP_TTL_MS = 180_000; // 3 minutes
export const OTP_MAX_ATTEMPTS = 3;
export const OTP_RATE_WINDOW_MS = 15 * 60_000; // 15 minutes
export const OTP_MAX_PER_WINDOW = 5;

const DUMMY_SEQUENCES = new Set([
  '9876543210',
  '6789012345',
  '7890123456',
  '8901234567',
]);

/**
 * Extracts a clean 10-digit Indian local number from pasted/typed inputs
 * such as "+91 98765-43210", "09876543210", "91 9876543210", or "9876543210".
 */
export function sanitizeIndianPhoneInput(rawInput: string): string {
  const digits = rawInput.replace(/[^\d]/g, '');
  if (digits.length === 14 && digits.startsWith('0091')) {
    return digits.slice(4);
  }
  if (digits.length === 13 && digits.startsWith('091')) {
    return digits.slice(3);
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  if (digits.length > 10) {
    return digits.slice(0, 10);
  }
  return digits;
}

/**
 * Formats 10 digits into "+91 98765 43210" for clear readability.
 */
export function formatPhoneDisplay(digits10: string): string {
  if (digits10.length !== 10) return digits10;
  return `+91 ${digits10.slice(0, 5)} ${digits10.slice(5)}`;
}

/**
 * Masks a 10-digit phone number for safe status display ("+91 ••••• 43210").
 */
export function maskPhoneNumber(digitsOrE164: string): string {
  const digits = sanitizeIndianPhoneInput(digitsOrE164);
  if (digits.length < 4) return digits;
  return `+91 ••••• ${digits.slice(-5)}`;
}

/**
 * Multi-step Indian Mobile Number Verification & Fraud-Pattern Detection Algorithm:
 * 1. Normalizes country codes (+91 / 91 / 0) and removes formatting separators.
 * 2. Validates 10-digit length and DoT/TRAI Indian mobile leading series [6-9].
 * 3. Detects synthetic/dummy numbers (all-same digits, 7+ consecutive identical digits,
 *    2-digit repeating pairs like 9898989898, and ascending/descending runs like 9876543210).
 */
export function analyzeAndNormalizePhone(rawInput: string): PhoneAnalysisResult {
  const digits = sanitizeIndianPhoneInput(rawInput);

  if (!digits) {
    return {
      isValid: false,
      reason: 'empty',
      digits10: '',
      e164: null,
      formattedDisplay: '',
      maskedDisplay: '',
      messageHi: 'कृपया 10-अंकों का मोबाइल नंबर दर्ज करें।',
      messageEn: 'Enter a 10-digit Indian mobile number.',
    };
  }

  if (digits.length < 10) {
    return {
      isValid: false,
      reason: 'too_short',
      digits10: digits,
      e164: null,
      formattedDisplay: digits,
      maskedDisplay: '',
      messageHi: `${10 - digits.length} अंक और दर्ज करें (कुल 10 अंक चाहिए)।`,
      messageEn: `Enter ${10 - digits.length} more digit${10 - digits.length === 1 ? '' : 's'} (10 digits required).`,
    };
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    return {
      isValid: false,
      reason: 'invalid_prefix',
      digits10: digits,
      e164: null,
      formattedDisplay: formatPhoneDisplay(digits),
      maskedDisplay: maskPhoneNumber(digits),
      messageHi: 'भारतीय मोबाइल नंबर 6, 7, 8 या 9 से शुरू होना चाहिए।',
      messageEn: 'Indian mobile numbers must start with 6, 7, 8, or 9.',
    };
  }

  // Reject all identical digits (e.g. 9999999999) or 7+ consecutive identical digits (e.g. 9800000000)
  if (/^(\d)\1{9}$/.test(digits) || /(\d)\1{6,}/.test(digits)) {
    return {
      isValid: false,
      reason: 'repeated_digits',
      digits10: digits,
      e164: null,
      formattedDisplay: formatPhoneDisplay(digits),
      maskedDisplay: maskPhoneNumber(digits),
      messageHi: 'यह अमान्य/डुप्लीकेट जैसा नंबर है — कृपया अपना सही चालू मोबाइल नंबर डालें।',
      messageEn: 'Invalid repeated-digit number. Please enter your real active mobile number.',
    };
  }

  // Reject alternating 2-digit repeating patterns like 9898989898 or 9191919191
  if (/^(\d\d)\1{4}$/.test(digits)) {
    return {
      isValid: false,
      reason: 'repeating_pattern',
      digits10: digits,
      e164: null,
      formattedDisplay: formatPhoneDisplay(digits),
      maskedDisplay: maskPhoneNumber(digits),
      messageHi: 'पैटर्न वाला नंबर मान्य नहीं है — कृपया वास्तविक मोबाइल नंबर दर्ज करें।',
      messageEn: 'Repeating pattern number is not accepted. Enter an active number.',
    };
  }

  // Reject common placeholder/dummy runs like 9876543210
  if (DUMMY_SEQUENCES.has(digits)) {
    return {
      isValid: false,
      reason: 'sequential_dummy',
      digits10: digits,
      e164: null,
      formattedDisplay: formatPhoneDisplay(digits),
      maskedDisplay: maskPhoneNumber(digits),
      messageHi: 'टेस्ट/उदाहरण नंबर (जैसे 9876543210) मान्य नहीं है — अपना असली नंबर डालें।',
      messageEn: 'Sample sequential numbers like 9876543210 cannot be verified.',
    };
  }

  return {
    isValid: true,
    reason: 'valid',
    digits10: digits,
    e164: `+91${digits}`,
    formattedDisplay: formatPhoneDisplay(digits),
    maskedDisplay: maskPhoneNumber(digits),
    messageHi: `मान्य भारतीय नंबर: ${formatPhoneDisplay(digits)}`,
    messageEn: `Valid Indian mobile: ${formatPhoneDisplay(digits)}`,
  };
}

function getCryptoRandomDigits(length: number): string {
  const arr = new Uint32Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < length; i += 1) {
      arr[i] = Math.floor(Math.random() * 10);
    }
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String(arr[i] % 10);
  }
  return out;
}

function generateSaltHex(bytes = 12): string {
  const arr = new Uint8Array(bytes);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i += 1) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(payload: string): Promise<string> {
  const encoded = new TextEncoder().encode(payload);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic 64-bit FNV-1a fallback if subtle is unavailable in legacy contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < encoded.length; i += 1) {
    h1 ^= encoded[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= encoded[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Progressive resend cooldown in seconds: 30s -> 60s -> 120s.
 */
export function getProgressiveCooldownSec(attemptCountInWindow: number): number {
  if (attemptCountInWindow <= 1) return 30;
  if (attemptCountInWindow === 2) return 60;
  return 120;
}

/**
 * Rate-limit & progressive cooldown check before issuing a new OTP SMS/challenge.
 */
export function canRequestNewOtp(
  rateState: OtpRateLimitState | null,
  phoneE164: string,
  now: number = Date.now()
): {
  allowed: boolean;
  waitSeconds: number;
  attemptsInWindow: number;
  nextCooldownSec: number;
  nextRateState: OtpRateLimitState;
  reason?: 'cooldown' | 'rate_limited';
} {
  const recent =
    rateState && rateState.phoneE164 === phoneE164
      ? rateState.timestamps.filter((t) => now - t < OTP_RATE_WINDOW_MS)
      : [];

  if (recent.length >= OTP_MAX_PER_WINDOW) {
    const oldest = recent[0];
    const waitSeconds = Math.max(1, Math.ceil((OTP_RATE_WINDOW_MS - (now - oldest)) / 1000));
    return {
      allowed: false,
      waitSeconds,
      attemptsInWindow: recent.length,
      nextCooldownSec: 120,
      nextRateState: { phoneE164, timestamps: recent },
      reason: 'rate_limited',
    };
  }

  if (recent.length > 0) {
    const lastSent = recent[recent.length - 1];
    const requiredCooldownMs = getProgressiveCooldownSec(recent.length) * 1000;
    const elapsed = now - lastSent;
    if (elapsed < requiredCooldownMs) {
      const waitSeconds = Math.max(1, Math.ceil((requiredCooldownMs - elapsed) / 1000));
      return {
        allowed: false,
        waitSeconds,
        attemptsInWindow: recent.length,
        nextCooldownSec: getProgressiveCooldownSec(recent.length),
        nextRateState: { phoneE164, timestamps: recent },
        reason: 'cooldown',
      };
    }
  }

  const nextTimestamps = [...recent, now];
  return {
    allowed: true,
    waitSeconds: 0,
    attemptsInWindow: nextTimestamps.length,
    nextCooldownSec: getProgressiveCooldownSec(nextTimestamps.length),
    nextRateState: { phoneE164, timestamps: nextTimestamps },
  };
}

/**
 * Generates a salted SHA-256 OTP challenge (never keeping plaintext OTP inside the stored record).
 */
export async function createOtpChallenge(
  phoneE164: string,
  options?: { now?: number; ttlMs?: number; overrideCode?: string }
): Promise<{ challenge: OtpChallengeRecord; code: string }> {
  const now = options?.now ?? Date.now();
  const ttlMs = options?.ttlMs ?? OTP_TTL_MS;
  const code = (options?.overrideCode || getCryptoRandomDigits(6)).padStart(6, '0').slice(0, 6);
  const salt = generateSaltHex(12);
  const hashHex = await sha256Hex(`${salt}:${phoneE164}:${code}`);

  return {
    code,
    challenge: {
      phoneE164,
      salt,
      hashHex,
      issuedAt: now,
      expiresAt: now + ttlMs,
      attemptsUsed: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
      locked: false,
    },
  };
}

export type VerifyOtpResult =
  | { valid: true; updatedChallenge: OtpChallengeRecord }
  | {
      valid: false;
      reason: 'invalid_format' | 'expired' | 'locked' | 'mismatch';
      remainingAttempts: number;
      updatedChallenge: OtpChallengeRecord;
      message: string;
    };

/**
 * Verifies a 6-digit OTP against a salted SHA-256 challenge using constant-time equality,
 * enforcing TTL expiry and automatic 3-attempt lockout.
 */
export async function verifyOtpAttempt(
  challenge: OtpChallengeRecord,
  enteredOtp: string,
  now: number = Date.now()
): Promise<VerifyOtpResult> {
  if (challenge.locked || challenge.attemptsUsed >= challenge.maxAttempts) {
    return {
      valid: false,
      reason: 'locked',
      remainingAttempts: 0,
      updatedChallenge: { ...challenge, locked: true },
      message: '3 galat attempts ke baad yeh OTP lock ho gaya hai. Kripya Resend OTP karein.',
    };
  }

  if (now > challenge.expiresAt) {
    return {
      valid: false,
      reason: 'expired',
      remainingAttempts: Math.max(0, challenge.maxAttempts - challenge.attemptsUsed),
      updatedChallenge: { ...challenge, locked: true },
      message: 'OTP 3 minute baad expire ho gaya hai. Kripya naya OTP mangwayein.',
    };
  }

  const cleanOtp = enteredOtp.replace(/[^\d]/g, '').slice(0, 6);
  if (cleanOtp.length !== 6) {
    return {
      valid: false,
      reason: 'invalid_format',
      remainingAttempts: Math.max(0, challenge.maxAttempts - challenge.attemptsUsed),
      updatedChallenge: challenge,
      message: 'Kripya poora 6-digit OTP code daalein.',
    };
  }

  const candidateHash = await sha256Hex(`${challenge.salt}:${challenge.phoneE164}:${cleanOtp}`);
  if (constantTimeEqual(candidateHash, challenge.hashHex)) {
    return {
      valid: true,
      updatedChallenge: { ...challenge, locked: true },
    };
  }

  const nextAttempts = challenge.attemptsUsed + 1;
  const isNowLocked = nextAttempts >= challenge.maxAttempts;
  const remaining = Math.max(0, challenge.maxAttempts - nextAttempts);

  return {
    valid: false,
    reason: isNowLocked ? 'locked' : 'mismatch',
    remainingAttempts: remaining,
    updatedChallenge: {
      ...challenge,
      attemptsUsed: nextAttempts,
      locked: isNowLocked,
    },
    message: isNowLocked
      ? '3 galat attempts ho gaye — OTP lock ho gaya hai. Naya OTP bhejein.'
      : `Galat OTP hai. (${remaining} ${remaining === 1 ? 'try' : 'tries'} bachi hai)`,
  };
}

export function shouldAttemptFirebasePhoneAuth(params: {
  hasFirebaseAuth: boolean;
  enableFirebaseSms: boolean;
  isEmbeddedIframe: boolean;
  hostname?: string;
}): boolean {
  if (!params.hasFirebaseAuth || !params.enableFirebaseSms || params.isEmbeddedIframe) {
    return false;
  }
  const host = (params.hostname || '').trim().toLowerCase();
  if (!host) return false;
  // Cloud Run preview domains often lack Firebase Authorized Domains configuration
  if (host.endsWith('.run.app')) {
    return false;
  }
  return true;
}

export function isFirebasePhoneFallbackError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('billing-not-enabled') ||
    msg.includes('operation-not-allowed') ||
    msg.includes('unauthorized-domain') ||
    msg.includes('captcha-check-failed') ||
    msg.includes('invalid-app-credential') ||
    msg.includes('app-not-authorized') ||
    msg.includes('recaptcha') ||
    msg.includes('timed out') ||
    msg.includes('network-request-failed')
  );
}

export interface OtpMetaState {
  expiresAt: number;
  attemptsUsed: number;
  maxAttempts: number;
  locked: boolean;
}

export function applyFirebaseOtpFailureToMeta<T extends OtpMetaState>(
  meta: T | null,
  err: unknown,
  now: number = Date.now()
): T | null {
  if (!meta) return null;
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (msg.includes('code-expired') || msg.includes('session-expired')) {
    return {
      ...meta,
      expiresAt: Math.min(meta.expiresAt, now - 1000),
      locked: true,
    };
  }
  if (msg.includes('too-many-requests')) {
    return {
      ...meta,
      locked: true,
    };
  }
  if (msg.includes('invalid-verification-code')) {
    const nextAttempts = Math.min(meta.maxAttempts, meta.attemptsUsed + 1);
    return {
      ...meta,
      attemptsUsed: nextAttempts,
      locked: nextAttempts >= meta.maxAttempts,
    };
  }
  return meta;
}


