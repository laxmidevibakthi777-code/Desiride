import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendDriverBreadcrumb,
  buildCorridorKey,
  extractPathKeyPoints,
  findMatchingSavedPath,
  mergeRoutePaths,
  simplifyPath,
} from './routePathEngine';
import type { SavedRoutePath } from '../types/ride';

test('buildCorridorKey is direction-agnostic and snaps nearby GPS jitter', () => {
  const a1 = { lat: 26.3511, lng: 86.0712 };
  const b1 = { lat: 26.3782, lng: 86.0914 };
  const a2 = { lat: 26.3514, lng: 86.0710 };
  const b2 = { lat: 26.3780, lng: 86.0911 };

  assert.equal(buildCorridorKey(a1, b1), buildCorridorKey(b1, a1));
  assert.equal(buildCorridorKey(a1, b1), buildCorridorKey(a2, b2));
});

test('simplifyPath preserves endpoints and sharp turns while removing collinear points', () => {
  const points = [
    { lat: 26.3500, lng: 86.0700 },
    { lat: 26.3520, lng: 86.0700 },
    { lat: 26.3540, lng: 86.0700 }, // collinear
    { lat: 26.3560, lng: 86.0700 }, // corner turn
    { lat: 26.3560, lng: 86.0740 },
    { lat: 26.3560, lng: 86.0780 }, // collinear
    { lat: 26.3560, lng: 86.0810 },
  ];

  const simplified = simplifyPath(points, 0.00015, 20);
  assert.equal(simplified.length, 3);
  assert.deepEqual(simplified[0], { lat: 26.35, lng: 86.07 });
  assert.deepEqual(simplified[1], { lat: 26.356, lng: 86.07 });
  assert.deepEqual(simplified[2], { lat: 26.356, lng: 86.081 });
});

test('extractPathKeyPoints captures pickup, OSRM turns, along-route landmarks, and drop', () => {
  const origin = { lat: 26.3500, lng: 86.0700 };
  const turnPt = { lat: 26.3550, lng: 86.0740 };
  const landmarkPt = { lat: 26.3590, lng: 86.0780 };
  const destination = { lat: 26.3650, lng: 86.0830 };

  const keyPoints = extractPathKeyPoints({
    origin,
    destination,
    originLabel: 'Station Chowk',
    destinationLabel: 'Bus Stand',
    polyline: [origin, turnPt, landmarkPt, destination],
    totalDistanceKm: 2.8,
    steps: [
      {
        name: 'Station Road',
        distance: 900,
        maneuver: { type: 'depart', location: [origin.lng, origin.lat] },
      },
      {
        name: 'Hospital Marg',
        distance: 1900,
        maneuver: { type: 'turn', modifier: 'right', location: [turnPt.lng, turnPt.lat] },
      },
    ],
    nearbyLandmarks: [
      { name: 'Sadar Hospital', subtext: 'Main Road', coords: landmarkPt },
      { name: 'Far Village', coords: { lat: 26.45, lng: 86.25 } }, // outside corridor
    ],
  });

  assert.equal(keyPoints[0].type, 'pickup');
  assert.equal(keyPoints[keyPoints.length - 1].type, 'drop');
  assert.ok(keyPoints.some((k) => k.type === 'turn' && k.label === 'Hospital Marg'));
  assert.ok(keyPoints.some((k) => k.type === 'landmark' && k.label === 'Sadar Hospital'));
  assert.ok(!keyPoints.some((k) => k.label === 'Far Village'));
});

test('findMatchingSavedPath matches forward corridors and cleanly reverses opposite-direction trips', () => {
  const origin = { lat: 26.3500, lng: 86.0700 };
  const mid = { lat: 26.3580, lng: 86.0760 };
  const dest = { lat: 26.3680, lng: 86.0850 };

  const saved: SavedRoutePath = {
    id: buildCorridorKey(origin, dest),
    corridorKey: buildCorridorKey(origin, dest),
    originLabel: 'Bazaar Chowk',
    destinationLabel: 'Railway Station',
    originCoords: origin,
    destinationCoords: dest,
    polyline: [origin, mid, dest],
    keyPoints: [
      { id: '1', coords: origin, label: 'Bazaar Chowk', type: 'pickup', distanceFromStartKm: 0 },
      { id: '2', coords: mid, label: 'College Mod', type: 'turn', distanceFromStartKm: 1.1 },
      { id: '3', coords: dest, label: 'Railway Station', type: 'drop', distanceFromStartKm: 2.5 },
    ],
    distanceKm: 2.5,
    durationMins: 9,
    source: 'downloaded',
    downloadedByUid: 'drv-1',
    downloadedByName: 'Ramesh',
    hitCount: 2,
    createdAt: 1000,
    updatedAt: 2000,
  };

  // Forward check (within ~250m)
  const fwd = findMatchingSavedPath([saved], { lat: 26.3508, lng: 86.0705 }, dest);
  assert.ok(fwd);
  assert.equal(fwd.reversed, false);
  assert.equal(fwd.path.polyline[0].lat, origin.lat);

  // Reverse check (another driver travels Station -> Bazaar)
  const rev = findMatchingSavedPath([saved], dest, origin);
  assert.ok(rev);
  assert.equal(rev.reversed, true);
  assert.equal(rev.path.originLabel, 'Railway Station');
  assert.equal(rev.path.destinationLabel, 'Bazaar Chowk');
  assert.equal(rev.path.polyline[0].lat, dest.lat);
  assert.equal(rev.path.keyPoints[0].type, 'pickup');
  assert.equal(rev.path.keyPoints[1].distanceFromStartKm, 1.4);

  // Unrelated corridor returns null
  const miss = findMatchingSavedPath([saved], { lat: 26.42, lng: 86.18 }, dest);
  assert.equal(miss, null);
});

test('appendDriverBreadcrumb records new GPS waypoints only after >=30m movement', () => {
  const basePath: SavedRoutePath = {
    id: 'cor_1',
    corridorKey: 'cor_1',
    originLabel: 'A',
    destinationLabel: 'B',
    originCoords: { lat: 26.35, lng: 86.07 },
    destinationCoords: { lat: 26.37, lng: 86.09 },
    polyline: [
      { lat: 26.35, lng: 86.07 },
      { lat: 26.37, lng: 86.09 },
    ],
    keyPoints: [],
    driverTrail: [{ lat: 26.3500, lng: 86.0700 }],
    distanceKm: 3,
    durationMins: 10,
    source: 'downloaded',
    downloadedByUid: 'drv-1',
    downloadedByName: 'Driver',
    hitCount: 1,
    createdAt: 1000,
    updatedAt: 1000,
  };

  // Stationary / <10m jitter ignored
  const ignored = appendDriverBreadcrumb(basePath, { lat: 26.35005, lng: 86.07005 }, 30, 2000);
  assert.equal(ignored, null);

  // ~110m movement appended
  const recorded = appendDriverBreadcrumb(basePath, { lat: 26.3510, lng: 86.0700 }, 30, 3000);
  assert.ok(recorded);
  assert.equal(recorded.driverTrail?.length, 2);
});

test('mergeRoutePaths deduplicates by corridorKey keeping the freshest timestamp', () => {
  const older: SavedRoutePath = {
    id: 'c1',
    corridorKey: 'c1',
    originLabel: 'Old',
    destinationLabel: 'Dest',
    originCoords: { lat: 26.35, lng: 86.07 },
    destinationCoords: { lat: 26.36, lng: 86.08 },
    polyline: [{ lat: 26.35, lng: 86.07 }, { lat: 26.36, lng: 86.08 }],
    keyPoints: [],
    distanceKm: 1.5,
    durationMins: 5,
    source: 'downloaded',
    downloadedByUid: 'd1',
    downloadedByName: 'D1',
    hitCount: 1,
    createdAt: 1000,
    updatedAt: 1000,
  };
  const newer = { ...older, originLabel: 'Fresh', hitCount: 3, updatedAt: 5000 };

  const merged = mergeRoutePaths([older], [newer]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].originLabel, 'Fresh');
  assert.equal(merged[0].hitCount, 3);
});
