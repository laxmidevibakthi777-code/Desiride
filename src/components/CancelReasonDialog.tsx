import React, { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { AppRole } from '../types/ride';

interface CancelReasonDialogProps {
  open: boolean;
  role: AppRole;
  isBusy?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

export const CancelReasonDialog: React.FC<CancelReasonDialogProps> = ({
  open,
  role,
  isBusy = false,
  onConfirm,
  onClose,
}) => {
  const { t } = useLanguage();
  const reasons =
    role === 'rider'
      ? [
          t('reasonWaitLong'),
          t('reasonChangePlan'),
          t('reasonWrongPickup'),
          t('reasonDriverTooFar'),
          t('reasonOther'),
        ]
      : [
          t('reasonVehicleIssue'),
          t('reasonTrafficBlocked'),
          t('reasonWrongPickup'),
          t('reasonOther'),
        ];

  const [selected, setSelected] = useState<string>(reasons[0]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('cancelReasonTitle')}
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-3 sm:items-center"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
            <h2 className="font-display text-base font-extrabold text-slate-900">
              {t('cancelReasonTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {role === 'driver' && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
            {t('cancelDriverReassignHint')}
          </p>
        )}

        <div className="mt-3 space-y-2" role="radiogroup" aria-label={t('cancelReasonTitle')}>
          {reasons.map((reason) => {
            const active = selected === reason;
            return (
              <button
                key={reason}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSelected(reason)}
                className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3.5 py-2 text-left text-sm font-bold transition ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                }`}
              >
                <span>{reason}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50"
          >
            {t('close')}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onConfirm(selected)}
            className="min-h-[44px] rounded-xl bg-rose-600 px-4 py-2 text-sm font-extrabold text-white hover:bg-rose-700 disabled:opacity-60"
          >
            {role === 'driver' ? t('reassignRide') : t('confirmCancel')}
          </button>
        </div>
      </div>
    </div>
  );
};
