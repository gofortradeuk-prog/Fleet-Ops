import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  type ConfirmationResult,
  type User as FirebaseUser,
} from 'firebase/auth';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { auth, db, googleProvider, storage } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { buildDefaultRosterConfig } from '../lib/rosterEngine';
import { evaluateDriverCompliance } from './fleet.service';
import { buildWhatsAppChatUrl } from './messaging.service';
import {
  closeActiveFreeCabEventsForVehicle,
  executeDriverDutyComplete,
  executeDriverGoOffDuty,
  handleTripRejectedOrExpiredToFreeCab,
  upsertCabStatusSnapshot,
} from './controlDesk.service';
import { computeDelayMinutes } from './trips.service';
import { clearLiveLocationActiveTrip } from './tracking.service';
import type { ClientRecord } from '../types/auth';
import type {
  CabStatusRecord,
  DeviceTokenRecord,
  DriverDutyLogRecord,
  DriverRecord,
  DriverSessionRecord,
  VehicleRecord,
} from '../types/fleet';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type {
  DriverChecklistState,
  RosterConfigRecord,
  RosterStop,
  TripDriverEvent,
  TripRecord,
  TripStatusHistoryEntry,
  TripSubEventRecord,
} from '../types/roster';
import type { VendorDocumentRecord } from '../types/vendor';

const DRIVER_DEVICE_ID_KEY = 'fleetops_driver_device_id_v1';
const DRIVER_CACHE_PREFIX = 'fleetops_driver_cache_v1_';
const DRIVER_QUEUE_KEY = 'fleetops_driver_offline_queue_v1';

export type DriverAlertIssueCategory =
  | 'breakdown'
  | 'accident'
  | 'traffic'
  | 'employee issue'
  | 'vehicle problem';

export interface DriverMasterLookups {
  clients: Record<string, ClientRecord>;
  sites: Record<string, SiteRecord>;
  shifts: Record<string, ShiftRecord>;
  vehicleTypes: Record<string, VehicleTypeRecord>;
  rosterConfigs: Record<string, RosterConfigRecord>;
  globalSettings: {
    enableDriverPhoneOtp: boolean;
    emergencyContactPhones: string[];
    driverAcceptTimeoutMin: number;
  };
}

export interface CachedDriverSnapshot {
  driverId: string;
  cachedAt: string;
  driver: DriverRecord;
  trips: TripRecord[];
  vehicles: VehicleRecord[];
  documents: VendorDocumentRecord[];
  dutyLogs: DriverDutyLogRecord[];
  lookups: DriverMasterLookups;
}

export interface QueuedDriverMutation {
  id: string;
  kind:
    | 'START_DUTY'
    | 'COMPLETE_DUTY'
    | 'END_DUTY'
    | 'ACCEPT_TRIP'
    | 'REJECT_TRIP'
    | 'START_TRIP'
    | 'ARRIVED_STOP'
    | 'CALL_STOP'
    | 'BOARDED_STOP'
    | 'DROPPED_STOP'
    | 'NO_SHOW_STOP'
    | 'REACHED_DROP'
    | 'COMPLETE_TRIP'
    | 'SOS'
    | 'ISSUE_REPORT';
  createdAt: string;
  driverId: string;
  actorUid: string;
  payload: Record<string, unknown>;
}

export function getOrCreateDriverDeviceId(): string {
  try {
    const existing = localStorage.getItem(DRIVER_DEVICE_ID_KEY);
    if (existing && existing.length >= 6) return existing;
    const next = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(DRIVER_DEVICE_ID_KEY, next);
    return next;
  } catch {
    return `dev_${Date.now().toString(36)}`;
  }
}

function makeDocId(prefix: string, seed = 'item'): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 24);
  return `${prefix}_${clean || 'item'}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getTomorrowIso(): string {
  return new Date(Date.now() + 86400000).toISOString().slice(0, 10);
}

export function formatHHmmNow(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function maskPassengerPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '******';
  return `${'•'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function buildDriverWhatsAppTripUrl(
  trip: TripRecord,
  driverPhone?: string | null,
  siteName?: string | null
): string {
  const cleanPhone = (driverPhone || trip.driverPhone || '').replace(/\D/g, '');
  const withCountry =
    cleanPhone.length === 10
      ? `91${cleanPhone}`
      : cleanPhone.startsWith('0') && cleanPhone.length === 11
      ? `91${cleanPhone.slice(1)}`
      : cleanPhone;

  const firstStop = trip.stops[0];
  const driverAppLink =
    typeof window !== 'undefined'
      ? `${window.location.origin}/driver`
      : '/driver';

  const lines = [
    `FleetOps Trip Dispatch (${trip.routeCode || trip.routeId})`,
    `Date: ${trip.date} | Shift: ${trip.shiftTime || 'Scheduled'} | ${trip.direction}`,
    `Site: ${siteName || trip.siteId}`,
    `Cab: ${trip.vehicleRegNo || 'Assigned'} | Stops: ${trip.stops.length}`,
    firstStop
      ? `First Pickup: ${firstStop.employeeName} (${firstStop.plannedTime || '—'}) - ${firstStop.address}`
      : '',
    trip.guard?.required ? 'Security Guard required on this trip.' : '',
    `Open Driver App: ${driverAppLink}`,
  ].filter(Boolean);

  return buildWhatsAppChatUrl(withCountry, lines.join('\n'));
}

export function buildGoogleMapsTripUrl(trip: TripRecord, nextStop?: RosterStop | null): string {
  if (nextStop && typeof nextStop.lat === 'number' && typeof nextStop.lng === 'number') {
    return `https://www.google.com/maps/dir/?api=1&destination=${nextStop.lat},${nextStop.lng}&travelmode=driving`;
  }
  if (nextStop?.address) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
      nextStop.address
    )}&travelmode=driving`;
  }
  const lastStop = trip.stops[trip.stops.length - 1];
  if (lastStop && typeof lastStop.lat === 'number' && typeof lastStop.lng === 'number') {
    return `https://www.google.com/maps/dir/?api=1&destination=${lastStop.lat},${lastStop.lng}&travelmode=driving`;
  }
  return 'https://www.google.com/maps';
}

export function playNewTripChime(): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([220, 120, 220]);
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch {
    // Audio playback may be blocked until first user gesture; safely ignore.
  }
}

export async function compressImageToDataUrl(
  file: File,
  maxWidth = 1080,
  quality = 0.68
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const scale = Math.min(1, maxWidth / Math.max(1, img.width));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err instanceof Error ? err : new Error('Compression failed'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to decode image'));
    };
    img.src = objectUrl;
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<{ blob: Blob; mimeType: string }> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return { blob, mimeType: blob.type || 'image/jpeg' };
}

async function uploadDataUrlToStorage(storagePath: string, dataUrl: string): Promise<string> {
  const { blob, mimeType } = await dataUrlToBlob(dataUrl);
  const sRef = storageRef(storage, storagePath);
  await uploadBytes(sRef, blob, { contentType: mimeType });
  return getDownloadURL(sRef);
}

// ---------------------------------------------------------------------------
// AUTH, SETTINGS, DEVICE LOCK & COMPLIANCE EVALUATION
// ---------------------------------------------------------------------------
export async function fetchDriverAppSettings(): Promise<{
  enableDriverPhoneOtp: boolean;
  emergencyContactPhones: string[];
  driverAcceptTimeoutMin: number;
}> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'driverApp'));
    if (snap.exists()) {
      const d = snap.data() as Record<string, unknown>;
      return {
        enableDriverPhoneOtp: Boolean(d.enableDriverPhoneOtp),
        emergencyContactPhones: Array.isArray(d.emergencyContactPhones)
          ? d.emergencyContactPhones.map((x) => String(x)).filter(Boolean)
          : [],
        driverAcceptTimeoutMin:
          typeof d.driverAcceptTimeoutMin === 'number' ? d.driverAcceptTimeoutMin : 30,
      };
    }
  } catch {
    // Public setting read fallback
  }
  return {
    enableDriverPhoneOtp: false,
    emergencyContactPhones: [],
    driverAcceptTimeoutMin: 30,
  };
}

export async function signInDriverWithGoogle(): Promise<FirebaseUser> {
  const res = await signInWithPopup(auth, googleProvider);
  return res.user;
}

export function createDriverPhoneRecaptcha(containerId: string): RecaptchaVerifier {
  return new RecaptchaVerifier(auth, containerId, { size: 'invisible' });
}

export async function requestDriverPhoneOtp(
  phoneNumber: string,
  recaptcha: RecaptchaVerifier
): Promise<ConfirmationResult> {
  const cleaned = phoneNumber.trim();
  const formatted = cleaned.startsWith('+')
    ? cleaned
    : cleaned.replace(/\D/g, '').length === 10
    ? `+91${cleaned.replace(/\D/g, '')}`
    : `+${cleaned.replace(/\D/g, '')}`;
  return signInWithPhoneNumber(auth, formatted, recaptcha);
}

export async function signOutDriverApp(): Promise<void> {
  await signOut(auth);
}

function buildPhoneMatchCandidates(rawPhone: string | null | undefined): string[] {
  if (!rawPhone) return [];
  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/\D/g, '');
  const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
  return Array.from(
    new Set([trimmed, digits, last10, `+91${last10}`, `91${last10}`, `+${digits}`].filter(Boolean))
  );
}

export async function resolveDriverForFirebaseUser(
  fbUser: FirebaseUser,
  deviceId: string
): Promise<{
  driver: DriverRecord | null;
  session: DriverSessionRecord | null;
  blockReason: string | null;
}> {
  let matchedDriver: DriverRecord | null = null;

  if (fbUser.email) {
    const emailLower = fbUser.email.trim().toLowerCase();
    const snap = await getDocs(
      query(collection(db, 'drivers'), where('email', '==', emailLower), limit(5))
    );
    const activeMatch = snap.docs
      .map((d) => d.data() as DriverRecord)
      .find((d) => !d.isDeleted);
    if (activeMatch) matchedDriver = activeMatch;
  }

  if (!matchedDriver && fbUser.phoneNumber) {
    const candidates = buildPhoneMatchCandidates(fbUser.phoneNumber).slice(0, 10);
    if (candidates.length > 0) {
      const snap = await getDocs(
        query(collection(db, 'drivers'), where('phone', 'in', candidates), limit(5))
      );
      const activeMatch = snap.docs
        .map((d) => d.data() as DriverRecord)
        .find((d) => !d.isDeleted);
      if (activeMatch) matchedDriver = activeMatch;
    }
  }

  if (!matchedDriver) {
    return {
      driver: null,
      session: null,
      blockReason:
        'No driver profile matches your signed-in Gmail or phone number. Contact your vendor or transport desk.',
    };
  }

  const sessionPayload: DriverSessionRecord = {
    uid: fbUser.uid,
    driverId: matchedDriver.id,
    ownerVendorId: matchedDriver.ownerVendorId,
    parentVendorId: matchedDriver.parentVendorId ?? null,
    email: fbUser.email ?? null,
    phone: fbUser.phoneNumber ?? null,
    deviceId,
    active: true,
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'driverSessions', fbUser.uid), sessionPayload, { merge: true });

  // Register device token for single-active-device lock & optional web push
  const tokenId = `dt_${matchedDriver.id}_${deviceId}`.slice(0, 100);
  try {
    const existingSnap = await getDocs(
      query(
        collection(db, 'deviceTokens'),
        where('driverId', '==', matchedDriver.id),
        where('active', '==', true),
        limit(10)
      )
    );
    for (const dSnap of existingSnap.docs) {
      if (dSnap.id !== tokenId) {
        await updateDoc(doc(db, 'deviceTokens', dSnap.id), {
          active: false,
          ...buildUpdateAuditFields(fbUser.uid),
        });
      }
    }

    const tokenDocSnap = await getDoc(doc(db, 'deviceTokens', tokenId));
    const nowIso = new Date().toISOString();
    const deviceLabel =
      typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 80) : 'Mobile Browser';
    const platform =
      typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent)
        ? 'ios-pwa'
        : 'android-pwa';

    if (tokenDocSnap.exists()) {
      await updateDoc(doc(db, 'deviceTokens', tokenId), {
        authUid: fbUser.uid,
        active: true,
        lastActiveAt: nowIso,
        deviceLabel,
        platform,
        ...buildUpdateAuditFields(fbUser.uid),
      });
    } else {
      const payload = {
        id: tokenId,
        driverId: matchedDriver.id,
        authUid: fbUser.uid,
        deviceId,
        deviceLabel,
        fcmToken: null,
        platform,
        active: true,
        lastActiveAt: nowIso,
        ...buildCreateAuditFields(fbUser.uid),
      };
      await setDoc(doc(db, 'deviceTokens', tokenId), payload);
    }
  } catch (err) {
    console.warn('Device token registration warning:', err);
  }

  return { driver: matchedDriver, session: sessionPayload, blockReason: null };
}

export async function fetchDriverByIdForSimulation(driverId: string): Promise<DriverRecord | null> {
  const snap = await getDoc(doc(db, 'drivers', driverId));
  if (!snap.exists()) return null;
  const drv = snap.data() as DriverRecord;
  return drv.isDeleted ? null : drv;
}

export function listenForDeviceSessionTakeover(
  driverId: string,
  currentDeviceId: string,
  onRevoked: () => void
): Unsubscribe {
  const tokenId = `dt_${driverId}_${currentDeviceId}`.slice(0, 100);
  return onSnapshot(
    doc(db, 'deviceTokens', tokenId),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as DeviceTokenRecord;
      if (data.active === false) {
        onRevoked();
      }
    },
    (err) => {
      console.warn('Device token listener warning:', err);
    }
  );
}

export function evaluateDriverAppEligibility(
  driver: DriverRecord,
  documents: VendorDocumentRecord[]
): { allowed: boolean; primaryReason: string | null; allReasons: string[] } {
  const evalRes = evaluateDriverCompliance(driver, documents, getTodayIso());
  if (driver.status !== 'Active') {
    const reason =
      driver.status === 'Blocked'
        ? 'Account blocked by compliance/operations – contact your vendor.'
        : driver.status === 'Pending Compliance'
        ? 'Pending compliance verification – contact your vendor.'
        : 'Driver account is Inactive – contact your vendor.';
    return {
      allowed: false,
      primaryReason: reason,
      allReasons: [reason, ...evalRes.blockingReasons],
    };
  }

  if (driver.complianceStatus !== 'Compliant' || !evalRes.allocatable) {
    const todayIso = getTodayIso();
    if (driver.licenceExpiry && driver.licenceExpiry < todayIso) {
      return {
        allowed: false,
        primaryReason: 'Driving licence expired – contact your vendor.',
        allReasons: evalRes.blockingReasons,
      };
    }
    if (evalRes.expiredDocTypes.length > 0) {
      const label = evalRes.expiredDocTypes[0];
      return {
        allowed: false,
        primaryReason: `${label} expired – contact your vendor.`,
        allReasons: evalRes.blockingReasons,
      };
    }
    if (driver.policeVerificationStatus === 'Expired' || driver.policeVerificationStatus === 'Rejected') {
      return {
        allowed: false,
        primaryReason: `Police verification ${driver.policeVerificationStatus.toLowerCase()} – contact your vendor.`,
        allReasons: evalRes.blockingReasons,
      };
    }
    const fallback =
      evalRes.blockingReasons[0] ||
      `Driver compliance status is ${driver.complianceStatus} – contact your vendor.`;
    return {
      allowed: false,
      primaryReason: fallback,
      allReasons: evalRes.blockingReasons.length > 0 ? evalRes.blockingReasons : [fallback],
    };
  }

  return { allowed: true, primaryReason: null, allReasons: [] };
}

// ---------------------------------------------------------------------------
// REAL-TIME DATA LOADERS & OFFLINE SNAPSHOT CACHE
// ---------------------------------------------------------------------------
export function subscribeDriverTrips(
  driverId: string,
  onTrips: (trips: TripRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'trips'), where('driverId', '==', driverId), limit(120)),
    (snap) => {
      const rows = snap.docs
        .map((d) => d.data() as TripRecord)
        .filter((t) => !t.isDeleted)
        .sort((a, b) => {
          const dc = a.date.localeCompare(b.date);
          if (dc !== 0) return dc;
          return (a.shiftTime || '').localeCompare(b.shiftTime || '');
        });
      onTrips(rows);
    },
    (err) => {
      console.warn('Driver trips listener warning:', err);
      onError?.(err);
    }
  );
}

export function subscribeDriverCabStatus(
  vehicleId: string,
  onStatus: (cabStatus: CabStatusRecord | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'cabStatus', vehicleId),
    (snap) => {
      onStatus(snap.exists() ? (snap.data() as CabStatusRecord) : null);
    },
    (err) => {
      console.warn('Driver cabStatus listener warning:', err);
      onError?.(err);
    }
  );
}

export async function loadDriverSitesAndZones(): Promise<{
  sites: SiteRecord[];
  zones: ZoneRecord[];
}> {
  try {
    const [sitesSnap, zonesSnap] = await Promise.all([
      getDocs(query(collection(db, 'sites'), limit(200))),
      getDocs(query(collection(db, 'zones'), limit(200))),
    ]);
    return {
      sites: sitesSnap.docs.map((d) => d.data() as SiteRecord).filter((s) => !s.isDeleted),
      zones: zonesSnap.docs.map((d) => d.data() as ZoneRecord).filter((z) => !z.isDeleted),
    };
  } catch {
    return { sites: [], zones: [] };
  }
}

export function isStopDroppedOrTerminal(stop: RosterStop): boolean {
  if (stop.dropped) return true;
  const s = stop.boardingStatus;
  return s === 'Dropped' || s === 'No-show' || s === 'Cancelled';
}

export function checkTripStopsAllDropped(trip: TripRecord | null): {
  ready: boolean;
  pendingNames: string[];
} {
  if (!trip || ['Completed', 'Cancelled', 'No-show'].includes(trip.status)) {
    return { ready: true, pendingNames: [] };
  }
  const pendingNames = (trip.stops ?? [])
    .filter((stop) => !isStopDroppedOrTerminal(stop))
    .map((stop) => stop.employeeName);
  return { ready: pendingNames.length === 0, pendingNames };
}

export async function loadDriverDocuments(driverId: string): Promise<VendorDocumentRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'documents'),
        where('entityType', '==', 'driver'),
        where('entityId', '==', driverId),
        limit(60)
      )
    );
    return snap.docs
      .map((d) => d.data() as VendorDocumentRecord)
      .filter((d) => !d.isDeleted);
  } catch (err) {
    console.warn('loadDriverDocuments warning:', err);
    return [];
  }
}

export async function loadDriverVehicles(driver: DriverRecord): Promise<VehicleRecord[]> {
  const results = new Map<string, VehicleRecord>();
  try {
    const ownerSnap = await getDocs(
      query(
        collection(db, 'vehicles'),
        where('ownerVendorId', '==', driver.ownerVendorId),
        limit(100)
      )
    );
    ownerSnap.docs.forEach((d) => {
      const v = d.data() as VehicleRecord;
      if (!v.isDeleted) results.set(v.id, v);
    });

    if (driver.parentVendorId) {
      const parentSnap = await getDocs(
        query(
          collection(db, 'vehicles'),
          where('ownerVendorId', '==', driver.parentVendorId),
          limit(100)
        )
      );
      parentSnap.docs.forEach((d) => {
        const v = d.data() as VehicleRecord;
        if (!v.isDeleted) results.set(v.id, v);
      });
    }

    if (driver.defaultVehicleId && !results.has(driver.defaultVehicleId)) {
      const defSnap = await getDoc(doc(db, 'vehicles', driver.defaultVehicleId));
      if (defSnap.exists()) {
        const v = defSnap.data() as VehicleRecord;
        if (!v.isDeleted) results.set(v.id, v);
      }
    }
  } catch (err) {
    console.warn('loadDriverVehicles warning:', err);
  }
  return Array.from(results.values()).sort((a, b) => a.regNo.localeCompare(b.regNo));
}

export async function loadDriverDutyLogs(driverId: string): Promise<DriverDutyLogRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'driverDutyLogs'), where('driverId', '==', driverId), limit(60))
    );
    return snap.docs
      .map((d) => d.data() as DriverDutyLogRecord)
      .filter((l) => !l.isDeleted)
      .sort((a, b) => b.checkInAt.localeCompare(a.checkInAt));
  } catch (err) {
    console.warn('loadDriverDutyLogs warning:', err);
    return [];
  }
}

export async function loadDriverMasterLookups(trips: TripRecord[]): Promise<DriverMasterLookups> {
  const globalSettings = await fetchDriverAppSettings();
  const lookups: DriverMasterLookups = {
    clients: {},
    sites: {},
    shifts: {},
    vehicleTypes: {},
    rosterConfigs: {},
    globalSettings,
  };

  const clientIds = Array.from(new Set(trips.map((t) => t.clientId).filter(Boolean)));
  const siteIds = Array.from(new Set(trips.map((t) => t.siteId).filter(Boolean)));
  const shiftIds = Array.from(new Set(trips.map((t) => t.shiftId).filter(Boolean)));
  const vtIds = Array.from(new Set(trips.map((t) => t.vehicleTypeId).filter(Boolean)));

  await Promise.all([
    ...clientIds.map(async (id) => {
      try {
        const s = await getDoc(doc(db, 'clients', id));
        if (s.exists()) lookups.clients[id] = s.data() as ClientRecord;
      } catch {
        // ignore missing
      }
      try {
        const defaultCfg: RosterConfigRecord = {
          ...buildDefaultRosterConfig(id),
          isActive: true,
          isDeleted: false,
          createdBy: 'system',
          updatedBy: 'system',
          createdAt: null,
          updatedAt: null,
        };
        const rc = await getDoc(doc(db, 'rosterConfigs', id));
        if (rc.exists()) {
          lookups.rosterConfigs[id] = {
            ...defaultCfg,
            ...(rc.data() as Partial<RosterConfigRecord>),
          };
        } else {
          lookups.rosterConfigs[id] = defaultCfg;
        }
      } catch {
        lookups.rosterConfigs[id] = {
          ...buildDefaultRosterConfig(id),
          isActive: true,
          isDeleted: false,
          createdBy: 'system',
          updatedBy: 'system',
          createdAt: null,
          updatedAt: null,
        };
      }
    }),
    ...siteIds.map(async (id) => {
      try {
        const s = await getDoc(doc(db, 'sites', id));
        if (s.exists()) lookups.sites[id] = s.data() as SiteRecord;
      } catch {
        // ignore
      }
    }),
    ...shiftIds.map(async (id) => {
      try {
        const s = await getDoc(doc(db, 'shifts', id));
        if (s.exists()) lookups.shifts[id] = s.data() as ShiftRecord;
      } catch {
        // ignore
      }
    }),
    ...vtIds.map(async (id) => {
      try {
        const s = await getDoc(doc(db, 'vehicleTypes', id));
        if (s.exists()) lookups.vehicleTypes[id] = s.data() as VehicleTypeRecord;
      } catch {
        // ignore
      }
    }),
  ]);

  return lookups;
}

export function cacheDriverSnapshot(snapshot: CachedDriverSnapshot): void {
  try {
    const today = getTodayIso();
    const tomorrow = getTomorrowIso();
    const trimmedTrips = snapshot.trips.filter(
      (t) => t.date === today || t.date === tomorrow || t.status === 'In Progress'
    );
    const payload: CachedDriverSnapshot = {
      ...snapshot,
      trips: trimmedTrips.length > 0 ? trimmedTrips : snapshot.trips.slice(0, 25),
      cachedAt: new Date().toISOString(),
    };
    localStorage.setItem(`${DRIVER_CACHE_PREFIX}${snapshot.driverId}`, JSON.stringify(payload));
  } catch {
    // Quota overflow safely ignored
  }
}

export function readCachedDriverSnapshot(driverId: string): CachedDriverSnapshot | null {
  try {
    const raw = localStorage.getItem(`${DRIVER_CACHE_PREFIX}${driverId}`);
    if (!raw) return null;
    return JSON.parse(raw) as CachedDriverSnapshot;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// OFFLINE MUTATION QUEUE
// ---------------------------------------------------------------------------
export function readQueuedDriverMutations(driverId?: string): QueuedDriverMutation[] {
  try {
    const raw = localStorage.getItem(DRIVER_QUEUE_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as QueuedDriverMutation[];
    if (!Array.isArray(list)) return [];
    return driverId ? list.filter((m) => m.driverId === driverId) : list;
  } catch {
    return [];
  }
}

function writeQueuedDriverMutations(items: QueuedDriverMutation[]): void {
  try {
    localStorage.setItem(DRIVER_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export function enqueueDriverMutation(
  mutation: Omit<QueuedDriverMutation, 'id' | 'createdAt'>
): QueuedDriverMutation {
  const all = readQueuedDriverMutations();
  const next: QueuedDriverMutation = {
    ...mutation,
    id: makeDocId('qmut', mutation.kind),
    createdAt: new Date().toISOString(),
  };
  writeQueuedDriverMutations([...all, next]);
  return next;
}

// ---------------------------------------------------------------------------
// HELPER FOR APPENDED STATUS HISTORY & SUB-EVENTS
// ---------------------------------------------------------------------------
function appendTripHistory(
  existing: TripStatusHistoryEntry[] | undefined,
  status: TripRecord['status'],
  userId: string,
  userName: string,
  remark?: string
): TripStatusHistoryEntry[] {
  return [
    ...(existing ?? []),
    {
      status,
      timestamp: new Date().toISOString(),
      userId,
      userName,
      ...(remark ? { remark: remark.slice(0, 240) } : {}),
    },
  ].slice(-50);
}

function appendTripDriverEvent(
  existing: TripDriverEvent[] | undefined,
  event: Omit<TripDriverEvent, 'id' | 'timestamp'> & { timestamp?: string }
): TripDriverEvent[] {
  return [
    ...(existing ?? []),
    {
      id: makeDocId('de', event.type),
      type: event.type,
      label: event.label,
      timestamp: event.timestamp || new Date().toISOString(),
      ...(typeof event.lat === 'number' ? { lat: event.lat } : {}),
      ...(typeof event.lng === 'number' ? { lng: event.lng } : {}),
      ...(event.note ? { note: event.note.slice(0, 240) } : {}),
    },
  ].slice(-60);
}

async function writeTripSubEvent(params: {
  tripId: string;
  driverId: string;
  actorUid: string;
  type: TripSubEventRecord['type'];
  label: string;
  stopSequence?: number | null;
  employeeDocId?: string | null;
  employeeName?: string | null;
  lat?: number | null;
  lng?: number | null;
  note?: string | null;
  photoUrl?: string | null;
}): Promise<void> {
  const id = makeDocId('tevt', params.type);
  const docData: TripSubEventRecord = {
    id,
    tripId: params.tripId,
    driverId: params.driverId,
    type: params.type,
    label: params.label.slice(0, 140),
    stopSequence: params.stopSequence ?? null,
    employeeDocId: params.employeeDocId ?? null,
    employeeName: params.employeeName ?? null,
    lat: params.lat ?? null,
    lng: params.lng ?? null,
    note: params.note ? params.note.slice(0, 300) : null,
    photoUrl: params.photoUrl ?? null,
    actorUid: params.actorUid,
    timestamp: new Date().toISOString(),
    createdAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'trips', params.tripId, 'events', id), docData);
}

async function createDriverOperationalAlert(params: {
  actorUid: string;
  clientId?: string | null;
  vendorId?: string | null;
  subVendorId?: string | null;
  tripId?: string | null;
  rosterId?: string | null;
  category: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  message: string;
}): Promise<void> {
  const id = makeDocId('alt', params.category);
  await setDoc(doc(db, 'alerts', id), {
    id,
    clientId: params.clientId ?? null,
    vendorId: params.vendorId ?? null,
    subVendorId: params.subVendorId ?? null,
    tripId: params.tripId ?? null,
    rosterId: params.rosterId ?? null,
    category: params.category.slice(0, 64),
    severity: params.severity,
    message: params.message.slice(0, 380),
    status: 'Open',
    ...buildCreateAuditFields(params.actorUid),
  });
}

// ---------------------------------------------------------------------------
// DUTY CHECK-IN / COMPLETE / OFF-DUTY
// ---------------------------------------------------------------------------
export async function executeStartDuty(params: {
  actorUid: string;
  driver: DriverRecord;
  vehicle: VehicleRecord;
  driverSlot?: 'first' | 'second';
  startOdometer?: number | null;
  startOdometerPhotoDataUrl?: string | null;
  lat?: number | null;
  lng?: number | null;
  checkInLocationText?: string | null;
  notes?: string | null;
}): Promise<DriverDutyLogRecord> {
  const {
    actorUid,
    driver,
    vehicle,
    driverSlot = 'first',
    startOdometer,
    startOdometerPhotoDataUrl,
    lat,
    lng,
    checkInLocationText,
    notes,
  } = params;
  const nowIso = new Date().toISOString();
  const todayIso = getTodayIso();
  const logId = makeDocId('dlog', driver.id);

  let photoUrl: string | null = null;
  if (startOdometerPhotoDataUrl) {
    photoUrl = await uploadDataUrlToStorage(
      `drivers/${driver.id}/duty_${logId}_start_odo.jpg`,
      startOdometerPhotoDataUrl
    );
  }

  const logDocBase = {
    id: logId,
    driverId: driver.id,
    driverName: driver.name,
    driverPhone: driver.phone || null,
    driverSlot,
    driverSlotLabel: driverSlot === 'second' ? '2nd Driver' : '1st Driver',
    vehicleId: vehicle.id,
    vehicleRegNo: vehicle.regNo,
    ownerVendorId: driver.ownerVendorId,
    parentVendorId: driver.parentVendorId ?? null,
    dutyDate: todayIso,
    status: 'ON_DUTY' as const,
    checkInAt: nowIso,
    dutyCompletedAt: null,
    checkOutAt: null,
    totalDutyMinutes: null,
    startOdometer: typeof startOdometer === 'number' ? startOdometer : null,
    startOdometerPhotoUrl: photoUrl,
    endOdometer: null,
    endOdometerPhotoUrl: null,
    checkInLat: typeof lat === 'number' ? lat : null,
    checkInLng: typeof lng === 'number' ? lng : null,
    checkInLocationText: checkInLocationText ?? null,
    notes: notes ?? null,
  };

  await setDoc(doc(db, 'driverDutyLogs', logId), {
    ...logDocBase,
    ...buildCreateAuditFields(actorUid),
  });

  const logDoc: DriverDutyLogRecord = {
    ...logDocBase,
    isActive: true,
    isDeleted: false,
    createdBy: actorUid,
    updatedBy: actorUid,
    createdAt: null,
    updatedAt: null,
  };

  await updateDoc(doc(db, 'drivers', driver.id), {
    currentDutyVehicleId: vehicle.id,
    currentDutyDate: todayIso,
    ...buildUpdateAuditFields(actorUid),
  });

  await updateDoc(doc(db, 'vehicles', vehicle.id), {
    currentDutyDriverId: driver.id,
    currentDutyDate: todayIso,
    currentDutyCheckInAt: nowIso,
    ...(typeof lat === 'number' && typeof lng === 'number'
      ? {
          lastPhoneLocation: {
            lat,
            lng,
            updatedAt: nowIso,
          },
        }
      : {}),
    ...buildUpdateAuditFields(actorUid),
  });

  const mappingId = makeDocId('dvm', `${driver.id}_${todayIso}`);
  await setDoc(doc(db, 'driverVehicleMappings', mappingId), {
    id: mappingId,
    vehicleId: vehicle.id,
    regNo: vehicle.regNo,
    driverId: driver.id,
    driverName: driver.name,
    ownerVendorId: driver.ownerVendorId,
    parentVendorId: driver.parentVendorId ?? null,
    mappingType: 'DAILY_DUTY_CHECKIN',
    dutyDate: todayIso,
    assignedFrom: nowIso,
    assignedTo: null,
    isCurrent: true,
    locationSource: 'DRIVER_PHONE',
    notes: `Driver duty check-in${typeof startOdometer === 'number' ? ` (Odo ${startOdometer})` : ''}`,
    ...buildCreateAuditFields(actorUid),
  });

  await upsertCabStatusSnapshot({
    vehicle,
    status: 'FREE',
    driverId: driver.id,
    driverName: driver.name,
    driverPhone: driver.phone,
    tripId: null,
    tripCode: null,
    lat: typeof lat === 'number' ? lat : null,
    lng: typeof lng === 'number' ? lng : null,
    freeSince: nowIso,
    freeSinceMs: Date.now(),
    dutyStartAt: nowIso,
    dutyDate: todayIso,
    dutyLogId: logId,
    supervisorDirective: 'NONE',
    supervisorDirectiveNote: null,
    actorUid,
  });

  await writeAuditLog({
    userId: actorUid,
    action: 'DRIVER_DUTY_STARTED',
    entity: 'driverDutyLogs',
    entityId: logId,
    after: { driverId: driver.id, vehicleId: vehicle.id, vehicleRegNo: vehicle.regNo },
  });

  return logDoc;
}

export async function executeCompleteDutyCycle(params: {
  actorUid: string;
  dutyLog: DriverDutyLogRecord;
  driver?: DriverRecord;
  vehicle?: VehicleRecord | null;
  activeTrip?: TripRecord | null;
  sites?: SiteRecord[];
  zones?: ZoneRecord[];
  lat?: number | null;
  lng?: number | null;
  capturedAtIso?: string;
}): Promise<{ dutyLog: DriverDutyLogRecord; cabAddress: string | null }> {
  const capturedAtIso = params.capturedAtIso || new Date().toISOString();
  if (params.driver && params.vehicle) {
    const res = await executeDriverDutyComplete({
      actorUid: params.actorUid,
      driver: params.driver,
      vehicle: params.vehicle,
      dutyLog: params.dutyLog,
      activeTrip: params.activeTrip ?? null,
      sites: params.sites ?? [],
      zones: params.zones ?? [],
      lat: params.lat ?? null,
      lng: params.lng ?? null,
      capturedAtIso,
      dutyDate: params.dutyLog.dutyDate || getTodayIso(),
    });
    return {
      dutyLog: {
        ...params.dutyLog,
        status: 'DUTY_COMPLETE',
        dutyCompletedAt: capturedAtIso,
      },
      cabAddress: res.cabAddress,
    };
  }

  await updateDoc(doc(db, 'driverDutyLogs', params.dutyLog.id), {
    status: 'DUTY_COMPLETE',
    dutyCompletedAt: capturedAtIso,
    ...buildUpdateAuditFields(params.actorUid),
  });
  return {
    dutyLog: {
      ...params.dutyLog,
      status: 'DUTY_COMPLETE',
      dutyCompletedAt: capturedAtIso,
    },
    cabAddress: null,
  };
}

export async function executeEndDuty(params: {
  actorUid: string;
  driver: DriverRecord;
  dutyLog: DriverDutyLogRecord;
  vehicle?: VehicleRecord | null;
  endOdometer?: number | null;
  endOdometerPhotoDataUrl?: string | null;
  lat?: number | null;
  lng?: number | null;
  checkOutLocationText?: string | null;
  concludedReason?: string | null;
}): Promise<DriverDutyLogRecord> {
  const {
    actorUid,
    driver,
    dutyLog,
    vehicle = null,
    endOdometer,
    endOdometerPhotoDataUrl,
    lat = null,
    lng = null,
    checkOutLocationText = null,
    concludedReason = null,
  } = params;
  const nowIso = new Date().toISOString();
  const totalDutyMinutes = Math.max(
    1,
    Math.round((Date.now() - new Date(dutyLog.checkInAt).getTime()) / 60000)
  );

  let photoUrl: string | null = null;
  if (endOdometerPhotoDataUrl) {
    photoUrl = await uploadDataUrlToStorage(
      `drivers/${driver.id}/duty_${dutyLog.id}_end_odo.jpg`,
      endOdometerPhotoDataUrl
    );
  }

  await executeDriverGoOffDuty({
    actorUid,
    driver,
    vehicle:
      vehicle ??
      (dutyLog.vehicleId
        ? {
            id: dutyLog.vehicleId,
            regNo: dutyLog.vehicleRegNo,
            vehicleTypeId: '',
            seatingCapacity: 4,
            ownerVendorId: dutyLog.ownerVendorId,
            parentVendorId: dutyLog.parentVendorId ?? null,
            assignedClientIds: [],
          } as unknown as VehicleRecord
        : null),
    dutyLog,
    lat,
    lng,
    endOdometer: typeof endOdometer === 'number' ? endOdometer : null,
    endOdometerPhotoUrl: photoUrl,
    checkOutLocationText,
    concludedReason,
  });

  return {
    ...dutyLog,
    status: 'OFF_DUTY',
    checkOutAt: nowIso,
    totalDutyMinutes,
    endOdometer: typeof endOdometer === 'number' ? endOdometer : null,
    endOdometerPhotoUrl: photoUrl,
    checkOutLat: lat,
    checkOutLng: lng,
    checkOutLocationText,
    concludedReason,
  };
}

// ---------------------------------------------------------------------------
// TRIP ACCEPT / REJECT & SLA ESCALATION
// ---------------------------------------------------------------------------
export async function executeAcceptTrip(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const { actorUid, driver, trip, lat, lng } = params;
  const nowIso = new Date().toISOString();
  const nextStatus =
    trip.status === 'Planned' ||
    trip.status === 'Vendor Assigned' ||
    trip.status === 'Sub-vendor Assigned' ||
    trip.status === 'Vehicle & Driver Assigned'
      ? 'Dispatched'
      : trip.status;

  await updateDoc(doc(db, 'trips', trip.id), {
    status: nextStatus,
    dispatchStatus: 'PUSHED_TO_DRIVER',
    driverAppStatus: 'ON_DUTY',
    driverAcceptedAt: nowIso,
    driverRejectedAt: null,
    driverRejectedReason: null,
    driverEvents: appendTripDriverEvent(trip.driverEvents, {
      type: 'ACCEPT_TRIP',
      label: `Trip accepted by ${driver.name}`,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
    }),
    statusHistory: appendTripHistory(
      trip.statusHistory,
      nextStatus,
      actorUid,
      driver.name,
      'Driver accepted trip on mobile app'
    ),
    ...buildUpdateAuditFields(actorUid),
  });

  await writeTripSubEvent({
    tripId: trip.id,
    driverId: driver.id,
    actorUid,
    type: 'ACCEPT_TRIP',
    label: `Trip accepted by ${driver.name}`,
    lat,
    lng,
  });
}

export async function executeRejectTrip(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
  reason: string;
  vehicle?: VehicleRecord | null;
  dutyLog?: DriverDutyLogRecord | null;
  sites?: SiteRecord[];
  zones?: ZoneRecord[];
}): Promise<void> {
  const { actorUid, driver, trip, reason, vehicle = null, dutyLog = null, sites = [], zones = [] } =
    params;
  const cleanReason = reason.trim().slice(0, 280);

  await handleTripRejectedOrExpiredToFreeCab({
    actorUid,
    trip,
    driver,
    vehicle,
    dutyLog,
    sites,
    zones,
    reason: cleanReason,
  });

  await createDriverOperationalAlert({
    actorUid,
    clientId: trip.clientId,
    vendorId: trip.vendorId,
    subVendorId: trip.subVendorId,
    tripId: trip.id,
    rosterId: trip.rosterId,
    category: 'DRIVER_REJECTED_TRIP',
    severity: 'HIGH',
    message: `Driver ${driver.name} rejected ${trip.routeCode || trip.routeId} (${trip.date}): ${cleanReason}`,
  });
}

export async function escalateAcceptTimeoutAlert(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
}): Promise<void> {
  const { actorUid, driver, trip } = params;
  await createDriverOperationalAlert({
    actorUid,
    clientId: trip.clientId,
    vendorId: trip.vendorId,
    subVendorId: trip.subVendorId,
    tripId: trip.id,
    rosterId: trip.rosterId,
    category: 'DRIVER_ACCEPT_TIMEOUT',
    severity: 'HIGH',
    message: `Driver ${driver.name} did not accept ${trip.routeCode || trip.routeId} (${trip.date}) before deadline.`,
  });
}

// ---------------------------------------------------------------------------
// TRIP EXECUTION: START TRIP, STOPS, REACHED DROP, COMPLETE TRIP
// ---------------------------------------------------------------------------
export async function executeStartTrip(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
  checklist: DriverChecklistState;
  startOdometer: number | null;
  startOdometerPhotoDataUrl?: string | null;
  guardBoarded?: boolean;
  guardNotBoardedNote?: string;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const {
    actorUid,
    driver,
    trip,
    checklist,
    startOdometer,
    startOdometerPhotoDataUrl,
    guardBoarded,
    guardNotBoardedNote,
    lat,
    lng,
  } = params;
  const nowIso = new Date().toISOString();
  const actualStartTime = formatHHmmNow();

  let startOdoPhotoUrl = trip.startOdometerPhotoUrl ?? null;
  if (startOdometerPhotoDataUrl) {
    startOdoPhotoUrl = await uploadDataUrlToStorage(
      `trips/${trip.id}/start_odometer_${Date.now()}.jpg`,
      startOdometerPhotoDataUrl
    );
  }

  let nextGuard = trip.guard ?? null;
  let escortVerified = Boolean(trip.escortVerified);
  if (trip.guard?.required || trip.escortNeeded) {
    const baseGuard = trip.guard ?? {
      required: true,
      guardId: trip.guardId ?? null,
      guardName: null,
      guardPhone: null,
      suppliedBy: null,
      pickupPoint: trip.stops[0]?.address || 'First stop',
      pickupTime: trip.shiftTime || actualStartTime,
      assignmentMode: (trip.guardId ? 'NAMED_GUARD' : 'VENDOR_TO_ASSIGN') as 'NAMED_GUARD' | 'VENDOR_TO_ASSIGN',
      status: 'Assigned' as const,
      boarded: false,
      chargeable: true,
    };
    if (guardBoarded) {
      escortVerified = true;
      nextGuard = {
        ...baseGuard,
        boarded: true,
        status: 'Boarded',
        boardedAt: nowIso,
      };
    } else {
      escortVerified = false;
      nextGuard = {
        ...baseGuard,
        boarded: false,
        status: 'Not Boarded',
        notBoardedReason: guardNotBoardedNote || 'Driver reported Guard not at pickup point',
        remark: guardNotBoardedNote || 'Driver reported Guard not at pickup point',
      };
    }
  }

  await updateDoc(doc(db, 'trips', trip.id), {
    status: 'In Progress',
    dispatchStatus: 'ACTIVE',
    driverAppStatus: 'IN_PROGRESS',
    startedAt: nowIso,
    startedBy: actorUid,
    actualStartTime,
    driverChecklist: checklist,
    startOdometer: typeof startOdometer === 'number' ? startOdometer : null,
    startOdometerPhotoUrl: startOdoPhotoUrl,
    guard: nextGuard,
    escortVerified,
    driverEvents: appendTripDriverEvent(trip.driverEvents, {
      type: 'START_TRIP',
      label: `Trip started${typeof startOdometer === 'number' ? ` (Odo ${startOdometer} km)` : ''}`,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
      note: trip.guard?.required
        ? guardBoarded
          ? 'Guard boarded confirmed'
          : 'Guard not boarded flagged'
        : undefined,
    }),
    statusHistory: appendTripHistory(
      trip.statusHistory,
      'In Progress',
      actorUid,
      driver.name,
      `Started trip from Driver App${typeof startOdometer === 'number' ? ` at ${startOdometer} km` : ''}`
    ),
    ...(typeof lat === 'number' && typeof lng === 'number'
      ? { liveLocation: { lat, lng, updatedAt: nowIso } }
      : {}),
    ...buildUpdateAuditFields(actorUid),
  });

  await writeTripSubEvent({
    tripId: trip.id,
    driverId: driver.id,
    actorUid,
    type: 'START_TRIP',
    label: `Trip started by ${driver.name}`,
    lat,
    lng,
    photoUrl: startOdoPhotoUrl,
    note: typeof startOdometer === 'number' ? `Odometer: ${startOdometer}` : null,
  });

  if (trip.vehicleId) {
    try {
      await closeActiveFreeCabEventsForVehicle({
        vehicleId: trip.vehicleId,
        actorUid,
        actorName: driver.name,
        resolutionAction: 'ALLOCATED',
        allocatedTripId: trip.id,
        allocatedTripCode: trip.routeCode ?? trip.id,
      });
      await upsertCabStatusSnapshot({
        vehicle: {
          id: trip.vehicleId,
          regNo: trip.vehicleRegNo || 'CAB',
          vehicleTypeId: trip.vehicleTypeId,
          seatingCapacity: trip.seatsUsed || 4,
          ownerVendorId: trip.subVendorId ?? trip.vendorId ?? driver.ownerVendorId,
          parentVendorId: trip.subVendorId ? trip.vendorId ?? null : driver.parentVendorId ?? null,
          assignedClientIds: [trip.clientId],
        },
        status: 'ON_TRIP',
        driverId: driver.id,
        driverName: driver.name,
        driverPhone: driver.phone,
        tripId: trip.id,
        tripCode: trip.routeCode ?? trip.id,
        clientId: trip.clientId,
        clientIds: [trip.clientId],
        lat: typeof lat === 'number' ? lat : undefined,
        lng: typeof lng === 'number' ? lng : undefined,
        freeSince: null,
        freeSinceMs: null,
        supervisorDirective: 'NONE',
        supervisorDirectiveNote: null,
        actorUid,
      });
    } catch {
      // Non-blocking cabStatus sync
    }
  }

  if ((trip.guard?.required || trip.escortNeeded) && !guardBoarded) {
    await createDriverOperationalAlert({
      actorUid,
      clientId: trip.clientId,
      vendorId: trip.vendorId,
      subVendorId: trip.subVendorId,
      tripId: trip.id,
      rosterId: trip.rosterId,
      category: 'GUARD_NOT_BOARDED',
      severity: 'HIGH',
      message: `Driver ${driver.name} reported Guard NOT boarded on ${trip.routeCode || trip.routeId} (${trip.date}).`,
    });
  }
}

export async function executeStopArrival(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
  stopSequence: number;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const { actorUid, driver, trip, stopSequence, lat, lng } = params;
  const nowIso = new Date().toISOString();
  const targetStop = trip.stops.find((s) => s.sequence === stopSequence);
  const nextStops = trip.stops.map((s) =>
    s.sequence === stopSequence
      ? {
          ...s,
          waitingStartedAt: s.waitingStartedAt || nowIso,
        }
      : s
  );

  await updateDoc(doc(db, 'trips', trip.id), {
    stops: nextStops,
    driverAppStatus: 'AT_STOP',
    driverEvents: appendTripDriverEvent(trip.driverEvents, {
      type: 'ARRIVED_STOP',
      label: `Arrived Stop #${stopSequence} (${targetStop?.employeeName || 'Employee'})`,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
    }),
    ...buildUpdateAuditFields(actorUid),
  });

  await writeTripSubEvent({
    tripId: trip.id,
    driverId: driver.id,
    actorUid,
    type: 'ARRIVED_STOP',
    label: `Arrived at Stop #${stopSequence}`,
    stopSequence,
    employeeDocId: targetStop?.employeeDocId ?? null,
    employeeName: targetStop?.employeeName ?? null,
    lat,
    lng,
  });
}

export async function executeStopCallAttempt(params: {
  actorUid: string;
  trip: TripRecord;
  stopSequence: number;
}): Promise<void> {
  const { actorUid, trip, stopSequence } = params;
  const nowIso = new Date().toISOString();
  const nextStops = trip.stops.map((s) =>
    s.sequence === stopSequence
      ? {
          ...s,
          callAttemptCount: (s.callAttemptCount ?? 0) + 1,
          lastCalledAt: nowIso,
        }
      : s
  );
  await updateDoc(doc(db, 'trips', trip.id), {
    stops: nextStops,
    ...buildUpdateAuditFields(actorUid),
  });
}

export async function executeStopBoarded(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
  stopSequence: number;
  otpVerified?: boolean;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const { actorUid, driver, trip, stopSequence, otpVerified, lat, lng } = params;
  const actualTime = formatHHmmNow();
  const targetStop = trip.stops.find((s) => s.sequence === stopSequence);

  const nextStops: RosterStop[] = trip.stops.map((s) => {
    if (s.sequence !== stopSequence) return s;
    const delayMin = computeDelayMinutes(s.plannedTime, actualTime);
    return {
      ...s,
      boardingStatus: 'Boarded',
      actualTime,
      delayMin,
      otpVerified: otpVerified ?? s.otpVerified,
    };
  });

  const anyDelayed = nextStops.some((s) => (s.delayMin ?? 0) > 10);

  await updateDoc(doc(db, 'trips', trip.id), {
    stops: nextStops,
    onTime: !anyDelayed,
    driverAppStatus: 'IN_PROGRESS',
    driverEvents: appendTripDriverEvent(trip.driverEvents, {
      type: 'BOARDED_STOP',
      label: `Boarded #${stopSequence} ${targetStop?.employeeName || ''} @ ${actualTime}`,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
    }),
    ...buildUpdateAuditFields(actorUid),
  });

  await writeTripSubEvent({
    tripId: trip.id,
    driverId: driver.id,
    actorUid,
    type: 'BOARDED_STOP',
    label: `${targetStop?.employeeName || 'Employee'} boarded`,
    stopSequence,
    employeeDocId: targetStop?.employeeDocId ?? null,
    employeeName: targetStop?.employeeName ?? null,
    lat,
    lng,
  });
}

export async function executeStopNoShow(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
  stopSequence: number;
  reason: string;
  photoDataUrl?: string | null;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const { actorUid, driver, trip, stopSequence, reason, photoDataUrl, lat, lng } = params;
  const targetStop = trip.stops.find((s) => s.sequence === stopSequence);
  const actualTime = formatHHmmNow();

  let noShowPhotoUrl: string | null = null;
  if (photoDataUrl) {
    noShowPhotoUrl = await uploadDataUrlToStorage(
      `trips/${trip.id}/noshow_stop_${stopSequence}_${Date.now()}.jpg`,
      photoDataUrl
    );
  }

  const nextStops: RosterStop[] = trip.stops.map((s) =>
    s.sequence === stopSequence
      ? {
          ...s,
          boardingStatus: 'No-show',
          actualTime,
          boardingRemark: reason.slice(0, 200),
          noShowPhotoUrl,
        }
      : s
  );

  const allNoShow = nextStops.length > 0 && nextStops.every((s) => s.boardingStatus === 'No-show');

  await updateDoc(doc(db, 'trips', trip.id), {
    stops: nextStops,
    noShow: allNoShow,
    driverAppStatus: 'IN_PROGRESS',
    driverEvents: appendTripDriverEvent(trip.driverEvents, {
      type: 'NO_SHOW_STOP',
      label: `No-show #${stopSequence} ${targetStop?.employeeName || ''}: ${reason.slice(0, 60)}`,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
    }),
    ...buildUpdateAuditFields(actorUid),
  });

  await writeTripSubEvent({
    tripId: trip.id,
    driverId: driver.id,
    actorUid,
    type: 'NO_SHOW_STOP',
    label: `No-show: ${targetStop?.employeeName || 'Employee'}`,
    stopSequence,
    employeeDocId: targetStop?.employeeDocId ?? null,
    employeeName: targetStop?.employeeName ?? null,
    note: reason,
    photoUrl: noShowPhotoUrl,
    lat,
    lng,
  });
}

export async function executeStopDropped(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
  stopSequence: number;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const { actorUid, driver, trip, stopSequence, lat, lng } = params;
  const nowIso = new Date().toISOString();
  const actualTime = formatHHmmNow();
  const targetStop = trip.stops.find((s) => s.sequence === stopSequence);

  const nextStops: RosterStop[] = trip.stops.map((s) =>
    s.sequence === stopSequence
      ? {
          ...s,
          boardingStatus: 'Dropped',
          dropped: true,
          droppedAt: nowIso,
          actualTime: s.actualTime || actualTime,
        }
      : s
  );

  await updateDoc(doc(db, 'trips', trip.id), {
    stops: nextStops,
    driverAppStatus: 'IN_PROGRESS',
    driverEvents: appendTripDriverEvent(trip.driverEvents, {
      type: 'REACHED_DROP',
      label: `Dropped #${stopSequence} ${targetStop?.employeeName || ''} @ ${actualTime}`,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
    }),
    ...buildUpdateAuditFields(actorUid),
  });

  await writeTripSubEvent({
    tripId: trip.id,
    driverId: driver.id,
    actorUid,
    type: 'REACHED_DROP',
    label: `Dropped ${targetStop?.employeeName || 'Employee'}`,
    stopSequence,
    employeeDocId: targetStop?.employeeDocId ?? null,
    employeeName: targetStop?.employeeName ?? null,
    lat,
    lng,
  });
}

export async function executeReachedDrop(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const { actorUid, driver, trip, lat, lng } = params;
  const nowIso = new Date().toISOString();
  const nextStops: RosterStop[] = trip.stops.map((s) => {
    if (s.boardingStatus === 'Boarded' && !s.dropped) {
      return {
        ...s,
        boardingStatus: 'Dropped',
        dropped: true,
        droppedAt: nowIso,
      };
    }
    return s;
  });

  await updateDoc(doc(db, 'trips', trip.id), {
    stops: nextStops,
    driverAppStatus: 'EN_ROUTE',
    driverEvents: appendTripDriverEvent(trip.driverEvents, {
      type: 'REACHED_DROP',
      label: `Reached ${trip.direction === 'PICKUP' ? 'Office Site' : 'Final Drop Point'} @ ${formatHHmmNow()}`,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
    }),
    ...buildUpdateAuditFields(actorUid),
  });

  await writeTripSubEvent({
    tripId: trip.id,
    driverId: driver.id,
    actorUid,
    type: 'REACHED_DROP',
    label: 'Reached drop destination & dropped boarded employees',
    lat,
    lng,
  });
}

export async function executeCompleteTrip(params: {
  actorUid: string;
  driver: DriverRecord;
  trip: TripRecord;
  endOdometer: number | null;
  tollAmount: number;
  parkingAmount: number;
  notes?: string;
  endOdometerPhotoDataUrl?: string | null;
  tollReceiptPhotoDataUrl?: string | null;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const {
    actorUid,
    driver,
    trip,
    endOdometer,
    tollAmount,
    parkingAmount,
    notes,
    endOdometerPhotoDataUrl,
    tollReceiptPhotoDataUrl,
    lat,
    lng,
  } = params;
  const nowIso = new Date().toISOString();
  const actualEndTime = formatHHmmNow();

  let endOdometerPhotoUrl = trip.endOdometerPhotoUrl ?? null;
  if (endOdometerPhotoDataUrl) {
    endOdometerPhotoUrl = await uploadDataUrlToStorage(
      `trips/${trip.id}/end_odometer_${Date.now()}.jpg`,
      endOdometerPhotoDataUrl
    );
  }

  let tollReceiptPhotoUrl = trip.tollReceiptPhotoUrl ?? null;
  if (tollReceiptPhotoDataUrl) {
    tollReceiptPhotoUrl = await uploadDataUrlToStorage(
      `trips/${trip.id}/toll_receipt_${Date.now()}.jpg`,
      tollReceiptPhotoDataUrl
    );
  }

  const startOdo = typeof trip.startOdometer === 'number' ? trip.startOdometer : null;
  const computedKm =
    startOdo !== null && typeof endOdometer === 'number' && endOdometer >= startOdo
      ? Number((endOdometer - startOdo).toFixed(1))
      : Number(trip.actualKm ?? trip.totalKm ?? 0);

  const computedDurationMin = trip.startedAt
    ? Math.max(1, Math.round((Date.now() - new Date(trip.startedAt).getTime()) / 60000))
    : Number(trip.totalDurationMin ?? 0);

  await clearLiveLocationActiveTrip({ actorUid, trip });

  await updateDoc(doc(db, 'trips', trip.id), {
    status: 'Completed',
    dispatchStatus: 'COMPLETED',
    driverAppStatus: 'COMPLETED',
    completedAt: nowIso,
    actualEndTime,
    endOdometer: typeof endOdometer === 'number' ? endOdometer : null,
    endOdometerPhotoUrl,
    tollReceiptPhotoUrl,
    actualKm: computedKm,
    actualDurationMin: computedDurationMin,
    closure: {
      actualKm: computedKm,
      actualDurationMin: computedDurationMin,
      tollAmount: Number(tollAmount || 0),
      parkingAmount: Number(parkingAmount || 0),
      waitingMinutes: trip.closure?.waitingMinutes ?? 0,
      penaltyAmount: trip.closure?.penaltyAmount ?? 0,
      penaltyReason: trip.closure?.penaltyReason ?? null,
      closureNotes: notes ? notes.slice(0, 300) : 'Completed from Driver App',
      submittedBy: actorUid,
      submittedAt: nowIso,
      closureStatus: 'Pending Approval',
    },
    driverEvents: appendTripDriverEvent(trip.driverEvents, {
      type: 'COMPLETE_TRIP',
      label: `Trip completed (${computedKm} km, Toll ₹${Number(tollAmount || 0)}, Park ₹${Number(
        parkingAmount || 0
      )})`,
      lat: lat ?? undefined,
      lng: lng ?? undefined,
    }),
    statusHistory: appendTripHistory(
      trip.statusHistory,
      'Completed',
      actorUid,
      driver.name,
      `Trip completed via Driver App (${computedKm} km)`
    ),
    ...buildUpdateAuditFields(actorUid),
  });

  await writeTripSubEvent({
    tripId: trip.id,
    driverId: driver.id,
    actorUid,
    type: 'COMPLETE_TRIP',
    label: `Trip completed (${computedKm} km)`,
    lat,
    lng,
    photoUrl: endOdometerPhotoUrl || tollReceiptPhotoUrl,
    note: notes || null,
  });
}

// ---------------------------------------------------------------------------
// LIVE GPS, SOS, ISSUE REPORT & DOCUMENT RENEWAL
// ---------------------------------------------------------------------------
export async function pushDriverLiveGps(params: {
  actorUid: string;
  driver: DriverRecord;
  tripId?: string | null;
  vehicleId?: string | null;
  lat: number;
  lng: number;
  speedKmph?: number;
  heading?: number;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  if (params.tripId) {
    try {
      await updateDoc(doc(db, 'trips', params.tripId), {
        liveLocation: {
          lat: params.lat,
          lng: params.lng,
          ...(typeof params.speedKmph === 'number' ? { speedKmph: params.speedKmph } : {}),
          ...(typeof params.heading === 'number' ? { heading: params.heading } : {}),
          updatedAt: nowIso,
        },
        ...buildUpdateAuditFields(params.actorUid),
      });
    } catch {
      // Ignore transient offline GPS errors
    }
  }
  if (params.vehicleId) {
    try {
      await updateDoc(doc(db, 'vehicles', params.vehicleId), {
        lastPhoneLocation: {
          lat: params.lat,
          lng: params.lng,
          updatedAt: nowIso,
        },
        ...buildUpdateAuditFields(params.actorUid),
      });
    } catch {
      // Ignore transient offline GPS errors
    }
    try {
      await setDoc(
        doc(db, 'cabStatus', params.vehicleId),
        {
          lat: params.lat,
          lng: params.lng,
          lastUpdated: nowIso,
          lastUpdatedMs: Date.now(),
          updatedBy: params.actorUid,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // Ignore if cabStatus doc not yet initialized
    }
  }
}

export async function executeTriggerSos(params: {
  actorUid: string;
  driver: DriverRecord;
  trip?: TripRecord | null;
  lat?: number | null;
  lng?: number | null;
  note?: string;
}): Promise<void> {
  const { actorUid, driver, trip, lat, lng, note } = params;
  const nowIso = new Date().toISOString();
  const coordsLabel =
    typeof lat === 'number' && typeof lng === 'number'
      ? ` @ ${lat.toFixed(5)}, ${lng.toFixed(5)}`
      : '';

  await createDriverOperationalAlert({
    actorUid,
    clientId: trip?.clientId ?? null,
    vendorId: trip?.vendorId ?? driver.ownerVendorId,
    subVendorId: trip?.subVendorId ?? driver.parentVendorId ?? null,
    tripId: trip?.id ?? null,
    rosterId: trip?.rosterId ?? null,
    category: 'SOS_EMERGENCY',
    severity: 'CRITICAL',
    message: `SOS EMERGENCY from Driver ${driver.name} (${driver.phone})${
      trip ? ` on ${trip.routeCode || trip.routeId}` : ''
    }${coordsLabel}${note ? ` — ${note}` : ''}`,
  });

  if (trip) {
    await updateDoc(doc(db, 'trips', trip.id), {
      ...(typeof lat === 'number' && typeof lng === 'number'
        ? { liveLocation: { lat, lng, updatedAt: nowIso } }
        : {}),
      driverEvents: appendTripDriverEvent(trip.driverEvents, {
        type: 'SOS',
        label: `SOS triggered by ${driver.name}${coordsLabel}`,
        lat: lat ?? undefined,
        lng: lng ?? undefined,
        note: note || undefined,
      }),
      ...buildUpdateAuditFields(actorUid),
    });

    await writeTripSubEvent({
      tripId: trip.id,
      driverId: driver.id,
      actorUid,
      type: 'SOS',
      label: 'Driver pressed SOS emergency button',
      lat,
      lng,
      note: note || null,
    });
  }

  const activeVehId = trip?.vehicleId ?? driver.currentDutyVehicleId;
  if (activeVehId) {
    try {
      await setDoc(
        doc(db, 'cabStatus', activeVehId),
        {
          status: 'SOS',
          ...(typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : {}),
          lastUpdated: nowIso,
          lastUpdatedMs: Date.now(),
          updatedBy: actorUid,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // Non-blocking SOS cabStatus sync
    }
  }
}

export async function executeSubmitDriverIssue(params: {
  actorUid: string;
  driver: DriverRecord;
  trip?: TripRecord | null;
  issueType: DriverAlertIssueCategory;
  description: string;
  photoDataUrl?: string | null;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const { actorUid, driver, trip, issueType, description, photoDataUrl, lat, lng } = params;
  let photoUrl: string | null = null;
  if (photoDataUrl) {
    const path = trip
      ? `trips/${trip.id}/issue_${Date.now()}.jpg`
      : `drivers/${driver.id}/issue_${Date.now()}.jpg`;
    photoUrl = await uploadDataUrlToStorage(path, photoDataUrl);
  }

  await createDriverOperationalAlert({
    actorUid,
    clientId: trip?.clientId ?? null,
    vendorId: trip?.vendorId ?? driver.ownerVendorId,
    subVendorId: trip?.subVendorId ?? driver.parentVendorId ?? null,
    tripId: trip?.id ?? null,
    rosterId: trip?.rosterId ?? null,
    category: 'DRIVER_ISSUE',
    severity: issueType === 'accident' || issueType === 'breakdown' ? 'CRITICAL' : 'HIGH',
    message: `[${issueType.toUpperCase()}] Driver ${driver.name}${
      trip ? ` (${trip.routeCode || trip.routeId})` : ''
    }: ${description.slice(0, 260)}`,
  });

  if (trip) {
    await updateDoc(doc(db, 'trips', trip.id), {
      driverEvents: appendTripDriverEvent(trip.driverEvents, {
        type: 'ISSUE_REPORT',
        label: `${issueType.toUpperCase()}: ${description.slice(0, 80)}`,
        lat: lat ?? undefined,
        lng: lng ?? undefined,
      }),
      ...buildUpdateAuditFields(actorUid),
    });

    await writeTripSubEvent({
      tripId: trip.id,
      driverId: driver.id,
      actorUid,
      type: 'ISSUE_REPORT',
      label: `Issue reported: ${issueType}`,
      note: description,
      photoUrl,
      lat,
      lng,
    });
  }
}

export async function uploadDriverRenewalDocument(params: {
  actorUid: string;
  driver: DriverRecord;
  docType: string;
  docNumber: string;
  expiryDate: string;
  file: File;
  existingDocs: VendorDocumentRecord[];
}): Promise<VendorDocumentRecord> {
  const { actorUid, driver, docType, docNumber, expiryDate, file, existingDocs } = params;
  const docId = makeDocId('doc', `${driver.id}_${docType}`);
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  const storagePath = `compliance/driver/${driver.id}/${docType}/${docId}_${safeName}`;
  const sRef = storageRef(storage, storagePath);
  await uploadBytes(sRef, file, { contentType: file.type || 'application/octet-stream' });
  const fileUrl = await getDownloadURL(sRef);

  const prevMaxVersion = existingDocs
    .filter((d) => d.docType === docType)
    .reduce((max, d) => Math.max(max, d.version || 0), 0);

  const payloadBase = {
    id: docId,
    entityType: 'driver' as const,
    entityId: driver.id,
    entityLabel: driver.name,
    ownerVendorId: driver.ownerVendorId,
    parentVendorId: driver.parentVendorId ?? null,
    docType,
    ...(docNumber.trim() ? { docNumber: docNumber.trim() } : {}),
    ...(expiryDate ? { expiryDate } : {}),
    fileUrl,
    fileName: safeName,
    mimeType: file.type || 'application/octet-stream',
    fileSizeBytes: file.size,
    storagePath,
    status: 'Uploaded' as const,
    version: prevMaxVersion + 1,
  };

  await setDoc(doc(db, 'documents', docId), {
    ...payloadBase,
    ...buildCreateAuditFields(actorUid),
  });

  return {
    ...payloadBase,
    isActive: true,
    isDeleted: false,
    createdBy: actorUid,
    updatedBy: actorUid,
    createdAt: null,
    updatedAt: null,
  };
}

// ---------------------------------------------------------------------------
// SMART ONLINE/OFFLINE WRAPPER + FLUSH ENGINE
// ---------------------------------------------------------------------------
export async function runOrQueueDriverMutation(params: {
  kind: QueuedDriverMutation['kind'];
  driverId: string;
  actorUid: string;
  payload: Record<string, unknown>;
  onlineExecutor: () => Promise<void>;
}): Promise<{ queued: boolean }> {
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  if (!isOnline) {
    enqueueDriverMutation({
      kind: params.kind,
      driverId: params.driverId,
      actorUid: params.actorUid,
      payload: params.payload,
    });
    return { queued: true };
  }

  try {
    await params.onlineExecutor();
    return { queued: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const isNetworkIssue =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      msg.includes('network') ||
      msg.includes('offline') ||
      msg.includes('unavailable') ||
      msg.includes('failed to fetch');
    if (isNetworkIssue) {
      enqueueDriverMutation({
        kind: params.kind,
        driverId: params.driverId,
        actorUid: params.actorUid,
        payload: params.payload,
      });
      return { queued: true };
    }
    throw err;
  }
}

export async function flushDriverMutationQueue(driverId?: string): Promise<number> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return readQueuedDriverMutations(driverId).length;
  }

  const all = readQueuedDriverMutations();
  const remaining: QueuedDriverMutation[] = [];

  for (const item of all) {
    if (driverId && item.driverId !== driverId) {
      remaining.push(item);
      continue;
    }

    try {
      const p = item.payload;
      if (item.kind === 'START_DUTY') {
        await executeStartDuty({
          actorUid: item.actorUid,
          driver: p.driver as DriverRecord,
          vehicle: p.vehicle as VehicleRecord,
          driverSlot: (p.driverSlot as 'first' | 'second' | undefined) ?? undefined,
          startOdometer: (p.startOdometer as number | null) ?? null,
          startOdometerPhotoDataUrl: (p.startOdometerPhotoDataUrl as string | null) ?? null,
          lat: (p.lat as number | null) ?? null,
          lng: (p.lng as number | null) ?? null,
          checkInLocationText: (p.checkInLocationText as string | null) ?? null,
        });
      } else if (item.kind === 'COMPLETE_DUTY') {
        let freshTrip: TripRecord | null = (p.activeTrip as TripRecord | null) ?? null;
        if (freshTrip?.id) {
          const tSnap = await getDoc(doc(db, 'trips', freshTrip.id));
          if (tSnap.exists()) freshTrip = tSnap.data() as TripRecord;
        }
        await executeCompleteDutyCycle({
          actorUid: item.actorUid,
          dutyLog: p.dutyLog as DriverDutyLogRecord,
          driver: p.driver as DriverRecord | undefined,
          vehicle: (p.vehicle as VehicleRecord | null) ?? null,
          activeTrip: freshTrip,
          sites: (p.sites as SiteRecord[] | undefined) ?? [],
          zones: (p.zones as ZoneRecord[] | undefined) ?? [],
          lat: (p.lat as number | null) ?? null,
          lng: (p.lng as number | null) ?? null,
          capturedAtIso: (p.capturedAtIso as string | undefined) ?? item.createdAt,
        });
      } else if (item.kind === 'END_DUTY') {
        await executeEndDuty({
          actorUid: item.actorUid,
          driver: p.driver as DriverRecord,
          dutyLog: p.dutyLog as DriverDutyLogRecord,
          vehicle: (p.vehicle as VehicleRecord | null) ?? null,
          endOdometer: (p.endOdometer as number | null) ?? null,
          endOdometerPhotoDataUrl: (p.endOdometerPhotoDataUrl as string | null) ?? null,
          lat: (p.lat as number | null) ?? null,
          lng: (p.lng as number | null) ?? null,
          checkOutLocationText: (p.checkOutLocationText as string | null) ?? null,
          concludedReason: (p.concludedReason as string | null) ?? null,
        });
      } else if (item.kind === 'ACCEPT_TRIP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeAcceptTrip({
            actorUid: item.actorUid,
            driver: p.driver as DriverRecord,
            trip: snap.data() as TripRecord,
            lat: (p.lat as number | null) ?? null,
            lng: (p.lng as number | null) ?? null,
          });
        }
      } else if (item.kind === 'REJECT_TRIP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeRejectTrip({
            actorUid: item.actorUid,
            driver: p.driver as DriverRecord,
            trip: snap.data() as TripRecord,
            reason: String(p.reason || 'Unavailable'),
            vehicle: (p.vehicle as VehicleRecord | null) ?? null,
            dutyLog: (p.dutyLog as DriverDutyLogRecord | null) ?? null,
            sites: (p.sites as SiteRecord[] | undefined) ?? [],
            zones: (p.zones as ZoneRecord[] | undefined) ?? [],
          });
        }
      } else if (item.kind === 'DROPPED_STOP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeStopDropped({
            actorUid: item.actorUid,
            driver: p.driver as DriverRecord,
            trip: snap.data() as TripRecord,
            stopSequence: Number(p.stopSequence),
            lat: (p.lat as number | null) ?? null,
            lng: (p.lng as number | null) ?? null,
          });
        }
      } else if (item.kind === 'START_TRIP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeStartTrip({
            actorUid: item.actorUid,
            driver: p.driver as DriverRecord,
            trip: snap.data() as TripRecord,
            checklist: p.checklist as DriverChecklistState,
            startOdometer: (p.startOdometer as number | null) ?? null,
            startOdometerPhotoDataUrl: (p.startOdometerPhotoDataUrl as string | null) ?? null,
            guardBoarded: Boolean(p.guardBoarded),
            guardNotBoardedNote: (p.guardNotBoardedNote as string | undefined) ?? undefined,
            lat: (p.lat as number | null) ?? null,
            lng: (p.lng as number | null) ?? null,
          });
        }
      } else if (item.kind === 'ARRIVED_STOP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeStopArrival({
            actorUid: item.actorUid,
            driver: p.driver as DriverRecord,
            trip: snap.data() as TripRecord,
            stopSequence: Number(p.stopSequence),
            lat: (p.lat as number | null) ?? null,
            lng: (p.lng as number | null) ?? null,
          });
        }
      } else if (item.kind === 'CALL_STOP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeStopCallAttempt({
            actorUid: item.actorUid,
            trip: snap.data() as TripRecord,
            stopSequence: Number(p.stopSequence),
          });
        }
      } else if (item.kind === 'BOARDED_STOP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeStopBoarded({
            actorUid: item.actorUid,
            driver: p.driver as DriverRecord,
            trip: snap.data() as TripRecord,
            stopSequence: Number(p.stopSequence),
            otpVerified: Boolean(p.otpVerified),
            lat: (p.lat as number | null) ?? null,
            lng: (p.lng as number | null) ?? null,
          });
        }
      } else if (item.kind === 'NO_SHOW_STOP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeStopNoShow({
            actorUid: item.actorUid,
            driver: p.driver as DriverRecord,
            trip: snap.data() as TripRecord,
            stopSequence: Number(p.stopSequence),
            reason: String(p.reason || 'Employee did not board'),
            photoDataUrl: (p.photoDataUrl as string | null) ?? null,
            lat: (p.lat as number | null) ?? null,
            lng: (p.lng as number | null) ?? null,
          });
        }
      } else if (item.kind === 'REACHED_DROP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeReachedDrop({
            actorUid: item.actorUid,
            driver: p.driver as DriverRecord,
            trip: snap.data() as TripRecord,
            lat: (p.lat as number | null) ?? null,
            lng: (p.lng as number | null) ?? null,
          });
        }
      } else if (item.kind === 'COMPLETE_TRIP') {
        const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
        if (snap.exists()) {
          await executeCompleteTrip({
            actorUid: item.actorUid,
            driver: p.driver as DriverRecord,
            trip: snap.data() as TripRecord,
            endOdometer: (p.endOdometer as number | null) ?? null,
            tollAmount: Number(p.tollAmount || 0),
            parkingAmount: Number(p.parkingAmount || 0),
            notes: (p.notes as string | undefined) ?? undefined,
            endOdometerPhotoDataUrl: (p.endOdometerPhotoDataUrl as string | null) ?? null,
            tollReceiptPhotoDataUrl: (p.tollReceiptPhotoDataUrl as string | null) ?? null,
            lat: (p.lat as number | null) ?? null,
            lng: (p.lng as number | null) ?? null,
          });
        }
      } else if (item.kind === 'SOS') {
        let trip: TripRecord | null = null;
        if (p.tripId) {
          const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
          if (snap.exists()) trip = snap.data() as TripRecord;
        }
        await executeTriggerSos({
          actorUid: item.actorUid,
          driver: p.driver as DriverRecord,
          trip,
          lat: (p.lat as number | null) ?? null,
          lng: (p.lng as number | null) ?? null,
          note: (p.note as string | undefined) ?? undefined,
        });
      } else if (item.kind === 'ISSUE_REPORT') {
        let trip: TripRecord | null = null;
        if (p.tripId) {
          const snap = await getDoc(doc(db, 'trips', String(p.tripId)));
          if (snap.exists()) trip = snap.data() as TripRecord;
        }
        await executeSubmitDriverIssue({
          actorUid: item.actorUid,
          driver: p.driver as DriverRecord,
          trip,
          issueType: p.issueType as DriverAlertIssueCategory,
          description: String(p.description || 'Driver reported issue'),
          photoDataUrl: (p.photoDataUrl as string | null) ?? null,
          lat: (p.lat as number | null) ?? null,
          lng: (p.lng as number | null) ?? null,
        });
      }
    } catch (err) {
      console.warn('Queue item sync deferred:', item.kind, err);
      remaining.push(item);
    }
  }

  writeQueuedDriverMutations(remaining);
  return driverId ? remaining.filter((m) => m.driverId === driverId).length : remaining.length;
}
