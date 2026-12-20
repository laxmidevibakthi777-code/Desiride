import { detectAppRuntime } from './appRuntime';
import {
  setDesiShieldSessionToken,
  syncSimStatusInBackground,
  type DesiShieldAccountSummary,
} from './desiShieldClient';

const IDB_NAME = 'desishield_keystore_v1';
const IDB_STORE = 'keys';
const IDB_KEY_NAME = 'device_binding_ecdsa_p256';

let memoryKeyPair: CryptoKeyPair | null = null;

function openKeystoreDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
  });
}

async function loadStoredKeyPair(): Promise<CryptoKeyPair | null> {
  if (memoryKeyPair) return memoryKeyPair;
  if (typeof window === 'undefined' || !window.indexedDB) return null;
  try {
    const db = await openKeystoreDb();
    return await new Promise<CryptoKeyPair | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const getReq = tx.objectStore(IDB_STORE).get(IDB_KEY_NAME);
      getReq.onsuccess = () => {
        const res = getReq.result as CryptoKeyPair | undefined;
        if (res?.privateKey && res?.publicKey) {
          memoryKeyPair = res;
          resolve(res);
        } else {
          resolve(null);
        }
      };
      getReq.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function saveStoredKeyPair(pair: CryptoKeyPair): Promise<void> {
  memoryKeyPair = pair;
  if (typeof window === 'undefined' || !window.indexedDB) return;
  try {
    const db = await openKeystoreDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(pair, IDB_KEY_NAME);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // non-fatal; memory fallback still holds the pair for this session
  }
}

async function getOrCreateDeviceKeyPair(): Promise<CryptoKeyPair | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    return null;
  }
  const existing = await loadStoredKeyPair();
  if (existing) return existing;

  const generated = await window.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify']
  );
  await saveStoredKeyPair(generated);
  return generated;
}

function toBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Runs silently in the background to bind this Android/browser device's non-exportable
 * ECDSA P-256 hardware-backed key to the signed-in user's mobile number, and syncs any
 * automatic SIM confirmation from the server without showing UI prompts on the web.
 */
export async function runBackgroundDeviceSimBind(params: {
  phone: string;
  name?: string;
  role?: 'rider' | 'driver';
  bearerOverride?: string | null;
}): Promise<DesiShieldAccountSummary | null> {
  const cleanDigits = params.phone.replace(/[^\d]/g, '').slice(-10);
  if (cleanDigits.length !== 10 || !/^[6-9]\d{9}$/.test(cleanDigits)) {
    return null;
  }

  try {
    const pair = await getOrCreateDeviceKeyPair();
    if (!pair) {
      return await syncSimStatusInBackground(params.bearerOverride);
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'DesiShield',
    };
    if (params.bearerOverride) {
      headers.Authorization = `Bearer ${params.bearerOverride}`;
    }

    const chResp = await fetch('/api/auth/device-bind/challenge', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({
        phone: cleanDigits,
        name: params.name,
        role: params.role,
      }),
    });
    if (!chResp.ok) {
      return await syncSimStatusInBackground(params.bearerOverride);
    }
    const { challengeId, challenge } = (await chResp.json()) as {
      challengeId: string;
      challenge: string;
    };

    const publicKeyJwk = await window.crypto.subtle.exportKey('jwk', pair.publicKey);
    const sigBuf = await window.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.privateKey,
      new TextEncoder().encode(challenge)
    );
    const signature = toBase64Url(sigBuf);
    const runtime = detectAppRuntime();

    const verResp = await fetch('/api/auth/device-bind/verify', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({
        challengeId,
        publicKeyJwk,
        signature,
        isAndroidApp: runtime.isInstalledApp && runtime.isAndroidDevice,
        deviceLabel: runtime.isAndroidTwa
          ? 'PWABuilder Android App'
          : runtime.isStandalone
            ? 'Installed Mobile App'
            : 'Verified Device Key',
      }),
    });
    if (!verResp.ok) {
      return await syncSimStatusInBackground(params.bearerOverride);
    }
    const data = (await verResp.json()) as {
      verified: boolean;
      token?: string;
      account?: DesiShieldAccountSummary;
    };
    if (data.token) {
      setDesiShieldSessionToken(data.token);
    }

    // Also pull latest SIM webhook / background status silently
    const synced = await syncSimStatusInBackground(data.token || params.bearerOverride);
    return synced || data.account || null;
  } catch {
    return null;
  }
}
