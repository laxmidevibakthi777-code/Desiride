import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNavigationUrls,
  buildWhatsAppBookingUrl,
  calculateAllFares,
  calculateApproxRoadDistanceKm,
  calculateDistanceKm,
  calculateFare,
  createRideRequest,
  estimateFallbackDistanceKm,
  extractTenDigitPhone,
  filterMatchingDriverRides,
  formatIndianPhoneE164,
  recordCompletedRideEarnings,
  transitionRideStatus,
} from './rideLogic';

test('calculateDistanceKm computes Haversine and calculateApproxRoadDistanceKm applies 1.25 road factor', () => {
  const same = calculateDistanceKm({ lat: 26.8467, lng: 80.9462 }, { lat: 26.8467, lng: 80.9462 });
  assert.equal(same, 0.5);

  const station = { lat: 26.8392, lng: 80.9348 };
  const mandi = { lat: 26.8535, lng: 80.9524 };
  const straightKm = calculateDistanceKm(station, mandi);
  const roadApproxKm = calculateApproxRoadDistanceKm(station, mandi);
  assert.ok(straightKm >= 2.0 && straightKm <= 3.0);
  assert.ok(roadApproxKm >= straightKm);
  assert.equal(roadApproxKm, Math.max(0.5, Math.round(straightKm * 1.25 * 10) / 10));
});

test('estimateFallbackDistanceKm returns deterministic positive town distance', () => {
  const d1 = estimateFallbackDistanceKm('Station Chowk', 'Sabzi Mandi');
  const d2 = estimateFallbackDistanceKm('Station Chowk', 'Sabzi Mandi');
  assert.equal(d1, d2);
  assert.ok(d1 >= 1.5 && d1 <= 5.5);
});

test('calculateFare uses baseFare + perKmRate, rounds to nearest ₹5, and respects minFare', () => {
  const bikeShort = calculateFare('bike', 0.5);
  assert.equal(bikeShort.totalFare, 20);

  // Auto: 25 + 3.0 * 12 = 61 -> rounded to nearest ₹5 = 60
  const autoRide = calculateFare('auto', 3.0);
  assert.equal(autoRide.baseFare, 25);
  assert.equal(autoRide.distanceCharge, 36);
  assert.equal(autoRide.totalFare, 60);

  // Bike: 15 + 2.6 * 7 = 33.2 -> base 15 + 18 = 33 -> nearest ₹5 = 35
  const bikeMid = calculateFare('bike', 2.6);
  assert.equal(bikeMid.totalFare, 35);

  const all = calculateAllFares(2.0);
  assert.equal(all.length, 3);
  all.forEach((f) => assert.equal(f.totalFare % 5, 0));
});

test('calculateFare and createRideRequest honor Admin 1 km fareSettings overrides', () => {
  const customSettings = {
    bikePerKm: 10,
    bikeBase: 20,
    bikeMin: 30,
    autoPerKm: 18,
    autoBase: 30,
    autoMin: 40,
  };

  // Auto: 30 + 3.0 * 18 = 84 -> nearest ₹5 = 85
  const customAuto = calculateFare('auto', 3.0, customSettings);
  assert.equal(customAuto.baseFare, 30);
  assert.equal(customAuto.distanceCharge, 54);
  assert.equal(customAuto.totalFare, 85);

  const booked = createRideRequest({
    riderProfile: {
      uid: 'rider-custom',
      name: 'Kiran',
      role: 'rider',
      phone: '9876543210',
      vehicleType: 'auto',
    },
    pickupLandmark: 'Chowk',
    dropLandmark: 'Station',
    pickupCoords: null,
    dropCoords: null,
    hasGpsLock: false,
    vehicleType: 'auto',
    distanceKm: 3.0,
    fareSettings: customSettings,
    now: 1700000055555,
  });
  assert.equal(booked.fareInr, 85);
});

test('ride state machine progresses cleanly from searching to completed and supports rider cancel', () => {
  const rider = {
    uid: 'rider-1',
    name: 'Asha Devi',
    role: 'rider' as const,
    phone: '9876543210',
    vehicleType: 'auto' as const,
  };
  const driver = {
    uid: 'driver-1',
    name: 'Ramesh',
    role: 'driver' as const,
    phone: '9123456789',
    vehicleType: 'erickshaw' as const,
  };

  const booked = createRideRequest({
    riderProfile: rider,
    pickupLandmark: 'Railway Station',
    dropLandmark: 'Sabzi Mandi',
    pickupCoords: { lat: 26.8392, lng: 80.9348 },
    dropCoords: { lat: 26.8535, lng: 80.9524 },
    hasGpsLock: true,
    vehicleType: 'erickshaw',
    distanceKm: 2.4,
    now: 1700000012345,
  });

  assert.equal(booked.status, 'searching');
  assert.equal(booked.riderId, 'rider-1');
  assert.equal(booked.driverId, null);

  const accepted = transitionRideStatus(booked, 'accept', driver);
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.driverId, 'driver-1');
  assert.equal(accepted.driverName, 'Ramesh');

  const started = transitionRideStatus(accepted, 'start', driver);
  assert.equal(started.status, 'started');

  const completed = transitionRideStatus(started, 'complete', driver);
  assert.equal(completed.status, 'completed');

  // Cannot cancel once started
  const cannotCancel = transitionRideStatus(started, 'cancel');
  assert.equal(cannotCancel.status, 'started');

  // Can cancel before start
  const cancelled = transitionRideStatus(accepted, 'cancel');
  assert.equal(cancelled.status, 'cancelled');

  const earnings1 = recordCompletedRideEarnings(
    { dateKey: '2026-12-16', ridesCount: 0, totalCash: 0 },
    completed.fareInr,
    '2026-12-16'
  );
  assert.equal(earnings1.ridesCount, 1);
  assert.equal(earnings1.totalCash, completed.fareInr);
});

test('filterMatchingDriverRides matches status=searching, vehicleType, and excludes skipped rides', () => {
  const baseProfile = {
    uid: 'rider-1',
    name: 'Mohan',
    role: 'rider' as const,
    phone: '9988776655',
    vehicleType: 'auto' as const,
  };

  const bikeRide = createRideRequest({
    riderProfile: baseProfile,
    pickupLandmark: 'Bus Stand',
    dropLandmark: 'Mandi',
    pickupCoords: null,
    dropCoords: null,
    hasGpsLock: false,
    vehicleType: 'bike',
    distanceKm: 2.0,
    now: 1700000001001,
  });

  const autoRide = createRideRequest({
    riderProfile: baseProfile,
    pickupLandmark: 'Station',
    dropLandmark: 'Hospital',
    pickupCoords: null,
    dropCoords: null,
    hasGpsLock: false,
    vehicleType: 'auto',
    distanceKm: 2.5,
    now: 1700000002002,
  });

  const acceptedAuto = transitionRideStatus(autoRide, 'accept', {
    uid: 'driver-2',
    name: 'Suresh',
    role: 'driver',
    phone: '9000000000',
    vehicleType: 'auto',
  });

  const matchedForBike = filterMatchingDriverRides([bikeRide, autoRide, acceptedAuto], 'bike');
  assert.equal(matchedForBike.length, 1);
  assert.equal(matchedForBike[0].id, bikeRide.id);

  const matchedForAuto = filterMatchingDriverRides([bikeRide, autoRide, acceptedAuto], 'auto');
  assert.equal(matchedForAuto.length, 1);
  assert.equal(matchedForAuto[0].id, autoRide.id);

  const afterSkip = filterMatchingDriverRides([bikeRide, autoRide], 'auto', [autoRide.id]);
  assert.equal(afterSkip.length, 0);
});

test('buildWhatsAppBookingUrl and buildNavigationUrls format links cleanly', () => {
  const ride = createRideRequest({
    riderProfile: {
      uid: 'rider-1',
      name: 'Mohan',
      role: 'rider',
      phone: '9988776655',
      vehicleType: 'auto',
    },
    pickupLandmark: 'Bus Stand',
    dropLandmark: 'District Hospital',
    pickupCoords: { lat: 26.8424, lng: 80.959 },
    dropCoords: { lat: 26.8581, lng: 80.9395 },
    hasGpsLock: true,
    vehicleType: 'auto',
    distanceKm: 2.6,
    now: 1700000099999,
  });

  const url = buildWhatsAppBookingUrl(ride, '919876543210');
  assert.ok(url.startsWith('https://wa.me/919876543210?text='));
  const decoded = decodeURIComponent(url.split('?text=')[1]);
  assert.ok(decoded.includes('Bus Stand'));
  assert.ok(decoded.includes('District Hospital'));
  assert.ok(decoded.includes('26.84240, 80.95900'));
  assert.ok(decoded.includes(`Rs. ${ride.fareInr}`));

  const nav = buildNavigationUrls({ lat: 26.8424, lng: 80.959 }, 'Bus Stand');
  assert.ok(nav.googleMapsUrl.includes('google.com/maps/dir'));
  assert.ok(nav.mapplsUrl.includes('maps.mappls.com/direction'));
});

test('formatIndianPhoneE164 normalizes 10-digit Indian numbers and rejects invalid ones', () => {
  assert.equal(formatIndianPhoneE164('9876543210'), '+919876543210');
  assert.equal(formatIndianPhoneE164('09876543210'), '+919876543210');
  assert.equal(formatIndianPhoneE164('919876543210'), '+919876543210');
  assert.equal(formatIndianPhoneE164('+91 98765 43210'), '+919876543210');
  assert.equal(formatIndianPhoneE164('12345'), null);
  assert.equal(formatIndianPhoneE164('1234567890'), null);
  assert.equal(extractTenDigitPhone('+919876543210'), '9876543210');
});
