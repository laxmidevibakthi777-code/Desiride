import { CONFIG } from '../config.js';
import type { Coordinates, RideRequest, UserProfile } from '../types/ride';
import { calculateApproxRoadDistanceKm, getVehicleConfig } from './rideLogic';

export interface PinVerificationResult {
  valid: boolean;
  cleanPin: string;
  messageHi: string;
  messageEn: string;
}

export interface EligibilityCheckResult {
  allowed: boolean;
  reason?: 'missing_profile' | 'phone_unverified' | 'driver_blocked';
  messageHi: string;
  messageEn: string;
}

export interface LiveTripCountdown {
  targetStage: 'pickup' | 'drop' | 'completed';
  remainingKm: number;
  etaMins: number;
  hasLiveDriverGps: boolean;
}

/**
 * Verifies the mandatory 4-digit Rider Start PIN before the driver can start the trip.
 */
export function verifyRideStartPin(
  expectedPin: string | undefined,
  enteredPin: string | undefined
): PinVerificationResult {
  const cleanExpected = (expectedPin || '').replace(/[^\d]/g, '').slice(0, 4);
  const cleanEntered = (enteredPin || '').replace(/[^\d]/g, '').slice(0, 4);

  if (!cleanExpected) {
    return {
      valid: true,
      cleanPin: cleanEntered,
      messageHi: 'PIN verified.',
      messageEn: 'PIN verified.',
    };
  }

  if (cleanEntered.length !== 4) {
    return {
      valid: false,
      cleanPin: cleanEntered,
      messageHi: 'Ride shuru karne ke liye Rider se 4-digit Start PIN pooch kar daalein.',
      messageEn: 'Ask the rider for their 4-digit Start PIN to begin the trip.',
    };
  }

  if (cleanEntered !== cleanExpected) {
    return {
      valid: false,
      cleanPin: cleanEntered,
      messageHi: 'Galat PIN hai! Rider ke screen par dikh raha 4-digit PIN dubara check karein.',
      messageEn: 'Incorrect PIN. Check the 4-digit PIN shown on the rider screen.',
    };
  }

  return {
    valid: true,
    cleanPin: cleanEntered,
    messageHi: 'PIN match ho gaya — safar shuru!',
    messageEn: 'PIN matched — trip started!',
  };
}

/**
 * Requires a verified mobile number before a user can book a ride.
 */
export function canUserBookRide(profile: UserProfile | null): EligibilityCheckResult {
  if (!profile) {
    return {
      allowed: false,
      reason: 'missing_profile',
      messageHi: 'Ride book karne ke liye pehle login karein.',
      messageEn: 'Please sign in before booking a ride.',
    };
  }

  if (!profile.phoneVerified) {
    return {
      allowed: false,
      reason: 'phone_unverified',
      messageHi: 'Ride book karne se pehle Account mein apna mobile number Passkey ya Password se verify karein.',
      messageEn: 'Verify your mobile number in Account with Passkey or Password before booking a ride.',
    };
  }

  return {
    allowed: true,
    messageHi: 'Mobile verified',
    messageEn: 'Mobile verified',
  };
}

/**
 * Allows newly signed-up drivers immediately once their mobile number is verified
 * (unless explicitly blocked by Admin).
 */
export function canDriverAcceptRide(profile: UserProfile | null): EligibilityCheckResult {
  if (!profile) {
    return {
      allowed: false,
      reason: 'missing_profile',
      messageHi: 'Driver profile load nahi hui hai.',
      messageEn: 'Driver profile is not loaded.',
    };
  }

  if (profile.isBlocked) {
    return {
      allowed: false,
      reason: 'driver_blocked',
      messageHi: 'Aapka driver account suspend kiya gaya hai. Admin se sampark karein.',
      messageEn: 'Your driver account has been suspended. Contact admin.',
    };
  }

  if (!profile.phoneVerified) {
    return {
      allowed: false,
      reason: 'phone_unverified',
      messageHi: 'Ride accept karne se pehle Account mein apna mobile number Passkey ya Password se verify karein.',
      messageEn: 'Verify your mobile number in Account with Passkey or Password before accepting rides.',
    };
  }

  return {
    allowed: true,
    messageHi: 'Driver ready',
    messageEn: 'Driver ready',
  };
}

/**
 * Computes live remaining road distance & ETA in minutes for the active rider screen.
 */
export function computeLiveTripCountdown(
  ride: RideRequest,
  fallbackCenter: Coordinates = CONFIG.TOWN_DEFAULT_CENTER
): LiveTripCountdown {
  if (ride.status === 'completed') {
    return {
      targetStage: 'completed',
      remainingKm: 0,
      etaMins: 0,
      hasLiveDriverGps: Boolean(ride.driverCoords),
    };
  }

  const speedKmh = ride.vehicleType === 'bike' ? 28 : ride.vehicleType === 'auto' ? 22 : 18;
  const driverPos = ride.driverCoords ?? null;
  const pickupPos = ride.pickupCoords ?? fallbackCenter;
  const dropPos = ride.dropCoords ?? null;

  if (ride.status === 'started') {
    const origin = driverPos ?? pickupPos;
    const remainingKm = dropPos
      ? calculateApproxRoadDistanceKm(origin, dropPos)
      : ride.distanceKm;
    const etaMins = Math.max(1, Math.round((remainingKm / speedKmh) * 60));
    return {
      targetStage: 'drop',
      remainingKm,
      etaMins,
      hasLiveDriverGps: Boolean(driverPos),
    };
  }

  // Searching or accepted -> countdown to pickup
  const remainingKm = driverPos ? calculateApproxRoadDistanceKm(driverPos, pickupPos) : 1.2;
  const etaMins = driverPos
    ? Math.max(1, Math.round((remainingKm / speedKmh) * 60))
    : getVehicleConfig(ride.vehicleType).etaMins;

  return {
    targetStage: 'pickup',
    remainingKm,
    etaMins,
    hasLiveDriverGps: Boolean(driverPos),
  };
}

function formatGpsMapLink(ride: RideRequest): string {
  const coords = ride.driverCoords ?? ride.pickupCoords;
  if (!coords) return 'Location: Manual landmark only';
  return `Live Map: https://maps.google.com/?q=${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}`;
}

/**
 * Generates a family-friendly WhatsApp Live Trip Share link (no destination phone hardcoded,
 * opens WhatsApp contact picker so rider can share with family/friends in one tap).
 */
export function buildShareTripWhatsAppUrl(ride: RideRequest): string {
  const vehicle = getVehicleConfig(ride.vehicleType);
  const lines = [
    `*DesiRide Live Trip Share*`,
    `Rider: ${ride.riderName}`,
    `Vehicle: ${vehicle.name}${ride.vehicleNumber ? ` (${ride.vehicleNumber})` : ''}`,
    ride.driverName
      ? `Driver: ${ride.driverName}${ride.driverPhone ? ` · ${ride.driverPhone}` : ''}`
      : 'Driver: Assigning shortly',
    `From: ${ride.pickupLandmark}`,
    `To: ${ride.dropLandmark}`,
    `Status: ${ride.status.toUpperCase()}`,
    formatGpsMapLink(ride),
  ];
  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}

/**
 * Generates an urgent SOS WhatsApp emergency message link with live GPS coordinates and vehicle details.
 */
export function buildSosEmergencyWhatsAppUrl(
  ride: RideRequest,
  emergencyPhone: string = CONFIG.ADMIN_WHATSAPP_NUMBER
): string {
  const cleanPhone = emergencyPhone.replace(/[^\d]/g, '');
  const vehicle = getVehicleConfig(ride.vehicleType);
  const lines = [
    `*SOS EMERGENCY — DesiRide Safety Alert*`,
    `Rider: ${ride.riderName}${ride.riderPhone ? ` (${ride.riderPhone})` : ''}`,
    `Ride ID: ${ride.id}`,
    ride.driverName
      ? `Driver: ${ride.driverName}${ride.driverPhone ? ` (${ride.driverPhone})` : ''}`
      : 'Driver: Searching',
    `Vehicle: ${vehicle.name}${ride.vehicleNumber ? ` · ${ride.vehicleNumber}` : ''}`,
    `Route: ${ride.pickupLandmark} -> ${ride.dropLandmark}`,
    formatGpsMapLink(ride),
    `Please check on me immediately!`,
  ];
  const base = cleanPhone ? `https://wa.me/${cleanPhone}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function resolveDriverUpiId(ride: Pick<RideRequest, 'driverUpiId' | 'driverPhone'>): string {
  if (ride.driverUpiId && ride.driverUpiId.includes('@')) {
    return ride.driverUpiId.trim();
  }
  const cleanPhone = (ride.driverPhone || '').replace(/[^\d]/g, '').slice(-10);
  if (cleanPhone.length === 10) {
    return `${cleanPhone}@upi`;
  }
  return 'desiride@upi';
}

/**
 * Generates a standard NPCI UPI deep-link URI for scannable payment QR codes.
 */
export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName: string;
  amountInr: number;
  rideId: string;
}): string {
  const pa = encodeURIComponent(params.upiId.trim());
  const pn = encodeURIComponent(params.payeeName.trim() || 'DesiRide Driver');
  const am = Math.max(1, Math.round(params.amountInr)).toFixed(2);
  const tn = encodeURIComponent(`DesiRide Trip ${params.rideId}`);
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
}
