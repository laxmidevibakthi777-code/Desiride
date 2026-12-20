import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkCheck,
  Check,
  Crosshair,
  DownloadCloud,
  Layers,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Route as RouteIcon,
} from 'lucide-react';
import { CONFIG } from '../config.js';
import { useLanguage } from '../context/LanguageContext';
import type { Coordinates, PoolStop, RouteKeyPoint, SavedRoutePath } from '../types/ride';
import {
  formatSimulationDistance,
  type SimulationFrame,
  type SimulationSpeedMultiplier,
} from '../utils/gpsSimulation';
import { calculateDistanceKm } from '../utils/rideLogic';
import { getMapTileUrl } from '../utils/mapTiles';

interface DriverRouteMapProps {
  driverCoords: Coordinates | null;
  driverAreaLabel?: string;
  pickupCoords?: Coordinates | null;
  pickupLabel?: string;
  dropCoords?: Coordinates | null;
  dropLabel?: string;
  poolStops?: PoolStop[];
  activePath: SavedRoutePath | null;
  pathSourceStatus: 'idle' | 'downloading' | 'loaded-from-website' | 'saved-new';
  savedRoutePaths: SavedRoutePath[];
  nearbyKeyPoints: RouteKeyPoint[];
  onRefreshGps?: () => void;
  onRedownloadPath?: () => void;
  onSelectSavedPath?: (path: SavedRoutePath) => void;
  onDownloadPathToPoint?: (point: RouteKeyPoint) => void;
  isLocatingGps?: boolean;
  // Real-time multi-stop GPS simulation props
  canSimulate?: boolean;
  simulationActive?: boolean;
  simulationFrame?: SimulationFrame | null;
  simulationSpeed?: SimulationSpeedMultiplier;
  onToggleSimulation?: () => void;
  onResetSimulation?: () => void;
  onChangeSimulationSpeed?: (speed: SimulationSpeedMultiplier) => void;
  roadSnapped?: boolean;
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
    if (dx <= width * 0.68 && dy <= height * 0.64) {
      return { center, zoom: z };
    }
  }
  return { center, zoom: 11 };
}

export const DriverRouteMap: React.FC<DriverRouteMapProps> = ({
  driverCoords,
  driverAreaLabel,
  pickupCoords,
  pickupLabel,
  dropCoords,
  dropLabel,
  poolStops,
  activePath,
  pathSourceStatus,
  savedRoutePaths,
  nearbyKeyPoints,
  onRefreshGps,
  onRedownloadPath,
  onSelectSavedPath,
  onDownloadPathToPoint,
  isLocatingGps = false,
  canSimulate = false,
  simulationActive = false,
  simulationFrame = null,
  simulationSpeed = 1,
  onToggleSimulation,
  onResetSimulation,
  onChangeSimulationSpeed,
  roadSnapped = false,
}) => {
  const { t } = useLanguage();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 640, height: 320 });
  const [zoom, setZoom] = useState(14);
  const [center, setCenter] = useState<Coordinates>(
    () => driverCoords ?? pickupCoords ?? CONFIG.TOWN_DEFAULT_CENTER
  );
  const [hasUserPanned, setHasUserPanned] = useState(false);
  const [showOtherPaths, setShowOtherPaths] = useState(true);
  const [selectedKeyPointId, setSelectedKeyPointId] = useState<string | null>(null);
  const [tileStepByKey, setTileStepByKey] = useState<Record<string, number>>({});
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startCenterWX: number;
    startCenterWY: number;
  } | null>(null);

  // Measure responsive container size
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

  // Auto-fit map when active path or ride pins change (unless user manually panned or actively simulating)
  useEffect(() => {
    if (hasUserPanned || simulationActive) return;
    const routePts: Coordinates[] = [];
    if (poolStops && poolStops.length >= 2) {
      routePts.push(...poolStops.map((s) => s.coords));
    } else if (activePath?.polyline?.length) {
      routePts.push(...activePath.polyline);
    } else {
      if (pickupCoords) routePts.push(pickupCoords);
      if (dropCoords) routePts.push(dropCoords);
    }

    const pts: Coordinates[] = [...routePts];
    if (driverCoords) {
      if (routePts.length === 0 || calculateDistanceKm(driverCoords, routePts[0]) <= 35) {
        pts.push(driverCoords);
      }
    }

    if (pts.length > 0) {
      const fitted = computeFitView(pts, viewportSize.width, viewportSize.height);
      setCenter(fitted.center);
      setZoom(fitted.zoom);
    }
  }, [
    hasUserPanned,
    simulationActive,
    poolStops?.length,
    activePath?.id,
    activePath?.polyline?.length,
    pickupCoords?.lat,
    pickupCoords?.lng,
    dropCoords?.lat,
    dropCoords?.lng,
    driverCoords?.lat,
    driverCoords?.lng,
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

  // Compute visible OSM tiles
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

  const displayedKeyPoints = useMemo(() => {
    if (activePath?.keyPoints?.length) {
      return activePath.keyPoints;
    }
    return nearbyKeyPoints;
  }, [activePath, nearbyKeyPoints]);

  const selectedKeyPoint = useMemo(() => {
    if (!selectedKeyPointId) return null;
    return displayedKeyPoints.find((kp) => kp.id === selectedKeyPointId) ?? null;
  }, [selectedKeyPointId, displayedKeyPoints]);

  const toPolylineAttr = (coords: Coordinates[]) =>
    coords
      .map((c) => {
        const pt = projectCoord(c);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(' ');

  const effectivePickup = activePath?.originCoords ?? pickupCoords ?? null;
  const effectiveDrop = activePath?.destinationCoords ?? dropCoords ?? null;
  const liveDriverCoords = simulationFrame ? simulationFrame.coords : driverCoords;
  const driverPt = liveDriverCoords ? projectCoord(liveDriverCoords) : null;
  const pickupPt = effectivePickup ? projectCoord(effectivePickup) : null;
  const dropPt = effectiveDrop ? projectCoord(effectiveDrop) : null;
  const completedStopSet = useMemo(
    () => new Set(simulationFrame?.completedStopIndices ?? []),
    [simulationFrame?.completedStopIndices]
  );
  const nextStopIndex = simulationFrame?.nextStop?.stopIndex ?? null;

  return (
    <section
      aria-label="Driver live location and downloaded path map"
      className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white"
      data-testid="driver-route-map"
    >
      {/* Top Status & Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Navigation className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <h2 className="font-display text-sm font-extrabold text-slate-900">
              {t('driverLiveMapTitle')}
            </h2>
            {pathSourceStatus === 'downloading' && (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                <DownloadCloud className="h-3 w-3 animate-pulse" aria-hidden="true" />
                <span>{t('downloadingPath')}</span>
              </span>
            )}
            {pathSourceStatus === 'loaded-from-website' && activePath && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                <BookmarkCheck className="h-3 w-3" aria-hidden="true" />
                <span>{t('savedWebsitePath')} ({activePath.hitCount || 1}x {t('usedLabel')})</span>
              </span>
            )}
            {pathSourceStatus === 'saved-new' && activePath && (
              <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-800">
                <DownloadCloud className="h-3 w-3" aria-hidden="true" />
                <span>{t('downloadedAndSaved')} ({activePath.keyPoints.length} {t('pointsLabel')})</span>
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-600">
            {driverAreaLabel
              ? `${t('yourLocation')}: ${driverAreaLabel}`
              : driverCoords
              ? `${t('liveGpsLocked')} · ${savedRoutePaths.length} ${t('websiteSavedPaths')}`
              : t('fetchingGpsHint')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {savedRoutePaths.length > 0 && (
            <button
              type="button"
              onClick={() => setShowOtherPaths((v) => !v)}
              className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold transition whitespace-nowrap ${
                showOtherPaths
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('savedPathsBtn')} ({savedRoutePaths.length})</span>
            </button>
          )}

          {activePath && onRedownloadPath && (
            <button
              type="button"
              onClick={onRedownloadPath}
              disabled={pathSourceStatus === 'downloading'}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <DownloadCloud className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('redownloadBtn')}</span>
            </button>
          )}

          {onRefreshGps && (
            <button
              type="button"
              onClick={() => {
                setHasUserPanned(false);
                if (driverCoords) {
                  setCenter(driverCoords);
                  setZoom(15);
                }
                onRefreshGps();
              }}
              disabled={isLocatingGps}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-700 bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-900 transition hover:bg-emerald-100 whitespace-nowrap"
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isLocatingGps ? t('locating') : t('myGpsBtn')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live GPS Simulation Controls Bar (shown on multi-stop / active shared rides) */}
      {canSimulate && onToggleSimulation && (
        <div
          data-testid="driver-gps-sim-controls"
          className="border-b border-slate-100 bg-slate-50/90 px-4 py-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleSimulation}
                aria-pressed={simulationActive}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-extrabold transition whitespace-nowrap ${
                  simulationActive
                    ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                    : 'bg-emerald-700 text-white hover:bg-emerald-800'
                }`}
              >
                {simulationActive ? (
                  <>
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('pauseGps')}</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {simulationFrame?.isComplete ? t('replayGps') : t('simulateGps')}
                    </span>
                  </>
                )}
              </button>

              {onResetSimulation && (
                <button
                  type="button"
                  onClick={onResetSimulation}
                  aria-label={t('resetSim')}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-100 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('resetSim')}</span>
                </button>
              )}

              {onChangeSimulationSpeed && (
                <div
                  className="inline-flex overflow-hidden rounded-lg border border-slate-300 bg-white"
                  role="group"
                  aria-label="Simulation speed"
                >
                  {([1, 2, 4] as SimulationSpeedMultiplier[]).map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => onChangeSimulationSpeed(spd)}
                      aria-pressed={simulationSpeed === spd}
                      className={`min-h-[32px] px-2 text-[11px] font-extrabold tabular-nums transition ${
                        simulationSpeed === spd
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              )}

              {roadSnapped && (
                <span
                  data-testid="road-snapped-badge"
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800 whitespace-nowrap"
                >
                  <RouteIcon className="h-3 w-3" aria-hidden="true" />
                  <span>{t('roadSnapped')}</span>
                </span>
              )}
            </div>

            {simulationFrame && (
              <div
                data-testid="driver-gps-sim-telemetry"
                className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-bold text-slate-700 tabular-nums"
              >
                {simulationFrame.isComplete ? (
                  <span className="text-emerald-800">{t('allStopsReached')}</span>
                ) : simulationFrame.nextStop ? (
                  <>
                    <span className={simulationFrame.isArrivedAtStop ? 'text-amber-700' : 'text-slate-900'}>
                      {simulationFrame.isArrivedAtStop ? t('arrivedLabel') : t('nextLabel')} #{simulationFrame.nextStop.stopIndex}{' '}
                      {simulationFrame.nextStop.type === 'pickup' ? 'P' : 'D'}{' '}
                      {simulationFrame.nextStop.riderName.split(' ')[0]}
                    </span>
                    <span className="font-mono text-emerald-800">
                      {formatSimulationDistance(simulationFrame.nextStop.distanceToNextMeters)} · ~
                      {simulationFrame.nextStop.etaToNextMins} min
                    </span>
                  </>
                ) : null}
                <span className="font-mono text-slate-500">
                  {Math.round(simulationFrame.progressRatio * 100)}%
                </span>
              </div>
            )}
          </div>

          {simulationFrame && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-200 ease-linear"
                style={{ width: `${Math.round(simulationFrame.progressRatio * 100)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Slippy OpenStreetMap Tile Viewport + SVG Vector Path Overlay */}
      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative h-72 w-full cursor-grab overflow-hidden bg-[#ecefe9] select-none active:cursor-grabbing sm:h-80"
        role="region"
        aria-label="Interactive driver location and route map"
      >
        {/* Subtle fallback road grid behind tiles */}
        <div
          className="pointer-events-none absolute inset-0 opacity-35"
          style={{
            backgroundImage:
              'linear-gradient(to right, #cbd5e1 1px, transparent 1px), linear-gradient(to bottom, #cbd5e1 1px, transparent 1px)',
            backgroundSize: '36px 36px',
          }}
        />

        {/* CDN Street Map Tiles (CARTO Voyager + Esri fallback) */}
        <div className="pointer-events-none absolute inset-0">
          {tiles.map((tile) => (
            <img
              key={`${tile.key}-${tile.step}`}
              src={tile.url}
              alt=""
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
                maxWidth: 'none',
              }}
            />
          ))}
        </div>

        {/* SVG Vector Paths Overlay */}
        <svg
          width={viewportSize.width}
          height={viewportSize.height}
          className="pointer-events-none absolute inset-0"
        >
          {/* Crowdsourced Saved Website Paths in Town */}
          {showOtherPaths &&
            savedRoutePaths
              .filter((p) => !activePath || p.corridorKey !== activePath.corridorKey)
              .map((saved) => (
                <polyline
                  key={saved.id || saved.corridorKey}
                  points={toPolylineAttr(saved.polyline)}
                  fill="none"
                  stroke="#0284c7"
                  strokeOpacity={0.55}
                  strokeWidth={3.5}
                  strokeDasharray="6 5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}

          {/* Active Downloaded Road Polyline */}
          {activePath && activePath.polyline.length >= 2 && (
            <>
              <polyline
                points={toPolylineAttr(activePath.polyline)}
                fill="none"
                stroke="#ffffff"
                strokeWidth={7.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={0.92}
              />
              <polyline
                points={toPolylineAttr(activePath.polyline)}
                fill="none"
                stroke="#0f172a"
                strokeWidth={4.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}

          {/* Multi-Stop Pool Sequence Corridor & Route Line */}
          {poolStops && poolStops.length >= 2 && (
            <>
              <polyline
                points={toPolylineAttr(
                  driverCoords ? [driverCoords, ...poolStops.map((s) => s.coords)] : poolStops.map((s) => s.coords)
                )}
                fill="none"
                stroke="#059669"
                strokeOpacity={0.18}
                strokeWidth={18}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {simulationFrame && simulationFrame.remainingPath.length >= 2 ? (
                <>
                  <polyline
                    points={toPolylineAttr(simulationFrame.remainingPath)}
                    fill="none"
                    stroke="#0f172a"
                    strokeWidth={3.5}
                    strokeDasharray="6 4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeOpacity={0.75}
                  />
                  {simulationFrame.traveledPath.length >= 2 && (
                    <polyline
                      points={toPolylineAttr(simulationFrame.traveledPath)}
                      fill="none"
                      stroke="#059669"
                      strokeWidth={5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                </>
              ) : (
                <polyline
                  points={toPolylineAttr(
                    driverCoords ? [driverCoords, ...poolStops.map((s) => s.coords)] : poolStops.map((s) => s.coords)
                  )}
                  fill="none"
                  stroke="#0f172a"
                  strokeWidth={3.5}
                  strokeDasharray="6 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </>
          )}

          {/* Direct Dotted Line if active ride exists before road path completes */}
          {(!poolStops || poolStops.length < 2) && !activePath && pickupPt && dropPt && (
            <line
              x1={pickupPt.x}
              y1={pickupPt.y}
              x2={dropPt.x}
              y2={dropPt.y}
              stroke="#0f172a"
              strokeWidth={3}
              strokeDasharray="6 5"
            />
          )}

          {/* Driver Recorded Breadcrumb Trail */}
          {activePath?.driverTrail && activePath.driverTrail.length >= 2 && (
            <polyline
              points={toPolylineAttr(activePath.driverTrail)}
              fill="none"
              stroke="#059669"
              strokeWidth={3.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>

        {/* Interactive HTML Key Point Markers & Pins */}
        <div className="pointer-events-none absolute inset-0">
          {displayedKeyPoints
            .filter((kp) => kp.type !== 'pickup' && kp.type !== 'drop')
            .map((kp) => {
              const pt = projectCoord(kp.coords);
              if (
                pt.x < -20 ||
                pt.x > viewportSize.width + 20 ||
                pt.y < -20 ||
                pt.y > viewportSize.height + 20
              ) {
                return null;
              }
              const isSelected = selectedKeyPointId === kp.id;
              return (
                <button
                  key={kp.id}
                  type="button"
                  onClick={() => setSelectedKeyPointId(isSelected ? null : kp.id)}
                  title={`${kp.label}${kp.instruction ? ` — ${kp.instruction}` : ''}`}
                  aria-label={`Key point ${kp.label}`}
                  style={{ left: `${pt.x}px`, top: `${pt.y}px` }}
                  className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-sm transition ${
                    kp.type === 'turn'
                      ? 'h-3.5 w-3.5 border-white bg-sky-600'
                      : 'h-4 w-4 border-white bg-violet-700'
                  } ${isSelected ? 'scale-125 ring-4 ring-slate-900/20' : 'hover:scale-110'}`}
                />
              );
            })}

          {/* Numbered Multi-Stop Pool Markers (overrides single P/D pins when pooling) */}
          {poolStops && poolStops.length >= 2 ? (
            poolStops.map((stop) => {
              const pt = projectCoord(stop.coords);
              const isPickup = stop.type === 'pickup';
              const isCompleted = completedStopSet.has(stop.stopIndex);
              const isNext = nextStopIndex === stop.stopIndex;
              return (
                <div
                  key={`${stop.rideId}-${stop.type}`}
                  title={`${stop.stopIndex}. ${isPickup ? 'Pickup' : 'Drop'} — ${stop.landmark}${
                    isCompleted ? ' (Reached)' : isNext ? ' (Next Stop)' : ''
                  }`}
                  style={{ left: `${pt.x}px`, top: `${pt.y}px` }}
                  className="absolute -translate-x-1/2 -translate-y-1/2"
                >
                  {isNext && (
                    <span
                      className={`absolute -inset-2 animate-ping rounded-full ${
                        isPickup ? 'bg-emerald-500/35' : 'bg-amber-500/35'
                      }`}
                    />
                  )}
                  <div
                    className={`relative flex h-7 w-7 items-center justify-center rounded-full border-2 border-white text-xs font-extrabold text-white shadow-md tabular-nums transition ${
                      isCompleted
                        ? 'bg-slate-500 opacity-85'
                        : isPickup
                        ? 'bg-emerald-700'
                        : 'bg-amber-600'
                    } ${isNext ? 'scale-110 ring-2 ring-slate-900/40' : ''}`}
                  >
                    {isCompleted ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : stop.stopIndex}
                  </div>
                </div>
              );
            })
          ) : (
            <>
              {/* Pickup Pin */}
              {pickupPt && (
                <div
                  style={{ left: `${pickupPt.x}px`, top: `${pickupPt.y}px` }}
                  className="absolute -translate-x-1/2 -translate-y-1/2"
                >
                  <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-emerald-700 text-xs font-extrabold text-white shadow-md">
                    P
                  </div>
                </div>
              )}

              {/* Drop Pin */}
              {dropPt && (
                <div
                  style={{ left: `${dropPt.x}px`, top: `${dropPt.y}px` }}
                  className="absolute -translate-x-1/2 -translate-y-1/2"
                >
                  <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-amber-600 text-xs font-extrabold text-white shadow-md">
                    D
                  </div>
                </div>
              )}
            </>
          )}

          {/* Driver Live GPS Marker (rotates along route heading during simulation) */}
          {driverPt && (
            <div
              data-testid="driver-live-marker"
              data-simulating={simulationActive ? 'true' : 'false'}
              style={{ left: `${driverPt.x}px`, top: `${driverPt.y}px` }}
              className="z-20 absolute -translate-x-1/2 -translate-y-1/2 transition-[left,top] duration-200 ease-linear"
            >
              <span
                className={`absolute -inset-2.5 rounded-full ${
                  simulationActive ? 'animate-ping bg-emerald-500/45' : 'animate-ping bg-emerald-500/30'
                }`}
              />
              {simulationFrame ? (
                <div className="relative flex flex-col items-center">
                  <span className="mb-0.5 rounded bg-slate-900 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-300 shadow whitespace-nowrap">
                    {simulationActive ? `LIVE ${simulationFrame.speedKmph} km/h` : t('simGpsBadge')}
                  </span>
                  <div
                    className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-slate-900 text-amber-300 shadow-lg transition-transform duration-200 ease-linear"
                    style={{ transform: `rotate(${simulationFrame.bearingDeg}deg)` }}
                  >
                    <Navigation className="h-4 w-4 fill-amber-300" aria-hidden="true" />
                  </div>
                </div>
              ) : (
                <div className="relative flex items-center gap-1 rounded-full border-2 border-white bg-slate-900 px-2 py-0.5 text-[10px] font-extrabold text-amber-300 shadow-lg">
                  <span>{t('youMarker')}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Zoom Controls */}
        <div className="absolute right-3 top-3 flex flex-col overflow-hidden rounded-xl border border-slate-300 bg-white/95 shadow-sm">
          <button
            type="button"
            aria-label="Zoom in map"
            onClick={() => {
              setHasUserPanned(true);
              setZoom((z) => Math.min(18, z + 1));
            }}
            className="flex h-9 w-9 items-center justify-center border-b border-slate-200 text-slate-800 hover:bg-slate-100"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Zoom out map"
            onClick={() => {
              setHasUserPanned(true);
              setZoom((z) => Math.max(10, z - 1));
            }}
            className="flex h-9 w-9 items-center justify-center text-slate-800 hover:bg-slate-100"
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>
          {(activePath || pickupCoords) && (
            <button
              type="button"
              aria-label="Fit full route"
              title="Fit full route"
              onClick={() => {
                setHasUserPanned(false);
                const pts = activePath?.polyline?.length
                  ? activePath.polyline
                  : [pickupCoords, dropCoords].filter((x): x is Coordinates => Boolean(x));
                const fitted = computeFitView(pts, viewportSize.width, viewportSize.height);
                setCenter(fitted.center);
                setZoom(fitted.zoom);
              }}
              className="flex h-9 w-9 items-center justify-center border-t border-slate-200 text-emerald-700 hover:bg-emerald-50"
            >
              <RouteIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Selected Key Point Callout */}
        {selectedKeyPoint && (
          <div className="absolute bottom-3 left-3 right-14 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-md backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-extrabold text-slate-900">
                  {selectedKeyPoint.label}
                </p>
                {selectedKeyPoint.instruction && (
                  <p className="mt-0.5 truncate text-[11px] text-slate-600">
                    {selectedKeyPoint.instruction}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-[11px] font-bold text-emerald-700 tabular-nums">
                  {selectedKeyPoint.distanceFromStartKm.toFixed(1)} km
                </span>
                {onDownloadPathToPoint &&
                  selectedKeyPoint.type !== 'pickup' && (
                    <button
                      type="button"
                      onClick={() => onDownloadPathToPoint(selectedKeyPoint)}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800 whitespace-nowrap"
                    >
                      <DownloadCloud className="h-3 w-3" aria-hidden="true" />
                      <span>{t('savePath')}</span>
                    </button>
                  )}
              </div>
            </div>
          </div>
        )}

        {/* OpenStreetMap Attribution */}
        <div className="pointer-events-none absolute bottom-1 right-2 rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
          © Esri · © OpenStreetMap · DesiRide Path Cache
        </div>
      </div>

      {/* Active Route Key Points Strip OR Nearby Saved Website Paths */}
      <div className="divide-y divide-slate-100 border-t border-slate-100">
        {poolStops && poolStops.length >= 2 ? (
          <div className="px-4 py-2.5 text-xs">
            <p className="text-[11px] font-extrabold text-slate-700">
              {t('poolSequence')} ({poolStops.length} {t('stopsLabel')})
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-slate-800">
              {poolStops.map((stop, idx) => {
                const isCompleted = completedStopSet.has(stop.stopIndex);
                const isNext = nextStopIndex === stop.stopIndex;
                return (
                  <span key={`${stop.rideId}-${stop.type}`} className="inline-flex items-center gap-1">
                    <span
                      className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-extrabold text-white tabular-nums ${
                        isCompleted
                          ? 'bg-slate-400'
                          : stop.type === 'pickup'
                          ? 'bg-emerald-700'
                          : 'bg-amber-600'
                      } ${isNext ? 'ring-2 ring-slate-900/35' : ''}`}
                    >
                      {isCompleted ? <Check className="h-2.5 w-2.5" aria-hidden="true" /> : stop.stopIndex}
                    </span>
                    <span
                      className={`truncate max-w-[140px] ${
                        isCompleted ? 'text-slate-400 line-through' : isNext ? 'font-extrabold text-slate-900' : ''
                      }`}
                    >
                      {stop.type === 'pickup' ? 'P' : 'D'} {stop.riderName.split(' ')[0]}
                    </span>
                    {idx < poolStops.length - 1 && <span className="text-slate-400">→</span>}
                  </span>
                );
              })}
            </div>
          </div>
        ) : (
          (pickupLabel || dropLabel || activePath) && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <LocateFixed className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
                <span className="truncate font-bold text-slate-900">
                  {pickupLabel || activePath?.originLabel || 'Pickup'}
                </span>
                <span className="text-slate-400">→</span>
                <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                <span className="truncate font-bold text-slate-900">
                  {dropLabel || activePath?.destinationLabel || 'Drop'}
                </span>
              </div>
              {activePath && (
                <span className="font-mono text-xs font-bold text-slate-600 tabular-nums">
                  {activePath.distanceKm.toFixed(1)} km · ~{activePath.durationMins} min
                </span>
              )}
            </div>
          )
        )}

        {/* Key Points Chips Along Path / Nearby */}
        {displayedKeyPoints.length > 0 && (
          <div className="px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-extrabold text-slate-800">
                {activePath
                  ? `${t('downloadedKeyPoints')} (${displayedKeyPoints.length})`
                  : `${t('nearbyKeyPoints')} (${displayedKeyPoints.length})`}
              </p>
              {activePath?.downloadedByName && (
                <p className="text-[11px] font-medium text-slate-500">
                  {t('savedBy')} {activePath.downloadedByName}
                </p>
              )}
            </div>
            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {displayedKeyPoints.map((kp) => {
                const active = selectedKeyPointId === kp.id;
                return (
                  <button
                    key={kp.id}
                    type="button"
                    onClick={() => {
                      setSelectedKeyPointId(active ? null : kp.id);
                      setHasUserPanned(true);
                      setCenter(kp.coords);
                      setZoom((z) => Math.max(z, 15));
                    }}
                    className={`shrink-0 rounded-xl border px-2.5 py-1.5 text-left transition ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <p className="max-w-[160px] truncate text-xs font-bold">{kp.label}</p>
                    <p
                      className={`text-[10px] font-medium tabular-nums ${
                        active ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {kp.distanceFromStartKm.toFixed(1)} km · {kp.type}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Shared Website Saved Paths Selector (always shows routes downloaded by drivers) */}
        {savedRoutePaths.length > 0 && (
          <div className="px-4 py-3">
            <p className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
              <RouteIcon className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
              <span>{t('websiteSavedPaths')} ({savedRoutePaths.length})</span>
            </p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {savedRoutePaths.slice(0, 4).map((saved) => {
                const isSelected = activePath?.corridorKey === saved.corridorKey;
                return (
                  <button
                    key={saved.id || saved.corridorKey}
                    type="button"
                    onClick={() => {
                      setHasUserPanned(false);
                      onSelectSavedPath?.(saved);
                    }}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                      isSelected
                        ? 'border-emerald-700 bg-emerald-50'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-900">
                        {saved.originLabel} → {saved.destinationLabel}
                      </p>
                      <p className="truncate text-[11px] text-slate-500">
                        {saved.keyPoints.length} {t('keyPointsLabel')} · {saved.downloadedByName}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-xs font-bold text-slate-700 tabular-nums">
                      {saved.distanceKm.toFixed(1)} km
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
