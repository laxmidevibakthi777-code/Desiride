import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, LocateFixed, MapPin, Navigation, RotateCcw } from 'lucide-react';
import { CONFIG } from '../config.js';
import { useLanguage } from '../context/LanguageContext';
import type { Coordinates } from '../types/ride';
import {
  getMapplsApiKey,
  loadMapplsSdk,
  type MapplsMapInstance,
  type MapplsMarkerInstance,
  type MapplsPolylineInstance,
} from '../utils/mapplsService';

type PinTarget = 'pickup' | 'drop';

interface MapPreviewProps {
  pickupLandmark: string;
  dropLandmark: string;
  pickupCoords: Coordinates | null;
  dropCoords: Coordinates | null;
  driverCoords?: Coordinates | null;
  hasGpsLock: boolean;
  distanceKm?: number;
  isApproxDistance?: boolean;
  activePinTarget?: PinTarget;
  onChangePinTarget?: (target: PinTarget) => void;
  onUpdatePickupCoords?: (coords: Coordinates) => void;
  onUpdateDropCoords?: (coords: Coordinates) => void;
  onResetPins?: () => void;
  compact?: boolean;
}

function extractLngLatFromMapEvent(evt: unknown): Coordinates | null {
  if (!evt || typeof evt !== 'object') return null;
  const e = evt as {
    lngLat?: { lat?: number; lng?: number } | [number, number];
    latlng?: { lat?: number; lng?: number };
    target?: { getPosition?: () => { lat?: number; lng?: number } | [number, number] };
  };

  const candidate = e.lngLat ?? e.latlng ?? e.target?.getPosition?.();
  if (!candidate) return null;

  if (Array.isArray(candidate) && candidate.length >= 2) {
    const first = Number(candidate[0]);
    const second = Number(candidate[1]);
    if (Number.isFinite(first) && Number.isFinite(second)) {
      // [lng, lat] vs [lat, lng] in India (~lat 6-37, lng 68-98)
      const isFirstLng = first > 60 && second < 50;
      const lat = isFirstLng ? second : first;
      const lng = isFirstLng ? first : second;
      return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
    }
  } else if (typeof candidate === 'object') {
    const lat = Number((candidate as { lat?: number }).lat);
    const lng = Number((candidate as { lng?: number }).lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
    }
  }
  return null;
}

function fitMapToCoordinates(map: MapplsMapInstance, points: Coordinates[]) {
  if (points.length === 0) return;

  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);

  const samePoint =
    Math.abs(maxLat - minLat) < 0.0005 && Math.abs(maxLng - minLng) < 0.0005;

  try {
    if (samePoint) {
      map.setCenter?.({ lat: minLat, lng: minLng });
      map.setZoom?.(14);
      return;
    }

    if (typeof map.fitBounds === 'function') {
      map.fitBounds(
        [
          [minLng, minLat],
          [maxLng, maxLat],
        ],
        { padding: 56, maxZoom: 15, duration: 350 }
      );
      return;
    }

    if (window.mappls?.fitBounds) {
      window.mappls.fitBounds({
        map,
        cType: 0,
        bounds: [
          [minLat, minLng],
          [maxLat, maxLng],
        ],
        options: { padding: 56, maxZoom: 15 },
      });
    }
  } catch {
    // Ignore transient bounds errors
  }
}

function makePinHtml(letter: string, bgHex: string, ringHex = '#FFFFFF'): string {
  return `<div style="display:flex;flex-direction:column;align-items:center;cursor:pointer;filter:drop-shadow(0 3px 6px rgba(15,23,42,0.35));"><div style="width:28px;height:28px;border-radius:999px;background:${bgHex};color:#FFFFFF;border:2.5px solid ${ringHex};display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;font-size:12px;font-weight:800;">${letter}</div><div style="width:0;height:0;margin-top:-2px;border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid ${bgHex};"></div></div>`;
}

export const MapPreview: React.FC<MapPreviewProps> = ({
  pickupLandmark,
  dropLandmark,
  pickupCoords,
  dropCoords,
  driverCoords,
  hasGpsLock,
  distanceKm,
  isApproxDistance = true,
  activePinTarget: controlledTarget,
  onChangePinTarget,
  onUpdatePickupCoords,
  onUpdateDropCoords,
  onResetPins,
  compact = false,
}) => {
  const { t } = useLanguage();
  const reactId = useId();
  const mapDomId = `desiride-map-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const mapWrapperRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<MapplsMapInstance | null>(null);
  const mapLoadedRef = useRef(false);
  const pickupMarkerRef = useRef<MapplsMarkerInstance | null>(null);
  const dropMarkerRef = useRef<MapplsMarkerInstance | null>(null);
  const driverMarkerRef = useRef<MapplsMarkerInstance | null>(null);
  const routePolylineRef = useRef<MapplsPolylineInstance | null>(null);

  const [internalTarget, setInternalTarget] = useState<PinTarget>('drop');
  const pinTarget = controlledTarget ?? internalTarget;
  const setPinTarget = (next: PinTarget) => {
    setInternalTarget(next);
    onChangePinTarget?.(next);
  };

  const [sdkStatus, setSdkStatus] = useState<'idle' | 'loading' | 'ready' | 'fallback'>(() =>
    getMapplsApiKey() ? 'loading' : 'fallback'
  );
  const [pinMoved, setPinMoved] = useState(false);

  const hasApiKey = Boolean(getMapplsApiKey());
  const effectivePickup: Coordinates = pickupCoords ?? CONFIG.TOWN_DEFAULT_CENTER;
  const effectiveDrop: Coordinates | null = dropCoords ?? null;
  const isEditable = Boolean(onUpdatePickupCoords || onUpdateDropCoords);

  const latestRef = useRef({
    pinTarget,
    effectivePickup,
    effectiveDrop,
    driverCoords,
    pickupLandmark,
    dropLandmark,
    onUpdatePickupCoords,
    onUpdateDropCoords,
  });
  latestRef.current = {
    pinTarget,
    effectivePickup,
    effectiveDrop,
    driverCoords,
    pickupLandmark,
    dropLandmark,
    onUpdatePickupCoords,
    onUpdateDropCoords,
  };

  // 1. Dynamically load Mappls Web SDK v3.0 once, mount via string DOM ID, wait for 'load', then add markers & route polyline
  useEffect(() => {
    if (!hasApiKey) {
      setSdkStatus('fallback');
      return;
    }

    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    mapLoadedRef.current = false;
    setSdkStatus('loading');

    loadMapplsSdk()
      .then((ok) => {
        if (cancelled) return;
        const containerEl = document.getElementById(mapDomId);
        if (!ok || !window.mappls?.Map || !containerEl) {
          setSdkStatus('fallback');
          return;
        }

        try {
          const {
            effectivePickup: initPickup,
            effectiveDrop: initDrop,
            driverCoords: initDriver,
            pickupLandmark: initPickupName,
            dropLandmark: initDropName,
          } = latestRef.current;

          const mapInstance = new window.mappls.Map(mapDomId, {
            center: [initPickup.lat, initPickup.lng],
            zoom: 13,
            zoomControl: true,
            location: false,
          });
          mapInstanceRef.current = mapInstance;

          if (typeof ResizeObserver !== 'undefined' && mapWrapperRef.current) {
            resizeObserver = new ResizeObserver(() => {
              mapInstance.resize?.();
            });
            resizeObserver.observe(mapWrapperRef.current);
          }

          const initOverlays = () => {
            if (cancelled || mapLoadedRef.current) return;
            mapLoadedRef.current = true;
            setSdkStatus('ready');
            mapInstance.resize?.();

            const handleMapTap = (evt: unknown) => {
              const coords = extractLngLatFromMapEvent(evt);
              if (!coords) return;
              const {
                pinTarget: target,
                onUpdatePickupCoords: upPickup,
                onUpdateDropCoords: upDrop,
              } = latestRef.current;
              if (target === 'pickup' && upPickup) {
                setPinMoved(true);
                upPickup(coords);
              } else if (target === 'drop' && upDrop) {
                setPinMoved(true);
                upDrop(coords);
              }
            };

            if (typeof mapInstance.on === 'function') {
              mapInstance.on('click', handleMapTap);
            } else {
              mapInstance.addListener?.('click', handleMapTap);
            }

            if (window.mappls?.Marker) {
              const pMarker = new window.mappls.Marker({
                map: mapInstance,
                position: { lat: initPickup.lat, lng: initPickup.lng },
                html: makePinHtml('P', '#047857'),
                draggable: Boolean(latestRef.current.onUpdatePickupCoords),
                popupHtml: `<div><strong>Pickup:</strong> ${initPickupName || 'Pickup'}</div>`,
              });
              pickupMarkerRef.current = pMarker;

              pMarker.addListener?.('dragend', (evt: unknown) => {
                const coords = extractLngLatFromMapEvent(evt);
                if (coords && latestRef.current.onUpdatePickupCoords) {
                  setPinMoved(true);
                  latestRef.current.onUpdatePickupCoords(coords);
                }
              });

              if (initDrop) {
                const dMarker = new window.mappls.Marker({
                  map: mapInstance,
                  position: { lat: initDrop.lat, lng: initDrop.lng },
                  html: makePinHtml('D', '#D97706'),
                  draggable: Boolean(latestRef.current.onUpdateDropCoords),
                  popupHtml: `<div><strong>Drop:</strong> ${initDropName || 'Drop'}</div>`,
                });
                dropMarkerRef.current = dMarker;

                dMarker.addListener?.('dragend', (evt: unknown) => {
                  const coords = extractLngLatFromMapEvent(evt);
                  if (coords && latestRef.current.onUpdateDropCoords) {
                    setPinMoved(true);
                    latestRef.current.onUpdateDropCoords(coords);
                  }
                });
              }

              if (initDriver) {
                driverMarkerRef.current = new window.mappls.Marker({
                  map: mapInstance,
                  position: { lat: initDriver.lat, lng: initDriver.lng },
                  html: '<div style="background:#0f172a;color:#fbbf24;border:2px solid #fff;border-radius:999px;padding:3px 8px;font-size:11px;font-weight:800;box-shadow:0 2px 6px rgba(0,0,0,0.35);">DRIVER</div>',
                  popupHtml: '<div><strong>Driver Live Location</strong></div>',
                });
              }
            }

            if (initDrop && window.mappls?.Polyline) {
              try {
                routePolylineRef.current = new window.mappls.Polyline({
                  map: mapInstance,
                  path: [
                    { lat: initPickup.lat, lng: initPickup.lng },
                    { lat: initDrop.lat, lng: initDrop.lng },
                  ],
                  strokeColor: '#0F172A',
                  strokeOpacity: 0.85,
                  strokeWeight: 4,
                });
              } catch {
                // Ignore polyline error if style isn't ready
              }
            }

            const pts = [initPickup];
            if (initDrop) pts.push(initDrop);
            if (initDriver) pts.push(initDriver);
            fitMapToCoordinates(mapInstance, pts);
          };

          if (typeof mapInstance.on === 'function') {
            mapInstance.on('load', initOverlays);
          } else {
            mapInstance.addListener?.('load', initOverlays);
          }

          // Safety timer if load already fired synchronously
          window.setTimeout(() => {
            if (!cancelled && !mapLoadedRef.current) {
              initOverlays();
            }
          }, 2500);
        } catch {
          setSdkStatus('fallback');
        }
      })
      .catch(() => {
        if (!cancelled) setSdkStatus('fallback');
      });

    return () => {
      cancelled = true;
      mapLoadedRef.current = false;
      resizeObserver?.disconnect();
      try {
        pickupMarkerRef.current?.remove?.();
        dropMarkerRef.current?.remove?.();
        driverMarkerRef.current?.remove?.();
        routePolylineRef.current?.remove?.();
        if (mapInstanceRef.current && window.mappls?.remove) {
          if (routePolylineRef.current) {
            window.mappls.remove({ map: mapInstanceRef.current, layer: routePolylineRef.current });
          }
        }
        mapInstanceRef.current?.remove?.();
      } catch {
        // Ignore cleanup errors
      }
      pickupMarkerRef.current = null;
      dropMarkerRef.current = null;
      driverMarkerRef.current = null;
      routePolylineRef.current = null;
      mapInstanceRef.current = null;
    };
  }, [hasApiKey, mapDomId]);

  // 2. Sync marker positions, route polyline, and camera bounds dynamically
  useEffect(() => {
    if (sdkStatus !== 'ready' || !mapInstanceRef.current || !mapLoadedRef.current) return;

    try {
      pickupMarkerRef.current?.setPosition?.({ lat: effectivePickup.lat, lng: effectivePickup.lng });

      if (effectiveDrop && window.mappls?.Marker) {
        if (!dropMarkerRef.current) {
          dropMarkerRef.current = new window.mappls.Marker({
            map: mapInstanceRef.current,
            position: { lat: effectiveDrop.lat, lng: effectiveDrop.lng },
            html: makePinHtml('D', '#D97706'),
            draggable: Boolean(latestRef.current.onUpdateDropCoords),
            popupHtml: `<div><strong>Drop:</strong> ${latestRef.current.dropLandmark || 'Drop'}</div>`,
          });
          dropMarkerRef.current.addListener?.('dragend', (evt: unknown) => {
            const coords = extractLngLatFromMapEvent(evt);
            if (coords && latestRef.current.onUpdateDropCoords) {
              setPinMoved(true);
              latestRef.current.onUpdateDropCoords(coords);
            }
          });
        } else {
          dropMarkerRef.current.setPosition?.({ lat: effectiveDrop.lat, lng: effectiveDrop.lng });
        }
      } else if (!effectiveDrop && dropMarkerRef.current) {
        dropMarkerRef.current.remove?.();
        dropMarkerRef.current = null;
      }

      if (effectiveDrop && window.mappls?.Polyline) {
        if (!routePolylineRef.current) {
          try {
            routePolylineRef.current = new window.mappls.Polyline({
              map: mapInstanceRef.current,
              path: [
                { lat: effectivePickup.lat, lng: effectivePickup.lng },
                { lat: effectiveDrop.lat, lng: effectiveDrop.lng },
              ],
              strokeColor: '#0F172A',
              strokeOpacity: 0.85,
              strokeWeight: 4,
            });
          } catch {}
        } else {
          routePolylineRef.current.setPath?.([
            { lat: effectivePickup.lat, lng: effectivePickup.lng },
            { lat: effectiveDrop.lat, lng: effectiveDrop.lng },
          ]);
        }
      } else if (!effectiveDrop && routePolylineRef.current) {
        routePolylineRef.current.remove?.();
        routePolylineRef.current = null;
      }

      if (driverCoords && window.mappls?.Marker) {
        if (!driverMarkerRef.current) {
          driverMarkerRef.current = new window.mappls.Marker({
            map: mapInstanceRef.current,
            position: { lat: driverCoords.lat, lng: driverCoords.lng },
            html: '<div style="background:#0f172a;color:#fbbf24;border:2px solid #fff;border-radius:999px;padding:3px 8px;font-size:11px;font-weight:800;box-shadow:0 2px 6px rgba(0,0,0,0.35);">DRIVER</div>',
            popupHtml: '<div><strong>Driver Live Location</strong></div>',
          });
        } else {
          driverMarkerRef.current.setPosition?.({ lat: driverCoords.lat, lng: driverCoords.lng });
        }
      } else if (!driverCoords && driverMarkerRef.current) {
        driverMarkerRef.current.remove?.();
        driverMarkerRef.current = null;
      }

      if (!pinMoved) {
        const pts = [effectivePickup];
        if (effectiveDrop) pts.push(effectiveDrop);
        if (driverCoords) pts.push(driverCoords);
        fitMapToCoordinates(mapInstanceRef.current, pts);
      }
    } catch {
      // Ignore transient SDK update errors
    }
  }, [
    sdkStatus,
    effectivePickup.lat,
    effectivePickup.lng,
    effectiveDrop?.lat,
    effectiveDrop?.lng,
    driverCoords,
    pinMoved,
  ]);

  // Interactive fallback map coordinate projection inside a 360x210 SVG viewport
  const svgWidth = 360;
  const svgHeight = 210;

  const allPoints = [effectivePickup];
  if (effectiveDrop) allPoints.push(effectiveDrop);
  if (driverCoords) allPoints.push(driverCoords);
  const minLat = Math.min(...allPoints.map((p) => p.lat));
  const maxLat = Math.max(...allPoints.map((p) => p.lat));
  const minLng = Math.min(...allPoints.map((p) => p.lng));
  const maxLng = Math.max(...allPoints.map((p) => p.lng));

  const latSpan = Math.max(0.028, (maxLat - minLat) * 1.9);
  const lngSpan = Math.max(0.036, (maxLng - minLng) * 1.9);
  const centerLat = (minLat + maxLat) / 2;
  const centerLng = (minLng + maxLng) / 2;

  const projectToSvg = (coord: Coordinates) => {
    const x = svgWidth / 2 + ((coord.lng - centerLng) / lngSpan) * (svgWidth * 0.72);
    const y = svgHeight / 2 - ((coord.lat - centerLat) / latSpan) * (svgHeight * 0.68);
    return {
      x: Math.max(36, Math.min(svgWidth - 36, x)),
      y: Math.max(34, Math.min(svgHeight - 30, y)),
    };
  };

  const pickupPt = projectToSvg(effectivePickup);
  const dropPt = effectiveDrop ? projectToSvg(effectiveDrop) : null;
  const driverPt = driverCoords ? projectToSvg(driverCoords) : null;

  const handleFallbackMapClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!isEditable) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;

    const newLng = centerLng + ((relX - 0.5) * lngSpan) / 0.72;
    const newLat = centerLat - ((relY - 0.5) * latSpan) / 0.68;
    const coords = {
      lat: Number(newLat.toFixed(5)),
      lng: Number(newLng.toFixed(5)),
    };

    setPinMoved(true);
    if (pinTarget === 'pickup' && onUpdatePickupCoords) {
      onUpdatePickupCoords(coords);
    } else if (onUpdateDropCoords) {
      onUpdateDropCoords(coords);
    }
  };

  const mapHeightClass = compact ? 'h-56 sm:h-64' : 'h-72 sm:h-80';

  return (
    <section
      aria-label="Route map preview"
      className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white"
    >
      {/* Clean Map Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
          <Navigation className="h-4 w-4 text-slate-700" aria-hidden="true" />
          <span>{sdkStatus === 'ready' ? t('liveMapLabel') : t('routePinMap')}</span>
          {typeof distanceKm === 'number' && (
            <>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="font-mono text-slate-600 tabular-nums">
                {distanceKm.toFixed(1)} km {isApproxDistance ? `(${t('approxDistance')})` : t('roadShort')}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isEditable && (
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
              {onUpdatePickupCoords && (
                <button
                  type="button"
                  onClick={() => setPinTarget('pickup')}
                  className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-bold transition whitespace-nowrap ${
                    pinTarget === 'pickup'
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t('pickupPin')}
                </button>
              )}
              {onUpdateDropCoords && (
                <button
                  type="button"
                  onClick={() => setPinTarget('drop')}
                  className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-bold transition whitespace-nowrap ${
                    pinTarget === 'drop'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t('dropPin')}
                </button>
              )}
            </div>
          )}

          {pinMoved && onResetPins && (
            <button
              type="button"
              onClick={() => {
                setPinMoved(false);
                onResetPins();
              }}
              aria-label={t('resetPins')}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{t('resetPins')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Mappls Live Container OR Safe Interactive Fallback */}
      {hasApiKey && sdkStatus !== 'fallback' ? (
        <div ref={mapWrapperRef} className={`relative w-full ${mapHeightClass} bg-slate-100`}>
          <div id={mapDomId} className="h-full w-full" />
          {sdkStatus === 'loading' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-100/85 text-xs font-bold text-slate-700">
              {t('mapLoading')}
            </div>
          )}
        </div>
      ) : (
        <div className="relative bg-slate-100">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            onClick={handleFallbackMapClick}
            role="img"
            aria-label={`Interactive fallback route map from ${pickupLandmark || 'Pickup'} to ${dropLandmark || 'Drop'}`}
            className={`block ${mapHeightClass} w-full select-none ${isEditable ? 'cursor-crosshair' : ''}`}
          >
            <rect width={svgWidth} height={svgHeight} fill="#F1F5F9" />
            <path
              d="M0 48 H360 M0 105 H360 M0 162 H360 M72 0 V210 M180 0 V210 M288 0 V210"
              stroke="#E2E8F0"
              strokeWidth="2"
            />
            <path
              d="M0 140 Q140 102 360 74"
              stroke="#CBD5E1"
              strokeWidth="6"
              fill="none"
            />
            <path
              d="M112 0 Q146 105 212 210"
              stroke="#CBD5E1"
              strokeWidth="5"
              fill="none"
            />

            {dropPt && (
              <line
                x1={pickupPt.x}
                y1={pickupPt.y}
                x2={dropPt.x}
                y2={dropPt.y}
                stroke="#0F172A"
                strokeWidth="3"
                strokeDasharray="6 5"
              />
            )}

            {dropPt && typeof distanceKm === 'number' && (
              <g
                transform={`translate(${(pickupPt.x + dropPt.x) / 2}, ${
                  (pickupPt.y + dropPt.y) / 2 - 12
                })`}
              >
                <rect x="-32" y="-11" width="64" height="20" rx="6" fill="#0F172A" />
                <text
                  x="0"
                  y="3"
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="10"
                  fontWeight="700"
                >
                  {distanceKm.toFixed(1)} km
                </text>
              </g>
            )}

            <g transform={`translate(${pickupPt.x}, ${pickupPt.y})`}>
              <circle r="13" fill="#047857" stroke="#FFFFFF" strokeWidth="2.5" />
              <text
                x="0"
                y="4"
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize="11"
                fontWeight="800"
              >
                P
              </text>
            </g>

            {dropPt && (
              <g transform={`translate(${dropPt.x}, ${dropPt.y})`}>
                <circle r="13" fill="#D97706" stroke="#FFFFFF" strokeWidth="2.5" />
                <text
                  x="0"
                  y="4"
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="11"
                  fontWeight="800"
                >
                  D
                </text>
              </g>
            )}

            {driverPt && (
              <g transform={`translate(${driverPt.x}, ${driverPt.y})`}>
                <circle r="14" fill="#0F172A" stroke="#FBBF24" strokeWidth="3" />
                <text
                  x="0"
                  y="4"
                  textAnchor="middle"
                  fill="#FBBF24"
                  fontSize="10"
                  fontWeight="800"
                >
                  DRV
                </text>
              </g>
            )}
          </svg>

          <div className="flex items-start gap-2 border-t border-amber-200/80 bg-amber-50/90 px-4 py-2 text-[11px] font-medium text-amber-950">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              {hasApiKey
                ? t('mapFallbackNotice')
                : t('devMapKeyNotice')}
            </span>
          </div>
        </div>
      )}

      {/* Clean Landmark Summary Footer */}
      <div className="grid grid-cols-1 divide-y divide-slate-100 border-t border-slate-100 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <div className="flex items-center gap-2.5 px-4 py-2.5">
          <LocateFixed className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-slate-900">
              {pickupLandmark || t('pickupPoint')}
            </p>
            <p className="text-[11px] text-slate-500">
              {hasGpsLock || pickupCoords ? t('pickupPinSet') : t('townCenterPin')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 px-4 py-2.5">
          <MapPin className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-slate-900">
              {dropLandmark || t('tapMapOrSearchDrop')}
            </p>
            <p className="text-[11px] text-slate-500">
              {dropCoords ? t('dropPinSetOnMap') : t('tapMapToSetPinShort')}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
