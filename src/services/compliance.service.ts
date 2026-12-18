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
import {
  listScopedClientsSitesZones,
  listScopedDocuments,
  listScopedVendors,
} from './vendors.service';
import {
  getPlusDaysIso,
  getTodayIso,
  listScopedDrivers,
  listScopedVehicles,
} from './fleet.service';
import { listScopedGuards } from './guards.service';
import { emitDomainNotification } from './notifications.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../types/auth';
import type { DriverRecord, FleetComplianceStatus, VehicleRecord } from '../types/fleet';
import type { GuardRecord } from '../types/guard';
import type { ComplianceDocWorkflowStatus, VendorDocumentRecord } from '../types/vendor';
import {
  STANDARD_COMPLIANCE_DOC_TYPES,
  type ComplianceAssetEntityType,
  type ComplianceDocEntityCategory,
  type ComplianceDocTypeRecord,
  type ComplianceStatusLabel,
  type DailyComplianceCheckSummary,
  type EntityComplianceReport,
  type VendorComplianceBreakdown,
} from '../types/compliance';

export const MAX_COMPLIANCE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_COMPLIANCE_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
] as const;

function makeId(prefix: string, seed: string): string {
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

// Canonicalize docType names across Phases 3, 5, and 6 so uploaded docs map cleanly
const DOC_ALIAS_MAP: Record<string, string> = {
  fitness: 'fitness_certificate',
  fitness_certificate: 'fitness_certificate',
  puc: 'puc',
  insurance: 'insurance',
  rc: 'rc',
  permit: 'permit',
  national_permit: 'commercial_taxi_permit',
  commercial_taxi_permit: 'commercial_taxi_permit',
  road_tax: 'road_tax',
  gps_certificate: 'gps_panic_button_certificate',
  gps_panic_button_certificate: 'gps_panic_button_certificate',
  driving_licence: 'driving_licence',
  police_verification: 'police_verification',
  medical_fitness: 'medical_fitness',
  aadhaar_kyc_masked: 'aadhaar_id_proof',
  aadhaar_id_proof: 'aadhaar_id_proof',
  badge_certificate: 'badge',
  badge: 'badge',
  bgv_report: 'background_verification_report',
  background_verification_report: 'background_verification_report',
  defensive_driving_certificate: 'training_posh_defensive_driving_certificate',
  training_posh_defensive_driving_certificate: 'training_posh_defensive_driving_certificate',
  agreement: 'agreement',
  gst: 'gst',
  gst_certificate: 'gst',
  pan: 'pan',
  pan_card: 'pan',
  cancelled_cheque: 'cancelled_cheque',
  id_proof: 'id_proof',
  security_licence: 'security_licence',
  security_license: 'security_licence',
  photo: 'photo',
  training_certificate: 'training_certificate',
};

export function normalizeDocTypeKey(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return DOC_ALIAS_MAP[slug] || slug;
}

export function isDocApprovedStatus(status: ComplianceDocWorkflowStatus): boolean {
  return status === 'Approved' || status === 'Verified';
}

export function isDocPendingReviewStatus(status: ComplianceDocWorkflowStatus): boolean {
  return status === 'Uploaded' || status === 'Under Review' || status === 'Pending';
}

export function isDocExpiredStatus(
  docRecord: Pick<VendorDocumentRecord, 'status' | 'expiryDate'>,
  todayIso: string = getTodayIso()
): boolean {
  if (docRecord.status === 'Expired') return true;
  if (docRecord.expiryDate && docRecord.expiryDate < todayIso) return true;
  return false;
}

export function diffDaysFromToday(dateIso?: string, todayIso: string = getTodayIso()): number | null {
  if (!dateIso) return null;
  const targetMs = Date.parse(`${dateIso.slice(0, 10)}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(targetMs) || Number.isNaN(todayMs)) return null;
  return Math.round((targetMs - todayMs) / 86400000);
}

export function validateComplianceFile(file: File): string | null {
  if (file.size > MAX_COMPLIANCE_FILE_BYTES) {
    return `File "${file.name}" exceeds the 5 MB limit (${(file.size / (1024 * 1024)).toFixed(2)} MB).`;
  }
  const lowerName = file.name.toLowerCase();
  const validExt =
    lowerName.endsWith('.pdf') ||
    lowerName.endsWith('.jpg') ||
    lowerName.endsWith('.jpeg') ||
    lowerName.endsWith('.png');
  const validMime = ALLOWED_COMPLIANCE_MIME_TYPES.includes(
    file.type as (typeof ALLOWED_COMPLIANCE_MIME_TYPES)[number]
  );
  if (!validMime && !validExt) {
    return `Unsupported file format for "${file.name}". Only PDF, JPG, and PNG files are allowed.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// CONFIGURABLE DOCUMENT TYPES MASTER
// ---------------------------------------------------------------------------
export async function listComplianceDocTypes(): Promise<ComplianceDocTypeRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'complianceDocTypes'), where('isDeleted', '==', false), limit(200))
    );
    return snap.docs.map((d) => d.data() as ComplianceDocTypeRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'complianceDocTypes');
  }
}

export function getEffectiveDocTypes(
  configuredDocTypes: ComplianceDocTypeRecord[]
): ComplianceDocTypeRecord[] {
  if (configuredDocTypes.length > 0) {
    return configuredDocTypes.filter((d) => d.status === 'active' && !d.isDeleted);
  }
  // Safe read-only fallback before an admin seeds the collection
  return STANDARD_COMPLIANCE_DOC_TYPES.map((s) => ({
    ...s,
    applicableClientIds: [],
    status: 'active' as const,
    isActive: true,
    isDeleted: false,
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: null,
    updatedAt: null,
  }));
}

export async function seedStandardComplianceDocTypes(
  actorUid: string,
  existing: ComplianceDocTypeRecord[]
): Promise<number> {
  const existingKeys = new Set(
    existing.map((d) => `${d.entityType}:${normalizeDocTypeKey(d.name)}`)
  );
  const toCreate = STANDARD_COMPLIANCE_DOC_TYPES.filter(
    (s) => !existingKeys.has(`${s.entityType}:${normalizeDocTypeKey(s.name)}`)
  );
  if (toCreate.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    for (const seed of toCreate) {
      const payload = {
        id: seed.id,
        entityType: seed.entityType,
        code: seed.code,
        name: seed.name,
        mandatory: seed.mandatory,
        hasExpiry: seed.hasExpiry,
        applicableClientIds: [],
        reminderDays: seed.reminderDays,
        status: 'active' as const,
        ...buildCreateAuditFields(actorUid),
      };
      batch.set(doc(db, 'complianceDocTypes', seed.id), payload);
    }
    await batch.commit();
    await writeAuditLog({
      userId: actorUid,
      action: 'COMPLIANCE_DOC_TYPES_SEEDED',
      entity: 'complianceDocTypes',
      entityId: 'standard_seed',
      after: { createdCount: toCreate.length },
    });
    return toCreate.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'complianceDocTypes/seed');
  }
}

export interface SaveComplianceDocTypeInput {
  entityType: ComplianceDocEntityCategory;
  code: string;
  name: string;
  mandatory: boolean;
  hasExpiry: boolean;
  applicableClientIds: string[];
  reminderDays: number[];
  status: 'active' | 'inactive';
}

export async function saveComplianceDocType(
  actorUid: string,
  input: SaveComplianceDocTypeInput,
  existingId?: string
): Promise<ComplianceDocTypeRecord> {
  const cleanCode = input.code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_')
    .slice(0, 48);
  const cleanName = input.name.trim().slice(0, 80);
  const cleanReminders = Array.from(
    new Set(
      (input.reminderDays.length > 0 ? input.reminderDays : [30, 15, 7])
        .map((n) => Math.max(1, Math.min(365, Math.round(Number(n) || 0))))
        .filter((n) => n > 0)
    )
  )
    .sort((a, b) => b - a)
    .slice(0, 10);

  const id = existingId || makeId('cdt', `${input.entityType}_${cleanCode}`);

  try {
    if (existingId) {
      await updateDoc(doc(db, 'complianceDocTypes', existingId), {
        entityType: input.entityType,
        code: cleanCode,
        name: cleanName,
        mandatory: Boolean(input.mandatory),
        hasExpiry: Boolean(input.hasExpiry),
        applicableClientIds: Array.from(new Set(input.applicableClientIds)).slice(0, 200),
        reminderDays: cleanReminders,
        status: input.status,
        isActive: input.status === 'active',
        ...buildUpdateAuditFields(actorUid),
      });
      await writeAuditLog({
        userId: actorUid,
        action: 'COMPLIANCE_DOC_TYPE_UPDATED',
        entity: 'complianceDocTypes',
        entityId: existingId,
        after: { name: cleanName, mandatory: input.mandatory, status: input.status },
      });
      return {
        id: existingId,
        entityType: input.entityType,
        code: cleanCode,
        name: cleanName,
        mandatory: Boolean(input.mandatory),
        hasExpiry: Boolean(input.hasExpiry),
        applicableClientIds: Array.from(new Set(input.applicableClientIds)).slice(0, 200),
        reminderDays: cleanReminders,
        status: input.status,
        isActive: input.status === 'active',
        isDeleted: false,
        createdBy: actorUid,
        updatedBy: actorUid,
        createdAt: null,
        updatedAt: null,
      };
    }

    const payload = {
      id,
      entityType: input.entityType,
      code: cleanCode,
      name: cleanName,
      mandatory: Boolean(input.mandatory),
      hasExpiry: Boolean(input.hasExpiry),
      applicableClientIds: Array.from(new Set(input.applicableClientIds)).slice(0, 200),
      reminderDays: cleanReminders,
      status: input.status,
      ...buildCreateAuditFields(actorUid),
      isActive: input.status === 'active',
    };
    await setDoc(doc(db, 'complianceDocTypes', id), payload);
    await writeAuditLog({
      userId: actorUid,
      action: 'COMPLIANCE_DOC_TYPE_CREATED',
      entity: 'complianceDocTypes',
      entityId: id,
      after: { name: cleanName, entityType: input.entityType, mandatory: input.mandatory },
    });
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(
      err,
      existingId ? OperationType.UPDATE : OperationType.CREATE,
      `complianceDocTypes/${id}`
    );
  }
}

// ---------------------------------------------------------------------------
// WORKSPACE DATA LOADER
// ---------------------------------------------------------------------------
export interface ComplianceWorkspaceData {
  docTypes: ComplianceDocTypeRecord[];
  documents: VendorDocumentRecord[];
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  guards: GuardRecord[];
  vendors: VendorRecord[];
  clients: ClientRecord[];
}

export async function loadComplianceWorkspace(
  currentUser: UserRecord
): Promise<ComplianceWorkspaceData> {
  const [docTypes, documents, vehicles, drivers, guards, vendors] = await Promise.all([
    listComplianceDocTypes(),
    listScopedDocuments(currentUser),
    listScopedVehicles(currentUser),
    listScopedDrivers(currentUser),
    currentUser.orgType === 'client' ? Promise.resolve([]) : listScopedGuards(currentUser),
    listScopedVendors(currentUser),
  ]);
  const { clients } = await listScopedClientsSitesZones(currentUser, vendors);

  return {
    docTypes,
    documents,
    vehicles,
    drivers,
    guards,
    vendors,
    clients,
  };
}

// ---------------------------------------------------------------------------
// UPLOAD FLOW (/compliance/{entityType}/{entityId}/{docType}/...)
// ---------------------------------------------------------------------------
export async function uploadComplianceStorageFile(
  entityType: ComplianceAssetEntityType,
  entityId: string,
  docType: string,
  file: File
): Promise<{
  fileUrl: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storagePath: string;
}> {
  const validationError = validateComplianceFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const safeEntity = entityType.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const safeId = entityId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDocType = docType
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'document';
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `compliance/${safeEntity}/${safeId}/${safeDocType}/${Date.now()}_${safeName}`;

  const sRef = storageRef(storage, storagePath);
  await uploadBytes(sRef, file, {
    contentType: file.type || undefined,
  });
  const fileUrl = await getDownloadURL(sRef);

  return {
    fileUrl,
    fileName: file.name,
    mimeType: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
    fileSizeBytes: file.size,
    storagePath,
  };
}

export interface CreateComplianceDocumentInput {
  entityType: ComplianceAssetEntityType;
  entityId: string;
  entityLabel: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  docTypeId?: string | null;
  docType: string;
  docNumber?: string;
  issueDate?: string;
  expiryDate?: string;
  fileUrl: string;
  fileName?: string;
  mimeType?: string;
  fileSizeBytes?: number;
  storagePath?: string;
  existingDocs: VendorDocumentRecord[];
  docTypes: ComplianceDocTypeRecord[];
  vehicle?: VehicleRecord;
  driver?: DriverRecord;
  guard?: GuardRecord;
  vendor?: VendorRecord;
}

export async function createComplianceDocumentRecord(
  actorUid: string,
  input: CreateComplianceDocumentInput
): Promise<VendorDocumentRecord> {
  const targetKey = normalizeDocTypeKey(input.docType);
  const matchingExisting = input.existingDocs.filter(
    (d) =>
      d.entityId === input.entityId &&
      !d.isDeleted &&
      (d.docType === input.docType || normalizeDocTypeKey(d.docType) === targetKey)
  );
  const nextVersion =
    matchingExisting.reduce((max, d) => Math.max(max, Number(d.version) || 1), 0) + 1;
  const id = makeId('doc', `${input.entityId}_${targetKey}`);

  const payload = {
    id,
    entityType: input.entityType,
    entityId: input.entityId,
    entityLabel: input.entityLabel.trim().slice(0, 160),
    ownerVendorId: input.ownerVendorId,
    parentVendorId: input.parentVendorId ?? null,
    docTypeId: input.docTypeId ?? null,
    docType: input.docType.trim().slice(0, 80),
    docNumber: (input.docNumber ?? '').trim().slice(0, 64),
    issueDate: (input.issueDate ?? '').trim().slice(0, 32),
    expiryDate: (input.expiryDate ?? '').trim().slice(0, 32),
    fileUrl: input.fileUrl.trim().slice(0, 1024),
    fileName: (input.fileName ?? '').trim().slice(0, 200),
    mimeType: (input.mimeType ?? '').trim().slice(0, 100),
    fileSizeBytes: Number(input.fileSizeBytes ?? 0),
    storagePath: (input.storagePath ?? '').trim().slice(0, 512),
    status: 'Uploaded' as const,
    reviewedBy: null,
    reviewedAt: null,
    rejectReason: '',
    version: nextVersion,
    ...buildCreateAuditFields(actorUid),
  };

  try {
    await setDoc(doc(db, 'documents', id), payload);
    const created: VendorDocumentRecord = {
      ...payload,
      reviewedBy: undefined,
      reviewedAt: null,
      createdAt: null,
      updatedAt: null,
    };

    const nextDocs = [...input.existingDocs, created];
    await syncAssetComplianceAfterDocChange(
      actorUid,
      input.entityType,
      input.entityId,
      nextDocs,
      input.docTypes,
      { vehicle: input.vehicle, driver: input.driver, guard: input.guard, vendor: input.vendor }
    );

    await writeAuditLog({
      userId: actorUid,
      action: 'COMPLIANCE_DOC_UPLOADED',
      entity: 'documents',
      entityId: id,
      after: {
        entityType: payload.entityType,
        entityId: payload.entityId,
        docType: payload.docType,
        version: payload.version,
      },
    });

    return created;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `documents/${id}`);
  }
}

// ---------------------------------------------------------------------------
// COMPLIANCE EVALUATION ENGINE (Dynamic from configurable docTypes)
// ---------------------------------------------------------------------------
function docTypeAppliesToClientSet(
  docType: ComplianceDocTypeRecord,
  clientIds: string[]
): boolean {
  if (!docType.applicableClientIds || docType.applicableClientIds.length === 0) return true;
  if (clientIds.length === 0) return false;
  return clientIds.some((cid) => docType.applicableClientIds.includes(cid));
}

export function getLatestDocumentsByEntity(
  documents: VendorDocumentRecord[]
): Map<string, VendorDocumentRecord[]> {
  const byEntity = new Map<string, VendorDocumentRecord[]>();
  for (const d of documents) {
    if (d.isDeleted) continue;
    const key = `${d.entityType}:${d.entityId}`;
    const arr = byEntity.get(key) ?? [];
    arr.push(d);
    byEntity.set(key, arr);
  }
  return byEntity;
}

export function evaluateEntityComplianceReport(params: {
  entityType: ComplianceAssetEntityType;
  entityId: string;
  entityLabel: string;
  subLabel?: string;
  ownerVendorId: string;
  ownerVendorName: string;
  parentVendorId: string | null;
  applicableClientIds: string[];
  assetActiveStatus: boolean;
  documents: VendorDocumentRecord[];
  effectiveDocTypes: ComplianceDocTypeRecord[];
  todayIso?: string;
  extraNonCompliantReason?: string | null;
}): EntityComplianceReport {
  const todayIso = params.todayIso ?? getTodayIso();
  const category: ComplianceDocEntityCategory =
    params.entityType === 'subvendor' ? 'vendor' : params.entityType;

  const applicableRules = params.effectiveDocTypes.filter(
    (dt) =>
      dt.entityType === category &&
      dt.status === 'active' &&
      !dt.isDeleted &&
      docTypeAppliesToClientSet(dt, params.applicableClientIds)
  );

  // Pick latest version per normalized docTypeKey
  const latestByKey: Record<string, VendorDocumentRecord> = {};
  for (const d of params.documents) {
    if (d.isDeleted) continue;
    const matchesEntity =
      d.entityId === params.entityId &&
      (d.entityType === params.entityType ||
        ((params.entityType === 'vendor' || params.entityType === 'subvendor') &&
          (d.entityType === 'vendor' || d.entityType === 'subvendor')));
    if (!matchesEntity) continue;
    const key = normalizeDocTypeKey(d.docType);
    const existing = latestByKey[key];
    if (!existing || (d.version || 0) > (existing.version || 0)) {
      latestByKey[key] = d;
    }
  }

  const missingMandatory: string[] = [];
  const unapprovedMandatory: string[] = [];
  const expiredDocs: VendorDocumentRecord[] = [];
  const expiringIn7: VendorDocumentRecord[] = [];
  const expiringIn15: VendorDocumentRecord[] = [];
  const expiringIn30: VendorDocumentRecord[] = [];
  const pendingReviewDocs: VendorDocumentRecord[] = [];
  const rejectedDocs: VendorDocumentRecord[] = [];

  let mandatoryTotal = 0;
  let mandatoryApproved = 0;

  for (const rule of applicableRules) {
    const key = normalizeDocTypeKey(rule.name);
    const latest = latestByKey[key];

    if (rule.mandatory) {
      mandatoryTotal++;
      if (!latest) {
        missingMandatory.push(rule.name);
        continue;
      }
      if (isDocExpiredStatus(latest, todayIso)) {
        // counted below
      } else if (latest.status === 'Rejected') {
        unapprovedMandatory.push(rule.name);
      } else if (isDocApprovedStatus(latest.status)) {
        mandatoryApproved++;
      } else {
        unapprovedMandatory.push(rule.name);
      }
    }
  }

  for (const latest of Object.values(latestByKey)) {
    const expired = isDocExpiredStatus(latest, todayIso);
    if (expired) {
      expiredDocs.push(latest);
      continue;
    }
    if (latest.status === 'Rejected') {
      rejectedDocs.push(latest);
    } else if (isDocPendingReviewStatus(latest.status)) {
      pendingReviewDocs.push(latest);
    }

    if (latest.expiryDate) {
      const days = diffDaysFromToday(latest.expiryDate, todayIso);
      if (days !== null && days >= 0) {
        if (days <= 7) expiringIn7.push(latest);
        if (days <= 15) expiringIn15.push(latest);
        if (days <= 30) expiringIn30.push(latest);
      }
    }
  }

  let computedStatus: ComplianceStatusLabel = 'Compliant';
  if (
    expiredDocs.length > 0 ||
    rejectedDocs.length > 0 ||
    missingMandatory.length > 0 ||
    unapprovedMandatory.length > 0 ||
    Boolean(params.extraNonCompliantReason)
  ) {
    computedStatus = 'Non-Compliant';
  } else if (expiringIn30.length > 0) {
    computedStatus = 'Expiring Soon';
  }

  const allocatable =
    params.assetActiveStatus &&
    computedStatus !== 'Non-Compliant' &&
    expiredDocs.length === 0 &&
    rejectedDocs.length === 0;

  return {
    entityType: params.entityType,
    entityId: params.entityId,
    entityLabel: params.entityLabel,
    subLabel: params.subLabel,
    ownerVendorId: params.ownerVendorId,
    ownerVendorName: params.ownerVendorName,
    parentVendorId: params.parentVendorId,
    applicableClientIds: params.applicableClientIds,
    computedStatus,
    mandatoryTotal,
    mandatoryApproved,
    missingMandatory,
    unapprovedMandatory,
    expiredDocs,
    expiringIn7,
    expiringIn15,
    expiringIn30,
    pendingReviewDocs,
    rejectedDocs,
    latestDocsByKey: latestByKey,
    allocatable,
  };
}

export function buildAllEntityComplianceReports(
  data: ComplianceWorkspaceData,
  todayIso: string = getTodayIso()
): {
  reports: EntityComplianceReport[];
  vendorBreakdowns: VendorComplianceBreakdown[];
  latestDocs: VendorDocumentRecord[];
} {
  const effectiveDocTypes = getEffectiveDocTypes(data.docTypes);
  const vendorById = new Map(data.vendors.map((v) => [v.id, v]));
  const reports: EntityComplianceReport[] = [];

  for (const v of data.vendors) {
    const parentName = v.parentVendorId ? vendorById.get(v.parentVendorId)?.legalName : undefined;
    reports.push(
      evaluateEntityComplianceReport({
        entityType: v.level,
        entityId: v.id,
        entityLabel: v.legalName,
        subLabel: parentName ? `${v.code} • Under ${parentName}` : v.code,
        ownerVendorId: v.id,
        ownerVendorName: v.legalName,
        parentVendorId: v.parentVendorId,
        applicableClientIds: v.clientIds || [],
        assetActiveStatus: v.status === 'Active' || v.status === 'active',
        documents: data.documents,
        effectiveDocTypes,
        todayIso,
      })
    );
  }

  for (const veh of data.vehicles) {
    const owner = vendorById.get(veh.ownerVendorId);
    reports.push(
      evaluateEntityComplianceReport({
        entityType: 'vehicle',
        entityId: veh.id,
        entityLabel: veh.regNo,
        subLabel: [veh.make, veh.model].filter(Boolean).join(' ') || veh.fuelType,
        ownerVendorId: veh.ownerVendorId,
        ownerVendorName: owner?.legalName || veh.ownerVendorId,
        parentVendorId: veh.parentVendorId,
        applicableClientIds: veh.assignedClientIds || owner?.clientIds || [],
        assetActiveStatus: veh.status === 'Active',
        documents: data.documents,
        effectiveDocTypes,
        todayIso,
      })
    );
  }

  for (const drv of data.drivers) {
    const owner = vendorById.get(drv.ownerVendorId);
    const dlExpired = Boolean(drv.licenceExpiry && drv.licenceExpiry < todayIso);
    reports.push(
      evaluateEntityComplianceReport({
        entityType: 'driver',
        entityId: drv.id,
        entityLabel: drv.name,
        subLabel: `DL: ${drv.licenceNo}`,
        ownerVendorId: drv.ownerVendorId,
        ownerVendorName: owner?.legalName || drv.ownerVendorId,
        parentVendorId: drv.parentVendorId,
        applicableClientIds: owner?.clientIds || [],
        assetActiveStatus: drv.status === 'Active',
        documents: data.documents,
        effectiveDocTypes,
        todayIso,
        extraNonCompliantReason: dlExpired
          ? 'Driver profile Driving Licence expiry date has passed'
          : null,
      })
    );
  }

  for (const grd of data.guards || []) {
    reports.push(
      evaluateEntityComplianceReport({
        entityType: 'guard',
        entityId: grd.id,
        entityLabel: grd.name,
        subLabel: `${grd.suppliedBy} • ${grd.phone}`,
        ownerVendorId: grd.supplierId,
        ownerVendorName: grd.supplierName || vendorById.get(grd.supplierId)?.legalName || grd.supplierId,
        parentVendorId: grd.parentVendorId,
        applicableClientIds: grd.assignedClientIds || [],
        assetActiveStatus: grd.status === 'Active',
        documents: data.documents,
        effectiveDocTypes,
        todayIso,
      })
    );
  }

  // Build vendor breakdown rows
  const vendorBreakdowns: VendorComplianceBreakdown[] = data.vendors.map((v) => {
    const scopedReports = reports.filter((r) => r.ownerVendorId === v.id);
    const allLatestDocs = scopedReports.flatMap((r) => Object.values(r.latestDocsByKey));
    const uniqueDocMap = new Map(allLatestDocs.map((d) => [d.id, d]));
    const uniqueLatestDocs = Array.from(uniqueDocMap.values());

    return {
      vendorId: v.id,
      vendorName: v.legalName,
      vendorCode: v.code,
      level: v.level,
      totalEntities: scopedReports.length,
      compliantCount: scopedReports.filter((r) => r.computedStatus === 'Compliant').length,
      expiringSoonCount: scopedReports.filter((r) => r.computedStatus === 'Expiring Soon').length,
      nonCompliantCount: scopedReports.filter((r) => r.computedStatus === 'Non-Compliant').length,
      expiredDocsCount: uniqueLatestDocs.filter((d) => isDocExpiredStatus(d, todayIso)).length,
      expiring30Count: uniqueLatestDocs.filter((d) => {
        if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
        const diff = diffDaysFromToday(d.expiryDate, todayIso);
        return diff !== null && diff >= 0 && diff <= 30;
      }).length,
      pendingReviewCount: uniqueLatestDocs.filter(
        (d) => !isDocExpiredStatus(d, todayIso) && isDocPendingReviewStatus(d.status)
      ).length,
      rejectedCount: uniqueLatestDocs.filter(
        (d) => !isDocExpiredStatus(d, todayIso) && d.status === 'Rejected'
      ).length,
    };
  });

  // All latest non-deleted documents across entities
  const latestDocByEntityTypeKey = new Map<string, VendorDocumentRecord>();
  for (const d of data.documents) {
    if (d.isDeleted) continue;
    const k = `${d.entityType}:${d.entityId}:${normalizeDocTypeKey(d.docType)}`;
    const prev = latestDocByEntityTypeKey.get(k);
    if (!prev || (d.version || 0) > (prev.version || 0)) {
      latestDocByEntityTypeKey.set(k, d);
    }
  }

  return {
    reports,
    vendorBreakdowns,
    latestDocs: Array.from(latestDocByEntityTypeKey.values()),
  };
}

function mapReportToFleetComplianceStatus(
  report: EntityComplianceReport
): FleetComplianceStatus {
  if (report.expiredDocs.length > 0) return 'Expired Docs';
  if (report.rejectedDocs.length > 0) return 'Non-Compliant';
  if (report.missingMandatory.length > 0 || report.unapprovedMandatory.length > 0) {
    return 'Pending Compliance';
  }
  return 'Compliant';
}

export async function syncAssetComplianceAfterDocChange(
  actorUid: string,
  entityType: ComplianceAssetEntityType,
  entityId: string,
  allDocuments: VendorDocumentRecord[],
  docTypes: ComplianceDocTypeRecord[],
  assets?: {
    vehicle?: VehicleRecord;
    driver?: DriverRecord;
    guard?: GuardRecord;
    vendor?: VendorRecord;
  }
): Promise<void> {
  const effectiveDocTypes = getEffectiveDocTypes(docTypes);
  const todayIso = getTodayIso();

  if (entityType === 'vehicle' && assets?.vehicle) {
    const veh = assets.vehicle;
    const report = evaluateEntityComplianceReport({
      entityType: 'vehicle',
      entityId: veh.id,
      entityLabel: veh.regNo,
      ownerVendorId: veh.ownerVendorId,
      ownerVendorName: assets.vendor?.legalName || veh.ownerVendorId,
      parentVendorId: veh.parentVendorId,
      applicableClientIds: veh.assignedClientIds || assets.vendor?.clientIds || [],
      assetActiveStatus: veh.status === 'Active',
      documents: allDocuments,
      effectiveDocTypes,
      todayIso,
    });
    const nextStatus = mapReportToFleetComplianceStatus(report);
    const nextAllocatable = veh.status === 'Active' && nextStatus === 'Compliant';
    if (veh.complianceStatus !== nextStatus || veh.allocatable !== nextAllocatable) {
      await updateDoc(doc(db, 'vehicles', veh.id), {
        complianceStatus: nextStatus,
        allocatable: nextAllocatable,
        ...buildUpdateAuditFields(actorUid),
      });
    }
  } else if (entityType === 'driver' && assets?.driver) {
    const drv = assets.driver;
    const dlExpired = Boolean(drv.licenceExpiry && drv.licenceExpiry < todayIso);
    const report = evaluateEntityComplianceReport({
      entityType: 'driver',
      entityId: drv.id,
      entityLabel: drv.name,
      ownerVendorId: drv.ownerVendorId,
      ownerVendorName: assets.vendor?.legalName || drv.ownerVendorId,
      parentVendorId: drv.parentVendorId,
      applicableClientIds: assets.vendor?.clientIds || [],
      assetActiveStatus: drv.status === 'Active',
      documents: allDocuments,
      effectiveDocTypes,
      todayIso,
      extraNonCompliantReason: dlExpired ? 'Licence expired' : null,
    });
    const nextStatus = mapReportToFleetComplianceStatus(report);
    const nextAllocatable =
      drv.status === 'Active' &&
      nextStatus === 'Compliant' &&
      !dlExpired &&
      drv.policeVerificationStatus !== 'Expired' &&
      drv.policeVerificationStatus !== 'Rejected' &&
      drv.backgroundCheckStatus !== 'Failed';
    if (drv.complianceStatus !== nextStatus || drv.allocatable !== nextAllocatable) {
      await updateDoc(doc(db, 'drivers', drv.id), {
        complianceStatus: nextStatus,
        allocatable: nextAllocatable,
        ...buildUpdateAuditFields(actorUid),
      });
    }
  } else if (entityType === 'guard' && assets?.guard) {
    const grd = assets.guard;
    const report = evaluateEntityComplianceReport({
      entityType: 'guard',
      entityId: grd.id,
      entityLabel: grd.name,
      ownerVendorId: grd.supplierId,
      ownerVendorName: grd.supplierName || assets.vendor?.legalName || grd.supplierId,
      parentVendorId: grd.parentVendorId,
      applicableClientIds: grd.assignedClientIds || [],
      assetActiveStatus: grd.status === 'Active',
      documents: allDocuments,
      effectiveDocTypes,
      todayIso,
    });
    const nextStatus = mapReportToFleetComplianceStatus(report);
    const nextAllocatable = grd.status === 'Active' && nextStatus === 'Compliant';
    if (grd.complianceStatus !== nextStatus || grd.allocatable !== nextAllocatable) {
      await updateDoc(doc(db, 'guards', grd.id), {
        complianceStatus: nextStatus,
        allocatable: nextAllocatable,
        ...buildUpdateAuditFields(actorUid),
      });
    }
  }
}

// ---------------------------------------------------------------------------
// REVIEW QUEUE & REJECTION NOTIFICATIONS
// ---------------------------------------------------------------------------
async function findNotificationRecipientUids(
  docRecord: VendorDocumentRecord
): Promise<string[]> {
  const uids = new Set<string>();
  if (docRecord.createdBy) uids.add(docRecord.createdBy);

  try {
    const orgIds = Array.from(
      new Set([docRecord.ownerVendorId, docRecord.parentVendorId].filter(Boolean) as string[])
    );
    const snaps = await Promise.all(
      orgIds.map((orgId) =>
        getDocs(query(collection(db, 'users'), where('orgId', '==', orgId), limit(30)))
      )
    );
    for (const snap of snaps) {
      snap.forEach((d) => {
        const u = d.data() as UserRecord;
        if (u.uid && u.status === 'active' && !u.isDeleted) {
          uids.add(u.uid);
        }
      });
    }
  } catch {
    // Fallback to uploader UID if org lookup is restricted by role
  }

  return Array.from(uids);
}

async function createUserNotifications(
  actorUid: string,
  userIds: string[],
  type: string,
  message: string,
  link: string = '/compliance'
): Promise<number> {
  const uniqueUids = Array.from(new Set(userIds.filter(Boolean))).slice(0, 30);
  if (uniqueUids.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    for (const uid of uniqueUids) {
      const notifId = makeId('ntf', `${type}_${uid.slice(0, 8)}`);
      batch.set(doc(db, 'notifications', notifId), {
        userId: uid,
        type: type.slice(0, 48),
        message: message.slice(0, 300),
        read: false,
        link: link.slice(0, 200),
        ...buildCreateAuditFields(actorUid),
      });
    }
    await batch.commit();
    return uniqueUids.length;
  } catch {
    // Non-blocking: return 0 if caller does not hold notification-create permission
    return 0;
  }
}

export async function transitionComplianceDocumentStatus(
  actorUid: string,
  docRecord: VendorDocumentRecord,
  nextStatus: 'Under Review' | 'Approved' | 'Rejected' | 'Expired',
  options?: {
    rejectReason?: string;
    allDocuments?: VendorDocumentRecord[];
    docTypes?: ComplianceDocTypeRecord[];
    vehicle?: VehicleRecord;
    driver?: DriverRecord;
    guard?: GuardRecord;
    vendor?: VendorRecord;
  }
): Promise<{ notifiedUsersCount: number }> {
  const reviewedAt = new Date().toISOString();
  const rejectReason =
    nextStatus === 'Rejected'
      ? (options?.rejectReason?.trim() || 'Document rejected during compliance audit').slice(0, 300)
      : '';

  try {
    await updateDoc(doc(db, 'documents', docRecord.id), {
      status: nextStatus,
      reviewedBy: actorUid,
      reviewedAt,
      rejectReason,
      ...buildUpdateAuditFields(actorUid),
    });

    const updatedDoc: VendorDocumentRecord = {
      ...docRecord,
      status: nextStatus,
      reviewedBy: actorUid,
      reviewedAt,
      rejectReason,
    };

    const nextDocs = (options?.allDocuments || [docRecord]).map((d) =>
      d.id === docRecord.id ? updatedDoc : d
    );

    await syncAssetComplianceAfterDocChange(
      actorUid,
      docRecord.entityType,
      docRecord.entityId,
      nextDocs,
      options?.docTypes || [],
      {
        vehicle: options?.vehicle,
        driver: options?.driver,
        guard: options?.guard,
        vendor: options?.vendor,
      }
    );

    let notifiedUsersCount = 0;
    if (nextStatus === 'Rejected' || nextStatus === 'Approved') {
      const recipients = await findNotificationRecipientUids(docRecord);
      const label = docRecord.entityLabel || docRecord.entityId;
      const recipientObjs = recipients.map((uid) => ({ uid, name: label }));
      if (nextStatus === 'Rejected') {
        notifiedUsersCount = await emitDomainNotification({
          eventType: 'DOC_REJECTED',
          actorUid,
          recipients: recipientObjs,
          vars: {
            entityLabel: label,
            docType: docRecord.docType,
            rejectReason,
          },
          link: '/compliance',
          fallbackTitle: `Document rejected: ${docRecord.docType}`,
          fallbackMessage: `Document "${docRecord.docType}" for ${docRecord.entityType} (${label}) was rejected: ${rejectReason}`,
        });
      } else {
        notifiedUsersCount = await emitDomainNotification({
          eventType: 'DOC_APPROVED',
          actorUid,
          recipients: recipientObjs,
          vars: {
            entityLabel: label,
            docType: docRecord.docType,
            expiryDate: docRecord.expiryDate || 'No expiry',
          },
          link: '/compliance',
          fallbackTitle: `Document approved: ${docRecord.docType}`,
          fallbackMessage: `Document "${docRecord.docType}" for ${docRecord.entityType} (${label}) was verified and approved.`,
        });
      }
    }

    await writeAuditLog({
      userId: actorUid,
      action: `COMPLIANCE_DOC_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
      entity: 'documents',
      entityId: docRecord.id,
      before: { status: docRecord.status },
      after: { status: nextStatus, rejectReason },
    });

    return { notifiedUsersCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `documents/${docRecord.id}`);
  }
}

// ---------------------------------------------------------------------------
// DAILY AUTOMATED EXPIRY CHECK & EMAIL-READY DIGEST
// ---------------------------------------------------------------------------
const DAILY_CHECK_STORAGE_PREFIX = 'fleetops_daily_compliance_check_';

export function hasDailyCheckRunToday(userId: string): boolean {
  try {
    const lastDate = localStorage.getItem(`${DAILY_CHECK_STORAGE_PREFIX}${userId}`);
    return lastDate === getTodayIso();
  } catch {
    return false;
  }
}

export function markDailyCheckRunToday(userId: string): void {
  try {
    localStorage.setItem(`${DAILY_CHECK_STORAGE_PREFIX}${userId}`, getTodayIso());
  } catch {
    // Ignore storage errors in restricted iframes
  }
}

export async function runDailyComplianceCheck(
  currentUser: UserRecord,
  options?: { forceNotifications?: boolean; preloaded?: ComplianceWorkspaceData }
): Promise<DailyComplianceCheckSummary> {
  const todayIso = getTodayIso();
  const actorUid = currentUser.uid;
  if (!actorUid) {
    return {
      ranAt: new Date().toISOString(),
      expiredMarkedCount: 0,
      entitiesUpdatedCount: 0,
      notificationsCreated: 0,
      expiring7Count: 0,
      expiring15Count: 0,
      expiring30Count: 0,
      expiredCount: 0,
    };
  }

  const data = options?.preloaded ?? (await loadComplianceWorkspace(currentUser));
  const { latestDocs } = buildAllEntityComplianceReports(data, todayIso);

  const canMutateDocs =
    currentUser.role === 'SUPER_ADMIN' ||
    (currentUser.orgType === 'platform' &&
      (Boolean(currentUser.permissions?.compliance?.edit) ||
        Boolean(currentUser.permissions?.compliance?.approve)));

  let expiredMarkedCount = 0;
  let entitiesUpdatedCount = 0;

  if (canMutateDocs) {
    const toMarkExpired = latestDocs.filter(
      (d) => d.expiryDate && d.expiryDate < todayIso && d.status !== 'Expired'
    );

    if (toMarkExpired.length > 0) {
      try {
        const batch = writeBatch(db);
        for (const d of toMarkExpired.slice(0, 100)) {
          batch.update(doc(db, 'documents', d.id), {
            status: 'Expired',
            ...buildUpdateAuditFields(actorUid),
          });
          d.status = 'Expired';
          expiredMarkedCount++;
        }
        await batch.commit();
      } catch {
        // Ignore if user lacks permission on a subset of docs
      }
    }

    // Re-sync vehicles and drivers whose complianceStatus/allocatable drifted
    const effectiveDocTypes = getEffectiveDocTypes(data.docTypes);
    const vendorById = new Map(data.vendors.map((v) => [v.id, v]));

    try {
      const syncBatch = writeBatch(db);
      let syncOps = 0;

      for (const veh of data.vehicles) {
        const report = evaluateEntityComplianceReport({
          entityType: 'vehicle',
          entityId: veh.id,
          entityLabel: veh.regNo,
          ownerVendorId: veh.ownerVendorId,
          ownerVendorName: vendorById.get(veh.ownerVendorId)?.legalName || veh.ownerVendorId,
          parentVendorId: veh.parentVendorId,
          applicableClientIds:
            veh.assignedClientIds || vendorById.get(veh.ownerVendorId)?.clientIds || [],
          assetActiveStatus: veh.status === 'Active',
          documents: data.documents,
          effectiveDocTypes,
          todayIso,
        });
        const nextStatus = mapReportToFleetComplianceStatus(report);
        const nextAllocatable = veh.status === 'Active' && nextStatus === 'Compliant';
        if (veh.complianceStatus !== nextStatus || veh.allocatable !== nextAllocatable) {
          syncBatch.update(doc(db, 'vehicles', veh.id), {
            complianceStatus: nextStatus,
            allocatable: nextAllocatable,
            ...buildUpdateAuditFields(actorUid),
          });
          syncOps++;
          entitiesUpdatedCount++;
        }
      }

      for (const drv of data.drivers) {
        const dlExpired = Boolean(drv.licenceExpiry && drv.licenceExpiry < todayIso);
        const report = evaluateEntityComplianceReport({
          entityType: 'driver',
          entityId: drv.id,
          entityLabel: drv.name,
          ownerVendorId: drv.ownerVendorId,
          ownerVendorName: vendorById.get(drv.ownerVendorId)?.legalName || drv.ownerVendorId,
          parentVendorId: drv.parentVendorId,
          applicableClientIds: vendorById.get(drv.ownerVendorId)?.clientIds || [],
          assetActiveStatus: drv.status === 'Active',
          documents: data.documents,
          effectiveDocTypes,
          todayIso,
          extraNonCompliantReason: dlExpired ? 'Licence expired' : null,
        });
        const nextStatus = mapReportToFleetComplianceStatus(report);
        const nextAllocatable =
          drv.status === 'Active' &&
          nextStatus === 'Compliant' &&
          !dlExpired &&
          drv.policeVerificationStatus !== 'Expired' &&
          drv.policeVerificationStatus !== 'Rejected' &&
          drv.backgroundCheckStatus !== 'Failed';
        if (drv.complianceStatus !== nextStatus || drv.allocatable !== nextAllocatable) {
          syncBatch.update(doc(db, 'drivers', drv.id), {
            complianceStatus: nextStatus,
            allocatable: nextAllocatable,
            ...buildUpdateAuditFields(actorUid),
          });
          syncOps++;
          entitiesUpdatedCount++;
        }
      }

      for (const grd of data.guards || []) {
        const report = evaluateEntityComplianceReport({
          entityType: 'guard',
          entityId: grd.id,
          entityLabel: grd.name,
          ownerVendorId: grd.supplierId,
          ownerVendorName: grd.supplierName || vendorById.get(grd.supplierId)?.legalName || grd.supplierId,
          parentVendorId: grd.parentVendorId,
          applicableClientIds: grd.assignedClientIds || [],
          assetActiveStatus: grd.status === 'Active',
          documents: data.documents,
          effectiveDocTypes,
          todayIso,
        });
        const nextStatus = mapReportToFleetComplianceStatus(report);
        const nextAllocatable = grd.status === 'Active' && nextStatus === 'Compliant';
        if (grd.complianceStatus !== nextStatus || grd.allocatable !== nextAllocatable) {
          syncBatch.update(doc(db, 'guards', grd.id), {
            complianceStatus: nextStatus,
            allocatable: nextAllocatable,
            ...buildUpdateAuditFields(actorUid),
          });
          syncOps++;
          entitiesUpdatedCount++;
        }
      }

      if (syncOps > 0) {
        await syncBatch.commit();
      }
    } catch {
      // Non-blocking sync
    }
  }

  // Expiry buckets
  const expiring7 = latestDocs.filter((d) => {
    if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
    const diff = diffDaysFromToday(d.expiryDate, todayIso);
    return diff !== null && diff >= 0 && diff <= 7;
  });
  const expiring15 = latestDocs.filter((d) => {
    if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
    const diff = diffDaysFromToday(d.expiryDate, todayIso);
    return diff !== null && diff >= 0 && diff <= 15;
  });
  const expiring30 = latestDocs.filter((d) => {
    if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
    const diff = diffDaysFromToday(d.expiryDate, todayIso);
    return diff !== null && diff >= 0 && diff <= 30;
  });
  const expiredAll = latestDocs.filter((d) => isDocExpiredStatus(d, todayIso));

  let notificationsCreated = 0;
  const shouldNotify =
    (options?.forceNotifications || !hasDailyCheckRunToday(actorUid)) &&
    (expiredAll.length > 0 || expiring7.length > 0 || expiring15.length > 0 || expiring30.length > 0);

  if (shouldNotify && currentUser.orgType === 'platform' && canMutateDocs) {
    // Notify Compliance Managers + current user + affected vendor admins/staff once daily
    const targetUids = new Set<string>([actorUid]);
    try {
      const [cmSnap, vendorSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'users'),
            where('role', '==', 'COMPLIANCE_MANAGER'),
            limit(20)
          )
        ),
        getDocs(
          query(collection(db, 'users'), where('orgType', '==', 'vendor'), limit(50))
        ),
      ]);
      cmSnap.forEach((d) => {
        const u = d.data() as UserRecord;
        if (u.uid && u.status === 'active' && !u.isDeleted) targetUids.add(u.uid);
      });

      const affectedVendorIds = new Set(
        [...expiredAll, ...expiring30].map((d) => d.ownerVendorId)
      );
      vendorSnap.forEach((d) => {
        const u = d.data() as UserRecord;
        if (u.uid && u.status === 'active' && !u.isDeleted && affectedVendorIds.has(u.orgId)) {
          targetUids.add(u.uid);
        }
      });
    } catch {
      // Fallback to notifying current user only
    }

    const targetList = Array.from(targetUids).map((uid) => ({ uid, name: 'Compliance Team' }));
    if (expiredAll.length > 0) {
      const sample = expiredAll[0];
      notificationsCreated += await emitDomainNotification({
        eventType: 'DOC_EXPIRED',
        actorUid,
        recipients: targetList,
        vars: {
          entityLabel: sample.entityLabel || `${expiredAll.length} entities`,
          docType: expiredAll.length > 1 ? `${expiredAll.length} compliance document(s)` : sample.docType,
          expiryDate: sample.expiryDate || todayIso,
        },
        link: '/compliance',
        fallbackTitle: `${expiredAll.length} expired compliance document(s)`,
        fallbackMessage: `Compliance check (${todayIso}): ${expiredAll.length} document(s) expired across fleet assets.`,
      });
    }
    if (expiring30.length > 0) {
      const sample = expiring7[0] ?? expiring15[0] ?? expiring30[0];
      const daysLeft = sample?.expiryDate ? diffDaysFromToday(sample.expiryDate, todayIso) ?? 30 : 30;
      notificationsCreated += await emitDomainNotification({
        eventType: 'DOC_EXPIRING',
        actorUid,
        recipients: targetList,
        vars: {
          entityLabel: sample?.entityLabel || `${expiring30.length} entities`,
          docType: expiring30.length > 1 ? `${expiring30.length} document(s)` : sample?.docType,
          expiryDate: sample?.expiryDate || todayIso,
          daysLeft,
        },
        link: '/compliance',
        fallbackTitle: `${expiring30.length} compliance document(s) expiring soon`,
        fallbackMessage: `Compliance check (${todayIso}): ${expiring7.length} expiring in ≤7d, ${expiring15.length} in ≤15d, ${expiring30.length} in ≤30d.`,
      });
    }
  }

  markDailyCheckRunToday(actorUid);

  return {
    ranAt: new Date().toISOString(),
    expiredMarkedCount,
    entitiesUpdatedCount,
    notificationsCreated,
    expiring7Count: expiring7.length,
    expiring15Count: expiring15.length,
    expiring30Count: expiring30.length,
    expiredCount: expiredAll.length,
  };
}

// ---------------------------------------------------------------------------
// EMAIL-READY COMPLIANCE DIGEST BUILDER
// ---------------------------------------------------------------------------
export interface ComplianceEmailDigest {
  subject: string;
  generatedDate: string;
  recipientEmails: string[];
  bodyText: string;
  mailtoHref: string;
}

export function buildComplianceEmailDigest(
  data: ComplianceWorkspaceData,
  reports: EntityComplianceReport[],
  latestDocs: VendorDocumentRecord[],
  todayIso: string = getTodayIso()
): ComplianceEmailDigest {
  const vendorById = new Map(data.vendors.map((v) => [v.id, v]));
  const expiredDocs = latestDocs.filter((d) => isDocExpiredStatus(d, todayIso));
  const exp7 = latestDocs.filter((d) => {
    if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
    const diff = diffDaysFromToday(d.expiryDate, todayIso);
    return diff !== null && diff >= 0 && diff <= 7;
  });
  const exp15 = latestDocs.filter((d) => {
    if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
    const diff = diffDaysFromToday(d.expiryDate, todayIso);
    return diff !== null && diff > 7 && diff <= 15;
  });
  const exp30 = latestDocs.filter((d) => {
    if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
    const diff = diffDaysFromToday(d.expiryDate, todayIso);
    return diff !== null && diff > 15 && diff <= 30;
  });
  const pendingReview = latestDocs.filter(
    (d) => !isDocExpiredStatus(d, todayIso) && isDocPendingReviewStatus(d.status)
  );
  const nonCompliantEntities = reports.filter((r) => r.computedStatus === 'Non-Compliant');

  const recipientEmails = Array.from(
    new Set(
      data.vendors
        .filter((v) => v.email && v.email.includes('@'))
        .map((v) => v.email!.trim().toLowerCase())
    )
  ).slice(0, 40);

  const formatRow = (d: VendorDocumentRecord) => {
    const vName = vendorById.get(d.ownerVendorId)?.legalName || d.ownerVendorId;
    const label = d.entityLabel || d.entityId;
    return `  - [${d.entityType.toUpperCase()}] ${label} | ${d.docType} | Vendor: ${vName} | Expiry: ${d.expiryDate || 'N/A'}`;
  };

  const lines: string[] = [
    `FleetOps Daily Compliance Digest — ${todayIso}`,
    `==========================================================`,
    ``,
    `SUMMARY`,
    `- Non-Compliant Vehicles/Drivers/Vendors: ${nonCompliantEntities.length}`,
    `- Already Expired Documents: ${expiredDocs.length}`,
    `- Expiring within 7 Days: ${exp7.length}`,
    `- Expiring in 8–15 Days: ${exp15.length}`,
    `- Expiring in 16–30 Days: ${exp30.length}`,
    `- Pending Compliance Review Queue: ${pendingReview.length}`,
    ``,
  ];

  if (expiredDocs.length > 0) {
    lines.push(`1. ALREADY EXPIRED (ROSTER BLOCKED):`);
    expiredDocs.slice(0, 25).forEach((d) => lines.push(formatRow(d)));
    lines.push(``);
  }
  if (exp7.length > 0) {
    lines.push(`2. EXPIRING WITHIN 7 DAYS (URGENT):`);
    exp7.slice(0, 25).forEach((d) => lines.push(formatRow(d)));
    lines.push(``);
  }
  if (exp15.length > 0) {
    lines.push(`3. EXPIRING IN 8–15 DAYS:`);
    exp15.slice(0, 25).forEach((d) => lines.push(formatRow(d)));
    lines.push(``);
  }
  if (exp30.length > 0) {
    lines.push(`4. EXPIRING IN 16–30 DAYS:`);
    exp30.slice(0, 25).forEach((d) => lines.push(formatRow(d)));
    lines.push(``);
  }

  lines.push(`Please log in to FleetOps -> Compliance to upload renewed documents and clear pending items.`);

  const subject = `[FleetOps Compliance Alert] ${todayIso}: ${expiredDocs.length} Expired, ${exp7.length} Expiring <=7d`;
  const bodyText = lines.join('\n');
  const mailtoHref = `mailto:${encodeURIComponent(recipientEmails.join(','))}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(bodyText.slice(0, 1800))}`;

  return {
    subject,
    generatedDate: todayIso,
    recipientEmails,
    bodyText,
    mailtoHref,
  };
}

export { getPlusDaysIso, getTodayIso };
