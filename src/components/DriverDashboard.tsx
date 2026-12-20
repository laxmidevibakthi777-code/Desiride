import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  Compass,
  ExternalLink,
  IndianRupee,
  KeyRound,
  LocateFixed,
  MapPin,
  Navigation,
  Phone,
  Power,
  Radio,
  RefreshCw,
  ShieldAlert,
  User,
  Users,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { CONFIG } from '../config.js';
import { useLanguage } from '../context/LanguageContext';
import { useRideContext } from '../context/RideContext';
import type {
  Coordinates,
  PoolMatchCandidate,
  PoolStop,
  RideRequest,
  RouteKeyPoint,
  SavedRoutePath,
  VehicleConfig,
} from '../types/ride';
import {
  buildDefaultDriverStartCoords,
  buildSimulationRoute,
  computeStepMeters,
  DEFAULT_SIM_SPEED_KMPH,
  sampleSimulationFrame,
  type SimulationSpeedMultiplier,
} from '../utils/gpsSimulation';
import { getVehicleMaxSeats, isPoolCapableVehicle } from '../utils/multiRideEngine';
import {
  buildNavigationUrls,
  formatCoordinates,
  getVehicleConfig,
} from '../utils/rideLogic';
import {
  downloadNearbyKeyPoints,
  downloadRoadPathFromMap,
  fetchMultiStopRoadPolyline,
  findMatchingSavedPath,
  reverseGeocodeLocationOsm,
} from '../utils/routePathEngine';
import {
  isSoundAlertMuted,
  playRideAlertTone,
  setSoundAlertMuted,
} from '../utils/soundAlerts';
import { canDriverAcceptRide, verifyRideStartPin } from '../utils/tripSafety';
import { CancelReasonDialog } from './CancelReasonDialog';
import { DriverRouteMap } from './DriverRouteMap';
import { QuickChatStrip } from './QuickChatStrip';
import { VehicleIcon } from './VehicleIcon';

interface DriverDashboardProps {
  onOpenAccount?: () => void;
}

export const DriverDashboard: React.FC<DriverDashboardProps> = ({ onOpenAccount }) => {
  const { t } = useLanguage();
  const {
    userProfile,
    driverVehicleType,
    setDriverVehicleType,
    isDriverOnline,
    toggleDriverOnline,
    incomingDriverRides,
    rankedPoolMatches,
    standaloneIncomingRides,
    activeDriverRide,
    activeDriverRides,
    activeDriverPoolPlan,
    driverEarnings,
    actionError,
    clearActionError,
    isBusy,
    driverAcceptRide,
    driverSkipRide,
    driverStartRide,
    driverCompleteRide,
    driverReleaseAndReassign,
    sendQuickMessage,
    updateDriverLocation,
    fareSettings,
    savedRoutePaths,
    saveRoutePath,
    incrementRoutePathHit,
    recordDriverPathPoint,
  } = useRideContext();

  const townFallbackCenter: Coordinates = useMemo(
    () => ({
      lat: fareSettings.townCenterLat ?? CONFIG.TOWN_DEFAULT_CENTER.lat,
      lng: fareSettings.townCenterLng ?? CONFIG.TOWN_DEFAULT_CENTER.lng,
    }),
    [fareSettings.townCenterLat, fareSettings.townCenterLng]
  );

  const [autoShareLocation, setAutoShareLocation] = useState(false);
  const [locStatus, setLocStatus] = useState<string>('');
  const [isUpdatingLoc, setIsUpdatingLoc] = useState(false);
  const [driverGpsCoords, setDriverGpsCoords] = useState<Coordinates | null>(null);
  const [hasRealDriverGps, setHasRealDriverGps] = useState(false);
  const [driverAreaLabel, setDriverAreaLabel] = useState<string>('');
  const [nearbyKeyPoints, setNearbyKeyPoints] = useState<RouteKeyPoint[]>([]);
  const [activePath, setActivePath] = useState<SavedRoutePath | null>(null);
  const [previewedPath, setPreviewedPath] = useState<SavedRoutePath | null>(null);
  const [pathSourceStatus, setPathSourceStatus] = useState<
    'idle' | 'downloading' | 'loaded-from-website' | 'saved-new'
  >('idle');

  const [ridePinInputs, setRidePinInputs] = useState<Record<string, string>>({});
  const [pinError, setPinError] = useState<string>('');
  const [soundMuted, setSoundMuted] = useState<boolean>(() => isSoundAlertMuted());
  const [reassignTargetRideId, setReassignTargetRideId] = useState<string | null>(null);
  const [dismissedArrivalStopIdx, setDismissedArrivalStopIdx] = useState<number | null>(null);

  // Real-time multi-stop GPS simulation state
  const [simActive, setSimActive] = useState(false);
  const [simSpeed, setSimSpeed] = useState<SimulationSpeedMultiplier>(2);
  const [simProgressMeters, setSimProgressMeters] = useState(0);
  const [simStartAnchor, setSimStartAnchor] = useState<Coordinates | null>(null);
  const [lockedSimStops, setLockedSimStops] = useState<PoolStop[]>([]);
  const [simRoadPolyline, setSimRoadPolyline] = useState<Coordinates[] | null>(null);
  const simProgressRef = useRef<number>(0);
  const simPrevSignatureRef = useRef<string>('');
  const simLastBroadcastRef = useRef<number>(0);
  const simLastTickRef = useRef<number>(0);
  const simPrevStopIdxRef = useRef<number | null>(null);
  const prevIncomingCountRef = useRef<number>(0);
  const prevPoolMatchCountRef = useRef<number>(0);

  const bumpedCorridorsRef = useRef<Set<string>>(new Set());
  const downloadedCorridorsRef = useRef<Set<string>>(new Set());
  const lastFetchedAreaCellRef = useRef<string>('');

  const driverEligibility = useMemo(() => canDriverAcceptRide(userProfile), [userProfile]);
  const currentVehicleConfig = getVehicleConfig(driverVehicleType, fareSettings);
  const maxVehicleSeats = getVehicleMaxSeats(driverVehicleType);
  const canVehiclePool = isPoolCapableVehicle(driverVehicleType);
  const usedSeatsCount = activeDriverPoolPlan?.usedSeats ?? 0;
  const openSeatsCount = Math.max(0, maxVehicleSeats - usedSeatsCount);
  const featuredRide = activeDriverRide ?? standaloneIncomingRides[0] ?? incomingDriverRides[0] ?? null;

  // Order-independent signature of active stop set so GPS updates flipping two nearby pickups never reset simulation
  const poolStopsSource = activeDriverPoolPlan?.stops ?? [];
  const canSimulateGps = Boolean(activeDriverRide && poolStopsSource.length >= 2);
  const simStopsSignature = useMemo(
    () =>
      poolStopsSource
        .map((s) => `${s.rideId}:${s.type}:${s.coords.lat.toFixed(5)},${s.coords.lng.toFixed(5)}`)
        .sort()
        .join('|'),
    [poolStopsSource]
  );

  // Lock starting anchor & stop sequence only when the set of stops changes (ride added/removed/completed)
  useEffect(() => {
    if (!canSimulateGps || poolStopsSource.length < 2) {
      if (simPrevSignatureRef.current !== '') {
        simPrevSignatureRef.current = '';
        simProgressRef.current = 0;
        simPrevStopIdxRef.current = null;
        setSimActive(false);
        setSimProgressMeters(0);
        setSimStartAnchor(null);
        setLockedSimStops([]);
        setSimRoadPolyline(null);
        setDismissedArrivalStopIdx(null);
      }
      return;
    }
    if (simPrevSignatureRef.current === simStopsSignature) {
      return;
    }
    simPrevSignatureRef.current = simStopsSignature;
    simProgressRef.current = 0;
    simPrevStopIdxRef.current = null;
    setSimProgressMeters(0);
    setDismissedArrivalStopIdx(null);
    setLockedSimStops(poolStopsSource);
    setSimStartAnchor((prev) => {
      if (prev) return prev;
      return (
        activeDriverRide?.driverCoords ??
        (hasRealDriverGps ? driverGpsCoords : null) ??
        buildDefaultDriverStartCoords(poolStopsSource[0].coords)
      );
    });
  }, [simStopsSignature, canSimulateGps]);

  // Fetch road-snapped multi-stop polyline from OSRM when simulation stops lock
  useEffect(() => {
    if (!canSimulateGps || !simStartAnchor || lockedSimStops.length < 2) {
      setSimRoadPolyline(null);
      return;
    }
    let cancelled = false;
    const waypoints: Coordinates[] = [simStartAnchor, ...lockedSimStops.map((s) => s.coords)];
    void fetchMultiStopRoadPolyline(waypoints).then((poly) => {
      if (!cancelled && poly && poly.length >= 2) {
        setSimRoadPolyline(poly);
      } else if (!cancelled) {
        setSimRoadPolyline(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canSimulateGps, simStartAnchor, simStopsSignature, lockedSimStops]);

  const simulationRoute = useMemo(() => {
    if (!canSimulateGps || !simStartAnchor || lockedSimStops.length < 2) return null;
    return buildSimulationRoute(simStartAnchor, lockedSimStops, simRoadPolyline ?? undefined);
  }, [canSimulateGps, simStartAnchor, lockedSimStops, simRoadPolyline]);

  const simulationFrame = useMemo(() => {
    if (!simulationRoute || simulationRoute.totalMeters <= 0) return null;
    const speedKmph =
      driverVehicleType === 'erickshaw'
        ? 18
        : driverVehicleType === 'auto'
        ? DEFAULT_SIM_SPEED_KMPH
        : 30;
    return sampleSimulationFrame(simulationRoute, simProgressMeters, speedKmph);
  }, [simulationRoute, simProgressMeters, driverVehicleType]);

  // Play sound alerts when new rides or pool matches arrive while driver is online
  useEffect(() => {
    if (isDriverOnline && standaloneIncomingRides.length > prevIncomingCountRef.current) {
      playRideAlertTone('new_ride');
    }
    prevIncomingCountRef.current = standaloneIncomingRides.length;
  }, [isDriverOnline, standaloneIncomingRides.length]);

  useEffect(() => {
    if (isDriverOnline && rankedPoolMatches.length > prevPoolMatchCountRef.current) {
      playRideAlertTone('pool_match');
    }
    prevPoolMatchCountRef.current = rankedPoolMatches.length;
  }, [isDriverOnline, rankedPoolMatches.length]);

  const handleToggleSoundMute = useCallback(() => {
    setSoundMuted((prev) => {
      const next = !prev;
      setSoundAlertMuted(next);
      if (!next) {
        playRideAlertTone('message');
      }
      return next;
    });
  }, []);

  const updateDriverLocationRef = useRef(updateDriverLocation);
  useEffect(() => {
    updateDriverLocationRef.current = updateDriverLocation;
  }, [updateDriverLocation]);

  // Smooth 200ms simulation loop with throttled Rider location broadcast (every 2.5s or on stop arrival)
  useEffect(() => {
    if (!simActive || !simulationRoute || simulationRoute.totalMeters <= 0 || !activeDriverRide) {
      return;
    }
    simLastTickRef.current = Date.now();
    const vehicleSpeedKmph =
      driverVehicleType === 'erickshaw'
        ? 18
        : driverVehicleType === 'auto'
        ? DEFAULT_SIM_SPEED_KMPH
        : 30;
    const rideFallbackId = activeDriverRide.id;

    const timer = window.setInterval(() => {
      const now = Date.now();
      const dtMs = now - simLastTickRef.current;
      simLastTickRef.current = now;
      const stepMeters = computeStepMeters(dtMs, vehicleSpeedKmph, simSpeed);

      const next = Math.min(simulationRoute.totalMeters, simProgressRef.current + stepMeters);
      simProgressRef.current = next;
      setSimProgressMeters(next);

      const frame = sampleSimulationFrame(simulationRoute, next, vehicleSpeedKmph);
      const currentNextIdx = frame.nextStop?.stopIndex ?? null;
      const arrivedNewStop =
        frame.isArrivedAtStop && simPrevStopIdxRef.current !== currentNextIdx;

      if (arrivedNewStop || frame.isComplete || now - simLastBroadcastRef.current >= 2500) {
        simLastBroadcastRef.current = now;
        if (arrivedNewStop) {
          simPrevStopIdxRef.current = currentNextIdx;
          setDismissedArrivalStopIdx(null);
          playRideAlertTone('arrival');
          const arrivedStop = frame.nextStop;
          if (arrivedStop && arrivedStop.type === 'pickup') {
            window.setTimeout(() => {
              const el = document.getElementById(`pool-pin-${arrivedStop.rideId}`);
              if (el instanceof HTMLInputElement) {
                el.focus();
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }
            }, 150);
          }
        }
        const primaryId = frame.nextStop?.rideId || rideFallbackId;
        void updateDriverLocationRef.current(primaryId, frame.coords);
        setDriverGpsCoords(frame.coords);
        setLocStatus(
          frame.isComplete
            ? t('allStopsReached')
            : `Live GPS simulated (${formatCoordinates(frame.coords)})`
        );
      }

      if (frame.isComplete) {
        setSimActive(false);
      }
    }, 200);

    return () => {
      window.clearInterval(timer);
    };
  }, [simActive, simulationRoute, simSpeed, driverVehicleType, activeDriverRide?.id]);

  const handleToggleSimulation = useCallback(() => {
    if (!simulationRoute) return;
    if (simActive) {
      setSimActive(false);
      return;
    }
    if (simProgressRef.current >= simulationRoute.totalMeters - 0.5) {
      simProgressRef.current = 0;
      simPrevStopIdxRef.current = null;
      setSimProgressMeters(0);
    }
    setSimActive(true);
    setAutoShareLocation(false);
  }, [simulationRoute, simActive]);

  const handleResetSimulation = useCallback(() => {
    simProgressRef.current = 0;
    simPrevStopIdxRef.current = null;
    setSimActive(false);
    setSimProgressMeters(0);
    setDismissedArrivalStopIdx(null);
    if (simStartAnchor && activeDriverRide) {
      setDriverGpsCoords(simStartAnchor);
      void updateDriverLocation(activeDriverRide.id, simStartAnchor);
      setLocStatus('GPS simulation reset to start');
    }
  }, [simStartAnchor, activeDriverRide, updateDriverLocation]);

  const handleVerifyAndStartRide = async (ride: RideRequest) => {
    setPinError('');
    clearActionError();
    const enteredPin = ridePinInputs[ride.id] || '';
    const check = verifyRideStartPin(ride.startPin, enteredPin);
    if (!check.valid) {
      setPinError(check.messageHi);
      return;
    }
    const ok = await driverStartRide(ride.id, enteredPin);
    if (!ok) {
      setPinError(t('wrongPinError'));
    } else {
      setRidePinInputs((prev) => {
        const next = { ...prev };
        delete next[ride.id];
        return next;
      });
    }
  };

  // Fetch driver's current GPS location once on open and whenever Driver taps "My GPS"
  const fetchDriverGpsOnly = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setDriverGpsCoords((prev) => prev ?? townFallbackCenter);
      return;
    }

    setIsUpdatingLoc(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const coords: Coordinates = {
          lat: Number(position.coords.latitude.toFixed(5)),
          lng: Number(position.coords.longitude.toFixed(5)),
        };
        setDriverGpsCoords(coords);
        setHasRealDriverGps(true);
        setIsUpdatingLoc(false);
        setLocStatus(`Live GPS ready (${formatCoordinates(coords)})`);
        const area = await reverseGeocodeLocationOsm(coords);
        if (area) setDriverAreaLabel(area);
      },
      () => {
        setIsUpdatingLoc(false);
        setDriverGpsCoords((prev) => prev ?? townFallbackCenter);
      },
      {
        enableHighAccuracy: true,
        timeout: 7000,
        maximumAge: 15000,
      }
    );
  }, [townFallbackCenter]);

  useEffect(() => {
    fetchDriverGpsOnly();
  }, [fetchDriverGpsOnly]);

  // Whenever driver's location updates, download nearby road key points (non-Mappls OSM/Photon)
  useEffect(() => {
    const center = driverGpsCoords ?? townFallbackCenter;
    const cellKey = `${center.lat.toFixed(2)},${center.lng.toFixed(2)}`;
    if (lastFetchedAreaCellRef.current === cellKey) return;
    lastFetchedAreaCellRef.current = cellKey;

    let cancelled = false;
    downloadNearbyKeyPoints(center).then((pts) => {
      if (!cancelled) {
        setNearbyKeyPoints(pts);
      }
    });
    if (!driverAreaLabel) {
      reverseGeocodeLocationOsm(center).then((area) => {
        if (!cancelled && area) setDriverAreaLabel(area);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [driverGpsCoords?.lat, driverGpsCoords?.lng, townFallbackCenter, driverAreaLabel]);

  // Download a local road path & key points to website cache when driver uses map near a key hub
  const downloadPathToKeyPoint = useCallback(
    async (kp: RouteKeyPoint) => {
      const origin = driverGpsCoords ?? townFallbackCenter;
      if (
        Math.abs(origin.lat - kp.coords.lat) < 0.002 &&
        Math.abs(origin.lng - kp.coords.lng) < 0.002
      ) {
        return;
      }
      const existing = findMatchingSavedPath(savedRoutePaths, origin, kp.coords);
      if (existing) {
        setPreviewedPath(existing.path);
        setPathSourceStatus('loaded-from-website');
        return;
      }
      setPathSourceStatus('downloading');
      const downloaded = await downloadRoadPathFromMap({
        origin,
        destination: kp.coords,
        originLabel: driverAreaLabel || 'Driver GPS',
        destinationLabel: kp.label,
        downloadedByUid: userProfile?.uid || 'driver',
        downloadedByName: userProfile?.name || 'Driver',
      });
      const saved = await saveRoutePath(downloaded);
      setPreviewedPath(saved);
      setPathSourceStatus('saved-new');
    },
    [
      driverGpsCoords,
      townFallbackCenter,
      savedRoutePaths,
      driverAreaLabel,
      userProfile?.uid,
      userProfile?.name,
      saveRoutePath,
    ]
  );

  // Auto-download first local corridor once when driver opens map and website cache is empty
  const autoSeededRef = useRef(false);
  useEffect(() => {
    if (autoSeededRef.current || featuredRide || savedRoutePaths.length > 0 || nearbyKeyPoints.length === 0) {
      return;
    }
    const candidate = nearbyKeyPoints.find((kp) => kp.distanceFromStartKm >= 0.6);
    if (!candidate) return;
    autoSeededRef.current = true;
    void downloadPathToKeyPoint(candidate);
  }, [featuredRide, savedRoutePaths.length, nearbyKeyPoints, downloadPathToKeyPoint]);

  // Automatic Route Path Load (from Website) OR Download & Save (to Website) for featured ride
  useEffect(() => {
    if (!featuredRide) {
      setActivePath(null);
      setPathSourceStatus(previewedPath ? 'loaded-from-website' : 'idle');
      return;
    }

    const origin = featuredRide.pickupCoords ?? townFallbackCenter;
    const destination = featuredRide.dropCoords;
    if (!destination) {
      setActivePath(null);
      setPathSourceStatus('idle');
      return;
    }

    const existing = findMatchingSavedPath(savedRoutePaths, origin, destination);
    if (existing) {
      setActivePath(existing.path);
      setPathSourceStatus(
        downloadedCorridorsRef.current.has(existing.path.corridorKey)
          ? 'saved-new'
          : 'loaded-from-website'
      );
      if (!bumpedCorridorsRef.current.has(existing.path.corridorKey)) {
        bumpedCorridorsRef.current.add(existing.path.corridorKey);
        void incrementRoutePathHit(existing.path);
      }
      return;
    }

    let cancelled = false;
    setPathSourceStatus('downloading');
    downloadRoadPathFromMap({
      origin,
      destination,
      originLabel: featuredRide.pickupLandmark,
      destinationLabel: featuredRide.dropLandmark,
      downloadedByUid: userProfile?.uid || 'driver',
      downloadedByName: userProfile?.name || 'Driver',
    }).then(async (downloaded) => {
      if (cancelled) return;
      downloadedCorridorsRef.current.add(downloaded.corridorKey);
      bumpedCorridorsRef.current.add(downloaded.corridorKey);
      const saved = await saveRoutePath(downloaded);
      if (!cancelled) {
        setActivePath(saved);
        setPathSourceStatus('saved-new');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    featuredRide?.id,
    featuredRide?.pickupCoords?.lat,
    featuredRide?.pickupCoords?.lng,
    featuredRide?.dropCoords?.lat,
    featuredRide?.dropCoords?.lng,
    savedRoutePaths,
    previewedPath,
    townFallbackCenter,
    userProfile?.uid,
    userProfile?.name,
    saveRoutePath,
    incrementRoutePathHit,
  ]);

  const handleForceRedownload = useCallback(async () => {
    const targetPath = activePath ?? previewedPath;
    const origin = featuredRide?.pickupCoords ?? targetPath?.originCoords;
    const destination = featuredRide?.dropCoords ?? targetPath?.destinationCoords;
    if (!origin || !destination) return;

    setPathSourceStatus('downloading');
    const downloaded = await downloadRoadPathFromMap({
      origin,
      destination,
      originLabel: featuredRide?.pickupLandmark || targetPath?.originLabel || 'Pickup',
      destinationLabel: featuredRide?.dropLandmark || targetPath?.destinationLabel || 'Drop',
      downloadedByUid: userProfile?.uid || 'driver',
      downloadedByName: userProfile?.name || 'Driver',
    });
    downloadedCorridorsRef.current.add(downloaded.corridorKey);
    const saved = await saveRoutePath(downloaded);
    if (featuredRide) {
      setActivePath(saved);
    } else {
      setPreviewedPath(saved);
    }
    setPathSourceStatus('saved-new');
  }, [
    activePath,
    previewedPath,
    featuredRide,
    userProfile?.uid,
    userProfile?.name,
    saveRoutePath,
  ]);

  const shareCurrentGpsLocation = useCallback(
    (rideId: string) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setLocStatus(t('gpsUnavailableDriver'));
        return;
      }

      setIsUpdatingLoc(true);
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const coords: Coordinates = {
            lat: Number(position.coords.latitude.toFixed(5)),
            lng: Number(position.coords.longitude.toFixed(5)),
          };
          setDriverGpsCoords(coords);
          setHasRealDriverGps(true);
          await updateDriverLocation(rideId, coords);
          if (activePath) {
            await recordDriverPathPoint(activePath.corridorKey || activePath.id, coords);
          }
          setLocStatus(`${t('liveGpsLocked')} (${formatCoordinates(coords)})`);
          setIsUpdatingLoc(false);
        },
        (error) => {
          setIsUpdatingLoc(false);
          setLocStatus(
            error.code === error.PERMISSION_DENIED
              ? t('gpsDeniedDriver')
              : t('gpsWeakDriver')
          );
        },
        {
          enableHighAccuracy: true,
          timeout: 8000,
          maximumAge: 15000,
        }
      );
    },
    [updateDriverLocation, recordDriverPathPoint, activePath]
  );

  // Auto-update every 20 seconds (free-tier friendly, NOT every 1 second) while enabled on active ride
  useEffect(() => {
    if (
      !autoShareLocation ||
      !activeDriverRide ||
      (activeDriverRide.status !== 'accepted' && activeDriverRide.status !== 'started')
    ) {
      return;
    }

    const rideId = activeDriverRide.id;
    shareCurrentGpsLocation(rideId);
    const intervalId = window.setInterval(() => {
      shareCurrentGpsLocation(rideId);
    }, 20000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [autoShareLocation, activeDriverRide?.id, activeDriverRide?.status, shareCurrentGpsLocation]);

  const displayedMapPath = featuredRide ? activePath : previewedPath;

  const renderRideCard = (ride: RideRequest, isActive: boolean) => {
    const vehicle = getVehicleConfig(ride.vehicleType, fareSettings);
    const navTargetCoords =
      ride.status === 'started'
        ? ride.dropCoords ?? townFallbackCenter
        : ride.pickupCoords ?? townFallbackCenter;
    const navTargetLabel =
      ride.status === 'started' ? ride.dropLandmark : ride.pickupLandmark;
    const navUrls = buildNavigationUrls(navTargetCoords, navTargetLabel);

    return (
      <section
        key={ride.id}
        aria-label={isActive ? 'Active assigned ride' : 'Incoming ride request'}
        className="rounded-2xl border-2 border-slate-900 bg-white p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <VehicleIcon type={ride.vehicleType} className="h-11 w-14 shrink-0" />
            <div>
              <p className="text-xs font-bold text-amber-700">
                {ride.status === 'searching' &&
                  (ride.rideMode === 'shared'
                    ? t('newSharedRequest')
                    : t('newSoloRequest'))}
                {ride.status === 'accepted' && t('rideAcceptedReachPickup')}
                {ride.status === 'started' && t('rideRunning')}
              </p>
              <h2 className="font-display text-lg font-extrabold text-slate-900">
                {vehicle.name} · {ride.distanceKm.toFixed(1)} km
                {ride.rideMode === 'shared' ? ` · ${t('sharedShort')}` : ` · ${t('soloShort')}`}
              </h2>
            </div>
          </div>

          <div className="text-right">
            <p className="text-xs font-semibold text-slate-500">{t('cashFare')}</p>
            <p className="font-display text-2xl font-extrabold text-slate-900 tabular-nums">
              ₹{ride.fareInr}
            </p>
          </div>
        </div>

        {/* Rider Info */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-3.5 text-sm">
          <div className="flex items-center gap-2 font-bold text-slate-800">
            <User className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <span>{ride.riderName}</span>
            <span className="font-mono text-xs font-normal text-slate-500">
              · {ride.id.slice(0, 8)}
            </span>
          </div>
          {ride.riderPhone && (
            <a
              href={`tel:${ride.riderPhone}`}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
            >
              <Phone className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span>{ride.riderPhone}</span>
            </a>
          )}
        </div>

        {/* Pickup & Drop Details (Hairline separated, no nested card box) */}
        <div className="divide-y divide-slate-100">
          <div className="flex items-start gap-2.5 py-3.5">
            <LocateFixed className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-slate-500">{t('pickupLandmark')}</p>
              <p className="text-base font-extrabold text-slate-900">{ride.pickupLandmark}</p>
              <p className="font-mono text-xs text-slate-500 tabular-nums">
                {ride.hasGpsLock
                  ? `GPS: ${formatCoordinates(ride.pickupCoords)}`
                  : t('manualLandmarkEntry')}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 py-3.5">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-slate-500">{t('dropPointLabel')}</p>
              <p className="text-base font-extrabold text-slate-900">{ride.dropLandmark}</p>
            </div>
          </div>
        </div>

        {/* Live Location Share (20s) + Turn-by-Turn Navigation */}
        {(ride.status === 'accepted' || ride.status === 'started') && (
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={isUpdatingLoc}
                onClick={() => shareCurrentGpsLocation(ride.id)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-emerald-700 bg-emerald-50 px-3.5 py-2 text-xs font-extrabold text-emerald-950 transition hover:bg-emerald-100 disabled:opacity-60 whitespace-nowrap"
              >
                <Compass className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <span>{isUpdatingLoc ? t('updating') : t('updateLocation')}</span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={autoShareLocation}
                onClick={() => setAutoShareLocation((prev) => !prev)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition whitespace-nowrap ${
                  autoShareLocation
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{autoShareLocation ? t('autoShareOn') : t('autoShare')}</span>
              </button>
            </div>

            {locStatus && (
              <p className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                {locStatus}
              </p>
            )}

            <div>
              <a
                href={navUrls.googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-extrabold text-slate-900 transition hover:bg-slate-50 whitespace-nowrap"
              >
                <span>{t('openGoogleMaps')}</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        )}

        {/* Primary Trip Lifecycle Buttons */}
        <div className="mt-4 border-t border-slate-100 pt-4">
          {ride.status === 'searching' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                disabled={isBusy || !driverEligibility.allowed}
                onClick={() => driverAcceptRide(ride.id)}
                className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-3 text-base font-extrabold text-white transition hover:bg-emerald-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-55"
              >
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                <span>
                  {isBusy
                    ? t('accepting')
                    : !driverEligibility.allowed
                    ? t('verifyMobileToAccept')
                    : t('acceptRide')}
                </span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => driverSkipRide(ride.id)}
                className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-5 py-3 text-base font-bold text-rose-800 transition hover:bg-rose-100"
              >
                <XCircle className="h-5 w-5" aria-hidden="true" />
                <span>{t('reject')}</span>
              </button>
            </div>
          )}

          {ride.status === 'accepted' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5">
                <label
                  htmlFor={`driver-ride-pin-${ride.id}`}
                  className="flex items-center gap-1.5 text-xs font-extrabold text-amber-950"
                >
                  <KeyRound className="h-4 w-4 text-amber-700" aria-hidden="true" />
                  <span>{t('enterStartPinLabel')}</span>
                </label>
                <input
                  id={`driver-ride-pin-${ride.id}`}
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={ridePinInputs[ride.id] || ''}
                  onChange={(e) => {
                    const clean = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
                    setRidePinInputs((prev) => ({ ...prev, [ride.id]: clean }));
                    if (pinError) setPinError('');
                    if (actionError) clearActionError();
                  }}
                  placeholder={t('pinPlaceholder')}
                  aria-label="Enter 4-digit ride start PIN from rider"
                  className="mt-2 min-h-[46px] w-full rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-center font-mono text-lg font-extrabold tracking-[0.3em] text-slate-900 placeholder:tracking-normal placeholder:text-xs placeholder:font-sans focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
                {(pinError || actionError) && (
                  <p
                    role="alert"
                    className="mt-2 flex items-center gap-1.5 text-xs font-bold text-rose-700"
                  >
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{pinError || actionError}</span>
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => handleVerifyAndStartRide(ride)}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3.5 text-base font-extrabold text-slate-950 transition hover:bg-amber-400 active:scale-[0.99] disabled:opacity-60"
              >
                <Navigation className="h-5 w-5" aria-hidden="true" />
                <span>{t('verifyPinAndStart')}</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => setReassignTargetRideId(ride.id)}
                className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-2 text-xs font-bold text-rose-800 transition hover:bg-rose-100 disabled:opacity-60"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('reassignRide')}</span>
              </button>
            </div>
          )}

          {(ride.status === 'accepted' || ride.status === 'started') && (
            <div className="mt-3">
              <QuickChatStrip
                messages={ride.quickMessages ?? []}
                role="driver"
                disabled={isBusy}
                onSend={(text) => {
                  void sendQuickMessage(ride.id, text, 'driver');
                }}
              />
            </div>
          )}

          {ride.status === 'started' && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                setAutoShareLocation(false);
                void driverCompleteRide(ride.id);
              }}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3.5 text-base font-extrabold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60"
            >
              <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              <span>{t('completeAndCollect')} ₹{ride.fareInr}</span>
            </button>
          )}
        </div>
      </section>
    );
  };

  const renderPoolMatchCard = (match: PoolMatchCandidate) => {
    const ride = match.ride;
    const isExact = match.matchTier === 'exact_nearby';
    return (
      <article
        key={ride.id}
        data-testid={`pool-match-${ride.id}`}
        className="rounded-2xl border border-emerald-300 bg-emerald-50/40 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-emerald-200/70 pb-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-900">
              <Users className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>
                {isExact
                  ? `${t('nearbyMatchLabel')} · ${match.matchDistanceMeters} m ${t('awayLabel')}`
                  : `${t('onRouteMatchLabel')} · ${match.matchDistanceMeters} m ${t('offPathLabel')}`}
              </span>
            </p>
            <h3 className="mt-0.5 font-display text-base font-extrabold text-slate-900">
              {ride.riderName} · +{match.addedDetourKm.toFixed(1)} km {t('detourLabel')} · ~{match.pickupEtaMins} min
            </h3>
          </div>
          <div className="sm:text-right">
            <p className="font-display text-xl font-extrabold text-emerald-800 tabular-nums">
              +₹{ride.fareInr}
            </p>
            <p className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
              {t('poolTotalLabel')} ₹{match.projectedCombinedFareInr}
            </p>
          </div>
        </div>

        <div className="mt-3 space-y-1.5 text-xs">
          <div className="flex items-start gap-2">
            <LocateFixed className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
            <span className="font-bold text-slate-900">{t('pickup')}: {ride.pickupLandmark}</span>
          </div>
          <div className="flex items-start gap-2">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            <span className="font-bold text-slate-900">{t('drop')}: {ride.dropLandmark}</span>
          </div>
          <p className="font-mono text-[11px] font-semibold text-emerald-800 tabular-nums pt-0.5">
            {match.projectedKmSaved > 0
              ? `${t('savesLabel')} ${match.projectedKmSaved.toFixed(1)} km ${t('vsSeparateTrips')}`
              : t('fitsAlongRoute')}
          </p>
        </div>

        <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
          <button
            type="button"
            disabled={isBusy || !driverEligibility.allowed}
            onClick={() =>
              driverAcceptRide(ride.id, {
                matchTier: match.matchTier,
                matchDistanceMeters: match.matchDistanceMeters,
              })
            }
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-emerald-800 disabled:opacity-55"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>{t('acceptIntoPool')} (+₹{ride.fareInr})</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => driverSkipRide(ride.id)}
            className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <XCircle className="h-4 w-4" aria-hidden="true" />
            <span>{t('skipMatch')}</span>
          </button>
        </div>
      </article>
    );
  };

  const renderOrderedPoolQueue = () => {
    if (!activeDriverPoolPlan || activeDriverRides.length === 0) return null;
    return (
      <section
        aria-label="Ordered multi-stop pool queue"
        data-testid="driver-pool-queue"
        className="rounded-2xl border-2 border-slate-900 bg-white p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-800">
              <Users className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>
                {t('activePoolLabel')} · {activeDriverRides.length}{' '}
                {activeDriverRides.length === 1 ? t('passengerLabel') : t('passengersLabel')} · {t('seatsLabel')}{' '}
                {activeDriverPoolPlan.usedSeats}/{activeDriverPoolPlan.maxSeats}
              </span>
            </p>
            <h2 className="mt-0.5 font-display text-lg font-extrabold text-slate-900">
              {t('shortestDetourQueue')} ({activeDriverPoolPlan.stops.length} {t('stopsLabel')})
            </h2>
            <p className="mt-0.5 font-mono text-xs font-semibold text-slate-600 tabular-nums">
              {activeDriverPoolPlan.totalRouteKm.toFixed(1)} km · ~{activeDriverPoolPlan.totalEtaMins} min
              {activeDriverPoolPlan.kmSaved > 0
                ? ` · ${t('savedLabel')} ${activeDriverPoolPlan.kmSaved.toFixed(1)} km`
                : ''}
            </p>
          </div>
          <div className="sm:text-right">
            <p className="text-xs font-semibold text-slate-500">{t('combinedPayout')}</p>
            <p className="font-display text-2xl font-extrabold text-slate-900 tabular-nums">
              ₹{activeDriverPoolPlan.combinedFareInr}
            </p>
          </div>
        </div>

        {/* Shared GPS Broadcast + Navigation for primary stop */}
        {(() => {
          const nextStop = activeDriverPoolPlan.stops[0];
          const primaryRideId = nextStop?.rideId || activeDriverRides[0].id;
          const navUrls = nextStop
            ? buildNavigationUrls(nextStop.coords, nextStop.landmark)
            : null;
          return (
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-3.5">
              <button
                type="button"
                disabled={isUpdatingLoc}
                onClick={() => shareCurrentGpsLocation(primaryRideId)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-extrabold text-emerald-950 hover:bg-emerald-100 disabled:opacity-60"
              >
                <Compass className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <span>{isUpdatingLoc ? t('updating') : t('updateGpsAllRiders')}</span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={autoShareLocation}
                onClick={() => setAutoShareLocation((prev) => !prev)}
                className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                  autoShareLocation
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{autoShareLocation ? t('autoShareOn') : t('autoShareOff')}</span>
              </button>
              {navUrls && (
                <a
                  href={navUrls.googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 hover:bg-slate-50"
                >
                  <span>{t('nextStopMaps')}</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
              {locStatus && (
                <p className="w-full font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
                  {locStatus}
                </p>
              )}
            </div>
          );
        })()}

        {pinError && (
          <p
            role="alert"
            className="mt-3 flex items-center gap-1.5 rounded-xl bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{pinError}</span>
          </p>
        )}

        <ol className="divide-y divide-slate-100" aria-label="Optimized stop sequence">
          {activeDriverPoolPlan.stops.map((stop) => {
            const ride = activeDriverRides.find((r) => r.id === stop.rideId);
            if (!ride) return null;
            const isPickup = stop.type === 'pickup';
            return (
              <li key={`${stop.rideId}-${stop.type}`} className="py-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <span
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white tabular-nums ${
                        isPickup ? 'bg-emerald-700' : 'bg-amber-600'
                      }`}
                    >
                      {stop.stopIndex}
                    </span>
                    <div className="min-w-0">
                      <p
                        className={`text-[11px] font-extrabold uppercase tracking-wide ${
                          isPickup ? 'text-emerald-800' : 'text-amber-800'
                        }`}
                      >
                        {isPickup ? t('pickup') : t('drop')} · {stop.riderName}
                        {stop.matchTier === 'exact_nearby' ? ` · ${t('within50m')}` : ''}
                        {stop.matchTier === 'corridor_nearby' ? ` · ${t('onRouteLabel')}` : ''}
                      </p>
                      <p className="text-sm font-extrabold text-slate-900">{stop.landmark}</p>
                      <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                        +{stop.legDistanceKm.toFixed(2)} km · ETA ~{stop.etaMins} min · ₹{stop.fareInr}
                      </p>
                    </div>
                  </div>
                  {stop.riderPhone && (
                    <a
                      href={`tel:${stop.riderPhone}`}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Phone className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      <span>{t('callLabel')}</span>
                    </a>
                  )}
                </div>

                {isPickup && ride.status === 'accepted' && (
                  <div className="flex flex-wrap items-center gap-2 pl-10">
                    <input
                      id={`pool-pin-${ride.id}`}
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={ridePinInputs[ride.id] || ''}
                      onChange={(e) => {
                        const clean = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
                        setRidePinInputs((prev) => ({ ...prev, [ride.id]: clean }));
                        if (pinError) setPinError('');
                        if (actionError) clearActionError();
                      }}
                      placeholder={`${stop.riderName} · ${t('pinPlaceholder')}`}
                      aria-label={`Enter 4-digit start PIN for ${stop.riderName}`}
                      className="min-h-[44px] min-w-[180px] flex-1 sm:flex-none sm:w-52 rounded-lg border border-amber-300 bg-amber-50/50 px-3 py-1.5 text-center font-mono text-base font-extrabold tracking-[0.2em] text-slate-900 placeholder:tracking-normal placeholder:text-xs placeholder:font-sans focus:border-slate-900 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleVerifyAndStartRide(ride)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-60 whitespace-nowrap"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('verifyAndBoard')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setReassignTargetRideId(ride.id)}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('reassignRide')}</span>
                    </button>
                  </div>
                )}

                {!isPickup && (
                  <div className="pl-10">
                    {ride.status === 'started' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          if (activeDriverRides.length <= 1) {
                            setAutoShareLocation(false);
                          }
                          void driverCompleteRide(ride.id);
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                        <span>{t('dropAndCollect')} ₹{ride.fareInr}</span>
                      </button>
                    ) : (
                      <p className="text-xs font-semibold text-slate-500">
                        {stop.riderName} · {t('boardBeforeDrop')}
                      </p>
                    )}
                  </div>
                )}

                {isPickup && (ride.status === 'accepted' || ride.status === 'started') && (
                  <div className="pl-10">
                    <QuickChatStrip
                      messages={ride.quickMessages ?? []}
                      role="driver"
                      disabled={isBusy}
                      compact
                      onSend={(text) => {
                        void sendQuickMessage(ride.id, text, 'driver');
                      }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    );
  };

  return (
    <div className="space-y-4">
      {!driverEligibility.allowed && (
        <section
          role="alert"
          aria-label="Driver verification required"
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 text-xs ${
            driverEligibility.reason === 'driver_blocked'
              ? 'border-rose-300 bg-rose-50 text-rose-950'
              : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-extrabold text-sm">
                {driverEligibility.reason === 'driver_blocked'
                  ? t('driverAccountSuspended')
                  : t('mobileVerificationRequired')}
              </p>
              <p className="mt-0.5 font-medium">{driverEligibility.messageHi}</p>
            </div>
          </div>
          {driverEligibility.reason === 'phone_unverified' && onOpenAccount && (
            <button
              type="button"
              onClick={onOpenAccount}
              className="min-h-[42px] shrink-0 rounded-xl bg-slate-900 px-4 py-2 text-xs font-extrabold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              {t('verifyMobileBtn')}
            </button>
          )}
        </section>
      )}
      {/* Driver Duty Console Header + Tabular Today KPIs */}
      <section
        aria-label="Driver duty console"
        className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <p className="text-xs font-semibold text-slate-500">
              {t('driverConsole')} · {userProfile?.name || t('driverWord')}
            </p>
            <h1 className="mt-0.5 font-display text-xl font-extrabold text-slate-900 sm:text-2xl">
              {isDriverOnline ? t('onlineDuty') : t('offlineDuty')}
            </h1>
            <p className="mt-0.5 text-xs text-slate-600">
              {isDriverOnline
                ? `${currentVehicleConfig.name} · ${t('driverOnlySelectedVehicle')}`
                : t('driverOfflinePrompt')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="driver-sound-toggle"
              aria-pressed={!soundMuted}
              onClick={handleToggleSoundMute}
              className={`inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition whitespace-nowrap ${
                soundMuted
                  ? 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
              }`}
            >
              {soundMuted ? (
                <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{soundMuted ? t('soundMuted') : t('soundOn')}</span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={isDriverOnline}
              onClick={toggleDriverOnline}
              className={`inline-flex min-h-[48px] items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold transition whitespace-nowrap shrink-0 ${
                isDriverOnline
                  ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                  : 'border border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200'
              }`}
            >
              <Power className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{isDriverOnline ? t('onlineTapOff') : t('offlineGoOn')}</span>
            </button>
          </div>
        </div>

        {/* Hairline 2-Column KPI Strip */}
        <div
          aria-label="Today's rides and earnings"
          className="grid grid-cols-2 divide-x divide-slate-100 border-b border-slate-100 py-4"
        >
          <div className="pr-4">
            <p className="text-xs font-semibold text-slate-500">{t('todayRides')}</p>
            <p className="mt-1 font-display text-3xl font-extrabold text-slate-900 tabular-nums">
              {driverEarnings.ridesCount}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">{t('completedTrips')}</p>
          </div>

          <div className="pl-4 sm:pl-6">
            <p className="text-xs font-semibold text-slate-500">{t('todayCash')}</p>
            <p className="mt-1 flex items-center font-display text-3xl font-extrabold text-emerald-800 tabular-nums">
              <IndianRupee className="h-6 w-6 shrink-0" aria-hidden="true" />
              <span>{driverEarnings.totalCash}</span>
            </p>
            <p className="mt-0.5 text-xs text-slate-500">{t('cashCollected')}</p>
          </div>
        </div>

        {/* Driver Vehicle Type Filter */}
        <div className="pt-4">
          <p className="text-xs font-semibold text-slate-500">
            {t('yourVehicleFilter')}
          </p>
          <div
            className="mt-2 grid grid-cols-3 gap-2"
            role="radiogroup"
            aria-label="Driver vehicle filter"
          >
            {(CONFIG.VEHICLES as VehicleConfig[]).map((v) => {
              const selected = driverVehicleType === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setDriverVehicleType(v.id)}
                  className={`flex min-h-[44px] items-center justify-center rounded-xl border px-3 py-2 text-xs font-bold transition whitespace-nowrap ${
                    selected
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <span>{v.name}</span>
                </button>
              );
            })}
          </div>

          {/* Live Seat Occupancy & Pool Status */}
          <div
            data-testid="driver-seat-occupancy"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs"
          >
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Users className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>
                {canVehiclePool
                  ? `${currentVehicleConfig.name} · ${usedSeatsCount}/${maxVehicleSeats} ${t('seatsFilled')}`
                  : `${currentVehicleConfig.name} · 1 ${t('seatLabel')} · ${t('soloOnly')}`}
              </span>
            </div>
            {canVehiclePool && (
              <span className="font-mono text-[11px] font-bold text-emerald-800 tabular-nums">
                {t('openSeats')}: {openSeatsCount} · 50m–250m
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Live Non-Mappls Driver Map: Always visible with Driver GPS, Key Points & Website Saved Paths */}
      <DriverRouteMap
        driverCoords={
          featuredRide?.driverCoords ??
          (hasRealDriverGps ? driverGpsCoords : featuredRide || displayedMapPath ? null : driverGpsCoords ?? townFallbackCenter)
        }
        driverAreaLabel={driverAreaLabel}
        pickupCoords={featuredRide ? featuredRide.pickupCoords ?? townFallbackCenter : displayedMapPath?.originCoords ?? null}
        pickupLabel={featuredRide?.pickupLandmark ?? displayedMapPath?.originLabel}
        dropCoords={featuredRide ? featuredRide.dropCoords ?? null : displayedMapPath?.destinationCoords ?? null}
        dropLabel={featuredRide?.dropLandmark ?? displayedMapPath?.destinationLabel}
        poolStops={
          (simActive || simProgressMeters > 0) && lockedSimStops.length >= 2
            ? lockedSimStops
            : activeDriverPoolPlan?.stops
        }
        activePath={displayedMapPath}
        pathSourceStatus={pathSourceStatus}
        savedRoutePaths={savedRoutePaths}
        nearbyKeyPoints={nearbyKeyPoints}
        isLocatingGps={isUpdatingLoc}
        onRefreshGps={() => {
          if (activeDriverRide && (activeDriverRide.status === 'accepted' || activeDriverRide.status === 'started')) {
            shareCurrentGpsLocation(activeDriverRide.id);
          } else {
            fetchDriverGpsOnly();
          }
        }}
        onRedownloadPath={handleForceRedownload}
        onDownloadPathToPoint={(kp) => {
          void downloadPathToKeyPoint(kp);
        }}
        onSelectSavedPath={(path) => {
          setPreviewedPath((curr) => (curr?.corridorKey === path.corridorKey ? null : path));
          setPathSourceStatus('loaded-from-website');
        }}
        canSimulate={canSimulateGps}
        simulationActive={simActive}
        simulationFrame={simProgressMeters > 0 || simActive ? simulationFrame : null}
        simulationSpeed={simSpeed}
        onToggleSimulation={handleToggleSimulation}
        onResetSimulation={handleResetSimulation}
        onChangeSimulationSpeed={setSimSpeed}
        roadSnapped={Boolean(simRoadPolyline && simRoadPolyline.length >= 2)}
      />

      {/* Stop Arrival Action Prompt Banner when GPS simulation reaches a pickup or drop */}
      {simulationFrame?.isArrivedAtStop &&
        simulationFrame.nextStop &&
        dismissedArrivalStopIdx !== simulationFrame.nextStop.stopIndex &&
        (() => {
          const arrivedStop = simulationFrame.nextStop;
          const arrivedRide = activeDriverRides.find((r) => r.id === arrivedStop.rideId);
          const isPickup = arrivedStop.type === 'pickup';
          return (
            <section
              role="status"
              data-testid="arrival-prompt-banner"
              className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 p-4 shadow-sm ${
                isPickup
                  ? 'border-amber-500 bg-amber-50 text-amber-950'
                  : 'border-emerald-600 bg-emerald-50 text-emerald-950'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <BellRing className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-extrabold">
                    #{arrivedStop.stopIndex} {isPickup ? t('pickup') : t('drop')} · {arrivedStop.riderName}
                  </p>
                  <p className="mt-0.5 text-xs font-semibold">
                    {isPickup ? t('arrivedPromptPickup') : t('arrivedPromptDrop')}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isPickup && arrivedRide && arrivedRide.status === 'accepted' && (
                  <button
                    type="button"
                    onClick={() => {
                      const el = document.getElementById(`pool-pin-${arrivedRide.id}`);
                      if (el instanceof HTMLInputElement) {
                        el.focus();
                        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      }
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>PIN</span>
                  </button>
                )}
                {!isPickup && arrivedRide && arrivedRide.status === 'started' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      if (activeDriverRides.length <= 1) {
                        setAutoShareLocation(false);
                      }
                      void driverCompleteRide(arrivedRide.id);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>{t('dropAndCollect')} ₹{arrivedRide.fareInr}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDismissedArrivalStopIdx(arrivedStop.stopIndex)}
                  className="inline-flex min-h-[38px] items-center rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                >
                  {t('continueDriving')}
                </button>
              </div>
            </section>
          );
        })()}

      {/* Active Pool Matches (50m-250m on-route suggestions) */}
      {isDriverOnline && rankedPoolMatches.length > 0 && (
        <div className="space-y-3" data-testid="driver-pool-matches">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-extrabold uppercase tracking-wide text-emerald-900">
              {t('bestPoolMatches')} · {rankedPoolMatches.length}
            </h2>
            <span className="font-mono text-[11px] font-bold text-slate-500 tabular-nums">
              {t('openSeats')}: {openSeatsCount}
            </span>
          </div>
          {rankedPoolMatches.map((match) => renderPoolMatchCard(match))}
        </div>
      )}

      {/* Active Driver Ride(s) OR Fresh Requests OR Clean Waiting State */}
      {activeDriverRides.length > 1 || (activeDriverRide?.rideMode === 'shared' && activeDriverPoolPlan) ? (
        renderOrderedPoolQueue()
      ) : activeDriverRide ? (
        renderRideCard(activeDriverRide, true)
      ) : isDriverOnline && standaloneIncomingRides.length > 0 ? (
        <div className="space-y-4">
          <div className="px-1">
            <h2 className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
              {t('freshTrips')} · {standaloneIncomingRides.length}
            </h2>
          </div>
          {standaloneIncomingRides.map((ride) => renderRideCard(ride, false))}
        </div>
      ) : (
        <section
          aria-label="Waiting for ride requests"
          className="rounded-2xl border border-slate-200/90 bg-white p-7 text-center"
        >
          <p className="font-display text-base font-extrabold text-slate-900">
            {!isDriverOnline
              ? t('driverOfflineTitle')
              : `${t('noIncomingForVehiclePrefix')} "${currentVehicleConfig.name}" ${t('noIncomingForVehicleSuffix')}`}
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600">
            {!isDriverOnline
              ? t('driverOfflineSubtitle')
              : t('waitingOnlineHint')}
          </p>
        </section>
      )}

      <CancelReasonDialog
        open={Boolean(reassignTargetRideId)}
        role="driver"
        isBusy={isBusy}
        onClose={() => setReassignTargetRideId(null)}
        onConfirm={(reason) => {
          const targetId = reassignTargetRideId;
          setReassignTargetRideId(null);
          if (targetId) {
            void driverReleaseAndReassign(targetId, reason);
          }
        }}
      />
    </div>
  );
};
