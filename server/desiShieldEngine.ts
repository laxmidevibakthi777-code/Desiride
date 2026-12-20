import crypto from 'node:crypto';
import { cleanToIndianDigits } from '../src/utils/mobileVerifier.ts';

export interface SessionTokenPayload {
  sub: string; // phoneHash or uid or admin email
  phoneE164?: string;
  maskedPhone?: string;
  googleUid?: string;
  name?: string;
  role?: 'rider' | 'driver' | 'admin';
  adminPasskey?: boolean;
  adminEmail?: string;
  tier: 1 | 2 | 3;
  method: 'passkey' | 'password' | 'reverse_sim' | 'google' | 'device_bind';
  iat: number;
  exp: number;
}

export interface ReverseProofRecord {
  id: string;
  phoneE164: string;
  phoneHash: string;
  maskedPhone: string;
  code: string;
  codeHash: string;
  salt: string;
  status: 'pending' | 'verified' | 'rejected' | 'expired' | 'cancelled';
  source?: 'android_webhook' | 'admin_manual';
  purpose: 'login' | 'profile_verify';
  createdAt: number;
  expiresAt: number;
  verifiedAt?: number;
  rejectReason?: string;
}

export const REVERSE_PROOF_TTL_MS = 5 * 60_000; // 5 minutes
export const SESSION_TTL_MS = 24 * 60 * 60_000; // 24 hours

export function constantTimeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function hmacHex(data: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

export function hashPhoneKey(e164: string, secret: string): string {
  return hmacHex(`phone:${e164.trim()}`, secret);
}

export async function hashPasswordScrypt(
  password: string,
  saltHex?: string
): Promise<{ saltHex: string; hashHex: string }> {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return { saltHex: salt, hashHex: derived.toString('hex') };
}

export async function verifyPasswordScrypt(
  password: string,
  saltHex: string,
  expectedHashHex: string
): Promise<boolean> {
  if (!password || !saltHex || !expectedHashHex) return false;
  const { hashHex } = await hashPasswordScrypt(password, saltHex);
  return constantTimeEqualHex(hashHex, expectedHashHex);
}

export function validatePasswordStrength(password: string): {
  valid: boolean;
  reason?: string;
} {
  if (typeof password !== 'string' || password.length < 6) {
    return { valid: false, reason: 'Password must be at least 6 characters.' };
  }
  if (password.length > 128) {
    return { valid: false, reason: 'Password is too long.' };
  }
  return { valid: true };
}

export function signSessionToken(
  payload: Omit<SessionTokenPayload, 'iat' | 'exp'>,
  secret: string,
  ttlMs: number = SESSION_TTL_MS,
  now: number = Date.now()
): string {
  const fullPayload: SessionTokenPayload = {
    ...payload,
    iat: now,
    exp: now + ttlMs,
  };
  const bodyB64 = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(bodyB64).digest('base64url');
  return `${bodyB64}.${sigB64}`;
}

export function verifySessionToken(
  token: string | undefined | null,
  secret: string,
  now: number = Date.now()
): SessionTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [bodyB64, sigB64] = parts;
  if (!bodyB64 || !sigB64) return null;
  const expectedSig = crypto.createHmac('sha256', secret).update(bodyB64).digest('base64url');
  if (!constantTimeEqualHex(sigB64, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || now > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function generateProofCode(): string {
  const num = crypto.randomInt(0, 1_000_000);
  return `DR-${String(num).padStart(6, '0')}`;
}

export function createReverseProofChallenge(params: {
  phoneE164: string;
  maskedPhone: string;
  purpose: 'login' | 'profile_verify';
  secret: string;
  now?: number;
  overrideCode?: string;
}): ReverseProofRecord {
  const now = params.now ?? Date.now();
  const id = `rp_${crypto.randomBytes(12).toString('hex')}`;
  const salt = crypto.randomBytes(12).toString('hex');
  const code = params.overrideCode || generateProofCode();
  const phoneHash = hashPhoneKey(params.phoneE164, params.secret);
  const codeHash = hmacHex(`${salt}:${params.phoneE164}:${code}`, params.secret);

  return {
    id,
    phoneE164: params.phoneE164,
    phoneHash,
    maskedPhone: params.maskedPhone,
    code,
    codeHash,
    salt,
    status: 'pending',
    purpose: params.purpose,
    createdAt: now,
    expiresAt: now + REVERSE_PROOF_TTL_MS,
  };
}

export function extractProofCodeFromMessage(message: string): string | null {
  const match = String(message || '').toUpperCase().match(/\bDR-\d{6}\b/);
  return match ? match[0] : null;
}

/**
 * Matches an incoming SMS from the owner's Android SIM forwarder webhook.
 * STRICT: Requires BOTH the exact sender mobile number AND the exact challenge code.
 */
export function matchInboundSmsProof(params: {
  fromRaw: string;
  messageBody: string;
  challenges: Iterable<ReverseProofRecord>;
  secret: string;
  now?: number;
}): { matched: boolean; challenge?: ReverseProofRecord; reason?: string } {
  const now = params.now ?? Date.now();
  const code = extractProofCodeFromMessage(params.messageBody);
  if (!code) {
    return { matched: false, reason: 'no_code_found' };
  }
  const { digits10 } = cleanToIndianDigits(params.fromRaw);
  if (digits10.length !== 10 || !/^[6-9]\d{9}$/.test(digits10)) {
    return { matched: false, reason: 'invalid_sender_number' };
  }
  const senderE164 = `+91${digits10}`;

  for (const ch of params.challenges) {
    if (ch.status !== 'pending') continue;
    if (now > ch.expiresAt) {
      ch.status = 'expired';
      continue;
    }
    const candidateHash = hmacHex(`${ch.salt}:${senderE164}:${code}`, params.secret);
    if (constantTimeEqualHex(candidateHash, ch.codeHash) && ch.phoneE164 === senderE164) {
      ch.status = 'verified';
      ch.source = 'android_webhook';
      ch.verifiedAt = now;
      return { matched: true, challenge: ch };
    }
  }

  return { matched: false, reason: 'sender_or_code_mismatch' };
}

export function verifyWebhookSecret(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected || expected.length < 8) return false;
  return constantTimeEqualHex(provided.trim(), expected.trim());
}

export function checkSlidingWindowRateLimit(
  buckets: Map<string, number[]>,
  key: string,
  maxRequests: number,
  windowMs: number,
  now: number = Date.now()
): { allowed: boolean; retryAfterSec: number; remaining: number } {
  const existing = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (existing.length >= maxRequests) {
    const oldest = existing[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    buckets.set(key, existing);
    return { allowed: false, retryAfterSec, remaining: 0 };
  }
  existing.push(now);
  buckets.set(key, existing);
  return {
    allowed: true,
    retryAfterSec: 0,
    remaining: Math.max(0, maxRequests - existing.length),
  };
}

export function verifyAdminSetupSecret(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected || expected.trim().length < 12) return false;
  return constantTimeEqualHex(provided.trim(), expected.trim());
}

export function isAuthorizedAdminSession(
  payload: SessionTokenPayload | null | undefined,
  expectedAdminEmail: string
): boolean {
  if (!payload || payload.adminPasskey !== true) return false;
  return (payload.adminEmail || '').trim().toLowerCase() === expectedAdminEmail.trim().toLowerCase();
}

export function evaluateDuplicateRisk(checkCount: number, linkedAccounts: number): 'low' | 'medium' | 'high' {
  if (linkedAccounts >= 3) return 'high';
  if (linkedAccounts === 2 || checkCount >= 10) return 'medium';
  return 'low';
}

export interface EcP256PublicKeyJwk {
  kty: string;
  crv: string;
  x: string;
  y: string;
}

export function isValidP256PublicKeyJwk(jwk: unknown): jwk is EcP256PublicKeyJwk {
  if (!jwk || typeof jwk !== 'object') return false;
  const candidate = jwk as Record<string, unknown>;
  return (
    candidate.kty === 'EC' &&
    candidate.crv === 'P-256' &&
    typeof candidate.x === 'string' &&
    candidate.x.length >= 32 &&
    candidate.x.length <= 128 &&
    typeof candidate.y === 'string' &&
    candidate.y.length >= 32 &&
    candidate.y.length <= 128
  );
}

export function computeDeviceKeyId(jwk: EcP256PublicKeyJwk): string {
  const canonical = JSON.stringify({
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  });
  return `dev_${crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24)}`;
}

/**
 * Verifies a WebCrypto SubtleCrypto ECDSA (P-256 + SHA-256, IEEE P1363 format) device assertion.
 */
export function verifyEcdsaDeviceSignature(params: {
  publicKeyJwk: unknown;
  challenge: string;
  signatureB64Url: string;
}): boolean {
  try {
    if (!isValidP256PublicKeyJwk(params.publicKeyJwk)) return false;
    if (!params.challenge || !params.signatureB64Url) return false;
    const keyObject = crypto.createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: params.publicKeyJwk.x,
        y: params.publicKeyJwk.y,
      },
      format: 'jwk',
    });
    const sigBuf = Buffer.from(params.signatureB64Url, 'base64url');
    if (sigBuf.length !== 64) return false;
    return crypto.verify(
      'sha256',
      Buffer.from(params.challenge, 'utf8'),
      { key: keyObject, dsaEncoding: 'ieee-p1363' },
      sigBuf
    );
  } catch {
    return false;
  }
}

export function buildAssetLinksDocument(
  packageName: string | undefined,
  sha256FingerprintsCsv: string | undefined
) {
  const pkg = (packageName || '').trim();
  const fingerprints = String(sha256FingerprintsCsv || '')
    .split(/[\s,]+/)
    .map((fp) => fp.trim().toUpperCase())
    .filter((fp) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fp));

  if (!pkg || fingerprints.length === 0) {
    return [];
  }

  return [
    {
      relation: [
        'delegate_permission/common.handle_all_urls',
        'delegate_permission/common.get_login_creds',
      ],
      target: {
        namespace: 'android_app',
        package_name: pkg,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

