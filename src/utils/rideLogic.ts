import { CONFIG } from '../config.js';
import type {
  Coordinates,
  DriverEarnings,
  FareEstimate,
  FareSettings,
  RideRequest,
  UserProfile,
  VehicleConfig,
  VehicleId,
} from '../types/ride';

const EARTH_RADIUS_KM = 6371;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Calculates straight-line (Haversine) distance in kilometers between two GPS points.
 * Rounded to 1 decimal place, with a sensible 0.5 km minimum for distinct local points.
 */
export function calculateDistanceKm(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(from.lat)) *
      Math.cos(toRadians(to.lat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const rawKm = EARTH_RADIUS_KM * c;

  if (rawKm < 0.1) {
    return 0.5;
  }

  return Math.max(0.5, Math.round(rawKm * 10) / 10);
}

/**
 * Fallback road distance estimate using Haversine straight-line distance × 1.25 road factor.
 */
export function calculateApproxRoadDistanceKm(from: Coordinates, to: Coordinates): number {
  const straightKm = calculateDistanceKm(from, to);
  return Math.max(0.5, Math.round(straightKm * 1.25 * 10) / 10);
}

/**
 * Deterministic fallback distance (1.5 - 5.5 km) when GPS coordinates are unavailable
 * and the rider types landmarks manually.
 */
export function estimateFallbackDistanceKm(
  pickupLandmark: string,
  dropLandmark: string
): number {
  const cleanPickup = pickupLandmark.trim().toLowerCase();
  const cleanDrop = dropLandmark.trim().toLowerCase();

  if (!cleanPickup || !cleanDrop) {
    return 2.0;
  }

  if (cleanPickup === cleanDrop) {
    return 0.8;
  }

  let hash = 0;
  const combined = `${cleanPickup}->${cleanDrop}`;
  for (let i = 0; i < combined.length; i += 1) {
    hash = (hash * 31 + combined.charCodeAt(i)) % 41;
  }

  return Math.round((1.5 + hash / 10) * 10) / 10;
}

export function getVehicleConfig(
  vehicleType: VehicleId,
  fareSettings?: Partial<FareSettings>
): VehicleConfig {
  const found = (CONFIG.VEHICLES as VehicleConfig[]).find((v) => v.id === vehicleType);
  const base = found ?? (CONFIG.VEHICLES[0] as VehicleConfig);
  if (!fareSettings) return base;

  if (vehicleType === 'bike') {
    return {
      ...base,
      perKmRate: fareSettings.bikePerKm ?? base.perKmRate,
      baseFare: fareSettings.bikeBase ?? base.baseFare,
      minFare: fareSettings.bikeMin ?? base.minFare,
    };
  }
  if (vehicleType === 'erickshaw') {
    return {
      ...base,
      perKmRate: fareSettings.erickshawPerKm ?? base.perKmRate,
      baseFare: fareSettings.erickshawBase ?? base.baseFare,
      minFare: fareSettings.erickshawMin ?? base.minFare,
    };
  }
  if (vehicleType === 'auto') {
    return {
      ...base,
      perKmRate: fareSettings.autoPerKm ?? base.perKmRate,
      baseFare: fareSettings.autoBase ?? base.baseFare,
      minFare: fareSettings.autoMin ?? base.minFare,
    };
  }
  return base;
}

/**
 * Computes transparent distance-based fare in ₹ (baseFare + distance * perKmRate),
 * rounded to the nearest ₹5, respecting minFare. No coupons or promo codes.
 */
export function calculateFare(
  vehicleType: VehicleId,
  distanceKm: number,
  fareSettings?: Partial<FareSettings>
): FareEstimate {
  const vehicle = getVehicleConfig(vehicleType, fareSettings);
  const safeDistance = Math.max(0.5, distanceKm);
  const distanceCharge = Math.round(safeDistance * vehicle.perKmRate);
  const rawTotal = vehicle.baseFare + distanceCharge;
  const roundedFare = Math.round(rawTotal / 5) * 5;
  const totalFare = Math.max(vehicle.minFare, roundedFare);

  return {
    vehicleId: vehicle.id,
    distanceKm: Math.round(safeDistance * 10) / 10,
    baseFare: vehicle.baseFare,
    distanceCharge,
    totalFare,
  };
}

export function calculateAllFares(
  distanceKm: number,
  fareSettings?: Partial<FareSettings>
): FareEstimate[] {
  return (CONFIG.VEHICLES as VehicleConfig[]).map((vehicle) =>
    calculateFare(vehicle.id, distanceKm, fareSettings)
  );
}

export function formatCoordinates(coords: Coordinates | null): string {
  if (!coords) {
    return 'GPS not captured';
  }
  return `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
}

/**
 * Generates a pre-filled WhatsApp wa.me backup link with coordinates,
 * pickup/drop landmarks, vehicle type, and fare in ₹.
 */
export function buildWhatsAppBookingUrl(
  ride: RideRequest,
  adminPhone: string = CONFIG.ADMIN_WHATSAPP_NUMBER
): string {
  const cleanPhone = adminPhone.replace(/[^\d]/g, '');
  const vehicle = getVehicleConfig(ride.vehicleType);
  const coordsLine = ride.pickupCoords
    ? `GPS: ${ride.pickupCoords.lat.toFixed(5)}, ${ride.pickupCoords.lng.toFixed(5)}\nMap Link: https://maps.google.com/?q=${ride.pickupCoords.lat.toFixed(5)},${ride.pickupCoords.lng.toFixed(5)}`
    : 'GPS: Manual landmark only';

  const message = [
    `*DesiRide Booking Backup*`,
    `Ride ID: ${ride.id}`,
    `Rider: ${ride.riderName}${ride.riderPhone ? ` (${ride.riderPhone})` : ''}`,
    `Vehicle: ${vehicle.name} (${vehicle.hinglishLabel})`,
    `Pickup: ${ride.pickupLandmark}`,
    `Drop: ${ride.dropLandmark}`,
    `Est. Distance: ${ride.distanceKm.toFixed(1)} km`,
    `Est. Fare: Rs. ${ride.fareInr}`,
    coordsLine,
  ].join('\n');

  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

export function createRideRequest(params: {
  riderProfile: UserProfile;
  pickupLandmark: string;
  dropLandmark: string;
  pickupCoords: Coordinates | null;
  dropCoords: Coordinates | null;
  hasGpsLock: boolean;
  vehicleType: VehicleId;
  distanceKm: number;
  fareSettings?: Partial<FareSettings>;
  rideMode?: 'solo' | 'shared';
  seatsRequested?: number;
  now?: number;
}): RideRequest {
  const now = params.now ?? Date.now();
  const fareEstimate = calculateFare(
    params.vehicleType,
    params.distanceKm,
    params.fareSettings
  );
  const isPoolable = params.vehicleType === 'auto' || params.vehicleType === 'erickshaw';
  const effectiveMode: 'solo' | 'shared' =
    isPoolable && params.rideMode === 'shared' ? 'shared' : 'solo';
  const maxSeats = params.vehicleType === 'erickshaw' ? 4 : params.vehicleType === 'auto' ? 3 : 1;
  const seatsRequested = Math.max(1, Math.min(maxSeats, Math.round(params.seatsRequested ?? 1)));

  let finalFare = fareEstimate.totalFare;
  let poolDiscountPct = 0;
  if (effectiveMode === 'shared') {
    const vehicle = getVehicleConfig(params.vehicleType, params.fareSettings);
    const discounted = Math.round((fareEstimate.totalFare * 0.75) / 5) * 5;
    finalFare = Math.max(vehicle.minFare, Math.min(fareEstimate.totalFare, discounted));
    poolDiscountPct = 25;
  }

  const shortId = `DR-${String(now).slice(-5)}`;
  const startPin = String(Math.floor(1000 + Math.random() * 9000));

  return {
    id: shortId,
    riderId: params.riderProfile.uid,
    riderName: params.riderProfile.name.trim() || 'Local Rider',
    riderPhone: params.riderProfile.phone.trim(),
    driverId: null,
    pickupLandmark: params.pickupLandmark.trim(),
    dropLandmark: params.dropLandmark.trim(),
    pickupCoords: params.pickupCoords,
    dropCoords: params.dropCoords,
    hasGpsLock: params.hasGpsLock,
    vehicleType: params.vehicleType,
    distanceKm: fareEstimate.distanceKm,
    fareInr: finalFare,
    soloFareInr: fareEstimate.totalFare,
    poolDiscountPct,
    rideMode: effectiveMode,
    seatsRequested,
    poolId: null,
    status: 'searching',
    startPin,
    createdAt: now,
    updatedAt: now,
  };
}

export type RideAction = 'accept' | 'start' | 'complete' | 'cancel';

export function transitionRideStatus(
  ride: RideRequest,
  action: RideAction,
  driverProfile?: UserProfile,
  now: number = Date.now()
): RideRequest {
  if (action === 'accept' && ride.status === 'searching') {
    return {
      ...ride,
      status: 'accepted',
      driverId: driverProfile?.uid || 'demo-driver',
      driverName: driverProfile?.name.trim() || 'Ramesh Yadav',
      driverPhone: driverProfile?.phone.trim() || '',
      vehicleNumber: driverProfile?.vehicleNumber?.trim() || 'UP-32-AB-1234',
      driverUpiId: driverProfile?.upiId?.trim() || undefined,
      updatedAt: now,
    };
  }

  if (action === 'start' && ride.status === 'accepted') {
    return {
      ...ride,
      status: 'started',
      updatedAt: now,
    };
  }

  if (action === 'complete' && ride.status === 'started') {
    return {
      ...ride,
      status: 'completed',
      updatedAt: now,
    };
  }

  if (action === 'cancel' && (ride.status === 'searching' || ride.status === 'accepted')) {
    return {
      ...ride,
      status: 'cancelled',
      updatedAt: now,
    };
  }

  return ride;
}

/**
 * Filters rides for Driver Mode: only 'searching' rides matching the driver's vehicleType
 * and not dismissed locally by this driver.
 */
export function filterMatchingDriverRides(
  rides: RideRequest[],
  driverVehicleType: VehicleId,
  ignoredRideIds: string[] = []
): RideRequest[] {
  const ignored = new Set(ignoredRideIds);
  return rides.filter(
    (r) =>
      r.status === 'searching' &&
      r.vehicleType === driverVehicleType &&
      !ignored.has(r.id)
  );
}

export function getTodayDateKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function recordCompletedRideEarnings(
  current: DriverEarnings,
  fareInr: number,
  todayKey: string = getTodayDateKey()
): DriverEarnings {
  const base =
    current.dateKey === todayKey
      ? current
      : { dateKey: todayKey, ridesCount: 0, totalCash: 0 };

  return {
    dateKey: todayKey,
    ridesCount: base.ridesCount + 1,
    totalCash: base.totalCash + Math.max(0, Math.round(fareInr)),
  };
}

/**
 * Normalizes a 10-digit Indian mobile number (or +91... / 91... input) into E.164 format (+91XXXXXXXXXX).
 * Returns null if the number does not contain a valid 10-digit Indian mobile number (starts with 6-9).
 */
export function formatIndianPhoneE164(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  const digitsOnly = trimmed.replace(/[^\d]/g, '');

  if (trimmed.startsWith('+') && digitsOnly.length >= 10 && digitsOnly.length <= 15) {
    return `+${digitsOnly}`;
  }

  let localDigits = digitsOnly;
  if (localDigits.length === 12 && localDigits.startsWith('91')) {
    localDigits = localDigits.slice(2);
  } else if (localDigits.length === 11 && localDigits.startsWith('0')) {
    localDigits = localDigits.slice(1);
  }

  if (!/^[6-9]\d{9}$/.test(localDigits)) {
    return null;
  }

  return `+91${localDigits}`;
}

export function extractTenDigitPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits;
}

export function buildNavigationUrls(destination: Coordinates, label?: string): {
  googleMapsUrl: string;
  mapplsUrl: string;
} {
  const latLng = `${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`;
  const encodedLabel = encodeURIComponent(label || latLng);
  return {
    googleMapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(latLng)}&travelmode=driving`,
    mapplsUrl: `https://maps.mappls.com/direction?destination=${encodeURIComponent(latLng)}&name=${encodedLabel}`,
  };
}
