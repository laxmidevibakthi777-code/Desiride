import React, { useMemo, useState } from 'react';
import { Calendar, Download, FileText, MapPin, Navigation, Phone, Printer, ShieldCheck, Star, User, XCircle } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useRideContext } from '../context/RideContext';
import type { RideRequest } from '../types/ride';
import { getVehicleConfig } from '../utils/rideLogic';
import { VehicleIcon } from './VehicleIcon';
import { downloadReceipt, formatRideDateTime, generateReceiptHtml } from '../utils/receiptGenerator';

export const PastRides: React.FC = () => {
  const { t } = useLanguage();
  const { allRides, userProfile, role, rateRide } = useRideContext();
  const [selectedRideForReceipt, setSelectedRideForReceipt] = useState<RideRequest | null>(null);
  const [draftTagsByRide, setDraftTagsByRide] = useState<Record<string, string[]>>({});

  // Filter completed rides for the current user
  const completedRides = useMemo(() => {
    return allRides.filter((ride) => {
      if (ride.status !== 'completed' && ride.status !== 'cancelled') return false;
      if (!userProfile) return true;
      // Match by riderId or driverId or phone
      if (role === 'driver') {
        return ride.driverId === userProfile.uid || (userProfile.phone && ride.driverPhone === userProfile.phone);
      }
      return (
        ride.riderId === userProfile.uid ||
        (userProfile.phone && ride.riderPhone === userProfile.phone) ||
        !ride.riderId // sample/demo rides
      );
    });
  }, [allRides, userProfile, role]);

  return (
    <div className="space-y-4">
      {/* Header card */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <FileText className="h-5 w-5" />
            </span>
            <div>
              <h1 className="font-display text-xl font-extrabold text-slate-900 sm:text-2xl">
                {t('pastRides')}
              </h1>
              <p className="text-xs text-slate-500">
                {t('rideHistory')} · {completedRides.length} {completedRides.length === 1 ? t('tripLabel') : t('tripsLabel')}
              </p>
            </div>
          </div>
        </div>

        {/* List of completed rides */}
        {completedRides.length === 0 ? (
          <div className="py-12 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <Navigation className="h-6 w-6" />
            </div>
            <h3 className="text-base font-bold text-slate-800">{t('noPastRides')}</h3>
            <p className="mx-auto mt-1 max-w-sm text-xs text-slate-500">
              {t('noPastRidesDesc')}
            </p>
          </div>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {completedRides.map((ride) => {
              const vehicle = getVehicleConfig(ride.vehicleType);
              const formattedDate = formatRideDateTime(ride.createdAt);

              return (
                <article
                  key={ride.id}
                  className="py-4 first:pt-1 last:pb-0 transition hover:bg-slate-50/50 rounded-xl px-2 -mx-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    {/* Vehicle & Date header */}
                    <div className="flex items-center gap-3">
                      <VehicleIcon type={ride.vehicleType} className="h-10 w-13 shrink-0" />
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm font-bold text-slate-900">{vehicle.name}</h4>
                          {ride.status === 'cancelled' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-rose-700 border border-rose-200">
                              <XCircle className="h-3 w-3" />
                              {t('statusCancelled')}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
                              <ShieldCheck className="h-3 w-3" />
                              {t('statusCompleted')}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-slate-500">
                          <Calendar className="h-3 w-3" />
                          <span>{formattedDate}</span>
                          <span>·</span>
                          <span className="font-mono text-[11px]">#{ride.id}</span>
                        </div>
                      </div>
                    </div>

                    {/* Fare Amount */}
                    <div className="text-right">
                      <p className="font-display text-lg font-extrabold text-slate-900 tabular-nums">
                        {ride.soloFareInr && ride.soloFareInr > ride.fareInr && (
                          <span className="mr-1 text-xs font-semibold text-slate-400 line-through">
                            ₹{ride.soloFareInr}
                          </span>
                        )}
                        ₹{ride.fareInr}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
                        {ride.distanceKm.toFixed(1)} km ·{' '}
                        {ride.rideMode === 'shared'
                          ? `${t('sharedShort')} · ${t('savedLabel')} ₹${Math.max(0, (ride.soloFareInr ?? ride.fareInr) - ride.fareInr)}`
                          : t('soloCash')}
                      </p>
                    </div>
                  </div>

                  {/* Route points */}
                  <div className="mt-3.5 space-y-1.5 rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-xs">
                    <div className="flex items-start gap-2">
                      <span className="mt-1 h-2 w-2 rounded-full bg-emerald-600 shrink-0" />
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold uppercase text-slate-400">{t('pickup')}: </span>
                        <span className="font-semibold text-slate-800">{ride.pickupLandmark}</span>
                      </div>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="mt-1 h-2 w-2 rounded-full bg-amber-600 shrink-0" />
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold uppercase text-slate-400">{t('drop')}: </span>
                        <span className="font-semibold text-slate-800">{ride.dropLandmark}</span>
                      </div>
                    </div>
                  </div>

                  {/* Cancellation Reason */}
                  {ride.status === 'cancelled' && ride.cancellationReason && (
                    <p className="mt-2.5 rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800">
                      {ride.cancellationReason}
                    </p>
                  )}

                  {/* Saved Rating & Quick Feedback Tags (or Inline Rater for unrated completed trips) */}
                  {ride.status === 'completed' && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-white px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {ride.rating ? (
                          <span className="inline-flex items-center gap-1 font-bold text-amber-700">
                            <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                            <span>{ride.rating}/5</span>
                          </span>
                        ) : (
                          role === 'rider' && (
                            <span className="font-semibold text-slate-600">{t('rateYourTrip')}:</span>
                          )
                        )}
                        {ride.ratingTags?.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                      {!ride.rating && role === 'rider' && (
                        <div className="flex flex-col items-end gap-1.5">
                          <div className="flex items-center gap-0.5">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                type="button"
                                aria-label={`${t('rateStarsPrefix')} ${star} ${t('starsLabel')}`}
                                onClick={() => void rateRide(ride.id, star, draftTagsByRide[ride.id])}
                                className="flex h-7 w-7 items-center justify-center rounded hover:bg-amber-50"
                              >
                                <Star className="h-4 w-4 text-slate-300 hover:fill-amber-400 hover:text-amber-500" />
                              </button>
                            ))}
                          </div>
                          <div className="flex flex-wrap justify-end gap-1">
                            {[t('tagPolite'), t('tagOnTime'), t('tagClean')].map((tag) => {
                              const curr = draftTagsByRide[ride.id] ?? [];
                              const active = curr.includes(tag);
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() =>
                                    setDraftTagsByRide((prev) => ({
                                      ...prev,
                                      [ride.id]: active
                                        ? curr.filter((x) => x !== tag)
                                        : [...curr, tag],
                                    }))
                                  }
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${
                                    active
                                      ? 'border-emerald-700 bg-emerald-700 text-white'
                                      : 'border-slate-200 bg-slate-50 text-slate-600'
                                  }`}
                                >
                                  {tag}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Driver and Download Action */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <User className="h-3.5 w-3.5 text-slate-400" />
                      <span className="font-medium">
                        {ride.driverName ? `${t('driverWord')}: ${ride.driverName}` : t('partnerDriver')}
                      </span>
                      {ride.driverPhone && (
                        <a
                          href={`tel:${ride.driverPhone}`}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline"
                        >
                          <Phone className="h-3 w-3" />
                          <span>{ride.driverPhone}</span>
                        </a>
                      )}
                    </div>

                    {ride.status === 'completed' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedRideForReceipt(ride)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
                        >
                          <FileText className="h-3.5 w-3.5 text-slate-600" />
                          <span>{t('viewReceipt')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadReceipt(ride)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-slate-800"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>{t('downloadReceipt')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal Preview for Receipt */}
      {selectedRideForReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl dark:bg-zinc-900 dark:text-zinc-100 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-emerald-600" />
                <h3 className="text-base font-bold">{t('receiptTitle')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRideForReceipt(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            {/* Embedded Receipt HTML iframe for pristine preview */}
            <div className="mt-3 flex-1 overflow-hidden rounded-xl border border-slate-200">
              <iframe
                title="Fare Receipt Preview"
                srcDoc={generateReceiptHtml(selectedRideForReceipt)}
                className="h-96 w-full border-none"
              />
            </div>

            <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => {
                  const printFrame = window.open('', '_blank');
                  if (printFrame) {
                    printFrame.document.write(generateReceiptHtml(selectedRideForReceipt));
                    printFrame.document.close();
                    printFrame.print();
                  } else {
                    downloadReceipt(selectedRideForReceipt);
                  }
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
              >
                <Printer className="h-4 w-4" />
                <span>{t('printReceipt')}</span>
              </button>

              <button
                type="button"
                onClick={() => downloadReceipt(selectedRideForReceipt)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
              >
                <Download className="h-4 w-4" />
                <span>{t('downloadReceipt')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
