import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Compass,
  KeyRound,
  Loader2,
  LocateFixed,
  MapPin,
  MessageCircle,
  Phone,
  QrCode,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { CONFIG } from '../config.js';
import { useLanguage } from '../context/LanguageContext';
import { useRideContext } from '../context/RideContext';
import type { Coordinates, RideMode, VehicleConfig, VehicleId } from '../types/ride';
import {
  fetchRoadDistanceKm,
  prefetchTownPlaces,
  reverseGeocodeCoords,
  searchLandmarks,
  type LandmarkSuggestion,
} from '../utils/mapplsService';
import {
  buildWhatsAppBookingUrl,
  calculateAllFares,
  calculateApproxRoadDistanceKm,
  calculateDistanceKm,
  getVehicleConfig,
} from '../utils/rideLogic';
import {
  buildShareTripWhatsAppUrl,
  buildSosEmergencyWhatsAppUrl,
  canUserBookRide,
} from '../utils/tripSafety';
import {
  calculateSharedFare,
  getVehicleMaxSeats,
  isPoolCapableVehicle,
  SHARED_DISCOUNT_PCT,
} from '../utils/multiRideEngine';
import { ActiveRiderMap } from './ActiveRiderMap';
import { CancelReasonDialog } from './CancelReasonDialog';
import { MapPreview } from './MapPreview';
import { QuickChatStrip } from './QuickChatStrip';
import { UpiQrReceiptCard } from './UpiQrReceiptCard';
import { VehicleIcon } from './VehicleIcon';

type GpsState = 'idle' | 'locating' | 'captured' | 'denied';

interface RiderFlowProps {
  onOpenAccount?: () => void;
}

export const RiderFlow: React.FC<RiderFlowProps> = ({ onOpenAccount }) => {
  const { t } = useLanguage();
  const {
    userProfile,
    activeRiderRide,
    coPassengerSummary,
    poolRidesForRider,
    bookRide,
    riderCancelRide,
    clearCompletedRiderRide,
    rateRide,
    sendQuickMessage,
    savedRoutePaths,
    saveRoutePath,
    actionError,
    clearActionError,
    isBusy,
    fareSettings,
  } = useRideContext();

  const [sosExpanded, setSosExpanded] = useState(false);
  const [showUpiQrInRide, setShowUpiQrInRide] = useState(false);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [selectedRatingTags, setSelectedRatingTags] = useState<string[]>([]);
  const [showCancelDialog, setShowCancelDialog] = useState(false);

  const [step, setStep] = useState<1 | 2>(1);
  const [pickupLandmark, setPickupLandmark] = useState('');
  const [dropLandmark, setDropLandmark] = useState('');
  const [pickupCoords, setPickupCoords] = useState<Coordinates | null>(null);
  const [dropCoords, setDropCoords] = useState<Coordinates | null>(null);
  const [activePinTarget, setActivePinTarget] = useState<'pickup' | 'drop'>('drop');

  // Debounced landmark search suggestions (350ms debounce for snappy typeahead)
  const [focusedField, setFocusedField] = useState<'pickup' | 'drop' | null>(null);
  const [pickupSuggestions, setPickupSuggestions] = useState<LandmarkSuggestion[]>([]);
  const [dropSuggestions, setDropSuggestions] = useState<LandmarkSuggestion[]>([]);
  const [isSearchingSuggestions, setIsSearchingSuggestions] = useState<'pickup' | 'drop' | null>(null);

  // Road distance computed ONCE when user taps "Check Fare / Continue"
  const [checkedDistanceKm, setCheckedDistanceKm] = useState<number | null>(null);
  const [isApproxDistance, setIsApproxDistance] = useState(true);
  const [isCheckingFare, setIsCheckingFare] = useState(false);

  const [gpsState, setGpsState] = useState<GpsState>('idle');
  const [gpsMessage, setGpsMessage] = useState('');
  const [formError, setFormError] = useState('');
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleId>('auto');
  const [rideMode, setRideMode] = useState<RideMode>('solo');

  const currentStep = activeRiderRide ? 3 : step;

  const findLandmarkCoords = (landmarkName: string, refPoint?: Coordinates): Coordinates | null => {
    const clean = landmarkName.trim().toLowerCase();
    const match = CONFIG.POPULAR_LANDMARKS.find(
      (item) => item.name.toLowerCase() === clean
    );
    if (!match) return null;
    if (refPoint) {
      const dist = calculateDistanceKm(refPoint, { lat: match.lat, lng: match.lng });
      if (dist > 35) return null; // Distant city landmark, ignore for local town
    }
    return { lat: match.lat, lng: match.lng };
  };

  const resolvedPickupCoords: Coordinates = useMemo(() => {
    if (pickupCoords) return pickupCoords;
    const defaultCenter = fareSettings?.townCenterLat && fareSettings?.townCenterLng
      ? { lat: fareSettings.townCenterLat, lng: fareSettings.townCenterLng }
      : CONFIG.TOWN_DEFAULT_CENTER;
    return findLandmarkCoords(pickupLandmark, defaultCenter) ?? defaultCenter;
  }, [pickupCoords, pickupLandmark, fareSettings]);

  const resolvedDropCoords: Coordinates | null = useMemo(() => {
    if (dropCoords) return dropCoords;
    if (dropLandmark.trim()) {
      const known = findLandmarkCoords(dropLandmark, resolvedPickupCoords);
      if (known) return known;
    }
    return null;
  }, [dropCoords, dropLandmark, resolvedPickupCoords]);

  // Warm up local town map POI index (stations, hospitals, chowks, markets) silently
  useEffect(() => {
    void prefetchTownPlaces(resolvedPickupCoords);
  }, [resolvedPickupCoords]);

  // 350ms debounced pickup landmark search (9-10 local-first results)
  useEffect(() => {
    if (focusedField !== 'pickup') return;
    const controller = new AbortController();
    const delay = pickupLandmark.trim().length < 2 ? 80 : 350;
    setIsSearchingSuggestions('pickup');
    const timer = window.setTimeout(async () => {
      try {
        const results = await searchLandmarks(
          pickupLandmark,
          resolvedPickupCoords,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setPickupSuggestions(results);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearchingSuggestions((prev) => (prev === 'pickup' ? null : prev));
        }
      }
    }, delay);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [pickupLandmark, focusedField, resolvedPickupCoords]);

  // 350ms debounced drop landmark search (9-10 local-first results)
  useEffect(() => {
    if (focusedField !== 'drop') return;
    const controller = new AbortController();
    const delay = dropLandmark.trim().length < 2 ? 80 : 350;
    setIsSearchingSuggestions('drop');
    const timer = window.setTimeout(async () => {
      try {
        const results = await searchLandmarks(
          dropLandmark,
          resolvedPickupCoords,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setDropSuggestions(results);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearchingSuggestions((prev) => (prev === 'drop' ? null : prev));
        }
      }
    }, delay);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [dropLandmark, focusedField, resolvedPickupCoords]);

  // Fully automated GPS location acquisition on load without requiring manual click
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsState('denied');
      return;
    }
    let cancelled = false;
    setGpsState('locating');

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (cancelled) return;
        const coords: Coordinates = {
          lat: Number(position.coords.latitude.toFixed(5)),
          lng: Number(position.coords.longitude.toFixed(5)),
        };
        setPickupCoords(coords);
        setGpsState('captured');
        setGpsMessage('GPS location captured');
        if (!pickupLandmark.trim()) {
          setPickupLandmark('My Current Location');
          void reverseGeocodeCoords(coords).then((label) => {
            if (!cancelled && label) {
              setPickupLandmark(label);
            }
          });
        }
      },
      () => {
        if (cancelled) return;
        setGpsState('denied');
      },
      {
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 60000,
      }
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUseCurrentLocation = () => {
    setFormError('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsState('denied');
      setGpsMessage(t('gpsUnavailableError'));
      return;
    }

    setGpsState('locating');
    setGpsMessage(t('locating'));

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coords: Coordinates = {
          lat: Number(position.coords.latitude.toFixed(5)),
          lng: Number(position.coords.longitude.toFixed(5)),
        };
        setPickupCoords(coords);
        setGpsState('captured');
        setGpsMessage(t('autoGpsActive'));
        if (!pickupLandmark.trim()) {
          setPickupLandmark('My Current Location');
          void reverseGeocodeCoords(coords).then((label) => {
            if (label) {
              setPickupLandmark((prev) => (prev === 'My Current Location' ? label : prev));
            }
          });
        }
      },
      (error) => {
        setGpsState('denied');
        if (error.code === error.PERMISSION_DENIED) {
          setGpsMessage(t('gpsPermissionDeniedError'));
        } else {
          setGpsMessage(t('gpsWeakSignalError'));
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 60000,
      }
    );
  };

  const effectiveDistanceKm = useMemo(() => {
    if (checkedDistanceKm !== null) return checkedDistanceKm;
    if (!resolvedDropCoords) return 2.0;
    return calculateApproxRoadDistanceKm(resolvedPickupCoords, resolvedDropCoords);
  }, [checkedDistanceKm, resolvedPickupCoords, resolvedDropCoords]);

  const fareEstimates = useMemo(
    () => calculateAllFares(effectiveDistanceKm, fareSettings),
    [effectiveDistanceKm, fareSettings]
  );

  const sharedEstimates = useMemo(() => {
    const map: Record<VehicleId, ReturnType<typeof calculateSharedFare>> = {
      bike: calculateSharedFare('bike', effectiveDistanceKm, fareSettings),
      erickshaw: calculateSharedFare('erickshaw', effectiveDistanceKm, fareSettings),
      auto: calculateSharedFare('auto', effectiveDistanceKm, fareSettings),
    };
    return map;
  }, [effectiveDistanceKm, fareSettings]);

  const effectiveRideMode: RideMode =
    isPoolCapableVehicle(selectedVehicle) && rideMode === 'shared' ? 'shared' : 'solo';

  const selectedFare =
    effectiveRideMode === 'shared'
      ? sharedEstimates[selectedVehicle]
      : fareEstimates.find((item) => item.vehicleId === selectedVehicle) ?? fareEstimates[0];

  // Calculates road distance ONCE when user taps "Check Fare / Continue"
  const handleCheckFareAndContinue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickupLandmark.trim() && !pickupCoords) {
      setFormError(t('enterPickupError'));
      return;
    }
    if (!dropLandmark.trim() && !dropCoords) {
      setFormError(t('enterDropError'));
      return;
    }

    setFormError('');
    setIsCheckingFare(true);

    try {
      let targetDrop = resolvedDropCoords ?? dropCoords;
      const maxAllowedKm = fareSettings?.maxTownDistanceKm || 30;

      // If user typed a destination without clicking a dropdown item, auto-resolve the best local match
      if (!targetDrop && dropLandmark.trim()) {
        const matches = await searchLandmarks(dropLandmark, resolvedPickupCoords);
        const bestLocal = matches.find(
          (m) => m.coords && calculateDistanceKm(resolvedPickupCoords, m.coords) <= maxAllowedKm
        );
        if (bestLocal?.coords) {
          targetDrop = bestLocal.coords;
          setDropCoords(bestLocal.coords);
          setDropLandmark(bestLocal.name);
        }
      }

      if (!targetDrop) {
        setFormError(t('chooseDropDropdownError'));
        return;
      }

      if (!pickupLandmark.trim() && pickupCoords) {
        setPickupLandmark(t('pickupPin'));
      }
      if (!dropLandmark.trim() && dropCoords) {
        setDropLandmark(t('dropPin'));
      }

      const result = await fetchRoadDistanceKm(resolvedPickupCoords, targetDrop);
      if (result.distanceKm > maxAllowedKm) {
        setFormError(
          `${t('dropTooFarPrefix')} ${result.distanceKm.toFixed(0)} ${t('dropTooFarSuffix')}`
        );
        return;
      }
      setCheckedDistanceKm(result.distanceKm);
      setIsApproxDistance(result.isApprox);
      setStep(2);
    } finally {
      setIsCheckingFare(false);
    }
  };

  const bookEligibility = useMemo(() => canUserBookRide(userProfile), [userProfile]);

  const fallbackCenter = useMemo<Coordinates>(
    () =>
      fareSettings?.townCenterLat && fareSettings?.townCenterLng
        ? { lat: fareSettings.townCenterLat, lng: fareSettings.townCenterLng }
        : CONFIG.TOWN_DEFAULT_CENTER,
    [fareSettings?.townCenterLat, fareSettings?.townCenterLng]
  );

  const handleBookRide = async () => {
    clearActionError();
    if (!bookEligibility.allowed) {
      setFormError(bookEligibility.messageHi);
      return;
    }
    const finalDrop = resolvedDropCoords ?? dropCoords ?? CONFIG.TOWN_DEFAULT_CENTER;
    await bookRide({
      pickupLandmark: pickupLandmark.trim() || 'Pickup (Map Pin)',
      dropLandmark: dropLandmark.trim() || 'Drop (Map Pin)',
      pickupCoords: gpsState === 'captured' ? pickupCoords : resolvedPickupCoords,
      dropCoords: finalDrop,
      hasGpsLock: gpsState === 'captured' || Boolean(pickupCoords),
      vehicleType: selectedVehicle,
      distanceKm: effectiveDistanceKm,
      rideMode: effectiveRideMode,
      seatsRequested: 1,
    });
  };

  const handleResetForNewRide = () => {
    clearCompletedRiderRide();
    setCheckedDistanceKm(null);
    setSosExpanded(false);
    setShowUpiQrInRide(false);
    setHoverRating(0);
    setSelectedRatingTags([]);
    setShowCancelDialog(false);
    setStep(1);
  };

  const renderProgressHeader = () => {
    const steps = [
      { num: 1, label: t('stepRoute') },
      { num: 2, label: t('stepVehicleFare') },
      { num: 3, label: t('stepLiveTrip') },
    ];
    return (
      <div className="flex items-center justify-between gap-2 px-1 text-xs font-bold">
        {steps.map((s) => {
          const isActive = currentStep === s.num;
          const isDone = currentStep > s.num;
          return (
            <span
              key={s.num}
              className={`whitespace-nowrap ${
                isActive
                  ? 'text-slate-900 underline decoration-amber-500 decoration-2 underline-offset-4'
                  : isDone
                  ? 'text-emerald-700'
                  : 'text-slate-400'
              }`}
            >
              {s.label}
            </span>
          );
        })}
      </div>
    );
  };

  // STEP 3: LIVE TRIP TRACKING + ROUTE COUNTDOWN + 4-DIGIT PIN + SOS + UPI QR RECEIPT
  if (activeRiderRide) {
    const vehicle = getVehicleConfig(activeRiderRide.vehicleType, fareSettings);
    const whatsappUrl = buildWhatsAppBookingUrl(activeRiderRide, CONFIG.ADMIN_WHATSAPP_NUMBER);
    const shareTripUrl = buildShareTripWhatsAppUrl(activeRiderRide);
    const sosWhatsappUrl = buildSosEmergencyWhatsAppUrl(
      activeRiderRide,
      CONFIG.ADMIN_WHATSAPP_NUMBER
    );

    const statusTimeline = [
      {
        key: 'searching',
        title: t('searchingDriver'),
        subtitle: `${vehicle.name} · ${t('searchingDriverSub')}`,
      },
      {
        key: 'accepted',
        title: t('driverAccepted'),
        subtitle: activeRiderRide.driverName
          ? `${activeRiderRide.driverName} · ${t('driverComingSub')}`
          : t('driverComingSub'),
      },
      {
        key: 'started',
        title: t('rideStarted'),
        subtitle: t('tripInProgressSub'),
      },
      {
        key: 'completed',
        title: t('completed'),
        subtitle: `${t('tripDoneSub')} · ₹${activeRiderRide.fareInr}`,
      },
    ] as const;

    const currentRank =
      activeRiderRide.status === 'searching'
        ? 0
        : activeRiderRide.status === 'accepted'
        ? 1
        : activeRiderRide.status === 'started'
        ? 2
        : activeRiderRide.status === 'completed'
        ? 3
        : -1;

    return (
      <div className="space-y-4">
        {renderProgressHeader()}

        {(activeRiderRide.status === 'searching' ||
          activeRiderRide.status === 'accepted' ||
          activeRiderRide.status === 'started') && (
          <ActiveRiderMap
            ride={activeRiderRide}
            poolRides={poolRidesForRider}
            savedRoutePaths={savedRoutePaths}
            onSaveRoutePath={saveRoutePath}
            fallbackCenter={fallbackCenter}
          />
        )}

        <section
          aria-label="Live ride status"
          className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <p className="text-xs font-semibold text-slate-500 tabular-nums">
                {activeRiderRide.id.slice(0, 8)} · {vehicle.name}
                {activeRiderRide.rideMode === 'shared' ? ` · ${t('sharedShort')} (-25%)` : ` · ${t('soloShort')}`} ·{' '}
                {activeRiderRide.distanceKm.toFixed(1)} km
              </p>
              <h2 className="mt-1 font-display text-xl font-extrabold text-slate-900">
                {activeRiderRide.status === 'searching' && t('searchingDriver')}
                {activeRiderRide.status === 'accepted' && t('driverAccepted')}
                {activeRiderRide.status === 'started' && t('rideStarted')}
                {activeRiderRide.status === 'completed' && t('completed')}
                {activeRiderRide.status === 'cancelled' && t('cancelled')}
              </h2>
            </div>

            <div className="text-right">
              <p className="text-xs font-semibold text-slate-500">{t('cashUpiFare')}</p>
              <p className="font-display text-2xl font-extrabold text-slate-900 tabular-nums">
                {activeRiderRide.soloFareInr && activeRiderRide.soloFareInr > activeRiderRide.fareInr && (
                  <span className="mr-1.5 text-sm font-semibold text-slate-400 line-through">
                    ₹{activeRiderRide.soloFareInr}
                  </span>
                )}
                ₹{activeRiderRide.fareInr}
              </p>
              {activeRiderRide.soloFareInr && activeRiderRide.soloFareInr > activeRiderRide.fareInr && (
                <p className="text-[11px] font-bold text-emerald-700 tabular-nums">
                  {t('savedLabel')} ₹{activeRiderRide.soloFareInr - activeRiderRide.fareInr}
                </p>
              )}
            </div>
          </div>

          {/* Privacy-Safe Shared Pool Summary */}
          {coPassengerSummary &&
            (coPassengerSummary.rideMode === 'shared' || coPassengerSummary.isPooled) &&
            activeRiderRide.status !== 'cancelled' && (
              <div
                data-testid="rider-pool-summary"
                className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/90 px-4 py-3 text-xs"
              >
                <div className="flex items-center gap-2 text-slate-900">
                  <Users className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                  <span className="font-bold">
                    {coPassengerSummary.coPassengerCount > 0
                      ? `${t('sharedPoolWithRiders')} (${coPassengerSummary.coPassengerCount})`
                      : t('sharedPoolMatching')}
                  </span>
                </div>
                <div className="font-mono text-[11px] font-bold text-slate-700 tabular-nums">
                  {t('seatsLabel')} {coPassengerSummary.usedSeats}/{coPassengerSummary.maxSeats}
                  {coPassengerSummary.stopsBeforeYourDrop > 0
                    ? ` · ${coPassengerSummary.stopsBeforeYourDrop} ${t('stopsBeforeYourDrop')}`
                    : ''}
                </div>
              </div>
            )}

          {/* Mandatory 4-Digit Ride Start PIN */}
          {(activeRiderRide.status === 'searching' || activeRiderRide.status === 'accepted') &&
            activeRiderRide.startPin && (
              <div
                data-testid="rider-start-pin"
                className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-3"
              >
                <div className="flex items-center gap-2.5">
                  <KeyRound className="h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
                  <div>
                    <p className="text-xs font-extrabold text-amber-950">
                      {t('tripStartPinTitle')}
                    </p>
                    <p className="text-[11px] text-amber-900">
                      {t('tripStartPinHint')}
                    </p>
                  </div>
                </div>
                <span className="rounded-lg bg-white px-3.5 py-1.5 font-mono text-xl font-extrabold tracking-[0.28em] text-slate-950 shadow-xs tabular-nums">
                  {activeRiderRide.startPin}
                </span>
              </div>
            )}

          {activeRiderRide.status === 'started' && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>{t('pinVerifiedSafeTrip')}</span>
            </div>
          )}

          {activeRiderRide.status === 'cancelled' ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-rose-50 p-4 text-sm text-rose-900">
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
              <div>
                <p className="font-bold">{t('rideCancelledByYou')}</p>
                {activeRiderRide.cancellationReason && (
                  <p className="mt-0.5 text-xs font-semibold text-rose-900">
                    {t('reasonLabel')}: {activeRiderRide.cancellationReason}
                  </p>
                )}
                <p className="mt-1 text-xs text-rose-800">
                  {t('rideCancelledSub')}
                </p>
              </div>
            </div>
          ) : (
            <ol className="mt-3 divide-y divide-slate-100" aria-label="Ride progress steps">
              {statusTimeline.map((item, idx) => {
                const isComplete = idx < currentRank || activeRiderRide.status === 'completed';
                const isCurrent = idx === currentRank && activeRiderRide.status !== 'completed';
                return (
                  <li
                    key={item.key}
                    className={`flex items-center gap-3.5 py-3.5 transition-all duration-300 ease-in-out ${
                      isCurrent
                        ? 'font-medium text-slate-950 scale-[1.01]'
                        : isComplete
                        ? 'opacity-90'
                        : 'opacity-45'
                    }`}
                  >
                    <div className="relative flex items-center justify-center">
                      {isCurrent && (
                        <span className="absolute -inset-1.5 animate-ping rounded-full bg-amber-400/50 opacity-75 duration-1000" />
                      )}
                      <div
                        className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold transition-all duration-300 shadow-sm ${
                          isComplete
                            ? 'bg-emerald-700 text-white scale-105'
                            : isCurrent
                            ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-300'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {isComplete ? '✓' : idx + 1}
                      </div>
                    </div>
                    <div className="min-w-0 flex-1 transition-all duration-300">
                      <p className={`text-sm font-bold transition-colors ${isCurrent ? 'text-slate-950' : 'text-slate-900'}`}>
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-600">{item.subtitle}</p>
                    </div>
                    {isCurrent && (
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-extrabold text-amber-900 animate-pulse">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-600 animate-ping" />
                        Active
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          )}

          {/* Assigned Driver + Phone Call + Live Pin Notice */}
          {activeRiderRide.driverName &&
            (activeRiderRide.status === 'accepted' ||
              activeRiderRide.status === 'started' ||
              activeRiderRide.status === 'completed') && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <div className="flex items-center gap-3">
                  <VehicleIcon type={activeRiderRide.vehicleType} className="h-9 w-12 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-slate-500">{t('assignedDriver')}</p>
                    <p className="text-sm font-bold text-slate-900">
                      {activeRiderRide.driverName}
                      {activeRiderRide.vehicleNumber ? ` · ${activeRiderRide.vehicleNumber}` : ''}
                    </p>
                    {activeRiderRide.driverCoords && (
                      <p className="text-[11px] font-semibold text-emerald-800">
                        {t('driverLocationLive')}
                      </p>
                    )}
                  </div>
                </div>
                {activeRiderRide.driverPhone && (
                  <a
                    href={`tel:${activeRiderRide.driverPhone}`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Phone className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    <span>{t('callLabel')} ({activeRiderRide.driverPhone})</span>
                  </a>
                )}
              </div>
            )}

          {/* Route Summary */}
          <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                <LocateFixed className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
                {t('pickup')}
              </span>
              <span className="text-right font-bold text-slate-900">
                {activeRiderRide.pickupLandmark}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                {t('drop')}
              </span>
              <span className="text-right font-bold text-slate-900">
                {activeRiderRide.dropLandmark}
              </span>
            </div>
          </div>

          {/* One-tap Quick Messages between Rider and Driver */}
          {(activeRiderRide.status === 'accepted' || activeRiderRide.status === 'started') && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <QuickChatStrip
                messages={activeRiderRide.quickMessages ?? []}
                role="rider"
                disabled={isBusy}
                onSend={(text) => {
                  void sendQuickMessage(activeRiderRide.id, text, 'rider');
                }}
              />
            </div>
          )}

          {/* Safety Tools: Share Live Trip + SOS Help (Active Trip) */}
          {(activeRiderRide.status === 'searching' ||
            activeRiderRide.status === 'accepted' ||
            activeRiderRide.status === 'started') && (
            <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4">
              <div className="grid grid-cols-2 gap-2.5">
                <a
                  href={shareTripUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Share2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>{t('shareLiveTrip')}</span>
                </a>

                <button
                  type="button"
                  aria-expanded={sosExpanded}
                  onClick={() => setSosExpanded((prev) => !prev)}
                  className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-extrabold transition whitespace-nowrap ${
                    sosExpanded
                      ? 'border-rose-700 bg-rose-700 text-white'
                      : 'border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100'
                  }`}
                >
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  <span>{t('sosHelp')}</span>
                </button>
              </div>

              {sosExpanded && (
                <div
                  role="region"
                  aria-label="Emergency SOS actions"
                  className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5"
                >
                  <p className="flex items-center gap-1.5 text-xs font-extrabold text-rose-950">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
                    <span>{t('sosTitle')}</span>
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <a
                      href="tel:112"
                      className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-rose-700 px-3 py-2 text-xs font-extrabold text-white hover:bg-rose-800"
                    >
                      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('callPolice112')}</span>
                    </a>
                    <a
                      href={sosWhatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs font-extrabold text-rose-900 hover:bg-rose-100"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('sendGpsSosAlert')}</span>
                    </a>
                  </div>
                </div>
              )}

              {activeRiderRide.status === 'started' && (
                <div className="space-y-3 pt-1">
                  <button
                    type="button"
                    aria-expanded={showUpiQrInRide}
                    onClick={() => setShowUpiQrInRide((prev) => !prev)}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-700 bg-emerald-50 px-4 py-2 text-xs font-extrabold text-emerald-950 hover:bg-emerald-100"
                  >
                    <QrCode className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    <span>
                      {showUpiQrInRide ? t('hideUpiQr') : `${t('payViaUpiQr')} (₹${activeRiderRide.fareInr})`}
                    </span>
                  </button>
                  {showUpiQrInRide && <UpiQrReceiptCard ride={activeRiderRide} compact />}
                </div>
              )}
            </div>
          )}

          {/* Completed Trip: Scannable UPI QR Receipt + Driver Rating with Quick Tags */}
          {activeRiderRide.status === 'completed' && (
            <div className="mt-4 space-y-4 border-t border-slate-100 pt-4">
              <UpiQrReceiptCard ride={activeRiderRide} />

              <div
                data-testid="rider-rating-card"
                className="space-y-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    {activeRiderRide.rating
                      ? `${t('ratingSaved')} (${activeRiderRide.rating}/5)`
                      : t('rateYourTrip')}
                  </span>
                  <div className="flex items-center gap-1" role="group" aria-label={t('rateYourTrip')}>
                    {[1, 2, 3, 4, 5].map((star) => {
                      const filled = star <= (hoverRating || activeRiderRide.rating || 0);
                      return (
                        <button
                          key={star}
                          type="button"
                          aria-label={`${t('rateStarsPrefix')} ${star} ${t('starsLabel')}`}
                          onMouseEnter={() => setHoverRating(star)}
                          onMouseLeave={() => setHoverRating(0)}
                          onClick={() => {
                            const tagsToSave =
                              selectedRatingTags.length > 0
                                ? selectedRatingTags
                                : activeRiderRide.ratingTags;
                            void rateRide(activeRiderRide.id, star, tagsToSave);
                          }}
                          className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-amber-50"
                        >
                          <Star
                            className={`h-5 w-5 ${
                              filled ? 'fill-amber-500 text-amber-500' : 'text-slate-300'
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Quick Feedback Tags */}
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      t('tagPolite'),
                      t('tagSmooth'),
                      t('tagClean'),
                      t('tagOnTime'),
                      t('tagFairFare'),
                      t('tagSafeRoute'),
                    ] as const
                  ).map((tag) => {
                    const activeTags = activeRiderRide.ratingTags ?? selectedRatingTags;
                    const isSelected = activeTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          const base = selectedRatingTags.length
                            ? selectedRatingTags
                            : activeRiderRide.ratingTags ?? [];
                          const next = base.includes(tag)
                            ? base.filter((x) => x !== tag)
                            : [...base, tag];
                          setSelectedRatingTags(next);
                          if (activeRiderRide.rating) {
                            void rateRide(activeRiderRide.id, activeRiderRide.rating, next);
                          }
                        }}
                        className={`min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                          isSelected
                            ? 'border-emerald-700 bg-emerald-700 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Primary & Secondary Actions */}
          <div className="mt-5 space-y-2.5 border-t border-slate-100 pt-4">
            {(activeRiderRide.status === 'searching' ||
              activeRiderRide.status === 'accepted' ||
              activeRiderRide.status === 'started') && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-bold text-white transition hover:bg-emerald-800 active:scale-[0.99]"
              >
                <MessageCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{t('whatsappBackup')}</span>
              </a>
            )}

            {(activeRiderRide.status === 'searching' ||
              activeRiderRide.status === 'accepted') && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setShowCancelDialog(true)}
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                {t('cancelRide')}
              </button>
            )}

            {(activeRiderRide.status === 'completed' ||
              activeRiderRide.status === 'cancelled') && (
              <button
                type="button"
                onClick={handleResetForNewRide}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl bg-slate-900 px-5 py-3 text-sm font-bold text-white transition hover:bg-slate-800"
              >
                {t('bookAnotherRide')}
              </button>
            )}
          </div>
        </section>

        <CancelReasonDialog
          open={showCancelDialog}
          role="rider"
          isBusy={isBusy}
          onClose={() => setShowCancelDialog(false)}
          onConfirm={(reason) => {
            setShowCancelDialog(false);
            void riderCancelRide(activeRiderRide.id, reason);
          }}
        />
      </div>
    );
  }

  // STEP 2: VEHICLE & FARE SELECTOR
  if (step === 2) {
    return (
      <div className="space-y-4">
        {renderProgressHeader()}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setStep(1)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{t('editRoute')}</span>
          </button>
          <p className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
            {effectiveDistanceKm.toFixed(1)} km{' '}
            {isApproxDistance ? `(${t('approxDistance')})` : t('roadRoute')}
          </p>
        </div>

        <MapPreview
          compact
          pickupLandmark={pickupLandmark}
          dropLandmark={dropLandmark}
          pickupCoords={resolvedPickupCoords}
          dropCoords={resolvedDropCoords}
          hasGpsLock={gpsState === 'captured' || Boolean(pickupCoords)}
          distanceKm={effectiveDistanceKm}
          isApproxDistance={isApproxDistance}
        />

        <section
          aria-label="Choose vehicle and fare"
          className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6"
        >
          <div className="flex items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="font-display text-lg font-extrabold text-slate-900">
              {t('selectVehicle')}
            </h2>
            <span className="text-xs font-semibold text-slate-500">
              {t('nearestFiveCashUpi')}
            </span>
          </div>

          {/* Solo vs Shared (-25%) Segmented Toggle */}
          <div
            role="radiogroup"
            aria-label="Ride mode"
            className="mt-3.5 mb-2 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={rideMode === 'solo'}
              onClick={() => setRideMode('solo')}
              className={`min-h-[44px] rounded-lg px-3 py-2 text-xs font-extrabold transition ${
                rideMode === 'solo'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('soloRide')}
              <span className="block text-[10px] font-semibold text-slate-500">
                {t('privateDirectDrop')}
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={rideMode === 'shared'}
              onClick={() => {
                setRideMode('shared');
                if (!isPoolCapableVehicle(selectedVehicle)) {
                  setSelectedVehicle('auto');
                }
              }}
              className={`min-h-[44px] rounded-lg px-3 py-2 text-xs font-extrabold transition ${
                rideMode === 'shared'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              {t('sharedRide')} (−{SHARED_DISCOUNT_PCT}%)
              <span
                className={`block text-[10px] font-semibold ${
                  rideMode === 'shared' ? 'text-emerald-100' : 'text-emerald-700'
                }`}
              >
                {t('autoAndErickshaw')}
              </span>
            </button>
          </div>

          <div className="divide-y divide-slate-100" role="radiogroup" aria-label="Vehicle type">
            {(CONFIG.VEHICLES as VehicleConfig[]).map((baseVehicle) => {
              const vehicle = getVehicleConfig(baseVehicle.id, fareSettings);
              const soloEstimate =
                fareEstimates.find((f) => f.vehicleId === vehicle.id) ?? fareEstimates[0];
              const sharedEstimate = sharedEstimates[vehicle.id];
              const canPool = isPoolCapableVehicle(vehicle.id);
              const maxSeats = getVehicleMaxSeats(vehicle.id);
              const showingShared = rideMode === 'shared' && canPool;
              const disabledForShared = rideMode === 'shared' && !canPool;
              const displayFare = showingShared
                ? sharedEstimate.totalFare
                : soloEstimate.totalFare;
              const isSelected = selectedVehicle === vehicle.id;

              return (
                <button
                  key={vehicle.id}
                  type="button"
                  role="radio"
                  disabled={disabledForShared}
                  aria-checked={isSelected}
                  aria-label={`${vehicle.name} — ₹${displayFare}`}
                  onClick={() => {
                    if (!disabledForShared) {
                      setSelectedVehicle(vehicle.id);
                    }
                  }}
                  className={`flex w-full min-h-[76px] items-center justify-between gap-3 px-2 py-3.5 text-left transition ${
                    disabledForShared
                      ? 'cursor-not-allowed opacity-50'
                      : isSelected
                      ? '-mx-2 w-[calc(100%+1rem)] rounded-xl bg-amber-50/90 px-4 ring-2 ring-slate-900'
                      : 'hover:bg-slate-50/80'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <VehicleIcon type={vehicle.id} className="h-10 w-13 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-base font-bold text-slate-900">
                        {vehicle.name}
                        {!canPool && (
                          <span className="ml-2 text-xs font-semibold text-slate-500">
                            · {t('soloOnly')}
                          </span>
                        )}
                      </p>
                      <p className="truncate text-xs text-slate-600">
                        {vehicle.hinglishLabel} · {maxSeats}{' '}
                        {maxSeats === 1 ? t('seatLabel') : t('seatsLabel')} · {vehicle.etaMins} {t('minAway')}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                        {showingShared
                          ? `${t('saveLabel')} ₹${sharedEstimate.savingsInr} (−${SHARED_DISCOUNT_PCT}%)`
                          : `₹${vehicle.baseFare} ${t('baseLabel')} + ₹${vehicle.perKmRate}/km`}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    {showingShared && sharedEstimate.savingsInr > 0 && (
                      <p className="font-mono text-[11px] font-semibold text-slate-400 line-through tabular-nums">
                        ₹{sharedEstimate.soloFare}
                      </p>
                    )}
                    <p className="font-display text-xl font-extrabold text-slate-900 tabular-nums">
                      ₹{displayFare}
                    </p>
                    <p
                      className={`text-[11px] font-semibold ${
                        showingShared ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {showingShared ? t('sharedShort') : t('soloCash')}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {!bookEligibility.allowed && (
            <div
              role="alert"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950"
            >
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span className="font-bold">{bookEligibility.messageHi}</span>
              </div>
              {onOpenAccount && (
                <button
                  type="button"
                  onClick={onOpenAccount}
                  className="min-h-[38px] shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  {t('verifyMobileBtn')}
                </button>
              )}
            </div>
          )}

          {(formError || actionError) && (
            <p
              role="alert"
              className="mt-3 flex items-center gap-2 rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{formError || actionError}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={isBusy || !bookEligibility.allowed}
            onClick={handleBookRide}
            className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-base font-extrabold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-55"
          >
            <span>
              {isBusy
                ? t('booking')
                : !bookEligibility.allowed
                ? t('verifyMobileToBook')
                : `${t('bookVehicle')} · ${effectiveRideMode === 'shared' ? t('sharedShort') : t('soloShort')} ${getVehicleConfig(selectedVehicle, fareSettings).name} · ₹${selectedFare.totalFare}`}
            </span>
            <ArrowRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </section>
      </div>
    );
  }

  // STEP 1: MAP-FIRST PICKUP & DROP + 600ms DEBOUNCED SEARCH
  return (
    <div className="space-y-4">
      {renderProgressHeader()}

      {/* Hero Mappls Interactive Pin-Drop Canvas First */}
      <MapPreview
        pickupLandmark={pickupLandmark}
        dropLandmark={dropLandmark}
        pickupCoords={resolvedPickupCoords}
        dropCoords={resolvedDropCoords}
        hasGpsLock={gpsState === 'captured' || Boolean(pickupCoords)}
        activePinTarget={activePinTarget}
        onChangePinTarget={setActivePinTarget}
        onUpdatePickupCoords={(coords) => {
          setPickupCoords(coords);
          setCheckedDistanceKm(null);
          const fallbackLabel = 'Pickup (Map Pin)';
          const wasAuto = !pickupLandmark.trim() || pickupLandmark.startsWith('Pickup (');
          if (wasAuto) {
            setPickupLandmark(fallbackLabel);
            void reverseGeocodeCoords(coords).then((label) => {
              if (label) {
                setPickupLandmark((prev) => (prev === fallbackLabel ? label : prev));
              }
            });
          }
        }}
        onUpdateDropCoords={(coords) => {
          setDropCoords(coords);
          setCheckedDistanceKm(null);
          const fallbackLabel = 'Drop (Map Pin)';
          const wasAuto = !dropLandmark.trim() || dropLandmark.startsWith('Drop (');
          if (wasAuto) {
            setDropLandmark(fallbackLabel);
            void reverseGeocodeCoords(coords).then((label) => {
              if (label) {
                setDropLandmark((prev) => (prev === fallbackLabel ? label : prev));
              }
            });
          }
        }}
        onResetPins={() => {
          setPickupCoords(null);
          setDropCoords(null);
          setCheckedDistanceKm(null);
        }}
      />

      {/* Clean Route Entry Card Below Map */}
      <section
        aria-label="Enter pickup and drop landmarks"
        className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h1 className="font-display text-xl font-extrabold text-slate-900 sm:text-2xl">
              {t('whereToGo')}
            </h1>
            <p className="mt-0.5 text-xs text-slate-600">
              {t('searchOrPinSubtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {gpsState === 'captured' ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('autoGpsActive')}</span>
              </span>
            ) : gpsState === 'locating' ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500">
                <Compass className="h-3.5 w-3.5 animate-spin text-slate-500" aria-hidden="true" />
                <span>{t('locating')}</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <Compass className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>{t('resyncGps')}</span>
              </button>
            )}
          </div>
        </div>



        {!bookEligibility.allowed && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span className="font-bold">{bookEligibility.messageHi}</span>
            </div>
            {onOpenAccount && (
              <button
                type="button"
                onClick={onOpenAccount}
                className="min-h-[36px] shrink-0 rounded-lg bg-slate-900 px-3 py-1 text-xs font-extrabold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                {t('verifyMobileBtn')}
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleCheckFareAndContinue} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="relative">
              <label htmlFor="pickup-landmark" className="block text-xs font-bold text-slate-700">
                {t('pickupLandmark')}
              </label>
              <div className="relative mt-1.5">
                <input
                  id="pickup-landmark"
                  type="text"
                  value={pickupLandmark}
                  onFocus={() => {
                    setFocusedField('pickup');
                    setActivePinTarget('pickup');
                  }}
                  onBlur={() => {
                    window.setTimeout(
                      () => setFocusedField((prev) => (prev === 'pickup' ? null : prev)),
                      220
                    );
                  }}
                  onChange={(e) => {
                    setPickupLandmark(e.target.value);
                    setCheckedDistanceKm(null);
                    if (formError) setFormError('');
                  }}
                  placeholder={t('pickupPlaceholder')}
                  className="w-full min-h-[48px] rounded-xl border border-slate-300 bg-white pl-3.5 pr-10 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
                {pickupLandmark && (
                  <button
                    type="button"
                    aria-label="Clear pickup landmark"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setPickupLandmark('');
                      setPickupCoords(null);
                      setCheckedDistanceKm(null);
                      setFocusedField('pickup');
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              {focusedField === 'pickup' && (
                <div className="mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                  {isSearchingSuggestions === 'pickup' && pickupSuggestions.length === 0 && (
                    <div className="flex items-center gap-2 px-3.5 py-3 text-xs font-semibold text-slate-500">
                      <Loader2 className="h-4 w-4 animate-spin text-emerald-600" aria-hidden="true" />
                      <span>{t('searchingNearbyPlaces')}</span>
                    </div>
                  )}
                  {pickupSuggestions.length > 0 && (
                    <ul
                      role="listbox"
                      aria-label="Pickup landmark suggestions"
                      className="max-h-80 overflow-y-auto divide-y divide-slate-100"
                    >
                      {pickupSuggestions.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setPickupLandmark(item.name);
                              if (item.coords) setPickupCoords(item.coords);
                              setCheckedDistanceKm(null);
                              setFocusedField(null);
                            }}
                            className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-slate-50"
                          >
                            <div className="flex w-13 shrink-0 flex-col items-center justify-center text-slate-500">
                              <MapPin className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                              {item.distanceKm !== undefined && (
                                <span className="mt-0.5 text-[10px] font-bold text-slate-600 tabular-nums">
                                  {item.distanceKm.toFixed(1)} km
                                </span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-slate-900">{item.name}</p>
                              <p className="truncate text-[11px] text-slate-500">{item.subtext}</p>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setActivePinTarget('pickup');
                      setFocusedField(null);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="flex w-full items-center justify-center gap-1.5 border-t border-slate-100 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <MapPin className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    <span>{t('locateOnMap')}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="relative">
              <label htmlFor="drop-landmark" className="block text-xs font-bold text-slate-700">
                {t('dropLandmark')}
              </label>
              <div className="relative mt-1.5">
                <input
                  id="drop-landmark"
                  type="text"
                  value={dropLandmark}
                  onFocus={() => {
                    setFocusedField('drop');
                    setActivePinTarget('drop');
                  }}
                  onBlur={() => {
                    window.setTimeout(
                      () => setFocusedField((prev) => (prev === 'drop' ? null : prev)),
                      220
                    );
                  }}
                  onChange={(e) => {
                    setDropLandmark(e.target.value);
                    setDropCoords(null);
                    setCheckedDistanceKm(null);
                    if (formError) setFormError('');
                  }}
                  placeholder={t('dropPlaceholder')}
                  className="w-full min-h-[48px] rounded-xl border border-slate-300 bg-white pl-3.5 pr-10 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
                {dropLandmark && (
                  <button
                    type="button"
                    aria-label="Clear drop landmark"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setDropLandmark('');
                      setDropCoords(null);
                      setCheckedDistanceKm(null);
                      setFocusedField('drop');
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              {focusedField === 'drop' && (
                <div className="mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                  {isSearchingSuggestions === 'drop' && dropSuggestions.length === 0 && (
                    <div className="flex items-center gap-2 px-3.5 py-3 text-xs font-semibold text-slate-500">
                      <Loader2 className="h-4 w-4 animate-spin text-amber-600" aria-hidden="true" />
                      <span>{t('searchingNearbyPlaces')}</span>
                    </div>
                  )}
                  {dropSuggestions.length > 0 && (
                    <ul
                      role="listbox"
                      aria-label="Drop landmark suggestions"
                      className="max-h-80 overflow-y-auto divide-y divide-slate-100"
                    >
                      {dropSuggestions.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setDropLandmark(item.name);
                              if (item.coords) setDropCoords(item.coords);
                              setCheckedDistanceKm(null);
                              setFocusedField(null);
                            }}
                            className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-slate-50"
                          >
                            <div className="flex w-13 shrink-0 flex-col items-center justify-center text-slate-500">
                              <MapPin className="h-4 w-4 text-amber-600" aria-hidden="true" />
                              {item.distanceKm !== undefined && (
                                <span className="mt-0.5 text-[10px] font-bold text-slate-600 tabular-nums">
                                  {item.distanceKm.toFixed(1)} km
                                </span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-slate-900">{item.name}</p>
                              <p className="truncate text-[11px] text-slate-500">{item.subtext}</p>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setActivePinTarget('drop');
                      setFocusedField(null);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="flex w-full items-center justify-center gap-1.5 border-t border-slate-100 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <MapPin className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                    <span>{t('locateOnMap')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>



          {formError && (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{formError}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={isCheckingFare}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3.5 text-base font-extrabold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60"
          >
            <span>
              {isCheckingFare ? t('checkingDistance') : t('checkFareContinue')}
            </span>
            <ArrowRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </form>
      </section>
    </div>
  );
};
