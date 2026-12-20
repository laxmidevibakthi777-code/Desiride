import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, ExternalLink, QrCode } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { RideRequest } from '../types/ride';
import { downloadReceipt } from '../utils/receiptGenerator';
import { buildUpiPaymentUri, resolveDriverUpiId } from '../utils/tripSafety';

interface UpiQrReceiptCardProps {
  ride: RideRequest;
  compact?: boolean;
}

export const UpiQrReceiptCard: React.FC<UpiQrReceiptCardProps> = ({
  ride,
  compact = false,
}) => {
  const { t } = useLanguage();
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedUpi, setCopiedUpi] = useState(false);

  const upiId = resolveDriverUpiId(ride);
  const payeeName = ride.driverName || 'DesiRide Driver';
  const upiUri = buildUpiPaymentUri({
    upiId,
    payeeName,
    amountInr: ride.fareInr,
    rideId: ride.id,
  });

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(upiUri, {
      width: 192,
      margin: 1,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrDataUrl(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrDataUrl('');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [upiUri]);

  const handleCopyUpi = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(upiId);
      }
      setCopiedUpi(true);
      window.setTimeout(() => setCopiedUpi(false), 2000);
    } catch {
      setCopiedUpi(false);
    }
  };

  return (
    <section
      aria-label="UPI QR payment and trip receipt"
      className="rounded-2xl border border-slate-200/90 bg-slate-50/70 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
        <div className="flex items-center gap-2">
          <QrCode className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <h3 className="text-sm font-extrabold text-slate-900">
            {t('upiCardTitle')}
          </h3>
        </div>
        <span className="font-mono text-sm font-extrabold text-slate-900 tabular-nums">
          ₹{ride.fareInr} · #{ride.id}
        </span>
      </div>

      <div className="mt-3.5 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        {/* Scannable UPI QR Code Frame */}
        <div className="flex shrink-0 flex-col items-center rounded-xl border border-slate-200 bg-white p-2.5">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`UPI QR code to pay ₹${ride.fareInr} to ${payeeName}`}
              referrerPolicy="no-referrer"
              className={compact ? 'h-28 w-28 rounded' : 'h-36 w-36 rounded'}
            />
          ) : (
            <div
              className={`${
                compact ? 'h-28 w-28' : 'h-36 w-36'
              } flex items-center justify-center rounded bg-slate-100 text-xs font-semibold text-slate-500`}
            >
              {t('qrLoading')}
            </div>
          )}
          <span className="mt-1.5 text-[10px] font-bold text-slate-600">
            {t('scanWithUpi')}
          </span>
        </div>

        {/* Payment Details + Action Controls */}
        <div className="w-full min-w-0 flex-1 space-y-2.5">
          <div>
            <p className="text-xs font-semibold text-slate-500">{t('payToDriver')}</p>
            <p className="text-sm font-bold text-slate-900">
              {payeeName}
              {ride.vehicleNumber ? ` · ${ride.vehicleNumber}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-500">{t('driverUpiId')}</p>
              <p className="truncate font-mono text-xs font-bold text-slate-900">{upiId}</p>
            </div>
            <button
              type="button"
              onClick={handleCopyUpi}
              aria-label={`Copy UPI ID ${upiId}`}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
            >
              {copiedUpi ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>{t('copiedLabel')}</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                  <span>{t('copyLabel')}</span>
                </>
              )}
            </button>
          </div>

          {ride.soloFareInr && ride.soloFareInr > ride.fareInr && (
            <p className="font-mono text-xs font-bold text-emerald-800 tabular-nums">
              {t('soloShort')} ₹{ride.soloFareInr} · {t('sharedShort')} −{ride.poolDiscountPct ?? 25}% ({t('savedLabel')} ₹
              {ride.soloFareInr - ride.fareInr})
            </p>
          )}

          <p className="text-xs text-slate-600">
            {t('payCashOrUpiHint')}
          </p>

          <div className="flex flex-wrap gap-2 pt-1">
            <a
              href={upiUri}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-extrabold text-white transition hover:bg-emerald-800 whitespace-nowrap"
            >
              <span>{t('payViaUpiApp')} · ₹{ride.fareInr}</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>

            <button
              type="button"
              onClick={() => downloadReceipt(ride)}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-900 transition hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('downloadReceipt')}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
