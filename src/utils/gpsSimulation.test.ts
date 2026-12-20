import test from 'node:test';
import assert from 'node:assert/strict';
import type { PoolStop } from '../types/ride';
import {
  buildSimulationRoute,
  computeBearingDeg,
  computeStepMeters,
  formatSimulationDistance,
  sampleSimulationFrame,
} from './gpsSimulation';

const makeStop = (
  stopIndex: number,
  rideId: string,
  type: 'pickup' | 'drop',
  lat: number,
  lng: number,
  riderName: string
): PoolStop => ({
  stopIndex,
  rideId,
  type,
  coords: { lat, lng },
  landmark: `${riderName} ${type}`,
  riderName,
  fareInr: 50,
  rideStatus: type === 'pickup' ? 'accepted' : 'started',
  seats: 1,
  legDistanceKm: 0.5,
  cumulativeDistanceKm: stopIndex * 0.5,
  etaMins: stopIndex * 2,
});

test('computeBearingDeg returns accurate cardinal directions', () => {
  assert.equal(Math.round(computeBearingDeg({ lat: 26.8, lng: 80.9 }, { lat: 26.81, lng: 80.9 })), 0);
  assert.equal(Math.round(computeBearingDeg({ lat: 26.8, lng: 80.9 }, { lat: 26.8, lng: 80.91 })), 90);
  assert.equal(Math.round(computeBearingDeg({ lat: 26.81, lng: 80.9 }, { lat: 26.8, lng: 80.9 })), 180);
  assert.equal(Math.round(computeBearingDeg({ lat: 26.8, lng: 80.91 }, { lat: 26.8, lng: 80.9 })), 270);
});

test('buildSimulationRoute preserves ordered stop markers and cumulative distances', () => {
  const start = { lat: 26.8000, lng: 80.9000 };
  const stops: PoolStop[] = [
    makeStop(1, 'DR-1', 'pickup', 26.8050, 80.9000, 'Sita'),
    makeStop(2, 'DR-2', 'pickup', 26.8100, 80.9000, 'Anil'),
    makeStop(3, 'DR-1', 'drop', 26.8150, 80.9000, 'Sita'),
    makeStop(4, 'DR-2', 'drop', 26.8200, 80.9000, 'Anil'),
  ];

  const route = buildSimulationRoute(start, stops);
  assert.equal(route.points.length, 5);
  assert.equal(route.stops.length, 4);
  assert.ok(route.totalMeters > 2000 && route.totalMeters < 2400);
  assert.equal(route.stops[0].stopIndex, 1);
  assert.equal(route.stops[3].stopIndex, 4);
  assert.ok(route.stops[0].distanceFromStartMeters < route.stops[1].distanceFromStartMeters);
  assert.ok(route.stops[2].distanceFromStartMeters < route.stops[3].distanceFromStartMeters);
});

test('sampleSimulationFrame interpolates midway, tracks trails, and advances stops', () => {
  const start = { lat: 26.8000, lng: 80.9000 };
  const stops: PoolStop[] = [
    makeStop(1, 'DR-1', 'pickup', 26.8050, 80.9000, 'Sita'),
    makeStop(2, 'DR-2', 'drop', 26.8100, 80.9000, 'Sita'),
  ];

  const route = buildSimulationRoute(start, stops);
  const midFirstLeg = route.stops[0].distanceFromStartMeters * 0.5;
  const frame1 = sampleSimulationFrame(route, midFirstLeg, 24);

  assert.ok(frame1.coords.lat > 26.802 && frame1.coords.lat < 26.803);
  assert.equal(frame1.bearingDeg, 0);
  assert.equal(frame1.completedStopIndices.length, 0);
  assert.equal(frame1.nextStop?.stopIndex, 1);
  assert.equal(frame1.isArrivedAtStop, false);
  assert.equal(frame1.traveledPath.length, 2);
  assert.ok(frame1.remainingPath.length >= 2);

  // Near stop 1 flags arrival
  const frameAtStop1 = sampleSimulationFrame(route, route.stops[0].distanceFromStartMeters - 15, 24);
  assert.equal(frameAtStop1.nextStop?.stopIndex, 1);
  assert.equal(frameAtStop1.isArrivedAtStop, true);

  // Past stop 1 moves nextStop to stop 2
  const frameAfterStop1 = sampleSimulationFrame(route, route.stops[0].distanceFromStartMeters + 120, 24);
  assert.deepEqual(frameAfterStop1.completedStopIndices, [1]);
  assert.equal(frameAfterStop1.nextStop?.stopIndex, 2);

  // End clamps cleanly and marks complete
  const frameEnd = sampleSimulationFrame(route, route.totalMeters + 999, 24);
  assert.equal(frameEnd.progressRatio, 1);
  assert.equal(frameEnd.remainingMeters, 0);
  assert.equal(frameEnd.isComplete, true);
  assert.deepEqual(frameEnd.completedStopIndices, [1, 2]);
});

test('computeStepMeters scales with multiplier and clamps tab-background dtMs', () => {
  const step1x = computeStepMeters(200, 26, 1);
  const step2x = computeStepMeters(200, 26, 2);
  const step4x = computeStepMeters(200, 26, 4);
  const clamped = computeStepMeters(10000, 26, 1);
  const oneSec = computeStepMeters(1000, 26, 1);

  assert.ok(step1x > 0);
  assert.ok(Math.abs(step2x - step1x * 2) < 1e-6);
  assert.ok(Math.abs(step4x - step1x * 4) < 1e-6);
  assert.equal(clamped, oneSec);
});

test('formatSimulationDistance renders meters under 1 km and km above', () => {
  assert.equal(formatSimulationDistance(245), '245 m');
  assert.equal(formatSimulationDistance(0), '0 m');
  assert.equal(formatSimulationDistance(1000), '1.0 km');
  assert.equal(formatSimulationDistance(2340), '2.3 km');
});

test('buildSimulationRoute snaps multi-stop pool onto curved road polyline monotonically', () => {
  const stops: PoolStop[] = [
    makeStop(1, 'DR-1', 'pickup', 26.8010, 80.9010, 'Sita'),
    makeStop(2, 'DR-2', 'pickup', 26.8020, 80.9030, 'Anil'),
    makeStop(3, 'DR-1', 'drop', 26.8060, 80.9060, 'Sita'),
  ];
  const curvedRoad = [
    { lat: 26.8000, lng: 80.9000 },
    { lat: 26.8010, lng: 80.9010 }, // near stop 1
    { lat: 26.8010, lng: 80.9030 }, // road bend
    { lat: 26.8020, lng: 80.9030 }, // near stop 2
    { lat: 26.8050, lng: 80.9040 }, // road curve
    { lat: 26.8060, lng: 80.9060 }, // near stop 3
  ];

  const route = buildSimulationRoute(null, stops, curvedRoad);
  assert.equal(route.points.length, curvedRoad.length);
  assert.equal(route.stops.length, 3);
  assert.ok(route.stops[0].distanceFromStartMeters < route.stops[1].distanceFromStartMeters);
  assert.ok(route.stops[1].distanceFromStartMeters < route.stops[2].distanceFromStartMeters);
  assert.equal(route.stops[2].distanceFromStartMeters, route.totalMeters);
});
