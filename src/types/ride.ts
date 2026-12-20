export type AppRole = 'rider' | 'driver';

export type VehicleId = 'bike' | 'erickshaw' | 'auto';

export type RideStatus =
  | 'searching'
  | 'accepted'
  | 'started'
  | 'completed'
  | 'cancelled';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface VehicleConfig {
  id: VehicleId;
  name: string;
  hinglishLabel: string;
  tagline: string;
  capacity: string;
  etaMins: number;
  baseFare: number;
  perKmRate: number;
  minFare: number;
}

export interface FareEstimate {
  vehicleId: VehicleId;
  distanceKm: number;
  baseFare: number;
  distanceCharge: number;
  totalFare: number;
}

export interface FareSettings {
  bikePerKm: number;
  bikeBase: number;
  bikeMin: number;
  erickshawPerKm: number;
  erickshawBase: number;
  erickshawMin: number;
  autoPerKm: number;
  autoBase: number;
  autoMin: number;
  maxTownDistanceKm: number;
  townCenterLat?: number;
  townCenterLng?: number;
  townCenterName?: string;
  updatedAt?: number;
}

export interface UserProfile {
  uid: string;
  name: string;
  role: AppRole;
  phone: string;
  phoneVerified?: boolean;
  phoneVerifiedAt?: number;
  trustTier?: 0 | 1 | 2 | 3;
  verificationMethod?: 'passkey' | 'password' | 'reverse_sim' | 'google' | 'device_bind';
  vehicleType: VehicleId;
  vehicleNumber?: string;
  upiId?: string;
  email?: string;
  isApproved?: boolean;
  isBlocked?: boolean;
}

export type RideMode = 'solo' | 'shared';

export type PoolMatchTier = 'exact_nearby' | 'corridor_nearby' | 'standalone';

export type PoolStopType = 'pickup' | 'drop';

export interface QuickMessage {
  id: string;
  senderRole: AppRole;
  senderName: string;
  text: string;
  createdAt: number;
}

export interface RideRequest {
  id: string;
  riderId: string;
  riderName: string;
  riderPhone: string;
  driverId: string | null;
  driverName?: string;
  driverPhone?: string;
  driverUpiId?: string;
  vehicleNumber?: string;
  pickupLandmark: string;
  dropLandmark: string;
  pickupCoords: Coordinates | null;
  dropCoords?: Coordinates | null;
  driverCoords?: Coordinates | null;
  driverLocationUpdatedAt?: number;
  hasGpsLock: boolean;
  vehicleType: VehicleId;
  distanceKm: number;
  fareInr: number;
  paymentMethod?: 'cash' | 'upi';
  status: RideStatus;
  startPin?: string;
  rating?: number;
  ratingTags?: string[];
  cancellationReason?: string;
  cancelledBy?: AppRole;
  reassignedCount?: number;
  quickMessages?: QuickMessage[];
  cashCollected?: boolean;
  createdAt: number;
  updatedAt?: number;
  // Multi-ride pooling fields (optional for backward compatibility)
  rideMode?: RideMode;
  poolId?: string | null;
  seatsRequested?: number;
  soloFareInr?: number;
  poolDiscountPct?: number;
  matchTier?: PoolMatchTier;
  matchDistanceMeters?: number;
  poolStopOrderPickup?: number;
  poolStopOrderDrop?: number;
}

export interface PoolStop {
  stopIndex: number; // 1-based display index
  rideId: string;
  type: PoolStopType;
  coords: Coordinates;
  landmark: string;
  riderName: string;
  riderPhone?: string;
  startPin?: string;
  fareInr: number;
  rideStatus: RideStatus;
  seats: number;
  legDistanceKm: number;
  cumulativeDistanceKm: number;
  etaMins: number;
  matchTier?: PoolMatchTier;
}

export interface PoolPlan {
  poolId: string;
  vehicleType: VehicleId;
  maxSeats: number;
  usedSeats: number;
  openSeats: number;
  rideCount: number;
  stops: PoolStop[];
  totalRouteKm: number;
  totalEtaMins: number;
  combinedFareInr: number;
  directSumKm: number;
  kmSaved: number;
  perRideDetourKm: Record<string, number>;
  activePolyline: Coordinates[];
}

export interface PoolMatchCandidate {
  ride: RideRequest;
  matchTier: Exclude<PoolMatchTier, 'standalone'>;
  matchDistanceMeters: number;
  dropCorridorMeters: number;
  bearingDot: number;
  addedDetourKm: number;
  maxExistingRiderExtraKm: number;
  pickupEtaMins: number;
  projectedTotalKm: number;
  projectedCombinedFareInr: number;
  projectedKmSaved: number;
  score: number;
  reasonText: string;
  previewPlan: PoolPlan;
}

export interface CoPassengerSummary {
  isPooled: boolean;
  poolId: string | null;
  rideMode: RideMode;
  usedSeats: number;
  maxSeats: number;
  coPassengerCount: number;
  stopsBeforeYourDrop: number;
  yourPickupOrder: number | null;
  yourDropOrder: number | null;
  savingsInr: number;
  soloFareInr: number;
  poolDiscountPct: number;
}

export interface PoolSummaryRow {
  poolId: string;
  vehicleType: VehicleId;
  driverName: string;
  status: 'active' | 'completed';
  riderCount: number;
  usedSeats: number;
  maxSeats: number;
  totalFareInr: number;
  totalSavingsInr: number;
  kmSaved: number;
  updatedAt: number;
}

export interface PoolEfficiencyStats {
  totalRidesConsidered: number;
  sharedRequestedCount: number;
  pooledRidesCount: number;
  completedSharedCount: number;
  activePoolCount: number;
  completedPoolCount: number;
  poolMatchRatePct: number;
  avgOccupancy: number;
  totalRiderSavingsInr: number;
  totalKmSaved: number;
  pools: PoolSummaryRow[];
}

export interface DriverEarnings {
  dateKey: string;
  ridesCount: number;
  totalCash: number;
}

export type RouteKeyPointType = 'pickup' | 'turn' | 'landmark' | 'drop' | 'breadcrumb';

export interface RouteKeyPoint {
  id: string;
  coords: Coordinates;
  label: string;
  instruction?: string;
  type: RouteKeyPointType;
  distanceFromStartKm: number;
}

export interface SavedRoutePath {
  id: string;
  corridorKey: string;
  originLabel: string;
  destinationLabel: string;
  originCoords: Coordinates;
  destinationCoords: Coordinates;
  polyline: Coordinates[];
  keyPoints: RouteKeyPoint[];
  driverTrail?: Coordinates[];
  distanceKm: number;
  durationMins: number;
  source: 'downloaded' | 'driver-recorded' | 'fallback';
  downloadedByUid: string;
  downloadedByName: string;
  hitCount: number;
  createdAt: number;
  updatedAt: number;
}

