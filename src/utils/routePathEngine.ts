import { CONFIG } from '../config.js';
import type {
  Coordinates,
  RouteKeyPoint,
  SavedRoutePath,
} from '../types/ride';
import { calculateApproxRoadDistanceKm, calculateDistanceKm } from './rideLogic';

export const SAVED_PATHS_STORAGE_KEY = 'desiride_saved_paths_v1';
const TOWN_INDEX_STORAGE_KEY = 'desiride_town_poi_cache_v1';

export interface OsrmStepInput {
  name?: string;
  distance?: number;
  duration?: number;
  maneuver?: {
    type?: string;
    modifier?: string;
    location?: [number, number];
  };
}

export interface CorridorLandmark {
  name: string;
  subtext?: string;
  coords: Coordinates;
}

export function calculateMetersBetween(a: Coordinates, b: Coordinates): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h =
    s1 * s1 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      s2 *
      s2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function snapCoordToken(c: Coordinates): string {
  // ~220m grid bucket so slight GPS jitter matches the same road corridor
  const latSnap = (Math.round(c.lat * 500) / 500).toFixed(3).replace('.', '_').replace('-', 'n');
  const lngSnap = (Math.round(c.lng * 500) / 500).toFixed(3).replace('.', '_').replace('-', 'n');
  return `${latSnap}_${lngSnap}`;
}

/**
 * Generates a deterministic, direction-agnostic corridor key so A->B and B->A
 * map to the same reusable website route record.
 */
export function buildCorridorKey(a: Coordinates, b: Coordinates): string {
  const t1 = snapCoordToken(a);
  const t2 = snapCoordToken(b);
  return t1 <= t2 ? `cor_${t1}__${t2}` : `cor_${t2}__${t1}`;
}

function perpendicularDistanceDeg(
  pt: Coordinates,
  lineStart: Coordinates,
  lineEnd: Coordinates
): number {
  const dx = lineEnd.lng - lineStart.lng;
  const dy = lineEnd.lat - lineStart.lat;
  if (dx === 0 && dy === 0) {
    return Math.hypot(pt.lng - lineStart.lng, pt.lat - lineStart.lat);
  }
  const num = Math.abs(
    dy * pt.lng - dx * pt.lat + lineEnd.lng * lineStart.lat - lineEnd.lat * lineStart.lng
  );
  const den = Math.hypot(dx, dy);
  return num / den;
}

function rdpRecursive(
  points: Coordinates[],
  toleranceDeg: number
): Coordinates[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let splitIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i += 1) {
    const d = perpendicularDistanceDeg(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }

  if (maxDist > toleranceDeg) {
    const left = rdpRecursive(points.slice(0, splitIdx + 1), toleranceDeg);
    const right = rdpRecursive(points.slice(splitIdx), toleranceDeg);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Ramer-Douglas-Peucker simplification that preserves road curves & turns
 * while keeping saved polylines compact for fast Firestore + browser loading.
 */
export function simplifyPath(
  points: Coordinates[],
  toleranceDeg = 0.00018,
  maxPoints = 120
): Coordinates[] {
  if (points.length <= 2) {
    return points.map((p) => ({
      lat: Number(p.lat.toFixed(5)),
      lng: Number(p.lng.toFixed(5)),
    }));
  }

  let tol = toleranceDeg;
  let simplified = rdpRecursive(points, tol);
  let guard = 0;
  while (simplified.length > maxPoints && guard < 8) {
    tol *= 1.5;
    simplified = rdpRecursive(points, tol);
    guard += 1;
  }

  return simplified.map((p) => ({
    lat: Number(p.lat.toFixed(5)),
    lng: Number(p.lng.toFixed(5)),
  }));
}

function minDistanceToPolylineKm(point: Coordinates, polyline: Coordinates[]): number {
  if (polyline.length === 0) return Number.POSITIVE_INFINITY;
  let minKm = Number.POSITIVE_INFINITY;
  for (const node of polyline) {
    const d = calculateDistanceKm(point, node);
    if (d < minKm) minKm = d;
  }
  return minKm;
}

function estimateProgressKmAlongPolyline(
  point: Coordinates,
  polyline: Coordinates[],
  totalDistanceKm: number
): number {
  if (polyline.length <= 1) return 0;
  let bestIdx = 0;
  let bestMeters = Number.POSITIVE_INFINITY;
  for (let i = 0; i < polyline.length; i += 1) {
    const m = calculateMetersBetween(point, polyline[i]);
    if (m < bestMeters) {
      bestMeters = m;
      bestIdx = i;
    }
  }
  const ratio = bestIdx / Math.max(1, polyline.length - 1);
  return Number((ratio * totalDistanceKm).toFixed(1));
}

function formatManeuverInstruction(step: OsrmStepInput): string {
  const mType = (step.maneuver?.type || '').toLowerCase();
  const mod = (step.maneuver?.modifier || '').toLowerCase();
  const road = (step.name || '').trim();

  let action = 'Seedhe chalein';
  if (mType === 'depart') {
    action = 'Yahan se niklein';
  } else if (mType === 'arrive') {
    action = 'Manzil par pahunchein';
  } else if (mType === 'roundabout' || mType === 'rotary') {
    action = 'Golchakkar (Chowk) se mudein';
  } else if (mod.includes('sharp left') || mod === 'left') {
    action = 'Baayein (Left) mudein';
  } else if (mod.includes('slight left')) {
    action = 'Halka Baayein lein';
  } else if (mod.includes('sharp right') || mod === 'right') {
    action = 'Daayein (Right) mudein';
  } else if (mod.includes('slight right')) {
    action = 'Halka Daayein lein';
  } else if (mod.includes('uturn')) {
    action = 'U-Turn lein';
  } else if (mType === 'fork') {
    action = mod.includes('left') ? 'Baayein road pakdein' : 'Daayein road pakdein';
  }

  return road ? `${action} · ${road}` : action;
}

/**
 * Extracts navigable key points (Pickup, road turns/junctions, nearby town landmarks,
 * and Drop) along a downloaded road path.
 */
export function extractPathKeyPoints(params: {
  origin: Coordinates;
  destination: Coordinates;
  originLabel: string;
  destinationLabel: string;
  polyline: Coordinates[];
  totalDistanceKm: number;
  steps?: OsrmStepInput[];
  nearbyLandmarks?: CorridorLandmark[];
}): RouteKeyPoint[] {
  const {
    origin,
    destination,
    originLabel,
    destinationLabel,
    polyline,
    totalDistanceKm,
    steps = [],
    nearbyLandmarks = [],
  } = params;

  const keyPoints: RouteKeyPoint[] = [
    {
      id: 'kp-pickup',
      coords: { lat: Number(origin.lat.toFixed(5)), lng: Number(origin.lng.toFixed(5)) },
      label: originLabel || 'Pickup',
      instruction: 'Pickup point se shuru karein',
      type: 'pickup',
      distanceFromStartKm: 0,
    },
  ];

  // 1. Extract road turn & junction points from OSRM steps
  let runningMeters = 0;
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const loc = step.maneuver?.location;
    const mType = (step.maneuver?.type || '').toLowerCase();
    const stepCoords: Coordinates | null =
      loc && loc.length >= 2
        ? { lat: Number(loc[1].toFixed(5)), lng: Number(loc[0].toFixed(5)) }
        : null;

    if (stepCoords && mType !== 'depart' && mType !== 'arrive') {
      const tooCloseToExisting = keyPoints.some(
        (kp) => calculateMetersBetween(kp.coords, stepCoords) < 90
      );
      const tooCloseToDest = calculateMetersBetween(stepCoords, destination) < 90;

      if (!tooCloseToExisting && !tooCloseToDest) {
        const roadName = (step.name || '').trim();
        keyPoints.push({
          id: `kp-turn-${i}`,
          coords: stepCoords,
          label: roadName || `Turn #${keyPoints.length}`,
          instruction: formatManeuverInstruction(step),
          type: 'turn',
          distanceFromStartKm: Number((runningMeters / 1000).toFixed(1)),
        });
      }
    }

    runningMeters += Number(step.distance || 0);
  }

  // 2. Attach key nearby landmarks (chowks, stations, hospitals) along the corridor
  for (let i = 0; i < nearbyLandmarks.length; i += 1) {
    const lm = nearbyLandmarks[i];
    if (!lm?.coords || !lm.name) continue;
    const distToRoute = minDistanceToPolylineKm(lm.coords, polyline);
    if (distToRoute > 0.6) continue;

    const tooClose = keyPoints.some(
      (kp) => calculateMetersBetween(kp.coords, lm.coords) < 110
    );
    const tooCloseToDest = calculateMetersBetween(lm.coords, destination) < 110;
    if (tooClose || tooCloseToDest) continue;

    keyPoints.push({
      id: `kp-lm-${i}-${lm.name.slice(0, 12).replace(/\s+/g, '_')}`,
      coords: lm.coords,
      label: lm.name,
      instruction: lm.subtext ? `Paas ka point · ${lm.subtext}` : 'Raaste ka mukhya point',
      type: 'landmark',
      distanceFromStartKm: estimateProgressKmAlongPolyline(lm.coords, polyline, totalDistanceKm),
    });

    if (keyPoints.length >= 16) break;
  }

  // 3. If polyline had sharp geometry bends without OSRM steps, infer key turn bends
  if (steps.length === 0 && polyline.length >= 3) {
    for (let i = 1; i < polyline.length - 1; i += 1) {
      const prev = polyline[i - 1];
      const curr = polyline[i];
      const next = polyline[i + 1];
      const a1 = Math.atan2(curr.lat - prev.lat, curr.lng - prev.lng);
      const a2 = Math.atan2(next.lat - curr.lat, next.lng - curr.lng);
      let diff = Math.abs(a2 - a1);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      if (diff >= 0.45) {
        const tooClose = keyPoints.some(
          (kp) => calculateMetersBetween(kp.coords, curr) < 140
        );
        const tooCloseToDest = calculateMetersBetween(curr, destination) < 140;
        if (!tooClose && !tooCloseToDest) {
          keyPoints.push({
            id: `kp-bend-${i}`,
            coords: curr,
            label: `Road Mod #${keyPoints.length}`,
            instruction: 'Raaste ka mod (Key point)',
            type: 'turn',
            distanceFromStartKm: estimateProgressKmAlongPolyline(curr, polyline, totalDistanceKm),
          });
        }
      }
      if (keyPoints.length >= 16) break;
    }
  }

  keyPoints.push({
    id: 'kp-drop',
    coords: { lat: Number(destination.lat.toFixed(5)), lng: Number(destination.lng.toFixed(5)) },
    label: destinationLabel || 'Drop',
    instruction: 'Drop location par pahunchein',
    type: 'drop',
    distanceFromStartKm: Number(totalDistanceKm.toFixed(1)),
  });

  return keyPoints.sort((a, b) => a.distanceFromStartKm - b.distanceFromStartKm);
}

/**
 * Matches a previously saved website path (either forward or reverse direction)
 * so any driver taking the same corridor loads the downloaded path & key points immediately.
 */
export function findMatchingSavedPath(
  savedPaths: SavedRoutePath[],
  origin: Coordinates,
  destination: Coordinates,
  toleranceKm = 0.65
): { path: SavedRoutePath; reversed: boolean } | null {
  let bestMatch: { path: SavedRoutePath; reversed: boolean; score: number } | null = null;

  for (const path of savedPaths) {
    if (!path.polyline || path.polyline.length < 2) continue;

    const fwdOrigErr = calculateDistanceKm(path.originCoords, origin);
    const fwdDestErr = calculateDistanceKm(path.destinationCoords, destination);
    if (fwdOrigErr <= toleranceKm && fwdDestErr <= toleranceKm) {
      const score = fwdOrigErr + fwdDestErr - Math.min(0.25, (path.hitCount || 0) * 0.02);
      if (!bestMatch || score < bestMatch.score) {
        bestMatch = { path, reversed: false, score };
      }
    }

    const revOrigErr = calculateDistanceKm(path.originCoords, destination);
    const revDestErr = calculateDistanceKm(path.destinationCoords, origin);
    if (revOrigErr <= toleranceKm && revDestErr <= toleranceKm) {
      const score = revOrigErr + revDestErr + 0.05 - Math.min(0.25, (path.hitCount || 0) * 0.02);
      if (!bestMatch || score < bestMatch.score) {
        bestMatch = { path, reversed: true, score };
      }
    }
  }

  if (!bestMatch) return null;

  if (!bestMatch.reversed) {
    return { path: bestMatch.path, reversed: false };
  }

  const totalKm = bestMatch.path.distanceKm;
  const reversedKeyPoints: RouteKeyPoint[] = [...bestMatch.path.keyPoints]
    .reverse()
    .map((kp) => ({
      ...kp,
      type: kp.type === 'pickup' ? 'drop' : kp.type === 'drop' ? 'pickup' : kp.type,
      distanceFromStartKm: Math.max(0, Number((totalKm - kp.distanceFromStartKm).toFixed(1))),
    }));

  const orientedPath: SavedRoutePath = {
    ...bestMatch.path,
    originLabel: bestMatch.path.destinationLabel,
    destinationLabel: bestMatch.path.originLabel,
    originCoords: bestMatch.path.destinationCoords,
    destinationCoords: bestMatch.path.originCoords,
    polyline: [...bestMatch.path.polyline].reverse(),
    driverTrail: bestMatch.path.driverTrail ? [...bestMatch.path.driverTrail].reverse() : undefined,
    keyPoints: reversedKeyPoints,
  };

  return { path: orientedPath, reversed: true };
}

/**
 * Records a driver's live GPS coordinate onto the corridor's recorded trail
 * whenever the driver moves at least `minMoveMeters` (default 30m).
 */
export function appendDriverBreadcrumb(
  path: SavedRoutePath,
  driverCoords: Coordinates,
  minMoveMeters = 30,
  now: number = Date.now()
): SavedRoutePath | null {
  const existingTrail = path.driverTrail || [];
  const lastPoint = existingTrail[existingTrail.length - 1];
  const rounded: Coordinates = {
    lat: Number(driverCoords.lat.toFixed(5)),
    lng: Number(driverCoords.lng.toFixed(5)),
  };

  if (lastPoint && calculateMetersBetween(lastPoint, rounded) < minMoveMeters) {
    return null;
  }

  const nextTrail = [...existingTrail, rounded].slice(-160);
  return {
    ...path,
    driverTrail: nextTrail,
    source: nextTrail.length >= 4 ? 'driver-recorded' : path.source,
    updatedAt: now,
  };
}

/**
 * Merges Firestore and localStorage saved path collections without losing newer updates.
 */
export function mergeRoutePaths(
  primary: SavedRoutePath[],
  secondary: SavedRoutePath[],
  maxItems = 80
): SavedRoutePath[] {
  const byCorridor = new Map<string, SavedRoutePath>();
  for (const item of [...secondary, ...primary]) {
    if (!item?.corridorKey && !item?.id) continue;
    const key = item.corridorKey || item.id;
    const existing = byCorridor.get(key);
    if (!existing || (item.updatedAt || 0) >= (existing.updatedAt || 0)) {
      byCorridor.set(key, item);
    }
  }
  return Array.from(byCorridor.values())
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, maxItems);
}

function getKnownCorridorLandmarks(center: Coordinates): CorridorLandmark[] {
  const out: CorridorLandmark[] = [];
  for (const spot of CONFIG.POPULAR_LANDMARKS) {
    const coords = { lat: spot.lat, lng: spot.lng };
    if (calculateDistanceKm(center, coords) <= 35) {
      out.push({ name: spot.name, subtext: 'Town stop', coords });
    }
  }

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(TOWN_INDEX_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          items?: Array<{ name?: string; subtext?: string; coords?: Coordinates | null }>;
        };
        for (const item of parsed.items || []) {
          if (item?.name && item.coords && calculateDistanceKm(center, item.coords) <= 35) {
            out.push({
              name: item.name,
              subtext: item.subtext,
              coords: item.coords,
            });
          }
        }
      }
    } catch {
      // Ignore storage read failures
    }
  }

  return out;
}

/**
 * Reverse geocodes coordinates using Photon / Nominatim (OSM-based, zero Mappls).
 */
export async function reverseGeocodeLocationOsm(coords: Coordinates): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://photon.komoot.io/reverse?lat=${coords.lat.toFixed(5)}&lon=${coords.lng.toFixed(5)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      features?: Array<{
        properties?: {
          name?: string;
          street?: string;
          locality?: string;
          city?: string;
          county?: string;
        };
      }>;
    };
    const p = json.features?.[0]?.properties;
    if (!p) return null;
    const parts = [p.name || p.street, p.locality || p.city || p.county]
      .map((s) => (s || '').trim())
      .filter(Boolean);
    const unique: string[] = [];
    for (const part of parts) {
      if (!unique.includes(part)) unique.push(part);
    }
    return unique.slice(0, 2).join(', ') || null;
  } catch {
    return null;
  }
}

/**
 * Downloads a real road polyline and turn-by-turn key points via OSRM + OSM landmarks
 * (never touches Mappls) and returns a ready-to-save `SavedRoutePath`.
 */
export async function downloadRoadPathFromMap(params: {
  origin: Coordinates;
  destination: Coordinates;
  originLabel: string;
  destinationLabel: string;
  downloadedByUid: string;
  downloadedByName: string;
  extraLandmarks?: CorridorLandmark[];
}): Promise<SavedRoutePath> {
  const {
    origin,
    destination,
    originLabel,
    destinationLabel,
    downloadedByUid,
    downloadedByName,
    extraLandmarks = [],
  } = params;

  const corridorKey = buildCorridorKey(origin, destination);
  const now = Date.now();
  const knownLandmarks = [...getKnownCorridorLandmarks(origin), ...extraLandmarks];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng.toFixed(5)},${origin.lat.toFixed(5)};${destination.lng.toFixed(5)},${destination.lat.toFixed(5)}?overview=full&geometries=geojson&steps=true`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const json = (await res.json()) as {
        code?: string;
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: Array<[number, number]> };
          legs?: Array<{ steps?: OsrmStepInput[] }>;
        }>;
      };

      const route = json.routes?.[0];
      const rawCoords = route?.geometry?.coordinates || [];
      if (rawCoords.length >= 2) {
        const polyline = simplifyPath(
          rawCoords.map(([lng, lat]) => ({ lat, lng })),
          0.00016,
          120
        );
        const distanceKm = Math.max(
          0.5,
          Math.round((Number(route?.distance || 0) / 1000) * 10) / 10
        );
        const durationMins = Math.max(
          2,
          Math.round(Number(route?.duration || 0) / 60)
        );
        const steps = route?.legs?.flatMap((leg) => leg.steps || []) || [];
        const keyPoints = extractPathKeyPoints({
          origin,
          destination,
          originLabel,
          destinationLabel,
          polyline,
          totalDistanceKm: distanceKm,
          steps,
          nearbyLandmarks: knownLandmarks,
        });

        return {
          id: corridorKey,
          corridorKey,
          originLabel,
          destinationLabel,
          originCoords: origin,
          destinationCoords: destination,
          polyline,
          keyPoints,
          driverTrail: [],
          distanceKm,
          durationMins,
          source: 'downloaded',
          downloadedByUid,
          downloadedByName,
          hitCount: 1,
          createdAt: now,
          updatedAt: now,
        };
      }
    }
  } catch {
    // Fall back gracefully below
  }

  // Fallback corridor synthesis using local along-route landmarks if OSRM is unreachable
  const approxKm = calculateApproxRoadDistanceKm(origin, destination);
  const directPolyline: Coordinates[] = [origin, destination];
  const midwayLandmarks = knownLandmarks
    .filter((lm) => minDistanceToPolylineKm(lm.coords, directPolyline) <= 0.7)
    .sort((a, b) => calculateDistanceKm(origin, a.coords) - calculateDistanceKm(origin, b.coords))
    .slice(0, 3);

  const fallbackPolyline = simplifyPath([
    origin,
    ...midwayLandmarks.map((l) => l.coords),
    destination,
  ]);

  const keyPoints = extractPathKeyPoints({
    origin,
    destination,
    originLabel,
    destinationLabel,
    polyline: fallbackPolyline,
    totalDistanceKm: approxKm,
    nearbyLandmarks: midwayLandmarks,
  });

  return {
    id: corridorKey,
    corridorKey,
    originLabel,
    destinationLabel,
    originCoords: origin,
    destinationCoords: destination,
    polyline: fallbackPolyline,
    keyPoints,
    driverTrail: [],
    distanceKm: approxKm,
    durationMins: Math.max(3, Math.round((approxKm / 20) * 60)),
    source: 'fallback',
    downloadedByUid,
    downloadedByName,
    hitCount: 1,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Fetches a real road-snapped driving polyline across an ordered list of
 * multi-stop waypoints using OSRM, returning null cleanly if unreachable.
 */
export async function fetchMultiStopRoadPolyline(
  waypoints: Coordinates[]
): Promise<Coordinates[] | null> {
  if (waypoints.length < 2) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const coordStr = waypoints
      .map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`)
      .join(';');
    const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
    };
    const raw = json.routes?.[0]?.geometry?.coordinates;
    if (!raw || raw.length < 2) return null;
    return simplifyPath(
      raw.map(([lng, lat]) => ({ lat, lng })),
      0.00012,
      160
    );
  } catch {
    return null;
  }
}

/**
 * Downloads nearby key map points around a driver's live location (stations, chowks,
 * hospitals, bus stands) via Photon (OSM) so the driver always sees local key points
 * on their map even while waiting for a ride.
 */
export async function downloadNearbyKeyPoints(center: Coordinates): Promise<RouteKeyPoint[]> {
  const queries = ['chowk', 'station', 'hospital', 'bus stand'];
  const minLng = (center.lng - 0.12).toFixed(4);
  const minLat = (center.lat - 0.12).toFixed(4);
  const maxLng = (center.lng + 0.12).toFixed(4);
  const maxLat = (center.lat + 0.12).toFixed(4);

  const discovered: CorridorLandmark[] = [...getKnownCorridorLandmarks(center)];

  const tasks = queries.map(async (q) => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=${center.lat.toFixed(
        4
      )}&lon=${center.lng.toFixed(4)}&limit=6&lang=en&bbox=${minLng},${minLat},${maxLng},${maxLat}`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return;
      const json = (await res.json()) as {
        features?: Array<{
          properties?: { name?: string; street?: string; locality?: string; city?: string };
          geometry?: { coordinates?: [number, number] };
        }>;
      };
      for (const f of json.features || []) {
        const coordsArr = f.geometry?.coordinates;
        const p = f.properties;
        if (!coordsArr || coordsArr.length < 2 || !p?.name) continue;
        discovered.push({
          name: p.name.trim(),
          subtext: p.locality || p.street || p.city || 'Nearby point',
          coords: { lat: Number(coordsArr[1].toFixed(5)), lng: Number(coordsArr[0].toFixed(5)) },
        });
      }
    } catch {
      // Ignore individual query timeouts
    }
  });

  await Promise.allSettled(tasks);

  const deduped: RouteKeyPoint[] = [];
  for (let i = 0; i < discovered.length; i += 1) {
    const item = discovered[i];
    const distKm = calculateDistanceKm(center, item.coords);
    if (distKm > 15) continue;
    const tooClose = deduped.some((kp) => calculateMetersBetween(kp.coords, item.coords) < 120);
    if (tooClose) continue;
    deduped.push({
      id: `area-kp-${i}-${item.name.slice(0, 10).replace(/\s+/g, '_')}`,
      coords: item.coords,
      label: item.name,
      instruction: item.subtext || 'Local key landmark',
      type: 'landmark',
      distanceFromStartKm: distKm,
    });
    if (deduped.length >= 12) break;
  }

  return deduped.sort((a, b) => a.distanceFromStartKm - b.distanceFromStartKm);
}
