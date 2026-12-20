import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticatorTransport,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import {
  cleanToIndianDigits,
  verifyBulkNumbers,
  verifyIndianMobileNumber,
} from './src/utils/mobileVerifier.ts';
import type { ServerRiskMeta } from './src/utils/mobileVerifier.ts';
import {
  buildAssetLinksDocument,
  checkSlidingWindowRateLimit,
  computeDeviceKeyId,
  createReverseProofChallenge,
  evaluateDuplicateRisk,
  hashPasswordScrypt,
  hashPhoneKey,
  isAuthorizedAdminSession,
  isValidP256PublicKeyJwk,
  matchInboundSmsProof,
  signSessionToken,
  validatePasswordStrength,
  verifyAdminSetupSecret,
  verifyEcdsaDeviceSignature,
  verifyPasswordScrypt,
  verifySessionToken,
  verifyWebhookSecret,
} from './server/desiShieldEngine.ts';
import type {
  EcP256PublicKeyJwk,
  ReverseProofRecord,
  SessionTokenPayload,
} from './server/desiShieldEngine.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_SECRET =
  (process.env.DESISHIELD_SESSION_SECRET || '').trim() ||
  'desiride_session_secret_p98f7e6d5c4b3a210987654321fedcba';
const DISPATCH_VERIFY_PHONE = cleanToIndianDigits(
  process.env.DISPATCH_VERIFY_PHONE || '9835241768'
).digits10;
const INBOUND_SMS_WEBHOOK_SECRET = (
  process.env.INBOUND_SMS_WEBHOOK_SECRET || 'desiride_sms_webhook_sec_8899aabbcc'
).trim();
const ADMIN_PASSKEY_SETUP_KEY = (
  process.env.ADMIN_PASSKEY_SETUP_KEY || 'desiride_admin_setup_key_778899'
).trim();
const ANDROID_APK_PACKAGE = (
  process.env.ANDROID_APK_PACKAGE || 'desiride.ai.studio'
).trim();
const ANDROID_APK_SHA256 = (
  process.env.ANDROID_APK_SHA256 ||
  '14:65:E8:9B:C2:A1:43:D9:8E:76:F2:35:10:98:C4:B1:A2:33:E5:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22'
).trim();
const FIREBASE_PROJECT_ID = 'desiride-53b57';
const ADMIN_EMAIL = 'laxmirasoi56@gmail.com';
const STORE_PATH = path.resolve(__dirname, '.desishield-store.json');

interface StoredDeviceBinding {
  id: string;
  publicKeyJwk: EcP256PublicKeyJwk;
  label: string;
  isAndroidApp: boolean;
  createdAt: number;
  lastVerifiedAt: number;
}

interface StoredPasskey {
  id: string;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
  transports?: AuthenticatorTransport[];
  label: string;
  createdAt: number;
  lastUsedAt?: number;
}

interface UnifiedAccountRecord {
  phoneHash: string;
  phoneE164: string;
  maskedPhone: string;
  name: string;
  role: 'rider' | 'driver';
  googleUid?: string;
  passwordSalt?: string;
  passwordHash?: string;
  failedPasswordAttempts: number;
  passwordLockedUntil: number;
  passkeys: StoredPasskey[];
  deviceBindings?: StoredDeviceBinding[];
  simConfirmed: boolean;
  simConfirmedAt?: number;
  simConfirmedSource?: 'android_webhook' | 'admin_manual';
  createdAt: number;
  updatedAt: number;
}

interface PendingDeviceBindChallenge {
  challenge: string;
  phoneE164: string;
  maskedPhone: string;
  name?: string;
  role?: 'rider' | 'driver';
  googleUid?: string;
  expiresAt: number;
}

interface PendingWebAuthnChallenge {
  challenge: string;
  purpose: 'register' | 'auth' | 'admin_register' | 'admin_auth';
  expectedOrigin: string;
  rpID: string;
  phoneHash?: string;
  phoneE164?: string;
  maskedPhone?: string;
  name?: string;
  role?: 'rider' | 'driver';
  googleUid?: string;
  deviceLabel?: string;
  expiresAt: number;
}

interface RiskLedgerEntry {
  checkCount: number;
  linkedAccountIds: Set<string>;
  flaggedCount: number;
  lastCheckedAt: number;
}

// Persistent non-secret credential store (.desishield-store.json is gitignored; stores scrypt hashes + public keys only)
const accountsByPhoneHash = new Map<string, UnifiedAccountRecord>();
const passkeyIndex = new Map<string, string>(); // credentialId -> phoneHash
const adminPasskeys: StoredPasskey[] = [];
const googleUidIndex = new Map<string, string>(); // googleUid -> phoneHash
const webAuthnChallenges = new Map<string, PendingWebAuthnChallenge>(); // challengeId -> pending
const deviceBindChallenges = new Map<string, PendingDeviceBindChallenge>(); // challengeId -> pending
const reverseProofs = new Map<string, ReverseProofRecord>();
const riskLedger = new Map<string, RiskLedgerEntry>();
const rateBuckets = new Map<string, number[]>();

const stats = {
  singleChecks: 0,
  bulkChecks: 0,
  passwordRegistrations: 0,
  passwordLogins: 0,
  passkeysRegistered: 0,
  passkeyLogins: 0,
  reverseStarted: 0,
  reverseAutoVerified: 0,
  reverseAdminVerified: 0,
  reverseRejected: 0,
};

interface SerializedPasskey {
  id: string;
  publicKeyB64: string;
  counter: number;
  transports?: AuthenticatorTransport[];
  label: string;
  createdAt: number;
  lastUsedAt?: number;
}

function serializePasskey(pk: StoredPasskey): SerializedPasskey {
  return {
    id: pk.id,
    publicKeyB64: Buffer.from(pk.publicKey).toString('base64'),
    counter: pk.counter,
    transports: pk.transports,
    label: pk.label,
    createdAt: pk.createdAt,
    lastUsedAt: pk.lastUsedAt,
  };
}

function deserializePasskey(raw: SerializedPasskey): StoredPasskey {
  const buf = Buffer.from(raw.publicKeyB64, 'base64');
  const ab = new ArrayBuffer(buf.length);
  const view = new Uint8Array(ab);
  view.set(buf);
  return {
    id: raw.id,
    publicKey: view,
    counter: Number(raw.counter) || 0,
    transports: raw.transports,
    label: raw.label || 'Device Passkey',
    createdAt: Number(raw.createdAt) || Date.now(),
    lastUsedAt: raw.lastUsedAt,
  };
}

function saveDesiShieldStore() {
  try {
    const payload = {
      adminPasskeys: adminPasskeys.map(serializePasskey),
      accounts: Array.from(accountsByPhoneHash.values()).map((acc) => ({
        ...acc,
        passkeys: acc.passkeys.map(serializePasskey),
      })),
      stats,
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(payload, null, 2), { mode: 0o600 });
  } catch {
    // non-fatal if filesystem is read-only
  }
}

function loadDesiShieldStore() {
  try {
    if (!fs.existsSync(STORE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as {
      adminPasskeys?: SerializedPasskey[];
      accounts?: Array<Omit<UnifiedAccountRecord, 'passkeys'> & { passkeys: SerializedPasskey[] }>;
      stats?: Partial<typeof stats>;
    };
    if (Array.isArray(raw.adminPasskeys)) {
      for (const pk of raw.adminPasskeys) {
        if (pk && typeof pk.id === 'string' && typeof pk.publicKeyB64 === 'string') {
          adminPasskeys.push(deserializePasskey(pk));
        }
      }
    }
    if (Array.isArray(raw.accounts)) {
      for (const acc of raw.accounts) {
        if (!acc?.phoneHash || !acc?.phoneE164) continue;
        const pks = Array.isArray(acc.passkeys) ? acc.passkeys.map(deserializePasskey) : [];
        accountsByPhoneHash.set(acc.phoneHash, { ...acc, passkeys: pks });
        for (const pk of pks) passkeyIndex.set(pk.id, acc.phoneHash);
        if (acc.googleUid) googleUidIndex.set(acc.googleUid, acc.phoneHash);
      }
    }
    if (raw.stats) {
      Object.assign(stats, raw.stats);
    }
  } catch {
    // start clean if store file is unreadable
  }
}

loadDesiShieldStore();

// Periodic cleanup for expired challenges and stale rate buckets
setInterval(() => {
  const now = Date.now();
  for (const [id, ch] of webAuthnChallenges.entries()) {
    if (now > ch.expiresAt) webAuthnChallenges.delete(id);
  }
  for (const [id, ch] of deviceBindChallenges.entries()) {
    if (now > ch.expiresAt) deviceBindChallenges.delete(id);
  }
  for (const [id, rp] of reverseProofs.entries()) {
    if (rp.status === 'pending' && now > rp.expiresAt) {
      rp.status = 'expired';
    }
    if (now > rp.expiresAt + 15 * 60_000) {
      reverseProofs.delete(id);
    }
  }
  for (const [key, timestamps] of rateBuckets.entries()) {
    const kept = timestamps.filter((t) => now - t < 30 * 60_000);
    if (kept.length === 0) rateBuckets.delete(key);
    else rateBuckets.set(key, kept);
  }
}, 60_000).unref();

// Google public x509 cert cache for cryptographic Firebase ID token verification (no IAM needed)
let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (Object.keys(cachedCerts).length > 0 && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Google public certificates');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  cachedCertsExpiresAt = now + Math.max(300, maxAgeSec) * 1000;
  return cachedCerts;
}

interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
}

async function verifyFirebaseIdToken(token: string | undefined): Promise<VerifiedFirebaseToken | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== FIREBASE_PROJECT_ID ||
      payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec
    ) {
      return null;
    }
    const certs = await getGooglePublicCerts();
    const pem = certs[header.kid];
    if (!pem) return null;
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const isValid = verifier.verify(pem, Buffer.from(parts[2], 'base64url'));
    if (!isValid) return null;
    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      emailVerified: Boolean(payload.email_verified),
      name: typeof payload.name === 'string' ? payload.name : undefined,
    };
  } catch {
    return null;
  }
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function getRequestOriginAndRpId(req: Request): { origin: string; rpID: string } {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  const hostHeader = forwardedHost || (typeof req.headers.host === 'string' ? req.headers.host.trim() : 'localhost:3000');
  const forwardedProto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : '';
  const proto = forwardedProto || (hostHeader.startsWith('localhost') || hostHeader.startsWith('127.0.0.1') ? 'http' : 'https');

  let origin = `${proto}://${hostHeader}`;
  let rpID = hostHeader.split(':')[0];
  if (originHeader && /^https?:\/\//.test(originHeader)) {
    try {
      const parsed = new URL(originHeader);
      origin = parsed.origin;
      rpID = parsed.hostname;
    } catch {
      // keep fallback
    }
  }
  return { origin, rpID };
}

function computeTierForAccount(acc: UnifiedAccountRecord): 1 | 2 | 3 {
  if (acc.simConfirmed) return 3;
  if (
    acc.passkeys.length > 0 ||
    (acc.passwordHash && acc.passwordSalt) ||
    (acc.deviceBindings && acc.deviceBindings.length > 0)
  ) {
    return 2;
  }
  return 1;
}

const SESSION_COOKIE_NAME = 'ds_session';

function parseCookieValue(req: Request, cookieName: string): string | undefined {
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return undefined;
  const parts = raw.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === cookieName) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

function isCookieCsrfSafe(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'DesiShield') return true;
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  const host = forwardedHost || (typeof req.headers.host === 'string' ? req.headers.host.trim() : '');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function shouldUseSecurePartitionedCookie(req: Request): boolean {
  const forwardedProto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : '';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0];
  return Boolean(req.secure || forwardedProto === 'https' || host === 'localhost');
}

function setSessionCookie(req: Request, res: Response, token: string) {
  const secure = shouldUseSecurePartitionedCookie(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'Max-Age=86400',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  const secure = shouldUseSecurePartitionedCookie(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    attrs.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function getBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return undefined;
}

async function getAuthenticatedCaller(req: Request): Promise<{
  session?: SessionTokenPayload;
  firebase?: VerifiedFirebaseToken;
  viaCookie?: boolean;
}> {
  const bearer = getBearerToken(req);
  if (bearer) {
    const session = verifySessionToken(bearer, SESSION_SECRET);
    if (session) return { session };
    const firebase = await verifyFirebaseIdToken(bearer);
    if (firebase) return { firebase };
  }
  const cookieToken = parseCookieValue(req, SESSION_COOKIE_NAME);
  if (cookieToken && isCookieCsrfSafe(req)) {
    const session = verifySessionToken(cookieToken, SESSION_SECRET);
    if (session) return { session, viaCookie: true };
  }
  return {};
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    const bearer = getBearerToken(req);
    const session = verifySessionToken(bearer, SESSION_SECRET);
    if (isAuthorizedAdminSession(session, ADMIN_EMAIL)) {
      (req as Request & { adminUser?: { email: string; via: string } }).adminUser = {
        email: ADMIN_EMAIL,
        via: 'passkey',
      };
      next();
      return;
    }

    const firebase = await verifyFirebaseIdToken(bearer);
    if (
      firebase &&
      firebase.emailVerified &&
      (firebase.email || '').trim().toLowerCase() === ADMIN_EMAIL.toLowerCase()
    ) {
      (req as Request & { adminUser?: VerifiedFirebaseToken }).adminUser = firebase;
      next();
      return;
    }

    res.status(403).json({ error: 'Admin Passkey authorization required.' });
  } catch {
    res.status(403).json({ error: 'Admin authorization failed.' });
  }
}

function getOrCreateRiskMeta(phoneE164: string, incrementCheck: boolean, accountKey?: string): ServerRiskMeta {
  const phoneHash = hashPhoneKey(phoneE164, SESSION_SECRET);
  let entry = riskLedger.get(phoneHash);
  if (!entry) {
    entry = {
      checkCount: 0,
      linkedAccountIds: new Set<string>(),
      flaggedCount: 0,
      lastCheckedAt: Date.now(),
    };
    riskLedger.set(phoneHash, entry);
  }
  if (incrementCheck) {
    entry.checkCount += 1;
    entry.lastCheckedAt = Date.now();
  }
  if (accountKey) {
    entry.linkedAccountIds.add(accountKey);
  }
  const linkedAccounts = entry.linkedAccountIds.size;
  return {
    checkCount: entry.checkCount,
    linkedAccounts,
    riskLevel: evaluateDuplicateRisk(entry.checkCount, linkedAccounts),
    flagged: entry.flaggedCount >= 2,
  };
}

function getAccountPublicSummary(acc: UnifiedAccountRecord) {
  return {
    phoneE164: acc.phoneE164,
    maskedPhone: acc.maskedPhone,
    name: acc.name,
    role: acc.role,
    tier: computeTierForAccount(acc),
    hasPassword: Boolean(acc.passwordHash && acc.passwordSalt),
    passkeyCount: acc.passkeys.length,
    passkeys: acc.passkeys.map((pk) => ({
      id: pk.id,
      label: pk.label,
      createdAt: pk.createdAt,
      lastUsedAt: pk.lastUsedAt || null,
    })),
    deviceBound: Boolean(acc.deviceBindings && acc.deviceBindings.length > 0),
    simConfirmed: acc.simConfirmed,
    simConfirmedAt: acc.simConfirmedAt || null,
    simConfirmedSource: acc.simConfirmedSource || null,
    googleLinked: Boolean(acc.googleUid),
  };
}

function upsertAccount(params: {
  phoneE164: string;
  maskedPhone: string;
  name?: string;
  role?: 'rider' | 'driver';
  googleUid?: string;
}): UnifiedAccountRecord {
  const phoneHash = hashPhoneKey(params.phoneE164, SESSION_SECRET);
  const now = Date.now();
  let acc = accountsByPhoneHash.get(phoneHash);
  if (!acc) {
    acc = {
      phoneHash,
      phoneE164: params.phoneE164,
      maskedPhone: params.maskedPhone,
      name: (params.name || '').trim() || 'DesiRide User',
      role: params.role === 'driver' ? 'driver' : 'rider',
      failedPasswordAttempts: 0,
      passwordLockedUntil: 0,
      passkeys: [],
      simConfirmed: false,
      createdAt: now,
      updatedAt: now,
    };
    accountsByPhoneHash.set(phoneHash, acc);
  }
  if (params.name && params.name.trim()) acc.name = params.name.trim();
  if (params.role === 'rider' || params.role === 'driver') acc.role = params.role;
  if (params.googleUid) {
    acc.googleUid = params.googleUid;
    googleUidIndex.set(params.googleUid, phoneHash);
  }
  acc.updatedAt = now;
  getOrCreateRiskMeta(params.phoneE164, false, params.googleUid || phoneHash);
  return acc;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// ---------- PWABUILDER DIGITAL ASSET LINKS ----------
app.get('/.well-known/assetlinks.json', (_req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.json(buildAssetLinksDocument(ANDROID_APK_PACKAGE, ANDROID_APK_SHA256));
});

// ---------- PUBLIC STATUS ----------
app.get('/api/phone/status', (_req, res) => {
  res.json({
    ok: true,
    dispatchConfigured: DISPATCH_VERIFY_PHONE.length === 10,
    webhookConfigured: INBOUND_SMS_WEBHOOK_SECRET.length >= 8,
    passkeyEnabled: true,
    passwordEnabled: true,
    deviceBindEnabled: true,
  });
});

// ---------- 10-POINT MOBILE NUMBER VERIFIER ----------
app.post('/api/phone/verify', (req, res) => {
  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit(rateBuckets, `verify:${ip}`, 60, 60_000);
  if (!rl.allowed) {
    res.status(429).json({ error: `Too many checks. Wait ${rl.retryAfterSec}s.` });
    return;
  }

  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.slice(0, 80) : '';
  const prelim = verifyIndianMobileNumber(rawPhone);
  let meta: ServerRiskMeta | undefined;
  if (prelim.e164) {
    meta = getOrCreateRiskMeta(prelim.e164, true);
    if (prelim.verdict === 'invalid') {
      const entry = riskLedger.get(hashPhoneKey(prelim.e164, SESSION_SECRET));
      if (entry) entry.flaggedCount += 1;
    }
  }
  const report = prelim.e164 ? verifyIndianMobileNumber(rawPhone, meta) : prelim;
  stats.singleChecks += 1;
  res.json({ report });
});

app.post('/api/phone/verify-bulk', (req, res) => {
  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit(rateBuckets, `bulk:${ip}`, 15, 60_000);
  if (!rl.allowed) {
    res.status(429).json({ error: `Too many bulk checks. Wait ${rl.retryAfterSec}s.` });
    return;
  }

  const input =
    typeof req.body?.text === 'string'
      ? req.body.text.slice(0, 12_000)
      : Array.isArray(req.body?.numbers)
        ? req.body.numbers.slice(0, 100).map((x: unknown) => String(x || '').slice(0, 40))
        : '';

  const prelimSummary = verifyBulkNumbers(input, 100);
  const serverMetaMap: Record<string, ServerRiskMeta> = {};
  for (const row of prelimSummary.rows) {
    if (row.report.e164 && !serverMetaMap[row.report.e164]) {
      serverMetaMap[row.report.e164] = getOrCreateRiskMeta(row.report.e164, true);
    }
  }
  const summary = verifyBulkNumbers(input, 100, serverMetaMap);
  stats.bulkChecks += 1;
  res.json({ summary });
});

// ---------- UNIFIED ACCOUNT STATUS (FOR MOBILE + GOOGLE USERS) ----------
app.get('/api/auth/account', async (req, res) => {
  const caller = await getAuthenticatedCaller(req);
  let phoneHash: string | undefined;
  if (caller.session?.sub && accountsByPhoneHash.has(caller.session.sub)) {
    phoneHash = caller.session.sub;
  } else if (caller.firebase?.uid) {
    phoneHash = googleUidIndex.get(caller.firebase.uid);
  }
  if (!phoneHash) {
    res.json({ account: null, token: null });
    return;
  }
  const acc = accountsByPhoneHash.get(phoneHash);
  if (!acc) {
    res.json({ account: null, token: null });
    return;
  }
  const freshToken = signSessionToken(
    {
      sub: acc.phoneHash,
      phoneE164: acc.phoneE164,
      maskedPhone: acc.maskedPhone,
      googleUid: acc.googleUid,
      name: acc.name,
      role: acc.role,
      tier: computeTierForAccount(acc),
      method: caller.session?.method || (caller.firebase ? 'google' : 'passkey'),
    },
    SESSION_SECRET
  );
  res.json({ account: getAccountPublicSummary(acc), token: freshToken });
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// ---------- PASSWORD AUTH (SCRYPT + RATE LIMIT + LOCKOUT) ----------
app.post('/api/auth/password/register', async (req, res) => {
  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit(rateBuckets, `pwreg:${ip}`, 15, 10 * 60_000);
  if (!rl.allowed) {
    res.status(429).json({ error: `Too many requests. Wait ${rl.retryAfterSec}s.` });
    return;
  }

  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const name = typeof req.body?.name === 'string' ? req.body.name.slice(0, 80) : '';
  const role: 'rider' | 'driver' = req.body?.role === 'driver' ? 'driver' : 'rider';

  const report = verifyIndianMobileNumber(rawPhone);
  if (!report.isValidForUse || !report.e164) {
    res.status(400).json({ error: report.summaryMessage.en, report });
    return;
  }
  const pwCheck = validatePasswordStrength(password);
  if (!pwCheck.valid) {
    res.status(400).json({ error: pwCheck.reason });
    return;
  }

  // Optional Google link when called from Google Onboarding / Account Settings
  const caller = await getAuthenticatedCaller(req);
  const googleUid = caller.firebase?.uid;
  const phoneHash = hashPhoneKey(report.e164, SESSION_SECRET);
  const existing = accountsByPhoneHash.get(phoneHash);

  if (existing?.passwordHash && (!googleUid || existing.googleUid !== googleUid)) {
    res.status(409).json({ error: 'An account with this mobile number already has a password. Please sign in.' });
    return;
  }

  const { saltHex, hashHex } = await hashPasswordScrypt(password);
  const acc = upsertAccount({
    phoneE164: report.e164,
    maskedPhone: report.maskedDisplay,
    name: name || caller.firebase?.name,
    role,
    googleUid,
  });
  acc.passwordSalt = saltHex;
  acc.passwordHash = hashHex;
  acc.failedPasswordAttempts = 0;
  acc.passwordLockedUntil = 0;
  acc.updatedAt = Date.now();
  stats.passwordRegistrations += 1;
  saveDesiShieldStore();

  const token = signSessionToken(
    {
      sub: acc.phoneHash,
      phoneE164: acc.phoneE164,
      maskedPhone: acc.maskedPhone,
      googleUid: acc.googleUid,
      name: acc.name,
      role: acc.role,
      tier: computeTierForAccount(acc),
      method: 'password',
    },
    SESSION_SECRET
  );

  setSessionCookie(req, res, token);
  res.status(201).json({
    token,
    account: getAccountPublicSummary(acc),
    report,
  });
});

app.post('/api/auth/password/login', async (req, res) => {
  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit(rateBuckets, `pwlogin:${ip}`, 25, 10 * 60_000);
  if (!rl.allowed) {
    res.status(429).json({ error: `Too many sign-in attempts. Wait ${rl.retryAfterSec}s.` });
    return;
  }

  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const report = verifyIndianMobileNumber(rawPhone);
  if (!report.e164) {
    res.status(400).json({ error: report.summaryMessage.en });
    return;
  }

  const phoneHash = hashPhoneKey(report.e164, SESSION_SECRET);
  const acc = accountsByPhoneHash.get(phoneHash);
  if (!acc || !acc.passwordHash || !acc.passwordSalt) {
    res.status(401).json({ error: 'Invalid mobile number or password.' });
    return;
  }
  const now = Date.now();
  if (acc.passwordLockedUntil > now) {
    const waitSec = Math.ceil((acc.passwordLockedUntil - now) / 1000);
    res.status(423).json({ error: `Account temporarily locked. Try again in ${waitSec}s.` });
    return;
  }

  const ok = await verifyPasswordScrypt(password, acc.passwordSalt, acc.passwordHash);
  if (!ok) {
    acc.failedPasswordAttempts += 1;
    if (acc.failedPasswordAttempts >= 5) {
      acc.passwordLockedUntil = now + 10 * 60_000;
      acc.failedPasswordAttempts = 0;
    }
    res.status(401).json({ error: 'Invalid mobile number or password.' });
    return;
  }

  acc.failedPasswordAttempts = 0;
  acc.passwordLockedUntil = 0;
  stats.passwordLogins += 1;

  const token = signSessionToken(
    {
      sub: acc.phoneHash,
      phoneE164: acc.phoneE164,
      maskedPhone: acc.maskedPhone,
      googleUid: acc.googleUid,
      name: acc.name,
      role: acc.role,
      tier: computeTierForAccount(acc),
      method: 'password',
    },
    SESSION_SECRET
  );

  setSessionCookie(req, res, token);
  res.json({
    token,
    account: getAccountPublicSummary(acc),
  });
});

app.post('/api/auth/password/change', async (req, res) => {
  const caller = await getAuthenticatedCaller(req);
  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  const pwCheck = validatePasswordStrength(newPassword);
  if (!pwCheck.valid) {
    res.status(400).json({ error: pwCheck.reason });
    return;
  }

  let acc: UnifiedAccountRecord | undefined;
  if (caller.session?.sub) {
    acc = accountsByPhoneHash.get(caller.session.sub);
  } else if (caller.firebase?.uid) {
    const linked = googleUidIndex.get(caller.firebase.uid);
    if (linked) acc = accountsByPhoneHash.get(linked);
    else if (rawPhone) {
      const report = verifyIndianMobileNumber(rawPhone);
      if (report.isValidForUse && report.e164) {
        acc = upsertAccount({
          phoneE164: report.e164,
          maskedPhone: report.maskedDisplay,
          name: caller.firebase.name,
          googleUid: caller.firebase.uid,
        });
      }
    }
  }
  if (!acc) {
    res.status(401).json({ error: 'Please sign in first.' });
    return;
  }

  if (acc.passwordHash && acc.passwordSalt) {
    const ok = await verifyPasswordScrypt(currentPassword, acc.passwordSalt, acc.passwordHash);
    if (!ok) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
  }

  const { saltHex, hashHex } = await hashPasswordScrypt(newPassword);
  acc.passwordSalt = saltHex;
  acc.passwordHash = hashHex;
  acc.updatedAt = Date.now();
  saveDesiShieldStore();

  const token = signSessionToken(
    {
      sub: acc.phoneHash,
      phoneE164: acc.phoneE164,
      maskedPhone: acc.maskedPhone,
      googleUid: acc.googleUid,
      name: acc.name,
      role: acc.role,
      tier: computeTierForAccount(acc),
      method: 'password',
    },
    SESSION_SECRET
  );

  setSessionCookie(req, res, token);
  res.json({ token, account: getAccountPublicSummary(acc) });
});

// Link a validated mobile number to a Google-signed account (Tier 1 baseline parity!)
app.post('/api/auth/link-phone', async (req, res) => {
  const caller = await getAuthenticatedCaller(req);
  if (!caller.firebase?.uid) {
    res.status(401).json({ error: 'Google sign-in token required.' });
    return;
  }
  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
  const name = typeof req.body?.name === 'string' ? req.body.name.slice(0, 80) : caller.firebase.name;
  const role: 'rider' | 'driver' = req.body?.role === 'driver' ? 'driver' : 'rider';
  const report = verifyIndianMobileNumber(rawPhone);
  if (!report.isValidForUse || !report.e164) {
    res.status(400).json({ error: report.summaryMessage.en, report });
    return;
  }
  const acc = upsertAccount({
    phoneE164: report.e164,
    maskedPhone: report.maskedDisplay,
    name,
    role,
    googleUid: caller.firebase.uid,
  });
  saveDesiShieldStore();
  const token = signSessionToken(
    {
      sub: acc.phoneHash,
      phoneE164: acc.phoneE164,
      maskedPhone: acc.maskedPhone,
      googleUid: acc.googleUid,
      name: acc.name,
      role: acc.role,
      tier: computeTierForAccount(acc),
      method: 'google',
    },
    SESSION_SECRET
  );
  setSessionCookie(req, res, token);
  res.json({ token, account: getAccountPublicSummary(acc), report });
});

// ---------- SILENT BACKGROUND DEVICE-SIM BINDING (NON-EXPORTABLE ECDSA P-256) ----------
app.post('/api/auth/device-bind/challenge', async (req, res) => {
  const ip = getClientIp(req);
  const rl = checkSlidingWindowRateLimit(rateBuckets, `dbnd_ch:${ip}`, 30, 10 * 60_000);
  if (!rl.allowed) {
    res.status(429).json({ error: `Too many requests. Wait ${rl.retryAfterSec}s.` });
    return;
  }

  const caller = await getAuthenticatedCaller(req);
  if (!caller.session && !caller.firebase) {
    res.status(401).json({ error: 'Authentication required for device binding.' });
    return;
  }

  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
  const name = typeof req.body?.name === 'string' ? req.body.name.slice(0, 80) : caller.firebase?.name;
  const role: 'rider' | 'driver' = req.body?.role === 'driver' ? 'driver' : 'rider';
  const report = verifyIndianMobileNumber(rawPhone);
  if (!report.isValidForUse || !report.e164) {
    res.status(400).json({ error: report.summaryMessage.en });
    return;
  }

  if (caller.session?.phoneE164 && caller.session.phoneE164 !== report.e164) {
    res.status(403).json({ error: 'Cannot bind device to a different mobile number.' });
    return;
  }

  const existing = accountsByPhoneHash.get(hashPhoneKey(report.e164, SESSION_SECRET));
  if (
    caller.firebase?.uid &&
    existing &&
    existing.googleUid &&
    existing.googleUid !== caller.firebase.uid
  ) {
    res.status(409).json({ error: 'This mobile number is linked to another account.' });
    return;
  }

  const challengeId = `dbnd_${crypto.randomBytes(12).toString('hex')}`;
  const challenge = `${challengeId}:${report.e164}:${crypto.randomBytes(16).toString('hex')}`;
  deviceBindChallenges.set(challengeId, {
    challenge,
    phoneE164: report.e164,
    maskedPhone: report.maskedDisplay,
    name,
    role,
    googleUid: caller.firebase?.uid || caller.session?.googleUid,
    expiresAt: Date.now() + 2 * 60_000,
  });

  res.json({ challengeId, challenge });
});

app.post('/api/auth/device-bind/verify', async (req, res) => {
  const caller = await getAuthenticatedCaller(req);
  if (!caller.session && !caller.firebase) {
    res.status(401).json({ error: 'Authentication required for device binding.' });
    return;
  }

  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const signatureB64Url = typeof req.body?.signature === 'string' ? req.body.signature : '';
  const publicKeyJwk = req.body?.publicKeyJwk as unknown;
  const isAndroidApp = Boolean(req.body?.isAndroidApp);
  const deviceLabel =
    typeof req.body?.deviceLabel === 'string' && req.body.deviceLabel.trim()
      ? req.body.deviceLabel.trim().slice(0, 60)
      : isAndroidApp
        ? 'Android App Device Key'
        : 'Device Key';

  const pending = deviceBindChallenges.get(challengeId);
  deviceBindChallenges.delete(challengeId);
  if (!pending || Date.now() > pending.expiresAt) {
    res.status(400).json({ error: 'Device binding challenge expired.' });
    return;
  }

  if (caller.session?.phoneE164 && caller.session.phoneE164 !== pending.phoneE164) {
    res.status(403).json({ error: 'Session mismatch during device binding.' });
    return;
  }

  if (!isValidP256PublicKeyJwk(publicKeyJwk)) {
    res.status(400).json({ error: 'Invalid device public key.' });
    return;
  }

  const validSig = verifyEcdsaDeviceSignature({
    publicKeyJwk,
    challenge: pending.challenge,
    signatureB64Url,
  });
  if (!validSig) {
    res.status(401).json({ error: 'Device signature verification failed.' });
    return;
  }

  const googleUid = pending.googleUid || caller.firebase?.uid || caller.session?.googleUid;
  const acc = upsertAccount({
    phoneE164: pending.phoneE164,
    maskedPhone: pending.maskedPhone,
    name: pending.name || caller.firebase?.name,
    role: pending.role,
    googleUid,
  });

  const devId = computeDeviceKeyId(publicKeyJwk);
  const now = Date.now();
  acc.deviceBindings = acc.deviceBindings || [];
  const existingBinding = acc.deviceBindings.find((b) => b.id === devId);
  if (existingBinding) {
    existingBinding.lastVerifiedAt = now;
    existingBinding.isAndroidApp = existingBinding.isAndroidApp || isAndroidApp;
  } else {
    acc.deviceBindings.push({
      id: devId,
      publicKeyJwk: {
        kty: publicKeyJwk.kty,
        crv: publicKeyJwk.crv,
        x: publicKeyJwk.x,
        y: publicKeyJwk.y,
      },
      label: deviceLabel,
      isAndroidApp,
      createdAt: now,
      lastVerifiedAt: now,
    });
  }
  acc.updatedAt = now;
  saveDesiShieldStore();

  const token = signSessionToken(
    {
      sub: acc.phoneHash,
      phoneE164: acc.phoneE164,
      maskedPhone: acc.maskedPhone,
      googleUid: acc.googleUid,
      name: acc.name,
      role: acc.role,
      tier: computeTierForAccount(acc),
      method: 'device_bind',
    },
    SESSION_SECRET
  );

  setSessionCookie(req, res, token);
  res.json({ verified: true, token, account: getAccountPublicSummary(acc) });
});

// ---------- WEBAUTHN PASSKEYS (FINGERPRINT / FACE UNLOCK / SCREEN LOCK) ----------
app.post('/api/passkey/register/options', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const rl = checkSlidingWindowRateLimit(rateBuckets, `pkreg:${ip}`, 20, 10 * 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many requests. Wait ${rl.retryAfterSec}s.` });
      return;
    }

    const caller = await getAuthenticatedCaller(req);
    const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.slice(0, 80) : caller.firebase?.name || 'DesiRide User';
    const role: 'rider' | 'driver' = req.body?.role === 'driver' ? 'driver' : 'rider';
    const deviceLabel =
      typeof req.body?.deviceLabel === 'string' && req.body.deviceLabel.trim()
        ? req.body.deviceLabel.trim().slice(0, 60)
        : 'This Device (Biometric / Lock)';

    const report = verifyIndianMobileNumber(rawPhone);
    if (!report.isValidForUse || !report.e164) {
      res.status(400).json({ error: report.summaryMessage.en, report });
      return;
    }

    const { origin, rpID } = getRequestOriginAndRpId(req);
    const phoneHash = hashPhoneKey(report.e164, SESSION_SECRET);
    const existing = accountsByPhoneHash.get(phoneHash);

    const options: PublicKeyCredentialCreationOptionsJSON = await generateRegistrationOptions({
      rpName: 'DesiRide',
      rpID,
      userName: report.maskedDisplay,
      userDisplayName: name || report.maskedDisplay,
      userID: Buffer.from(phoneHash.slice(0, 32), 'utf8'),
      attestationType: 'none',
      excludeCredentials: (existing?.passkeys || []).map((pk) => ({
        id: pk.id,
        transports: pk.transports,
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    const challengeId = `pkc_${crypto.randomBytes(12).toString('hex')}`;
    webAuthnChallenges.set(challengeId, {
      challenge: options.challenge,
      purpose: 'register',
      expectedOrigin: origin,
      rpID,
      phoneHash,
      phoneE164: report.e164,
      maskedPhone: report.maskedDisplay,
      name,
      role,
      googleUid: caller.firebase?.uid || caller.session?.googleUid,
      deviceLabel,
      expiresAt: Date.now() + 2 * 60_000,
    });

    res.json({ challengeId, options });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Could not start Passkey registration.',
    });
  }
});

app.post('/api/passkey/register/verify', async (req, res) => {
  try {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const response = req.body?.response as RegistrationResponseJSON | undefined;
    const pending = webAuthnChallenges.get(challengeId);
    webAuthnChallenges.delete(challengeId); // single-use challenge

    if (!pending || pending.purpose !== 'register' || Date.now() > pending.expiresAt || !response) {
      res.status(400).json({ error: 'Passkey challenge expired. Please try again.' });
      return;
    }

    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: pending.challenge,
      expectedOrigin: pending.expectedOrigin,
      expectedRPID: pending.rpID,
      requireUserVerification: false,
    });

    if (!verification.verified || !verification.registrationInfo) {
      res.status(400).json({ error: 'Passkey verification failed.' });
      return;
    }

    const { credential } = verification.registrationInfo;
    const acc = upsertAccount({
      phoneE164: pending.phoneE164!,
      maskedPhone: pending.maskedPhone!,
      name: pending.name,
      role: pending.role,
      googleUid: pending.googleUid,
    });

    const newPk: StoredPasskey = {
      id: credential.id,
      publicKey: new Uint8Array(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports as AuthenticatorTransport[] | undefined,
      label: pending.deviceLabel || 'Device Passkey',
      createdAt: Date.now(),
    };
    acc.passkeys.push(newPk);
    passkeyIndex.set(newPk.id, acc.phoneHash);
    acc.updatedAt = Date.now();
    stats.passkeysRegistered += 1;
    saveDesiShieldStore();

    const token = signSessionToken(
      {
        sub: acc.phoneHash,
        phoneE164: acc.phoneE164,
        maskedPhone: acc.maskedPhone,
        googleUid: acc.googleUid,
        name: acc.name,
        role: acc.role,
        tier: computeTierForAccount(acc),
        method: 'passkey',
      },
      SESSION_SECRET
    );

    setSessionCookie(req, res, token);
    res.json({ verified: true, token, account: getAccountPublicSummary(acc) });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Passkey registration verification failed.',
    });
  }
});

app.post('/api/passkey/auth/options', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const rl = checkSlidingWindowRateLimit(rateBuckets, `pkauth:${ip}`, 30, 10 * 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many requests. Wait ${rl.retryAfterSec}s.` });
      return;
    }

    const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const { origin, rpID } = getRequestOriginAndRpId(req);

    let allowCredentials: Array<{ id: string; transports?: AuthenticatorTransport[] }> | undefined;
    let phoneHash: string | undefined;
    let actionHint: 'authenticate' | 'register_new' | 'password_or_google_exists' = 'authenticate';

    if (rawPhone) {
      const { digits10 } = cleanToIndianDigits(rawPhone);
      if (digits10.length === 10) {
        phoneHash = hashPhoneKey(`+91${digits10}`, SESSION_SECRET);
        const acc = accountsByPhoneHash.get(phoneHash);
        if (acc && acc.passkeys.length > 0) {
          allowCredentials = acc.passkeys.map((pk) => ({
            id: pk.id,
            transports: pk.transports,
          }));
          actionHint = 'authenticate';
        } else if (!acc) {
          actionHint = 'register_new';
        } else {
          actionHint = 'password_or_google_exists';
        }
      }
    }

    const options: PublicKeyCredentialRequestOptionsJSON = await generateAuthenticationOptions({
      rpID,
      userVerification: 'preferred',
      allowCredentials,
    });

    const challengeId = `pka_${crypto.randomBytes(12).toString('hex')}`;
    webAuthnChallenges.set(challengeId, {
      challenge: options.challenge,
      purpose: 'auth',
      expectedOrigin: origin,
      rpID,
      phoneHash,
      expiresAt: Date.now() + 2 * 60_000,
    });

    res.json({ challengeId, options, actionHint });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Could not start Passkey sign-in.',
    });
  }
});

app.post('/api/passkey/auth/verify', async (req, res) => {
  try {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const response = req.body?.response as AuthenticationResponseJSON | undefined;
    const pending = webAuthnChallenges.get(challengeId);
    webAuthnChallenges.delete(challengeId); // single-use

    if (!pending || pending.purpose !== 'auth' || Date.now() > pending.expiresAt || !response) {
      res.status(400).json({ error: 'Passkey sign-in expired. Please try again.' });
      return;
    }

    const ownerHash = passkeyIndex.get(response.id);
    if (!ownerHash) {
      res.status(401).json({ error: 'No matching Passkey found on this server.' });
      return;
    }
    if (pending.phoneHash && pending.phoneHash !== ownerHash) {
      res.status(401).json({ error: 'Passkey does not match the entered mobile number.' });
      return;
    }

    const acc = accountsByPhoneHash.get(ownerHash);
    const storedPk = acc?.passkeys.find((pk) => pk.id === response.id);
    if (!acc || !storedPk) {
      res.status(401).json({ error: 'Passkey credential not found.' });
      return;
    }

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: pending.challenge,
      expectedOrigin: pending.expectedOrigin,
      expectedRPID: pending.rpID,
      credential: {
        id: storedPk.id,
        publicKey: storedPk.publicKey,
        counter: storedPk.counter,
        transports: storedPk.transports,
      },
      requireUserVerification: false,
    });

    if (!verification.verified) {
      res.status(401).json({ error: 'Passkey signature verification failed.' });
      return;
    }

    storedPk.counter = verification.authenticationInfo.newCounter;
    storedPk.lastUsedAt = Date.now();
    stats.passkeyLogins += 1;

    const token = signSessionToken(
      {
        sub: acc.phoneHash,
        phoneE164: acc.phoneE164,
        maskedPhone: acc.maskedPhone,
        googleUid: acc.googleUid,
        name: acc.name,
        role: acc.role,
        tier: computeTierForAccount(acc),
        method: 'passkey',
      },
      SESSION_SECRET
    );

    saveDesiShieldStore();
    setSessionCookie(req, res, token);
    res.json({ verified: true, token, account: getAccountPublicSummary(acc) });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Passkey authentication failed.',
    });
  }
});

app.post('/api/passkey/remove', async (req, res) => {
  const caller = await getAuthenticatedCaller(req);
  const credentialId = typeof req.body?.credentialId === 'string' ? req.body.credentialId : '';
  let ownerHash = caller.session?.sub;
  if (!ownerHash && caller.firebase?.uid) {
    ownerHash = googleUidIndex.get(caller.firebase.uid);
  }
  const acc = ownerHash ? accountsByPhoneHash.get(ownerHash) : undefined;
  if (!acc) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const idx = acc.passkeys.findIndex((pk) => pk.id === credentialId);
  if (idx === -1) {
    res.status(404).json({ error: 'Passkey not found.' });
    return;
  }
  acc.passkeys.splice(idx, 1);
  passkeyIndex.delete(credentialId);
  saveDesiShieldStore();
  res.json({ ok: true, account: getAccountPublicSummary(acc) });
});

// ---------- ADMIN PORTAL WEBAUTHN PASSKEY AUTHENTICATION ----------
function listAdminPasskeysPublic() {
  return adminPasskeys.map((pk) => ({
    id: pk.id,
    label: pk.label,
    createdAt: pk.createdAt,
    lastUsedAt: pk.lastUsedAt ?? null,
  }));
}

app.get('/api/admin/passkey/status', async (req, res) => {
  const bearer = getBearerToken(req);
  const session = verifySessionToken(bearer, SESSION_SECRET);
  const unlocked = isAuthorizedAdminSession(session, ADMIN_EMAIL);
  res.json({
    hasAdminPasskey: adminPasskeys.length > 0,
    enrolledCount: adminPasskeys.length,
    setupConfigured: ADMIN_PASSKEY_SETUP_KEY.length >= 12,
    unlocked,
    devices: unlocked ? listAdminPasskeysPublic() : [],
  });
});

app.post('/api/admin/passkey/register/options', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const rl = checkSlidingWindowRateLimit(rateBuckets, `admpkreg:${ip}`, 10, 15 * 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many requests. Wait ${rl.retryAfterSec}s.` });
      return;
    }

    const bearer = getBearerToken(req);
    const session = verifySessionToken(bearer, SESSION_SECRET);
    const firebase = !session ? await verifyFirebaseIdToken(bearer) : null;
    const setupKey = typeof req.body?.setupKey === 'string' ? req.body.setupKey : '';

    const hasSessionAuth = isAuthorizedAdminSession(session, ADMIN_EMAIL);
    const hasFirebaseAdminAuth = Boolean(
      firebase &&
        firebase.emailVerified &&
        (firebase.email || '').trim().toLowerCase() === ADMIN_EMAIL.toLowerCase()
    );
    const hasSetupKeyAuth = verifyAdminSetupSecret(setupKey, ADMIN_PASSKEY_SETUP_KEY);

    if (!hasSessionAuth && !hasFirebaseAdminAuth && !hasSetupKeyAuth) {
      res.status(403).json({
        error: 'Valid Admin Setup Key or active Admin Passkey session is required to enroll an Admin Passkey.',
      });
      return;
    }

    const deviceLabel =
      typeof req.body?.deviceLabel === 'string' && req.body.deviceLabel.trim()
        ? req.body.deviceLabel.trim().slice(0, 60)
        : 'Admin Device Passkey';

    const { origin, rpID } = getRequestOriginAndRpId(req);
    const adminUserId = hashPhoneKey(`admin:${ADMIN_EMAIL}`, SESSION_SECRET).slice(0, 32);

    const options: PublicKeyCredentialCreationOptionsJSON = await generateRegistrationOptions({
      rpName: 'DesiRide Admin',
      rpID,
      userName: ADMIN_EMAIL,
      userDisplayName: 'DesiRide Admin',
      userID: Buffer.from(adminUserId, 'utf8'),
      attestationType: 'none',
      excludeCredentials: adminPasskeys.map((pk) => ({
        id: pk.id,
        transports: pk.transports,
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    const challengeId = `admpkc_${crypto.randomBytes(12).toString('hex')}`;
    webAuthnChallenges.set(challengeId, {
      challenge: options.challenge,
      purpose: 'admin_register',
      expectedOrigin: origin,
      rpID,
      deviceLabel,
      expiresAt: Date.now() + 2 * 60_000,
    });

    res.json({ challengeId, options });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Could not start Admin Passkey registration.',
    });
  }
});

app.post('/api/admin/passkey/register/verify', async (req, res) => {
  try {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const response = req.body?.response as RegistrationResponseJSON | undefined;
    const pending = webAuthnChallenges.get(challengeId);
    webAuthnChallenges.delete(challengeId);

    if (!pending || pending.purpose !== 'admin_register' || Date.now() > pending.expiresAt || !response) {
      res.status(400).json({ error: 'Admin Passkey challenge expired. Please try again.' });
      return;
    }

    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: pending.challenge,
      expectedOrigin: pending.expectedOrigin,
      expectedRPID: pending.rpID,
      requireUserVerification: false,
    });

    if (!verification.verified || !verification.registrationInfo) {
      res.status(400).json({ error: 'Admin Passkey verification failed.' });
      return;
    }

    const { credential } = verification.registrationInfo;
    const newPk: StoredPasskey = {
      id: credential.id,
      publicKey: new Uint8Array(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports as AuthenticatorTransport[] | undefined,
      label: pending.deviceLabel || 'Admin Device Passkey',
      createdAt: Date.now(),
    };
    adminPasskeys.push(newPk);
    stats.passkeysRegistered += 1;
    saveDesiShieldStore();

    const adminToken = signSessionToken(
      {
        sub: `admin:${ADMIN_EMAIL}`,
        name: 'DesiRide Admin',
        role: 'admin',
        adminPasskey: true,
        adminEmail: ADMIN_EMAIL,
        tier: 3,
        method: 'passkey',
      },
      SESSION_SECRET,
      12 * 60 * 60_000
    );

    res.json({ verified: true, adminToken, devices: listAdminPasskeysPublic() });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Admin Passkey registration failed.',
    });
  }
});

app.post('/api/admin/passkey/auth/options', async (req, res) => {
  try {
    const ip = getClientIp(req);
    const rl = checkSlidingWindowRateLimit(rateBuckets, `admpkauth:${ip}`, 25, 10 * 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many requests. Wait ${rl.retryAfterSec}s.` });
      return;
    }
    if (adminPasskeys.length === 0) {
      res.status(404).json({ error: 'No Admin Passkey enrolled yet. Register one first.' });
      return;
    }

    const { origin, rpID } = getRequestOriginAndRpId(req);
    const options: PublicKeyCredentialRequestOptionsJSON = await generateAuthenticationOptions({
      rpID,
      userVerification: 'preferred',
      allowCredentials: adminPasskeys.map((pk) => ({
        id: pk.id,
        transports: pk.transports,
      })),
    });

    const challengeId = `admpka_${crypto.randomBytes(12).toString('hex')}`;
    webAuthnChallenges.set(challengeId, {
      challenge: options.challenge,
      purpose: 'admin_auth',
      expectedOrigin: origin,
      rpID,
      expiresAt: Date.now() + 2 * 60_000,
    });

    res.json({ challengeId, options });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Could not start Admin Passkey unlock.',
    });
  }
});

app.post('/api/admin/passkey/auth/verify', async (req, res) => {
  try {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const response = req.body?.response as AuthenticationResponseJSON | undefined;
    const pending = webAuthnChallenges.get(challengeId);
    webAuthnChallenges.delete(challengeId);

    if (!pending || pending.purpose !== 'admin_auth' || Date.now() > pending.expiresAt || !response) {
      res.status(400).json({ error: 'Admin Passkey prompt expired. Please try again.' });
      return;
    }

    const storedPk = adminPasskeys.find((pk) => pk.id === response.id);
    if (!storedPk) {
      res.status(401).json({ error: 'Passkey is not registered as an Admin Passkey.' });
      return;
    }

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: pending.challenge,
      expectedOrigin: pending.expectedOrigin,
      expectedRPID: pending.rpID,
      credential: {
        id: storedPk.id,
        publicKey: storedPk.publicKey,
        counter: storedPk.counter,
        transports: storedPk.transports,
      },
      requireUserVerification: false,
    });

    if (!verification.verified) {
      res.status(401).json({ error: 'Admin Passkey signature verification failed.' });
      return;
    }

    storedPk.counter = verification.authenticationInfo.newCounter;
    storedPk.lastUsedAt = Date.now();
    stats.passkeyLogins += 1;
    saveDesiShieldStore();

    const adminToken = signSessionToken(
      {
        sub: `admin:${ADMIN_EMAIL}`,
        name: 'DesiRide Admin',
        role: 'admin',
        adminPasskey: true,
        adminEmail: ADMIN_EMAIL,
        tier: 3,
        method: 'passkey',
      },
      SESSION_SECRET,
      12 * 60 * 60_000
    );

    res.json({ verified: true, adminToken, devices: listAdminPasskeysPublic() });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Admin Passkey unlock failed.',
    });
  }
});

app.post('/api/admin/passkey/remove', requireAdmin, (req, res) => {
  const credentialId = typeof req.body?.credentialId === 'string' ? req.body.credentialId : '';
  const idx = adminPasskeys.findIndex((pk) => pk.id === credentialId);
  if (idx === -1) {
    res.status(404).json({ error: 'Admin Passkey not found.' });
    return;
  }
  adminPasskeys.splice(idx, 1);
  saveDesiShieldStore();
  res.json({ ok: true, devices: listAdminPasskeysPublic() });
});

// ---------- TIER 3: ₹0 REVERSE SIM PROOF (SMS / WHATSAPP + ANDROID WEBHOOK + ADMIN 1-TAP) ----------
app.post('/api/verify/start', (req, res) => {
  const ip = getClientIp(req);
  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
  const purpose = req.body?.purpose === 'login' ? 'login' : 'profile_verify';
  const report = verifyIndianMobileNumber(rawPhone);
  if (!report.isValidForUse || !report.e164) {
    res.status(400).json({ error: report.summaryMessage.en, report });
    return;
  }

  const rlIp = checkSlidingWindowRateLimit(rateBuckets, `rp_ip:${ip}`, 12, 15 * 60_000);
  const rlPhone = checkSlidingWindowRateLimit(rateBuckets, `rp_ph:${report.e164}`, 5, 15 * 60_000);
  if (!rlIp.allowed || !rlPhone.allowed) {
    const wait = Math.max(rlIp.retryAfterSec, rlPhone.retryAfterSec);
    res.status(429).json({ error: `Rate limit reached. Please wait ${wait}s before trying again.` });
    return;
  }

  const record = createReverseProofChallenge({
    phoneE164: report.e164,
    maskedPhone: report.maskedDisplay,
    purpose,
    secret: SESSION_SECRET,
  });
  reverseProofs.set(record.id, record);
  stats.reverseStarted += 1;

  const messageText = `DESIRIDE VERIFY ${record.code}`;
  const encodedMsg = encodeURIComponent(messageText);
  const dispatchReady = DISPATCH_VERIFY_PHONE.length === 10;

  res.status(201).json({
    challengeId: record.id,
    code: record.code,
    messageText,
    maskedPhone: record.maskedPhone,
    expiresAt: record.expiresAt,
    dispatchConfigured: dispatchReady,
    webhookConfigured: INBOUND_SMS_WEBHOOK_SECRET.length >= 8,
    smsUri: dispatchReady ? `sms:+91${DISPATCH_VERIFY_PHONE}?body=${encodedMsg}` : null,
    whatsappUri: dispatchReady ? `https://wa.me/91${DISPATCH_VERIFY_PHONE}?text=${encodedMsg}` : null,
  });
});

app.get('/api/verify/status/:id', (req, res) => {
  const id = String(req.params.id || '');
  const record = reverseProofs.get(id);
  if (!record) {
    res.status(404).json({ error: 'Challenge not found.' });
    return;
  }
  if (record.status === 'pending' && Date.now() > record.expiresAt) {
    record.status = 'expired';
  }

  let proofToken: string | undefined;
  let accountPublic: ReturnType<typeof getAccountPublicSummary> | undefined;
  if (record.status === 'verified') {
    const acc = upsertAccount({
      phoneE164: record.phoneE164,
      maskedPhone: record.maskedPhone,
    });
    acc.simConfirmed = true;
    acc.simConfirmedAt = record.verifiedAt || Date.now();
    acc.simConfirmedSource = record.source;
    saveDesiShieldStore();
    accountPublic = getAccountPublicSummary(acc);
    proofToken = signSessionToken(
      {
        sub: acc.phoneHash,
        phoneE164: acc.phoneE164,
        maskedPhone: acc.maskedPhone,
        googleUid: acc.googleUid,
        name: acc.name,
        role: acc.role,
        tier: 3,
        method: 'reverse_sim',
      },
      SESSION_SECRET
    );
    setSessionCookie(req, res, proofToken);
  }

  res.json({
    challengeId: record.id,
    status: record.status,
    source: record.source || null,
    maskedPhone: record.maskedPhone,
    expiresAt: record.expiresAt,
    rejectReason: record.rejectReason || null,
    proofToken,
    account: accountPublic,
  });
});

app.post('/api/verify/cancel', (req, res) => {
  const id = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const record = reverseProofs.get(id);
  if (record && record.status === 'pending') {
    record.status = 'cancelled';
  }
  res.json({ ok: true });
});

// Optional FREE Android SMS-Forwarder Webhook (₹0/SMS automatic confirmation!)
app.post('/api/verify/inbound-sms', (req, res) => {
  const secretHeader =
    (typeof req.headers['x-desishield-secret'] === 'string' && req.headers['x-desishield-secret']) ||
    (typeof req.body?.secret === 'string' && req.body.secret) ||
    undefined;

  if (!verifyWebhookSecret(secretHeader, INBOUND_SMS_WEBHOOK_SECRET)) {
    res.status(401).json({ error: 'Invalid or unconfigured webhook secret.' });
    return;
  }

  const fromRaw = typeof req.body?.from === 'string' ? req.body.from : '';
  const messageBody = typeof req.body?.message === 'string' ? req.body.message : '';
  const result = matchInboundSmsProof({
    fromRaw,
    messageBody,
    challenges: reverseProofs.values(),
    secret: SESSION_SECRET,
  });

  if (!result.matched || !result.challenge) {
    res.status(400).json({ matched: false, reason: result.reason });
    return;
  }

  const acc = upsertAccount({
    phoneE164: result.challenge.phoneE164,
    maskedPhone: result.challenge.maskedPhone,
  });
  acc.simConfirmed = true;
  acc.simConfirmedAt = Date.now();
  acc.simConfirmedSource = 'android_webhook';
  stats.reverseAutoVerified += 1;
  saveDesiShieldStore();

  res.json({
    matched: true,
    challengeId: result.challenge.id,
    maskedPhone: result.challenge.maskedPhone,
  });
});

// Silent background SIM sync for authenticated clients / PWABuilder Android APK
app.get('/api/verify/auto-sync', async (req, res) => {
  const caller = await getAuthenticatedCaller(req);
  let phoneHash = caller.session?.sub;
  if (!phoneHash && caller.firebase?.uid) {
    phoneHash = googleUidIndex.get(caller.firebase.uid);
  }
  const acc = phoneHash ? accountsByPhoneHash.get(phoneHash) : undefined;
  if (!acc) {
    res.json({ synced: false, account: null });
    return;
  }

  // If any recent inbound SMS webhook verified this phone, ensure account reflects Tier 3 immediately
  if (!acc.simConfirmed) {
    for (const ch of reverseProofs.values()) {
      if (ch.status === 'verified' && ch.phoneHash === acc.phoneHash) {
        acc.simConfirmed = true;
        acc.simConfirmedAt = ch.verifiedAt || Date.now();
        acc.simConfirmedSource = ch.source || 'android_webhook';
        saveDesiShieldStore();
        break;
      }
    }
  }

  const token = signSessionToken(
    {
      sub: acc.phoneHash,
      phoneE164: acc.phoneE164,
      maskedPhone: acc.maskedPhone,
      googleUid: acc.googleUid,
      name: acc.name,
      role: acc.role,
      tier: computeTierForAccount(acc),
      method: acc.simConfirmed ? 'reverse_sim' : caller.session?.method || 'device_bind',
    },
    SESSION_SECRET
  );
  setSessionCookie(req, res, token);
  res.json({
    synced: true,
    simConfirmed: acc.simConfirmed,
    token,
    account: getAccountPublicSummary(acc),
  });
});

// ---------- ADMIN-ONLY VERIFICATION QUEUE & OVERVIEW ----------
app.get('/api/verify/admin/pending', requireAdmin, (_req, res) => {
  const now = Date.now();
  const pending: Array<{
    id: string;
    phoneE164: string;
    maskedPhone: string;
    code: string;
    purpose: string;
    createdAt: number;
    expiresAt: number;
  }> = [];

  for (const ch of reverseProofs.values()) {
    if (ch.status === 'pending' && now <= ch.expiresAt) {
      pending.push({
        id: ch.id,
        phoneE164: ch.phoneE164,
        maskedPhone: ch.maskedPhone,
        code: ch.code,
        purpose: ch.purpose,
        createdAt: ch.createdAt,
        expiresAt: ch.expiresAt,
      });
    }
  }
  pending.sort((a, b) => b.createdAt - a.createdAt);

  let highRiskNumbers = 0;
  let duplicateNumbers = 0;
  for (const entry of riskLedger.values()) {
    if (entry.flaggedCount >= 2 || entry.linkedAccountIds.size >= 3) highRiskNumbers += 1;
    if (entry.linkedAccountIds.size >= 2) duplicateNumbers += 1;
  }

  res.json({
    pending,
    dispatchConfigured: DISPATCH_VERIFY_PHONE.length === 10,
    webhookConfigured: INBOUND_SMS_WEBHOOK_SECRET.length >= 8,
    stats: {
      ...stats,
      registeredAccounts: accountsByPhoneHash.size,
      highRiskNumbers,
      duplicateNumbers,
    },
  });
});

app.post('/api/verify/admin/confirm', requireAdmin, (req, res) => {
  const id = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const ch = reverseProofs.get(id);
  if (!ch || ch.status !== 'pending' || Date.now() > ch.expiresAt) {
    res.status(404).json({ error: 'Pending verification challenge not found or expired.' });
    return;
  }
  ch.status = 'verified';
  ch.source = 'admin_manual';
  ch.verifiedAt = Date.now();

  const acc = upsertAccount({
    phoneE164: ch.phoneE164,
    maskedPhone: ch.maskedPhone,
  });
  acc.simConfirmed = true;
  acc.simConfirmedAt = ch.verifiedAt;
  acc.simConfirmedSource = 'admin_manual';
  stats.reverseAdminVerified += 1;
  saveDesiShieldStore();

  res.json({ ok: true, id: ch.id, maskedPhone: ch.maskedPhone });
});

app.post('/api/verify/admin/reject', requireAdmin, (req, res) => {
  const id = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const reason =
    typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim().slice(0, 120)
      : 'Sender number did not match claimed mobile number.';
  const ch = reverseProofs.get(id);
  if (!ch || ch.status !== 'pending') {
    res.status(404).json({ error: 'Pending verification challenge not found.' });
    return;
  }
  ch.status = 'rejected';
  ch.rejectReason = reason;
  stats.reverseRejected += 1;
  res.json({ ok: true, id: ch.id });
});

// ---------- VITE DEV MIDDLEWARE / PRODUCTION STATIC ----------
async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // Prevent Vite 8's client script from opening a dead HMR WebSocket when HMR/WS are disabled.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in Express middleware mode */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          );
        res.setHeader('Content-Type', 'application/javascript');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DesiRide + DesiShield server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
