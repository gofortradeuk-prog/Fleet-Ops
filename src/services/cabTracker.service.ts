import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields } from '../lib/auditFields';
import { getDriverSlotLabel, makeGeoCacheKey } from '../lib/cabTrackerMath';
import { haversineMeters } from './tracking.service';
import type { UserRecord } from '../types/auth';
import type {
  DriverDutyLogRecord,
  DriverRecord,
  DriverShiftSlot,
  LocationPunchEventType,
  LocationPunchRecord,
  VehicleRecord,
} from '../types/fleet';
import type { SiteRecord, ZoneRecord } from '../types/masters';

const OFFLINE_PUNCH_QUEUE_KEY = 'fleetops_offline_location_punches_v1';
const DRIVER_SLOT_STORAGE_KEY = 'fleetops_driver_duty_slot_v1';
const DRIVER_ASSIGNED_CAB_KEY = 'fleetops_driver_assigned_cab_v1';

const reverseGeoCache = new Map<string, string>();

// ---------------------------------------------------------------------------
// LOCAL PERSISTENCE: 1ST / 2ND DRIVER SLOT & ASSIGNED CAB
// ---------------------------------------------------------------------------
export function readSavedDriverSlot(driverId?: string): DriverShiftSlot {
  try {
    const key = driverId ? `${DRIVER_SLOT_STORAGE_KEY}_${driverId}` : DRIVER_SLOT_STORAGE_KEY;
    const raw = localStorage.getItem(key) ?? localStorage.getItem(DRIVER_SLOT_STORAGE_KEY);
    return raw === 'second' ? 'second' : 'first';
  } catch {
    return 'first';
  }
}

export function saveDriverSlot(slot: DriverShiftSlot, driverId?: string): void {
  try {
    const key = driverId ? `${DRIVER_SLOT_STORAGE_KEY}_${driverId}` : DRIVER_SLOT_STORAGE_KEY;
    localStorage.setItem(key, slot);
    localStorage.setItem(DRIVER_SLOT_STORAGE_KEY, slot);
  } catch {
    // ignore storage errors
  }
}

export function readSavedAssignedCabId(driverId?: string): string | null {
  try {
    const key = driverId ? `${DRIVER_ASSIGNED_CAB_KEY}_${driverId}` : DRIVER_ASSIGNED_CAB_KEY;
    return localStorage.getItem(key) || null;
  } catch {
    return null;
  }
}

export function saveAssignedCabId(vehicleId: string, driverId?: string): void {
  try {
    const key = driverId ? `${DRIVER_ASSIGNED_CAB_KEY}_${driverId}` : DRIVER_ASSIGNED_CAB_KEY;
    localStorage.setItem(key, vehicleId);
  } catch {
    // ignore storage errors
  }
}

// ---------------------------------------------------------------------------
// MULTI-TIER MOBILE GPS FIX + REVERSE GEOCODING
// ---------------------------------------------------------------------------
export interface MobileGpsFix {
  lat: number;
  lng: number;
  accuracyM: number;
  speedKmph: number;
  heading: number;
  source: 'mobile-gps' | 'network-gps';
  timestampMs: number;
}

export interface MobileGpsFixResult {
  ok: boolean;
  fix: MobileGpsFix | null;
  locationText: string | null;
  permissionDenied: boolean;
  errorMessage: string | null;
}

function getCurrentPositionPromise(
  enableHighAccuracy: boolean,
  timeout: number,
  maximumAge: number
): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Geolocation is not supported on this device or browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy,
      timeout,
      maximumAge,
    });
  });
}

function positionToFix(pos: GeolocationPosition, source: 'mobile-gps' | 'network-gps'): MobileGpsFix {
  const speedMs = typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed >= 0
    ? pos.coords.speed
    : 0;
  const heading = typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
    ? Math.round(pos.coords.heading)
    : 0;
  const accuracy = typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
    ? Math.round(pos.coords.accuracy)
    : source === 'mobile-gps' ? 15 : 80;
  return {
    lat: Number(pos.coords.latitude.toFixed(6)),
    lng: Number(pos.coords.longitude.toFixed(6)),
    accuracyM: Math.max(1, accuracy),
    speedKmph: Math.round(speedMs * 3.6),
    heading: Math.max(0, Math.min(360, heading)),
    source,
    timestampMs: pos.timestamp || Date.now(),
  };
}

/**
 * Resolves a human-readable standing hub/area/landmark from GPS coordinates.
 * Priority: FleetOps Sites geofence -> FleetOps Zones centroid -> Photon -> Nominatim -> Coords.
 */
export async function resolveStandingLocationName(
  lat: number,
  lng: number,
  sites: SiteRecord[] = [],
  zones: ZoneRecord[] = []
): Promise<string> {
  const cacheKey = makeGeoCacheKey(lat, lng);
  const cached = reverseGeoCache.get(cacheKey);
  if (cached) return cached;

  // 1. Check FleetOps configured Sites (zero network latency)
  for (const s of sites) {
    if (s.isDeleted || typeof s.lat !== 'number' || typeof s.lng !== 'number') continue;
    const radius = Math.max(200, s.rules?.geofenceRadiusMeters ?? 350);
    if (haversineMeters(lat, lng, s.lat, s.lng) <= radius) {
      const label = `${s.name} (Site Hub)`;
      reverseGeoCache.set(cacheKey, label);
      return label;
    }
  }

  // 2. Check nearest FleetOps Zone centroid within 1.5 km (when zone carries optional lat/lng)
  let nearestZone: { name: string; distM: number } | null = null;
  for (const z of zones) {
    const zGeo = z as ZoneRecord & { centerLat?: number; centerLng?: number };
    if (z.isDeleted || typeof zGeo.centerLat !== 'number' || typeof zGeo.centerLng !== 'number') {
      continue;
    }
    const distM = haversineMeters(lat, lng, zGeo.centerLat, zGeo.centerLng);
    if (distM <= 1500 && (!nearestZone || distM < nearestZone.distM)) {
      nearestZone = { name: z.name, distM };
    }
  }

  // 3. Photon reverse geocoder (fast, open OSM-based)
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 3200);
    const res = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`, {
      signal: ctrl.signal,
    });
    window.clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as {
        features?: Array<{
          properties?: { name?: string; district?: string; locality?: string; city?: string; street?: string };
        }>;
      };
      const props = data.features?.[0]?.properties;
      if (props) {
        const parts: string[] = [];
        const primary = props.name || props.street;
        if (primary && !/^\d+$/.test(primary)) parts.push(primary);
        if (props.district && !parts.includes(props.district)) parts.push(props.district);
        if (props.locality && !parts.includes(props.locality)) parts.push(props.locality);
        if (props.city && !parts.includes(props.city)) parts.push(props.city);
        if (parts.length > 0) {
          const text = parts.slice(0, 3).join(', ');
          reverseGeoCache.set(cacheKey, text);
          return text;
        }
      }
    }
  } catch {
    // Fall through to Nominatim / zone fallback
  }

  // 4. Nominatim reverse geocoder fallback
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
      { signal: ctrl.signal, headers: { 'Accept-Language': 'en' } }
    );
    window.clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as {
        display_name?: string;
        address?: {
          amenity?: string;
          building?: string;
          road?: string;
          suburb?: string;
          neighbourhood?: string;
          city_district?: string;
          city?: string;
          town?: string;
          county?: string;
        };
      };
      const addr = data.address;
      if (addr) {
        const parts: string[] = [];
        const first = addr.amenity || addr.building || addr.road;
        const mid = addr.suburb || addr.neighbourhood || addr.city_district;
        const city = addr.city || addr.town || addr.county;
        if (first) parts.push(first);
        if (mid && !parts.includes(mid)) parts.push(mid);
        if (city && !parts.includes(city)) parts.push(city);
        if (parts.length > 0) {
          const text = parts.join(', ');
          reverseGeoCache.set(cacheKey, text);
          return text;
        }
      }
      if (data.display_name) {
        const text = data.display_name.split(',').slice(0, 3).join(', ').trim();
        reverseGeoCache.set(cacheKey, text);
        return text;
      }
    }
  } catch {
    // Fall through to zone or coordinates
  }

  if (nearestZone) {
    const text = `Near ${nearestZone.name}`;
    reverseGeoCache.set(cacheKey, text);
    return text;
  }

  const coordsText = `${lat.toFixed(5)}°N, ${lng.toFixed(5)}°E`;
  reverseGeoCache.set(cacheKey, coordsText);
  return coordsText;
}

/**
 * Captures a real mobile GPS fix using satellite high-accuracy first,
 * falling back to network/cell positioning when indoors or weak signal.
 */
export async function acquireMobileGpsFix(
  sites: SiteRecord[] = [],
  zones: ZoneRecord[] = []
): Promise<MobileGpsFixResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      ok: false,
      fix: null,
      locationText: null,
      permissionDenied: false,
      errorMessage: 'Mobile GPS is not supported by this device or browser.',
    };
  }

  // Tier 1: High-accuracy GPS satellite fix
  try {
    const pos = await getCurrentPositionPromise(true, 6500, 0);
    const fix = positionToFix(pos, 'mobile-gps');
    const locationText = await resolveStandingLocationName(fix.lat, fix.lng, sites, zones);
    return { ok: true, fix, locationText, permissionDenied: false, errorMessage: null };
  } catch (err) {
    const geoErr = err as GeolocationPositionError | undefined;
    if (geoErr?.code === 1) {
      return {
        ok: false,
        fix: null,
        locationText: null,
        permissionDenied: true,
        errorMessage:
          'Location permission is denied. Enable Location access in your phone/browser settings to punch GPS.',
      };
    }
  }

  // Tier 2: Network / Wi-Fi / cell-tower fallback
  try {
    const pos = await getCurrentPositionPromise(false, 6000, 180_000);
    const fix = positionToFix(pos, 'network-gps');
    const locationText = await resolveStandingLocationName(fix.lat, fix.lng, sites, zones);
    return { ok: true, fix, locationText, permissionDenied: false, errorMessage: null };
  } catch (err) {
    const geoErr = err as GeolocationPositionError | undefined;
    return {
      ok: false,
      fix: null,
      locationText: null,
      permissionDenied: geoErr?.code === 1,
      errorMessage:
        geoErr?.code === 1
          ? 'Location permission is blocked. Tap the browser lock icon → Site Settings → Allow Location.'
          : 'Unable to acquire mobile GPS fix right now. Ensure phone Location/GPS is turned ON.',
    };
  }
}

// ---------------------------------------------------------------------------
// LOCATION PUNCHES: OFFLINE QUEUE + FIRESTORE WRITER
// ---------------------------------------------------------------------------
function makePunchId(vehicleId: string, eventType: LocationPunchEventType): string {
  const cleanVeh = vehicleId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 20) || 'cab';
  return `pch_${cleanVeh}_${eventType.slice(0, 6)}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

interface QueuedLocationPunch {
  id: string;
  actorUid: string;
  payload: Omit<
    LocationPunchRecord,
    'isActive' | 'isDeleted' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
  >;
}

export function readOfflineLocationPunches(): QueuedLocationPunch[] {
  try {
    const raw = localStorage.getItem(OFFLINE_PUNCH_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QueuedLocationPunch[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOfflineLocationPunches(items: QueuedLocationPunch[]): void {
  try {
    localStorage.setItem(OFFLINE_PUNCH_QUEUE_KEY, JSON.stringify(items.slice(-100)));
  } catch {
    // ignore storage quota errors
  }
}

function enqueueOfflinePunch(item: QueuedLocationPunch): void {
  const current = readOfflineLocationPunches();
  const next = current.some((c) => c.id === item.id) ? current : [...current, item];
  writeOfflineLocationPunches(next);
}

export async function flushOfflineLocationPunches(): Promise<number> {
  const queue = readOfflineLocationPunches();
  if (queue.length === 0) return 0;

  const remaining: QueuedLocationPunch[] = [];
  let flushed = 0;

  for (const item of queue) {
    try {
      await setDoc(doc(db, 'locationPunches', item.id), {
        ...item.payload,
        punchSource: 'offline-sync',
        ...buildCreateAuditFields(item.actorUid),
      });
      flushed += 1;
    } catch {
      remaining.push(item);
    }
  }

  writeOfflineLocationPunches(remaining);
  return flushed;
}

export async function recordLocationPunch(params: {
  actorUid: string;
  driver: DriverRecord;
  vehicle: {
    id: string;
    regNo: string;
    ownerVendorId?: string;
    parentVendorId?: string | null;
  };
  dutyId?: string | null;
  dutyDate?: string;
  driverSlot?: DriverShiftSlot;
  eventType: LocationPunchEventType;
  locationText: string;
  lat: number;
  lng: number;
  accuracyM?: number | null;
  speedKmph?: number | null;
  heading?: number | null;
  punchSource?: 'mobile-gps' | 'network-gps' | 'manual' | 'offline-sync';
  notes?: string | null;
  updateLiveCab?: boolean;
}): Promise<{ queued: boolean; record: LocationPunchRecord }> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const slot: DriverShiftSlot = params.driverSlot ?? readSavedDriverSlot(params.driver.id);
  const punchId = makePunchId(params.vehicle.id, params.eventType);

  const payload = {
    id: punchId,
    vehicleId: params.vehicle.id,
    vehicleRegNo: (params.vehicle.regNo || params.vehicle.id).slice(0, 40),
    driverId: params.driver.id,
    driverName: params.driver.name.slice(0, 120),
    driverPhone: params.driver.phone || null,
    driverSlot: slot,
    driverSlotLabel: getDriverSlotLabel(slot),
    ownerVendorId: params.vehicle.ownerVendorId || params.driver.ownerVendorId,
    parentVendorId: params.vehicle.parentVendorId ?? params.driver.parentVendorId ?? null,
    dutyId: params.dutyId ?? null,
    dutyDate: params.dutyDate || nowIso.slice(0, 10),
    eventType: params.eventType,
    locationText: (params.locationText || `${params.lat.toFixed(5)}, ${params.lng.toFixed(5)}`).slice(0, 260),
    lat: Number(params.lat.toFixed(6)),
    lng: Number(params.lng.toFixed(6)),
    accuracyM: typeof params.accuracyM === 'number' ? Math.max(0, Math.round(params.accuracyM)) : null,
    speedKmph: typeof params.speedKmph === 'number' ? Math.max(0, Math.round(params.speedKmph)) : 0,
    heading: typeof params.heading === 'number' ? Math.max(0, Math.min(360, Math.round(params.heading))) : 0,
    punchSource: params.punchSource ?? 'mobile-gps',
    notes: params.notes ? params.notes.slice(0, 280) : null,
    timestamp: nowIso,
    timestampMs: nowMs,
    offlineQueuedAt: null,
  };

  let queued = false;
  try {
    await setDoc(doc(db, 'locationPunches', punchId), {
      ...payload,
      ...buildCreateAuditFields(params.actorUid),
    });

    // Update vehicle lastPhoneLocation & cabStatus snapshot for instant live map sync
    if (params.updateLiveCab !== false && params.vehicle.id) {
      await Promise.allSettled([
        updateDoc(doc(db, 'vehicles', params.vehicle.id), {
          lastPhoneLocation: {
            lat: payload.lat,
            lng: payload.lng,
            updatedAt: nowIso,
            driverId: params.driver.id,
          },
          ...buildUpdateAuditFields(params.actorUid),
        }),
        updateDoc(doc(db, 'cabStatus', params.vehicle.id), {
          lat: payload.lat,
          lng: payload.lng,
          address: payload.locationText,
          lastUpdated: nowIso,
          lastUpdatedMs: nowMs,
          updatedBy: params.actorUid,
          updatedAt: buildUpdateAuditFields(params.actorUid).updatedAt,
        }),
      ]);
    }
  } catch {
    queued = true;
    enqueueOfflinePunch({
      id: punchId,
      actorUid: params.actorUid,
      payload: {
        ...payload,
        offlineQueuedAt: nowIso,
      },
    });
  }

  return {
    queued,
    record: {
      ...payload,
      offlineQueuedAt: queued ? nowIso : null,
      isActive: true,
      isDeleted: false,
      createdBy: params.actorUid,
      updatedBy: params.actorUid,
      createdAt: new Date(nowMs),
      updatedAt: new Date(nowMs),
    },
  };
}

/**
 * Lightweight live GPS heartbeat for ON_DUTY drivers (even between trips)
 * so every active cab stays trackable via mobile GPS on the supervisor map.
 */
export async function publishOnDutyMobileGps(params: {
  actorUid: string;
  driver: DriverRecord;
  vehicle: Pick<VehicleRecord, 'id'>;
  lat: number;
  lng: number;
  address?: string | null;
}): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  await Promise.allSettled([
    updateDoc(doc(db, 'vehicles', params.vehicle.id), {
      lastPhoneLocation: {
        lat: Number(params.lat.toFixed(6)),
        lng: Number(params.lng.toFixed(6)),
        updatedAt: nowIso,
        driverId: params.driver.id,
      },
      ...buildUpdateAuditFields(params.actorUid),
    }),
    updateDoc(doc(db, 'cabStatus', params.vehicle.id), {
      lat: Number(params.lat.toFixed(6)),
      lng: Number(params.lng.toFixed(6)),
      ...(params.address ? { address: params.address.slice(0, 240) } : {}),
      lastUpdated: nowIso,
      lastUpdatedMs: nowMs,
      updatedBy: params.actorUid,
      updatedAt: buildUpdateAuditFields(params.actorUid).updatedAt,
    }),
  ]);
}

// ---------------------------------------------------------------------------
// SCOPED READS & REAL-TIME LISTENERS (QUOTA-SAFE WITH BOUNDED LIMITS)
// ---------------------------------------------------------------------------
export async function listScopedLocationPunches(
  currentUser: UserRecord,
  maxRows = 500
): Promise<LocationPunchRecord[]> {
  const results = new Map<string, LocationPunchRecord>();

  if (currentUser.orgType === 'platform') {
    const snap = await getDocs(query(collection(db, 'locationPunches'), limit(maxRows)));
    snap.docs.forEach((d) => {
      const r = d.data() as LocationPunchRecord;
      if (!r.isDeleted) results.set(r.id, r);
    });
  } else if (currentUser.orgType === 'vendor') {
    const [s1, s2] = await Promise.all([
      getDocs(
        query(
          collection(db, 'locationPunches'),
          where('ownerVendorId', '==', currentUser.orgId),
          limit(maxRows)
        )
      ),
      getDocs(
        query(
          collection(db, 'locationPunches'),
          where('parentVendorId', '==', currentUser.orgId),
          limit(maxRows)
        )
      ),
    ]);
    [...s1.docs, ...s2.docs].forEach((d) => {
      const r = d.data() as LocationPunchRecord;
      if (!r.isDeleted) results.set(r.id, r);
    });
  } else if (currentUser.orgType === 'subvendor') {
    const snap = await getDocs(
      query(
        collection(db, 'locationPunches'),
        where('ownerVendorId', '==', currentUser.orgId),
        limit(maxRows)
      )
    );
    snap.docs.forEach((d) => {
      const r = d.data() as LocationPunchRecord;
      if (!r.isDeleted) results.set(r.id, r);
    });
  }

  return Array.from(results.values()).sort((a, b) => b.timestampMs - a.timestampMs);
}

export function subscribeScopedLocationPunches(
  currentUser: UserRecord,
  onData: (rows: LocationPunchRecord[]) => void,
  maxRows = 60
): Unsubscribe {
  const map = new Map<string, LocationPunchRecord>();
  const emit = () => {
    onData(
      Array.from(map.values())
        .filter((r) => !r.isDeleted)
        .sort((a, b) => b.timestampMs - a.timestampMs)
    );
  };

  if (currentUser.orgType === 'platform') {
    return onSnapshot(
      query(collection(db, 'locationPunches'), limit(maxRows)),
      (snap) => {
        map.clear();
        snap.docs.forEach((d) => {
          const r = d.data() as LocationPunchRecord;
          map.set(r.id, r);
        });
        emit();
      },
      () => emit()
    );
  }

  if (currentUser.orgType === 'vendor') {
    const u1 = onSnapshot(
      query(
        collection(db, 'locationPunches'),
        where('ownerVendorId', '==', currentUser.orgId),
        limit(maxRows)
      ),
      (snap) => {
        snap.docs.forEach((d) => {
          const r = d.data() as LocationPunchRecord;
          map.set(r.id, r);
        });
        emit();
      },
      () => emit()
    );
    const u2 = onSnapshot(
      query(
        collection(db, 'locationPunches'),
        where('parentVendorId', '==', currentUser.orgId),
        limit(maxRows)
      ),
      (snap) => {
        snap.docs.forEach((d) => {
          const r = d.data() as LocationPunchRecord;
          map.set(r.id, r);
        });
        emit();
      },
      () => emit()
    );
    return () => {
      u1();
      u2();
    };
  }

  if (currentUser.orgType === 'subvendor') {
    return onSnapshot(
      query(
        collection(db, 'locationPunches'),
        where('ownerVendorId', '==', currentUser.orgId),
        limit(maxRows)
      ),
      (snap) => {
        map.clear();
        snap.docs.forEach((d) => {
          const r = d.data() as LocationPunchRecord;
          map.set(r.id, r);
        });
        emit();
      },
      () => emit()
    );
  }

  emit();
  return () => undefined;
}

export async function listScopedDriverDutyLogs(
  currentUser: UserRecord,
  maxRows = 500
): Promise<DriverDutyLogRecord[]> {
  const results = new Map<string, DriverDutyLogRecord>();

  if (currentUser.orgType === 'platform') {
    const snap = await getDocs(query(collection(db, 'driverDutyLogs'), limit(maxRows)));
    snap.docs.forEach((d) => {
      const r = d.data() as DriverDutyLogRecord;
      if (!r.isDeleted) results.set(r.id, r);
    });
  } else if (currentUser.orgType === 'vendor') {
    const [s1, s2] = await Promise.all([
      getDocs(
        query(
          collection(db, 'driverDutyLogs'),
          where('ownerVendorId', '==', currentUser.orgId),
          limit(maxRows)
        )
      ),
      getDocs(
        query(
          collection(db, 'driverDutyLogs'),
          where('parentVendorId', '==', currentUser.orgId),
          limit(maxRows)
        )
      ),
    ]);
    [...s1.docs, ...s2.docs].forEach((d) => {
      const r = d.data() as DriverDutyLogRecord;
      if (!r.isDeleted) results.set(r.id, r);
    });
  } else if (currentUser.orgType === 'subvendor') {
    const snap = await getDocs(
      query(
        collection(db, 'driverDutyLogs'),
        where('ownerVendorId', '==', currentUser.orgId),
        limit(maxRows)
      )
    );
    snap.docs.forEach((d) => {
      const r = d.data() as DriverDutyLogRecord;
      if (!r.isDeleted) results.set(r.id, r);
    });
  }

  return Array.from(results.values()).sort((a, b) => b.checkInAt.localeCompare(a.checkInAt));
}
