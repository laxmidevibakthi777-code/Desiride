import assert from 'node:assert/strict';
import test from 'node:test';
import type { Coordinates, RideRequest } from '../types/ride';
import {
  buildCoPassengerSummary,
  calculateSharedFare,
  computeBearingAlignmentDot,
  computePoolEfficiencyStats,
  distanceToPolylineMeters,
  evaluatePoolCandidate,
  getVehicleMaxSeats,
  isPoolCapableVehicle,
  optimizePoolStops,
  rankDriverIncomingRides,
} from './multiRideEngine';

function makeRide(overrides: Partial<RideRequest>): RideRequest {
  return {
    id: overrides.id ?? 'DR-10001',
    riderId: overrides.riderId ?? 'rider-1',
    riderName: overrides.riderName ?? 'Rider One',
    riderPhone: overrides.riderPhone ?? '+919876543210',
    driverId: overrides.driverId ?? null,
    pickupLandmark: overrides.pickupLandmark ?? 'Main Market',
    dropLandmark: overrides.dropLandmark ?? 'Railway Station',
    pickupCoords: overrides.pickupCoords ?? { lat: 26.8467, lng: 80.9462 },
    dropCoords: overrides.dropCoords ?? { lat: 26.8667, lng: 80.9462 }, // ~2.22 km north
    hasGpsLock: true,
    vehicleType: overrides.vehicleType ?? 'auto',
    distanceKm: overrides.distanceKm ?? 2.8,
    fareInr: overrides.fareInr ?? 45,
    soloFareInr: overrides.soloFareInr ?? 60,
    poolDiscountPct: overrides.poolDiscountPct ?? 25,
    rideMode: overrides.rideMode ?? 'shared',
    seatsRequested: overrides.seatsRequested ?? 1,
    poolId: overrides.poolId ?? null,
    status: overrides.status ?? 'searching',
    startPin: overrides.startPin ?? '1234',
    createdAt: overrides.createdAt ?? 1000,
    ...overrides,
  };
}

test('vehicle seat limits and pool capability enforce Auto 3, E-Rickshaw 4, Bike 1 Solo-only', () => {
  assert.equal(getVehicleMaxSeats('auto'), 3);
  assert.equal(getVehicleMaxSeats('erickshaw'), 4);
  assert.equal(getVehicleMaxSeats('bike'), 1);

  assert.equal(isPoolCapableVehicle('auto'), true);
  assert.equal(isPoolCapableVehicle('erickshaw'), true);
  assert.equal(isPoolCapableVehicle('bike'), false);
});

test('calculateSharedFare applies 25% discount rounded to nearest ₹5 and respects minFare', () => {
  const autoShared = calculateSharedFare('auto', 4.0);
  assert.equal(autoShared.discountPct, 25);
  assert.equal(autoShared.totalFare % 5, 0);
  assert.ok(autoShared.totalFare < autoShared.soloFare);
  assert.equal(autoShared.savingsInr, autoShared.soloFare - autoShared.totalFare);

  const bikeSharedAttempt = calculateSharedFare('bike', 3.0);
  assert.equal(bikeSharedAttempt.discountPct, 0);
  assert.equal(bikeSharedAttempt.savingsInr, 0);
  assert.equal(bikeSharedAttempt.totalFare, bikeSharedAttempt.soloFare);
});

test('Stage 1 exact_nearby match succeeds for passenger 35m away going same corridor', () => {
  const driverPos: Coordinates = { lat: 26.8467, lng: 80.9462 };
  const activeRideB = makeRide({
    id: 'DR-B',
    riderName: 'Passenger B',
    status: 'started',
    driverId: 'drv-1',
    poolId: 'POOL-B',
    pickupCoords: { lat: 26.8467, lng: 80.9462 },
    dropCoords: { lat: 26.8667, lng: 80.9462 }, // ~2.2 km North
  });
  const candidateC = makeRide({
    id: 'DR-C',
    riderName: 'Passenger C',
    status: 'searching',
    pickupCoords: { lat: 26.84701, lng: 80.9462 }, // ~35m North
    dropCoords: { lat: 26.8580, lng: 80.9463 }, // Intermediate drop along B's route
  });

  const match = evaluatePoolCandidate(driverPos, [activeRideB], candidateC);
  assert.ok(match, 'expected Stage 1 match within 50m');
  assert.equal(match.matchTier, 'exact_nearby');
  assert.ok(match.matchDistanceMeters <= 50);
  assert.ok(match.bearingDot >= 0.9);
  assert.equal(match.previewPlan.usedSeats, 2);
  assert.equal(match.previewPlan.openSeats, 1);

  // Stop sequence should drop C BEFORE B (en-route intermediate drop)
  const dropOrder = match.previewPlan.stops.filter((s) => s.type === 'drop').map((s) => s.rideId);
  assert.deepEqual(dropOrder, ['DR-C', 'DR-B']);
});

test('Stage 2 corridor_nearby match succeeds between 51m and 250m along route polyline', () => {
  const driverPos: Coordinates = { lat: 26.8467, lng: 80.9462 };
  const activeRideB = makeRide({
    id: 'DR-B',
    status: 'started',
    driverId: 'drv-1',
    pickupCoords: { lat: 26.8467, lng: 80.9462 },
    dropCoords: { lat: 26.8667, lng: 80.9462 },
  });
  const candidateC = makeRide({
    id: 'DR-C',
    status: 'searching',
    // ~175m East off the mid-route corridor (~1.1km North of driver)
    pickupCoords: { lat: 26.8557, lng: 80.9479 },
    dropCoords: { lat: 26.8647, lng: 80.9465 },
  });

  const polyline: Coordinates[] = [driverPos, activeRideB.dropCoords!];
  const proj = distanceToPolylineMeters(candidateC.pickupCoords!, polyline);
  assert.ok(proj.distanceMeters > 50 && proj.distanceMeters <= 250);

  const match = evaluatePoolCandidate(driverPos, [activeRideB], candidateC, polyline);
  assert.ok(match, 'expected Stage 2 corridor match');
  assert.equal(match.matchTier, 'corridor_nearby');
  assert.ok(match.matchDistanceMeters > 50 && match.matchDistanceMeters <= 250);
});

test('rejects passenger beyond 250m from both driver and active route corridor', () => {
  const driverPos: Coordinates = { lat: 26.8467, lng: 80.9462 };
  const activeRideB = makeRide({
    id: 'DR-B',
    status: 'started',
    driverId: 'drv-1',
    pickupCoords: driverPos,
    dropCoords: { lat: 26.8667, lng: 80.9462 },
  });
  const farCandidate = makeRide({
    id: 'DR-FAR',
    status: 'searching',
    // ~600m East
    pickupCoords: { lat: 26.8557, lng: 80.9522 },
    dropCoords: { lat: 26.8657, lng: 80.9522 },
  });

  const match = evaluatePoolCandidate(driverPos, [activeRideB], farCandidate);
  assert.equal(match, null);
});

test('rejects opposite-direction passenger via bearing alignment', () => {
  const driverPos: Coordinates = { lat: 26.8467, lng: 80.9462 };
  const activeRideB = makeRide({
    id: 'DR-B',
    status: 'started',
    driverId: 'drv-1',
    pickupCoords: driverPos,
    dropCoords: { lat: 26.8667, lng: 80.9462 }, // North
  });
  const reverseCandidate = makeRide({
    id: 'DR-REV',
    status: 'searching',
    pickupCoords: { lat: 26.8469, lng: 80.9462 }, // ~22m away
    dropCoords: { lat: 26.8267, lng: 80.9462 }, // South (opposite)
  });

  const dot = computeBearingAlignmentDot(
    driverPos,
    activeRideB.dropCoords!,
    reverseCandidate.pickupCoords!,
    reverseCandidate.dropCoords!
  );
  assert.ok(dot < -0.9);
  assert.equal(evaluatePoolCandidate(driverPos, [activeRideB], reverseCandidate), null);
});

test('enforces Solo lock, Bike non-poolable, and seat capacity limits', () => {
  const driverPos: Coordinates = { lat: 26.8467, lng: 80.9462 };
  const activeSolo = makeRide({
    id: 'DR-SOLO',
    rideMode: 'solo',
    status: 'started',
    pickupCoords: driverPos,
    dropCoords: { lat: 26.8667, lng: 80.9462 },
  });
  const sharedCandidate = makeRide({
    id: 'DR-C',
    rideMode: 'shared',
    status: 'searching',
    pickupCoords: { lat: 26.8469, lng: 80.9462 },
    dropCoords: { lat: 26.8580, lng: 80.9462 },
  });

  // Cannot mix into Solo ride
  assert.equal(evaluatePoolCandidate(driverPos, [activeSolo], sharedCandidate), null);
  const soloRank = rankDriverIncomingRides(driverPos, [activeSolo], [sharedCandidate], 'auto');
  assert.equal(soloRank.poolMatches.length, 0);
  assert.equal(soloRank.standaloneRides.length, 0);

  // Full Auto (3/3 seats) rejects 4th passenger
  const autoFull = [
    makeRide({ id: 'A1', status: 'started', seatsRequested: 2 }),
    makeRide({ id: 'A2', status: 'accepted', seatsRequested: 1 }),
  ];
  assert.equal(evaluatePoolCandidate(driverPos, autoFull, sharedCandidate, undefined, 'auto'), null);

  // E-Rickshaw (3/4 seats) accepts 4th passenger
  const erickAlmostFull = [
    makeRide({ id: 'E1', vehicleType: 'erickshaw', status: 'started', seatsRequested: 2 }),
    makeRide({ id: 'E2', vehicleType: 'erickshaw', status: 'accepted', seatsRequested: 1 }),
  ];
  const erickCandidate = makeRide({
    id: 'E3',
    vehicleType: 'erickshaw',
    status: 'searching',
    seatsRequested: 1,
    pickupCoords: { lat: 26.8469, lng: 80.9462 },
    dropCoords: { lat: 26.8580, lng: 80.9462 },
  });
  assert.ok(
    evaluatePoolCandidate(driverPos, erickAlmostFull, erickCandidate, undefined, 'erickshaw')
  );
});

test('rejects candidate causing excessive detour beyond cap', () => {
  const driverPos: Coordinates = { lat: 26.8467, lng: 80.9462 };
  const activeRideB = makeRide({
    id: 'DR-B',
    status: 'started',
    pickupCoords: driverPos,
    dropCoords: { lat: 26.8667, lng: 80.9462 }, // ~2.2km North
  });
  const badDetourC = makeRide({
    id: 'DR-DETOUR',
    status: 'searching',
    pickupCoords: { lat: 26.8470, lng: 80.9462 }, // 33m away
    dropCoords: { lat: 26.8667, lng: 80.9850 }, // ~3.8km East off corridor
  });

  const match = evaluatePoolCandidate(driverPos, [activeRideB], badDetourC);
  assert.equal(match, null);
});

test('optimizePoolStops enforces pickup before drop and beats naive FIFO for nested drops', () => {
  const driverPos: Coordinates = { lat: 26.8467, lng: 80.9462 };
  const rideB = makeRide({
    id: 'B',
    status: 'accepted',
    pickupCoords: { lat: 26.8470, lng: 80.9462 },
    dropCoords: { lat: 26.8767, lng: 80.9462 }, // far north
    startPin: '1111',
  });
  const rideC = makeRide({
    id: 'C',
    status: 'accepted',
    pickupCoords: { lat: 26.8480, lng: 80.9462 }, // just ahead of B pickup
    dropCoords: { lat: 26.8580, lng: 80.9462 }, // mid-way drop
    startPin: '2222',
  });

  const plan = optimizePoolStops(driverPos, [rideB, rideC], 'auto');
  const seq = plan.stops.map((s) => `${s.type[0].toUpperCase()}:${s.rideId}`);
  // Optimal: P:B -> P:C -> D:C -> D:B (avoids backtracking from D:B back to P:C)
  assert.deepEqual(seq, ['P:B', 'P:C', 'D:C', 'D:B']);
  assert.ok(plan.kmSaved > 0);
  // Each pickup keeps its own distinct Start PIN
  assert.equal(plan.stops.find((s) => s.rideId === 'B' && s.type === 'pickup')?.startPin, '1111');
  assert.equal(plan.stops.find((s) => s.rideId === 'C' && s.type === 'pickup')?.startPin, '2222');
});

test('buildCoPassengerSummary preserves privacy (no phone/PIN fields) and reports stops before drop', () => {
  const rideB = makeRide({
    id: 'B',
    poolId: 'POOL-1',
    status: 'started',
    riderPhone: '+919999000011',
    startPin: '4321',
    fareInr: 45,
    soloFareInr: 60,
    pickupCoords: { lat: 26.8467, lng: 80.9462 },
    dropCoords: { lat: 26.8767, lng: 80.9462 },
  });
  const rideC = makeRide({
    id: 'C',
    poolId: 'POOL-1',
    status: 'accepted',
    riderPhone: '+919999000022',
    startPin: '8765',
    fareInr: 30,
    soloFareInr: 40,
    pickupCoords: { lat: 26.8480, lng: 80.9462 },
    dropCoords: { lat: 26.8580, lng: 80.9462 },
  });

  const summary = buildCoPassengerSummary(rideB, [rideB, rideC]);
  assert.ok(summary);
  assert.equal(summary.isPooled, true);
  assert.equal(summary.coPassengerCount, 1);
  assert.equal(summary.usedSeats, 2);
  assert.equal(summary.maxSeats, 3);
  assert.equal(summary.stopsBeforeYourDrop, 2); // P:C and D:C before D:B
  assert.equal(summary.savingsInr, 15);
  assert.equal('riderPhone' in summary, false);
  assert.equal('startPin' in summary, false);
});

test('computePoolEfficiencyStats aggregates match rate, savings, occupancy, and km saved', () => {
  const rides = [
    makeRide({
      id: 'R1',
      poolId: 'POOL-X',
      driverName: 'Ramesh',
      status: 'completed',
      rideMode: 'shared',
      fareInr: 45,
      soloFareInr: 60,
      pickupCoords: { lat: 26.8467, lng: 80.9462 },
      dropCoords: { lat: 26.8667, lng: 80.9462 },
    }),
    makeRide({
      id: 'R2',
      poolId: 'POOL-X',
      driverName: 'Ramesh',
      status: 'completed',
      rideMode: 'shared',
      fareInr: 30,
      soloFareInr: 40,
      pickupCoords: { lat: 26.8470, lng: 80.9462 },
      dropCoords: { lat: 26.8580, lng: 80.9462 },
    }),
    makeRide({
      id: 'R3',
      poolId: null,
      status: 'searching',
      rideMode: 'shared',
      fareInr: 35,
      soloFareInr: 45,
    }),
    makeRide({
      id: 'R4',
      poolId: null,
      status: 'completed',
      rideMode: 'solo',
      fareInr: 60,
      soloFareInr: 60,
    }),
  ];

  const stats = computePoolEfficiencyStats(rides);
  assert.equal(stats.totalRidesConsidered, 4);
  assert.equal(stats.sharedRequestedCount, 3);
  assert.equal(stats.pooledRidesCount, 2);
  assert.equal(stats.completedSharedCount, 2);
  assert.equal(stats.completedPoolCount, 1);
  assert.equal(stats.poolMatchRatePct, 67);
  assert.equal(stats.avgOccupancy, 2);
  assert.equal(stats.totalRiderSavingsInr, 35); // 15 + 10 + 10
  assert.ok(stats.totalKmSaved > 0);
  assert.equal(stats.pools.length, 1);
  assert.equal(stats.pools[0].poolId, 'POOL-X');
});
