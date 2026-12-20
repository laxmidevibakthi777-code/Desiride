import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  LogOut,
  ShieldAlert,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useRideContext } from '../context/RideContext';
import type { AppRole } from '../types/ride';
import {
  changeAccountPassword,
  fetchDesiShieldAccount,
  linkPhoneToGoogleAccount,
  registerDevicePasskey,
  registerWithPassword,
  removeDevicePasskey,
} from '../utils/desiShieldClient';
import type { DesiShieldAccountSummary } from '../utils/desiShieldClient';
import { runBackgroundDeviceSimBind } from '../utils/deviceBindingClient';
import { verifyIndianMobileNumber } from '../utils/mobileVerifier';
import { sanitizeIndianPhoneInput } from '../utils/phoneVerification';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({ isOpen, onClose }) => {
  const { language, t } = useLanguage();
  const {
    userProfile,
    authUser,
    isLiveFirebase,
    isEmbeddedIframe,
    actionError,
    clearActionError,
    getFirebaseIdToken,
    applyDesiShieldVerification,
    updateProfile,
    setRole,
    signOutUser,
  } = useRideContext();

  const [name, setName] = useState(userProfile?.name || '');
  const [phone, setPhone] = useState(userProfile?.phone || '');
  const [defaultRole, setDefaultRole] = useState<AppRole>(userProfile?.role || 'rider');
  const [vehicleNumber, setVehicleNumber] = useState(userProfile?.vehicleNumber || '');
  const [upiId, setUpiId] = useState(userProfile?.upiId || '');
  const [saving, setSaving] = useState(false);
  const [secBusy, setSecBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const [secMessage, setSecMessage] = useState('');

  const [dsAccount, setDsAccount] = useState<DesiShieldAccountSummary | null>(null);
  const [showPwForm, setShowPwForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  useEffect(() => {
    if (!isOpen || !userProfile) return;
    setName(userProfile.name || '');
    setPhone(userProfile.phone || '');
    setDefaultRole(userProfile.role || 'rider');
    setVehicleNumber(userProfile.vehicleNumber || '');
    setUpiId(userProfile.upiId || '');
    setLocalError('');
    setSecMessage('');
    setShowPwForm(false);
    setCurrentPassword('');
    setNewPassword('');
    clearActionError();

    void (async () => {
      const idToken = await getFirebaseIdToken();
      let acc = await fetchDesiShieldAccount(idToken);
      const cleanDigits = sanitizeIndianPhoneInput(userProfile.phone || '');
      if (cleanDigits.length === 10 && (!acc || !acc.deviceBound)) {
        const bound = await runBackgroundDeviceSimBind({
          phone: cleanDigits,
          name: userProfile.name,
          role: userProfile.role,
          bearerOverride: idToken,
        });
        if (bound) {
          acc = bound;
          if (bound.tier >= 2 && !userProfile.phoneVerified) {
            await applyDesiShieldVerification(
              bound,
              bound.simConfirmed ? 'reverse_sim' : 'device_bind'
            );
          }
        }
      }
      setDsAccount(acc);
    })();
  }, [isOpen, userProfile?.uid]);

  const phoneReport = useMemo(() => verifyIndianMobileNumber(phone), [phone]);

  if (!isOpen || !userProfile) return null;

  const currentTier = dsAccount?.tier ?? userProfile.trustTier ?? (phoneReport.isValidForUse ? 1 : 0);
  const hasPasskeyOrPw = Boolean(
    dsAccount?.passkeyCount ||
      dsAccount?.hasPassword ||
      userProfile.verificationMethod === 'passkey' ||
      userProfile.verificationMethod === 'password'
  );
  const tierLabel =
    currentTier === 3
      ? t('tier3Badge')
      : currentTier === 2
        ? hasPasskeyOrPw
          ? t('tier2Badge')
          : t('tier2DeviceBadge')
        : currentTier === 1
          ? t('tier1Badge')
          : t('tier0Badge');

  const tierTextStyle =
    currentTier === 3
      ? 'text-emerald-700'
      : currentTier === 2
        ? 'text-sky-700'
        : currentTier === 1
          ? 'text-amber-700'
          : 'text-slate-500';

  const handleAddPasskey = async () => {
    setLocalError('');
    setSecMessage('');
    if (!phoneReport.isValidForUse) {
      setLocalError(phoneReport.summaryMessage[language]);
      return;
    }
    setSecBusy(true);
    try {
      const idToken = await getFirebaseIdToken();
      const res = await registerDevicePasskey({
        phone: phoneReport.digits10,
        name: name.trim() || userProfile.name,
        role: defaultRole,
        bearerOverride: idToken,
      });
      setDsAccount(res.account);
      await applyDesiShieldVerification(res.account, 'passkey');
      setSecMessage(t('tier2Badge'));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Passkey registration failed.');
    } finally {
      setSecBusy(false);
    }
  };

  const handleRemovePasskey = async (credentialId: string) => {
    setSecBusy(true);
    setLocalError('');
    try {
      const idToken = await getFirebaseIdToken();
      const updated = await removeDevicePasskey(credentialId, idToken);
      setDsAccount(updated);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not remove Passkey.');
    } finally {
      setSecBusy(false);
    }
  };

  const handleSavePassword = async () => {
    setLocalError('');
    setSecMessage('');
    if (!phoneReport.isValidForUse) {
      setLocalError(phoneReport.summaryMessage[language]);
      return;
    }
    if (newPassword.length < 6) {
      setLocalError(t('passwordPlaceholder'));
      return;
    }
    setSecBusy(true);
    try {
      const idToken = await getFirebaseIdToken();
      const res = dsAccount?.hasPassword
        ? await changeAccountPassword({
            phone: phoneReport.digits10,
            currentPassword,
            newPassword,
            bearerOverride: idToken,
          })
        : await registerWithPassword({
            phone: phoneReport.digits10,
            password: newPassword,
            name: name.trim() || userProfile.name,
            role: defaultRole,
            idToken,
          });
      setDsAccount(res.account);
      await applyDesiShieldVerification(res.account, 'password');
      setCurrentPassword('');
      setNewPassword('');
      setShowPwForm(false);
      setSecMessage(t('tier2Badge'));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Password update failed.');
    } finally {
      setSecBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (phone.trim().length > 0 && !phoneReport.isValidForUse) {
      setLocalError(phoneReport.summaryMessage[language]);
      return;
    }
    setLocalError('');
    setSaving(true);
    try {
      if (phoneReport.isValidForUse) {
        const idToken = await getFirebaseIdToken();
        if (idToken) {
          const linked = await linkPhoneToGoogleAccount({
            idToken,
            phone: phoneReport.digits10,
            name: name.trim() || userProfile.name,
            role: defaultRole,
          }).catch(() => null);
          if (linked) {
            setDsAccount(linked.account);
          }
        }
      }
      await updateProfile({
        name,
        phone: phoneReport.isValidForUse ? phoneReport.digits10 : phone,
        role: defaultRole,
        vehicleNumber: defaultRole === 'driver' ? vehicleNumber : undefined,
        upiId: defaultRole === 'driver' ? upiId : undefined,
      });
      setRole(defaultRole);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
    >
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
              <User className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="profile-modal-title" className="font-display text-lg font-extrabold text-slate-900">
                {t('profileSettings')}
              </h2>
              <p className="text-xs text-slate-500">
                {userProfile.phone
                  ? `+91 ${userProfile.phone}`
                  : authUser?.phoneNumber
                    ? `+91 ${authUser.phoneNumber}`
                    : authUser?.email || ''}{' '}
                · <span className={`font-bold ${tierTextStyle}`}>{tierLabel}</span>
                {phoneReport.isValidForUse ? ` · ${phoneReport.trustScore}/100` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-4 space-y-3.5">
          <div>
            <p className="block text-xs font-bold text-slate-700">{t('defaultRoleOpenLabel')}</p>
            <div className="mt-1.5 grid grid-cols-2 gap-2" role="radiogroup">
              <button
                type="button"
                role="radio"
                aria-checked={defaultRole === 'rider'}
                onClick={() => setDefaultRole('rider')}
                className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold transition ${
                  defaultRole === 'rider'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                }`}
              >
                {t('riderPassenger')}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={defaultRole === 'driver'}
                onClick={() => setDefaultRole('driver')}
                className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold transition ${
                  defaultRole === 'driver'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                }`}
              >
                {t('driverChalak')}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="profile-name" className="block text-xs font-bold text-slate-700">
              {t('fullNameLabel')}
            </label>
            <input
              id="profile-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('namePlaceholder')}
              className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="profile-phone" className="block text-xs font-bold text-slate-700">
                {t('callingMobileLabel')}
              </label>
              {(userProfile.phoneVerified && phoneReport.digits10 === userProfile.phone) ||
              (dsAccount && dsAccount.tier >= 2 && dsAccount.phoneE164 === phoneReport.e164) ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('verifiedBadgeLabel')}</span>
                </span>
              ) : phoneReport.isValidForUse || phone.length > 0 ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('unverifiedBadgeLabel')}</span>
                </span>
              ) : null}
            </div>

            <div className="mt-1.5 flex items-center overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-slate-900 focus-within:ring-2 focus-within:ring-slate-900/15">
              <span className="border-r border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-xs font-bold text-slate-700">
                +91
              </span>
              <input
                id="profile-phone"
                type="tel"
                inputMode="numeric"
                maxLength={16}
                value={phone}
                onChange={(e) => {
                  setPhone(sanitizeIndianPhoneInput(e.target.value));
                  setLocalError('');
                  setSecMessage('');
                }}
                placeholder="9835241768"
                className="min-h-[46px] w-full px-3.5 py-2 font-mono text-sm font-semibold tabular-nums text-slate-900 focus:outline-none"
              />
            </div>

            {phone.length > 0 && (
              <p
                className={`mt-1.5 text-xs font-semibold ${
                  phoneReport.verdict === 'valid'
                    ? 'text-emerald-700'
                    : phoneReport.verdict === 'caution'
                      ? 'text-amber-700'
                      : 'text-rose-700'
                }`}
              >
                {phoneReport.isValidForUse && phoneReport.telecom
                  ? `${phoneReport.telecom.operator} · ${phoneReport.telecom.circle}`
                  : phoneReport.summaryMessage[language]}
              </p>
            )}
          </div>

          {/* Security Controls: Passkey & Password */}
          <div className="space-y-2.5 border-t border-slate-100 pt-3.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-700">{t('deviceSecurityTitle')}</p>
              {secMessage && (
                <span className="text-xs font-bold text-emerald-700">{secMessage}</span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => void handleAddPasskey()}
                disabled={secBusy || !phoneReport.isValidForUse || isEmbeddedIframe}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-[11px] font-extrabold text-sky-900 hover:bg-sky-100 disabled:opacity-50"
              >
                <Fingerprint className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('authTabPasskey')}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPwForm((prev) => !prev)}
                disabled={secBusy || !phoneReport.isValidForUse}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-[11px] font-extrabold text-slate-900 hover:bg-slate-50 disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{dsAccount?.hasPassword ? t('updatePasswordBtn') : t('setPasswordBtn')}</span>
              </button>
            </div>

            {isEmbeddedIframe && (
              <p className="text-[11px] text-amber-800">{t('passkeyIframeNotice')}</p>
            )}

            {showPwForm && (
              <div className="space-y-2 pt-1">
                {dsAccount?.hasPassword && (
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder={t('currentPasswordLabel')}
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                )}
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={t('newPasswordLabel')}
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSavePassword()}
                  disabled={secBusy || newPassword.length < 6}
                  className="min-h-[38px] w-full rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-55"
                >
                  {t('setPasswordBtn')}
                </button>
              </div>
            )}

            {dsAccount && dsAccount.passkeys.length > 0 && (
              <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
                {dsAccount.passkeys.map((pk) => (
                  <div
                    key={pk.id}
                    className="flex items-center justify-between gap-2 py-1.5 text-[11px]"
                  >
                    <span className="truncate font-semibold text-slate-700">{pk.label}</span>
                    <button
                      type="button"
                      onClick={() => void handleRemovePasskey(pk.id)}
                      aria-label={t('removeBtn')}
                      className="inline-flex shrink-0 items-center gap-1 font-bold text-rose-700 hover:underline"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>{t('removeBtn')}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {defaultRole === 'driver' && (
            <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
              <div>
                <label htmlFor="profile-vehicle-no" className="block text-xs font-bold text-slate-700">
                  {t('vehicleNumberLabel')}
                </label>
                <input
                  id="profile-vehicle-no"
                  type="text"
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                  placeholder="BR-32-AB-1234"
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs font-bold uppercase text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
              <div>
                <label htmlFor="profile-upi-id" className="block text-xs font-bold text-slate-700">
                  {t('upiIdLabel')}
                </label>
                <input
                  id="profile-upi-id"
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value.trim())}
                  placeholder="ramesh@upi"
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
            </div>
          )}

          {(localError || actionError) && (
            <p
              role="alert"
              className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{localError || actionError}</span>
            </p>
          )}

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[46px] flex-1 rounded-xl bg-slate-900 px-4 py-2 text-sm font-extrabold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {saving ? t('saving') : t('save')}
            </button>
          </div>
        </form>

        <div className="mt-4 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={async () => {
              onClose();
              await signOutUser();
            }}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{t('signOut')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
