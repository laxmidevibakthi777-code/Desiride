import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  DollarSign,
  Download,
  ExternalLink,
  Fingerprint,
  KeyRound,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { CONFIG } from '../config.js';
import { useLanguage } from '../context/LanguageContext';
import { useRideContext } from '../context/RideContext';
import {
  confirmAdminVerify,
  fetchAdminPasskeyStatus,
  fetchAdminVerifyQueue,
  getDesiShieldAdminToken,
  isWebAuthnSupported,
  registerAdminPasskey,
  rejectAdminVerify,
  removeAdminPasskey,
  unlockAdminWithPasskey,
  type AdminPasskeyStatus,
  type AdminQueueResponse,
} from '../utils/desiShieldClient';
import { computePoolEfficiencyStats } from '../utils/multiRideEngine';
import { downloadReceipt, formatRideDateTime } from '../utils/receiptGenerator';
import { VehicleIcon } from './VehicleIcon';

interface AdminPortalProps {
  onBackToApp?: () => void;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({ onBackToApp }) => {
  const { t } = useLanguage();
  const {
    authUser,
    isAdmin,
    adminPasskeyAuthorized,
    unlockAdminPasskeySession,
    lockAdminPasskeySession,
    getFirebaseIdToken,
    isEmbeddedIframe,
    fareSettings,
    updateFareSettings,
    allDrivers,
    approveDriver,
    blockDriver,
    allRides,
  } = useRideContext();

  const [activeTab, setActiveTab] = useState<'fares' | 'town' | 'drivers' | 'rides' | 'pools' | 'verify'>('fares');
  const poolStats = useMemo(() => computePoolEfficiencyStats(allRides), [allRides]);

  const [passkeyStatus, setPasskeyStatus] = useState<AdminPasskeyStatus | null>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [passkeyInfo, setPasskeyInfo] = useState<string | null>(null);
  const [setupKeyInput, setSetupKeyInput] = useState('');
  const [deviceLabelInput, setDeviceLabelInput] = useState('');
  const [showEnrollForm, setShowEnrollForm] = useState(false);
  const [showPasskeyManager, setShowPasskeyManager] = useState(false);

  const [verifyQueue, setVerifyQueue] = useState<AdminQueueResponse | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyBusyId, setVerifyBusyId] = useState<string | null>(null);
  const [showWebhookGuide, setShowWebhookGuide] = useState(false);
  const [copiedWebhookUrl, setCopiedWebhookUrl] = useState(false);

  // Form state for 1 km rate and fare settings
  const [bikePerKm, setBikePerKm] = useState(fareSettings.bikePerKm.toString());
  const [bikeBase, setBikeBase] = useState(fareSettings.bikeBase.toString());
  const [bikeMin, setBikeMin] = useState(fareSettings.bikeMin.toString());

  const [erickPerKm, setErickPerKm] = useState(fareSettings.erickshawPerKm.toString());
  const [erickBase, setErickBase] = useState(fareSettings.erickshawBase.toString());
  const [erickMin, setErickMin] = useState(fareSettings.erickshawMin.toString());

  const [autoPerKm, setAutoPerKm] = useState(fareSettings.autoPerKm.toString());
  const [autoBase, setAutoBase] = useState(fareSettings.autoBase.toString());
  const [autoMin, setAutoMin] = useState(fareSettings.autoMin.toString());

  const [maxTownKm, setMaxTownKm] = useState(fareSettings.maxTownDistanceKm.toString());
  const [townName, setTownName] = useState(fareSettings.townCenterName || CONFIG.TOWN_DEFAULT_CENTER.name);
  const [townLat, setTownLat] = useState((fareSettings.townCenterLat || CONFIG.TOWN_DEFAULT_CENTER.lat).toString());
  const [townLng, setTownLng] = useState((fareSettings.townCenterLng || CONFIG.TOWN_DEFAULT_CENTER.lng).toString());

  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [isGpsLocating, setIsGpsLocating] = useState(false);

  useEffect(() => {
    setBikePerKm(fareSettings.bikePerKm.toString());
    setBikeBase(fareSettings.bikeBase.toString());
    setBikeMin(fareSettings.bikeMin.toString());
    setErickPerKm(fareSettings.erickshawPerKm.toString());
    setErickBase(fareSettings.erickshawBase.toString());
    setErickMin(fareSettings.erickshawMin.toString());
    setAutoPerKm(fareSettings.autoPerKm.toString());
    setAutoBase(fareSettings.autoBase.toString());
    setAutoMin(fareSettings.autoMin.toString());
    setMaxTownKm(fareSettings.maxTownDistanceKm.toString());
    if (fareSettings.townCenterName) setTownName(fareSettings.townCenterName);
    if (fareSettings.townCenterLat) setTownLat(fareSettings.townCenterLat.toString());
    if (fareSettings.townCenterLng) setTownLng(fareSettings.townCenterLng.toString());
  }, [fareSettings]);

  // Authorization: verified Admin Passkey session OR already-signed-in Firebase admin email
  const currentEmail = (authUser?.email || '').trim().toLowerCase();
  const isAuthorized = Boolean(
    adminPasskeyAuthorized || (isAdmin && currentEmail === CONFIG.ADMIN_EMAIL.toLowerCase())
  );
  const webAuthnAvailable = isWebAuthnSupported();

  const resolveAdminBearerToken = useCallback(async (): Promise<string | null> => {
    const passkeyToken = getDesiShieldAdminToken();
    if (passkeyToken) return passkeyToken;
    return getFirebaseIdToken();
  }, [getFirebaseIdToken]);

  const loadPasskeyStatus = useCallback(async () => {
    try {
      const token = await resolveAdminBearerToken();
      const status = await fetchAdminPasskeyStatus(token);
      setPasskeyStatus(status);
    } catch {
      // Ignore silent status probe error
    }
  }, [resolveAdminBearerToken]);

  useEffect(() => {
    void loadPasskeyStatus();
  }, [loadPasskeyStatus, isAuthorized, adminPasskeyAuthorized]);

  const handleUnlockWithPasskey = async () => {
    setPasskeyError(null);
    setPasskeyInfo(null);
    setPasskeyBusy(true);
    try {
      const res = await unlockAdminWithPasskey();
      unlockAdminPasskeySession(res.adminToken);
      setPasskeyStatus((prev) => ({
        hasAdminPasskey: res.devices.length > 0,
        enrolledCount: res.devices.length,
        setupConfigured: prev?.setupConfigured ?? true,
        unlocked: true,
        devices: res.devices,
      }));
      setPasskeyInfo('Admin Portal unlocked via device Passkey.');
    } catch (err) {
      setPasskeyError(
        err instanceof Error ? err.message : 'Passkey verification failed.'
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleRegisterAdminPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasskeyError(null);
    setPasskeyInfo(null);
    setPasskeyBusy(true);
    try {
      const token = await resolveAdminBearerToken();
      const res = await registerAdminPasskey({
        setupKey: setupKeyInput.trim(),
        deviceLabel: deviceLabelInput.trim() || undefined,
        bearerOverride: token,
      });
      unlockAdminPasskeySession(res.adminToken);
      setSetupKeyInput('');
      setDeviceLabelInput('');
      setShowEnrollForm(false);
      setPasskeyStatus((prev) => ({
        hasAdminPasskey: true,
        enrolledCount: res.devices.length,
        setupConfigured: prev?.setupConfigured ?? true,
        unlocked: true,
        devices: res.devices,
      }));
      setPasskeyInfo('Admin Passkey saved on this device and Portal unlocked.');
    } catch (err) {
      setPasskeyError(
        err instanceof Error ? err.message : 'Could not register Admin Passkey.'
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleRemoveAdminDevice = async (credentialId: string) => {
    setPasskeyError(null);
    setPasskeyInfo(null);
    setPasskeyBusy(true);
    try {
      const token = await resolveAdminBearerToken();
      const devices = await removeAdminPasskey(credentialId, token);
      setPasskeyStatus((prev) => ({
        hasAdminPasskey: devices.length > 0,
        enrolledCount: devices.length,
        setupConfigured: prev?.setupConfigured ?? true,
        unlocked: prev?.unlocked ?? true,
        devices,
      }));
      setPasskeyInfo('Admin Passkey device removed.');
    } catch (err) {
      setPasskeyError(
        err instanceof Error ? err.message : 'Could not remove Passkey.'
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleLockAdmin = () => {
    setPasskeyError(null);
    setPasskeyInfo(null);
    setShowPasskeyManager(false);
    lockAdminPasskeySession();
  };

  const loadVerifyQueue = useCallback(async () => {
    if (!isAuthorized) return;
    setVerifyLoading(true);
    setVerifyError(null);
    try {
      const token = await resolveAdminBearerToken();
      if (!token) {
        setVerifyError('Unlock with Admin Passkey to load the verification queue.');
        return;
      }
      const data = await fetchAdminVerifyQueue(token);
      setVerifyQueue(data);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Failed to load verification queue.');
    } finally {
      setVerifyLoading(false);
    }
  }, [isAuthorized, resolveAdminBearerToken]);

  useEffect(() => {
    if (isAuthorized && activeTab === 'verify') {
      void loadVerifyQueue();
    }
  }, [activeTab, isAuthorized, loadVerifyQueue]);

  const handleConfirmVerify = async (challengeId: string) => {
    setVerifyBusyId(challengeId);
    setVerifyError(null);
    try {
      const token = await resolveAdminBearerToken();
      if (!token) throw new Error('Missing Admin session token.');
      await confirmAdminVerify(token, challengeId);
      setSaveStatus('SIM number confirmed and upgraded to Tier 3.');
      window.setTimeout(() => setSaveStatus(null), 4000);
      await loadVerifyQueue();
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Confirmation failed.');
    } finally {
      setVerifyBusyId(null);
    }
  };

  const handleRejectVerify = async (challengeId: string) => {
    setVerifyBusyId(challengeId);
    setVerifyError(null);
    try {
      const token = await resolveAdminBearerToken();
      if (!token) throw new Error('Missing Admin session token.');
      await rejectAdminVerify(token, challengeId, 'Sender mismatch or unverified message.');
      setSaveStatus('Verification request rejected.');
      window.setTimeout(() => setSaveStatus(null), 4000);
      await loadVerifyQueue();
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setVerifyBusyId(null);
    }
  };

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/verify/inbound-sms`
      : '/api/verify/inbound-sms';

  const handleCopyWebhookUrl = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhookUrl(true);
      window.setTimeout(() => setCopiedWebhookUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSaveFares = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateFareSettings({
        bikePerKm: Math.max(1, parseFloat(bikePerKm) || 7),
        bikeBase: Math.max(5, parseFloat(bikeBase) || 15),
        bikeMin: Math.max(5, parseFloat(bikeMin) || 20),
        erickshawPerKm: Math.max(1, parseFloat(erickPerKm) || 9),
        erickshawBase: Math.max(5, parseFloat(erickBase) || 20),
        erickshawMin: Math.max(5, parseFloat(erickMin) || 25),
        autoPerKm: Math.max(1, parseFloat(autoPerKm) || 12),
        autoBase: Math.max(5, parseFloat(autoBase) || 25),
        autoMin: Math.max(5, parseFloat(autoMin) || 30),
        maxTownDistanceKm: Math.max(5, parseFloat(maxTownKm) || 30),
      });
      setSaveStatus('1 Kilometer rates and fare settings saved successfully!');
      window.setTimeout(() => setSaveStatus(null), 4000);
    } catch {
      setSaveStatus('Failed to save settings. Please try again.');
    }
  };

  const handleSaveTown = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateFareSettings({
        townCenterName: townName.trim(),
        townCenterLat: parseFloat(townLat) || CONFIG.TOWN_DEFAULT_CENTER.lat,
        townCenterLng: parseFloat(townLng) || CONFIG.TOWN_DEFAULT_CENTER.lng,
      });
      setSaveStatus('Town center coordinates updated successfully!');
      window.setTimeout(() => setSaveStatus(null), 4000);
    } catch {
      setSaveStatus('Failed to update town center.');
    }
  };

  const handleUseMyLocationAsTownCenter = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      alert('Geolocation not supported by your browser.');
      return;
    }
    setIsGpsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsGpsLocating(false);
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lng = Number(pos.coords.longitude.toFixed(5));
        setTownLat(lat.toString());
        setTownLng(lng.toString());
        setTownName('My Current Town Location');
      },
      () => {
        setIsGpsLocating(false);
        alert('Could not retrieve current GPS position.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  // Passkey-Only Admin Gate (no Google Sign-In screen)
  if (!isAuthorized) {
    const hasEnrolledPasskey = Boolean(passkeyStatus?.hasAdminPasskey);
    const shouldShowEnroll = !hasEnrolledPasskey || showEnrollForm;

    return (
      <section
        aria-label="Admin Portal Passkey Unlock"
        data-testid="admin-passkey-gate"
        className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
      >
        <div className="mx-auto max-w-md">
          {onBackToApp && (
            <button
              type="button"
              onClick={onBackToApp}
              className="mb-4 inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 transition hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to App</span>
            </button>
          )}

          <div className="text-center">
            <div className="mx-auto mb-3.5 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
              <Fingerprint className="h-8 w-8" aria-hidden="true" />
            </div>

            <h1 className="font-display text-xl font-extrabold text-slate-900 sm:text-2xl">
              {hasEnrolledPasskey ? 'Admin Portal' : 'Set Up Admin Passkey'}
            </h1>

            <p className="mt-1.5 text-xs text-slate-500">
              {hasEnrolledPasskey
                ? 'Unlock with Fingerprint, Face Unlock, or Screen Lock.'
                : 'Enroll your device Passkey once using your server Admin Setup Key.'}
            </p>
          </div>

          {isEmbeddedIframe && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
              <p className="font-bold">Preview iframe blocks device Passkey prompts</p>
              <p className="mt-1 text-[11px] leading-relaxed text-amber-900">
                Open this portal in a full browser tab so Fingerprint / Face Unlock prompts can run cleanly.
              </p>
              <a
                href={typeof window !== 'undefined' ? window.location.href : '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2.5 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('openFullTab')}</span>
              </a>
            </div>
          )}

          {passkeyError && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{passkeyError}</span>
            </div>
          )}

          {passkeyInfo && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>{passkeyInfo}</span>
            </div>
          )}

          {hasEnrolledPasskey && (
            <div className="mt-5 space-y-3">
              <button
                type="button"
                disabled={passkeyBusy || !webAuthnAvailable}
                onClick={() => void handleUnlockWithPasskey()}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50"
              >
                <Fingerprint className="h-5 w-5 text-emerald-400" aria-hidden="true" />
                <span>
                  {passkeyBusy ? 'Waiting for Passkey...' : 'Unlock with Fingerprint / Face Passkey'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowEnrollForm((v) => !v)}
                className="flex w-full items-center justify-center gap-1.5 py-1.5 text-xs font-bold text-slate-600 hover:text-slate-900"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {showEnrollForm ? 'Hide new device Passkey setup' : 'Enroll another Admin device Passkey'}
                </span>
              </button>
            </div>
          )}

          {shouldShowEnroll && (
            <form
              onSubmit={handleRegisterAdminPasskey}
              className="mt-5 space-y-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4"
            >
              <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
                <KeyRound className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <span>Enroll Admin Device Passkey</span>
              </div>

              {passkeyStatus && !passkeyStatus.setupConfigured && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
                  ADMIN_PASSKEY_SETUP_KEY is not configured on the server yet.
                </p>
              )}

              <div>
                <label
                  htmlFor="admin-setup-key"
                  className="block text-[11px] font-bold text-slate-700"
                >
                  Admin Setup Key
                </label>
                <input
                  id="admin-setup-key"
                  type="password"
                  value={setupKeyInput}
                  onChange={(e) => setSetupKeyInput(e.target.value)}
                  placeholder="Enter ADMIN_PASSKEY_SETUP_KEY"
                  autoComplete="off"
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-device-label"
                  className="block text-[11px] font-bold text-slate-700"
                >
                  Device Label (optional)
                </label>
                <input
                  id="admin-device-label"
                  type="text"
                  value={deviceLabelInput}
                  onChange={(e) => setDeviceLabelInput(e.target.value)}
                  placeholder="e.g. Admin Phone Fingerprint"
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={passkeyBusy || !webAuthnAvailable || !setupKeyInput.trim()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-emerald-800 disabled:opacity-50"
              >
                <Fingerprint className="h-4 w-4" aria-hidden="true" />
                <span>
                  {passkeyBusy ? 'Registering Passkey...' : 'Register Admin Passkey (Fingerprint / Face)'}
                </span>
              </button>
            </form>
          )}
        </div>
      </section>
    );
  }

  // Authorized Admin View
  return (
    <div className="space-y-4">
      {/* Top Admin Security Status Card */}
      <section className="rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50/40 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <Shield className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-lg font-extrabold text-slate-900 sm:text-xl">
                DesiRide Admin
              </h1>
              <p className="flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-800">
                <span>{CONFIG.ADMIN_EMAIL}</span>
                <span className="text-emerald-400">·</span>
                <span className="font-sans font-bold">
                  {adminPasskeyAuthorized ? 'Passkey Verified' : 'Verified Admin'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onBackToApp && (
              <button
                type="button"
                onClick={onBackToApp}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 transition hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back to App</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowPasskeyManager((v) => !v)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-900 transition hover:bg-emerald-50"
            >
              <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Admin Passkeys ({passkeyStatus?.devices.length || 0})</span>
            </button>
            {adminPasskeyAuthorized && (
              <button
                type="button"
                onClick={handleLockAdmin}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-bold text-rose-800 transition hover:bg-rose-50"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Lock Admin</span>
              </button>
            )}
          </div>
        </div>

        {showPasskeyManager && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-extrabold text-slate-900">
                  Registered Admin Passkeys
                </h2>
                <p className="text-[11px] text-slate-500">
                  Manage Fingerprint / Face Unlock Passkeys authorized for this Admin Portal.
                </p>
              </div>
              <form onSubmit={handleRegisterAdminPasskey} className="flex items-center gap-2">
                <input
                  type="text"
                  value={deviceLabelInput}
                  onChange={(e) => setDeviceLabelInput(e.target.value)}
                  placeholder="Device label (optional)"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                />
                <button
                  type="submit"
                  disabled={passkeyBusy || !webAuthnAvailable}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Admin Passkey</span>
                </button>
              </form>
            </div>

            {passkeyError && (
              <p className="mt-2 text-xs font-bold text-rose-700">{passkeyError}</p>
            )}
            {passkeyInfo && (
              <p className="mt-2 text-xs font-bold text-emerald-700">{passkeyInfo}</p>
            )}

            <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
              {!passkeyStatus || passkeyStatus.devices.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-slate-500">
                  No Admin Passkeys enrolled yet. Click "Add Admin Passkey" above.
                </p>
              ) : (
                passkeyStatus.devices.map((dev) => (
                  <div
                    key={dev.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900">{dev.label}</p>
                      <p className="text-[11px] text-slate-500">
                        Added {new Date(dev.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={passkeyBusy}
                      onClick={() => void handleRemoveAdminDevice(dev.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Sub navigation tabs */}
        <div className="mt-5 flex flex-wrap gap-2 border-t border-emerald-200/60 pt-4">
          <button
            type="button"
            onClick={() => setActiveTab('fares')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'fares'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white/80 text-slate-700 hover:bg-white'
            }`}
          >
            <DollarSign className="h-3.5 w-3.5" />
            <span>1 KM Rates & Fares</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('town')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'town'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white/80 text-slate-700 hover:bg-white'
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            <span>Town Center & Region</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('drivers')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'drivers'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white/80 text-slate-700 hover:bg-white'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>Driver Approvals ({allDrivers.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rides')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'rides'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white/80 text-slate-700 hover:bg-white'
            }`}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>All Rides ({allRides.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('pools')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'pools'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white/80 text-slate-700 hover:bg-white'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            <span>Pool Stats ({poolStats.pools.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('verify')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'verify'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white/80 text-slate-700 hover:bg-white'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span>
              {t('adminVerifyTab')}
              {verifyQueue ? ` (${verifyQueue.pending.length})` : ''}
            </span>
          </button>
        </div>
      </section>

      {saveStatus && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{saveStatus}</span>
        </div>
      )}

      {/* TAB 1: 1 KM RATES & FARE CONFIGURATION */}
      {activeTab === 'fares' && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              1 Kilometer Charge & Vehicle Fares
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Set the per-kilometer charge (1 km rate), base fare, and minimum fare for all vehicles. Changes apply instantly across the entire app.
            </p>
          </div>

          <form onSubmit={handleSaveFares} className="mt-5 space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {/* Bike Rates */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <div className="flex items-center gap-2.5">
                  <VehicleIcon type="bike" className="h-8 w-10 shrink-0" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Bike (मोटरसाइकिल)</h3>
                    <p className="text-[11px] text-slate-500">1 Sawari</p>
                  </div>
                </div>

                <div className="mt-3.5 space-y-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      1 KM Charge / Per Km Rate (₹/km)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      value={bikePerKm}
                      onChange={(e) => setBikePerKm(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Base Fare (₹)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={bikeBase}
                      onChange={(e) => setBikeBase(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Minimum Fare (₹)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      value={bikeMin}
                      onChange={(e) => setBikeMin(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* E-Rickshaw Rates */}
              <div className="rounded-xl border border-emerald-300/80 bg-emerald-50/30 p-4">
                <div className="flex items-center gap-2.5">
                  <VehicleIcon type="erickshaw" className="h-8 w-10 shrink-0" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">E-Rickshaw (टोटो)</h3>
                    <p className="text-[11px] text-slate-500">4 Sawari</p>
                  </div>
                </div>

                <div className="mt-3.5 space-y-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      1 KM Charge / Per Km Rate (₹/km)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      value={erickPerKm}
                      onChange={(e) => setErickPerKm(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Base Fare (₹)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={erickBase}
                      onChange={(e) => setErickBase(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Minimum Fare (₹)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      value={erickMin}
                      onChange={(e) => setErickMin(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Auto Rates */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <div className="flex items-center gap-2.5">
                  <VehicleIcon type="auto" className="h-8 w-10 shrink-0" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Auto (ऑटो रिक्शा)</h3>
                    <p className="text-[11px] text-slate-500">3 Sawari</p>
                  </div>
                </div>

                <div className="mt-3.5 space-y-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      1 KM Charge / Per Km Rate (₹/km)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      value={autoPerKm}
                      onChange={(e) => setAutoPerKm(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Base Fare (₹)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={autoBase}
                      onChange={(e) => setAutoBase(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      Minimum Fare (₹)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      value={autoMin}
                      onChange={(e) => setAutoMin(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Anti-Highway Distance Guard */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                <div className="flex-1">
                  <h4 className="text-xs font-bold text-amber-950">
                    Max Local Town Distance Cap (Anti-Highway Guard)
                  </h4>
                  <p className="mt-0.5 text-[11px] text-amber-800">
                    DesiRide is an intra-town service for local bikes, autos & e-rickshaws. If a rider selects a destination in another city/state (e.g. 600 km away), this cap prevents accidental cross-country bookings like ₹7820.
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="number"
                      min="5"
                      max="100"
                      value={maxTownKm}
                      onChange={(e) => setMaxTownKm(e.target.value)}
                      className="w-24 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-900"
                    />
                    <span className="text-xs font-bold text-amber-950">km maximum local ride limit</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-6 py-2.5 text-xs font-extrabold text-white shadow-md hover:bg-slate-800"
              >
                <Save className="h-4 w-4" />
                <span>Save 1 KM Rates & Fare Settings</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* TAB 2: TOWN CENTER & REGION */}
      {activeTab === 'town' && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              Town Center & Landmark Bias
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Set the primary town coordinates for landmark search bias and default fallback.
            </p>
          </div>

          <form onSubmit={handleSaveTown} className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-50 p-4 border border-emerald-200">
              <div>
                <p className="text-xs font-bold text-emerald-950">
                  Quick Town Setup: Use Admin GPS
                </p>
                <p className="text-[11px] text-emerald-800">
                  Click below to immediately set your town center to your current location (e.g. Madhubani).
                </p>
              </div>
              <button
                type="button"
                onClick={handleUseMyLocationAsTownCenter}
                disabled={isGpsLocating}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <Compass className={`h-4 w-4 ${isGpsLocating ? 'animate-spin' : ''}`} />
                <span>{isGpsLocating ? 'Locating...' : 'Set Town Center to My Location'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700">Town / Area Name</label>
                <input
                  type="text"
                  value={townName}
                  onChange={(e) => setTownName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700">Latitude</label>
                <input
                  type="number"
                  step="0.0001"
                  value={townLat}
                  onChange={(e) => setTownLat(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700">Longitude</label>
                <input
                  type="number"
                  step="0.0001"
                  value={townLng}
                  onChange={(e) => setTownLng(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-6 py-2.5 text-xs font-extrabold text-white shadow-md hover:bg-slate-800"
              >
                <Save className="h-4 w-4" />
                <span>Save Town Coordinates</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* TAB 3: DRIVER APPROVALS */}
      {activeTab === 'drivers' && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              Partner Driver Approvals & Management
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Review and approve drivers who register on DesiRide to ensure local safety.
            </p>
          </div>

          <div className="mt-4 divide-y divide-slate-100">
            {allDrivers.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                No registered drivers found. When drivers register, they will appear here.
              </p>
            ) : (
              allDrivers.map((driver) => (
                <div key={driver.uid} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                  <div className="flex items-center gap-3">
                    <VehicleIcon type={driver.vehicleType} className="h-8 w-10 shrink-0" />
                    <div>
                      <p className="text-sm font-bold text-slate-900">{driver.name}</p>
                      <p className="text-xs text-slate-500">
                        {driver.phone} · {driver.vehicleType.toUpperCase()}
                        {driver.vehicleNumber ? ` · ${driver.vehicleNumber}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => approveDriver(driver.uid, !driver.isApproved)}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        driver.isApproved
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>{driver.isApproved ? 'Approved ✓' : 'Approve'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => blockDriver(driver.uid, !driver.isBlocked)}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        driver.isBlocked
                          ? 'bg-rose-100 text-rose-800'
                          : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <span>{driver.isBlocked ? 'Blocked ✕' : 'Suspend'}</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* TAB 4: ALL RIDES MONITOR */}
      {activeTab === 'rides' && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              Live & Past Rides Audit
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Real-time audit log of all bookings across your town.
            </p>
          </div>

          <div className="mt-4 divide-y divide-slate-100">
            {allRides.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">No rides recorded yet.</p>
            ) : (
              allRides.map((ride) => (
                <div key={ride.id} className="py-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-900">
                      #{ride.id} · {formatRideDateTime(ride.createdAt)}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        ride.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-800'
                          : ride.status === 'started'
                          ? 'bg-sky-100 text-sky-800'
                          : ride.status === 'accepted'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {ride.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    <strong className="text-slate-800">{ride.pickupLandmark}</strong> →{' '}
                    <strong className="text-slate-800">{ride.dropLandmark}</strong> ({ride.distanceKm.toFixed(1)} km)
                  </p>
                  <div className="mt-2 flex items-center justify-between text-xs">
                    <span className="font-extrabold text-slate-900">₹{ride.fareInr} Cash</span>
                    {ride.status === 'completed' && (
                      <button
                        type="button"
                        onClick={() => downloadReceipt(ride)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline"
                      >
                        <Download className="h-3 w-3" />
                        <span>Download Receipt</span>
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}
      {/* TAB 5: MULTI-RIDE POOL EFFICIENCY STATS */}
      {activeTab === 'pools' && (
        <section
          aria-label="Multi-ride pool efficiency stats"
          data-testid="admin-pool-stats"
          className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              Multi-Ride Pool Efficiency Stats
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Live aggregation of shared rides, seat occupancy, rider savings, and route km saved.
            </p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Pooled Rides</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-slate-900 tabular-nums">
                {poolStats.pooledRidesCount}
              </p>
              <p className="text-[10px] text-slate-500 tabular-nums">
                {poolStats.sharedRequestedCount} shared reqs
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Match Rate</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-emerald-800 tabular-nums">
                {poolStats.poolMatchRatePct}%
              </p>
              <p className="text-[10px] text-slate-500">50m–250m corridor</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Avg Occupancy</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-slate-900 tabular-nums">
                {poolStats.avgOccupancy.toFixed(1)}
              </p>
              <p className="text-[10px] text-slate-500">seats / pool</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Rider Savings</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-emerald-800 tabular-nums">
                ₹{poolStats.totalRiderSavingsInr}
              </p>
              <p className="text-[10px] text-slate-500">25% shared discount</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Route km Saved</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-slate-900 tabular-nums">
                {poolStats.totalKmSaved.toFixed(1)} km
              </p>
              <p className="text-[10px] text-slate-500">vs solo trips</p>
            </div>
          </div>

          <div className="mt-5">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
              Active &amp; Completed Pools ({poolStats.pools.length})
            </h3>
            {poolStats.pools.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No pooled trips recorded yet. Once drivers accept shared rides, pool efficiency rows appear here.
              </p>
            ) : (
              <div className="mt-2.5 overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600">
                      <th className="px-3.5 py-2.5">Pool ID</th>
                      <th className="px-3.5 py-2.5">Driver / Vehicle</th>
                      <th className="px-3.5 py-2.5">Seats</th>
                      <th className="px-3.5 py-2.5 text-right">Fare Sum</th>
                      <th className="px-3.5 py-2.5 text-right">Savings</th>
                      <th className="px-3.5 py-2.5 text-right">km Saved</th>
                      <th className="px-3.5 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {poolStats.pools.map((row) => (
                      <tr key={row.poolId} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5 font-mono font-bold text-slate-900">
                          {row.poolId}
                        </td>
                        <td className="px-3.5 py-2.5 font-medium text-slate-800">
                          {row.driverName} · {row.vehicleType}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono font-bold text-slate-700 tabular-nums">
                          {row.usedSeats}/{row.maxSeats} ({row.riderCount} riders)
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                          ₹{row.totalFareInr}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-bold text-emerald-700 tabular-nums">
                          ₹{row.totalSavingsInr}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-bold text-slate-700 tabular-nums">
                          {row.kmSaved.toFixed(1)} km
                        </td>
                        <td className="px-3.5 py-2.5">
                          <span
                            className={`text-[11px] font-bold uppercase ${
                              row.status === 'active' ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}
      {/* TAB 6: DESISHIELD VERIFICATION QUEUE */}
      {activeTab === 'verify' && (
        <section
          aria-label="DesiShield verification queue"
          data-testid="admin-verify-queue"
          className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                {t('adminVerifyTitle')}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Review Tier 3 ₹0 Reverse SIM requests and aggregate DesiShield verification counts.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadVerifyQueue()}
              disabled={verifyLoading}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${verifyLoading ? 'animate-spin' : ''}`} />
              <span>{verifyLoading ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>

          {verifyError && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{verifyError}</span>
            </div>
          )}

          {verifyQueue && (
            <>
              {/* Server config readiness */}
              <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-bold">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                    verifyQueue.dispatchConfigured
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  <span>
                    Dispatch Phone: {verifyQueue.dispatchConfigured ? 'Configured' : 'Not set'}
                  </span>
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                    verifyQueue.webhookConfigured
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>
                    Android Webhook: {verifyQueue.webhookConfigured ? 'Active' : 'Manual Admin Mode'}
                  </span>
                </span>
              </div>

              {/* Aggregate KPIs */}
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Single / Bulk Checks</p>
                  <p className="mt-1 font-display text-xl font-extrabold text-slate-900 tabular-nums">
                    {verifyQueue.stats.singleChecks} / {verifyQueue.stats.bulkChecks}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Accounts / Passkeys</p>
                  <p className="mt-1 font-display text-xl font-extrabold text-slate-900 tabular-nums">
                    {verifyQueue.stats.registeredAccounts} / {verifyQueue.stats.passkeysRegistered}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Tier 3 Auto / Admin</p>
                  <p className="mt-1 font-display text-xl font-extrabold text-emerald-800 tabular-nums">
                    {verifyQueue.stats.reverseAutoVerified} / {verifyQueue.stats.reverseAdminVerified}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">High-Risk / Duplicates</p>
                  <p className="mt-1 font-display text-xl font-extrabold text-amber-800 tabular-nums">
                    {verifyQueue.stats.highRiskNumbers} / {verifyQueue.stats.duplicateNumbers}
                  </p>
                </div>
              </div>

              {/* Pending SIM Verification Queue */}
              <div className="mt-5">
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                  Pending SIM Confirmations ({verifyQueue.pending.length})
                </h3>
                {verifyQueue.pending.length === 0 ? (
                  <p className="mt-2 rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500">
                    {t('adminNoPending')}
                  </p>
                ) : (
                  <div className="mt-2.5 divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {verifyQueue.pending.map((item) => {
                      const busy = verifyBusyId === item.id;
                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 p-4"
                        >
                          <div className="min-w-0">
                            <p className="font-mono text-sm font-extrabold text-slate-900 tabular-nums">
                              {item.maskedPhone}{' '}
                              <span className="ml-2 rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-900">
                                {item.code}
                              </span>
                            </p>
                            <p className="mt-1 text-[11px] text-slate-500">
                              Purpose: {item.purpose} · Expires{' '}
                              {new Date(item.expiresAt).toLocaleTimeString()}
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmVerify(item.id)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>{t('adminConfirmRealBtn')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRejectVerify(item.id)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800 transition hover:bg-rose-100 disabled:opacity-50"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>{t('adminRejectMismatchBtn')}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Collapsible Free Android SIM Auto-Verify Webhook Guide */}
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50/70">
            <button
              type="button"
              onClick={() => setShowWebhookGuide((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-extrabold text-slate-900"
            >
              <span className="inline-flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-emerald-700" />
                <span>{t('adminAndroidWebhookTitle')}</span>
              </span>
              {showWebhookGuide ? (
                <ChevronUp className="h-4 w-4 text-slate-500" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-500" />
              )}
            </button>

            {showWebhookGuide && (
              <div className="space-y-3 border-t border-slate-200 px-4 py-4 text-xs text-slate-700">
                <p className="leading-relaxed text-slate-600">{t('adminAndroidWebhookDesc')}</p>
                <div className="space-y-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      1. Environment Variables (Server-side only)
                    </p>
                    <pre className="mt-1 overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-[11px] text-emerald-200">
{`DISPATCH_VERIFY_PHONE=+91XXXXXXXXXX
INBOUND_SMS_WEBHOOK_SECRET=<your-long-random-secret>
DESISHIELD_SESSION_SECRET=<your-long-random-secret>`}
                    </pre>
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        2. Forwarder POST Endpoint
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleCopyWebhookUrl()}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline"
                      >
                        {copiedWebhookUrl ? (
                          <Check className="h-3 w-3" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedWebhookUrl ? 'Copied' : 'Copy URL'}</span>
                      </button>
                    </div>
                    <pre className="mt-1 overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-[11px] text-slate-100">
{`POST ${webhookUrl}
Header: X-DesiShield-Secret: <INBOUND_SMS_WEBHOOK_SECRET>
Body: { "from": "{{sender}}", "message": "{{body}}" }`}
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
