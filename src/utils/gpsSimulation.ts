import type { Coordinates, PoolStop } from '../types/ride';
import { calculateMetersBetween } from './routePathEngine';

export type SimulationSpeedMultiplier = 1 | 2 | 4;

export interface SimulationStopMarker {
  stopIndex: number;
  rideId: string;
  type: 'pickup' | 'drop';
  landmark: string;
  riderName: string;
  coords: Coordinates;
  distanceFromStartMeters: number;
}

export interface SimulationRoute {
  points: Coordinates[];
  cumulativeMeters: number[];
  totalMeters: number;
  stops: SimulationStopMarker[];
}

export interface SimulationFrame {
  coords: Coordinates;
  bearingDeg: number;
  progressRatio: number;
  traveledMeters: number;
  remainingMeters: number;
  totalMeters: number;
  speedKmph: number;
  etaMins: number;
  completedStopIndices: number[];
  nextStop: (SimulationStopMarker & {
    distanceToNextMeters: number;
    etaToNextMins: number;
  }) | null;
  traveledPath: Coordinates[];
  remainingPath: Coordinates[];
  isArrivedAtStop: boolean;
  isComplete: boolean;
}

export const DEFAULT_SIM_SPEED_KMPH = 26;
export const STOP_ARRIVAL_RADIUS_METERS = 35;
const MAX_STEP_DT_MS = 1000;

/**
 * Returns compass bearing in degrees [0, 360) from point A to point B.
 * 0 = North, 90 = East, 180 = South, 270 = West.
 */
export function computeBearingDeg(from: Coordinates, to: Coordinates): number {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;

  if (Math.abs(lat2 - lat1) < 1e-10 && Math.abs(dLng) < 1e-10) {
    return 0;
  }

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/**
 * Computes a realistic driver approach coordinate slightly before the first stop
 * when the driver has no distinct live GPS offset yet.
 */
export function buildDefaultDriverStartCoords(firstStopCoords: Coordinates): Coordinates {
  return {
    lat: Number((firstStopCoords.lat - 0.0014).toFixed(5)),
    lng: Number((firstStopCoords.lng - 0.0012).toFixed(5)),
  };
}

/**
 * Builds an ordered simulation route through the driver's starting location
 * and every stop in the active pool sequence (matching the visible map line).
 */
export function buildSimulationRoute(
  startCoords: Coordinates | null,
  poolStops: PoolStop[],
  fallbackPolyline?: Coordinates[]
): SimulationRoute {
  const points: Coordinates[] = [];
  const cumulativeMeters: number[] = [];
  const stops: SimulationStopMarker[] = [];

  const pushPoint = (coord: Coordinates): number => {
    if (points.length === 0) {
      points.push({ lat: coord.lat, lng: coord.lng });
      cumulativeMeters.push(0);
      return 0;
    }
    const prev = points[points.length - 1];
    const dist = calculateMetersBetween(prev, coord);
    if (dist < 1) {
      return cumulativeMeters[cumulativeMeters.length - 1];
    }
    const nextTotal = cumulativeMeters[cumulativeMeters.length - 1] + dist;
    points.push({ lat: coord.lat, lng: coord.lng });
    cumulativeMeters.push(nextTotal);
    return nextTotal;
  };

  if (poolStops.length >= 2 && fallbackPolyline && fallbackPolyline.length >= 2) {
    // Road-snapped multi-stop mode: follow every curve in the downloaded road polyline
    for (const pt of fallbackPolyline) {
      pushPoint(pt);
    }
    let minSearchIdx = 0;
    for (const stop of poolStops) {
      let bestIdx = minSearchIdx;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = minSearchIdx; i < points.length; i += 1) {
        const d = calculateMetersBetween(points[i], stop.coords);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      minSearchIdx = bestIdx;
      stops.push({
        stopIndex: stop.stopIndex,
        rideId: stop.rideId,
        type: stop.type,
        landmark: stop.landmark,
        riderName: stop.riderName,
        coords: stop.coords,
        distanceFromStartMeters: cumulativeMeters[bestIdx] ?? 0,
      });
    }
  } else if (poolStops.length >= 2) {
    if (startCoords) {
      pushPoint(startCoords);
    }
    for (const stop of poolStops) {
      const distFromStart = pushPoint(stop.coords);
      stops.push({
        stopIndex: stop.stopIndex,
        rideId: stop.rideId,
        type: stop.type,
        landmark: stop.landmark,
        riderName: stop.riderName,
        coords: stop.coords,
        distanceFromStartMeters: distFromStart,
      });
    }
  } else if (fallbackPolyline && fallbackPolyline.length >= 2) {
    if (startCoords) {
      pushPoint(startCoords);
    }
    for (const pt of fallbackPolyline) {
      pushPoint(pt);
    }
    if (poolStops.length === 1) {
      stops.push({
        stopIndex: poolStops[0].stopIndex,
        rideId: poolStops[0].rideId,
        type: poolStops[0].type,
        landmark: poolStops[0].landmark,
        riderName: poolStops[0].riderName,
        coords: poolStops[0].coords,
        distanceFromStartMeters: cumulativeMeters[cumulativeMeters.length - 1] ?? 0,
      });
    }
  }

  const totalMeters = cumulativeMeters[cumulativeMeters.length - 1] ?? 0;
  return {
    points,
    cumulativeMeters,
    totalMeters,
    stops,
  };
}

/**
 * Converts elapsed frame time and playback multiplier into distance traveled in meters.
 * Clamps dtMs so backgrounded browser tabs never teleport the vehicle.
 */
export function computeStepMeters(
  dtMs: number,
  speedKmph: number = DEFAULT_SIM_SPEED_KMPH,
  multiplier: SimulationSpeedMultiplier = 1
): number {
  const safeDtMs = Math.max(0, Math.min(MAX_STEP_DT_MS, dtMs));
  const safeSpeedMps = Math.max(1, speedKmph) / 3.6;
  // Base 3x simulation pace so 1x feels responsive on short town trips (~2–4 km)
  return safeSpeedMps * (safeDtMs / 1000) * multiplier * 3;
}

/**
 * Samples position, heading, completed/upcoming stops, and trail geometry
 * at a given distance along a SimulationRoute.
 */
export function sampleSimulationFrame(
  route: SimulationRoute,
  progressMeters: number,
  speedKmph: number = DEFAULT_SIM_SPEED_KMPH
): SimulationFrame {
  const totalMeters = Math.max(0, route.totalMeters);

  if (route.points.length === 0) {
    return {
      coords: { lat: 0, lng: 0 },
      bearingDeg: 0,
      progressRatio: 0,
      traveledMeters: 0,
      remainingMeters: 0,
      totalMeters: 0,
      speedKmph,
      etaMins: 0,
      completedStopIndices: [],
      nextStop: null,
      traveledPath: [],
      remainingPath: [],
      isArrivedAtStop: false,
      isComplete: true,
    };
  }

  if (route.points.length === 1 || totalMeters <= 0) {
    const only = route.points[0];
    return {
      coords: only,
      bearingDeg: 0,
      progressRatio: 1,
      traveledMeters: 0,
      remainingMeters: 0,
      totalMeters: 0,
      speedKmph,
      etaMins: 0,
      completedStopIndices: route.stops.map((s) => s.stopIndex),
      nextStop: null,
      traveledPath: [only],
      remainingPath: [only],
      isArrivedAtStop: route.stops.length > 0,
      isComplete: true,
    };
  }

  const clamped = Math.max(0, Math.min(totalMeters, progressMeters));
  const isComplete = clamped >= totalMeters - 0.5;

  // Locate segment containing `clamped`
  let segIndex = 0;
  for (let i = 0; i < route.cumulativeMeters.length - 1; i += 1) {
    if (clamped >= route.cumulativeMeters[i] && clamped <= route.cumulativeMeters[i + 1]) {
      segIndex = i;
      break;
    }
    if (i === route.cumulativeMeters.length - 2) {
      segIndex = i;
    }
  }

  const segStartDist = route.cumulativeMeters[segIndex];
  const segEndDist = route.cumulativeMeters[segIndex + 1];
  const segLen = Math.max(1e-6, segEndDist - segStartDist);
  const t = Math.max(0, Math.min(1, (clamped - segStartDist) / segLen));

  const a = route.points[segIndex];
  const b = route.points[segIndex + 1];
  const coords: Coordinates = {
    lat: Number((a.lat + (b.lat - a.lat) * t).toFixed(6)),
    lng: Number((a.lng + (b.lng - a.lng) * t).toFixed(6)),
  };
  const bearingDeg = Math.round(computeBearingDeg(a, b));

  const traveledPath: Coordinates[] = [...route.points.slice(0, segIndex + 1), coords];
  const remainingPath: Coordinates[] = [coords, ...route.points.slice(segIndex + 1)];

  const remainingMeters = Math.max(0, totalMeters - clamped);
  const speedMpm = (Math.max(1, speedKmph) * 1000) / 60;
  const etaMins = remainingMeters <= 10 ? 0 : Math.max(1, Math.ceil(remainingMeters / speedMpm));

  const completedStopIndices: number[] = [];
  let nextStop: SimulationFrame['nextStop'] = null;
  let isArrivedAtStop = false;

  for (const stop of route.stops) {
    const distToStop = stop.distanceFromStartMeters - clamped;
    if (distToStop <= -STOP_ARRIVAL_RADIUS_METERS || isComplete) {
      completedStopIndices.push(stop.stopIndex);
    } else if (!nextStop) {
      const clampedDist = Math.max(0, distToStop);
      isArrivedAtStop = clampedDist <= STOP_ARRIVAL_RADIUS_METERS;
      nextStop = {
        ...stop,
        distanceToNextMeters: Math.round(clampedDist),
        etaToNextMins: clampedDist <= 10 ? 0 : Math.max(1, Math.ceil(clampedDist / speedMpm)),
      };
    }
  }

  return {
    coords,
    bearingDeg,
    progressRatio: clamped / totalMeters,
    traveledMeters: Math.round(clamped),
    remainingMeters: Math.round(remainingMeters),
    totalMeters: Math.round(totalMeters),
    speedKmph,
    etaMins,
    completedStopIndices,
    nextStop,
    traveledPath,
    remainingPath,
    isArrivedAtStop,
    isComplete,
  };
}

/**
 * Formats distance cleanly for mobile HUD badges (e.g. "240 m" or "1.4 km").
 */
export function formatSimulationDistance(meters: number): string {
  const safe = Math.max(0, Math.round(meters));
  if (safe < 1000) return `${safe} m`;
  return `${(safe / 1000).toFixed(1)} km`;
}
