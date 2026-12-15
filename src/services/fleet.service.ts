import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { db, storage } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { listVehicleTypes } from './masters.service';
import {
  listScopedClientsSitesZones,
  listScopedDocuments,
  listScopedVendors,
} from './vendors.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../types/auth';
import type { FuelType, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type { VendorDocumentRecord } from '../types/vendor';
import {
  DRIVER_MANDATORY_DOC_TYPES,
  VEHICLE_MANDATORY_DOC_TYPES,
  type AvailabilityReason,
  type BackgroundCheckStatus,
  type DriverPerformance,
  type DriverRecord,
  type DriverStatus,
  type DriverVehicleMappingRecord,
  type FleetAvailabilityRecord,
  type FleetComplianceEvaluation,
  type FleetComplianceStatus,
  type PoliceVerificationStatus,
  type VehicleRecord,
  type VehicleStatus,
} from '../types/fleet';

function makeDocId(prefix: string, seed: string): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 32);
  return `${prefix}_${clean || 'item'}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 5)}`;
}

export function normalizeRegNo(regNo: string): string {
  return regNo.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
}

export function sanitizeAadhaarLast4(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (!digits) return '';
  return digits.slice(-4).padStart(4, '0').slice(0, 4);
}

export function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getPlusDaysIso(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// COMPLIANCE & ALLOCATABILITY ENGINE (Strict Roster Protection)
// ---------------------------------------------------------------------------
export function evaluateVehicleCompliance(
  vehicle: Pick<VehicleRecord, 'id' | 'status' | 'complianceStatus'>,
  documents: VendorDocumentRecord[],
  todayIso: string = getTodayIso()
): FleetComplianceEvaluation {
  const soonIso = getPlusDaysIso(30);
  const entityDocs = documents.filter(
    (d) => d.entityType === 'vehicle' && d.entityId === vehicle.id && !d.isDeleted
  );

  const latestByType = new Map<string, VendorDocumentRecord>();
  for (const d of entityDocs) {
    const existing = latestByType.get(d.docType);
    if (!existing || (d.version || 0) > (existing.version || 0)) {
      latestByType.set(d.docType, d);
    }
  }

  const expiredDocTypes: string[] = [];
  const expiringSoonDocTypes: string[] = [];
  const rejectedDocTypes: string[] = [];
  const missingMandatoryTypes: string[] = [];
  let verifiedMandatoryCount = 0;

  for (const mType of VEHICLE_MANDATORY_DOC_TYPES) {
    const latest = latestByType.get(mType);
    if (!latest) {
      missingMandatoryTypes.push(mType);
      continue;
    }
    if (latest.status === 'Expired' || (latest.expiryDate && latest.expiryDate < todayIso)) {
      expiredDocTypes.push(mType);
    } else if (latest.status === 'Rejected') {
      rejectedDocTypes.push(mType);
    } else {
      if (latest.status === 'Verified' || latest.status === 'Approved') verifiedMandatoryCount++;
      if (latest.expiryDate && latest.expiryDate >= todayIso && latest.expiryDate <= soonIso) {
        expiringSoonDocTypes.push(mType);
      }
    }
  }

  // Also check any optional uploaded doc for expiry
  for (const [docType, latest] of latestByType.entries()) {
    if (VEHICLE_MANDATORY_DOC_TYPES.includes(docType as (typeof VEHICLE_MANDATORY_DOC_TYPES)[number])) {
      continue;
    }
    if (
      (latest.status === 'Expired' || (latest.expiryDate && latest.expiryDate < todayIso)) &&
      !expiredDocTypes.includes(docType)
    ) {
      expiredDocTypes.push(docType);
    } else if (
      latest.expiryDate &&
      latest.expiryDate >= todayIso &&
      latest.expiryDate <= soonIso &&
      !expiringSoonDocTypes.includes(docType)
    ) {
      expiringSoonDocTypes.push(docType);
    }
  }

  const blockingReasons: string[] = [];
  if (vehicle.status !== 'Active') {
    blockingReasons.push(`Vehicle status is ${vehicle.status}`);
  }
  if (expiredDocTypes.length > 0) {
    blockingReasons.push(`Expired document(s): ${expiredDocTypes.join(', ')}`);
  }
  if (rejectedDocTypes.length > 0) {
    blockingReasons.push(`Rejected document(s): ${rejectedDocTypes.join(', ')}`);
  }
  if (vehicle.complianceStatus === 'Pending Compliance') {
    blockingReasons.push('Marked Pending Compliance');
  }

  let complianceStatus: FleetComplianceStatus = vehicle.complianceStatus || 'Compliant';
  if (expiredDocTypes.length > 0) {
    complianceStatus = 'Expired Docs';
  } else if (rejectedDocTypes.length > 0) {
    complianceStatus = 'Non-Compliant';
  } else if (vehicle.complianceStatus === 'Pending Compliance') {
    complianceStatus = 'Pending Compliance';
  } else {
    complianceStatus = 'Compliant';
  }

  const allocatable =
    vehicle.status === 'Active' &&
    complianceStatus === 'Compliant' &&
    expiredDocTypes.length === 0 &&
    rejectedDocTypes.length === 0;

  return {
    complianceStatus,
    allocatable,
    blockingReasons,
    expiredDocTypes,
    expiringSoonDocTypes,
    rejectedDocTypes,
    verifiedMandatoryCount,
    requiredMandatoryCount: VEHICLE_MANDATORY_DOC_TYPES.length,
    missingMandatoryTypes,
  };
}

export function evaluateDriverCompliance(
  driver: Pick<
    DriverRecord,
    | 'id'
    | 'status'
    | 'complianceStatus'
    | 'licenceExpiry'
    | 'policeVerificationStatus'
    | 'backgroundCheckStatus'
  >,
  documents: VendorDocumentRecord[],
  todayIso: string = getTodayIso()
): FleetComplianceEvaluation {
  const soonIso = getPlusDaysIso(30);
  const entityDocs = documents.filter(
    (d) => d.entityType === 'driver' && d.entityId === driver.id && !d.isDeleted
  );

  const latestByType = new Map<string, VendorDocumentRecord>();
  for (const d of entityDocs) {
    const existing = latestByType.get(d.docType);
    if (!existing || (d.version || 0) > (existing.version || 0)) {
      latestByType.set(d.docType, d);
    }
  }

  const expiredDocTypes: string[] = [];
  const expiringSoonDocTypes: string[] = [];
  const rejectedDocTypes: string[] = [];
  const missingMandatoryTypes: string[] = [];
  let verifiedMandatoryCount = 0;

  // Profile-level Driving Licence expiry check
  if (driver.licenceExpiry && driver.licenceExpiry < todayIso) {
    expiredDocTypes.push('Driving Licence (Profile)');
  } else if (
    driver.licenceExpiry &&
    driver.licenceExpiry >= todayIso &&
    driver.licenceExpiry <= soonIso
  ) {
    expiringSoonDocTypes.push('Driving Licence');
  }

  for (const mType of DRIVER_MANDATORY_DOC_TYPES) {
    const latest = latestByType.get(mType);
    if (!latest) {
      missingMandatoryTypes.push(mType);
      continue;
    }
    if (latest.status === 'Expired' || (latest.expiryDate && latest.expiryDate < todayIso)) {
      if (!expiredDocTypes.includes(mType)) expiredDocTypes.push(mType);
    } else if (latest.status === 'Rejected') {
      rejectedDocTypes.push(mType);
    } else {
      if (latest.status === 'Verified' || latest.status === 'Approved') verifiedMandatoryCount++;
      if (
        latest.expiryDate &&
        latest.expiryDate >= todayIso &&
        latest.expiryDate <= soonIso &&
        !expiringSoonDocTypes.includes(mType)
      ) {
        expiringSoonDocTypes.push(mType);
      }
    }
  }

  const blockingReasons: string[] = [];
  if (driver.status !== 'Active') {
    blockingReasons.push(`Driver status is ${driver.status}`);
  }
  if (expiredDocTypes.length > 0) {
    blockingReasons.push(`Expired mandatory doc/licence: ${expiredDocTypes.join(', ')}`);
  }
  if (rejectedDocTypes.length > 0) {
    blockingReasons.push(`Rejected document(s): ${rejectedDocTypes.join(', ')}`);
  }
  if (
    driver.policeVerificationStatus === 'Expired' ||
    driver.policeVerificationStatus === 'Rejected'
  ) {
    blockingReasons.push(`Police verification is ${driver.policeVerificationStatus}`);
  }
  if (driver.backgroundCheckStatus === 'Failed') {
    blockingReasons.push('Background check Failed');
  }
  if (driver.status === 'Pending Compliance' || driver.complianceStatus === 'Pending Compliance') {
    if (!blockingReasons.includes('Driver status is Pending Compliance')) {
      blockingReasons.push('Marked Pending Compliance');
    }
  }

  let complianceStatus: FleetComplianceStatus = driver.complianceStatus || 'Compliant';
  if (expiredDocTypes.length > 0 || driver.policeVerificationStatus === 'Expired') {
    complianceStatus = 'Expired Docs';
  } else if (
    rejectedDocTypes.length > 0 ||
    driver.policeVerificationStatus === 'Rejected' ||
    driver.backgroundCheckStatus === 'Failed'
  ) {
    complianceStatus = 'Non-Compliant';
  } else if (
    driver.status === 'Pending Compliance' ||
    driver.complianceStatus === 'Pending Compliance'
  ) {
    complianceStatus = 'Pending Compliance';
  } else {
    complianceStatus = 'Compliant';
  }

  const allocatable =
    driver.status === 'Active' &&
    complianceStatus === 'Compliant' &&
    expiredDocTypes.length === 0 &&
    rejectedDocTypes.length === 0;

  return {
    complianceStatus,
    allocatable,
    blockingReasons,
    expiredDocTypes,
    expiringSoonDocTypes,
    rejectedDocTypes,
    verifiedMandatoryCount,
    requiredMandatoryCount: DRIVER_MANDATORY_DOC_TYPES.length,
    missingMandatoryTypes,
  };
}

export function isAssetAvailableOnDate(
  blocks: FleetAvailabilityRecord[],
  assetType: 'vehicle' | 'driver',
  assetId: string,
  dateIso: string = getTodayIso()
): FleetAvailabilityRecord | null {
  return (
    blocks.find(
      (b) =>
        !b.isDeleted &&
        b.status === 'Active' &&
        b.assetType === assetType &&
        b.assetId === assetId &&
        b.startDate <= dateIso &&
        b.endDate >= dateIso
    ) ?? null
  );
}

// ---------------------------------------------------------------------------
// SCOPED FLEET QUERIES
// ---------------------------------------------------------------------------
export async function listScopedVehicles(currentUser: UserRecord): Promise<VehicleRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'vehicles'), where('isDeleted', '==', false), limit(500))
      );
      return snap.docs.map((d) => d.data() as VehicleRecord);
    }

    if (currentUser.orgType === 'vendor') {
      const [ownSnap, subSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'vehicles'),
            where('ownerVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
        getDocs(
          query(
            collection(db, 'vehicles'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
      ]);
      const merged = new Map<string, VehicleRecord>();
      for (const snap of [ownSnap, subSnap]) {
        snap.forEach((d) => {
          const v = d.data() as VehicleRecord;
          if (!v.isDeleted) merged.set(v.id, v);
        });
      }
      return Array.from(merged.values());
    }

    if (currentUser.orgType === 'subvendor') {
      const snap = await getDocs(
        query(
          collection(db, 'vehicles'),
          where('ownerVendorId', '==', currentUser.orgId),
          limit(200)
        )
      );
      return snap.docs.map((d) => d.data() as VehicleRecord).filter((v) => !v.isDeleted);
    }

    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'vehicles');
  }
}

export async function listScopedDrivers(currentUser: UserRecord): Promise<DriverRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'drivers'), where('isDeleted', '==', false), limit(500))
      );
      return snap.docs.map((d) => d.data() as DriverRecord);
    }

    if (currentUser.orgType === 'vendor') {
      const [ownSnap, subSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'drivers'),
            where('ownerVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
        getDocs(
          query(
            collection(db, 'drivers'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
      ]);
      const merged = new Map<string, DriverRecord>();
      for (const snap of [ownSnap, subSnap]) {
        snap.forEach((d) => {
          const item = d.data() as DriverRecord;
          if (!item.isDeleted) merged.set(item.id, item);
        });
      }
      return Array.from(merged.values());
    }

    if (currentUser.orgType === 'subvendor') {
      const snap = await getDocs(
        query(
          collection(db, 'drivers'),
          where('ownerVendorId', '==', currentUser.orgId),
          limit(200)
        )
      );
      return snap.docs.map((d) => d.data() as DriverRecord).filter((item) => !item.isDeleted);
    }

    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'drivers');
  }
}

export async function listScopedMappings(
  currentUser: UserRecord
): Promise<DriverVehicleMappingRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'driverVehicleMappings'), where('isDeleted', '==', false), limit(500))
      );
      return snap.docs.map((d) => d.data() as DriverVehicleMappingRecord);
    }

    if (currentUser.orgType === 'vendor') {
      const [ownSnap, subSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'driverVehicleMappings'),
            where('ownerVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
        getDocs(
          query(
            collection(db, 'driverVehicleMappings'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
      ]);
      const merged = new Map<string, DriverVehicleMappingRecord>();
      for (const snap of [ownSnap, subSnap]) {
        snap.forEach((d) => {
          const item = d.data() as DriverVehicleMappingRecord;
          if (!item.isDeleted) merged.set(item.id, item);
        });
      }
      return Array.from(merged.values());
    }

    if (currentUser.orgType === 'subvendor') {
      const snap = await getDocs(
        query(
          collection(db, 'driverVehicleMappings'),
          where('ownerVendorId', '==', currentUser.orgId),
          limit(200)
        )
      );
      return snap.docs
        .map((d) => d.data() as DriverVehicleMappingRecord)
        .filter((item) => !item.isDeleted);
    }

    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'driverVehicleMappings');
  }
}

export async function listScopedAvailability(
  currentUser: UserRecord
): Promise<FleetAvailabilityRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'fleetAvailability'), where('isDeleted', '==', false), limit(500))
      );
      return snap.docs.map((d) => d.data() as FleetAvailabilityRecord);
    }

    if (currentUser.orgType === 'vendor') {
      const [ownSnap, subSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'fleetAvailability'),
            where('ownerVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
        getDocs(
          query(
            collection(db, 'fleetAvailability'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
      ]);
      const merged = new Map<string, FleetAvailabilityRecord>();
      for (const snap of [ownSnap, subSnap]) {
        snap.forEach((d) => {
          const item = d.data() as FleetAvailabilityRecord;
          if (!item.isDeleted) merged.set(item.id, item);
        });
      }
      return Array.from(merged.values());
    }

    if (currentUser.orgType === 'subvendor') {
      const snap = await getDocs(
        query(
          collection(db, 'fleetAvailability'),
          where('ownerVendorId', '==', currentUser.orgId),
          limit(200)
        )
      );
      return snap.docs
        .map((d) => d.data() as FleetAvailabilityRecord)
        .filter((item) => !item.isDeleted);
    }

    if (currentUser.orgType === 'client') {
      const snap = await getDocs(
        query(
          collection(db, 'fleetAvailability'),
          where('assetType', '==', 'guard'),
          where('ownerVendorId', '==', currentUser.orgId),
          limit(200)
        )
      );
      return snap.docs
        .map((d) => d.data() as FleetAvailabilityRecord)
        .filter((item) => !item.isDeleted);
    }

    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'fleetAvailability');
  }
}

interface RawDriverTrip {
  driverId?: string;
  status?: string;
  onTime?: boolean;
  isDeleted?: boolean;
}

interface RawDriverAlert {
  driverId?: string;
  category?: string;
  severity?: string;
  isDeleted?: boolean;
}

async function safeQuery<T>(q: ReturnType<typeof query>): Promise<T[]> {
  try {
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
  } catch {
    return [];
  }
}

export async function computeDriverPerformances(
  currentUser: UserRecord,
  drivers: DriverRecord[]
): Promise<Record<string, DriverPerformance>> {
  let trips: RawDriverTrip[] = [];
  let alerts: RawDriverAlert[] = [];

  if (currentUser.orgType === 'platform') {
    [trips, alerts] = await Promise.all([
      safeQuery<RawDriverTrip>(query(collection(db, 'trips'), limit(1000))),
      safeQuery<RawDriverAlert>(query(collection(db, 'alerts'), limit(500))),
    ]);
  } else if (currentUser.orgType === 'vendor') {
    [trips, alerts] = await Promise.all([
      safeQuery<RawDriverTrip>(
        query(collection(db, 'trips'), where('vendorId', '==', currentUser.orgId), limit(500))
      ),
      safeQuery<RawDriverAlert>(
        query(collection(db, 'alerts'), where('vendorId', '==', currentUser.orgId), limit(300))
      ),
    ]);
  } else if (currentUser.orgType === 'subvendor') {
    [trips, alerts] = await Promise.all([
      safeQuery<RawDriverTrip>(
        query(collection(db, 'trips'), where('subVendorId', '==', currentUser.orgId), limit(300))
      ),
      safeQuery<RawDriverAlert>(
        query(collection(db, 'alerts'), where('subVendorId', '==', currentUser.orgId), limit(200))
      ),
    ]);
  }

  const activeTrips = trips.filter((t) => !t.isDeleted);
  const activeAlerts = alerts.filter((a) => !a.isDeleted);

  const map: Record<string, DriverPerformance> = {};
  for (const drv of drivers) {
    const dTrips = activeTrips.filter((t) => t.driverId === drv.id);
    const completed = dTrips.filter((t) => t.status === 'COMPLETED');
    const onTime = completed.filter((t) => t.onTime !== false).length;
    const dAlerts = activeAlerts.filter((a) => a.driverId === drv.id);
    const complaints = dAlerts.filter(
      (a) => !a.category || a.category.toUpperCase() === 'COMPLAINT'
    ).length;
    const sosIncidents = dAlerts.filter(
      (a) => a.category?.toUpperCase() === 'SOS' || a.severity?.toUpperCase() === 'SOS'
    ).length;

    const stored = drv.performance;
    const tripsDone = completed.length > 0 ? completed.length : stored?.tripsDone ?? 0;
    const onTimePct =
      completed.length > 0
        ? Math.round((onTime / completed.length) * 100)
        : stored?.onTimePct ?? null;
    const finalComplaints = dAlerts.length > 0 ? complaints : stored?.complaints ?? 0;
    const finalSos = dAlerts.length > 0 ? sosIncidents : stored?.sosIncidents ?? 0;

    let rating = stored?.rating ?? 0;
    if (tripsDone > 0) {
      const otpScore = (onTimePct ?? 100) / 20;
      const penalty = Math.min(2.5, finalComplaints * 0.25 + finalSos * 0.75);
      rating = Number(Math.max(1, Math.min(5, otpScore - penalty)).toFixed(1));
    } else if (!rating) {
      rating = drv.status === 'Active' ? 4.5 : 3.0;
    }

    map[drv.id] = {
      tripsDone,
      onTimePct,
      complaints: finalComplaints,
      sosIncidents: finalSos,
      rating,
    };
  }
  return map;
}

export async function loadFleetWorkspaceData(currentUser: UserRecord): Promise<{
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  vendors: VendorRecord[];
  vehicleTypes: VehicleTypeRecord[];
  clients: ClientRecord[];
  zones: ZoneRecord[];
  documents: VendorDocumentRecord[];
  mappings: DriverVehicleMappingRecord[];
  availability: FleetAvailabilityRecord[];
  driverPerformances: Record<string, DriverPerformance>;
}> {
  const [vendors, vehicleTypes, vehicles, drivers, documents, mappings, availability] =
    await Promise.all([
      listScopedVendors(currentUser),
      listVehicleTypes(),
      listScopedVehicles(currentUser),
      listScopedDrivers(currentUser),
      listScopedDocuments(currentUser),
      listScopedMappings(currentUser),
      listScopedAvailability(currentUser),
    ]);

  const [{ clients, zones }, driverPerformances] = await Promise.all([
    listScopedClientsSitesZones(currentUser, vendors),
    computeDriverPerformances(currentUser, drivers),
  ]);

  return {
    vehicles,
    drivers,
    vendors,
    vehicleTypes,
    clients,
    zones,
    documents,
    mappings,
    availability,
    driverPerformances,
  };
}

// ---------------------------------------------------------------------------
// STORAGE & DOCUMENTS FOR VEHICLES / DRIVERS
// ---------------------------------------------------------------------------
export async function uploadFleetDocumentFile(
  entityType: 'vehicle' | 'driver',
  entityId: string,
  docType: string,
  file: File
): Promise<{ fileUrl: string; fileName: string }> {
  const folder = entityType === 'vehicle' ? 'vehicles' : 'drivers';
  const safeType = docType.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `${folder}/${entityId}/${safeType}_${Date.now()}_${safeName}`;
  const sRef = storageRef(storage, storagePath);
  await uploadBytes(sRef, file);
  const fileUrl = await getDownloadURL(sRef);
  return { fileUrl, fileName: file.name };
}

export async function uploadDriverPhotoFile(
  driverId: string,
  file: File
): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `drivers/${driverId}/photo_${Date.now()}_${safeName}`;
  const sRef = storageRef(storage, storagePath);
  await uploadBytes(sRef, file);
  return getDownloadURL(sRef);
}

export interface CreateFleetDocumentInput {
  entityType: 'vehicle' | 'driver';
  entityId: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  docType: string;
  docNumber?: string;
  issueDate?: string;
  expiryDate?: string;
  fileUrl: string;
  fileName?: string;
  existingDocs: VendorDocumentRecord[];
  vehicle?: VehicleRecord;
  driver?: DriverRecord;
}

export async function createFleetDocumentAndSyncCompliance(
  actorUid: string,
  input: CreateFleetDocumentInput
): Promise<VendorDocumentRecord> {
  const sameTypeDocs = input.existingDocs.filter(
    (d) =>
      d.entityType === input.entityType &&
      d.entityId === input.entityId &&
      d.docType === input.docType &&
      !d.isDeleted
  );
  const nextVersion =
    sameTypeDocs.reduce((max, d) => Math.max(max, Number(d.version) || 1), 0) + 1;
  const id = makeDocId('doc', `${input.entityId}_${input.docType}`);

  const docPayload = {
    id,
    entityType: input.entityType,
    entityId: input.entityId,
    ownerVendorId: input.ownerVendorId,
    parentVendorId: input.parentVendorId ?? null,
    docType: input.docType.trim().slice(0, 64),
    docNumber: (input.docNumber ?? '').trim().slice(0, 64),
    issueDate: (input.issueDate ?? '').trim().slice(0, 32),
    expiryDate: (input.expiryDate ?? '').trim().slice(0, 32),
    fileUrl: input.fileUrl.trim().slice(0, 1024),
    fileName: (input.fileName ?? '').trim().slice(0, 200),
    status: 'Pending' as const,
    reviewedBy: null,
    rejectReason: '',
    version: nextVersion,
    ...buildCreateAuditFields(actorUid),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'documents', id), docPayload);

    const updatedDocs: VendorDocumentRecord[] = [
      ...input.existingDocs,
      { ...docPayload, reviewedBy: undefined, createdAt: null, updatedAt: null },
    ];

    if (input.entityType === 'vehicle' && input.vehicle) {
      const evalRes = evaluateVehicleCompliance(input.vehicle, updatedDocs);
      batch.update(doc(db, 'vehicles', input.vehicle.id), {
        complianceStatus: evalRes.complianceStatus,
        allocatable: evalRes.allocatable,
        ...buildUpdateAuditFields(actorUid),
      });
    } else if (input.entityType === 'driver' && input.driver) {
      const evalRes = evaluateDriverCompliance(input.driver, updatedDocs);
      batch.update(doc(db, 'drivers', input.driver.id), {
        complianceStatus: evalRes.complianceStatus,
        allocatable: evalRes.allocatable,
        ...buildUpdateAuditFields(actorUid),
      });
    }

    await batch.commit();
    await writeAuditLog({
      userId: actorUid,
      action: 'FLEET_DOCUMENT_UPLOADED',
      entity: 'documents',
      entityId: id,
      after: {
        entityType: input.entityType,
        entityId: input.entityId,
        docType: docPayload.docType,
        expiryDate: docPayload.expiryDate,
        version: nextVersion,
      },
    });
    return { ...docPayload, reviewedBy: undefined, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `documents/${id}`);
  }
}

export async function reviewFleetDocumentAndSync(
  actorUid: string,
  docRecord: VendorDocumentRecord,
  decision: 'Verified' | 'Rejected',
  rejectReason: string | undefined,
  existingDocs: VendorDocumentRecord[],
  asset: { vehicle?: VehicleRecord; driver?: DriverRecord }
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'documents', docRecord.id), {
      status: decision,
      reviewedBy: actorUid,
      rejectReason: decision === 'Rejected' ? (rejectReason ?? 'Invalid document').slice(0, 300) : '',
      ...buildUpdateAuditFields(actorUid),
    });

    const updatedDocs = existingDocs.map((d) =>
      d.id === docRecord.id ? { ...d, status: decision, rejectReason: rejectReason ?? '' } : d
    );

    if (docRecord.entityType === 'vehicle' && asset.vehicle) {
      const evalRes = evaluateVehicleCompliance(asset.vehicle, updatedDocs);
      batch.update(doc(db, 'vehicles', asset.vehicle.id), {
        complianceStatus: evalRes.complianceStatus,
        allocatable: evalRes.allocatable,
        ...buildUpdateAuditFields(actorUid),
      });
    } else if (docRecord.entityType === 'driver' && asset.driver) {
      const evalRes = evaluateDriverCompliance(asset.driver, updatedDocs);
      batch.update(doc(db, 'drivers', asset.driver.id), {
        complianceStatus: evalRes.complianceStatus,
        allocatable: evalRes.allocatable,
        ...buildUpdateAuditFields(actorUid),
      });
    }

    await batch.commit();
    await writeAuditLog({
      userId: actorUid,
      action: decision === 'Verified' ? 'FLEET_DOC_VERIFIED' : 'FLEET_DOC_REJECTED',
      entity: 'documents',
      entityId: docRecord.id,
      before: { status: docRecord.status },
      after: { status: decision, rejectReason: rejectReason ?? '' },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `documents/${docRecord.id}`);
  }
}

// ---------------------------------------------------------------------------
// VEHICLE CRUD + DEFAULT DRIVER MAPPING + DUTY CHECK-IN
// ---------------------------------------------------------------------------
export interface VehicleInput {
  regNo: string;
  vehicleTypeId: string;
  make?: string;
  model?: string;
  year?: number | null;
  fuelType: FuelType;
  seatingCapacity: number;
  colour?: string;
  ownerVendorId: string;
  gpsDeviceId?: string;
  status: VehicleStatus;
  complianceStatus: FleetComplianceStatus;
  assignedClientIds: string[];
  assignedZoneIds: string[];
  defaultDriverId: string | null;
  notes?: string;
}

export async function saveVehicle(
  actorUid: string,
  input: VehicleInput,
  context: {
    editingVehicle?: VehicleRecord | null;
    vendors: VendorRecord[];
    drivers: DriverRecord[];
    documents: VendorDocumentRecord[];
    existingVehicles: VehicleRecord[];
    existingMappings: DriverVehicleMappingRecord[];
  }
): Promise<VehicleRecord> {
  const cleanRegNo = normalizeRegNo(input.regNo);
  if (cleanRegNo.length < 4) {
    throw new Error('Registration number must be at least 4 characters.');
  }

  const duplicate = context.existingVehicles.find(
    (v) =>
      !v.isDeleted &&
      normalizeRegNo(v.regNo) === cleanRegNo &&
      v.id !== context.editingVehicle?.id
  );
  if (duplicate) {
    throw new Error(`Registration number "${cleanRegNo}" already exists in the fleet.`);
  }

  const ownerVendor = context.vendors.find((v) => v.id === input.ownerVendorId);
  if (!ownerVendor) {
    throw new Error('Selected owner vendor / sub-vendor was not found.');
  }
  const parentVendorId =
    ownerVendor.level === 'subvendor' ? ownerVendor.parentVendorId ?? null : null;

  const id = context.editingVehicle?.id ?? makeDocId('veh', cleanRegNo);

  const evalResult = evaluateVehicleCompliance(
    {
      id,
      status: input.status,
      complianceStatus: input.complianceStatus,
    },
    context.documents
  );

  const prevDriverId = context.editingVehicle?.defaultDriverId ?? null;
  const nextDriverId = input.defaultDriverId || null;
  const nextDriver = nextDriverId
    ? context.drivers.find((d) => d.id === nextDriverId) ?? null
    : null;

  const basePayload = {
    id,
    regNo: cleanRegNo,
    vehicleTypeId: input.vehicleTypeId,
    make: (input.make ?? '').trim().slice(0, 60),
    model: (input.model ?? '').trim().slice(0, 60),
    year: input.year ? Number(input.year) : null,
    fuelType: input.fuelType,
    seatingCapacity: Math.max(1, Math.min(80, Number(input.seatingCapacity) || 4)),
    colour: (input.colour ?? '').trim().slice(0, 40),
    ownerVendorId: ownerVendor.id,
    parentVendorId,
    gpsDeviceId: (input.gpsDeviceId ?? '').trim().slice(0, 64),
    status: input.status,
    assignedClientIds: Array.from(new Set(input.assignedClientIds)).slice(0, 100),
    assignedZoneIds: Array.from(new Set(input.assignedZoneIds)).slice(0, 200),
    defaultDriverId: nextDriverId,
    currentDutyDriverId: context.editingVehicle?.currentDutyDriverId ?? null,
    currentDutyDate: context.editingVehicle?.currentDutyDate ?? null,
    currentDutyCheckInAt: context.editingVehicle?.currentDutyCheckInAt ?? null,
    lastPhoneLocation: context.editingVehicle?.lastPhoneLocation ?? null,
    complianceStatus: evalResult.complianceStatus,
    allocatable: evalResult.allocatable,
    notes: (input.notes ?? '').trim().slice(0, 500),
  };

  try {
    const batch = writeBatch(db);
    const vehRef = doc(db, 'vehicles', id);

    if (context.editingVehicle) {
      batch.update(vehRef, {
        ...basePayload,
        isActive: input.status === 'Active',
        ...buildUpdateAuditFields(actorUid),
      });
    } else {
      batch.set(vehRef, {
        ...basePayload,
        ...buildCreateAuditFields(actorUid),
        isActive: input.status === 'Active',
      });
    }

    // Maintain default driver attachment & mapping history
    if (prevDriverId !== nextDriverId) {
      const nowIso = new Date().toISOString();

      // Close previous active default mappings for this vehicle
      const openMappings = context.existingMappings.filter(
        (m) =>
          !m.isDeleted &&
          m.vehicleId === id &&
          m.mappingType === 'DEFAULT_ASSIGNMENT' &&
          m.isCurrent
      );
      for (const om of openMappings) {
        batch.update(doc(db, 'driverVehicleMappings', om.id), {
          isCurrent: false,
          assignedTo: nowIso,
          ...buildUpdateAuditFields(actorUid),
        });
      }

      if (prevDriverId) {
        const oldDriver = context.drivers.find((d) => d.id === prevDriverId);
        if (oldDriver && oldDriver.defaultVehicleId === id) {
          batch.update(doc(db, 'drivers', prevDriverId), {
            defaultVehicleId: null,
            ...buildUpdateAuditFields(actorUid),
          });
        }
      }

      if (nextDriverId && nextDriver) {
        batch.update(doc(db, 'drivers', nextDriverId), {
          defaultVehicleId: id,
          ...buildUpdateAuditFields(actorUid),
        });
        const mapId = makeDocId('map', `${id}_${nextDriverId}`);
        batch.set(doc(db, 'driverVehicleMappings', mapId), {
          id: mapId,
          vehicleId: id,
          regNo: cleanRegNo,
          driverId: nextDriverId,
          driverName: nextDriver.name,
          ownerVendorId: ownerVendor.id,
          parentVendorId,
          mappingType: 'DEFAULT_ASSIGNMENT',
          dutyDate: null,
          assignedFrom: nowIso,
          assignedTo: null,
          isCurrent: true,
          locationSource: basePayload.gpsDeviceId ? 'GPS_DEVICE' : 'DRIVER_PHONE',
          notes: 'Default driver assignment from Fleet Management',
          ...buildCreateAuditFields(actorUid),
        });
      }
    }

    await batch.commit();
    await writeAuditLog({
      userId: actorUid,
      action: context.editingVehicle ? 'VEHICLE_UPDATED' : 'VEHICLE_CREATED',
      entity: 'vehicles',
      entityId: id,
      after: {
        regNo: cleanRegNo,
        ownerVendorId: ownerVendor.id,
        status: input.status,
        complianceStatus: evalResult.complianceStatus,
        allocatable: evalResult.allocatable,
      },
    });

    return {
      ...basePayload,
      isActive: input.status === 'Active',
      isDeleted: false,
      createdBy: context.editingVehicle?.createdBy ?? actorUid,
      updatedBy: actorUid,
      createdAt: context.editingVehicle?.createdAt ?? null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(
      err,
      context.editingVehicle ? OperationType.UPDATE : OperationType.CREATE,
      `vehicles/${id}`
    );
  }
}

export async function recordDailyDutyCheckIn(
  actorUid: string,
  params: {
    vehicle: VehicleRecord;
    driver: DriverRecord;
    dutyDate: string;
    lat?: number;
    lng?: number;
    existingMappings: DriverVehicleMappingRecord[];
    notes?: string;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const mapId = makeDocId('duty', `${params.vehicle.id}_${params.driver.id}`);

  try {
    const batch = writeBatch(db);

    const openDutyMappings = params.existingMappings.filter(
      (m) =>
        !m.isDeleted &&
        m.vehicleId === params.vehicle.id &&
        m.mappingType === 'DAILY_DUTY_CHECKIN' &&
        m.isCurrent
    );
    for (const m of openDutyMappings) {
      batch.update(doc(db, 'driverVehicleMappings', m.id), {
        isCurrent: false,
        assignedTo: nowIso,
        ...buildUpdateAuditFields(actorUid),
      });
    }

    const phoneLoc =
      typeof params.lat === 'number' &&
      typeof params.lng === 'number' &&
      !Number.isNaN(params.lat) &&
      !Number.isNaN(params.lng)
        ? {
            lat: params.lat,
            lng: params.lng,
            updatedAt: nowIso,
            driverId: params.driver.id,
          }
        : params.vehicle.lastPhoneLocation ?? null;

    batch.update(doc(db, 'vehicles', params.vehicle.id), {
      currentDutyDriverId: params.driver.id,
      currentDutyDate: params.dutyDate,
      currentDutyCheckInAt: nowIso,
      lastPhoneLocation: phoneLoc,
      ...buildUpdateAuditFields(actorUid),
    });

    batch.update(doc(db, 'drivers', params.driver.id), {
      currentDutyVehicleId: params.vehicle.id,
      currentDutyDate: params.dutyDate,
      ...buildUpdateAuditFields(actorUid),
    });

    batch.set(doc(db, 'driverVehicleMappings', mapId), {
      id: mapId,
      vehicleId: params.vehicle.id,
      regNo: params.vehicle.regNo,
      driverId: params.driver.id,
      driverName: params.driver.name,
      ownerVendorId: params.vehicle.ownerVendorId,
      parentVendorId: params.vehicle.parentVendorId ?? null,
      mappingType: 'DAILY_DUTY_CHECKIN',
      dutyDate: params.dutyDate,
      assignedFrom: nowIso,
      assignedTo: null,
      isCurrent: true,
      locationSource: 'DRIVER_PHONE',
      notes: (params.notes ?? 'Duty check-in (phone GPS)').slice(0, 300),
      ...buildCreateAuditFields(actorUid),
    });

    await batch.commit();
    await writeAuditLog({
      userId: actorUid,
      action: 'DUTY_CHECK_IN_RECORDED',
      entity: 'driverVehicleMappings',
      entityId: mapId,
      after: {
        vehicleId: params.vehicle.id,
        regNo: params.vehicle.regNo,
        driverId: params.driver.id,
        dutyDate: params.dutyDate,
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `vehicles/${params.vehicle.id}`);
  }
}

// ---------------------------------------------------------------------------
// DRIVER CRUD
// ---------------------------------------------------------------------------
export interface DriverInput {
  name: string;
  phone: string;
  alternatePhone?: string;
  email?: string;
  dob?: string;
  bloodGroup?: string;
  address?: string;
  photoUrl?: string | null;
  licenceNo: string;
  licenceType?: string;
  licenceExpiry: string;
  aadhaarLast4?: string;
  policeVerificationStatus: PoliceVerificationStatus;
  backgroundCheckStatus: BackgroundCheckStatus;
  badgeNumber?: string;
  ownerVendorId: string;
  status: DriverStatus;
  joiningDate?: string;
  defaultVehicleId: string | null;
  notes?: string;
}

export async function saveDriver(
  actorUid: string,
  input: DriverInput,
  context: {
    editingDriver?: DriverRecord | null;
    vendors: VendorRecord[];
    vehicles: VehicleRecord[];
    documents: VendorDocumentRecord[];
    existingDrivers: DriverRecord[];
    existingMappings: DriverVehicleMappingRecord[];
  }
): Promise<DriverRecord> {
  const cleanLicence = input.licenceNo.trim().toUpperCase().slice(0, 40);
  if (cleanLicence.length < 4) {
    throw new Error('Driving licence number must be at least 4 characters.');
  }

  const duplicate = context.existingDrivers.find(
    (d) =>
      !d.isDeleted &&
      d.licenceNo.trim().toUpperCase() === cleanLicence &&
      d.id !== context.editingDriver?.id
  );
  if (duplicate) {
    throw new Error(`Driving licence "${cleanLicence}" already exists.`);
  }

  const ownerVendor = context.vendors.find((v) => v.id === input.ownerVendorId);
  if (!ownerVendor) {
    throw new Error('Selected owner vendor / sub-vendor was not found.');
  }
  const parentVendorId =
    ownerVendor.level === 'subvendor' ? ownerVendor.parentVendorId ?? null : null;

  const id = context.editingDriver?.id ?? makeDocId('drv', input.name);
  const cleanAadhaarLast4 = input.aadhaarLast4 ? sanitizeAadhaarLast4(input.aadhaarLast4) : '';

  const evalResult = evaluateDriverCompliance(
    {
      id,
      status: input.status,
      complianceStatus:
        input.status === 'Pending Compliance' ? 'Pending Compliance' : 'Compliant',
      licenceExpiry: input.licenceExpiry,
      policeVerificationStatus: input.policeVerificationStatus,
      backgroundCheckStatus: input.backgroundCheckStatus,
    },
    context.documents
  );

  const prevVehicleId = context.editingDriver?.defaultVehicleId ?? null;
  const nextVehicleId = input.defaultVehicleId || null;
  const nextVehicle = nextVehicleId
    ? context.vehicles.find((v) => v.id === nextVehicleId) ?? null
    : null;

  const basePayload = {
    id,
    name: input.name.trim().slice(0, 120),
    phone: input.phone.trim().slice(0, 24),
    alternatePhone: (input.alternatePhone ?? '').trim().slice(0, 24),
    email: (input.email ?? '').trim().toLowerCase().slice(0, 160),
    dob: (input.dob ?? '').trim().slice(0, 32),
    bloodGroup: (input.bloodGroup ?? '').trim().slice(0, 12),
    address: (input.address ?? '').trim().slice(0, 300),
    photoUrl: input.photoUrl ? input.photoUrl.trim().slice(0, 1024) : null,
    licenceNo: cleanLicence,
    licenceType: (input.licenceType ?? 'LMV-TR').trim().slice(0, 40),
    licenceExpiry: input.licenceExpiry.trim().slice(0, 32),
    aadhaarLast4: cleanAadhaarLast4,
    policeVerificationStatus: input.policeVerificationStatus,
    backgroundCheckStatus: input.backgroundCheckStatus,
    badgeNumber: (input.badgeNumber ?? '').trim().slice(0, 40),
    ownerVendorId: ownerVendor.id,
    parentVendorId,
    status: input.status,
    joiningDate: (input.joiningDate ?? getTodayIso()).trim().slice(0, 32),
    defaultVehicleId: nextVehicleId,
    currentDutyVehicleId: context.editingDriver?.currentDutyVehicleId ?? null,
    currentDutyDate: context.editingDriver?.currentDutyDate ?? null,
    complianceStatus: evalResult.complianceStatus,
    allocatable: evalResult.allocatable,
    performance: context.editingDriver?.performance ?? {
      tripsDone: 0,
      onTimePct: null,
      complaints: 0,
      sosIncidents: 0,
      rating: input.status === 'Active' ? 4.5 : 3.0,
    },
    notes: (input.notes ?? '').trim().slice(0, 500),
  };

  try {
    const batch = writeBatch(db);
    const drvRef = doc(db, 'drivers', id);

    if (context.editingDriver) {
      batch.update(drvRef, {
        ...basePayload,
        isActive: input.status === 'Active',
        ...buildUpdateAuditFields(actorUid),
      });
    } else {
      batch.set(drvRef, {
        ...basePayload,
        ...buildCreateAuditFields(actorUid),
        isActive: input.status === 'Active',
      });
    }

    if (prevVehicleId !== nextVehicleId) {
      const nowIso = new Date().toISOString();
      const openMappings = context.existingMappings.filter(
        (m) =>
          !m.isDeleted &&
          m.driverId === id &&
          m.mappingType === 'DEFAULT_ASSIGNMENT' &&
          m.isCurrent
      );
      for (const om of openMappings) {
        batch.update(doc(db, 'driverVehicleMappings', om.id), {
          isCurrent: false,
          assignedTo: nowIso,
          ...buildUpdateAuditFields(actorUid),
        });
      }

      if (prevVehicleId) {
        const oldVeh = context.vehicles.find((v) => v.id === prevVehicleId);
        if (oldVeh && oldVeh.defaultDriverId === id) {
          batch.update(doc(db, 'vehicles', prevVehicleId), {
            defaultDriverId: null,
            ...buildUpdateAuditFields(actorUid),
          });
        }
      }

      if (nextVehicleId && nextVehicle) {
        batch.update(doc(db, 'vehicles', nextVehicleId), {
          defaultDriverId: id,
          ...buildUpdateAuditFields(actorUid),
        });
        const mapId = makeDocId('map', `${nextVehicleId}_${id}`);
        batch.set(doc(db, 'driverVehicleMappings', mapId), {
          id: mapId,
          vehicleId: nextVehicleId,
          regNo: nextVehicle.regNo,
          driverId: id,
          driverName: basePayload.name,
          ownerVendorId: ownerVendor.id,
          parentVendorId,
          mappingType: 'DEFAULT_ASSIGNMENT',
          dutyDate: null,
          assignedFrom: nowIso,
          assignedTo: null,
          isCurrent: true,
          locationSource: nextVehicle.gpsDeviceId ? 'GPS_DEVICE' : 'DRIVER_PHONE',
          notes: 'Default vehicle linked from Driver Profile',
          ...buildCreateAuditFields(actorUid),
        });
      }
    }

    await batch.commit();
    await writeAuditLog({
      userId: actorUid,
      action: context.editingDriver ? 'DRIVER_UPDATED' : 'DRIVER_CREATED',
      entity: 'drivers',
      entityId: id,
      after: {
        name: basePayload.name,
        licenceNo: cleanLicence,
        ownerVendorId: ownerVendor.id,
        status: input.status,
        complianceStatus: evalResult.complianceStatus,
        allocatable: evalResult.allocatable,
      },
    });

    return {
      ...basePayload,
      isActive: input.status === 'Active',
      isDeleted: false,
      createdBy: context.editingDriver?.createdBy ?? actorUid,
      updatedBy: actorUid,
      createdAt: context.editingDriver?.createdAt ?? null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(
      err,
      context.editingDriver ? OperationType.UPDATE : OperationType.CREATE,
      `drivers/${id}`
    );
  }
}

// ---------------------------------------------------------------------------
// AVAILABILITY CALENDAR (Leave / Maintenance Blocks)
// ---------------------------------------------------------------------------
export async function createAvailabilityBlock(
  actorUid: string,
  input: {
    assetType: 'vehicle' | 'driver' | 'guard';
    assetId: string;
    assetLabel: string;
    ownerVendorId: string;
    parentVendorId: string | null;
    startDate: string;
    endDate: string;
    reason: AvailabilityReason;
    notes?: string;
  }
): Promise<FleetAvailabilityRecord> {
  if (input.endDate < input.startDate) {
    throw new Error('End date cannot be earlier than start date.');
  }
  const id = makeDocId('avail', `${input.assetType}_${input.assetId}`);
  const payload = {
    id,
    assetType: input.assetType,
    assetId: input.assetId,
    assetLabel: input.assetLabel.trim().slice(0, 120),
    ownerVendorId: input.ownerVendorId,
    parentVendorId: input.parentVendorId ?? null,
    startDate: input.startDate.slice(0, 32),
    endDate: input.endDate.slice(0, 32),
    reason: input.reason,
    notes: (input.notes ?? '').trim().slice(0, 300),
    status: 'Active' as const,
    ...buildCreateAuditFields(actorUid),
  };

  try {
    await setDoc(doc(db, 'fleetAvailability', id), payload);
    await writeAuditLog({
      userId: actorUid,
      action: 'FLEET_AVAILABILITY_BLOCKED',
      entity: 'fleetAvailability',
      entityId: id,
      after: {
        assetType: payload.assetType,
        assetId: payload.assetId,
        startDate: payload.startDate,
        endDate: payload.endDate,
        reason: payload.reason,
      },
    });
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `fleetAvailability/${id}`);
  }
}

export async function cancelAvailabilityBlock(
  actorUid: string,
  block: FleetAvailabilityRecord
): Promise<void> {
  try {
    await updateDoc(doc(db, 'fleetAvailability', block.id), {
      status: 'Cancelled',
      isActive: false,
      ...buildUpdateAuditFields(actorUid),
    });
    await writeAuditLog({
      userId: actorUid,
      action: 'FLEET_AVAILABILITY_CANCELLED',
      entity: 'fleetAvailability',
      entityId: block.id,
      before: { status: block.status },
      after: { status: 'Cancelled' },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `fleetAvailability/${block.id}`);
  }
}

// ---------------------------------------------------------------------------
// BULK EXCEL VALIDATION + ERROR REPORT + BATCH IMPORT
// ---------------------------------------------------------------------------
export interface BulkImportValidationErrorRow {
  rowNumber: number;
  raw: Record<string, unknown>;
  errors: string[];
}

export interface VehicleBulkValidationResult {
  validPayloads: VehicleInput[];
  errorRows: BulkImportValidationErrorRow[];
}

export function validateVehicleExcelRows(
  rows: Record<string, unknown>[],
  context: {
    existingVehicles: VehicleRecord[];
    vendors: VendorRecord[];
    vehicleTypes: VehicleTypeRecord[];
    clients: ClientRecord[];
    zones: ZoneRecord[];
  }
): VehicleBulkValidationResult {
  const existingRegSet = new Set(
    context.existingVehicles.filter((v) => !v.isDeleted).map((v) => normalizeRegNo(v.regNo))
  );
  const seenInFile = new Set<string>();
  const validPayloads: VehicleInput[] = [];
  const errorRows: BulkImportValidationErrorRow[] = [];

  const validFuels: FuelType[] = ['PETROL', 'DIESEL', 'CNG', 'EV', 'HYBRID'];
  const validStatuses: VehicleStatus[] = ['Active', 'Under Maintenance', 'Inactive', 'Blocked'];

  rows.forEach((raw, idx) => {
    const rowNumber = idx + 2; // Excel row 1 is header
    const errs: string[] = [];

    const regNoRaw = String(raw.regNo ?? raw['Reg No'] ?? raw.Registration ?? '').trim();
    const regNo = normalizeRegNo(regNoRaw);
    if (!regNo || regNo.length < 4) {
      errs.push('Missing or invalid regNo (min 4 chars)');
    } else if (existingRegSet.has(regNo)) {
      errs.push(`Duplicate regNo "${regNo}" already exists in fleet`);
    } else if (seenInFile.has(regNo)) {
      errs.push(`Duplicate regNo "${regNo}" inside Excel file`);
    }

    const vtQuery = String(raw.vehicleType ?? raw.vehicleTypeCode ?? raw.VehicleType ?? '')
      .trim()
      .toLowerCase();
    const matchedVt = context.vehicleTypes.find(
      (vt) =>
        vt.id.toLowerCase() === vtQuery ||
        vt.code.toLowerCase() === vtQuery ||
        vt.name.toLowerCase() === vtQuery
    );
    if (!matchedVt) {
      errs.push(`Unknown vehicleType "${vtQuery || '(blank)'}"`);
    }

    const vendorQuery = String(raw.vendorCode ?? raw.ownerVendor ?? raw.Vendor ?? '')
      .trim()
      .toLowerCase();
    const matchedVendor = context.vendors.find(
      (v) =>
        !v.isDeleted &&
        (v.id.toLowerCase() === vendorQuery ||
          v.code.toLowerCase() === vendorQuery ||
          v.legalName.toLowerCase() === vendorQuery)
    );
    if (!matchedVendor) {
      errs.push(`Unknown or out-of-scope vendor "${vendorQuery || '(blank)'}"`);
    }

    const fuelRaw = String(raw.fuelType ?? raw.fuel ?? matchedVt?.fuelType ?? 'DIESEL')
      .trim()
      .toUpperCase() as FuelType;
    if (!validFuels.includes(fuelRaw)) {
      errs.push(`Invalid fuelType "${fuelRaw}" (use PETROL/DIESEL/CNG/EV/HYBRID)`);
    }

    const seatsRaw = raw.seatingCapacity ?? raw.seats;
    const seats = seatsRaw ? Number(seatsRaw) : matchedVt?.usableSeats ?? 4;
    if (Number.isNaN(seats) || seats < 1 || seats > 80) {
      errs.push('Invalid seatingCapacity (must be 1..80)');
    }

    const yearRaw = String(raw.year ?? '').trim();
    const year = yearRaw ? Number(yearRaw) : null;
    if (yearRaw && (Number.isNaN(year) || (year as number) < 1990 || (year as number) > 2050)) {
      errs.push('Invalid year (1990..2050)');
    }

    const statusRaw = String(raw.status ?? 'Active').trim();
    const matchedStatus =
      validStatuses.find((s) => s.toLowerCase() === statusRaw.toLowerCase()) ?? null;
    if (!matchedStatus) {
      errs.push(`Invalid status "${statusRaw}" (use Active, Under Maintenance, Inactive, Blocked)`);
    }

    const clientCodesRaw = String(raw.clientCodes ?? raw.clients ?? '')
      .split(/[,;|]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const assignedClientIds: string[] = [];
    for (const cKey of clientCodesRaw) {
      const c = context.clients.find(
        (cl) => cl.code.toLowerCase() === cKey || cl.name.toLowerCase() === cKey || cl.id === cKey
      );
      if (c) assignedClientIds.push(c.id);
      else errs.push(`Unknown client "${cKey}"`);
    }

    const zoneCodesRaw = String(raw.zoneCodes ?? raw.zones ?? '')
      .split(/[,;|]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const assignedZoneIds: string[] = [];
    for (const zKey of zoneCodesRaw) {
      const z = context.zones.find(
        (zn) => zn.code.toLowerCase() === zKey || zn.name.toLowerCase() === zKey || zn.id === zKey
      );
      if (z) assignedZoneIds.push(z.id);
      else errs.push(`Unknown zone "${zKey}"`);
    }

    if (errs.length > 0 || !matchedVt || !matchedVendor || !matchedStatus) {
      errorRows.push({ rowNumber, raw, errors: errs });
    } else {
      seenInFile.add(regNo);
      validPayloads.push({
        regNo,
        vehicleTypeId: matchedVt.id,
        make: String(raw.make ?? '').trim(),
        model: String(raw.model ?? '').trim(),
        year,
        fuelType: fuelRaw,
        seatingCapacity: seats,
        colour: String(raw.colour ?? raw.color ?? '').trim(),
        ownerVendorId: matchedVendor.id,
        gpsDeviceId: String(raw.gpsDeviceId ?? '').trim(),
        status: matchedStatus,
        complianceStatus: matchedStatus === 'Active' ? 'Compliant' : 'Pending Compliance',
        assignedClientIds,
        assignedZoneIds,
        defaultDriverId: null,
        notes: String(raw.notes ?? '').trim(),
      });
    }
  });

  return { validPayloads, errorRows };
}

export async function bulkImportVehicles(
  actorUid: string,
  payloads: VehicleInput[],
  vendors: VendorRecord[]
): Promise<number> {
  if (payloads.length === 0) return 0;
  const vendorMap = new Map(vendors.map((v) => [v.id, v]));

  const chunkSize = 200;
  for (let i = 0; i < payloads.length; i += chunkSize) {
    const chunk = payloads.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const id = makeDocId('veh', item.regNo);
      const owner = vendorMap.get(item.ownerVendorId);
      const parentVendorId = owner?.level === 'subvendor' ? owner.parentVendorId ?? null : null;
      const allocatable = item.status === 'Active' && item.complianceStatus === 'Compliant';
      batch.set(doc(db, 'vehicles', id), {
        id,
        regNo: item.regNo,
        vehicleTypeId: item.vehicleTypeId,
        make: (item.make ?? '').slice(0, 60),
        model: (item.model ?? '').slice(0, 60),
        year: item.year ?? null,
        fuelType: item.fuelType,
        seatingCapacity: item.seatingCapacity,
        colour: (item.colour ?? '').slice(0, 40),
        ownerVendorId: item.ownerVendorId,
        parentVendorId,
        gpsDeviceId: (item.gpsDeviceId ?? '').slice(0, 64),
        status: item.status,
        assignedClientIds: item.assignedClientIds,
        assignedZoneIds: item.assignedZoneIds,
        defaultDriverId: null,
        currentDutyDriverId: null,
        currentDutyDate: null,
        currentDutyCheckInAt: null,
        lastPhoneLocation: null,
        complianceStatus: item.complianceStatus,
        allocatable,
        notes: (item.notes ?? '').slice(0, 500),
        ...buildCreateAuditFields(actorUid),
        isActive: item.status === 'Active',
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'vehicles');
    }
  }

  await writeAuditLog({
    userId: actorUid,
    action: 'VEHICLES_BULK_IMPORTED',
    entity: 'vehicles',
    entityId: 'bulk',
    after: { count: payloads.length },
  });
  return payloads.length;
}

export interface DriverBulkValidationResult {
  validPayloads: DriverInput[];
  errorRows: BulkImportValidationErrorRow[];
}

export function validateDriverExcelRows(
  rows: Record<string, unknown>[],
  context: {
    existingDrivers: DriverRecord[];
    vendors: VendorRecord[];
  }
): DriverBulkValidationResult {
  const existingLicenceSet = new Set(
    context.existingDrivers
      .filter((d) => !d.isDeleted)
      .map((d) => d.licenceNo.trim().toUpperCase())
  );
  const seenLicenceInFile = new Set<string>();
  const validPayloads: DriverInput[] = [];
  const errorRows: BulkImportValidationErrorRow[] = [];

  const validStatuses: DriverStatus[] = ['Active', 'Inactive', 'Blocked', 'Pending Compliance'];
  const validPv: PoliceVerificationStatus[] = ['Pending', 'Verified', 'Expired', 'Rejected'];
  const validBgv: BackgroundCheckStatus[] = ['Pending', 'Verified', 'Failed', 'Not Initiated'];

  rows.forEach((raw, idx) => {
    const rowNumber = idx + 2;
    const errs: string[] = [];

    const name = String(raw.name ?? raw.Name ?? '').trim();
    if (name.length < 2) errs.push('Missing driver name (min 2 chars)');

    const phone = String(raw.phone ?? raw.Phone ?? '').trim();
    if (phone.length < 6) errs.push('Missing or invalid phone (min 6 chars)');

    const licenceNo = String(raw.licenceNo ?? raw.licenseNo ?? raw.DL ?? '')
      .trim()
      .toUpperCase();
    if (licenceNo.length < 4) {
      errs.push('Missing licenceNo (min 4 chars)');
    } else if (existingLicenceSet.has(licenceNo)) {
      errs.push(`Duplicate licenceNo "${licenceNo}" already exists`);
    } else if (seenLicenceInFile.has(licenceNo)) {
      errs.push(`Duplicate licenceNo "${licenceNo}" inside Excel file`);
    }

    const licenceExpiry = String(raw.licenceExpiry ?? raw.licenseExpiry ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(licenceExpiry)) {
      errs.push('Invalid licenceExpiry (expected YYYY-MM-DD)');
    }

    const vendorQuery = String(raw.vendorCode ?? raw.ownerVendor ?? raw.Vendor ?? '')
      .trim()
      .toLowerCase();
    const matchedVendor = context.vendors.find(
      (v) =>
        !v.isDeleted &&
        (v.id.toLowerCase() === vendorQuery ||
          v.code.toLowerCase() === vendorQuery ||
          v.legalName.toLowerCase() === vendorQuery)
    );
    if (!matchedVendor) {
      errs.push(`Unknown or out-of-scope vendor "${vendorQuery || '(blank)'}"`);
    }

    const aadhaarRaw = String(raw.aadhaarLast4 ?? raw.aadhaar ?? '').trim();
    let aadhaarLast4 = '';
    if (aadhaarRaw) {
      const digitsOnly = aadhaarRaw.replace(/\D/g, '');
      if (digitsOnly.length < 4) {
        errs.push('aadhaarLast4 must have 4 digits');
      } else {
        aadhaarLast4 = digitsOnly.slice(-4);
      }
    }

    const pvRaw = String(raw.policeVerificationStatus ?? 'Pending').trim();
    const matchedPv =
      validPv.find((s) => s.toLowerCase() === pvRaw.toLowerCase()) ?? null;
    if (!matchedPv) errs.push(`Invalid policeVerificationStatus "${pvRaw}"`);

    const bgvRaw = String(raw.backgroundCheckStatus ?? 'Pending').trim();
    const matchedBgv =
      validBgv.find((s) => s.toLowerCase() === bgvRaw.toLowerCase()) ?? null;
    if (!matchedBgv) errs.push(`Invalid backgroundCheckStatus "${bgvRaw}"`);

    const statusRaw = String(raw.status ?? 'Active').trim();
    const matchedStatus =
      validStatuses.find((s) => s.toLowerCase() === statusRaw.toLowerCase()) ?? null;
    if (!matchedStatus) errs.push(`Invalid status "${statusRaw}"`);

    if (errs.length > 0 || !matchedVendor || !matchedPv || !matchedBgv || !matchedStatus) {
      errorRows.push({ rowNumber, raw, errors: errs });
    } else {
      seenLicenceInFile.add(licenceNo);
      validPayloads.push({
        name,
        phone,
        alternatePhone: String(raw.alternatePhone ?? '').trim(),
        email: String(raw.email ?? '').trim().toLowerCase(),
        dob: String(raw.dob ?? '').trim(),
        bloodGroup: String(raw.bloodGroup ?? '').trim(),
        address: String(raw.address ?? '').trim(),
        photoUrl: null,
        licenceNo,
        licenceType: String(raw.licenceType ?? 'LMV-TR').trim(),
        licenceExpiry,
        aadhaarLast4,
        policeVerificationStatus: matchedPv,
        backgroundCheckStatus: matchedBgv,
        badgeNumber: String(raw.badgeNumber ?? '').trim(),
        ownerVendorId: matchedVendor.id,
        status: matchedStatus,
        joiningDate: String(raw.joiningDate ?? getTodayIso()).trim(),
        defaultVehicleId: null,
        notes: String(raw.notes ?? '').trim(),
      });
    }
  });

  return { validPayloads, errorRows };
}

export async function bulkImportDrivers(
  actorUid: string,
  payloads: DriverInput[],
  vendors: VendorRecord[]
): Promise<number> {
  if (payloads.length === 0) return 0;
  const vendorMap = new Map(vendors.map((v) => [v.id, v]));
  const todayIso = getTodayIso();

  const chunkSize = 200;
  for (let i = 0; i < payloads.length; i += chunkSize) {
    const chunk = payloads.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const id = makeDocId('drv', item.name);
      const owner = vendorMap.get(item.ownerVendorId);
      const parentVendorId = owner?.level === 'subvendor' ? owner.parentVendorId ?? null : null;
      const evalRes = evaluateDriverCompliance(
        {
          id,
          status: item.status,
          complianceStatus:
            item.status === 'Pending Compliance' ? 'Pending Compliance' : 'Compliant',
          licenceExpiry: item.licenceExpiry,
          policeVerificationStatus: item.policeVerificationStatus,
          backgroundCheckStatus: item.backgroundCheckStatus,
        },
        [],
        todayIso
      );

      batch.set(doc(db, 'drivers', id), {
        id,
        name: item.name.slice(0, 120),
        phone: item.phone.slice(0, 24),
        alternatePhone: (item.alternatePhone ?? '').slice(0, 24),
        email: (item.email ?? '').slice(0, 160),
        dob: (item.dob ?? '').slice(0, 32),
        bloodGroup: (item.bloodGroup ?? '').slice(0, 12),
        address: (item.address ?? '').slice(0, 300),
        photoUrl: null,
        licenceNo: item.licenceNo.slice(0, 40),
        licenceType: (item.licenceType ?? 'LMV-TR').slice(0, 40),
        licenceExpiry: item.licenceExpiry.slice(0, 32),
        aadhaarLast4: item.aadhaarLast4 ?? '',
        policeVerificationStatus: item.policeVerificationStatus,
        backgroundCheckStatus: item.backgroundCheckStatus,
        badgeNumber: (item.badgeNumber ?? '').slice(0, 40),
        ownerVendorId: item.ownerVendorId,
        parentVendorId,
        status: item.status,
        joiningDate: (item.joiningDate ?? todayIso).slice(0, 32),
        defaultVehicleId: null,
        currentDutyVehicleId: null,
        currentDutyDate: null,
        complianceStatus: evalRes.complianceStatus,
        allocatable: evalRes.allocatable,
        performance: {
          tripsDone: 0,
          onTimePct: null,
          complaints: 0,
          sosIncidents: 0,
          rating: item.status === 'Active' ? 4.5 : 3.0,
        },
        notes: (item.notes ?? '').slice(0, 500),
        ...buildCreateAuditFields(actorUid),
        isActive: item.status === 'Active',
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'drivers');
    }
  }

  await writeAuditLog({
    userId: actorUid,
    action: 'DRIVERS_BULK_IMPORTED',
    entity: 'drivers',
    entityId: 'bulk',
    after: { count: payloads.length },
  });
  return payloads.length;
}
