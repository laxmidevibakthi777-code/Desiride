import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShareTripWhatsAppUrl,
  buildSosEmergencyWhatsAppUrl,
  buildUpiPaymentUri,
  canDriverAcceptRide,
  canUserBookRide,
  computeLiveTripCountdown,
  resolveDriverUpiId,
  verifyRideStartPin,
} from './tripSafety';
import type { RideRequest, UserProfile } from '../types/ride';

const baseRider: UserProfile = {
  uid: 'rider-1',
  name: 'Asha',
  role: 'rider',
  phone: '9835124680',
  phoneVerified: true,
  vehicleType: 'auto',
};

const baseDriver: UserProfile = {
  uid: 'driver-1',
  name: 'Ramesh',
  role: 'driver',
  phone: '9876512345',
  phoneVerified: true,
  vehicleType: 'auto',
  vehicleNumber: 'BR32 AB 1234',
  isApproved: true,
  isBlocked: false,
};

const sampleRide: RideRequest = {
  id: 'DR-12345',
  riderId: 'rider-1',
  riderName: 'Asha',
  riderPhone: '9835124680',
  driverId: 'driver-1',
  driverName: 'Ramesh',
  driverPhone: '9876512345',
  vehicleNumber: 'BR32 AB 1234',
  pickupLandmark: 'Fatehpur Chauk',
  dropLandmark: 'Railway Station',
  pickupCoords: { lat: 26.382, lng: 86.051 },
  dropCoords: { lat: 26.3536, lng: 86.0748 },
  driverCoords: { lat: 26.370, lng: 86.060 },
  hasGpsLock: true,
  vehicleType: 'auto',
  distanceKm: 4.5,
  fareInr: 80,
  status: 'accepted',
  startPin: '4829',
  createdAt: 1700000000000,
};

test('verifyRideStartPin rejects empty or mismatched PINs and accepts exact 4-digit match', () => {
  assert.equal(verifyRideStartPin('4829', '').valid, false);
  assert.equal(verifyRideStartPin('4829', '12').valid, false);
  assert.equal(verifyRideStartPin('4829', '9999').valid, false);
  assert.equal(verifyRideStartPin('4829', '4829').valid, true);
  assert.equal(verifyRideStartPin('4829', '48-29').valid, true);
});

test('canUserBookRide and canDriverAcceptRide enforce verified phone and allow new verified drivers immediately', () => {
  assert.equal(canUserBookRide(baseRider).allowed, true);
  assert.equal(canUserBookRide({ ...baseRider, phoneVerified: false }).reason, 'phone_unverified');

  // Newly onboarded driver without explicit admin approval is allowed immediately once phoneVerified is true
  assert.equal(
    canDriverAcceptRide({ ...baseDriver, isApproved: false, phoneVerified: true }).allowed,
    true
  );
  // Unverified phone cannot accept rides
  assert.equal(
    canDriverAcceptRide({ ...baseDriver, phoneVerified: false }).reason,
    'phone_unverified'
  );
  // Admin-blocked driver is rejected even if phone is verified
  assert.equal(
    canDriverAcceptRide({ ...baseDriver, isBlocked: true }).reason,
    'driver_blocked'
  );
});

test('computeLiveTripCountdown computes remaining km and ETA for accepted and started rides', () => {
  const acceptedCountdown = computeLiveTripCountdown(sampleRide);
  assert.equal(acceptedCountdown.targetStage, 'pickup');
  assert.equal(acceptedCountdown.hasLiveDriverGps, true);
  assert.ok(acceptedCountdown.remainingKm >= 0.5);
  assert.ok(acceptedCountdown.etaMins >= 1);

  const startedCountdown = computeLiveTripCountdown({ ...sampleRide, status: 'started' });
  assert.equal(startedCountdown.targetStage, 'drop');
  assert.ok(startedCountdown.remainingKm >= 0.5);

  const completedCountdown = computeLiveTripCountdown({ ...sampleRide, status: 'completed' });
  assert.equal(completedCountdown.targetStage, 'completed');
  assert.equal(completedCountdown.remainingKm, 0);
});

test('buildShareTripWhatsAppUrl and buildSosEmergencyWhatsAppUrl include driver, vehicle, and GPS link', () => {
  const shareUrl = buildShareTripWhatsAppUrl(sampleRide);
  assert.ok(shareUrl.startsWith('https://wa.me/?text='));
  const shareText = decodeURIComponent(shareUrl.split('text=')[1]);
  assert.ok(shareText.includes('Ramesh'));
  assert.ok(shareText.includes('BR32 AB 1234'));
  assert.ok(shareText.includes('26.37000,86.06000'));

  const sosUrl = buildSosEmergencyWhatsAppUrl(sampleRide, '919876543210');
  assert.ok(sosUrl.startsWith('https://wa.me/919876543210?text='));
  const sosText = decodeURIComponent(sosUrl.split('text=')[1]);
  assert.ok(sosText.includes('SOS EMERGENCY'));
  assert.ok(sosText.includes('DR-12345'));
});

test('buildUpiPaymentUri builds valid NPCI UPI QR string', () => {
  assert.equal(resolveDriverUpiId({ driverUpiId: 'ramesh@okaxis', driverPhone: '9876512345' }), 'ramesh@okaxis');
  assert.equal(resolveDriverUpiId({ driverPhone: '9876512345' }), '9876512345@upi');

  const uri = buildUpiPaymentUri({
    upiId: '9876512345@upi',
    payeeName: 'Ramesh',
    amountInr: 80,
    rideId: 'DR-12345',
  });
  assert.ok(uri.startsWith('upi://pay?pa=9876512345%40upi'));
  assert.ok(uri.includes('am=80.00'));
  assert.ok(uri.includes('cu=INR'));
});
