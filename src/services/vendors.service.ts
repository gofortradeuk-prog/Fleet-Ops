import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { db, storage } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { listClients, listSites, listZones } from './masters.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../types/auth';
import type { SiteRecord, ZoneRecord } from '../types/masters';
import {
  VENDOR_REQUIRED_DOC_TYPES,
  type VendorBankDetails,
  type VendorClientAssignment,
  type VendorDocumentRecord,
  type VendorLifecycleStatus,
  type VendorScorecard,
} from '../types/vendor';

function makeDocId(prefix: string, seed: string): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 36);
  return `${prefix}_${clean || 'item'}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 5)}`;
}

export function generateVendorCode(legalName: string, level: 'vendor' | 'subvendor'): string {
  const prefix = level === 'vendor' ? 'VND' : 'SUB';
  const alpha = legalName
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4)
    .padEnd(3, 'X');
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${alpha}-${suffix}`;
}

export function normalizeVendorStatus(status: VendorRecord['status']): VendorLifecycleStatus {
  if (status === 'active') return 'Active';
  if (status === 'inactive') return 'Suspended';
  return status;
}

export function isVendorOperational(status: VendorRecord['status']): boolean {
  return status === 'Active' || status === 'active';
}

// ---------------------------------------------------------------------------
// SCOPED VENDORS & SUB-VENDORS
// ---------------------------------------------------------------------------
export async function listScopedVendors(currentUser: UserRecord): Promise<VendorRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const q = query(collection(db, 'vendors'), where('isDeleted', '==', false), limit(300));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as VendorRecord);
    }

    if (currentUser.orgType === 'vendor') {
      const [ownSnap, subSnap] = await Promise.all([
        getDoc(doc(db, 'vendors', currentUser.orgId)),
        getDocs(
          query(
            collection(db, 'vendors'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(200)
          )
        ),
      ]);
      const items: VendorRecord[] = [];
      if (ownSnap.exists()) {
        const own = ownSnap.data() as VendorRecord;
        if (!own.isDeleted) items.push(own);
      }
      subSnap.forEach((d) => {
        const v = d.data() as VendorRecord;
        if (!v.isDeleted && v.id !== currentUser.orgId) {
          items.push(v);
        }
      });
      return items;
    }

    if (currentUser.orgType === 'subvendor') {
      const ownSnap = await getDoc(doc(db, 'vendors', currentUser.orgId));
      if (!ownSnap.exists()) return [];
      const v = ownSnap.data() as VendorRecord;
      return v.isDeleted ? [] : [v];
    }

    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'vendors');
  }
}

export async function listScopedClientsSitesZones(
  currentUser: UserRecord,
  vendors: VendorRecord[]
): Promise<{
  clients: ClientRecord[];
  sites: SiteRecord[];
  zones: ZoneRecord[];
}> {
  if (currentUser.orgType === 'platform') {
    const [clients, sites, zones] = await Promise.all([
      listClients(currentUser),
      listSites(currentUser),
      listZones(currentUser),
    ]);
    return { clients, sites, zones };
  }

  if (currentUser.orgType === 'vendor' || currentUser.orgType === 'subvendor') {
    const ownVendor = vendors.find((v) => v.id === currentUser.orgId);
    const assignedClientIds = Array.from(new Set(ownVendor?.clientIds ?? [])).slice(0, 30);
    if (assignedClientIds.length === 0) {
      return { clients: [], sites: [], zones: [] };
    }

    try {
      const clientSnaps = await Promise.all(
        assignedClientIds.map((cid) => getDoc(doc(db, 'clients', cid)))
      );
      const clients = clientSnaps
        .filter((s) => s.exists())
        .map((s) => s.data() as ClientRecord)
        .filter((c) => !c.isDeleted);

      const [siteSnaps, zoneSnaps] = await Promise.all([
        Promise.all(
          assignedClientIds.map((cid) =>
            getDocs(query(collection(db, 'sites'), where('clientId', '==', cid), limit(100)))
          )
        ),
        Promise.all(
          assignedClientIds.map((cid) =>
            getDocs(query(collection(db, 'zones'), where('clientId', '==', cid), limit(100)))
          )
        ),
      ]);

      const sites = siteSnaps
        .flatMap((snap) => snap.docs.map((d) => d.data() as SiteRecord))
        .filter((s) => !s.isDeleted);
      const zones = zoneSnaps
        .flatMap((snap) => snap.docs.map((d) => d.data() as ZoneRecord))
        .filter((z) => !z.isDeleted);

      return { clients, sites, zones };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'clients|sites|zones');
    }
  }

  return { clients: [], sites: [], zones: [] };
}

export interface VendorInput {
  legalName: string;
  tradeName?: string;
  code: string;
  level: 'vendor' | 'subvendor';
  parentVendorId: string | null;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  gst?: string;
  pan?: string;
  bank?: VendorBankDetails;
  tdsApplicable: boolean;
  tdsPct: number;
  gstApplicable: boolean;
  gstPct: number;
  paymentTerms?: string;
  clientAssignments: VendorClientAssignment[];
  status: VendorLifecycleStatus;
}

function deriveAssignmentArrays(assignments: VendorClientAssignment[]) {
  const clientIds = Array.from(new Set(assignments.map((a) => a.clientId).filter(Boolean))).slice(
    0,
    200
  );
  const zoneIds = Array.from(
    new Set(assignments.flatMap((a) => a.zoneIds || []).filter(Boolean))
  ).slice(0, 200);
  const siteIds = Array.from(
    new Set(assignments.flatMap((a) => a.siteIds || []).filter(Boolean))
  ).slice(0, 200);
  return {
    clientIds,
    zoneIds,
    siteIds,
    clientAssignments: assignments
      .filter((a) => a.clientId)
      .map((a) => ({
        clientId: a.clientId,
        zoneIds: Array.from(new Set(a.zoneIds || [])),
        siteIds: Array.from(new Set(a.siteIds || [])),
      }))
      .slice(0, 200),
  };
}

export async function createVendor(actorUid: string, input: VendorInput): Promise<VendorRecord> {
  const cleanCode = input.code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
  const prefix = input.level === 'vendor' ? 'vnd' : 'sub';
  const id = makeDocId(prefix, cleanCode);
  const assignments = deriveAssignmentArrays(input.clientAssignments);

  const payload = {
    id,
    legalName: input.legalName.trim().slice(0, 120),
    tradeName: (input.tradeName ?? '').trim().slice(0, 120),
    code: cleanCode,
    level: input.level,
    parentVendorId: input.level === 'subvendor' ? input.parentVendorId : null,
    contactPerson: (input.contactPerson ?? '').trim().slice(0, 100),
    phone: (input.phone ?? '').trim().slice(0, 24),
    email: (input.email ?? '').trim().toLowerCase().slice(0, 160),
    address: (input.address ?? '').trim().slice(0, 300),
    gst: (input.gst ?? '').trim().toUpperCase().slice(0, 20),
    pan: (input.pan ?? '').trim().toUpperCase().slice(0, 16),
    bank: {
      accountHolder: (input.bank?.accountHolder ?? '').trim().slice(0, 120),
      accountNumber: (input.bank?.accountNumber ?? '').trim().slice(0, 40),
      ifsc: (input.bank?.ifsc ?? '').trim().toUpperCase().slice(0, 20),
      bankName: (input.bank?.bankName ?? '').trim().slice(0, 100),
    },
    tdsApplicable: Boolean(input.tdsApplicable),
    tdsPct: input.tdsApplicable ? Math.min(100, Math.max(0, Number(input.tdsPct) || 0)) : 0,
    gstApplicable: Boolean(input.gstApplicable),
    gstPct: input.gstApplicable ? Math.min(100, Math.max(0, Number(input.gstPct) || 0)) : 0,
    paymentTerms: (input.paymentTerms ?? '30 Days').trim().slice(0, 64),
    ...assignments,
    status: input.status,
    ...buildCreateAuditFields(actorUid),
    isActive: isVendorOperational(input.status),
  };

  try {
    await setDoc(doc(db, 'vendors', id), payload);
    await writeAuditLog({
      userId: actorUid,
      action: input.level === 'vendor' ? 'VENDOR_CREATED' : 'SUB_VENDOR_CREATED',
      entity: 'vendors',
      entityId: id,
      after: {
        legalName: payload.legalName,
        code: payload.code,
        level: payload.level,
        parentVendorId: payload.parentVendorId,
        status: payload.status,
      },
    });
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `vendors/${id}`);
  }
}

export async function updateVendor(
  actorUid: string,
  id: string,
  input: VendorInput
): Promise<void> {
  const cleanCode = input.code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
  const assignments = deriveAssignmentArrays(input.clientAssignments);

  try {
    await updateDoc(doc(db, 'vendors', id), {
      legalName: input.legalName.trim().slice(0, 120),
      tradeName: (input.tradeName ?? '').trim().slice(0, 120),
      code: cleanCode,
      contactPerson: (input.contactPerson ?? '').trim().slice(0, 100),
      phone: (input.phone ?? '').trim().slice(0, 24),
      email: (input.email ?? '').trim().toLowerCase().slice(0, 160),
      address: (input.address ?? '').trim().slice(0, 300),
      gst: (input.gst ?? '').trim().toUpperCase().slice(0, 20),
      pan: (input.pan ?? '').trim().toUpperCase().slice(0, 16),
      bank: {
        accountHolder: (input.bank?.accountHolder ?? '').trim().slice(0, 120),
        accountNumber: (input.bank?.accountNumber ?? '').trim().slice(0, 40),
        ifsc: (input.bank?.ifsc ?? '').trim().toUpperCase().slice(0, 20),
        bankName: (input.bank?.bankName ?? '').trim().slice(0, 100),
      },
      tdsApplicable: Boolean(input.tdsApplicable),
      tdsPct: input.tdsApplicable ? Math.min(100, Math.max(0, Number(input.tdsPct) || 0)) : 0,
      gstApplicable: Boolean(input.gstApplicable),
      gstPct: input.gstApplicable ? Math.min(100, Math.max(0, Number(input.gstPct) || 0)) : 0,
      paymentTerms: (input.paymentTerms ?? '30 Days').trim().slice(0, 64),
      ...assignments,
      status: input.status,
      isActive: isVendorOperational(input.status),
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: input.level === 'vendor' ? 'VENDOR_UPDATED' : 'SUB_VENDOR_UPDATED',
      entity: 'vendors',
      entityId: id,
      after: {
        legalName: input.legalName.trim(),
        code: cleanCode,
        status: input.status,
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `vendors/${id}`);
  }
}

export async function updateVendorStatus(
  actorUid: string,
  vendor: VendorRecord,
  nextStatus: VendorLifecycleStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'vendors', vendor.id), {
      status: nextStatus,
      isActive: isVendorOperational(nextStatus),
      ...buildUpdateAuditFields(actorUid),
    });
    await writeAuditLog({
      userId: actorUid,
      action: 'VENDOR_STATUS_CHANGED',
      entity: 'vendors',
      entityId: vendor.id,
      before: { status: vendor.status },
      after: { status: nextStatus },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `vendors/${vendor.id}`);
  }
}

// ---------------------------------------------------------------------------
// VENDOR DOCUMENTS (/vendors/{vendorId}/... in Firebase Storage + documents collection)
// ---------------------------------------------------------------------------
export async function listScopedDocuments(
  currentUser: UserRecord
): Promise<VendorDocumentRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const q = query(collection(db, 'documents'), where('isDeleted', '==', false), limit(500));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as VendorDocumentRecord);
    }

    if (currentUser.orgType === 'vendor') {
      const [ownSnap, subSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'documents'),
            where('ownerVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
        getDocs(
          query(
            collection(db, 'documents'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
      ]);
      const merged = new Map<string, VendorDocumentRecord>();
      for (const snap of [ownSnap, subSnap]) {
        snap.forEach((d) => {
          const item = d.data() as VendorDocumentRecord;
          if (!item.isDeleted) merged.set(item.id, item);
        });
      }
      return Array.from(merged.values());
    }

    if (currentUser.orgType === 'subvendor') {
      const q = query(
        collection(db, 'documents'),
        where('ownerVendorId', '==', currentUser.orgId),
        limit(200)
      );
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => d.data() as VendorDocumentRecord)
        .filter((item) => !item.isDeleted);
    }

    if (currentUser.orgType === 'client') {
      const q = query(
        collection(db, 'documents'),
        where('entityType', '==', 'guard'),
        where('ownerVendorId', '==', currentUser.orgId),
        limit(200)
      );
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => d.data() as VendorDocumentRecord)
        .filter((item) => !item.isDeleted);
    }

    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'documents');
  }
}

export async function uploadVendorDocumentFile(
  vendorId: string,
  docType: string,
  file: File
): Promise<{ fileUrl: string; fileName: string }> {
  const safeType = docType.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `vendors/${vendorId}/${safeType}_${Date.now()}_${safeName}`;
  const sRef = storageRef(storage, storagePath);
  await uploadBytes(sRef, file);
  const fileUrl = await getDownloadURL(sRef);
  return { fileUrl, fileName: file.name };
}

export interface CreateVendorDocumentInput {
  entityType: 'vendor' | 'subvendor';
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
}

export async function createVendorDocument(
  actorUid: string,
  input: CreateVendorDocumentInput
): Promise<VendorDocumentRecord> {
  const sameTypeDocs = input.existingDocs.filter(
    (d) => d.entityId === input.entityId && d.docType === input.docType && !d.isDeleted
  );
  const nextVersion =
    sameTypeDocs.reduce((max, d) => Math.max(max, Number(d.version) || 1), 0) + 1;
  const id = makeDocId('doc', `${input.entityId}_${input.docType}`);

  const payload = {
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
    await setDoc(doc(db, 'documents', id), payload);
    await writeAuditLog({
      userId: actorUid,
      action: 'VENDOR_DOCUMENT_UPLOADED',
      entity: 'documents',
      entityId: id,
      after: {
        entityId: payload.entityId,
        docType: payload.docType,
        version: payload.version,
      },
    });
    return { ...payload, reviewedBy: undefined, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `documents/${id}`);
  }
}

export async function reviewVendorDocument(
  actorUid: string,
  docRecord: VendorDocumentRecord,
  decision: 'Verified' | 'Rejected',
  rejectReason?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'documents', docRecord.id), {
      status: decision,
      reviewedBy: actorUid,
      rejectReason: decision === 'Rejected' ? (rejectReason ?? 'Invalid document').slice(0, 300) : '',
      ...buildUpdateAuditFields(actorUid),
    });
    await writeAuditLog({
      userId: actorUid,
      action: decision === 'Verified' ? 'DOCUMENT_VERIFIED' : 'DOCUMENT_REJECTED',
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
// COMPLIANCE & SCORECARD AGGREGATION
// ---------------------------------------------------------------------------
export interface VendorComplianceSummary {
  verifiedDocsCount: number;
  requiredDocsCount: number;
  compliancePct: number;
  expiredCount: number;
  expiringSoonCount: number;
  pendingCount: number;
  rejectedCount: number;
  label: 'Compliant' | 'Expiring Soon' | 'Expired Docs' | 'Pending Review' | 'Incomplete';
}

export function computeVendorCompliance(
  vendorId: string,
  docs: VendorDocumentRecord[]
): VendorComplianceSummary {
  const entityDocs = docs.filter((d) => d.entityId === vendorId && !d.isDeleted);
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  const soonDate = new Date(today.getTime() + 30 * 86400000).toISOString().slice(0, 10);

  let verifiedDocsCount = 0;
  let expiredCount = 0;
  let expiringSoonCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;

  for (const docType of VENDOR_REQUIRED_DOC_TYPES) {
    const matching = entityDocs
      .filter((d) => d.docType === docType)
      .sort((a, b) => (b.version || 0) - (a.version || 0));
    const latest = matching[0];
    if (!latest) continue;

    const isExpired = Boolean(
      latest.status === 'Expired' || (latest.expiryDate && latest.expiryDate < todayIso)
    );
    const isExpiringSoon = Boolean(
      latest.expiryDate && latest.expiryDate >= todayIso && latest.expiryDate <= soonDate
    );

    if (isExpired) {
      expiredCount++;
    } else if (latest.status === 'Verified' || latest.status === 'Approved') {
      verifiedDocsCount++;
      if (isExpiringSoon) expiringSoonCount++;
    } else if (
      latest.status === 'Pending' ||
      latest.status === 'Uploaded' ||
      latest.status === 'Under Review'
    ) {
      pendingCount++;
    } else if (latest.status === 'Rejected') {
      rejectedCount++;
    }
  }

  const requiredDocsCount = VENDOR_REQUIRED_DOC_TYPES.length;
  const compliancePct = Math.round((verifiedDocsCount / requiredDocsCount) * 100);

  let label: VendorComplianceSummary['label'] = 'Incomplete';
  if (expiredCount > 0) label = 'Expired Docs';
  else if (verifiedDocsCount === requiredDocsCount && expiringSoonCount > 0) label = 'Expiring Soon';
  else if (verifiedDocsCount === requiredDocsCount) label = 'Compliant';
  else if (pendingCount > 0) label = 'Pending Review';

  return {
    verifiedDocsCount,
    requiredDocsCount,
    compliancePct,
    expiredCount,
    expiringSoonCount,
    pendingCount,
    rejectedCount,
    label,
  };
}

interface RawFleetAsset {
  ownerVendorId?: string;
  parentVendorId?: string | null;
  isDeleted?: boolean;
}

interface RawTrip {
  vendorId?: string;
  subVendorId?: string | null;
  status?: string;
  onTime?: boolean;
  cancelled?: boolean;
  noShow?: boolean;
  isDeleted?: boolean;
}

interface RawAlert {
  vendorId?: string;
  subVendorId?: string | null;
  category?: string;
  isDeleted?: boolean;
}

interface RawTaxiDeployment {
  originalVendorId?: string | null;
  originalSubVendorId?: string | null;
  originalVehicleId?: string | null;
  billingMonth?: string;
  isDeleted?: boolean;
}

async function safeScopedQuery<T>(q: ReturnType<typeof query>): Promise<T[]> {
  try {
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
  } catch {
    return [];
  }
}

export async function computeVendorScorecards(
  currentUser: UserRecord,
  vendors: VendorRecord[],
  docs: VendorDocumentRecord[]
): Promise<Record<string, VendorScorecard>> {
  let vehicles: RawFleetAsset[] = [];
  let drivers: RawFleetAsset[] = [];
  let trips: RawTrip[] = [];
  let alerts: RawAlert[] = [];
  let taxiDeployments: RawTaxiDeployment[] = [];

  if (currentUser.orgType === 'platform') {
    [vehicles, drivers, trips, alerts, taxiDeployments] = await Promise.all([
      safeScopedQuery<RawFleetAsset>(query(collection(db, 'vehicles'), limit(500))),
      safeScopedQuery<RawFleetAsset>(query(collection(db, 'drivers'), limit(500))),
      safeScopedQuery<RawTrip>(query(collection(db, 'trips'), limit(1000))),
      safeScopedQuery<RawAlert>(query(collection(db, 'alerts'), limit(500))),
      safeScopedQuery<RawTaxiDeployment>(query(collection(db, 'taxiDeployments'), limit(400))),
    ]);
  } else if (currentUser.orgType === 'vendor') {
    const [vOwn, vSub, dOwn, dSub, tList, aList, txList] = await Promise.all([
      safeScopedQuery<RawFleetAsset>(
        query(collection(db, 'vehicles'), where('ownerVendorId', '==', currentUser.orgId), limit(300))
      ),
      safeScopedQuery<RawFleetAsset>(
        query(collection(db, 'vehicles'), where('parentVendorId', '==', currentUser.orgId), limit(300))
      ),
      safeScopedQuery<RawFleetAsset>(
        query(collection(db, 'drivers'), where('ownerVendorId', '==', currentUser.orgId), limit(300))
      ),
      safeScopedQuery<RawFleetAsset>(
        query(collection(db, 'drivers'), where('parentVendorId', '==', currentUser.orgId), limit(300))
      ),
      safeScopedQuery<RawTrip>(
        query(collection(db, 'trips'), where('vendorId', '==', currentUser.orgId), limit(500))
      ),
      safeScopedQuery<RawAlert>(
        query(collection(db, 'alerts'), where('vendorId', '==', currentUser.orgId), limit(300))
      ),
      safeScopedQuery<RawTaxiDeployment>(
        query(
          collection(db, 'taxiDeployments'),
          where('originalVendorId', '==', currentUser.orgId),
          limit(300)
        )
      ),
    ]);
    vehicles = [...vOwn, ...vSub];
    drivers = [...dOwn, ...dSub];
    trips = tList;
    alerts = aList;
    taxiDeployments = txList;
  } else if (currentUser.orgType === 'subvendor') {
    [vehicles, drivers, trips, alerts, taxiDeployments] = await Promise.all([
      safeScopedQuery<RawFleetAsset>(
        query(collection(db, 'vehicles'), where('ownerVendorId', '==', currentUser.orgId), limit(200))
      ),
      safeScopedQuery<RawFleetAsset>(
        query(collection(db, 'drivers'), where('ownerVendorId', '==', currentUser.orgId), limit(200))
      ),
      safeScopedQuery<RawTrip>(
        query(collection(db, 'trips'), where('subVendorId', '==', currentUser.orgId), limit(300))
      ),
      safeScopedQuery<RawAlert>(
        query(collection(db, 'alerts'), where('subVendorId', '==', currentUser.orgId), limit(200))
      ),
      safeScopedQuery<RawTaxiDeployment>(
        query(
          collection(db, 'taxiDeployments'),
          where('originalSubVendorId', '==', currentUser.orgId),
          limit(200)
        )
      ),
    ]);
  }

  const activeVehicles = vehicles.filter((v) => !v.isDeleted);
  const activeDrivers = drivers.filter((d) => !d.isDeleted);
  const activeTrips = trips.filter((t) => !t.isDeleted);
  const activeAlerts = alerts.filter((a) => !a.isDeleted);
  const currentMonth = new Date().toISOString().slice(0, 7);
  const activeTaxiDeps = taxiDeployments.filter((tx) => !tx.isDeleted);

  const result: Record<string, VendorScorecard> = {};

  for (const v of vendors) {
    const compliance = computeVendorCompliance(v.id, docs);
    const subVendorCount =
      v.level === 'vendor'
        ? vendors.filter((sub) => sub.level === 'subvendor' && sub.parentVendorId === v.id).length
        : 0;

    const fleetCount = activeVehicles.filter((veh) => veh.ownerVendorId === v.id).length;
    const driverCount = activeDrivers.filter((drv) => drv.ownerVendorId === v.id).length;

    const partyTrips = activeTrips.filter((t) =>
      v.level === 'vendor' ? t.vendorId === v.id : t.subVendorId === v.id
    );
    const tripCount = partyTrips.length;
    const completedTrips = partyTrips.filter((t) => t.status === 'COMPLETED').length;
    const cancellations = partyTrips.filter(
      (t) => t.cancelled || t.status === 'CANCELLED'
    ).length;
    const noShows = partyTrips.filter((t) => t.noShow || t.status === 'NO_SHOW').length;
    const onTimeTrips = partyTrips.filter(
      (t) => t.status === 'COMPLETED' && t.onTime !== false
    ).length;
    const onTimePct =
      completedTrips > 0 ? Math.round((onTimeTrips / completedTrips) * 100) : null;

    const partyAlerts = activeAlerts.filter((a) =>
      v.level === 'vendor' ? a.vendorId === v.id : a.subVendorId === v.id
    );
    const complaints = partyAlerts.filter(
      (a) => !a.category || a.category.toUpperCase() === 'COMPLAINT'
    ).length;

    // Rating calculation (out of 5.0):
    // When trip history exists, weight On-Time (45%), Compliance (35%), Defect-free rate (20%).
    // When newly onboarded with 0 trips, reflect compliance & operational readiness cleanly.
    let overallRating = 0;
    if (tripCount > 0) {
      const otpScore = (onTimePct ?? 100) / 20; // 0..5
      const compScore = compliance.compliancePct / 20; // 0..5
      const defectRatio = Math.min(1, (cancellations + noShows + complaints) / Math.max(1, tripCount));
      const reliabilityScore = Math.max(0, 5 * (1 - defectRatio * 2));
      overallRating = Number(
        Math.min(5, Math.max(1, otpScore * 0.45 + compScore * 0.35 + reliabilityScore * 0.2)).toFixed(1)
      );
    } else {
      const base = isVendorOperational(v.status) ? 2.5 : 1.5;
      overallRating = Number(
        Math.min(5, base + (compliance.compliancePct / 100) * 2.5).toFixed(1)
      );
    }

    const partyTaxiDeps = activeTaxiDeps.filter((tx) =>
      v.level === 'vendor' ? tx.originalVendorId === v.id : tx.originalSubVendorId === v.id
    );
    const monthlyTaxiDeps = partyTaxiDeps.filter(
      (tx) => !tx.billingMonth || tx.billingMonth === currentMonth
    );
    const vehMonthCount = new Map<string, number>();
    for (const tx of monthlyTaxiDeps) {
      if (tx.originalVehicleId) {
        vehMonthCount.set(
          tx.originalVehicleId,
          (vehMonthCount.get(tx.originalVehicleId) ?? 0) + 1
        );
      }
    }
    const repeatOffenderVehiclesCount = Array.from(vehMonthCount.values()).filter(
      (c) => c >= 3
    ).length;

    result[v.id] = {
      vendorId: v.id,
      tripCount,
      completedTrips,
      onTimePct,
      cancellations,
      noShows,
      complaints,
      compliancePct: compliance.compliancePct,
      verifiedDocsCount: compliance.verifiedDocsCount,
      requiredDocsCount: compliance.requiredDocsCount,
      fleetCount,
      driverCount,
      subVendorCount,
      taxiDenialsDelaysCount: partyTaxiDeps.length,
      repeatOffenderVehiclesCount,
      overallRating,
    };
  }

  return result;
}
