import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, LocateFixed, Minus, Navigation, Pause, Play, Plus, Route as RouteIcon } from 'lucide-react';
import { CONFIG } from '../config.js';
import { useLanguage } from '../context/LanguageContext';
import type { Coordinates, RideRequest, SavedRoutePath } from '../types/ride';
import {
  buildDefaultDriverStartCoords,
  buildSimulationRoute,
  computeBearingDeg,
  computeStepMeters,
  DEFAULT_SIM_SPEED_KMPH,
  formatSimulationDistance,
  sampleSimulationFrame,
} from '../utils/gpsSimulation';
import { optimizePoolStops } from '../utils/multiRideEngine';
import { calculateDistanceKm } from '../utils/rideLogic';
import { getMapTileUrl } from '../utils/mapTiles';
import {
  downloadRoadPathFromMap,
  fetchMultiStopRoadPolyline,
  findMatchingSavedPath,
} from '../utils/routePathEngine';
import { computeLiveTripCountdown } from '../utils/tripSafety';

interface ActiveRiderMapProps {
  ride: RideRequest;
  poolRides?: RideRequest[];
  savedRoutePaths: SavedRoutePath[];
  onSaveRoutePath?: (path: SavedRoutePath) => Promise<SavedRoutePath>;
  fallbackCenter?: Coordinates;
}

function lngToWorldX(lng: number, zoom: number): number {
  return ((lng + 180) / 360) * 256 * Math.pow(2, zoom);
}

function latToWorldY(lat: number, zoom: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.max(-0.9999, Math.min(0.9999, sin));
  return (
    (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) *
    256 *
    Math.pow(2, zoom)
  );
}

function computeFitView(points: Coordinates[], width: number, height: number): {
  center: Coordinates;
  zoom: number;
} {
  if (points.length === 0) {
    return { center: CONFIG.TOWN_DEFAULT_CENTER, zoom: 14 };
  }
  if (points.length === 1) {
    return { center: points[0], zoom: 15 };
  }

  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);

  const center = {
    lat: (minLat + maxLat) / 2,
    lng: (minLng + maxLng) / 2,
  };

  for (let z = 16; z >= 10; z -= 1) {
    const dx = Math.abs(lngToWorldX(maxLng, z) - lngToWorldX(minLng, z));
    const dy = Math.abs(latToWorldY(minLat, z) - latToWorldY(maxLat, z));
    if (dx <= width * 0.68 && dy <= height * 0.62) {
      return { center, zoom: z };
    }
  }
  return { center, zoom: 11 };
}

export const ActiveRiderMap: React.FC<ActiveRiderMapProps> = ({
  ride,
  poolRides = [],
  savedRoutePaths,
  onSaveRoutePath,
  fallbackCenter = CONFIG.TOWN_DEFAULT_CENTER,
}) => {
  const { t } = useLanguage();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 640, height: 260 });
  const [zoom, setZoom] = useState(14);
  const [center, setCenter] = useState<Coordinates>(
    () => ride.driverCoords ?? ride.pickupCoords ?? fallbackCenter
  );
  const [hasUserPanned, setHasUserPanned] = useState(false);
  const [activePath, setActivePath] = useState<SavedRoutePath | null>(null);
  const [tileStepByKey, setTileStepByKey] = useState<Record<string, number>>({});
  const [previewSimActive, setPreviewSimActive] = useState(false);
  const [previewSimMeters, setPreviewSimMeters] = useState(0);
  const [previewRoadPolyline, setPreviewRoadPolyline] = useState<Coordinates[] | null>(null);
  const prevDriverRef = useRef<Coordinates | null>(null);
  const [liveBearingDeg, setLiveBearingDeg] = useState(0);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startCenterWX: number;
    startCenterWY: number;
  } | null>(null);

  const pickupPos = ride.pickupCoords ?? fallbackCenter;
  const dropPos = ride.dropCoords ?? null;
  const driverPos = ride.driverCoords ?? null;

  // Update heading bearing smoothly whenever live driver coordinates move
  useEffect(() => {
    if (!driverPos) return;
    if (prevDriverRef.current) {
      const movedLat = Math.abs(driverPos.lat - prevDriverRef.current.lat);
      const movedLng = Math.abs(driverPos.lng - prevDriverRef.current.lng);
      if (movedLat > 0.00001 || movedLng > 0.00001) {
        setLiveBearingDeg(Math.round(computeBearingDeg(prevDriverRef.current, driverPos)));
      }
    }
    prevDriverRef.current = driverPos;
  }, [driverPos?.lat, driverPos?.lng]);

  const countdown = useMemo(
    () => computeLiveTripCountdown(ride, fallbackCenter),
    [ride, fallbackCenter]
  );

  const poolStops = useMemo(() => {
    if (!poolRides.length) return [];
    const anchor = driverPos ?? pickupPos;
    const plan = optimizePoolStops(anchor, [ride, ...poolRides], ride.vehicleType, fallbackCenter);
    return plan.stops;
  }, [poolRides, driverPos, pickupPos, ride, fallbackCenter]);

  const simStopsSignature = useMemo(
    () => poolStops.map((s) => `${s.rideId}:${s.type}:${s.stopIndex}`).join('|'),
    [poolStops]
  );
  const previewStartAnchor = useMemo(
    () =>
      poolStops.length >= 2
        ? buildDefaultDriverStartCoords(poolStops[0].coords)
        : null,
    [simStopsSignature]
  );
  useEffect(() => {
    if (poolStops.length < 2 || !previewStartAnchor) {
      setPreviewRoadPolyline(null);
      return;
    }
    let cancelled = false;
    const waypoints: Coordinates[] = [previewStartAnchor, ...poolStops.map((s) => s.coords)];
    void fetchMultiStopRoadPolyline(waypoints).then((poly) => {
      if (!cancelled) {
        setPreviewRoadPolyline(poly && poly.length >= 2 ? poly : null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [simStopsSignature, previewStartAnchor, poolStops.length]);

  const previewRoute = useMemo(
    () =>
      poolStops.length >= 2 && previewStartAnchor
        ? buildSimulationRoute(previewStartAnchor, poolStops, previewRoadPolyline ?? undefined)
        : null,
    [poolStops, previewStartAnchor, previewRoadPolyline]
  );
  const previewFrame = useMemo(
    () =>
      previewRoute && (previewSimActive || previewSimMeters > 0)
        ? sampleSimulationFrame(previewRoute, previewSimMeters, DEFAULT_SIM_SPEED_KMPH)
        : null,
    [previewRoute, previewSimActive, previewSimMeters]
  );

  const previewSimMetersRef = useRef(0);
  useEffect(() => {
    if (!previewSimActive || !previewRoute || previewRoute.totalMeters <= 0) return;
    let lastTick = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const dt = now - lastTick;
      lastTick = now;
      const step = computeStepMeters(dt, DEFAULT_SIM_SPEED_KMPH, 2);
      const next = Math.min(previewRoute.totalMeters, previewSimMetersRef.current + step);
      previewSimMetersRef.current = next;
      setPreviewSimMeters(next);
      if (next >= previewRoute.totalMeters - 0.5) {
        setPreviewSimActive(false);
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [previewSimActive, previewRoute]);

  // Measure map container
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, []);

  // Load saved route corridor or download non-Mappls OSM road corridor once
  useEffect(() => {
    if (!dropPos) {
      setActivePath(null);
      return;
    }
    const existing = findMatchingSavedPath(savedRoutePaths, pickupPos, dropPos);
    if (existing) {
      setActivePath(existing.path);
      return;
    }

    let cancelled = false;
    downloadRoadPathFromMap({
      origin: pickupPos,
      destination: dropPos,
      originLabel: ride.pickupLandmark,
      destinationLabel: ride.dropLandmark,
      downloadedByUid: ride.riderId || 'rider',
      downloadedByName: ride.riderName || 'Rider',
    }).then(async (downloaded) => {
      if (cancelled) return;
      if (onSaveRoutePath) {
        const saved = await onSaveRoutePath(downloaded);
        if (!cancelled) setActivePath(saved);
      } else {
        setActivePath(downloaded);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    ride.id,
    pickupPos.lat,
    pickupPos.lng,
    dropPos?.lat,
    dropPos?.lng,
    ride.pickupLandmark,
    ride.dropLandmark,
    ride.riderId,
    ride.riderName,
    savedRoutePaths,
    onSaveRoutePath,
  ]);

  // Fit route points automatically unless user manually panned or preview simulation is running
  useEffect(() => {
    if (hasUserPanned || previewSimActive) return;
    const pts: Coordinates[] = [];
    if (poolStops.length >= 2) {
      pts.push(...poolStops.map((s) => s.coords));
    } else if (activePath?.polyline?.length) {
      pts.push(...activePath.polyline);
    } else {
      pts.push(pickupPos);
      if (dropPos) pts.push(dropPos);
    }
    if (driverPos && calculateDistanceKm(driverPos, pickupPos) <= 35) {
      pts.push(driverPos);
    }
    if (pts.length > 0) {
      const fitted = computeFitView(pts, viewportSize.width, viewportSize.height);
      setCenter(fitted.center);
      setZoom(fitted.zoom);
    }
  }, [
    hasUserPanned,
    previewSimActive,
    poolStops.length,
    activePath?.id,
    activePath?.polyline?.length,
    pickupPos.lat,
    pickupPos.lng,
    dropPos?.lat,
    dropPos?.lng,
    driverPos?.lat,
    driverPos?.lng,
    viewportSize.width,
    viewportSize.height,
  ]);

  const worldSize = 256 * Math.pow(2, zoom);
  const centerWX = lngToWorldX(center.lng, zoom);
  const centerWY = latToWorldY(center.lat, zoom);
  const originWX = centerWX - viewportSize.width / 2;
  const originWY = centerWY - viewportSize.height / 2;

  const projectCoord = (coord: Coordinates) => ({
    x: lngToWorldX(coord.lng, zoom) - originWX,
    y: latToWorldY(coord.lat, zoom) - originWY,
  });

  const tiles = useMemo(() => {
    const numTiles = Math.pow(2, zoom);
    const minTX = Math.floor(originWX / 256);
    const maxTX = Math.floor((originWX + viewportSize.width) / 256);
    const minTY = Math.max(0, Math.floor(originWY / 256));
    const maxTY = Math.min(numTiles - 1, Math.floor((originWY + viewportSize.height) / 256));

    const list: Array<{ key: string; url: string; step: number; left: number; top: number }> = [];
    for (let tx = minTX; tx <= maxTX; tx += 1) {
      const wrappedX = ((tx % numTiles) + numTiles) % numTiles;
      for (let ty = minTY; ty <= maxTY; ty += 1) {
        const key = `${zoom}/${wrappedX}/${ty}`;
        const step = tileStepByKey[key] ?? 0;
        const url = getMapTileUrl(zoom, wrappedX, ty, step);
        if (!url) continue;
        list.push({
          key,
          url,
          step,
          left: tx * 256 - originWX,
          top: ty * 256 - originWY,
        });
      }
    }
    return list;
  }, [zoom, originWX, originWY, viewportSize.width, viewportSize.height, tileStepByKey]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startCenterWX: centerWX,
      startCenterWY: centerWY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag?.active) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;

    setHasUserPanned(true);
    const nextWX = drag.startCenterWX - dx;
    const nextWY = Math.max(0, Math.min(worldSize, drag.startCenterWY - dy));
    const nextLng = (nextWX / worldSize) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * nextWY) / worldSize;
    const nextLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    setCenter({
      lat: Number(nextLat.toFixed(5)),
      lng: Number(nextLng.toFixed(5)),
    });
  };

  const handlePointerUp = () => {
    dragStateRef.current = null;
  };

  const effectiveDriverPos = previewFrame ? previewFrame.coords : driverPos;
  const effectiveDriverBearing = previewFrame ? previewFrame.bearingDeg : liveBearingDeg;
  const completedStopSet = useMemo(
    () => new Set(previewFrame?.completedStopIndices ?? []),
    [previewFrame?.completedStopIndices]
  );

  const pickupPt = projectCoord(pickupPos);
  const dropPt = dropPos ? projectCoord(dropPos) : null;
  const driverPt = effectiveDriverPos ? projectCoord(effectiveDriverPos) : null;

  const polylineCoords =
    activePath?.polyline?.length && activePath.polyline.length >= 2
      ? activePath.polyline
      : dropPos
      ? [pickupPos, dropPos]
      : [];

  const mainRoutePointsAttr = polylineCoords
    .map((coord) => {
      const p = projectCoord(coord);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  const driverApproachPointsAttr =
    driverPos && ride.status !== 'started'
      ? [driverPos, pickupPos]
          .map((coord) => {
            const p = projectCoord(coord);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(' ')
      : '';

  const countdownHeadline =
    countdown.targetStage === 'completed'
      ? t('completed')
      : countdown.targetStage === 'drop'
      ? `${t('drop')} · ${countdown.remainingKm.toFixed(1)} ${t('kmLeft')}`
      : ride.driverName
      ? `${ride.driverName} ~${countdown.remainingKm.toFixed(1)} ${t('kmAway')}`
      : `${t('nearbyDriver')} ~${countdown.remainingKm.toFixed(1)} km`;

  return (
    <section
      aria-label="Live driver route map and distance countdown"
      className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white"
    >
      {/* Top Distance Countdown & ETA Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-700 text-white">
            <Navigation className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-extrabold text-slate-900 tabular-nums">
              {countdownHeadline}
            </p>
            <p className="truncate text-[11px] text-slate-600 tabular-nums">
              {countdown.targetStage === 'completed'
                ? t('tripFinished')
                : `${countdown.etaMins} min ETA · ${
                    countdown.hasLiveDriverGps ? t('liveDriverGps') : t('estimatedRoute')
                  }`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {poolStops.length >= 2 && previewRoute && (
            <button
              type="button"
              onClick={() => {
                if (!previewSimActive && previewSimMeters >= previewRoute.totalMeters - 0.5) {
                  previewSimMetersRef.current = 0;
                  setPreviewSimMeters(0);
                }
                setPreviewSimActive((prev) => !prev);
              }}
              aria-pressed={previewSimActive}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-extrabold transition whitespace-nowrap ${
                previewSimActive
                  ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                  : 'bg-emerald-700 text-white hover:bg-emerald-800'
              }`}
            >
              {previewSimActive ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('pauseGps')}</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{previewFrame?.isComplete ? t('replayGps') : t('simulateGps')}</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setHasUserPanned(false)}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <RouteIcon className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
            <span>{t('fitRoute')}</span>
          </button>
        </div>
      </div>

      {previewFrame && (
        <div className="border-b border-slate-100 bg-emerald-50/70 px-4 py-1.5 text-[11px] font-bold text-emerald-950 tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {previewFrame.isComplete
                ? t('allStopsReached')
                : previewFrame.nextStop
                ? `${t('nextLabel')} #${previewFrame.nextStop.stopIndex} · ${
                    previewFrame.nextStop.rideId === ride.id
                      ? previewFrame.nextStop.type === 'pickup'
                        ? t('yourPickup')
                        : t('yourDrop')
                      : previewFrame.nextStop.type === 'pickup'
                      ? t('coRiderPickup')
                      : t('coRiderDrop')
                  }`
                : t('simulateGps')}
              {previewRoadPolyline && previewRoadPolyline.length >= 2 && (
                <span className="ml-2 rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-800">
                  {t('roadSnapped')}
                </span>
              )}
            </span>
            <span className="font-mono">
              {previewFrame.nextStop
                ? `${formatSimulationDistance(previewFrame.nextStop.distanceToNextMeters)} · ~${previewFrame.nextStop.etaToNextMins} min · `
                : ''}
              {Math.round(previewFrame.progressRatio * 100)}%
            </span>
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-emerald-200/80">
            <div
              className="h-full rounded-full bg-emerald-700 transition-all duration-200 ease-linear"
              style={{ width: `${Math.round(previewFrame.progressRatio * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Interactive Map Viewport (OSM Tiles + SVG Route Layer) */}
      <div
        ref={viewportRef}
        data-testid="active-rider-map"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative h-60 w-full cursor-grab select-none overflow-hidden bg-slate-100 active:cursor-grabbing sm:h-68"
      >
        {/* Subtle vector grid behind OSM tiles so map never looks broken offline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-45"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(148,163,184,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.22) 1px, transparent 1px)',
            backgroundSize: '36px 36px',
          }}
        />

        {/* CDN Street Map Tile Layer (CARTO Voyager + Esri fallback) */}
        {tiles.map((tile) => (
          <img
            key={`${tile.key}-${tile.step}`}
            src={tile.url}
            alt=""
            aria-hidden="true"
            draggable={false}
            referrerPolicy="strict-origin-when-cross-origin"
            onError={() =>
              setTileStepByKey((prev) => ({
                ...prev,
                [tile.key]: (prev[tile.key] ?? 0) + 1,
              }))
            }
            style={{
              position: 'absolute',
              left: `${tile.left}px`,
              top: `${tile.top}px`,
              width: '256px',
              height: '256px',
              pointerEvents: 'none',
            }}
          />
        ))}

        {/* Vector Route Overlay */}
        <svg
          aria-hidden="true"
          width={viewportSize.width}
          height={viewportSize.height}
          className="pointer-events-none absolute inset-0"
        >
          {mainRoutePointsAttr && (
            <>
              <polyline
                fill="none"
                stroke="#ffffff"
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.9"
                points={mainRoutePointsAttr}
              />
              <polyline
                fill="none"
                stroke={activePath ? '#047857' : '#0f172a'}
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={activePath ? undefined : '6 6'}
                points={mainRoutePointsAttr}
              />
            </>
          )}
          {driverApproachPointsAttr && (
            <polyline
              fill="none"
              stroke="#2563eb"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeDasharray="6 6"
              points={driverApproachPointsAttr}
            />
          )}
          {poolStops.length >= 2 && (
            previewFrame && previewFrame.remainingPath.length >= 2 ? (
              <>
                <polyline
                  fill="none"
                  stroke="#0f172a"
                  strokeWidth="3"
                  strokeDasharray="5 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeOpacity="0.7"
                  points={previewFrame.remainingPath
                    .map((c) => {
                      const p = projectCoord(c);
                      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                    })
                    .join(' ')}
                />
                {previewFrame.traveledPath.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke="#059669"
                    strokeWidth="4.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={previewFrame.traveledPath
                      .map((c) => {
                        const p = projectCoord(c);
                        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                      })
                      .join(' ')}
                  />
                )}
              </>
            ) : (
              <polyline
                fill="none"
                stroke="#0f172a"
                strokeWidth="3"
                strokeDasharray="5 4"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={poolStops
                  .map((s) => {
                    const p = projectCoord(s.coords);
                    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                  })
                  .join(' ')}
              />
            )
          )}
        </svg>

        {/* Anonymized Multi-Stop Pool Pins OR Standard Pickup/Drop Pins */}
        {poolStops.length >= 2 ? (
          poolStops.map((stop) => {
            const pt = projectCoord(stop.coords);
            const isYours = stop.rideId === ride.id;
            const isPickup = stop.type === 'pickup';
            const isCompleted = completedStopSet.has(stop.stopIndex);
            return (
              <div
                key={`${stop.rideId}-${stop.type}`}
                style={{ left: `${pt.x}px`, top: `${pt.y}px` }}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-full"
              >
                <div className="flex flex-col items-center">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-extrabold text-white shadow-xs whitespace-nowrap ${
                      isCompleted
                        ? 'bg-slate-500'
                        : isYours
                        ? isPickup
                          ? 'bg-emerald-800'
                          : 'bg-amber-600'
                        : 'bg-slate-700'
                    }`}
                  >
                    {stop.stopIndex}. {isYours ? (isPickup ? t('yourPickup') : t('yourDrop')) : isPickup ? t('coRiderPickup') : t('coRiderDrop')}
                  </span>
                  <span
                    className={`mt-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-white text-white shadow-sm ${
                      isCompleted
                        ? 'bg-slate-500'
                        : isYours
                        ? isPickup
                          ? 'bg-emerald-600'
                          : 'bg-amber-500'
                        : 'bg-slate-600'
                    }`}
                  >
                    {isCompleted && <Check className="h-2.5 w-2.5" aria-hidden="true" />}
                  </span>
                </div>
              </div>
            );
          })
        ) : (
          <>
            {/* Pickup Pin (P) with Radar Pulse when Searching */}
            <div
              style={{ left: `${pickupPt.x}px`, top: `${pickupPt.y}px` }}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-full"
            >
              {ride.status === 'searching' && (
                <div className="absolute -inset-6 flex items-center justify-center">
                  <span className="absolute h-16 w-16 animate-ping rounded-full bg-amber-400/40 opacity-75 duration-1000" />
                  <span className="absolute h-24 w-24 animate-pulse rounded-full bg-amber-500/25 opacity-50 duration-750" />
                </div>
              )}
              <div className="relative z-10 flex flex-col items-center">
                <span className="rounded bg-emerald-800 px-1.5 py-0.5 text-[10px] font-extrabold text-white shadow-xs">
                  P · {t('pickup')}
                </span>
                <span className="mt-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-600 shadow-sm" />
              </div>
            </div>

            {/* Drop Pin (D) */}
            {dropPt && (
              <div
                style={{ left: `${dropPt.x}px`, top: `${dropPt.y}px` }}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-full"
              >
                <div className="flex flex-col items-center">
                  <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-extrabold text-white shadow-xs">
                    D · {t('drop')}
                  </span>
                  <span className="mt-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-amber-500 shadow-sm" />
                </div>
              </div>
            )}
          </>
        )}

        {/* Live Driver Marker (smoothly glides & rotates toward travel bearing) */}
        {driverPt && (
          <div
            data-testid="rider-live-driver-marker"
            style={{ left: `${driverPt.x}px`, top: `${driverPt.y}px` }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 transition-[left,top] duration-200 ease-linear"
          >
            <div className="flex flex-col items-center">
              <span className="mb-0.5 rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-extrabold text-white shadow-sm whitespace-nowrap">
                {previewFrame ? t('simGpsBadge') : ride.driverName || t('nearbyDriver')}
              </span>
              <span
                className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-blue-600 text-white shadow-md transition-transform duration-200 ease-linear"
                style={{
                  transform: effectiveDriverBearing ? `rotate(${effectiveDriverBearing}deg)` : undefined,
                }}
              >
                {effectiveDriverBearing ? (
                  <Navigation className="h-3.5 w-3.5 fill-white" aria-hidden="true" />
                ) : (
                  <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </span>
            </div>
          </div>
        )}

        {/* Map Zoom Controls */}
        <div className="absolute bottom-3 right-3 flex flex-col gap-1.5">
          <button
            type="button"
            aria-label="Zoom in live route map"
            onClick={() => {
              setHasUserPanned(true);
              setZoom((z) => Math.min(17, z + 1));
            }}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-white/95 text-slate-800 shadow-sm hover:bg-white"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Zoom out live route map"
            onClick={() => {
              setHasUserPanned(true);
              setZoom((z) => Math.max(10, z - 1));
            }}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-white/95 text-slate-800 shadow-sm hover:bg-white"
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Bottom Attribution */}
        <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-white/85 px-2 py-0.5 text-[10px] font-medium text-slate-600">
          © Esri · © OpenStreetMap · DesiRide Live Route
        </div>
      </div>
    </section>
  );
};
