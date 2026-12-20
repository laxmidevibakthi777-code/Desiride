import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type {
  BulkVerificationSummary,
  MobileVerificationReport,
  TrustTier,
} from './mobileVerifier';
import { verifyBulkNumbers, verifyIndianMobileNumber } from './mobileVerifier';

export interface DesiShieldPasskeyInfo {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface DesiShieldAccountSummary {
  phoneE164: string;
  maskedPhone: string;
  name: string;
  role: 'rider' | 'driver';
  tier: TrustTier;
  hasPassword: boolean;
  passkeyCount: number;
  passkeys: DesiShieldPasskeyInfo[];
  deviceBound?: boolean;
  simConfirmed: boolean;
  simConfirmedAt: number | null;
  simConfirmedSource: 'android_webhook' | 'admin_manual' | null;
  googleLinked: boolean;
}

export interface DesiShieldStatus {
  ok: boolean;
  dispatchConfigured: boolean;
  webhookConfigured: boolean;
  passkeyEnabled: boolean;
  passwordEnabled: boolean;
}

export interface ReverseProofStartResponse {
  challengeId: string;
  code: string;
  messageText: string;
  maskedPhone: string;
  expiresAt: number;
  dispatchConfigured: boolean;
  webhookConfigured: boolean;
  smsUri: string | null;
  whatsappUri: string | null;
}

export interface ReverseProofStatusResponse {
  challengeId: string;
  status: 'pending' | 'verified' | 'rejected' | 'expired' | 'cancelled';
  source: 'android_webhook' | 'admin_manual' | null;
  maskedPhone: string;
  expiresAt: number;
  rejectReason: string | null;
  proofToken?: string;
  account?: DesiShieldAccountSummary;
}

export interface AdminPendingItem {
  id: string;
  phoneE164: string;
  maskedPhone: string;
  code: string;
  purpose: string;
  createdAt: number;
  expiresAt: number;
}

export interface AdminQueueResponse {
  pending: AdminPendingItem[];
  dispatchConfigured: boolean;
  webhookConfigured: boolean;
  stats: {
    singleChecks: number;
    bulkChecks: number;
    passwordRegistrations: number;
    passwordLogins: number;
    passkeysRegistered: number;
    passkeyLogins: number;
    reverseStarted: number;
    reverseAutoVerified: number;
    reverseAdminVerified: number;
    reverseRejected: number;
    registeredAccounts: number;
    highRiskNumbers: number;
    duplicateNumbers: number;
  };
}

export interface AdminPasskeyStatus {
  hasAdminPasskey: boolean;
  enrolledCount: number;
  setupConfigured: boolean;
  unlocked: boolean;
  devices: DesiShieldPasskeyInfo[];
}

// Held strictly in JS memory (never written to localStorage)
let inMemorySessionToken: string | null = null;
let inMemoryAdminToken: string | null = null;

export function setDesiShieldSessionToken(token: string | null) {
  inMemorySessionToken = token;
}

export function getDesiShieldSessionToken(): string | null {
  return inMemorySessionToken;
}

export function setDesiShieldAdminToken(token: string | null) {
  inMemoryAdminToken = token;
}

export function getDesiShieldAdminToken(): string | null {
  return inMemoryAdminToken;
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials?.create === 'function'
  );
}

function buildHeaders(bearerOverride?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'DesiShield',
  };
  const token = bearerOverride ?? inMemorySessionToken;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function parseJsonOrThrow<T>(resp: Response): Promise<T> {
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

export async function fetchDesiShieldStatus(): Promise<DesiShieldStatus | null> {
  try {
    const resp = await fetch('/api/phone/status');
    if (!resp.ok) return null;
    return (await resp.json()) as DesiShieldStatus;
  } catch {
    return null;
  }
}

export async function runServerSingleVerify(phone: string): Promise<MobileVerificationReport> {
  try {
    const resp = await fetch('/api/phone/verify', {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({ phone }),
    });
    const data = await parseJsonOrThrow<{ report: MobileVerificationReport }>(resp);
    return data.report;
  } catch {
    return verifyIndianMobileNumber(phone);
  }
}

export async function runServerBulkVerify(text: string): Promise<BulkVerificationSummary> {
  try {
    const resp = await fetch('/api/phone/verify-bulk', {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({ text }),
    });
    const data = await parseJsonOrThrow<{ summary: BulkVerificationSummary }>(resp);
    return data.summary;
  } catch {
    return verifyBulkNumbers(text, 100);
  }
}

export async function fetchDesiShieldAccount(
  bearerOverride?: string | null
): Promise<DesiShieldAccountSummary | null> {
  try {
    const resp = await fetch('/api/auth/account', {
      headers: buildHeaders(bearerOverride),
      credentials: 'same-origin',
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      account: DesiShieldAccountSummary | null;
      token?: string | null;
    };
    if (data.token && !inMemorySessionToken) {
      inMemorySessionToken = data.token;
    }
    return data.account;
  } catch {
    return null;
  }
}

export async function syncSimStatusInBackground(
  bearerOverride?: string | null
): Promise<DesiShieldAccountSummary | null> {
  try {
    const resp = await fetch('/api/verify/auto-sync', {
      headers: buildHeaders(bearerOverride),
      credentials: 'same-origin',
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      synced?: boolean;
      token?: string | null;
      account?: DesiShieldAccountSummary | null;
    };
    if (data.token) {
      inMemorySessionToken = data.token;
    }
    return data.account || null;
  } catch {
    return null;
  }
}

export async function logoutDesiShieldSession(): Promise<void> {
  inMemorySessionToken = null;
  await fetch('/api/auth/logout', {
    method: 'POST',
    headers: { 'X-Requested-With': 'DesiShield' },
    credentials: 'same-origin',
  }).catch(() => undefined);
}

export async function linkPhoneToGoogleAccount(params: {
  idToken: string;
  phone: string;
  name?: string;
  role?: 'rider' | 'driver';
}): Promise<{ token: string; account: DesiShieldAccountSummary; report: MobileVerificationReport }> {
  const resp = await fetch('/api/auth/link-phone', {
    method: 'POST',
    headers: buildHeaders(params.idToken),
    body: JSON.stringify({
      phone: params.phone,
      name: params.name,
      role: params.role,
    }),
  });
  const data = await parseJsonOrThrow<{
    token: string;
    account: DesiShieldAccountSummary;
    report: MobileVerificationReport;
  }>(resp);
  inMemorySessionToken = data.token;
  return data;
}

export async function registerWithPassword(params: {
  phone: string;
  password: string;
  name?: string;
  role?: 'rider' | 'driver';
  idToken?: string | null;
}): Promise<{ token: string; account: DesiShieldAccountSummary }> {
  const resp = await fetch('/api/auth/password/register', {
    method: 'POST',
    headers: buildHeaders(params.idToken),
    body: JSON.stringify({
      phone: params.phone,
      password: params.password,
      name: params.name,
      role: params.role,
    }),
  });
  const data = await parseJsonOrThrow<{ token: string; account: DesiShieldAccountSummary }>(resp);
  inMemorySessionToken = data.token;
  return data;
}

export async function loginWithPassword(params: {
  phone: string;
  password: string;
}): Promise<{ token: string; account: DesiShieldAccountSummary }> {
  const resp = await fetch('/api/auth/password/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{ token: string; account: DesiShieldAccountSummary }>(resp);
  inMemorySessionToken = data.token;
  return data;
}

export async function changeAccountPassword(params: {
  phone?: string;
  currentPassword?: string;
  newPassword: string;
  bearerOverride?: string | null;
}): Promise<{ token: string; account: DesiShieldAccountSummary }> {
  const resp = await fetch('/api/auth/password/change', {
    method: 'POST',
    headers: buildHeaders(params.bearerOverride),
    body: JSON.stringify({
      phone: params.phone,
      currentPassword: params.currentPassword,
      newPassword: params.newPassword,
    }),
  });
  const data = await parseJsonOrThrow<{ token: string; account: DesiShieldAccountSummary }>(resp);
  inMemorySessionToken = data.token;
  return data;
}

export async function registerDevicePasskey(params: {
  phone: string;
  name?: string;
  role?: 'rider' | 'driver';
  deviceLabel?: string;
  bearerOverride?: string | null;
}): Promise<{ token: string; account: DesiShieldAccountSummary }> {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys are not supported in this browser.');
  }
  const optResp = await fetch('/api/passkey/register/options', {
    method: 'POST',
    headers: buildHeaders(params.bearerOverride),
    body: JSON.stringify({
      phone: params.phone,
      name: params.name,
      role: params.role,
      deviceLabel: params.deviceLabel,
    }),
  });
  const { challengeId, options } = await parseJsonOrThrow<{
    challengeId: string;
    options: Parameters<typeof startRegistration>[0]['optionsJSON'];
  }>(optResp);

  const registrationResponse = await startRegistration({ optionsJSON: options });

  const verResp = await fetch('/api/passkey/register/verify', {
    method: 'POST',
    headers: buildHeaders(params.bearerOverride),
    body: JSON.stringify({ challengeId, response: registrationResponse }),
  });
  const data = await parseJsonOrThrow<{
    verified: boolean;
    token: string;
    account: DesiShieldAccountSummary;
  }>(verResp);
  inMemorySessionToken = data.token;
  return { token: data.token, account: data.account };
}

export async function signInWithDevicePasskey(phone?: string): Promise<{
  token: string;
  account: DesiShieldAccountSummary;
}> {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys are not supported in this browser.');
  }
  const optResp = await fetch('/api/passkey/auth/options', {
    method: 'POST',
    headers: buildHeaders(null),
    body: JSON.stringify({ phone: phone || '' }),
  });
  const { challengeId, options, actionHint } = await parseJsonOrThrow<{
    challengeId: string;
    options: Parameters<typeof startAuthentication>[0]['optionsJSON'];
    actionHint?: 'authenticate' | 'register_new' | 'password_or_google_exists';
  }>(optResp);

  if (phone && actionHint === 'register_new') {
    const err = new Error('NO_PASSKEY_FOR_PHONE') as Error & { code?: string };
    err.code = 'NO_PASSKEY_FOR_PHONE';
    throw err;
  }
  if (phone && actionHint === 'password_or_google_exists') {
    const err = new Error(
      'This number uses Password or Google sign-in and does not have a Passkey yet. Sign in with Password or Google first, then add a Passkey in Account.'
    ) as Error & { code?: string };
    err.code = 'PASSWORD_OR_GOOGLE_EXISTS';
    throw err;
  }

  const authResponse = await startAuthentication({ optionsJSON: options });

  const verResp = await fetch('/api/passkey/auth/verify', {
    method: 'POST',
    headers: buildHeaders(null),
    body: JSON.stringify({ challengeId, response: authResponse }),
  });
  const data = await parseJsonOrThrow<{
    verified: boolean;
    token: string;
    account: DesiShieldAccountSummary;
  }>(verResp);
  inMemorySessionToken = data.token;
  return { token: data.token, account: data.account };
}

export async function removeDevicePasskey(
  credentialId: string,
  bearerOverride?: string | null
): Promise<DesiShieldAccountSummary> {
  const resp = await fetch('/api/passkey/remove', {
    method: 'POST',
    headers: buildHeaders(bearerOverride),
    body: JSON.stringify({ credentialId }),
  });
  const data = await parseJsonOrThrow<{ account: DesiShieldAccountSummary }>(resp);
  return data.account;
}

export async function startReverseSimProof(params: {
  phone: string;
  purpose: 'login' | 'profile_verify';
}): Promise<ReverseProofStartResponse> {
  const resp = await fetch('/api/verify/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<ReverseProofStartResponse>(resp);
}

export async function pollReverseSimProof(
  challengeId: string
): Promise<ReverseProofStatusResponse> {
  const resp = await fetch(`/api/verify/status/${encodeURIComponent(challengeId)}`);
  return parseJsonOrThrow<ReverseProofStatusResponse>(resp);
}

export async function cancelReverseSimProof(challengeId: string): Promise<void> {
  await fetch('/api/verify/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId }),
  }).catch(() => undefined);
}

export async function fetchAdminVerifyQueue(adminToken?: string | null): Promise<AdminQueueResponse> {
  const token = adminToken || inMemoryAdminToken;
  const resp = await fetch('/api/verify/admin/pending', {
    headers: buildHeaders(token),
  });
  return parseJsonOrThrow<AdminQueueResponse>(resp);
}

export async function confirmAdminVerify(adminToken: string | null | undefined, challengeId: string): Promise<void> {
  const token = adminToken || inMemoryAdminToken;
  const resp = await fetch('/api/verify/admin/confirm', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({ challengeId }),
  });
  await parseJsonOrThrow(resp);
}

export async function rejectAdminVerify(
  adminToken: string | null | undefined,
  challengeId: string,
  reason?: string
): Promise<void> {
  const token = adminToken || inMemoryAdminToken;
  const resp = await fetch('/api/verify/admin/reject', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({ challengeId, reason }),
  });
  await parseJsonOrThrow(resp);
}

export async function fetchAdminPasskeyStatus(bearerOverride?: string | null): Promise<AdminPasskeyStatus> {
  const token = bearerOverride ?? inMemoryAdminToken;
  const resp = await fetch('/api/admin/passkey/status', {
    headers: buildHeaders(token),
  });
  return parseJsonOrThrow<AdminPasskeyStatus>(resp);
}

export async function registerAdminPasskey(params: {
  setupKey?: string;
  deviceLabel?: string;
  bearerOverride?: string | null;
}): Promise<{ adminToken: string; devices: DesiShieldPasskeyInfo[] }> {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys are not supported in this browser.');
  }
  const token = params.bearerOverride ?? inMemoryAdminToken;
  const optResp = await fetch('/api/admin/passkey/register/options', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({
      setupKey: params.setupKey || '',
      deviceLabel: params.deviceLabel || undefined,
    }),
  });
  const { challengeId, options } = await parseJsonOrThrow<{
    challengeId: string;
    options: Parameters<typeof startRegistration>[0]['optionsJSON'];
  }>(optResp);

  const registrationResponse = await startRegistration({ optionsJSON: options });

  const verResp = await fetch('/api/admin/passkey/register/verify', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({ challengeId, response: registrationResponse }),
  });
  const data = await parseJsonOrThrow<{
    verified: boolean;
    adminToken: string;
    devices: DesiShieldPasskeyInfo[];
  }>(verResp);
  inMemoryAdminToken = data.adminToken;
  return { adminToken: data.adminToken, devices: data.devices };
}

export async function unlockAdminWithPasskey(): Promise<{
  adminToken: string;
  devices: DesiShieldPasskeyInfo[];
}> {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys are not supported in this browser.');
  }
  const optResp = await fetch('/api/admin/passkey/auth/options', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const { challengeId, options } = await parseJsonOrThrow<{
    challengeId: string;
    options: Parameters<typeof startAuthentication>[0]['optionsJSON'];
  }>(optResp);

  const authResponse = await startAuthentication({ optionsJSON: options });

  const verResp = await fetch('/api/admin/passkey/auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId, response: authResponse }),
  });
  const data = await parseJsonOrThrow<{
    verified: boolean;
    adminToken: string;
    devices: DesiShieldPasskeyInfo[];
  }>(verResp);
  inMemoryAdminToken = data.adminToken;
  return { adminToken: data.adminToken, devices: data.devices };
}

export async function removeAdminPasskey(
  credentialId: string,
  bearerOverride?: string | null
): Promise<DesiShieldPasskeyInfo[]> {
  const token = bearerOverride ?? inMemoryAdminToken;
  const resp = await fetch('/api/admin/passkey/remove', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({ credentialId }),
  });
  const data = await parseJsonOrThrow<{ devices: DesiShieldPasskeyInfo[] }>(resp);
  return data.devices;
}
