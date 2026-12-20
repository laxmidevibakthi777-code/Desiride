import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  firebaseInitError,
  googleProvider,
  isFirebaseConfigured,
} from '../firebase.js';
import { CONFIG } from '../config.js';
import type {
  AppRole,
  Coordinates,
  CoPassengerSummary,
  DriverEarnings,
  FareSettings,
  PoolMatchCandidate,
  PoolMatchTier,
  PoolPlan,
  QuickMessage,
  RideMode,
  RideRequest,
  SavedRoutePath,
  UserProfile,
  VehicleId,
} from '../types/ride';
import {
  createRideRequest,
  extractTenDigitPhone,
  filterMatchingDriverRides,
  getTodayDateKey,
  recordCompletedRideEarnings,
  transitionRideStatus,
} from '../utils/rideLogic';
import {
  fetchDesiShieldAccount,
  logoutDesiShieldSession,
  setDesiShieldAdminToken,
  setDesiShieldSessionToken,
  syncSimStatusInBackground,
  type DesiShieldAccountSummary,
} from '../utils/desiShieldClient';
import { runBackgroundDeviceSimBind } from '../utils/deviceBindingClient';
import {
  buildCoPassengerSummary,
  getEffectiveRideMode,
  getEffectiveSeats,
  getVehicleMaxSeats,
  isPoolCapableVehicle,
  optimizePoolStops,
  rankDriverIncomingRides,
} from '../utils/multiRideEngine';
import {
  analyzeAndNormalizePhone,
  applyFirebaseOtpFailureToMeta,
  canRequestNewOtp,
  createOtpChallenge,
  isFirebasePhoneFallbackError,
  maskPhoneNumber,
  sanitizeIndianPhoneInput,
  shouldAttemptFirebasePhoneAuth,
  verifyOtpAttempt,
  type OtpChallengeRecord,
  type OtpRateLimitState,
} from '../utils/phoneVerification';
import {
  appendDriverBreadcrumb,
  mergeRoutePaths,
  SAVED_PATHS_STORAGE_KEY,
} from '../utils/routePathEngine';
import {
  canDriverAcceptRide,
  canUserBookRide,
  verifyRideStartPin,
} from '../utils/tripSafety';

const STORAGE_KEYS = {
  DEMO_USER: 'gaonride_demo_user_v2',
  DEMO_PROFILE: 'gaonride_demo_profile_v2',
  DEMO_RIDES: 'gaonride_demo_rides_v2',
  DRIVER_ONLINE: 'gaonride_driver_online_v2',
  DRIVER_EARNINGS: 'gaonride_driver_earnings_v2',
};

const CHANNEL_NAME = 'gaonride_firestore_sync_channel';

export const DEFAULT_FARE_SETTINGS: FareSettings = {
  bikePerKm: 7,
  bikeBase: 15,
  bikeMin: 20,
  erickshawPerKm: 9,
  erickshawBase: 20,
  erickshawMin: 25,
  autoPerKm: 12,
  autoBase: 25,
  autoMin: 30,
  maxTownDistanceKm: 30,
  townCenterLat: CONFIG.TOWN_DEFAULT_CENTER.lat,
  townCenterLng: CONFIG.TOWN_DEFAULT_CENTER.lng,
  townCenterName: CONFIG.TOWN_DEFAULT_CENTER.name,
};

export type AuthGateState = 'loading' | 'signed_out' | 'needs_onboarding' | 'ready';

export interface OtpChallengeMeta {
  phoneE164: string;
  formattedPhone: string;
  maskedPhone: string;
  expiresAt: number;
  attemptsUsed: number;
  maxAttempts: number;
  locked: boolean;
  cooldownSec: number;
  demoCodeHint?: string;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota issues on budget devices
  }
}

function toEpochMs(value: unknown): number {
  if (typeof value === 'number') return value;
  if (value instanceof Timestamp) return value.toMillis();
  if (value && typeof value === 'object' && 'toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function mapFirestoreRide(id: string, data: Record<string, unknown>): RideRequest {
  return {
    id,
    riderId: String(data.riderId || ''),
    riderName: String(data.riderName || 'Local Rider'),
    riderPhone: String(data.riderPhone || ''),
    driverId: data.driverId ? String(data.driverId) : null,
    driverName: data.driverName ? String(data.driverName) : undefined,
    driverPhone: data.driverPhone ? String(data.driverPhone) : undefined,
    vehicleNumber: data.vehicleNumber ? String(data.vehicleNumber) : undefined,
    driverUpiId: data.driverUpiId ? String(data.driverUpiId) : undefined,
    pickupCoords: (data.pickupCoords as Coordinates | null) ?? null,
    dropCoords: (data.dropCoords as Coordinates | null) ?? null,
    driverCoords: (data.driverCoords as Coordinates | null) ?? null,
    driverLocationUpdatedAt: data.driverLocationUpdatedAt
      ? toEpochMs(data.driverLocationUpdatedAt)
      : undefined,
    hasGpsLock: Boolean(data.hasGpsLock ?? Boolean(data.pickupCoords)),
    pickupLandmark: String(data.pickupLandmark || ''),
    dropLandmark: String(data.dropLandmark || ''),
    vehicleType: (data.vehicleType as VehicleId) || 'auto',
    distanceKm: Number(data.distanceKm || 1),
    fareInr: Number(data.fareInr || 25),
    status: (data.status as RideRequest['status']) || 'searching',
    startPin: data.startPin ? String(data.startPin) : undefined,
    rating: typeof data.rating === 'number' ? data.rating : undefined,
    paymentMethod:
      data.paymentMethod === 'upi' || data.paymentMethod === 'cash'
        ? data.paymentMethod
        : undefined,
    createdAt: toEpochMs(data.createdAt),
    updatedAt: data.updatedAt ? toEpochMs(data.updatedAt) : undefined,
    rideMode:
      data.rideMode === 'shared' || data.rideMode === 'solo'
        ? data.rideMode
        : undefined,
    poolId: data.poolId ? String(data.poolId) : null,
    seatsRequested:
      typeof data.seatsRequested === 'number' ? data.seatsRequested : undefined,
    soloFareInr:
      typeof data.soloFareInr === 'number' ? data.soloFareInr : undefined,
    poolDiscountPct:
      typeof data.poolDiscountPct === 'number' ? data.poolDiscountPct : undefined,
    matchTier:
      data.matchTier === 'exact_nearby' ||
      data.matchTier === 'corridor_nearby' ||
      data.matchTier === 'standalone'
        ? data.matchTier
        : undefined,
    matchDistanceMeters:
      typeof data.matchDistanceMeters === 'number'
        ? data.matchDistanceMeters
        : undefined,
    poolStopOrderPickup:
      typeof data.poolStopOrderPickup === 'number'
        ? data.poolStopOrderPickup
        : undefined,
    poolStopOrderDrop:
      typeof data.poolStopOrderDrop === 'number'
        ? data.poolStopOrderDrop
        : undefined,
    ratingTags: Array.isArray(data.ratingTags)
      ? data.ratingTags.filter((x): x is string => typeof x === 'string')
      : undefined,
    cancellationReason: data.cancellationReason ? String(data.cancellationReason) : undefined,
    cancelledBy:
      data.cancelledBy === 'rider' || data.cancelledBy === 'driver'
        ? data.cancelledBy
        : undefined,
    reassignedCount:
      typeof data.reassignedCount === 'number' ? data.reassignedCount : undefined,
    quickMessages: Array.isArray(data.quickMessages)
      ? (data.quickMessages as QuickMessage[]).filter(
          (m) => m && typeof m.text === 'string' && (m.senderRole === 'rider' || m.senderRole === 'driver')
        )
      : undefined,
  };
}

interface BookRideParams {
  pickupLandmark: string;
  dropLandmark: string;
  pickupCoords: Coordinates | null;
  dropCoords: Coordinates | null;
  hasGpsLock: boolean;
  vehicleType: VehicleId;
  distanceKm: number;
  rideMode?: RideMode;
  seatsRequested?: number;
}

interface OnboardingPayload {
  name: string;
  role: AppRole;
  phone: string;
  vehicleType: VehicleId;
  vehicleNumber?: string;
  upiId?: string;
  phoneVerified?: boolean;
  trustTier?: 0 | 1 | 2 | 3;
  verificationMethod?: 'passkey' | 'password' | 'reverse_sim' | 'google' | 'device_bind';
}

interface RideContextValue {
  isLiveFirebase: boolean;
  isFirebaseConfigured: boolean;
  isEmbeddedIframe: boolean;
  firebaseInitError: string | null;
  authState: AuthGateState;
  authUser: { uid: string; displayName: string; email: string; phoneNumber?: string } | null;
  userProfile: UserProfile | null;
  role: AppRole;
  setRole: (role: AppRole) => void;
  driverVehicleType: VehicleId;
  setDriverVehicleType: (vehicleType: VehicleId) => Promise<void>;
  isDriverOnline: boolean;
  toggleDriverOnline: () => void;
  activeRiderRide: RideRequest | null;
  coPassengerSummary: CoPassengerSummary | null;
  poolRidesForRider: RideRequest[];
  incomingDriverRides: RideRequest[];
  rankedPoolMatches: PoolMatchCandidate[];
  standaloneIncomingRides: RideRequest[];
  activeDriverRide: RideRequest | null;
  activeDriverRides: RideRequest[];
  activeDriverPoolPlan: PoolPlan | null;
  driverEarnings: DriverEarnings;
  actionError: string | null;
  clearActionError: () => void;
  isBusy: boolean;
  otpPendingPhone: string | null;
  otpChallengeMeta: OtpChallengeMeta | null;
  profileOtpMeta: OtpChallengeMeta | null;
  sendPhoneOtp: (rawPhone: string, recaptchaElement: HTMLElement | null) => Promise<boolean>;
  verifyPhoneOtp: (otpCode: string) => Promise<boolean>;
  resetPhoneOtp: () => void;
  sendProfilePhoneOtp: (rawPhone: string) => Promise<boolean>;
  verifyProfilePhoneOtp: (otpCode: string) => Promise<boolean>;
  resetProfilePhoneOtp: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithGoogleRedirect: () => Promise<void>;
  signOutUser: () => Promise<void>;
  completeDesiShieldSignIn: (
    account: DesiShieldAccountSummary,
    token: string,
    method: 'passkey' | 'password' | 'reverse_sim' | 'device_bind'
  ) => Promise<void>;
  applyDesiShieldVerification: (
    account: DesiShieldAccountSummary,
    method?: 'passkey' | 'password' | 'reverse_sim' | 'google' | 'device_bind'
  ) => Promise<void>;
  getFirebaseIdToken: () => Promise<string | null>;
  completeOnboarding: (payload: OnboardingPayload) => Promise<void>;
  updateProfile: (payload: Partial<OnboardingPayload>) => Promise<void>;
  bookRide: (params: BookRideParams) => Promise<RideRequest | null>;
  driverAcceptRide: (
    rideId: string,
    poolMeta?: { matchTier?: PoolMatchTier; matchDistanceMeters?: number }
  ) => Promise<void>;
  driverSkipRide: (rideId: string) => void;
  driverStartRide: (rideId: string, pin?: string) => Promise<boolean>;
  driverCompleteRide: (rideId: string) => Promise<void>;
  updateDriverLocation: (rideId: string, coords: Coordinates) => Promise<void>;
  riderCancelRide: (rideId: string, reason?: string) => Promise<void>;
  driverReleaseAndReassign: (rideId: string, reason: string) => Promise<void>;
  sendQuickMessage: (rideId: string, text: string, senderRole: AppRole) => Promise<void>;
  clearCompletedRiderRide: () => void;
  allDrivers: UserProfile[];
  allRides: RideRequest[];
  isAdmin: boolean;
  adminPasskeyAuthorized: boolean;
  unlockAdminPasskeySession: (adminToken: string) => void;
  lockAdminPasskeySession: () => void;
  approveDriver: (uid: string, approved: boolean) => Promise<void>;
  blockDriver: (uid: string, blocked: boolean) => Promise<void>;
  rateRide: (rideId: string, rating: number, tags?: string[]) => Promise<void>;
  fareSettings: FareSettings;
  updateFareSettings: (newSettings: Partial<FareSettings>) => Promise<void>;
  savedRoutePaths: SavedRoutePath[];
  saveRoutePath: (path: SavedRoutePath) => Promise<SavedRoutePath>;
  incrementRoutePathHit: (path: SavedRoutePath) => Promise<void>;
  recordDriverPathPoint: (pathId: string, coords: Coordinates) => Promise<void>;
}

const RideContext = createContext<RideContextValue | null>(null);

export const RideProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const autostartRole = useMemo<AppRole | null>(() => {
    if (typeof window === 'undefined') return null;
    const isLocalHost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (!isLocalHost) return null;
    const param = new URLSearchParams(window.location.search).get('autostart');
    if (param === 'driver') return 'driver';
    if (param === 'rider' || param === '1') return 'rider';
    return null;
  }, []);

  const hasFirebaseApp =
    !autostartRole && isFirebaseConfigured && Boolean(auth) && Boolean(db) && !firebaseInitError;
  const [isLocalPhoneSession, setIsLocalPhoneSession] = useState<boolean>(() => {
    if (typeof window === 'undefined' || autostartRole) return false;
    const saved = readJson<{ uid?: string; authType?: string } | null>(STORAGE_KEYS.DEMO_USER, null);
    return saved?.authType === 'app_otp' || saved?.authType === 'desishield';
  });
  const isLiveFirebase = hasFirebaseApp && !isLocalPhoneSession;
  const isEmbeddedIframe = useMemo(() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const [authState, setAuthState] = useState<AuthGateState>('loading');
  const [authUser, setAuthUser] = useState<{
    uid: string;
    displayName: string;
    email: string;
    phoneNumber?: string;
  } | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [role, setRole] = useState<AppRole>('rider');
  const [driverVehicleType, setDriverVehicleTypeState] = useState<VehicleId>('auto');
  const [isDriverOnline, setIsDriverOnline] = useState<boolean>(() =>
    readJson<boolean>(STORAGE_KEYS.DRIVER_ONLINE, true)
  );
  const [ignoredRideIds, setIgnoredRideIds] = useState<string[]>([]);
  const [adminPasskeyAuthorized, setAdminPasskeyAuthorized] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [otpPendingPhone, setOtpPendingPhone] = useState<string | null>(null);
  const [otpChallengeMeta, setOtpChallengeMeta] = useState<OtpChallengeMeta | null>(null);
  const [profileOtpMeta, setProfileOtpMeta] = useState<OtpChallengeMeta | null>(null);
  const lastSyncedUidRef = useRef<string | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);
  const recaptchaHostRef = useRef<HTMLElement | null>(null);
  const confirmationResultRef = useRef<ConfirmationResult | null>(null);
  const otpChallengeSourceRef = useRef<'firebase' | 'app_otp' | null>(null);
  const otpChallengeRef = useRef<OtpChallengeRecord | null>(null);
  const profileOtpChallengeRef = useRef<OtpChallengeRecord | null>(null);
  const otpRateMapRef = useRef<Record<string, OtpRateLimitState>>({});

  // Live Firestore / Demo state for Rider & Driver
  const [activeRiderRideId, setActiveRiderRideId] = useState<string | null>(null);
  const [activeRiderRide, setActiveRiderRide] = useState<RideRequest | null>(null);
  const [searchingRides, setSearchingRides] = useState<RideRequest[]>([]);
  const [activeDriverRide, setActiveDriverRide] = useState<RideRequest | null>(null);
  const [activeDriverRides, setActiveDriverRides] = useState<RideRequest[]>([]);
  const [demoRides, setDemoRides] = useState<RideRequest[]>(() => {
    const stored = readJson<RideRequest[]>(STORAGE_KEYS.DEMO_RIDES, []);
    if (stored.length > 0) return stored;
    return [
      {
        id: 'DR-91024',
        riderId: 'demo-rider-01',
        riderName: 'Sita Kumari',
        riderPhone: '9876501234',
        driverId: null,
        pickupLandmark: 'Fatehpur Chauk, Madhubani',
        dropLandmark: 'Madhubani Railway Station',
        pickupCoords: { lat: 26.382, lng: 86.051 },
        dropCoords: { lat: 26.3536, lng: 86.0748 },
        hasGpsLock: true,
        vehicleType: 'auto',
        distanceKm: 4.5,
        fareInr: 60,
        soloFareInr: 80,
        poolDiscountPct: 25,
        rideMode: 'shared',
        seatsRequested: 1,
        poolId: null,
        startPin: '1234',
        status: 'searching',
        createdAt: Date.now() - 1000 * 60 * 2,
      },
      {
        id: 'DR-91042',
        riderId: 'demo-rider-02',
        riderName: 'Anil Kumar',
        riderPhone: '9876504321',
        driverId: null,
        pickupLandmark: 'Fatehpur School Gate',
        dropLandmark: 'Sadar Hospital Chowk',
        pickupCoords: { lat: 26.3817, lng: 86.0512 }, // ~38m from DR-91024
        dropCoords: { lat: 26.3642, lng: 86.0658 }, // intermediate drop en-route to Station
        hasGpsLock: true,
        vehicleType: 'auto',
        distanceKm: 3.1,
        fareInr: 45,
        soloFareInr: 60,
        poolDiscountPct: 25,
        rideMode: 'shared',
        seatsRequested: 1,
        poolId: null,
        startPin: '5678',
        status: 'searching',
        createdAt: Date.now() - 1000 * 60 * 1,
      },
      {
        id: 'DR-91068',
        riderId: 'demo-rider-03',
        riderName: 'Priya Devi',
        riderPhone: '9876508765',
        driverId: null,
        pickupLandmark: 'Bazar Samiti Mod',
        dropLandmark: 'Private Bus Stand',
        pickupCoords: { lat: 26.3708, lng: 86.062 }, // ~170m corridor match along route
        dropCoords: { lat: 26.3575, lng: 86.0715 }, // near Railway Station
        hasGpsLock: true,
        vehicleType: 'auto',
        distanceKm: 2.3,
        fareInr: 40,
        soloFareInr: 55,
        poolDiscountPct: 25,
        rideMode: 'shared',
        seatsRequested: 1,
        poolId: null,
        startPin: '4321',
        status: 'searching',
        createdAt: Date.now() - 1000 * 35,
      },
      {
        id: 'DR-84912',
        riderId: '',
        riderName: 'You (Rider)',
        riderPhone: '9876543210',
        driverId: 'drv-ramesh',
        driverName: 'Ramesh Kumar',
        driverPhone: '9876512345',
        vehicleNumber: 'BR32 AB 1234',
        pickupLandmark: 'Main Bazaar Chowk',
        dropLandmark: 'Railway Station',
        pickupCoords: CONFIG.TOWN_DEFAULT_CENTER,
        dropCoords: { lat: 26.3536, lng: 86.0748 },
        hasGpsLock: true,
        vehicleType: 'auto',
        distanceKm: 3.2,
        fareInr: 50,
        soloFareInr: 65,
        poolDiscountPct: 25,
        rideMode: 'shared',
        seatsRequested: 1,
        poolId: 'POOL-84912',
        status: 'completed',
        createdAt: Date.now() - 1000 * 60 * 120,
      },
    ];
  });

  const [driverEarnings, setDriverEarnings] = useState<DriverEarnings>(() => {
    const today = getTodayDateKey();
    const stored = readJson<DriverEarnings>(STORAGE_KEYS.DRIVER_EARNINGS, {
      dateKey: today,
      ridesCount: 0,
      totalCash: 0,
    });
    return stored.dateKey === today
      ? stored
      : { dateKey: today, ridesCount: 0, totalCash: 0 };
  });

  const clearActionError = useCallback(() => setActionError(null), []);

  const broadcastDemoSync = useCallback(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel(CHANNEL_NAME);
        ch.postMessage({ type: 'DEMO_SYNC', at: Date.now() });
        ch.close();
      } catch {
        // Ignore if unsupported
      }
    }
  }, []);

  const syncFirebaseUser = useCallback(async (fbUser: User) => {
    if (!db) return;
    lastSyncedUidRef.current = fbUser.uid;
    const verifiedPhone = extractTenDigitPhone(fbUser.phoneNumber);
    const basicUser = {
      uid: fbUser.uid,
      displayName: fbUser.displayName || (verifiedPhone ? `Rider ${verifiedPhone.slice(-4)}` : 'DesiRide User'),
      email: fbUser.email || '',
      phoneNumber: verifiedPhone || undefined,
    };
    setAuthUser(basicUser);

    try {
      const userRef = doc(db, 'users', fbUser.uid);
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const data = snap.data();
        const phoneStr = String(data.phone || '');
        const loadedProfile: UserProfile = {
          uid: fbUser.uid,
          name: String(data.name || basicUser.displayName),
          role: data.role === 'driver' ? 'driver' : 'rider',
          phone: phoneStr,
          phoneVerified: Boolean(
            data.phoneVerified ?? (verifiedPhone && phoneStr === verifiedPhone)
          ),
          phoneVerifiedAt: data.phoneVerifiedAt ? toEpochMs(data.phoneVerifiedAt) : undefined,
          trustTier:
            data.trustTier === 0 || data.trustTier === 1 || data.trustTier === 2 || data.trustTier === 3
              ? data.trustTier
              : undefined,
          verificationMethod:
            data.verificationMethod === 'passkey' ||
            data.verificationMethod === 'password' ||
            data.verificationMethod === 'reverse_sim' ||
            data.verificationMethod === 'google' ||
            data.verificationMethod === 'device_bind'
              ? data.verificationMethod
              : undefined,
          vehicleType: (data.vehicleType as VehicleId) || 'auto',
          vehicleNumber: String(data.vehicleNumber || 'UP-32-AB-1234'),
          upiId: data.upiId ? String(data.upiId) : undefined,
          email: basicUser.email,
          isApproved: Boolean(
            data.isApproved ??
              (data.role !== 'driver' || Boolean(data.phoneVerified || verifiedPhone))
          ),
          isBlocked: Boolean(data.isBlocked || false),
        };
        setUserProfile(loadedProfile);
        setRole(loadedProfile.role);
        setDriverVehicleTypeState(loadedProfile.vehicleType);
        setAuthState('ready');
      } else {
        setUserProfile(null);
        setAuthState('needs_onboarding');
      }
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `Profile load error: ${err.message}`
          : 'Firestore profile load failed.'
      );
      setAuthState('needs_onboarding');
    }
  }, []);

  // 1. AUTHENTICATION & USER PROFILE BOOTSTRAP
  useEffect(() => {
    if (autostartRole) {
      const demoProfile: UserProfile = {
        uid: autostartRole === 'driver' ? 'demo-driver-01' : 'demo-rider-01',
        name: autostartRole === 'driver' ? 'Ramesh Kumar' : 'Sita Kumari',
        role: autostartRole,
        phone: '9876512345',
        phoneVerified: true,
        phoneVerifiedAt: Date.now(),
        vehicleType: 'auto',
        vehicleNumber: 'BR-32-AB-1234',
        upiId: autostartRole === 'driver' ? 'ramesh.desiride@upi' : undefined,
        email: 'demo@desiride.in',
        isApproved: true,
        isBlocked: false,
      };
      setAuthUser({
        uid: demoProfile.uid,
        displayName: demoProfile.name,
        email: demoProfile.email || '',
        phoneNumber: demoProfile.phone,
      });
      setUserProfile(demoProfile);
      setRole(demoProfile.role);
      setDriverVehicleTypeState('auto');
      setAuthState('ready');
      return;
    }

    if (!hasFirebaseApp || !auth || !db || isLocalPhoneSession) {
      // Demo / App OTP Session: load saved user & profile if present
      const savedDemoUser = readJson<{
        uid: string;
        displayName: string;
        email: string;
        phoneNumber?: string;
        authType?: string;
      } | null>(STORAGE_KEYS.DEMO_USER, null);
      const savedDemoProfile = readJson<UserProfile | null>(STORAGE_KEYS.DEMO_PROFILE, null);

      if (!savedDemoUser) {
        setAuthUser(null);
        setUserProfile(null);
        setAuthState('signed_out');
      } else if (!savedDemoProfile || savedDemoProfile.uid !== savedDemoUser.uid) {
        setAuthUser(savedDemoUser);
        setUserProfile(null);
        setAuthState('needs_onboarding');
      } else {
        setAuthUser(savedDemoUser);
        setUserProfile(savedDemoProfile);
        setRole(savedDemoProfile.role);
        setDriverVehicleTypeState(savedDemoProfile.vehicleType || 'auto');
        setAuthState('ready');
      }
      return;
    }

    let isMounted = true;
    let redirectChecked = false;
    const firebaseAuth = auth;

    // Resolve any pending Google redirect sign-in first so onAuthStateChanged doesn't flash signed_out
    getRedirectResult(firebaseAuth)
      .then(async (result) => {
        redirectChecked = true;
        if (!isMounted) return;
        if (result?.user) {
          setIsLocalPhoneSession(false);
          window.localStorage.removeItem(STORAGE_KEYS.DEMO_USER);
          await syncFirebaseUser(result.user);
        } else if (firebaseAuth.currentUser) {
          setIsLocalPhoneSession(false);
          window.localStorage.removeItem(STORAGE_KEYS.DEMO_USER);
          await syncFirebaseUser(firebaseAuth.currentUser);
        }
      })
      .catch((err) => {
        redirectChecked = true;
        if (!isMounted) return;
        const msg = err instanceof Error ? err.message : 'Redirect login failed.';
        if (msg.includes('unauthorized-domain') && typeof window !== 'undefined') {
          setActionError(
            `Add "${window.location.hostname}" to Firebase Console -> Authentication -> Settings -> Authorized domains.`
          );
        } else if (!msg.includes('no-auth-event')) {
          setActionError(msg);
        }
      });

    const unsubscribe = onAuthStateChanged(firebaseAuth, async (fbUser: User | null) => {
      if (!isMounted) return;
      if (!fbUser) {
        if (!redirectChecked && firebaseAuth.currentUser) {
          return;
        }
        const savedOtpUser = readJson<{
          uid: string;
          displayName: string;
          email: string;
          phoneNumber?: string;
          authType?: string;
        } | null>(STORAGE_KEYS.DEMO_USER, null);
        if (savedOtpUser?.authType === 'app_otp' || savedOtpUser?.authType === 'desishield') {
          setIsLocalPhoneSession(true);
          return;
        }
        lastSyncedUidRef.current = null;
        setAuthUser(null);
        setUserProfile(null);
        setActiveRiderRide(null);
        setActiveRiderRideId(null);
        setActiveDriverRide(null);
        setActiveDriverRides([]);
        setSearchingRides([]);
        setAuthState('signed_out');
        return;
      }

      setIsLocalPhoneSession(false);
      window.localStorage.removeItem(STORAGE_KEYS.DEMO_USER);
      await syncFirebaseUser(fbUser);
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [autostartRole, hasFirebaseApp, isLocalPhoneSession, syncFirebaseUser]);

  // 1B. RESTORE DESISHIELD SESSION & SILENT BACKGROUND DEVICE-SIM BINDING / AUTO-SYNC
  useEffect(() => {
    if (autostartRole || authState !== 'ready' || !authUser || !userProfile) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const idToken =
        hasFirebaseApp && auth && auth.currentUser
          ? await auth.currentUser.getIdToken().catch(() => null)
          : null;
      let account = await fetchDesiShieldAccount(idToken);
      if (cancelled) return;

      const cleanDigits = sanitizeIndianPhoneInput(userProfile.phone || '');
      if (cleanDigits.length === 10 && (!account || !account.deviceBound)) {
        const bound = await runBackgroundDeviceSimBind({
          phone: cleanDigits,
          name: userProfile.name,
          role: userProfile.role,
          bearerOverride: idToken,
        });
        if (cancelled) return;
        if (bound) {
          account = bound;
        }
      } else if (account && !account.simConfirmed) {
        const synced = await syncSimStatusInBackground(idToken);
        if (cancelled) return;
        if (synced) {
          account = synced;
        }
      }

      if (cancelled || !account) return;
      const accountDigits = extractTenDigitPhone(account.phoneE164);
      const samePhone =
        !userProfile.phone || !accountDigits || userProfile.phone === accountDigits;
      const serverVerified = account.tier >= 2;
      const nextMethod = account.simConfirmed
        ? 'reverse_sim'
        : account.passkeyCount > 0
          ? 'passkey'
          : account.hasPassword
            ? 'password'
            : account.deviceBound
              ? 'device_bind'
              : userProfile.verificationMethod;

      if (
        samePhone &&
        ((serverVerified && !userProfile.phoneVerified) ||
          account.tier > (userProfile.trustTier ?? 0) ||
          (account.simConfirmed && userProfile.verificationMethod !== 'reverse_sim'))
      ) {
        const nextProfile: UserProfile = {
          ...userProfile,
          phone: accountDigits || userProfile.phone,
          phoneVerified: serverVerified || Boolean(userProfile.phoneVerified),
          phoneVerifiedAt: serverVerified
            ? userProfile.phoneVerifiedAt || Date.now()
            : userProfile.phoneVerifiedAt,
          trustTier: account.tier,
          verificationMethod: nextMethod,
          isApproved:
            userProfile.role === 'driver'
              ? (serverVerified || Boolean(userProfile.phoneVerified)) && !userProfile.isBlocked
              : true,
        };
        if (isLiveFirebase && db) {
          await setDoc(
            doc(db, 'users', authUser.uid),
            {
              phone: nextProfile.phone,
              phoneVerified: Boolean(nextProfile.phoneVerified),
              ...(nextProfile.phoneVerifiedAt ? { phoneVerifiedAt: nextProfile.phoneVerifiedAt } : {}),
              trustTier: account.tier,
              ...(nextProfile.verificationMethod ? { verificationMethod: nextProfile.verificationMethod } : {}),
              isApproved: nextProfile.isApproved,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ).catch(() => undefined);
        } else {
          writeJson(STORAGE_KEYS.DEMO_PROFILE, nextProfile);
        }
        if (!cancelled) {
          setUserProfile(nextProfile);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [autostartRole, authState, authUser?.uid, userProfile?.uid, userProfile?.phone, hasFirebaseApp, isLiveFirebase]);

  // 2. DEMO SYNC ACROSS TABS (when Firebase keys are placeholders)
  useEffect(() => {
    if (isLiveFirebase) return;

    const syncDemo = () => {
      const storedRides = readJson<RideRequest[] | null>(STORAGE_KEYS.DEMO_RIDES, null);
      if (storedRides && storedRides.length > 0) {
        setDemoRides(storedRides);
      }
      setIsDriverOnline(readJson<boolean>(STORAGE_KEYS.DRIVER_ONLINE, true));
      setSavedRoutePaths((prev) =>
        mergeRoutePaths(readJson<SavedRoutePath[]>(SAVED_PATHS_STORAGE_KEY, []), prev)
      );
      const today = getTodayDateKey();
      const storedEarnings = readJson<DriverEarnings>(STORAGE_KEYS.DRIVER_EARNINGS, {
        dateKey: today,
        ridesCount: 0,
        totalCash: 0,
      });
      setDriverEarnings(
        storedEarnings.dateKey === today
          ? storedEarnings
          : { dateKey: today, ridesCount: 0, totalCash: 0 }
      );
    };

    const handleStorage = (e: StorageEvent) => {
      if (
        e.key &&
        (Object.values(STORAGE_KEYS).includes(e.key) || e.key === SAVED_PATHS_STORAGE_KEY)
      ) {
        syncDemo();
      }
    };
    window.addEventListener('storage', handleStorage);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = syncDemo;
    }

    return () => {
      window.removeEventListener('storage', handleStorage);
      if (channel) channel.close();
    };
  }, [isLiveFirebase]);

  // 3. REAL-TIME FIRESTORE RIDER LISTENER (onSnapshot)
  useEffect(() => {
    if (!isLiveFirebase || !db || authState !== 'ready' || !authUser) {
      return;
    }

    let unsub: Unsubscribe;

    if (activeRiderRideId) {
      unsub = onSnapshot(
        doc(db, 'rides', activeRiderRideId),
        (docSnap) => {
          if (docSnap.exists()) {
            setActiveRiderRide(
              mapFirestoreRide(docSnap.id, docSnap.data() as Record<string, unknown>)
            );
          }
        },
        (err) => {
          setActionError(`Ride sync error: ${err.message}`);
        }
      );
    } else {
      // Recover rider's most recent active ride on refresh (single-field query avoids composite index)
      const riderQuery = query(
        collection(db, 'rides'),
        where('riderId', '==', authUser.uid),
        limit(15)
      );
      unsub = onSnapshot(
        riderQuery,
        (snapshot) => {
          if (snapshot.empty) {
            setActiveRiderRide(null);
            return;
          }
          const sorted = snapshot.docs
            .map((d) => mapFirestoreRide(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => b.createdAt - a.createdAt);
          const latestActive = sorted.find(
            (r) => r.status === 'searching' || r.status === 'accepted' || r.status === 'started'
          );
          if (latestActive) {
            setActiveRiderRide(latestActive);
            setActiveRiderRideId(latestActive.id);
          }
        },
        (err) => {
          setActionError(`Rider listener error: ${err.message}`);
        }
      );
    }

    return () => unsub();
  }, [isLiveFirebase, authState, authUser, activeRiderRideId]);

  // 4. REAL-TIME FIRESTORE DRIVER LISTENERS (filtered by status=='searching' & vehicleType)
  useEffect(() => {
    if (!isLiveFirebase || !db || authState !== 'ready' || !authUser) {
      return;
    }

    const unsubs: Unsubscribe[] = [];

    if (isDriverOnline) {
      // Single-field query on status avoids composite index requirement; vehicleType is filtered in UI
      const searchingQuery = query(
        collection(db, 'rides'),
        where('status', '==', 'searching'),
        limit(30)
      );

      unsubs.push(
        onSnapshot(
          searchingQuery,
          (snapshot) => {
            const rides = snapshot.docs
              .map((d) => mapFirestoreRide(d.id, d.data() as Record<string, unknown>))
              .filter((r) => r.vehicleType === driverVehicleType)
              .sort((a, b) => b.createdAt - a.createdAt);
            setSearchingRides(rides);
          },
          (err) => {
            setActionError(`Driver request listener error: ${err.message}`);
          }
        )
      );
    } else {
      setSearchingRides([]);
    }

    // Active ride & today's completed earnings for this driver (single-field query on driverId)
    const driverRidesQuery = query(
      collection(db, 'rides'),
      where('driverId', '==', authUser.uid),
      limit(50)
    );

    unsubs.push(
      onSnapshot(
        driverRidesQuery,
        (snapshot) => {
          const todayKey = getTodayDateKey();
          const activeList: RideRequest[] = [];
          let currentActive: RideRequest | null = null;
          let count = 0;
          let cash = 0;

          const driverRides = snapshot.docs
            .map((d) => mapFirestoreRide(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => b.createdAt - a.createdAt);

          for (const r of driverRides) {
            if (r.status === 'accepted' || r.status === 'started') {
              activeList.push(r);
              if (!currentActive) {
                currentActive = r;
              }
            }
            if (r.status === 'completed' && getTodayDateKey(new Date(r.createdAt)) === todayKey) {
              count += 1;
              cash += r.fareInr;
            }
          }

          setActiveDriverRides(activeList);
          setActiveDriverRide(currentActive);
          setDriverEarnings({ dateKey: todayKey, ridesCount: count, totalCash: cash });
        },
        (err) => {
          setActionError(`Driver sync error: ${err.message}`);
        }
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [isLiveFirebase, authState, authUser, isDriverOnline, driverVehicleType]);

  // Admin & all users/rides state
  const [allDrivers, setAllDrivers] = useState<UserProfile[]>([]);
  const [allRidesState, setAllRidesState] = useState<RideRequest[]>([]);

  useEffect(() => {
    if (!isLiveFirebase || !db || authState !== 'ready') return;
    const unsubs: Unsubscribe[] = [];
    unsubs.push(
      onSnapshot(
        collection(db, 'users'),
        (snapshot) => {
          const drivers = snapshot.docs
            .map((d) => ({ uid: d.id, ...d.data() } as UserProfile))
            .filter((u) => u.role === 'driver');
          setAllDrivers(drivers);
        },
        () => {
          // Ignore permission errors if rules restrict listing users
        }
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'rides'),
        (snapshot) => {
          const rides = snapshot.docs.map((d) => mapFirestoreRide(d.id, d.data() as Record<string, unknown>));
          setAllRidesState(rides.sort((a, b) => b.createdAt - a.createdAt));
        },
        () => {
          // Ignore permission errors if rules restrict listing rides
        }
      )
    );
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [isLiveFirebase, db, authState]);

  const [fareSettings, setFareSettings] = useState<FareSettings>(() => {
    return readJson<FareSettings>('desiride_fare_settings_v1', DEFAULT_FARE_SETTINGS);
  });

  useEffect(() => {
    if (!isLiveFirebase || !db || authState !== 'ready') return;
    const unsub = onSnapshot(
      doc(db, 'settings', 'fares'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<FareSettings>;
          setFareSettings((prev) => {
            const next = { ...prev, ...data };
            writeJson('desiride_fare_settings_v1', next);
            return next;
          });
        }
      },
      () => {
        // Fallback silently to local/default fare settings if Firestore rules haven't been deployed yet
      }
    );
    return () => unsub();
  }, [isLiveFirebase, db, authState]);

  // Crowdsourced Route Paths & Key Points shared across all drivers on the website
  const [savedRoutePaths, setSavedRoutePaths] = useState<SavedRoutePath[]>(() =>
    readJson<SavedRoutePath[]>(SAVED_PATHS_STORAGE_KEY, [])
  );

  useEffect(() => {
    if (!isLiveFirebase || !db || authState !== 'ready') return;
    const pathsQuery = query(collection(db, 'map_paths'), limit(80));
    const unsub = onSnapshot(
      pathsQuery,
      (snapshot) => {
        const remotePaths = snapshot.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as SavedRoutePath
        );
        setSavedRoutePaths((prev) => {
          const merged = mergeRoutePaths(remotePaths, prev);
          writeJson(SAVED_PATHS_STORAGE_KEY, merged);
          return merged;
        });
      },
      () => {
        // Fallback silently to cached website localStorage paths if map_paths rules aren't published yet
      }
    );
    return () => unsub();
  }, [isLiveFirebase, db, authState]);

  const saveRoutePath = useCallback(
    async (path: SavedRoutePath): Promise<SavedRoutePath> => {
      const normalized: SavedRoutePath = {
        ...path,
        updatedAt: Date.now(),
      };
      setSavedRoutePaths((prev) => {
        const merged = mergeRoutePaths([normalized], prev);
        writeJson(SAVED_PATHS_STORAGE_KEY, merged);
        return merged;
      });
      broadcastDemoSync();

      if (isLiveFirebase && db) {
        try {
          await setDoc(doc(db, 'map_paths', normalized.corridorKey || normalized.id), normalized, {
            merge: true,
          });
        } catch {
          // Keep saved locally on website even if Firebase map_paths rule hasn't been deployed yet
        }
      }
      return normalized;
    },
    [isLiveFirebase, db, broadcastDemoSync]
  );

  const incrementRoutePathHit = useCallback(
    async (path: SavedRoutePath) => {
      const bumped: SavedRoutePath = {
        ...path,
        hitCount: (path.hitCount || 1) + 1,
        updatedAt: Date.now(),
      };
      setSavedRoutePaths((prev) => {
        const merged = mergeRoutePaths([bumped], prev);
        writeJson(SAVED_PATHS_STORAGE_KEY, merged);
        return merged;
      });
      if (isLiveFirebase && db) {
        try {
          await setDoc(
            doc(db, 'map_paths', bumped.corridorKey || bumped.id),
            { hitCount: bumped.hitCount, updatedAt: bumped.updatedAt },
            { merge: true }
          );
        } catch {
          // Ignore rule sync warning
        }
      }
    },
    [isLiveFirebase, db]
  );

  const recordDriverPathPoint = useCallback(
    async (pathId: string, coords: Coordinates) => {
      let updatedPath: SavedRoutePath | null = null;
      setSavedRoutePaths((prev) => {
        const target = prev.find((p) => p.id === pathId || p.corridorKey === pathId);
        if (!target) return prev;
        const appended = appendDriverBreadcrumb(target, coords);
        if (!appended) return prev;
        updatedPath = appended;
        const merged = mergeRoutePaths([appended], prev);
        writeJson(SAVED_PATHS_STORAGE_KEY, merged);
        return merged;
      });
      if (updatedPath && isLiveFirebase && db) {
        const targetDoc = updatedPath as SavedRoutePath;
        try {
          await setDoc(
            doc(db, 'map_paths', targetDoc.corridorKey || targetDoc.id),
            {
              driverTrail: targetDoc.driverTrail || [],
              source: targetDoc.source,
              updatedAt: targetDoc.updatedAt,
            },
            { merge: true }
          );
        } catch {
          // Ignore if Firestore rules not deployed yet
        }
      }
    },
    [isLiveFirebase, db]
  );

  const unlockAdminPasskeySession = useCallback((adminToken: string) => {
    setDesiShieldAdminToken(adminToken);
    setAdminPasskeyAuthorized(true);
    setActionError(null);
  }, []);

  const lockAdminPasskeySession = useCallback(() => {
    setDesiShieldAdminToken(null);
    setAdminPasskeyAuthorized(false);
  }, []);

  const isAdmin = useMemo(() => {
    if (adminPasskeyAuthorized) return true;
    const email = authUser?.email || userProfile?.email;
    return Boolean(email && email.trim().toLowerCase() === CONFIG.ADMIN_EMAIL.toLowerCase());
  }, [adminPasskeyAuthorized, authUser?.email, userProfile?.email]);

  const updateFareSettings = useCallback(
    async (newSettings: Partial<FareSettings>) => {
      if (!isAdmin) {
        const msg = 'Unauthorized: Only the verified admin can change fare rates.';
        setActionError(msg);
        throw new Error(msg);
      }
      const updated: FareSettings = { ...fareSettings, ...newSettings, updatedAt: Date.now() };
      setFareSettings(updated);
      writeJson('desiride_fare_settings_v1', updated);
      if (isLiveFirebase && db && auth?.currentUser?.email?.toLowerCase() === CONFIG.ADMIN_EMAIL.toLowerCase()) {
        await setDoc(doc(db, 'settings', 'fares'), updated, { merge: true }).catch(() => undefined);
      }
    },
    [isAdmin, fareSettings, isLiveFirebase, db]
  );

  const resolvedAllRides = useMemo(() => {
    if (isLiveFirebase) return allRidesState;
    return demoRides;
  }, [isLiveFirebase, allRidesState, demoRides]);

  const approveDriver = useCallback(async (uid: string, approved: boolean) => {
    if (!isAdmin) {
      setActionError('Unauthorized: Only the registered admin can approve drivers.');
      return;
    }
    try {
      setAllDrivers((prev) => prev.map((d) => (d.uid === uid ? { ...d, isApproved: approved } : d)));
      if (isLiveFirebase && db && auth?.currentUser?.email?.toLowerCase() === CONFIG.ADMIN_EMAIL.toLowerCase()) {
        await updateDoc(doc(db, 'users', uid), { isApproved: approved, updatedAt: serverTimestamp() });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Approval failed.');
    }
  }, [isAdmin, isLiveFirebase, db]);

  const blockDriver = useCallback(async (uid: string, blocked: boolean) => {
    if (!isAdmin) {
      setActionError('Unauthorized: Only the registered admin can block drivers.');
      return;
    }
    try {
      setAllDrivers((prev) => prev.map((d) => (d.uid === uid ? { ...d, isBlocked: blocked } : d)));
      if (isLiveFirebase && db && auth?.currentUser?.email?.toLowerCase() === CONFIG.ADMIN_EMAIL.toLowerCase()) {
        await updateDoc(doc(db, 'users', uid), { isBlocked: blocked, updatedAt: serverTimestamp() });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Block failed.');
    }
  }, [isAdmin, isLiveFirebase, db]);

  const rateRide = useCallback(async (rideId: string, rating: number, tags?: string[]) => {
    try {
      const cleanTags = tags?.filter((t) => t.trim().length > 0).slice(0, 6);
      if (isLiveFirebase && db) {
        await updateDoc(doc(db, 'rides', rideId), {
          rating,
          ...(cleanTags && cleanTags.length ? { ratingTags: cleanTags } : {}),
          updatedAt: serverTimestamp(),
        });
      } else {
        setDemoRides((prev) => {
          const next = prev.map((r) =>
            r.id === rideId
              ? { ...r, rating, ...(cleanTags ? { ratingTags: cleanTags } : {}) }
              : r
          );
          writeJson(STORAGE_KEYS.DEMO_RIDES, next);
          broadcastDemoSync();
          return next;
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Rating failed.');
    }
  }, [isLiveFirebase, db, broadcastDemoSync]);

  const formatAuthError = useCallback(
    (err: unknown): string => {
      const msg = err instanceof Error ? err.message : 'Sign-In failed.';
      if (msg.includes('unauthorized-domain') && typeof window !== 'undefined') {
        return `Add "${window.location.hostname}" to Firebase Console -> Authentication -> Settings -> Authorized domains, then try again.`;
      }
      if (msg.includes('operation-not-allowed')) {
        return 'Phone Auth enabled nahi hai. Firebase Console -> Authentication -> Sign-in method -> Phone ko Enable karein.';
      }
      if (msg.includes('billing-not-enabled')) {
        return 'Live SMS ke liye Firebase Blaze plan chahiye, ya free testing ke liye Firebase Console -> Authentication -> Sign-in method -> Phone -> "Phone numbers for testing" mein apna number + OTP add karein.';
      }
      if (msg.includes('invalid-phone-number')) {
        return 'Kripya sahi 10-digit Indian mobile number daalein (jaise 9876543210).';
      }
      if (msg.includes('invalid-verification-code')) {
        return 'Galat OTP hai. Kripya SMS mein aaya 6-digit OTP code check karke dubara daalein.';
      }
      if (msg.includes('code-expired')) {
        return 'OTP expire ho gaya hai. Kripya Resend OTP par tap karein.';
      }
      if (msg.includes('too-many-requests')) {
        return 'Bahut zyada OTP attempts ho gaye. Kripya kuch der baad try karein.';
      }
      if (msg.includes('captcha-check-failed')) {
        return 'reCAPTCHA verification fail ho gaya. Page reload karke dubara try karein.';
      }
      if (
        msg.includes('popup-closed-by-user') ||
        msg.includes('cancelled-popup-request') ||
        msg.includes('popup-blocked')
      ) {
        return isEmbeddedIframe
          ? 'Embedded preview ne Google popup block kar diya. Neeche "Open in Full Browser Tab" par tap karke sign in karein.'
          : 'Google popup complete nahi ho paaya. Kripya "Try Redirect Login" par tap karein ya browser popups allow karein.';
      }
      return msg;
    },
    [isEmbeddedIframe]
  );

  const clearRecaptcha = useCallback(() => {
    if (recaptchaVerifierRef.current) {
      try {
        recaptchaVerifierRef.current.clear();
      } catch {
        // Ignore cleanup errors if element already unmounted
      }
      recaptchaVerifierRef.current = null;
    }
    if (recaptchaHostRef.current) {
      recaptchaHostRef.current.innerHTML = '';
    }
  }, []);

  const resetPhoneOtp = useCallback(() => {
    confirmationResultRef.current = null;
    otpChallengeRef.current = null;
    otpChallengeSourceRef.current = null;
    setOtpPendingPhone(null);
    setOtpChallengeMeta(null);
    setActionError(null);
    clearRecaptcha();
  }, [clearRecaptcha]);

  const resetProfilePhoneOtp = useCallback(() => {
    profileOtpChallengeRef.current = null;
    setProfileOtpMeta(null);
    setActionError(null);
  }, []);

  const sendPhoneOtp = useCallback(
    async (rawPhone: string, recaptchaElement: HTMLElement | null): Promise<boolean> => {
      setActionError(null);
      const analysis = analyzeAndNormalizePhone(rawPhone);
      if (!analysis.isValid || !analysis.e164) {
        setActionError(analysis.messageHi);
        return false;
      }

      const rateCheck = canRequestNewOtp(otpRateMapRef.current[analysis.e164] ?? null, analysis.e164);
      if (!rateCheck.allowed) {
        setActionError(
          rateCheck.reason === 'rate_limited'
            ? `Bahut zyada OTP requests ho gayi hain. Kripya ${Math.ceil(rateCheck.waitSeconds / 60)} min baad try karein.`
            : `Naya OTP bhejne ke liye ${rateCheck.waitSeconds} second intezaar karein.`
        );
        return false;
      }

      const issueLocalAppOtp = async () => {
        const { challenge, code } = await createOtpChallenge(analysis.e164!);
        otpRateMapRef.current[analysis.e164!] = rateCheck.nextRateState;
        otpChallengeRef.current = challenge;
        confirmationResultRef.current = null;
        otpChallengeSourceRef.current = 'app_otp';
        setOtpPendingPhone(analysis.e164);
        setOtpChallengeMeta({
          phoneE164: analysis.e164!,
          formattedPhone: analysis.formattedDisplay,
          maskedPhone: analysis.maskedDisplay,
          expiresAt: challenge.expiresAt,
          attemptsUsed: challenge.attemptsUsed,
          maxAttempts: challenge.maxAttempts,
          locked: challenge.locked,
          cooldownSec: rateCheck.nextCooldownSec,
          demoCodeHint: code,
        });
      };

      const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
      const useFirebaseSms = shouldAttemptFirebasePhoneAuth({
        hasFirebaseAuth: hasFirebaseApp && Boolean(auth),
        enableFirebaseSms: Boolean(CONFIG.ENABLE_FIREBASE_SMS_AUTH),
        isEmbeddedIframe,
        hostname,
      });

      setIsBusy(true);
      let timeoutId: number | null = null;
      try {
        if (useFirebaseSms && auth && recaptchaElement) {
          clearRecaptcha();
          recaptchaHostRef.current = recaptchaElement;
          const freshMount = document.createElement('div');
          recaptchaElement.appendChild(freshMount);

          let verifierErrorReject: ((err: Error) => void) | null = null;
          const verifierErrorPromise = new Promise<never>((_, reject) => {
            verifierErrorReject = reject;
          });

          const verifier = new RecaptchaVerifier(auth, freshMount, {
            size: 'invisible',
            'expired-callback': () => {
              clearRecaptcha();
            },
            'error-callback': () => {
              clearRecaptcha();
              verifierErrorReject?.(new Error('reCAPTCHA verification error'));
            },
          });
          recaptchaVerifierRef.current = verifier;

          const timeoutPromise = new Promise<never>((_, reject) => {
            timeoutId = window.setTimeout(() => reject(new Error('OTP verification timed out')), 14_000);
          });

          const confirmation = await Promise.race([
            signInWithPhoneNumber(auth, analysis.e164, verifier),
            verifierErrorPromise,
            timeoutPromise,
          ]);
          confirmationResultRef.current = confirmation;
          otpChallengeRef.current = null;
          otpChallengeSourceRef.current = 'firebase';
          otpRateMapRef.current[analysis.e164] = rateCheck.nextRateState;
          setOtpPendingPhone(analysis.e164);
          setOtpChallengeMeta({
            phoneE164: analysis.e164,
            formattedPhone: analysis.formattedDisplay,
            maskedPhone: analysis.maskedDisplay,
            expiresAt: Date.now() + 180_000,
            attemptsUsed: 0,
            maxAttempts: 3,
            locked: false,
            cooldownSec: rateCheck.nextCooldownSec,
          });
          return true;
        }

        await issueLocalAppOtp();
        return true;
      } catch (err) {
        clearRecaptcha();
        if (isFirebasePhoneFallbackError(err)) {
          await issueLocalAppOtp();
          return true;
        }
        setActionError(formatAuthError(err));
        return false;
      } finally {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
        }
        setIsBusy(false);
      }
    },
    [hasFirebaseApp, isEmbeddedIframe, clearRecaptcha, formatAuthError]
  );

  const verifyPhoneOtp = useCallback(
    async (otpCode: string): Promise<boolean> => {
      setActionError(null);
      const cleanOtp = otpCode.replace(/[^\d]/g, '').slice(0, 6);
      if (cleanOtp.length !== 6) {
        setActionError('Kripya poora 6-digit OTP code daalein.');
        return false;
      }

      setIsBusy(true);
      try {
        if (otpChallengeSourceRef.current === 'firebase' && hasFirebaseApp && auth) {
          const confirmation = confirmationResultRef.current;
          if (!confirmation) {
            setActionError('OTP session expire ho gaya hai. Kripya dubara OTP bhejein.');
            setOtpPendingPhone(null);
            setOtpChallengeMeta(null);
            return false;
          }
          const credential = await confirmation.confirm(cleanOtp);
          confirmationResultRef.current = null;
          otpChallengeSourceRef.current = null;
          setOtpPendingPhone(null);
          setOtpChallengeMeta(null);
          setIsLocalPhoneSession(false);
          window.localStorage.removeItem(STORAGE_KEYS.DEMO_USER);
          clearRecaptcha();
          if (credential?.user) {
            await syncFirebaseUser(credential.user);
          } else if (auth.currentUser) {
            await syncFirebaseUser(auth.currentUser);
          }
          return true;
        } else {
          const challenge = otpChallengeRef.current;
          if (!challenge) {
            setActionError('OTP session expire ho gaya hai. Kripya naya OTP mangwayein.');
            setOtpPendingPhone(null);
            setOtpChallengeMeta(null);
            return false;
          }
          const result = await verifyOtpAttempt(challenge, cleanOtp);
          otpChallengeRef.current = result.updatedChallenge;
          if (!result.valid) {
            setOtpChallengeMeta((prev) =>
              prev
                ? {
                    ...prev,
                    attemptsUsed: result.updatedChallenge.attemptsUsed,
                    locked: result.updatedChallenge.locked,
                  }
                : null
            );
            setActionError(result.message);
            return false;
          }

          const localDigits = extractTenDigitPhone(otpPendingPhone || challenge.phoneE164 || '');
          const appOtpUser = {
            uid: `phone-${localDigits || '01'}`,
            displayName: '',
            email: '',
            phoneNumber: localDigits,
            authType: 'app_otp',
          };
          writeJson(STORAGE_KEYS.DEMO_USER, appOtpUser);
          setIsLocalPhoneSession(true);
          setAuthUser(appOtpUser);
          otpChallengeRef.current = null;
          otpChallengeSourceRef.current = null;
          setOtpPendingPhone(null);
          setOtpChallengeMeta(null);
          const existingProfile = readJson<UserProfile | null>(STORAGE_KEYS.DEMO_PROFILE, null);
          if (existingProfile && existingProfile.uid === appOtpUser.uid) {
            const verifiedProfile: UserProfile = {
              ...existingProfile,
              phone: localDigits || existingProfile.phone,
              phoneVerified: true,
              phoneVerifiedAt: Date.now(),
            };
            writeJson(STORAGE_KEYS.DEMO_PROFILE, verifiedProfile);
            setUserProfile(verifiedProfile);
            setRole(verifiedProfile.role);
            setDriverVehicleTypeState(verifiedProfile.vehicleType || 'auto');
            setAuthState('ready');
          } else {
            setUserProfile(null);
            setAuthState('needs_onboarding');
          }
          return true;
        }
      } catch (err) {
        if (otpChallengeSourceRef.current === 'firebase') {
          setOtpChallengeMeta((prev) => applyFirebaseOtpFailureToMeta(prev, err));
        }
        setActionError(formatAuthError(err));
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [hasFirebaseApp, otpPendingPhone, clearRecaptcha, syncFirebaseUser, formatAuthError]
  );

  const sendProfilePhoneOtp = useCallback(async (rawPhone: string): Promise<boolean> => {
    setActionError(null);
    const analysis = analyzeAndNormalizePhone(rawPhone);
    if (!analysis.isValid || !analysis.e164) {
      setActionError(analysis.messageHi);
      return false;
    }

    const rateCheck = canRequestNewOtp(otpRateMapRef.current[analysis.e164] ?? null, analysis.e164);
    if (!rateCheck.allowed) {
      setActionError(
        rateCheck.reason === 'rate_limited'
          ? `Bahut zyada OTP attempts ho gaye. ${Math.ceil(rateCheck.waitSeconds / 60)} min baad try karein.`
          : `Resend ke liye ${rateCheck.waitSeconds}s intezaar karein.`
      );
      return false;
    }

    const { challenge, code } = await createOtpChallenge(analysis.e164);
    otpRateMapRef.current[analysis.e164] = rateCheck.nextRateState;
    profileOtpChallengeRef.current = challenge;
    setProfileOtpMeta({
      phoneE164: analysis.e164,
      formattedPhone: analysis.formattedDisplay,
      maskedPhone: maskPhoneNumber(analysis.e164),
      expiresAt: challenge.expiresAt,
      attemptsUsed: challenge.attemptsUsed,
      maxAttempts: challenge.maxAttempts,
      locked: challenge.locked,
      cooldownSec: rateCheck.nextCooldownSec,
      demoCodeHint: code,
    });
    return true;
  }, []);

  const verifyProfilePhoneOtp = useCallback(
    async (otpCode: string): Promise<boolean> => {
      if (!authUser || !userProfile) return false;
      setActionError(null);
      const challenge = profileOtpChallengeRef.current;
      if (!challenge) {
        setActionError('OTP session expire ho gaya hai. Kripya dubara Send OTP dabayein.');
        setProfileOtpMeta(null);
        return false;
      }

      const result = await verifyOtpAttempt(challenge, otpCode);
      profileOtpChallengeRef.current = result.updatedChallenge;

      if (!result.valid) {
        setProfileOtpMeta((prev) =>
          prev
            ? {
                ...prev,
                attemptsUsed: result.updatedChallenge.attemptsUsed,
                locked: result.updatedChallenge.locked,
              }
            : null
        );
        setActionError(result.message);
        return false;
      }

      const verifiedDigits = sanitizeIndianPhoneInput(challenge.phoneE164);
      const now = Date.now();
      const autoApproveDriver =
        userProfile.role === 'driver' ? !userProfile.isBlocked : userProfile.isApproved;
      const nextProfile: UserProfile = {
        ...userProfile,
        phone: verifiedDigits,
        phoneVerified: true,
        phoneVerifiedAt: now,
        isApproved: autoApproveDriver,
      };

      setIsBusy(true);
      try {
        if (isLiveFirebase && db) {
          await setDoc(
            doc(db, 'users', authUser.uid),
            {
              phone: verifiedDigits,
              phoneVerified: true,
              phoneVerifiedAt: now,
              isApproved: autoApproveDriver,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        } else {
          writeJson(STORAGE_KEYS.DEMO_PROFILE, nextProfile);
        }
        setUserProfile(nextProfile);
        profileOtpChallengeRef.current = null;
        setProfileOtpMeta(null);
        return true;
      } catch (err) {
        setActionError(
          err instanceof Error ? `Phone verification save failed: ${err.message}` : 'Save failed.'
        );
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [authUser, userProfile, isLiveFirebase]
  );

  // 5. ACTIONS: AUTH & ONBOARDING
  const signInWithGoogle = useCallback(async () => {
    setActionError(null);
    setIsBusy(true);
    try {
      if (hasFirebaseApp && auth && googleProvider) {
        const credential = await signInWithPopup(auth, googleProvider);
        setIsLocalPhoneSession(false);
        window.localStorage.removeItem(STORAGE_KEYS.DEMO_USER);
        if (credential?.user) {
          await syncFirebaseUser(credential.user);
        } else if (auth.currentUser) {
          await syncFirebaseUser(auth.currentUser);
        } else {
          setActionError(
            isEmbeddedIframe
              ? 'Preview frame mein session wapas nahi aaya. "Open in Full Browser Tab" par tap karke login karein.'
              : 'Login session receive nahi hua. "Try Redirect Login" par tap karein.'
          );
        }
      } else {
        const demoUser = {
          uid: 'demo-user-01',
          displayName: 'Sunita Devi',
          email: 'demo@desiride.in',
        };
        writeJson(STORAGE_KEYS.DEMO_USER, demoUser);
        setAuthUser(demoUser);
        const existingProfile = readJson<UserProfile | null>(STORAGE_KEYS.DEMO_PROFILE, null);
        if (existingProfile && existingProfile.uid === demoUser.uid) {
          setUserProfile(existingProfile);
          setRole(existingProfile.role);
          setDriverVehicleTypeState(existingProfile.vehicleType || 'auto');
          setAuthState('ready');
        } else {
          setUserProfile(null);
          setAuthState('needs_onboarding');
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (
        !isEmbeddedIframe &&
        hasFirebaseApp &&
        auth &&
        googleProvider &&
        (msg.includes('popup-blocked') || msg.includes('operation-not-supported-in-this-environment'))
      ) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      setActionError(formatAuthError(err));
    } finally {
      setIsBusy(false);
    }
  }, [hasFirebaseApp, isEmbeddedIframe, syncFirebaseUser, formatAuthError]);

  const signInWithGoogleRedirect = useCallback(async () => {
    if (!hasFirebaseApp || !auth || !googleProvider) {
      await signInWithGoogle();
      return;
    }
    setActionError(null);
    setIsBusy(true);
    try {
      await signInWithRedirect(auth, googleProvider);
    } catch (err) {
      setActionError(formatAuthError(err));
      setIsBusy(false);
    }
  }, [hasFirebaseApp, signInWithGoogle, formatAuthError]);

  const signOutUser = useCallback(async () => {
    setActionError(null);
    void logoutDesiShieldSession();
    setDesiShieldSessionToken(null);
    setDesiShieldAdminToken(null);
    setAdminPasskeyAuthorized(false);
    window.localStorage.removeItem(STORAGE_KEYS.DEMO_USER);
    setIsLocalPhoneSession(false);
    resetPhoneOtp();
    resetProfilePhoneOtp();
    if (hasFirebaseApp && auth && auth.currentUser) {
      await signOut(auth);
    } else {
      setAuthUser(null);
      setUserProfile(null);
      setActiveRiderRide(null);
      setActiveRiderRideId(null);
      setActiveDriverRide(null);
      setActiveDriverRides([]);
      setAuthState('signed_out');
    }
  }, [hasFirebaseApp, resetPhoneOtp, resetProfilePhoneOtp]);

  const getFirebaseIdToken = useCallback(async (): Promise<string | null> => {
    try {
      if (hasFirebaseApp && auth && auth.currentUser) {
        return await auth.currentUser.getIdToken();
      }
      return null;
    } catch {
      return null;
    }
  }, [hasFirebaseApp]);

  const completeDesiShieldSignIn = useCallback(
    async (
      account: DesiShieldAccountSummary,
      token: string,
      method: 'passkey' | 'password' | 'reverse_sim' | 'device_bind'
    ) => {
      setActionError(null);
      setDesiShieldSessionToken(token);
      const localDigits = extractTenDigitPhone(account.phoneE164);
      const dsUser = {
        uid: `ds-${localDigits || 'user'}`,
        displayName: account.name || '',
        email: '',
        phoneNumber: localDigits,
        authType: 'desishield',
      };
      writeJson(STORAGE_KEYS.DEMO_USER, dsUser);
      setIsLocalPhoneSession(true);
      setAuthUser(dsUser);
      const existingProfile = readJson<UserProfile | null>(STORAGE_KEYS.DEMO_PROFILE, null);
      const isDriver = (existingProfile?.role || account.role) === 'driver';
      const now = Date.now();
      const verified = account.tier >= 2;
      if (existingProfile && existingProfile.uid === dsUser.uid) {
        const nextProfile: UserProfile = {
          ...existingProfile,
          phone: localDigits || existingProfile.phone,
          phoneVerified: verified || Boolean(existingProfile.phoneVerified),
          phoneVerifiedAt: verified ? now : existingProfile.phoneVerifiedAt,
          trustTier: account.tier,
          verificationMethod: method,
          isApproved: isDriver ? verified || Boolean(existingProfile.isApproved) : true,
        };
        writeJson(STORAGE_KEYS.DEMO_PROFILE, nextProfile);
        setUserProfile(nextProfile);
        setRole(nextProfile.role);
        setDriverVehicleTypeState(nextProfile.vehicleType || 'auto');
        setAuthState('ready');
      } else {
        setUserProfile(null);
        setAuthState('needs_onboarding');
      }
    },
    []
  );

  const applyDesiShieldVerification = useCallback(
    async (
      account: DesiShieldAccountSummary,
      method?: 'passkey' | 'password' | 'reverse_sim' | 'google' | 'device_bind'
    ) => {
      if (!authUser || !userProfile) return;
      const localDigits = extractTenDigitPhone(account.phoneE164);
      const verified = account.tier >= 2;
      const now = Date.now();
      const next: UserProfile = {
        ...userProfile,
        phone: localDigits || userProfile.phone,
        phoneVerified: verified || Boolean(userProfile.phoneVerified),
        phoneVerifiedAt: verified ? now : userProfile.phoneVerifiedAt,
        trustTier: account.tier,
        verificationMethod: method || userProfile.verificationMethod,
        isApproved:
          userProfile.role === 'driver'
            ? (verified || Boolean(userProfile.phoneVerified)) && !userProfile.isBlocked
            : true,
      };
      try {
        if (isLiveFirebase && db) {
          await setDoc(
            doc(db, 'users', authUser.uid),
            {
              phone: next.phone,
              phoneVerified: Boolean(next.phoneVerified),
              ...(next.phoneVerifiedAt ? { phoneVerifiedAt: next.phoneVerifiedAt } : {}),
              trustTier: account.tier,
              ...(next.verificationMethod ? { verificationMethod: next.verificationMethod } : {}),
              isApproved: next.isApproved,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        } else {
          writeJson(STORAGE_KEYS.DEMO_PROFILE, next);
        }
        setUserProfile(next);
      } catch (err) {
        setActionError(
          err instanceof Error ? `Could not update verification status: ${err.message}` : 'Update failed.'
        );
      }
    },
    [authUser, userProfile, isLiveFirebase]
  );

  const completeOnboarding = useCallback(
    async (payload: OnboardingPayload) => {
      if (!authUser) return;
      setActionError(null);
      setIsBusy(true);
      const isDriver = payload.role === 'driver';
      const normalizedPhone = sanitizeIndianPhoneInput(payload.phone);
      const authPhoneDigits = sanitizeIndianPhoneInput(authUser.phoneNumber || '');
      const isPhonePreVerified = Boolean(
        payload.phoneVerified ||
          (Boolean(authPhoneDigits) && normalizedPhone === authPhoneDigits)
      );
      const resolvedTier: 0 | 1 | 2 | 3 =
        payload.trustTier ??
        (isPhonePreVerified ? 2 : normalizedPhone.length === 10 ? 1 : 0);
      const resolvedMethod =
        payload.verificationMethod ??
        (isPhonePreVerified && (authUser as { authType?: string }).authType === 'desishield'
          ? 'passkey'
          : undefined);
      const now = Date.now();
      const profile: UserProfile = {
        uid: authUser.uid,
        name: payload.name.trim() || authUser.displayName,
        role: payload.role,
        phone: normalizedPhone,
        phoneVerified: isPhonePreVerified,
        phoneVerifiedAt: isPhonePreVerified ? now : undefined,
        trustTier: resolvedTier,
        verificationMethod: resolvedMethod,
        vehicleType: payload.vehicleType,
        vehicleNumber: payload.vehicleNumber?.trim() || 'UP-32-AB-1234',
        upiId: payload.upiId?.trim() || undefined,
        email: authUser.email,
        isApproved: isDriver ? isPhonePreVerified : true,
        isBlocked: false,
      };

      try {
        if (isLiveFirebase && db) {
          await setDoc(doc(db, 'users', authUser.uid), {
            name: profile.name,
            role: profile.role,
            phone: profile.phone,
            phoneVerified: Boolean(profile.phoneVerified),
            ...(profile.phoneVerifiedAt ? { phoneVerifiedAt: profile.phoneVerifiedAt } : {}),
            ...(profile.trustTier !== undefined ? { trustTier: profile.trustTier } : {}),
            ...(profile.verificationMethod ? { verificationMethod: profile.verificationMethod } : {}),
            vehicleType: profile.vehicleType,
            vehicleNumber: profile.vehicleNumber,
            ...(profile.upiId ? { upiId: profile.upiId } : {}),
            email: profile.email || '',
            isApproved: profile.isApproved,
            isBlocked: profile.isBlocked,
            updatedAt: serverTimestamp(),
          });
        } else {
          writeJson(STORAGE_KEYS.DEMO_PROFILE, profile);
        }
        setUserProfile(profile);
        setRole(profile.role);
        setDriverVehicleTypeState(profile.vehicleType);
        setAuthState('ready');
      } catch (err) {
        setActionError(
          err instanceof Error ? `Could not save profile: ${err.message}` : 'Save failed.'
        );
      } finally {
        setIsBusy(false);
      }
    },
    [authUser, isLiveFirebase]
  );

  const updateProfile = useCallback(
    async (payload: Partial<OnboardingPayload>) => {
      if (!authUser || !userProfile) return;
      setActionError(null);
      const nextPhone =
        payload.phone !== undefined
          ? sanitizeIndianPhoneInput(payload.phone)
          : userProfile.phone;
      const phoneChanged = nextPhone !== userProfile.phone;
      const nextPhoneVerified =
        payload.phoneVerified !== undefined
          ? payload.phoneVerified
          : phoneChanged
            ? false
            : Boolean(userProfile.phoneVerified);
      const nextRole = payload.role ?? userProfile.role;
      const nextApproved =
        nextRole === 'driver' ? nextPhoneVerified && !userProfile.isBlocked : true;
      const nextTier: 0 | 1 | 2 | 3 | undefined =
        payload.trustTier ??
        (phoneChanged ? (nextPhone.length === 10 ? 1 : 0) : userProfile.trustTier);
      const nextMethod = phoneChanged
        ? payload.verificationMethod
        : payload.verificationMethod ?? userProfile.verificationMethod;
      const next: UserProfile = {
        ...userProfile,
        name: payload.name !== undefined ? payload.name.trim() || userProfile.name : userProfile.name,
        phone: nextPhone,
        phoneVerified: nextPhoneVerified,
        phoneVerifiedAt: nextPhoneVerified
          ? userProfile.phoneVerifiedAt || Date.now()
          : undefined,
        trustTier: nextTier,
        verificationMethod: nextMethod,
        role: nextRole,
        vehicleType: payload.vehicleType ?? userProfile.vehicleType,
        vehicleNumber:
          payload.vehicleNumber !== undefined
            ? payload.vehicleNumber.trim() || userProfile.vehicleNumber
            : userProfile.vehicleNumber,
        upiId:
          payload.upiId !== undefined ? payload.upiId.trim() || undefined : userProfile.upiId,
        isApproved: nextApproved,
      };

      try {
        if (isLiveFirebase && db) {
          await setDoc(
            doc(db, 'users', authUser.uid),
            {
              name: next.name,
              role: next.role,
              phone: next.phone,
              phoneVerified: Boolean(next.phoneVerified),
              ...(next.phoneVerifiedAt ? { phoneVerifiedAt: next.phoneVerifiedAt } : {}),
              ...(next.trustTier !== undefined ? { trustTier: next.trustTier } : {}),
              ...(next.verificationMethod ? { verificationMethod: next.verificationMethod } : {}),
              vehicleType: next.vehicleType,
              vehicleNumber: next.vehicleNumber || 'UP-32-AB-1234',
              upiId: next.upiId || '',
              isApproved: next.isApproved,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        } else {
          writeJson(STORAGE_KEYS.DEMO_PROFILE, next);
        }
        setUserProfile(next);
        setDriverVehicleTypeState(next.vehicleType);
      } catch (err) {
        setActionError(
          err instanceof Error ? `Profile update failed: ${err.message}` : 'Update failed.'
        );
      }
    },
    [authUser, userProfile, isLiveFirebase]
  );

  const setDriverVehicleType = useCallback(
    async (vehicleType: VehicleId) => {
      setDriverVehicleTypeState(vehicleType);
      if (userProfile) {
        await updateProfile({ vehicleType });
      }
    },
    [userProfile, updateProfile]
  );

  const toggleDriverOnline = useCallback(() => {
    setIsDriverOnline((prev) => {
      const next = !prev;
      writeJson(STORAGE_KEYS.DRIVER_ONLINE, next);
      broadcastDemoSync();
      return next;
    });
  }, [broadcastDemoSync]);

  // 6. ACTIONS: REAL-TIME RIDE DISPATCH (Firestore + Atomic Transaction)
  const bookRide = useCallback(
    async (params: BookRideParams): Promise<RideRequest | null> => {
      const eligibility = canUserBookRide(userProfile);
      if (!eligibility.allowed || !userProfile) {
        setActionError(eligibility.messageHi);
        return null;
      }
      setActionError(null);
      setIsBusy(true);

      const draft = createRideRequest({
        riderProfile: userProfile,
        pickupLandmark: params.pickupLandmark,
        dropLandmark: params.dropLandmark,
        pickupCoords: params.pickupCoords,
        dropCoords: params.dropCoords,
        hasGpsLock: params.hasGpsLock,
        vehicleType: params.vehicleType,
        distanceKm: params.distanceKm,
        fareSettings,
        rideMode: params.rideMode,
        seatsRequested: params.seatsRequested,
      });

      try {
        if (isLiveFirebase && db) {
          const docRef = await addDoc(collection(db, 'rides'), {
            riderId: draft.riderId,
            riderName: draft.riderName,
            riderPhone: draft.riderPhone,
            driverId: null,
            pickupCoords: draft.pickupCoords,
            dropCoords: draft.dropCoords,
            hasGpsLock: draft.hasGpsLock,
            pickupLandmark: draft.pickupLandmark,
            dropLandmark: draft.dropLandmark,
            vehicleType: draft.vehicleType,
            distanceKm: draft.distanceKm,
            fareInr: draft.fareInr,
            soloFareInr: draft.soloFareInr,
            poolDiscountPct: draft.poolDiscountPct,
            rideMode: draft.rideMode,
            seatsRequested: draft.seatsRequested,
            poolId: null,
            startPin: draft.startPin,
            status: 'searching',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const created = { ...draft, id: docRef.id };
          setActiveRiderRideId(docRef.id);
          setActiveRiderRide(created);
          return created;
        } else {
          setDemoRides((prev) => {
            const next = [draft, ...prev.slice(0, 19)];
            writeJson(STORAGE_KEYS.DEMO_RIDES, next);
            broadcastDemoSync();
            return next;
          });
          setActiveRiderRideId(draft.id);
          return draft;
        }
      } catch (err) {
        setActionError(
          err instanceof Error ? `Ride booking failed: ${err.message}` : 'Booking failed.'
        );
        return null;
      } finally {
        setIsBusy(false);
      }
    },
    [userProfile, isLiveFirebase, broadcastDemoSync, fareSettings]
  );

  // Atomic Driver Accept via Firestore Transaction (supports solo accept + dynamic shared pooling)
  const driverAcceptRide = useCallback(
    async (
      rideId: string,
      poolMeta?: { matchTier?: PoolMatchTier; matchDistanceMeters?: number }
    ) => {
      const eligibility = canDriverAcceptRide(userProfile);
      if (!eligibility.allowed || !userProfile) {
        setActionError(eligibility.messageHi);
        return;
      }
      setActionError(null);
      setIsBusy(true);

      try {
        if (isLiveFirebase && db) {
          const rideRef = doc(db, 'rides', rideId);
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(rideRef);
            if (!snap.exists()) {
              throw new Error('Ride nahi mili.');
            }
            const currentData = snap.data() as Record<string, unknown>;
            if (currentData.status !== 'searching' || currentData.driverId) {
              throw new Error('Yeh ride kisi aur driver ne accept kar li hai!');
            }

            const targetVehicle = (currentData.vehicleType as VehicleId) || 'auto';
            const targetMode: RideMode =
              isPoolCapableVehicle(targetVehicle) && currentData.rideMode === 'shared'
                ? 'shared'
                : 'solo';
            const targetSeats = Math.max(
              1,
              Math.min(
                getVehicleMaxSeats(targetVehicle),
                Number(currentData.seatsRequested || 1)
              )
            );

            let assignedPoolId: string | null = null;
            if (activeDriverRides.length > 0) {
              const allShared = activeDriverRides.every(
                (r) => getEffectiveRideMode(r) === 'shared'
              );
              const sameVehicle = activeDriverRides.every(
                (r) => r.vehicleType === targetVehicle
              );
              const usedSeats = activeDriverRides.reduce(
                (sum, r) => sum + getEffectiveSeats(r),
                0
              );
              if (!allShared || targetMode !== 'shared') {
                throw new Error('Solo ride chal rahi hai — naya rider add nahi kar sakte.');
              }
              if (!sameVehicle) {
                throw new Error('Vehicle type match nahi karta.');
              }
              if (usedSeats + targetSeats > getVehicleMaxSeats(targetVehicle)) {
                throw new Error('Saari seats bhar chuki hain.');
              }
              assignedPoolId =
                activeDriverRides.find((r) => r.poolId)?.poolId ||
                `POOL-${activeDriverRides[0].id.replace('DR-', '').slice(0, 6)}`;

              // Ensure the existing ride also carries the poolId
              for (const existing of activeDriverRides) {
                if (!existing.poolId) {
                  tx.update(doc(db!, 'rides', existing.id), {
                    poolId: assignedPoolId,
                    updatedAt: serverTimestamp(),
                  });
                }
              }
            } else if (targetMode === 'shared') {
              assignedPoolId = `POOL-${rideId.replace('DR-', '').slice(0, 6)}`;
            }

            tx.update(rideRef, {
              status: 'accepted',
              driverId: userProfile.uid,
              driverName: userProfile.name,
              driverPhone: userProfile.phone || '',
              vehicleNumber: userProfile.vehicleNumber || '',
              driverUpiId: userProfile.upiId || '',
              poolId: assignedPoolId,
              matchTier: poolMeta?.matchTier ?? (activeDriverRides.length > 0 ? 'corridor_nearby' : 'standalone'),
              ...(typeof poolMeta?.matchDistanceMeters === 'number'
                ? { matchDistanceMeters: poolMeta.matchDistanceMeters }
                : {}),
              updatedAt: serverTimestamp(),
            });
          });
        } else {
          let errorMsg = '';
          setDemoRides((prev) => {
            const target = prev.find((r) => r.id === rideId);
            if (!target || target.status !== 'searching') {
              errorMsg = 'Yeh ride kisi aur driver ne accept kar li hai!';
              return prev;
            }
            const currentActive = prev.filter(
              (r) =>
                r.driverId === userProfile.uid &&
                (r.status === 'accepted' || r.status === 'started')
            );
            const targetMode = getEffectiveRideMode(target);
            const targetSeats = getEffectiveSeats(target);
            let assignedPoolId: string | null = null;

            if (currentActive.length > 0) {
              const allShared = currentActive.every(
                (r) => getEffectiveRideMode(r) === 'shared'
              );
              const usedSeats = currentActive.reduce(
                (sum, r) => sum + getEffectiveSeats(r),
                0
              );
              if (!allShared || targetMode !== 'shared') {
                errorMsg = 'Solo ride chal rahi hai — naya rider add nahi kar sakte.';
                return prev;
              }
              if (usedSeats + targetSeats > getVehicleMaxSeats(target.vehicleType)) {
                errorMsg = 'Saari seats bhar chuki hain.';
                return prev;
              }
              assignedPoolId =
                currentActive.find((r) => r.poolId)?.poolId ||
                `POOL-${currentActive[0].id.replace('DR-', '').slice(0, 6)}`;
            } else if (targetMode === 'shared') {
              assignedPoolId = `POOL-${target.id.replace('DR-', '').slice(0, 6)}`;
            }

            const existingAnchorCoords =
              currentActive[0]?.driverCoords ||
              currentActive[0]?.pickupCoords ||
              target.pickupCoords ||
              undefined;

            const next = prev.map((r) => {
              if (r.id === rideId) {
                const accepted = transitionRideStatus(r, 'accept', userProfile);
                return {
                  ...accepted,
                  poolId: assignedPoolId,
                  driverCoords: existingAnchorCoords ?? accepted.driverCoords,
                  matchTier:
                    poolMeta?.matchTier ??
                    (currentActive.length > 0 ? 'corridor_nearby' : 'standalone'),
                  matchDistanceMeters: poolMeta?.matchDistanceMeters,
                };
              }
              if (
                assignedPoolId &&
                currentActive.some((a) => a.id === r.id) &&
                !r.poolId
              ) {
                return { ...r, poolId: assignedPoolId };
              }
              return r;
            });
            writeJson(STORAGE_KEYS.DEMO_RIDES, next);
            broadcastDemoSync();
            return next;
          });
          if (errorMsg) {
            throw new Error(errorMsg);
          }
        }
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Ride accept karne mein problem aayi.'
        );
      } finally {
        setIsBusy(false);
      }
    },
    [userProfile, isLiveFirebase, broadcastDemoSync, activeDriverRides]
  );

  const driverSkipRide = useCallback((rideId: string) => {
    setIgnoredRideIds((prev) => (prev.includes(rideId) ? prev : [...prev, rideId]));
  }, []);

  const driverStartRide = useCallback(
    async (rideId: string, enteredPin?: string): Promise<boolean> => {
      setActionError(null);
      setIsBusy(true);
      try {
        if (isLiveFirebase && db) {
          const rideRef = doc(db, 'rides', rideId);
          const snap = await getDoc(rideRef);
          if (!snap.exists()) {
            throw new Error('Ride nahi mili.');
          }
          const data = snap.data();
          const pinCheck = verifyRideStartPin(
            data.startPin ? String(data.startPin) : undefined,
            enteredPin
          );
          if (!pinCheck.valid) {
            throw new Error(pinCheck.messageHi);
          }
          await updateDoc(rideRef, {
            status: 'started',
            updatedAt: serverTimestamp(),
          });
          return true;
        } else {
          const target = demoRides.find((r) => r.id === rideId);
          if (!target) {
            throw new Error('Ride nahi mili.');
          }
          const pinCheck = verifyRideStartPin(target.startPin, enteredPin);
          if (!pinCheck.valid) {
            throw new Error(pinCheck.messageHi);
          }
          setDemoRides((prev) => {
            const next = prev.map((r) =>
              r.id === rideId ? transitionRideStatus(r, 'start', userProfile ?? undefined) : r
            );
            writeJson(STORAGE_KEYS.DEMO_RIDES, next);
            broadcastDemoSync();
            return next;
          });
          return true;
        }
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Could not start ride.');
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [isLiveFirebase, userProfile, demoRides, broadcastDemoSync]
  );

  const driverCompleteRide = useCallback(
    async (rideId: string) => {
      setActionError(null);
      setIsBusy(true);
      try {
        if (isLiveFirebase && db) {
          await updateDoc(doc(db, 'rides', rideId), {
            status: 'completed',
            updatedAt: serverTimestamp(),
          });
        } else {
          let completedFare = 0;
          setDemoRides((prev) => {
            const next = prev.map((r) => {
              if (r.id === rideId && r.status === 'started') {
                completedFare = r.fareInr;
                return transitionRideStatus(r, 'complete', userProfile ?? undefined);
              }
              return r;
            });
            writeJson(STORAGE_KEYS.DEMO_RIDES, next);
            broadcastDemoSync();
            return next;
          });
          if (completedFare > 0) {
            setDriverEarnings((prev) => {
              const updated = recordCompletedRideEarnings(prev, completedFare);
              writeJson(STORAGE_KEYS.DRIVER_EARNINGS, updated);
              return updated;
            });
          }
        }
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Could not complete ride.');
      } finally {
        setIsBusy(false);
      }
    },
    [isLiveFirebase, userProfile, broadcastDemoSync]
  );

  const riderCancelRide = useCallback(
    async (rideId: string, reason?: string) => {
      setActionError(null);
      setIsBusy(true);
      try {
        const cleanReason = reason?.trim().slice(0, 120) || undefined;
        if (isLiveFirebase && db) {
          await updateDoc(doc(db, 'rides', rideId), {
            status: 'cancelled',
            cancelledBy: 'rider',
            ...(cleanReason ? { cancellationReason: cleanReason } : {}),
            updatedAt: serverTimestamp(),
          });
        } else {
          setDemoRides((prev) => {
            const next = prev.map((r) =>
              r.id === rideId
                ? {
                    ...transitionRideStatus(r, 'cancel'),
                    cancelledBy: 'rider' as AppRole,
                    ...(cleanReason ? { cancellationReason: cleanReason } : {}),
                  }
                : r
            );
            writeJson(STORAGE_KEYS.DEMO_RIDES, next);
            broadcastDemoSync();
            return next;
          });
        }
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Could not cancel ride.');
      } finally {
        setIsBusy(false);
      }
    },
    [isLiveFirebase, broadcastDemoSync]
  );

  const driverReleaseAndReassign = useCallback(
    async (rideId: string, reason: string) => {
      setActionError(null);
      setIsBusy(true);
      try {
        const cleanReason = reason.trim().slice(0, 120) || 'Driver cancelled';
        // Hide from this driver locally so another driver can pick it up cleanly
        setIgnoredRideIds((prev) => (prev.includes(rideId) ? prev : [...prev, rideId]));

        if (isLiveFirebase && db) {
          await runTransaction(db, async (tx) => {
            const ref = doc(db!, 'rides', rideId);
            const snap = await tx.get(ref);
            if (!snap.exists()) return;
            const current = snap.data();
            const nextCount = Number(current.reassignedCount || 0) + 1;
            tx.update(ref, {
              status: 'searching',
              driverId: null,
              driverName: null,
              driverPhone: null,
              vehicleNumber: null,
              driverCoords: null,
              cancellationReason: cleanReason,
              cancelledBy: 'driver',
              reassignedCount: nextCount,
              updatedAt: serverTimestamp(),
            });
          });
        } else {
          const now = Date.now();
          setDemoRides((prev) => {
            const next = prev.map((r) =>
              r.id === rideId && r.status === 'accepted'
                ? {
                    ...r,
                    status: 'searching' as const,
                    driverId: null,
                    driverName: undefined,
                    driverPhone: undefined,
                    vehicleNumber: undefined,
                    driverCoords: null,
                    cancellationReason: cleanReason,
                    cancelledBy: 'driver' as AppRole,
                    reassignedCount: (r.reassignedCount ?? 0) + 1,
                    updatedAt: now,
                  }
                : r
            );
            writeJson(STORAGE_KEYS.DEMO_RIDES, next);
            broadcastDemoSync();
            return next;
          });
        }
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Could not reassign ride.');
      } finally {
        setIsBusy(false);
      }
    },
    [isLiveFirebase, broadcastDemoSync]
  );

  const sendQuickMessage = useCallback(
    async (rideId: string, text: string, senderRole: AppRole) => {
      const cleanText = text.trim().slice(0, 120);
      if (!cleanText) return;
      const msg: QuickMessage = {
        id: `MSG-${Date.now()}-${Math.floor(Math.random() * 999)}`,
        senderRole,
        senderName: userProfile?.name || (senderRole === 'driver' ? 'Driver' : 'Rider'),
        text: cleanText,
        createdAt: Date.now(),
      };
      try {
        if (isLiveFirebase && db) {
          await updateDoc(doc(db, 'rides', rideId), {
            quickMessages: arrayUnion(msg),
            updatedAt: serverTimestamp(),
          });
        } else {
          setDemoRides((prev) => {
            const next = prev.map((r) =>
              r.id === rideId
                ? {
                    ...r,
                    quickMessages: [...(r.quickMessages ?? []), msg].slice(-20),
                    updatedAt: msg.createdAt,
                  }
                : r
            );
            writeJson(STORAGE_KEYS.DEMO_RIDES, next);
            broadcastDemoSync();
            return next;
          });
        }
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Could not send message.');
      }
    },
    [isLiveFirebase, userProfile?.name, broadcastDemoSync]
  );

  const updateDriverLocation = useCallback(
    async (rideId: string, coords: Coordinates) => {
      try {
        const targetIds = new Set<string>([rideId]);
        const activeList = isLiveFirebase
          ? activeDriverRides
          : demoRides.filter(
              (r) =>
                userProfile &&
                r.driverId === userProfile.uid &&
                (r.status === 'accepted' || r.status === 'started')
            );
        for (const r of activeList) {
          targetIds.add(r.id);
        }

        if (isLiveFirebase && db) {
          await Promise.all(
            Array.from(targetIds).map((id) =>
              updateDoc(doc(db!, 'rides', id), {
                driverCoords: coords,
                driverLocationUpdatedAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            )
          );
        } else {
          const now = Date.now();
          setDemoRides((prev) => {
            const next = prev.map((r) =>
              targetIds.has(r.id)
                ? { ...r, driverCoords: coords, driverLocationUpdatedAt: now, updatedAt: now }
                : r
            );
            writeJson(STORAGE_KEYS.DEMO_RIDES, next);
            broadcastDemoSync();
            return next;
          });
        }
      } catch (err) {
        setActionError(
          err instanceof Error ? `Location share failed: ${err.message}` : 'Location share failed.'
        );
      }
    },
    [isLiveFirebase, broadcastDemoSync, activeDriverRides, demoRides, userProfile]
  );

  const clearCompletedRiderRide = useCallback(() => {
    setActiveRiderRideId(null);
    setActiveRiderRide(null);
  }, []);

  // Derive Demo Preview active rides when !isLiveFirebase
  const resolvedRiderRide = useMemo(() => {
    if (isLiveFirebase) return activeRiderRide;
    if (!activeRiderRideId) return null;
    return demoRides.find((r) => r.id === activeRiderRideId) ?? null;
  }, [isLiveFirebase, activeRiderRide, activeRiderRideId, demoRides]);

  const resolvedDriverActiveRides = useMemo(() => {
    if (isLiveFirebase) return activeDriverRides;
    if (!userProfile) return [];
    return demoRides
      .filter(
        (r) =>
          r.driverId === userProfile.uid &&
          (r.status === 'accepted' || r.status === 'started')
      )
      .sort((a, b) => a.createdAt - b.createdAt);
  }, [isLiveFirebase, activeDriverRides, userProfile, demoRides]);

  const resolvedDriverActiveRide = resolvedDriverActiveRides[0] ?? null;

  const activeDriverPoolPlan = useMemo<PoolPlan | null>(() => {
    if (resolvedDriverActiveRides.length === 0) return null;
    const anchor =
      resolvedDriverActiveRides.find((r) => r.driverCoords)?.driverCoords ||
      resolvedDriverActiveRides.find((r) => r.pickupCoords)?.pickupCoords ||
      CONFIG.TOWN_DEFAULT_CENTER;
    return optimizePoolStops(anchor, resolvedDriverActiveRides, driverVehicleType);
  }, [resolvedDriverActiveRides, driverVehicleType]);

  const { poolMatches: rankedPoolMatches, standaloneRides: standaloneIncomingRides } =
    useMemo(() => {
      if (!isDriverOnline) {
        return { poolMatches: [] as PoolMatchCandidate[], standaloneRides: [] as RideRequest[] };
      }
      const source = isLiveFirebase ? searchingRides : demoRides;
      const anchor =
        resolvedDriverActiveRides.find((r) => r.driverCoords)?.driverCoords ||
        resolvedDriverActiveRides.find((r) => r.pickupCoords)?.pickupCoords ||
        null;
      return rankDriverIncomingRides(
        anchor,
        resolvedDriverActiveRides,
        source,
        driverVehicleType,
        ignoredRideIds,
        activeDriverPoolPlan?.activePolyline
      );
    }, [
      isDriverOnline,
      isLiveFirebase,
      searchingRides,
      demoRides,
      resolvedDriverActiveRides,
      driverVehicleType,
      ignoredRideIds,
      activeDriverPoolPlan,
    ]);

  const resolvedIncomingDriverRides = useMemo(() => {
    if (!isDriverOnline) return [];
    const source = isLiveFirebase ? searchingRides : demoRides;
    return filterMatchingDriverRides(source, driverVehicleType, ignoredRideIds);
  }, [isDriverOnline, isLiveFirebase, searchingRides, demoRides, driverVehicleType, ignoredRideIds]);

  const coPassengerSummary = useMemo(
    () => buildCoPassengerSummary(resolvedRiderRide, resolvedAllRides),
    [resolvedRiderRide, resolvedAllRides]
  );

  // Privacy-safe sibling pool rides for the Rider's active multi-stop map (no phone/PIN leaked)
  const poolRidesForRider = useMemo(() => {
    if (!resolvedRiderRide?.poolId) return [];
    return resolvedAllRides
      .filter(
        (r) =>
          r.poolId === resolvedRiderRide.poolId &&
          r.id !== resolvedRiderRide.id &&
          (r.status === 'accepted' || r.status === 'started')
      )
      .map((r) => ({
        ...r,
        riderName: 'Co-Rider',
        riderPhone: '',
        startPin: undefined,
      }));
  }, [resolvedRiderRide, resolvedAllRides]);

  return (
    <RideContext.Provider
      value={{
        isLiveFirebase,
        isFirebaseConfigured,
        isEmbeddedIframe,
        firebaseInitError,
        authState,
        authUser,
        userProfile,
        role,
        setRole,
        driverVehicleType,
        setDriverVehicleType,
        isDriverOnline,
        toggleDriverOnline,
        activeRiderRide: resolvedRiderRide,
        coPassengerSummary,
        poolRidesForRider,
        incomingDriverRides: resolvedIncomingDriverRides,
        rankedPoolMatches,
        standaloneIncomingRides,
        activeDriverRide: resolvedDriverActiveRide,
        activeDriverRides: resolvedDriverActiveRides,
        activeDriverPoolPlan,
        driverEarnings,
        actionError,
        clearActionError,
        isBusy,
        otpPendingPhone,
        otpChallengeMeta,
        profileOtpMeta,
        sendPhoneOtp,
        verifyPhoneOtp,
        resetPhoneOtp,
        sendProfilePhoneOtp,
        verifyProfilePhoneOtp,
        resetProfilePhoneOtp,
        signInWithGoogle,
        signInWithGoogleRedirect,
        signOutUser,
        completeDesiShieldSignIn,
        applyDesiShieldVerification,
        getFirebaseIdToken,
        completeOnboarding,
        updateProfile,
        bookRide,
        driverAcceptRide,
        driverSkipRide,
        driverStartRide,
        driverCompleteRide,
        updateDriverLocation,
        riderCancelRide,
        driverReleaseAndReassign,
        sendQuickMessage,
        clearCompletedRiderRide,
        allDrivers,
        allRides: resolvedAllRides,
        isAdmin,
        adminPasskeyAuthorized,
        unlockAdminPasskeySession,
        lockAdminPasskeySession,
        approveDriver,
        blockDriver,
        rateRide,
        fareSettings,
        updateFareSettings,
        savedRoutePaths,
        saveRoutePath,
        incrementRoutePathHit,
        recordDriverPathPoint,
      }}
    >
      {children}
    </RideContext.Provider>
  );
};

export function useRideContext() {
  const ctx = useContext(RideContext);
  if (!ctx) {
    throw new Error('useRideContext must be used inside RideProvider');
  }
  return ctx;
}
