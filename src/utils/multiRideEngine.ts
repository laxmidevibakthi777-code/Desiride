import type {
  CoPassengerSummary,
  Coordinates,
  FareEstimate,
  FareSettings,
  PoolEfficiencyStats,
  PoolMatchCandidate,
  PoolPlan,
  PoolStop,
  PoolSummaryRow,
  RideMode,
  RideRequest,
  VehicleId,
} from '../types/ride';
import {
  calculateApproxRoadDistanceKm,
  calculateFare,
  getVehicleConfig,
} from './rideLogic';
import { calculateMetersBetween } from './routePathEngine';

export const SHARED_DISCOUNT_PCT = 25;
export const STAGE_1_PICKUP_METERS = 50;
export const STAGE_2_PICKUP_METERS = 250;
export const DROP_CORRIDOR_MAX_METERS = 1500;
export const MIN_BEARING_ALIGNMENT_DOT = 0.25;
export const MAX_DETOUR_ABS_KM = 1.8;
export const MAX_DETOUR_RATIO = 0.35;

export const VEHICLE_SEAT_LIMITS: Record<VehicleId, number> = {
  bike: 1,
  auto: 3,
  erickshaw: 4,
};

const VEHICLE_SPEED_KMPH: Record<VehicleId, number> = {
  bike: 28,
  auto: 22,
  erickshaw: 18,
};

const ROAD_FACTOR = 1.25;

export function getVehicleMaxSeats(vehicleType: VehicleId): number {
  return VEHICLE_SEAT_LIMITS[vehicleType] ?? 1;
}

export function isPoolCapableVehicle(vehicleType: VehicleId): boolean {
  return getVehicleMaxSeats(vehicleType) > 1;
}

export function getEffectiveRideMode(ride: Pick<RideRequest, 'rideMode' | 'vehicleType'>): RideMode {
  if (!isPoolCapableVehicle(ride.vehicleType)) return 'solo';
  return ride.rideMode === 'shared' ? 'shared' : 'solo';
}

export function getEffectiveSeats(ride: Pick<RideRequest, 'seatsRequested' | 'vehicleType'>): number {
  const max = getVehicleMaxSeats(ride.vehicleType);
  const raw = Math.round(ride.seatsRequested ?? 1);
  return Math.max(1, Math.min(max, Number.isFinite(raw) ? raw : 1));
}

/**
 * Calculates the shared fare (25% off Solo fare), rounded to the nearest ₹5,
 * never dropping below the vehicle's configured minimum fare.
 */
export function calculateSharedFare(
  vehicleType: VehicleId,
  distanceKm: number,
  fareSettings?: Partial<FareSettings>
): FareEstimate & { soloFare: number; savingsInr: number; discountPct: number } {
  const solo = calculateFare(vehicleType, distanceKm, fareSettings);
  if (!isPoolCapableVehicle(vehicleType)) {
    return {
      ...solo,
      soloFare: solo.totalFare,
      savingsInr: 0,
      discountPct: 0,
    };
  }

  const vehicle = getVehicleConfig(vehicleType, fareSettings);
  const discountedRaw = solo.totalFare * (1 - SHARED_DISCOUNT_PCT / 100);
  const rounded = Math.round(discountedRaw / 5) * 5;
  const totalFare = Math.max(vehicle.minFare, Math.min(solo.totalFare, rounded));
  const savingsInr = Math.max(0, solo.totalFare - totalFare);

  return {
    ...solo,
    totalFare,
    soloFare: solo.totalFare,
    savingsInr,
    discountPct: SHARED_DISCOUNT_PCT,
  };
}

/**
 * Fast local flat-earth meters conversion (accurate for town-scale pooling < 20 km).
 */
function toLocalXY(origin: Coordinates, pt: Coordinates): { x: number; y: number } {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * cosLat;
  return {
    x: (pt.lng - origin.lng) * metersPerDegLng,
    y: (pt.lat - origin.lat) * metersPerDegLat,
  };
}

/**
 * Shortest distance in meters from a point to a line segment A->B.
 * Also returns projection ratio `t` in [0, 1].
 */
export function projectPointToSegmentMeters(
  point: Coordinates,
  segStart: Coordinates,
  segEnd: Coordinates
): { distanceMeters: number; t: number; closest: Coordinates } {
  const a = toLocalXY(segStart, segStart);
  const b = toLocalXY(segStart, segEnd);
  const p = toLocalXY(segStart, point);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;

  if (lenSq < 1e-6) {
    return {
      distanceMeters: calculateMetersBetween(point, segStart),
      t: 0,
      closest: segStart,
    };
  }

  const tRaw = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  const t = Math.max(0, Math.min(1, tRaw));
  const closest: Coordinates = {
    lat: segStart.lat + (segEnd.lat - segStart.lat) * t,
    lng: segStart.lng + (segEnd.lng - segStart.lng) * t,
  };
  return {
    distanceMeters: calculateMetersBetween(point, closest),
    t,
    closest,
  };
}

export interface PolylineProjection {
  distanceMeters: number;
  segmentIndex: number;
  t: number;
  progressRatio: number;
  closest: Coordinates;
}

/**
 * Computes minimum distance from a point to any segment of a polyline,
 * along with its normalized progress [0..1] along the route.
 */
export function distanceToPolylineMeters(
  point: Coordinates,
  polyline: Coordinates[]
): PolylineProjection {
  if (!polyline.length) {
    return {
      distanceMeters: Number.POSITIVE_INFINITY,
      segmentIndex: 0,
      t: 0,
      progressRatio: 0,
      closest: point,
    };
  }
  if (polyline.length === 1) {
    return {
      distanceMeters: calculateMetersBetween(point, polyline[0]),
      segmentIndex: 0,
      t: 0,
      progressRatio: 0,
      closest: polyline[0],
    };
  }

  const segCount = polyline.length - 1;
  let best: PolylineProjection = {
    distanceMeters: Number.POSITIVE_INFINITY,
    segmentIndex: 0,
    t: 0,
    progressRatio: 0,
    closest: polyline[0],
  };

  for (let i = 0; i < segCount; i += 1) {
    const proj = projectPointToSegmentMeters(point, polyline[i], polyline[i + 1]);
    if (proj.distanceMeters < best.distanceMeters) {
      best = {
        distanceMeters: proj.distanceMeters,
        segmentIndex: i,
        t: proj.t,
        progressRatio: (i + proj.t) / segCount,
        closest: proj.closest,
      };
    }
  }
  return best;
}

/**
 * Cosine similarity (dot product of normalized direction vectors) between
 * trip vector A (originA->destA) and trip vector B (originB->destB).
 * Returns +1 for identical direction, 0 for perpendicular, -1 for opposite.
 */
export function computeBearingAlignmentDot(
  originA: Coordinates,
  destA: Coordinates,
  originB: Coordinates,
  destB: Coordinates
): number {
  const vecA = toLocalXY(originA, destA);
  const vecB = toLocalXY(originB, destB);
  const magA = Math.hypot(vecA.x, vecA.y);
  const magB = Math.hypot(vecB.x, vecB.y);
  if (magA < 25 || magB < 25) {
    // Very short hops within a single chowk do not penalize angle jitter
    return 0.5;
  }
  return (vecA.x * vecB.x + vecA.y * vecB.y) / (magA * magB);
}

function getExactRoadKm(a: Coordinates, b: Coordinates): number {
  const meters = calculateMetersBetween(a, b);
  return Math.max(0.02, (meters / 1000) * ROAD_FACTOR);
}

function getTravelMinutes(distanceKm: number, vehicleType: VehicleId): number {
  const speed = VEHICLE_SPEED_KMPH[vehicleType] ?? 20;
  return Math.max(1, Math.round((distanceKm / speed) * 60));
}

function getRideCoordsOrFallback(
  coords: Coordinates | null | undefined,
  fallback: Coordinates
): Coordinates {
  if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
    return coords;
  }
  return fallback;
}

interface InternalNode {
  ride: RideRequest;
  type: 'pickup' | 'drop';
  coords: Coordinates;
  landmark: string;
  seats: number;
}

function buildStopNodesForRide(
  ride: RideRequest,
  fallbackCenter: Coordinates
): InternalNode[] {
  const pickupCoords = getRideCoordsOrFallback(ride.pickupCoords, fallbackCenter);
  const dropFallback: Coordinates = {
    lat: pickupCoords.lat + 0.012,
    lng: pickupCoords.lng + 0.008,
  };
  const dropCoords = getRideCoordsOrFallback(ride.dropCoords, dropFallback);
  const seats = getEffectiveSeats(ride);
  const nodes: InternalNode[] = [];

  if (ride.status === 'searching' || ride.status === 'accepted') {
    nodes.push({
      ride,
      type: 'pickup',
      coords: pickupCoords,
      landmark: ride.pickupLandmark,
      seats,
    });
  }

  if (ride.status !== 'completed' && ride.status !== 'cancelled') {
    nodes.push({
      ride,
      type: 'drop',
      coords: dropCoords,
      landmark: ride.dropLandmark,
      seats,
    });
  }

  return nodes;
}

function evaluateSequenceMetrics(
  startPos: Coordinates,
  order: InternalNode[],
  vehicleType: VehicleId
): {
  totalKm: number;
  weightedScore: number;
  dropKmByRide: Record<string, number>;
  legDistances: number[];
  cumDistances: number[];
  etas: number[];
} {
  let prev = startPos;
  let totalKm = 0;
  let weightedScore = 0;
  let dropWaitPenalty = 0;
  const dropKmByRide: Record<string, number> = {};
  const legDistances: number[] = [];
  const cumDistances: number[] = [];
  const etas: number[] = [];

  for (let i = 0; i < order.length; i += 1) {
    const node = order[i];
    const legKm = getExactRoadKm(prev, node.coords);
    totalKm += legKm;
    // Slight preference to finish drops promptly once picked up (fair rider wait)
    if (node.type === 'drop') {
      dropWaitPenalty += totalKm * 0.12;
      dropKmByRide[node.ride.id] = totalKm;
    } else {
      dropWaitPenalty += totalKm * 0.06;
    }
    legDistances.push(Math.round(legKm * 100) / 100);
    cumDistances.push(Math.round(totalKm * 100) / 100);
    etas.push(getTravelMinutes(totalKm, vehicleType));
    prev = node.coords;
  }

  weightedScore = totalKm + dropWaitPenalty;
  return { totalKm, weightedScore, dropKmByRide, legDistances, cumDistances, etas };
}

/**
 * Exact precedence-constrained stop sequence optimizer (supports up to 4 active riders).
 * Enforces that pickup(i) always occurs before drop(i), and already-boarded riders only
 * require a drop stop.
 */
export function optimizePoolStops(
  driverPos: Coordinates,
  activeRides: RideRequest[],
  vehicleType: VehicleId,
  fallbackCenter?: Coordinates
): PoolPlan {
  const usableRides = activeRides.filter(
    (r) => r.status !== 'completed' && r.status !== 'cancelled'
  );
  const center =
    fallbackCenter ||
    driverPos ||
    usableRides[0]?.pickupCoords || { lat: 26.8467, lng: 80.9462 };
  const maxSeats = getVehicleMaxSeats(vehicleType);
  const usedSeats = usableRides.reduce((sum, r) => sum + getEffectiveSeats(r), 0);
  const existingPoolId =
    usableRides.find((r) => r.poolId)?.poolId ||
    `POOL-${usableRides[0]?.id?.replace('DR-', '') || 'NEW'}`;

  const rideNodes = usableRides.map((r) => buildStopNodesForRide(r, center));
  const allNodes = rideNodes.flat();

  if (allNodes.length === 0) {
    return {
      poolId: existingPoolId,
      vehicleType,
      maxSeats,
      usedSeats: 0,
      openSeats: maxSeats,
      rideCount: 0,
      stops: [],
      totalRouteKm: 0,
      totalEtaMins: 0,
      combinedFareInr: 0,
      directSumKm: 0,
      kmSaved: 0,
      perRideDetourKm: {},
      activePolyline: [driverPos],
    };
  }

  // Exact backtracking enumeration with pickup-before-drop precedence
  const bestState: { order: InternalNode[]; score: number; totalKm: number } = {
    order: allNodes,
    score: Number.POSITIVE_INFINITY,
    totalKm: Number.POSITIVE_INFINITY,
  };

  const pickupDoneByRide = new Map<string, boolean>();
  for (const r of usableRides) {
    pickupDoneByRide.set(r.id, r.status === 'started');
  }

  const used = new Array<boolean>(allNodes.length).fill(false);
  const current: InternalNode[] = [];

  const backtrack = (runningKm: number, prev: Coordinates) => {
    // Simple lower-bound prune when a complete route is already found
    if (runningKm >= bestState.score) return;

    if (current.length === allNodes.length) {
      const metrics = evaluateSequenceMetrics(driverPos, current, vehicleType);
      if (metrics.weightedScore < bestState.score) {
        bestState.order = [...current];
        bestState.score = metrics.weightedScore;
        bestState.totalKm = metrics.totalKm;
      }
      return;
    }

    for (let i = 0; i < allNodes.length; i += 1) {
      if (used[i]) continue;
      const node = allNodes[i];
      if (node.type === 'drop' && !pickupDoneByRide.get(node.ride.id)) {
        continue;
      }

      used[i] = true;
      current.push(node);
      if (node.type === 'pickup') pickupDoneByRide.set(node.ride.id, true);

      const stepKm = getExactRoadKm(prev, node.coords);
      backtrack(runningKm + stepKm, node.coords);

      if (node.type === 'pickup') pickupDoneByRide.set(node.ride.id, false);
      current.pop();
      used[i] = false;
    }
  };

  // Safety cap: if somehow > 4 rides (> 8 nodes), fall back to greedy nearest feasible
  if (allNodes.length <= 8) {
    backtrack(0, driverPos);
  } else {
    const greedy: InternalNode[] = [];
    const remaining = [...allNodes];
    let curPos = driverPos;
    while (remaining.length > 0) {
      let bestIdx = -1;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < remaining.length; i += 1) {
        const n = remaining[i];
        if (n.type === 'drop' && !pickupDoneByRide.get(n.ride.id)) continue;
        const d = getExactRoadKm(curPos, n.coords);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      const chosen = remaining.splice(bestIdx, 1)[0];
      if (chosen.type === 'pickup') pickupDoneByRide.set(chosen.ride.id, true);
      greedy.push(chosen);
      curPos = chosen.coords;
    }
    bestState.order = greedy;
  }

  const finalMetrics = evaluateSequenceMetrics(driverPos, bestState.order, vehicleType);
  const stops: PoolStop[] = bestState.order.map((node, idx) => ({
    stopIndex: idx + 1,
    rideId: node.ride.id,
    type: node.type,
    coords: node.coords,
    landmark: node.landmark,
    riderName: node.ride.riderName,
    riderPhone: node.ride.riderPhone,
    startPin: node.type === 'pickup' ? node.ride.startPin : undefined,
    fareInr: node.ride.fareInr,
    rideStatus: node.ride.status,
    seats: node.seats,
    legDistanceKm: finalMetrics.legDistances[idx] ?? 0,
    cumulativeDistanceKm: finalMetrics.cumDistances[idx] ?? 0,
    etaMins: finalMetrics.etas[idx] ?? 1,
    matchTier: node.ride.matchTier,
  }));

  // Compute direct baseline distance for each rider from current state
  const perRideDetourKm: Record<string, number> = {};
  let directSumKm = 0;
  for (const r of usableRides) {
    const pCoords = getRideCoordsOrFallback(r.pickupCoords, center);
    const dCoords = getRideCoordsOrFallback(r.dropCoords, {
      lat: pCoords.lat + 0.012,
      lng: pCoords.lng + 0.008,
    });
    const directTripKm =
      r.status === 'started'
        ? getExactRoadKm(driverPos, dCoords)
        : getExactRoadKm(driverPos, pCoords) + getExactRoadKm(pCoords, dCoords);
    directSumKm += directTripKm;

    const scheduledDropKm = finalMetrics.dropKmByRide[r.id] ?? directTripKm;
    const pickupStop = stops.find((s) => s.rideId === r.id && s.type === 'pickup');
    const riderEffectiveTripKm = pickupStop
      ? Math.max(0, scheduledDropKm - pickupStop.cumulativeDistanceKm)
      : scheduledDropKm;
    const soloPassengerKm =
      r.status === 'started'
        ? getExactRoadKm(driverPos, dCoords)
        : getExactRoadKm(pCoords, dCoords);

    perRideDetourKm[r.id] = Math.max(
      0,
      Math.round((riderEffectiveTripKm - soloPassengerKm) * 100) / 100
    );
  }

  const totalRouteKm = Math.round(finalMetrics.totalKm * 100) / 100;
  const roundedDirectSum = Math.round(directSumKm * 100) / 100;
  const kmSaved = Math.max(0, Math.round((roundedDirectSum - totalRouteKm) * 100) / 100);
  const combinedFareInr = usableRides.reduce((sum, r) => sum + (r.fareInr || 0), 0);
  const totalEtaMins = stops.length ? stops[stops.length - 1].etaMins : 0;

  return {
    poolId: existingPoolId,
    vehicleType,
    maxSeats,
    usedSeats,
    openSeats: Math.max(0, maxSeats - usedSeats),
    rideCount: usableRides.length,
    stops,
    totalRouteKm,
    totalEtaMins,
    combinedFareInr,
    directSumKm: roundedDirectSum,
    kmSaved,
    perRideDetourKm,
    activePolyline: [driverPos, ...stops.map((s) => s.coords)],
  };
}

/**
 * Evaluates whether a searching shared ride can be dynamically pooled into a driver's
 * active shared trip(s). Enforces:
 * - Same vehicle type & pool-capable vehicle (Auto/E-Rickshaw)
 * - Active rides are all `shared` (never mixes into a `solo` trip)
 * - Seat capacity (`usedSeats + seatsRequested <= maxSeats`)
 * - Two-stage pickup radius: Stage 1 (<= 50m), Stage 2 (51m..250m along route corridor)
 * - Drop corridor alignment & bearing dot product >= 0.25 (rejects opposite direction)
 * - Detour cap per existing rider: <= max(1.8 km, 0.35 * directKm)
 */
export function evaluatePoolCandidate(
  driverPos: Coordinates,
  activeRides: RideRequest[],
  candidate: RideRequest,
  activePolyline?: Coordinates[],
  vehicleType?: VehicleId
): PoolMatchCandidate | null {
  const effectiveVehicle = vehicleType ?? candidate.vehicleType;
  if (!isPoolCapableVehicle(effectiveVehicle)) return null;
  if (candidate.status !== 'searching') return null;
  if (candidate.vehicleType !== effectiveVehicle) return null;
  if (getEffectiveRideMode(candidate) !== 'shared') return null;
  if (!candidate.pickupCoords || !candidate.dropCoords) return null;

  const usableActive = activeRides.filter(
    (r) => r.status === 'accepted' || r.status === 'started'
  );
  if (usableActive.length === 0) return null;

  // Never pool into a Solo ride or mismatched vehicle
  if (usableActive.some((r) => getEffectiveRideMode(r) !== 'shared')) return null;
  if (usableActive.some((r) => r.vehicleType !== effectiveVehicle)) return null;

  const maxSeats = getVehicleMaxSeats(effectiveVehicle);
  const usedSeats = usableActive.reduce((sum, r) => sum + getEffectiveSeats(r), 0);
  const neededSeats = getEffectiveSeats(candidate);
  if (usedSeats + neededSeats > maxSeats) return null;

  const currentPlan = optimizePoolStops(driverPos, usableActive, effectiveVehicle);
  const polyline =
    activePolyline && activePolyline.length >= 2
      ? activePolyline
      : currentPlan.activePolyline;

  const distToDriverMeters = calculateMetersBetween(driverPos, candidate.pickupCoords);
  const pickupProj = distanceToPolylineMeters(candidate.pickupCoords, polyline);
  const matchDistanceMeters = Math.round(
    Math.min(distToDriverMeters, pickupProj.distanceMeters)
  );

  // Two-stage radius gate: Stage 1 (<= 50m), Stage 2 (51m..250m)
  if (matchDistanceMeters > STAGE_2_PICKUP_METERS) return null;
  const matchTier =
    matchDistanceMeters <= STAGE_1_PICKUP_METERS ? 'exact_nearby' : 'corridor_nearby';

  // Bearing alignment check against overall active route vector
  const routeEnd = polyline[polyline.length - 1] ?? candidate.dropCoords;
  const bearingDot = computeBearingAlignmentDot(
    driverPos,
    routeEnd,
    candidate.pickupCoords,
    candidate.dropCoords
  );
  if (bearingDot < MIN_BEARING_ALIGNMENT_DOT) return null;

  // Drop must sit reasonably close to the active route corridor (or extend straight ahead)
  const dropProj = distanceToPolylineMeters(candidate.dropCoords, polyline);
  const dropCorridorMeters = Math.round(dropProj.distanceMeters);
  if (dropCorridorMeters > DROP_CORRIDOR_MAX_METERS && dropProj.progressRatio < 0.85) {
    return null;
  }

  // Simulate inserting candidate into optimized stop sequence
  const previewPlan = optimizePoolStops(
    driverPos,
    [...usableActive, candidate],
    effectiveVehicle
  );

  const addedDetourKm = Math.max(
    0,
    Math.round((previewPlan.totalRouteKm - currentPlan.totalRouteKm) * 100) / 100
  );

  let maxExistingRiderExtraKm = 0;
  for (const existing of usableActive) {
    const beforeDetour = currentPlan.perRideDetourKm[existing.id] ?? 0;
    const afterDetour = previewPlan.perRideDetourKm[existing.id] ?? 0;
    const extraKm = Math.max(0, afterDetour - beforeDetour);
    const directKm = existing.dropCoords && existing.pickupCoords
      ? calculateApproxRoadDistanceKm(existing.pickupCoords, existing.dropCoords)
      : Math.max(1, existing.distanceKm);
    const allowedExtraKm = Math.max(MAX_DETOUR_ABS_KM, directKm * MAX_DETOUR_RATIO);

    if (afterDetour > allowedExtraKm) {
      return null;
    }
    if (extraKm > maxExistingRiderExtraKm) {
      maxExistingRiderExtraKm = extraKm;
    }
  }

  // Also ensure the candidate themselves is not severely detoured
  const candidateDetourKm = previewPlan.perRideDetourKm[candidate.id] ?? 0;
  const candidateDirectKm = candidate.dropCoords && candidate.pickupCoords
    ? calculateApproxRoadDistanceKm(candidate.pickupCoords, candidate.dropCoords)
    : Math.max(1, candidate.distanceKm);
  const candidateAllowedDetour = Math.max(
    MAX_DETOUR_ABS_KM,
    candidateDirectKm * MAX_DETOUR_RATIO
  );
  if (candidateDetourKm > candidateAllowedDetour) {
    return null;
  }

  const candidatePickupStop = previewPlan.stops.find(
    (s) => s.rideId === candidate.id && s.type === 'pickup'
  );
  const pickupEtaMins = candidatePickupStop?.etaMins ?? 2;

  // Composite score (lower is better): favors Stage 1 proximity, low detour, strong heading alignment
  const tierBonus = matchTier === 'exact_nearby' ? 0 : 1.1;
  const bearingPenalty = (1 - Math.max(-1, Math.min(1, bearingDot))) * 1.4;
  const score =
    Math.round(
      (tierBonus +
        addedDetourKm * 1.6 +
        matchDistanceMeters / 180 +
        dropCorridorMeters / 1200 +
        bearingPenalty) *
        100
    ) / 100;

  const roundedExtra = Math.round(maxExistingRiderExtraKm * 10) / 10;
  const reasonText =
    matchTier === 'exact_nearby'
      ? `Pickup ${matchDistanceMeters} m away · +${addedDetourKm.toFixed(1)} km detour`
      : `On-route ${matchDistanceMeters} m · +${addedDetourKm.toFixed(1)} km detour`;

  return {
    ride: candidate,
    matchTier,
    matchDistanceMeters,
    dropCorridorMeters,
    bearingDot: Math.round(bearingDot * 100) / 100,
    addedDetourKm,
    maxExistingRiderExtraKm: roundedExtra,
    pickupEtaMins,
    projectedTotalKm: previewPlan.totalRouteKm,
    projectedCombinedFareInr: previewPlan.combinedFareInr,
    projectedKmSaved: previewPlan.kmSaved,
    score,
    reasonText,
    previewPlan,
  };
}

/**
 * Splits incoming searching rides for a driver into:
 * - `poolMatches`: ranked compatible shared riders within 50m / 250m corridor
 * - `standaloneRides`: regular fresh requests when driver has no active pool
 */
export function rankDriverIncomingRides(
  driverPos: Coordinates | null,
  activeRides: RideRequest[],
  searchingRides: RideRequest[],
  vehicleType: VehicleId,
  ignoredRideIds: string[] = [],
  activePolyline?: Coordinates[]
): { poolMatches: PoolMatchCandidate[]; standaloneRides: RideRequest[] } {
  const ignored = new Set(ignoredRideIds);
  const eligible = searchingRides.filter(
    (r) => r.status === 'searching' && r.vehicleType === vehicleType && !ignored.has(r.id)
  );

  const usableActive = activeRides.filter(
    (r) => r.status === 'accepted' || r.status === 'started'
  );

  // If driver has no active ride, show everything as standalone trips
  if (usableActive.length === 0) {
    return {
      poolMatches: [],
      standaloneRides: [...eligible].sort((a, b) => b.createdAt - a.createdAt),
    };
  }

  // If driver is carrying a Solo ride or non-poolable Bike, no new pickups can be accepted
  const canPoolMore =
    isPoolCapableVehicle(vehicleType) &&
    usableActive.every((r) => getEffectiveRideMode(r) === 'shared') &&
    usableActive.reduce((sum, r) => sum + getEffectiveSeats(r), 0) <
      getVehicleMaxSeats(vehicleType);

  if (!canPoolMore || !driverPos) {
    return { poolMatches: [], standaloneRides: [] };
  }

  const poolMatches: PoolMatchCandidate[] = [];
  for (const ride of eligible) {
    const match = evaluatePoolCandidate(
      driverPos,
      usableActive,
      ride,
      activePolyline,
      vehicleType
    );
    if (match) {
      poolMatches.push(match);
    }
  }

  poolMatches.sort((a, b) => a.score - b.score);

  return {
    poolMatches,
    standaloneRides: [],
  };
}

/**
 * Privacy-safe summary for the Rider active screen.
 * Intentionally omits co-passenger phone numbers, PINs, and full names.
 */
export function buildCoPassengerSummary(
  ride: RideRequest | null,
  allRides: RideRequest[]
): CoPassengerSummary | null {
  if (!ride) return null;
  const maxSeats = getVehicleMaxSeats(ride.vehicleType);
  const rideMode = getEffectiveRideMode(ride);
  const soloFareInr = ride.soloFareInr ?? ride.fareInr;
  const savingsInr = Math.max(0, soloFareInr - ride.fareInr);
  const poolDiscountPct = ride.poolDiscountPct ?? (rideMode === 'shared' ? SHARED_DISCOUNT_PCT : 0);

  if (!ride.poolId) {
    return {
      isPooled: false,
      poolId: null,
      rideMode,
      usedSeats: getEffectiveSeats(ride),
      maxSeats,
      coPassengerCount: 0,
      stopsBeforeYourDrop: 0,
      yourPickupOrder: null,
      yourDropOrder: null,
      savingsInr,
      soloFareInr,
      poolDiscountPct,
    };
  }

  const poolPeers = allRides.filter(
    (r) =>
      r.poolId === ride.poolId &&
      r.status !== 'cancelled' &&
      (r.status === 'accepted' || r.status === 'started' || r.id === ride.id)
  );

  const usedSeats = poolPeers.reduce((sum, r) => sum + getEffectiveSeats(r), 0);
  const coPassengerCount = Math.max(0, poolPeers.filter((r) => r.id !== ride.id).length);

  let stopsBeforeYourDrop = 0;
  let yourPickupOrder: number | null = ride.poolStopOrderPickup ?? null;
  let yourDropOrder: number | null = ride.poolStopOrderDrop ?? null;

  const anchor = ride.driverCoords || ride.pickupCoords;
  if (anchor && poolPeers.length > 0) {
    const plan = optimizePoolStops(anchor, poolPeers, ride.vehicleType);
    const pickupStop = plan.stops.find((s) => s.rideId === ride.id && s.type === 'pickup');
    const dropStop = plan.stops.find((s) => s.rideId === ride.id && s.type === 'drop');
    yourPickupOrder = pickupStop?.stopIndex ?? yourPickupOrder;
    yourDropOrder = dropStop?.stopIndex ?? yourDropOrder;
    if (dropStop) {
      stopsBeforeYourDrop = plan.stops.filter(
        (s) => s.stopIndex < dropStop.stopIndex && s.rideId !== ride.id
      ).length;
    }
  }

  return {
    isPooled: coPassengerCount > 0 || Boolean(ride.poolId),
    poolId: ride.poolId,
    rideMode,
    usedSeats: Math.min(maxSeats, Math.max(getEffectiveSeats(ride), usedSeats)),
    maxSeats,
    coPassengerCount,
    stopsBeforeYourDrop,
    yourPickupOrder,
    yourDropOrder,
    savingsInr,
    soloFareInr,
    poolDiscountPct,
  };
}

/**
 * Aggregates real multi-ride pool efficiency stats for the Admin Portal.
 */
export function computePoolEfficiencyStats(allRides: RideRequest[]): PoolEfficiencyStats {
  const nonCancelled = allRides.filter((r) => r.status !== 'cancelled');
  const sharedRequested = nonCancelled.filter((r) => getEffectiveRideMode(r) === 'shared');
  const pooledRides = nonCancelled.filter((r) => Boolean(r.poolId));
  const completedShared = sharedRequested.filter((r) => r.status === 'completed');

  const poolGroups = new Map<string, RideRequest[]>();
  for (const r of pooledRides) {
    if (!r.poolId) continue;
    const list = poolGroups.get(r.poolId) ?? [];
    list.push(r);
    poolGroups.set(r.poolId, list);
  }

  const pools: PoolSummaryRow[] = [];
  let activePoolCount = 0;
  let completedPoolCount = 0;
  let totalKmSaved = 0;
  let occupancySum = 0;

  for (const [poolId, group] of poolGroups.entries()) {
    const vehicleType = group[0].vehicleType;
    const maxSeats = getVehicleMaxSeats(vehicleType);
    const usedSeats = Math.min(
      maxSeats * Math.max(1, Math.ceil(group.length / maxSeats)),
      group.reduce((sum, r) => sum + getEffectiveSeats(r), 0)
    );
    const hasActive = group.some(
      (r) => r.status === 'accepted' || r.status === 'started'
    );
    if (hasActive) activePoolCount += 1;
    else completedPoolCount += 1;

    const totalFareInr = group.reduce((sum, r) => sum + (r.fareInr || 0), 0);
    const totalSavingsInr = group.reduce((sum, r) => {
      const solo = r.soloFareInr ?? r.fareInr;
      return sum + Math.max(0, solo - r.fareInr);
    }, 0);

    // Estimate route km saved when 2+ riders share a pool corridor
    let kmSaved = 0;
    const validGroup = group.filter((r) => r.pickupCoords && r.dropCoords);
    if (validGroup.length >= 2) {
      const startCoords = validGroup[0].driverCoords || validGroup[0].pickupCoords!;
      const directSum = validGroup.reduce(
        (sum, r) => sum + getExactRoadKm(r.pickupCoords!, r.dropCoords!),
        0
      );
      const asActive = validGroup.map((r) => ({
        ...r,
        status: r.status === 'completed' ? ('accepted' as const) : r.status,
      }));
      const plan = optimizePoolStops(startCoords, asActive, vehicleType);
      const pickupToDropSpan = Math.max(
        0,
        plan.totalRouteKm - getExactRoadKm(startCoords, validGroup[0].pickupCoords!)
      );
      kmSaved = Math.max(0, Math.round((directSum - pickupToDropSpan) * 100) / 100);
    } else if (group.length >= 2) {
      // Landmark-only pool fallback saving estimate (~30% overlap)
      const shortest = Math.min(...group.map((r) => r.distanceKm || 1));
      kmSaved = Math.round(shortest * 0.45 * 100) / 100;
    }

    totalKmSaved += kmSaved;
    occupancySum += group.reduce((sum, r) => sum + getEffectiveSeats(r), 0);

    pools.push({
      poolId,
      vehicleType,
      driverName: group.find((r) => r.driverName)?.driverName || 'DesiRide Driver',
      status: hasActive ? 'active' : 'completed',
      riderCount: group.length,
      usedSeats: Math.min(maxSeats, group.reduce((sum, r) => sum + getEffectiveSeats(r), 0)),
      maxSeats,
      totalFareInr,
      totalSavingsInr,
      kmSaved,
      updatedAt: Math.max(...group.map((r) => r.updatedAt ?? r.createdAt)),
    });
  }

  pools.sort((a, b) => b.updatedAt - a.updatedAt);

  const totalRiderSavingsInr = nonCancelled.reduce((sum, r) => {
    const solo = r.soloFareInr ?? r.fareInr;
    return sum + Math.max(0, solo - r.fareInr);
  }, 0);

  const poolMatchRatePct =
    sharedRequested.length > 0
      ? Math.round(
          (pooledRides.filter((r) => getEffectiveRideMode(r) === 'shared').length /
            sharedRequested.length) *
            100
        )
      : 0;

  const avgOccupancy =
    poolGroups.size > 0
      ? Math.round((occupancySum / poolGroups.size) * 10) / 10
      : 0;

  return {
    totalRidesConsidered: nonCancelled.length,
    sharedRequestedCount: sharedRequested.length,
    pooledRidesCount: pooledRides.length,
    completedSharedCount: completedShared.length,
    activePoolCount,
    completedPoolCount,
    poolMatchRatePct,
    avgOccupancy,
    totalRiderSavingsInr,
    totalKmSaved: Math.round(totalKmSaved * 100) / 100,
    pools,
  };
}
