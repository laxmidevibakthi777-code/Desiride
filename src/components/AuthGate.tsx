import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Fingerprint,
  KeyRound,
  MapPin,
  ShieldAlert,
} from 'lucide-react';
import { CONFIG } from '../config.js';
import { useLanguage } from '../context/LanguageContext';
import { useRideContext } from '../context/RideContext';
import type { AppRole, VehicleConfig, VehicleId } from '../types/ride';
import {
  linkPhoneToGoogleAccount,
  loginWithPassword,
  registerDevicePasskey,
  registerWithPassword,
  signInWithDevicePasskey,
  type DesiShieldAccountSummary,
} from '../utils/desiShieldClient';
import { verifyIndianMobileNumber } from '../utils/mobileVerifier';
import { sanitizeIndianPhoneInput } from '../utils/phoneVerification';
import { FirebaseStatusBanner } from './FirebaseStatusBanner';
import { VehicleIcon } from './VehicleIcon';

function toFriendlyPasskeyError(err: unknown, isEmbeddedIframe: boolean): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  if (isEmbeddedIframe || lower.includes('securityerror') || lower.includes('cross-origin iframe')) {
    return 'Preview iframe blocks device Passkey prompts. Tap "Open Full Browser Tab" or sign in with Mobile + Password below.';
  }
  if (lower.includes('notallowederror') || lower.includes('timed out') || lower.includes('not allowed')) {
    return 'Passkey prompt was cancelled or timed out. Make sure your 10-digit mobile number is entered above, or use Mobile + Password below.';
  }
  if (lower.includes('invalidstateerror')) {
    return 'A Passkey for this device is already registered for that number. Tap Sign In with Fingerprint / Face Unlock.';
  }
  return msg || 'Passkey verification failed.';
}

export const AuthGate: React.FC = () => {
  const { language, t } = useLanguage();
  const {
    isLiveFirebase,
    isEmbeddedIframe,
    authState,
    authUser,
    isBusy,
    actionError,
    clearActionError,
    signInWithGoogle,
    signInWithGoogleRedirect,
    completeDesiShieldSignIn,
    getFirebaseIdToken,
    completeOnboarding,
    signOutUser,
  } = useRideContext();

  const [showPasswordOption, setShowPasswordOption] = useState(false);
  const [pwMode, setPwMode] = useState<'login' | 'register'>('register');
  const [mobileInput, setMobileInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [regName, setRegName] = useState('');
  const [localBusy, setLocalBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const [localInfo, setLocalInfo] = useState('');

  // Onboarding state (shared identically by Google & Mobile users)
  const [selectedRole, setSelectedRole] = useState<AppRole>('rider');
  const [name, setName] = useState(authUser?.displayName || '');
  const [phone, setPhone] = useState(authUser?.phoneNumber || '');
  const [vehicleType, setVehicleType] = useState<VehicleId>('auto');
  const [formError, setFormError] = useState('');
  const [onboardBusy, setOnboardBusy] = useState(false);
  const [onboardPasskeyMsg, setOnboardPasskeyMsg] = useState('');
  const [verifiedDsAccount, setVerifiedDsAccount] = useState<DesiShieldAccountSummary | null>(null);
  const [verifiedMethod, setVerifiedMethod] = useState<'passkey' | 'password' | 'device_bind' | undefined>(undefined);
  const [onboardVerifyTab, setOnboardVerifyTab] = useState<'passkey' | 'password' | null>(null);
  const [onboardPw, setOnboardPw] = useState('');

  useEffect(() => {
    setName(authUser?.displayName || '');
    setPhone(authUser?.phoneNumber || '');
    setFormError('');
    setOnboardPasskeyMsg('');
    setVerifiedDsAccount(null);
    setVerifiedMethod(undefined);
    setOnboardVerifyTab(null);
    setOnboardPw('');
  }, [authUser?.uid, authUser?.displayName, authUser?.phoneNumber]);

  const liveMobileReport = useMemo(
    () => verifyIndianMobileNumber(mobileInput),
    [mobileInput]
  );

  const onboardPhoneReport = useMemo(
    () => verifyIndianMobileNumber(phone),
    [phone]
  );

  if (authState === 'loading') {
    return (
      <div className="mx-auto max-w-5xl px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-md rounded-2xl border border-slate-200/90 bg-white p-8 text-center">
          <p className="font-display text-base font-bold text-slate-900">
            {t('appName')} {t('loadingAppSuffix')}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">{t('checkingSession')}</p>
        </div>
      </div>
    );
  }

  // SCREEN A: SIGN IN (Passkey / Mobile + Password / Google) — ZERO fake OTP
  if (authState === 'signed_out') {
    const busy = isBusy || localBusy;

    const handlePasskeySignIn = async () => {
      setLocalError('');
      setLocalInfo('');
      clearActionError();
      if (isEmbeddedIframe) {
        setLocalError(t('passkeyIframeNotice'));
        return;
      }
      if (mobileInput.length > 0 && !liveMobileReport.isValidForUse) {
        setLocalError(liveMobileReport.summaryMessage[language]);
        return;
      }
      setLocalBusy(true);
      try {
        const res = await signInWithDevicePasskey(
          liveMobileReport.isValidForUse ? liveMobileReport.digits10 : undefined
        );
        await completeDesiShieldSignIn(res.account, res.token, 'passkey');
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === 'NO_PASSKEY_FOR_PHONE' && liveMobileReport.isValidForUse) {
          try {
            const regRes = await registerDevicePasskey({
              phone: liveMobileReport.digits10,
              name: regName.trim() || undefined,
              role: 'rider',
            });
            await completeDesiShieldSignIn(regRes.account, regRes.token, 'passkey');
            return;
          } catch (regErr) {
            setLocalError(toFriendlyPasskeyError(regErr, isEmbeddedIframe));
            return;
          }
        }
        if (!liveMobileReport.isValidForUse && code !== 'PASSWORD_OR_GOOGLE_EXISTS') {
          setLocalError(
            language === 'hi'
              ? 'नए नंबर के लिए पहले ऊपर 10-अंकों का मोबाइल नंबर डालें, फिर Fingerprint / Face Unlock दबाएँ।'
              : 'Enter your 10-digit Indian mobile number above first, then tap Fingerprint / Face Unlock.'
          );
          return;
        }
        setLocalError(toFriendlyPasskeyError(err, isEmbeddedIframe));
      } finally {
        setLocalBusy(false);
      }
    };

    const handlePasswordSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      setLocalError('');
      setLocalInfo('');
      clearActionError();
      if (!liveMobileReport.isValidForUse) {
        setLocalError(liveMobileReport.summaryMessage[language]);
        return;
      }
      if (passwordInput.length < 6) {
        setLocalError(t('passwordPlaceholder'));
        return;
      }
      setLocalBusy(true);
      try {
        if (pwMode === 'register') {
          const res = await registerWithPassword({
            phone: liveMobileReport.digits10,
            password: passwordInput,
            name: regName.trim() || undefined,
            role: 'rider',
          });
          await completeDesiShieldSignIn(res.account, res.token, 'password');
        } else {
          const res = await loginWithPassword({
            phone: liveMobileReport.digits10,
            password: passwordInput,
          });
          await completeDesiShieldSignIn(res.account, res.token, 'password');
        }
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Authentication failed.'
        );
      } finally {
        setLocalBusy(false);
      }
    };

    return (
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-10">
        <FirebaseStatusBanner hideActionError />

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-stretch">
          <section
            id="signin-panel"
            aria-label={t('signInTitle')}
            className="order-1 rounded-2xl border border-slate-200/90 bg-white p-6 sm:p-7 lg:order-2 lg:col-span-5"
          >
            <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
              <VehicleIcon type="auto" className="h-9 w-11 shrink-0" />
              <div>
                <h2 className="font-display text-xl font-extrabold text-slate-900">
                  {t('signInTitle')}
                </h2>
                <p className="text-xs text-slate-500">{t('signInSubtitle')}</p>
              </div>
            </div>

            {/* Mobile Input + Compact 1-Line Status */}
            <div className="mt-5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="auth-mobile" className="block text-xs font-bold text-slate-800">
                  {t('mobileNumber')}
                </label>
                {mobileInput.length > 0 && (
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-bold tabular-nums ${
                      liveMobileReport.verdict === 'valid'
                        ? 'text-emerald-700'
                        : liveMobileReport.verdict === 'caution'
                          ? 'text-amber-700'
                          : 'text-rose-700'
                    }`}
                  >
                    {liveMobileReport.verdict === 'valid' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : liveMobileReport.verdict === 'caution' ? (
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {liveMobileReport.isValidForUse
                        ? `${liveMobileReport.telecom?.operator || 'Mobile'} · ${liveMobileReport.trustScore}/100`
                        : liveMobileReport.summaryMessage[language]}
                    </span>
                  </span>
                )}
              </div>

              <div
                className={`mt-1.5 flex items-center overflow-hidden rounded-xl border bg-white focus-within:ring-2 ${
                  mobileInput.length > 0 && !liveMobileReport.isValidForUse
                    ? 'border-rose-400 focus-within:border-rose-600 focus-within:ring-rose-500/15'
                    : mobileInput.length > 0 && liveMobileReport.verdict === 'valid'
                      ? 'border-emerald-500 focus-within:border-emerald-600 focus-within:ring-emerald-500/15'
                      : 'border-slate-300 focus-within:border-slate-900 focus-within:ring-slate-900/15'
                }`}
              >
                <span className="border-r border-slate-200 bg-slate-50 px-3.5 py-3 font-mono text-sm font-bold text-slate-700">
                  +91
                </span>
                <input
                  id="auth-mobile"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={16}
                  value={mobileInput}
                  onChange={(e) => {
                    setMobileInput(sanitizeIndianPhoneInput(e.target.value));
                    if (localError) setLocalError('');
                    if (actionError) clearActionError();
                  }}
                  placeholder="9835241768"
                  className="min-h-[48px] w-full px-3.5 py-2.5 font-mono text-base font-semibold tracking-wider text-slate-900 placeholder:text-slate-400 focus:outline-none"
                />
              </div>
            </div>

            {isEmbeddedIframe && typeof window !== 'undefined' && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                <span className="truncate font-semibold">{t('passkeyIframeNotice')}</span>
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 font-extrabold text-slate-900 underline"
                >
                  <span>{t('openFullTab')}</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            )}

            {/* Primary Passkey Button */}
            <button
              type="button"
              onClick={() => void handlePasskeySignIn()}
              disabled={busy}
              className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-extrabold text-white transition hover:bg-slate-800 disabled:opacity-55"
            >
              <Fingerprint className="h-4.5 w-4.5 text-emerald-400" aria-hidden="true" />
              <span>{busy ? t('verifying') : t('passkeyLoginBtn')}</span>
            </button>

            {/* Secondary Password Toggle */}
            <div className="mt-3">
              <button
                type="button"
                aria-expanded={showPasswordOption}
                onClick={() => {
                  setShowPasswordOption((v) => !v);
                  setLocalError('');
                }}
                className="flex min-h-[42px] w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
              >
                <span className="inline-flex items-center gap-2">
                  <KeyRound className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span>{showPasswordOption ? t('hidePasswordOption') : t('usePasswordOption')}</span>
                </span>
                {showPasswordOption ? (
                  <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
                )}
              </button>

              {showPasswordOption && (
                <form
                  onSubmit={handlePasswordSubmit}
                  className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
                >
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setPwMode('register');
                        setLocalError('');
                      }}
                      className={`flex-1 min-h-[34px] rounded-lg border font-bold transition ${
                        pwMode === 'register'
                          ? 'border-slate-900 bg-white text-slate-900 shadow-2xs'
                          : 'border-slate-200 text-slate-600 hover:bg-white'
                      }`}
                    >
                      {t('registerModeBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPwMode('login');
                        setLocalError('');
                      }}
                      className={`flex-1 min-h-[34px] rounded-lg border font-bold transition ${
                        pwMode === 'login'
                          ? 'border-slate-900 bg-white text-slate-900 shadow-2xs'
                          : 'border-slate-200 text-slate-600 hover:bg-white'
                      }`}
                    >
                      {t('loginModeBtn')}
                    </button>
                  </div>

                  {pwMode === 'register' && (
                    <div>
                      <label htmlFor="auth-reg-name" className="block text-xs font-bold text-slate-800">
                        {t('fullNameLabel')}
                      </label>
                      <input
                        id="auth-reg-name"
                        type="text"
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        placeholder={t('namePlaceholder')}
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="auth-password" className="block text-xs font-bold text-slate-800">
                      {t('passwordLabel')}
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      autoComplete={pwMode === 'register' ? 'new-password' : 'current-password'}
                      value={passwordInput}
                      onChange={(e) => {
                        setPasswordInput(e.target.value);
                        if (localError) setLocalError('');
                      }}
                      placeholder={t('passwordPlaceholder')}
                      className="mt-1 min-h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy || !liveMobileReport.isValidForUse || passwordInput.length < 6}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-extrabold text-white transition hover:bg-slate-800 disabled:opacity-55"
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {busy
                        ? t('verifying')
                        : pwMode === 'register'
                          ? t('createAccountPassword')
                          : t('signInPassword')}
                    </span>
                  </button>
                </form>
              )}
            </div>

            {(localError || actionError) && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                <span>{localError || actionError}</span>
              </div>
            )}

            {localInfo && (
              <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900">
                {localInfo}
              </p>
            )}

            <div className="my-4 flex items-center gap-3">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="text-xs font-semibold text-slate-400">{t('or')}</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>

            <button
              type="button"
              onClick={signInWithGoogle}
              disabled={busy}
              className="flex min-h-[46px] w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-extrabold text-slate-900 transition hover:bg-slate-50 active:scale-[0.99] disabled:opacity-60"
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M21.35 11.1h-9.17v2.92h5.27c-.23 1.45-1.66 4.25-5.27 4.25-3.17 0-5.76-2.63-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.44l2.53-2.44C16.81 3.99 14.7 3 12.18 3 7.1 3 3 7.1 3 12.4s4.1 9.4 9.18 9.4c5.3 0 8.82-3.73 8.82-8.98 0-.6-.06-1.06-.15-1.72z"
                />
              </svg>
              <span>{isLiveFirebase ? t('continueGoogle') : t('continueGoogleDemo')}</span>
            </button>

            {isLiveFirebase && !isEmbeddedIframe && (
              <button
                type="button"
                onClick={signInWithGoogleRedirect}
                disabled={busy}
                className="mt-2.5 block w-full text-center text-xs font-semibold text-slate-500 underline-offset-2 hover:text-slate-900 hover:underline disabled:opacity-60"
              >
                {t('googlePopupHint')}
              </button>
            )}
          </section>

          <section className="order-2 flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-6 sm:p-8 lg:order-1 lg:col-span-7">
            <div>
              <p className="text-xs font-bold text-amber-700">{t('tagline')}</p>
              <h1 className="mt-2 font-display text-3xl font-extrabold leading-[1.15] tracking-tight text-slate-900 sm:text-4xl">
                {t('whereToGo')}
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600 sm:text-base">
                {t('searchLandmarks')}
              </p>

              <div id="fare-preview" className="mt-7 border-t border-slate-100 pt-5">
                <h2 className="font-display text-sm font-bold text-slate-900">
                  {t('townRateCard')}
                </h2>
                <div className="mt-3 divide-y divide-slate-100">
                  {(CONFIG.VEHICLES as VehicleConfig[]).map((v) => (
                    <div
                      key={v.id}
                      className="flex items-center justify-between gap-4 py-3 first:pt-1 last:pb-0"
                    >
                      <div className="flex items-center gap-3">
                        <VehicleIcon type={v.id} className="h-9 w-12 shrink-0" />
                        <div>
                          <p className="text-sm font-bold text-slate-900">{v.name}</p>
                          <p className="text-xs text-slate-500">
                            {v.hinglishLabel} · {v.capacity}
                          </p>
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <p className="text-sm font-extrabold text-slate-900">
                          ₹{v.baseFare} {t('baseLabel')} + ₹{v.perKmRate}/km
                        </p>
                        <p className="text-xs text-slate-500">
                          {t('minFareShort')} ₹{v.minFare} · {t('cashLabel')}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div id="town-stops" className="mt-7 border-t border-slate-100 pt-5">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <MapPin className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <span>{t('townCoverage')}</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                {CONFIG.POPULAR_LANDMARKS.map((spot) => spot.name).join(' · ')}
              </p>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // SCREEN B: UNIFIED ONBOARDING (EXACT same DesiShield Mobile Verifier for Google & Mobile users)
  const authPhoneDigits = sanitizeIndianPhoneInput(authUser?.phoneNumber || '');
  const isOnboardPhoneVerified = Boolean(
    (authPhoneDigits && onboardPhoneReport.digits10 === authPhoneDigits) ||
      (verifiedDsAccount &&
        verifiedDsAccount.tier >= 2 &&
        verifiedDsAccount.phoneE164 === onboardPhoneReport.e164)
  );

  const handleOnboardAddPasskey = async () => {
    setFormError('');
    setOnboardPasskeyMsg('');
    if (isEmbeddedIframe) {
      setFormError(t('passkeyIframeNotice'));
      return;
    }
    if (!onboardPhoneReport.isValidForUse) {
      setFormError(onboardPhoneReport.summaryMessage[language]);
      return;
    }
    setOnboardBusy(true);
    try {
      const idToken = await getFirebaseIdToken();
      const res = await registerDevicePasskey({
        phone: onboardPhoneReport.digits10,
        name: name.trim() || authUser?.displayName || undefined,
        role: selectedRole,
        bearerOverride: idToken,
      });
      setVerifiedDsAccount(res.account);
      setVerifiedMethod('passkey');
      setOnboardPasskeyMsg(t('tier2Badge'));
    } catch (err) {
      setFormError(toFriendlyPasskeyError(err, isEmbeddedIframe));
    } finally {
      setOnboardBusy(false);
    }
  };

  const handleOnboardPasswordVerify = async () => {
    setFormError('');
    setOnboardPasskeyMsg('');
    if (!onboardPhoneReport.isValidForUse) {
      setFormError(onboardPhoneReport.summaryMessage[language]);
      return;
    }
    if (onboardPw.length < 6) {
      setFormError(t('passwordPlaceholder'));
      return;
    }
    setOnboardBusy(true);
    try {
      const idToken = await getFirebaseIdToken();
      const res = await registerWithPassword({
        phone: onboardPhoneReport.digits10,
        password: onboardPw,
        name: name.trim() || authUser?.displayName || undefined,
        role: selectedRole,
        idToken,
      });
      setVerifiedDsAccount(res.account);
      setVerifiedMethod('password');
      setOnboardVerifyTab(null);
      setOnboardPw('');
      setOnboardPasskeyMsg(t('tier2Badge'));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Password verification failed.');
    } finally {
      setOnboardBusy(false);
    }
  };

  const handleOnboardingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy || onboardBusy) return;
    const resolvedName = name.trim() || authUser?.displayName || '';
    if (!resolvedName) {
      setFormError(t('nameRequiredError'));
      return;
    }
    if (phone.trim().length > 0 && !onboardPhoneReport.isValidForUse) {
      setFormError(onboardPhoneReport.summaryMessage[language]);
      return;
    }
    setFormError('');
    setOnboardBusy(true);
    try {
      // Link validated phone number to Google account on server so both share Tier rules
      if (onboardPhoneReport.isValidForUse) {
        const idToken = await getFirebaseIdToken();
        if (idToken) {
          await linkPhoneToGoogleAccount({
            idToken,
            phone: onboardPhoneReport.digits10,
            name: resolvedName,
            role: selectedRole,
          }).catch(() => undefined);
        }
      }
      const nextTier: 0 | 1 | 2 | 3 = verifiedDsAccount
        ? verifiedDsAccount.tier
        : authPhoneDigits && onboardPhoneReport.digits10 === authPhoneDigits
          ? 2
          : onboardPhoneReport.isValidForUse
            ? 1
            : 0;
      await completeOnboarding({
        name: resolvedName,
        role: selectedRole,
        phone: onboardPhoneReport.isValidForUse ? onboardPhoneReport.digits10 : phone,
        vehicleType,
        phoneVerified: isOnboardPhoneVerified,
        trustTier: nextTier,
        verificationMethod: verifiedMethod,
      });
    } finally {
      setOnboardBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-4 px-4 py-8 sm:py-12">
      <FirebaseStatusBanner hideActionError />

      <section
        aria-label={t('onboardingTitle')}
        className="rounded-2xl border border-slate-200/90 bg-white p-6 sm:p-7"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <p className="text-xs font-bold text-emerald-800">
              {authUser?.phoneNumber
                ? `${t('verifiedMobilePrefix')} +91 ${authUser.phoneNumber}`
                : `${t('signedInAsPrefix')} ${authUser?.email || authUser?.displayName}`}
            </p>
            <h1 className="mt-1 font-display text-2xl font-extrabold text-slate-900">
              {t('onboardingTitle')}
            </h1>
          </div>
          <button
            type="button"
            onClick={signOutUser}
            className="min-h-[40px] shrink-0 whitespace-nowrap rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            {t('signOut')}
          </button>
        </div>

        <form onSubmit={handleOnboardingSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="onboard-name" className="block text-sm font-bold text-slate-900">
              {t('fullName')}
            </label>
            <input
              id="onboard-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (formError) setFormError('');
              }}
              placeholder={t('namePlaceholder')}
              className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-4 py-2.5 text-base font-medium text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="onboard-phone" className="block text-sm font-bold text-slate-900">
                {t('callingMobileLabel')}
              </label>
              {onboardPhoneReport.isValidForUse ? (
                isOnboardPhoneVerified ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('verifiedBadgeLabel')}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700">
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('unverifiedBadgeLabel')}</span>
                  </span>
                )
              ) : phone.length > 0 ? (
                <span className="text-xs font-bold text-rose-700">
                  {onboardPhoneReport.summaryMessage[language]}
                </span>
              ) : null}
            </div>

            <div className="mt-1.5 flex items-center overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-slate-900 focus-within:ring-2 focus-within:ring-slate-900/15">
              <span className="border-r border-slate-200 bg-slate-50 px-3 py-3 font-mono text-xs font-bold text-slate-700">
                +91
              </span>
              <input
                id="onboard-phone"
                type="tel"
                inputMode="numeric"
                maxLength={16}
                value={phone}
                onChange={(e) => {
                  setPhone(sanitizeIndianPhoneInput(e.target.value));
                  if (formError) setFormError('');
                }}
                placeholder="9835241768"
                className="min-h-[48px] w-full px-3.5 py-2 font-mono text-base font-medium tabular-nums text-slate-900 focus:outline-none"
              />
            </div>
          </div>

          {onboardPhoneReport.isValidForUse && !isOnboardPhoneVerified && (
            <div className="space-y-3 border-t border-slate-100 pt-3">
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setOnboardVerifyTab('passkey');
                    void handleOnboardAddPasskey();
                  }}
                  disabled={onboardBusy || isEmbeddedIframe}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-white px-2 text-xs font-bold text-slate-900 shadow-xs hover:bg-slate-50 disabled:opacity-50"
                >
                  <Fingerprint className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>Passkey</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOnboardVerifyTab(onboardVerifyTab === 'password' ? null : 'password')}
                  disabled={onboardBusy}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-bold transition ${
                    onboardVerifyTab === 'password'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('passwordLabel')}</span>
                </button>
              </div>

              {onboardVerifyTab === 'password' && (
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={onboardPw}
                    onChange={(e) => setOnboardPw(e.target.value)}
                    placeholder={t('passwordPlaceholder')}
                    className="min-h-[40px] flex-1 rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={onboardBusy || onboardPw.length < 6}
                    onClick={() => void handleOnboardPasswordVerify()}
                    className="min-h-[40px] shrink-0 rounded-xl bg-slate-900 px-4 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-55"
                  >
                    {t('save')}
                  </button>
                </div>
              )}

              {onboardPasskeyMsg && (
                <p className="text-xs font-bold text-emerald-700">{onboardPasskeyMsg}</p>
              )}
            </div>
          )}

          <div className="border-t border-slate-100 pt-4">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-800">{t('registerDriver')}</p>
                <p className="text-xs text-slate-500">{t('registerDriverHint')}</p>
              </div>
              <input
                type="checkbox"
                checked={selectedRole === 'driver'}
                onChange={(e) => setSelectedRole(e.target.checked ? 'driver' : 'rider')}
                className="h-5 w-5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
            </label>
          </div>

          {selectedRole === 'driver' && (
            <div>
              <p className="block text-sm font-bold text-slate-900">{t('yourVehicleTitle')}</p>
              <div className="mt-2 grid grid-cols-3 gap-2.5" role="radiogroup">
                {(CONFIG.VEHICLES as VehicleConfig[]).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    role="radio"
                    aria-checked={vehicleType === v.id}
                    onClick={() => setVehicleType(v.id)}
                    className={`flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-xl border p-2.5 text-center transition ${
                      vehicleType === v.id
                        ? 'border-slate-900 bg-amber-50/70 ring-2 ring-slate-900'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <VehicleIcon type={v.id} className="h-8 w-11" />
                    <span className="text-xs font-bold text-slate-900">{v.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {(formError || actionError) && (
            <p role="alert" className="text-xs font-bold text-rose-700">
              {formError || actionError}
            </p>
          )}

          <button
            type="submit"
            disabled={isBusy || onboardBusy}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-base font-extrabold text-white transition hover:bg-slate-800 disabled:opacity-60"
          >
            <span>{isBusy || onboardBusy ? t('saving') : t('saveAndContinue')}</span>
            <ArrowRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </form>
      </section>
    </div>
  );
};
