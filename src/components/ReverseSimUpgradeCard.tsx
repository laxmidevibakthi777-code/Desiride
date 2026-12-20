import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import {
  cancelReverseSimProof,
  pollReverseSimProof,
  setDesiShieldSessionToken,
  startReverseSimProof,
} from '../utils/desiShieldClient';
import type {
  DesiShieldAccountSummary,
  ReverseProofStartResponse,
} from '../utils/desiShieldClient';

interface ReverseSimUpgradeCardProps {
  phone: string;
  isValidPhone: boolean;
  purpose?: 'login' | 'profile_verify';
  alreadyConfirmed?: boolean;
  onConfirmed?: (account: DesiShieldAccountSummary | undefined, proofToken?: string) => void;
}

const PENDING_STORAGE_PREFIX = 'desishield_pending_sim_v1_';

function loadPendingChallenge(phone: string): ReverseProofStartResponse | null {
  if (typeof window === 'undefined' || !phone) return null;
  try {
    const raw = window.sessionStorage.getItem(`${PENDING_STORAGE_PREFIX}${phone}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ReverseProofStartResponse;
    if (!parsed?.challengeId || Date.now() > Number(parsed.expiresAt || 0)) {
      window.sessionStorage.removeItem(`${PENDING_STORAGE_PREFIX}${phone}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function savePendingChallenge(phone: string, ch: ReverseProofStartResponse | null) {
  if (typeof window === 'undefined' || !phone) return;
  try {
    const key = `${PENDING_STORAGE_PREFIX}${phone}`;
    if (!ch) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(ch));
    }
  } catch {
    // ignore storage restriction
  }
}

export const ReverseSimUpgradeCard: React.FC<ReverseSimUpgradeCardProps> = ({
  phone,
  isValidPhone,
  purpose = 'profile_verify',
  alreadyConfirmed = false,
  onConfirmed,
}) => {
  const { language, t } = useLanguage();
  const [challenge, setChallenge] = useState<ReverseProofStartResponse | null>(() =>
    alreadyConfirmed ? null : loadPendingChallenge(phone)
  );
  const [status, setStatus] = useState<
    'idle' | 'pending' | 'verified' | 'rejected' | 'expired'
  >(() => {
    if (alreadyConfirmed) return 'verified';
    return loadPendingChallenge(phone) ? 'pending' : 'idle';
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (alreadyConfirmed) {
      setStatus('verified');
      savePendingChallenge(phone, null);
      return;
    }
    const saved = loadPendingChallenge(phone);
    if (saved) {
      setChallenge(saved);
      setStatus('pending');
    } else {
      setChallenge(null);
      setStatus('idle');
    }
  }, [alreadyConfirmed, phone]);

  const checkStatusOnce = async (challengeId: string) => {
    const res = await pollReverseSimProof(challengeId);
    if (res.status === 'verified') {
      if (res.proofToken) {
        setDesiShieldSessionToken(res.proofToken);
      }
      savePendingChallenge(phone, null);
      setStatus('verified');
      onConfirmed?.(res.account, res.proofToken);
    } else if (res.status === 'rejected') {
      savePendingChallenge(phone, null);
      setStatus('rejected');
      setError(res.rejectReason || t('simProofRejectedText'));
    } else if (res.status === 'expired') {
      savePendingChallenge(phone, null);
      setStatus('expired');
    }
  };

  useEffect(() => {
    if (!challenge || status !== 'pending') return;
    void checkStatusOnce(challenge.challengeId).catch(() => undefined);
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    const poll = window.setInterval(() => {
      void checkStatusOnce(challenge.challengeId).catch(() => undefined);
    }, 3000);

    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [challenge?.challengeId, status]);

  const handleStart = async () => {
    if (!isValidPhone) {
      setError(t('verifyMobileFirstError'));
      return;
    }
    setError('');
    setLoading(true);
    try {
      const started = await startReverseSimProof({ phone, purpose });
      savePendingChallenge(phone, started);
      setChallenge(started);
      setStatus('pending');
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start verification.');
    } finally {
      setLoading(false);
    }
  };

  const handleCheckNow = async () => {
    if (!challenge) return;
    setCheckingNow(true);
    setError('');
    try {
      await checkStatusOnce(challenge.challengeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status check failed.');
    } finally {
      setCheckingNow(false);
    }
  };

  const handleCancel = async () => {
    if (challenge) {
      await cancelReverseSimProof(challenge.challengeId);
    }
    savePendingChallenge(phone, null);
    setChallenge(null);
    setStatus('idle');
    setError('');
  };

  const handleCopyCode = async () => {
    if (!challenge) return;
    try {
      await navigator.clipboard.writeText(challenge.messageText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const secsLeft = challenge
    ? Math.max(0, Math.ceil((challenge.expiresAt - nowMs) / 1000))
    : 0;
  const mins = Math.floor(secsLeft / 60);
  const secs = String(secsLeft % 60).padStart(2, '0');

  if (status === 'verified') {
    return (
      <div className="flex items-center gap-2 border-t border-slate-100 pt-3 text-xs font-bold text-emerald-700">
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('simProofVerifiedText')}</span>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 border-t border-slate-100 pt-3">
      {status === 'idle' || status === 'expired' || status === 'rejected' ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>{t('simUpgradeTitle')}</span>
            </span>
          </div>
          {status === 'expired' && (
            <p className="text-xs font-semibold text-amber-800">{t('simProofExpiredText')}</p>
          )}
          {error && (
            <p role="alert" className="flex items-center gap-1.5 text-xs font-bold text-rose-700">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
          <button
            type="button"
            onClick={handleStart}
            disabled={loading || !isValidPhone}
            className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-extrabold text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-55"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>{loading ? t('checkingLabel') : t('startSimProofBtn')}</span>
          </button>
        </>
      ) : challenge ? (
        <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900">{challenge.maskedPhone}</span>
            <span className="inline-flex items-center gap-1 font-mono font-bold tabular-nums text-slate-700">
              <Clock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              {mins}:{secs}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
            <code className="font-mono text-xs font-extrabold text-amber-950">
              {challenge.messageText}
            </code>
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-bold text-amber-950 hover:bg-amber-100"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? t('copiedLabel') : t('copyCodeBtn')}</span>
            </button>
          </div>

          {challenge.dispatchConfigured ? (
            <div className="grid grid-cols-2 gap-2">
              {challenge.smsUri && (
                <a
                  href={challenge.smsUri}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
                >
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('sendViaSmsBtn')}</span>
                </a>
              )}
              {challenge.whatsappUri && (
                <a
                  href={challenge.whatsappUri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('sendViaWhatsappBtn')}</span>
                </a>
              )}
            </div>
          ) : (
            <p className="text-[11px] font-medium text-amber-900">{t('simNotConfiguredNote')}</p>
          )}

          {error && (
            <p role="alert" className="text-[11px] font-bold text-rose-700">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-slate-600">
            <span className="font-semibold">{t('waitingDispatchMatch')}</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={checkingNow}
                onClick={() => void handleCheckNow()}
                className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${checkingNow ? 'animate-spin' : ''}`} />
                <span>{language === 'hi' ? 'जाँचें' : 'Check Now'}</span>
              </button>
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-1 font-bold text-rose-700 hover:underline"
              >
                <X className="h-3 w-3" />
                <span>{t('cancelProofBtn')}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
