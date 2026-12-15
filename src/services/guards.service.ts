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
import * as XLSX from 'xlsx';
import { db, storage } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { getPlusDaysIso, getTodayIso } from './fleet.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../types/auth';
import type { FleetComplianceEvaluation, FleetComplianceStatus } from '../types/fleet';
import {
  GUARD_MANDATORY_DOC_TYPES,
  type GuardGender,
  type GuardRecord,
  type GuardStatus,
  type GuardSuppliedBy,
} from '../types/guard';
import type { TripRecord } from '../types/roster';
import type { VendorDocumentRecord } from '../types/vendor';

function makeGuardId(seed: string): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 32);
  return `grd_${clean || 'guard'}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 5)}`;
}

function normalizeDocKey(docType: string): string {
  return docType
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const GUARD_MANDATORY_KEYS = GUARD_MANDATORY_DOC_TYPES.map((t) => ({
  label: t,
  key: normalizeDocKey(t),
}));

export function evaluateGuardCompliance(
  guard: Pick<GuardRecord, 'id' | 'status' | 'complianceStatus'>,
  documents: VendorDocumentRecord[],
  todayIso: string = getTodayIso()
): FleetComplianceEvaluation {
  const soonIso = getPlusDaysIso(30);
  const entityDocs = documents.filter(
    (d) => d.entityType === 'guard' && d.entityId === guard.id && !d.isDeleted
  );

  const latestByKey = new Map<string, VendorDocumentRecord>();
  for (const d of entityDocs) {
    const k = normalizeDocKey(d.docType);
    const existing = latestByKey.get(k);
    if (!existing || (d.version || 0) > (existing.version || 0)) {
      latestByKey.set(k, d);
    }
  }

  const expiredDocTypes: string[] = [];
  const expiringSoonDocTypes: string[] = [];
  const rejectedDocTypes: string[] = [];
  const missingMandatoryTypes: string[] = [];
  let verifiedMandatoryCount = 0;

  for (const m of GUARD_MANDATORY_KEYS) {
    const latest = latestByKey.get(m.key);
    if (!latest) {
      missingMandatoryTypes.push(m.label);
      continue;
    }
    if (latest.status === 'Expired' || (latest.expiryDate && latest.expiryDate < todayIso)) {
      expiredDocTypes.push(m.label);
    } else if (latest.status === 'Rejected') {
      rejectedDocTypes.push(m.label);
    } else {
      if (latest.status === 'Approved' || latest.status === 'Verified') {
        verifiedMandatoryCount++;
      }
      if (latest.expiryDate && latest.expiryDate >= todayIso && latest.expiryDate <= soonIso) {
        expiringSoonDocTypes.push(m.label);
      }
    }
  }

  // Also inspect optional docs for expiry/rejection
  for (const [k, latest] of latestByKey.entries()) {
    if (GUARD_MANDATORY_KEYS.some((m) => m.key === k)) continue;
    if (
      (latest.status === 'Expired' || (latest.expiryDate && latest.expiryDate < todayIso)) &&
      !expiredDocTypes.includes(latest.docType)
    ) {
      expiredDocTypes.push(latest.docType);
    } else if (
      latest.expiryDate &&
      latest.expiryDate >= todayIso &&
      latest.expiryDate <= soonIso &&
      !expiringSoonDocTypes.includes(latest.docType)
    ) {
      expiringSoonDocTypes.push(latest.docType);
    }
  }

  const blockingReasons: string[] = [];
  if (guard.status !== 'Active') {
    blockingReasons.push(`Guard status is ${guard.status}`);
  }
  if (expiredDocTypes.length > 0) {
    blockingReasons.push(`Expired mandatory document(s): ${expiredDocTypes.join(', ')}`);
  }
  if (rejectedDocTypes.length > 0) {
    blockingReasons.push(`Rejected document(s): ${rejectedDocTypes.join(', ')}`);
  }
  if (guard.complianceStatus === 'Pending Compliance') {
    blockingReasons.push('Marked Pending Compliance');
  }

  let complianceStatus: FleetComplianceStatus = guard.complianceStatus || 'Compliant';
  if (expiredDocTypes.length > 0) {
    complianceStatus = 'Expired Docs';
  } else if (rejectedDocTypes.length > 0) {
    complianceStatus = 'Non-Compliant';
  } else if (guard.complianceStatus === 'Pending Compliance') {
    complianceStatus = 'Pending Compliance';
  } else if (guard.complianceStatus === 'Non-Compliant') {
    complianceStatus = 'Non-Compliant';
  } else {
    complianceStatus = 'Compliant';
  }

  const allocatable =
    guard.status === 'Active' &&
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
    requiredMandatoryCount: GUARD_MANDATORY_DOC_TYPES.length,
    missingMandatoryTypes,
  };
}

export async function listScopedGuards(currentUser: UserRecord): Promise<GuardRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'guards'), where('isDeleted', '==', false), limit(500))
      );
      return snap.docs
        .map((d) => d.data() as GuardRecord)
        .sort((a, b) => a.name.localeCompare(b.name));
    }

    if (currentUser.orgType === 'vendor') {
      const [ownSnap, subSnap] = await Promise.all([
        getDocs(
          query(collection(db, 'guards'), where('supplierId', '==', currentUser.orgId), limit(300))
        ),
        getDocs(
          query(
            collection(db, 'guards'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
      ]);
      const merged = new Map<string, GuardRecord>();
      for (const snap of [ownSnap, subSnap]) {
        snap.forEach((d) => {
          const item = d.data() as GuardRecord;
          if (!item.isDeleted) merged.set(item.id, item);
        });
      }
      return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
    }

    if (currentUser.orgType === 'subvendor') {
      const snap = await getDocs(
        query(collection(db, 'guards'), where('supplierId', '==', currentUser.orgId), limit(250))
      );
      return snap.docs
        .map((d) => d.data() as GuardRecord)
        .filter((g) => !g.isDeleted)
        .sort((a, b) => a.name.localeCompare(b.name));
    }

    if (currentUser.orgType === 'client') {
      const [ownClientSnap, assignedSnap, globalSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'guards'),
            where('suppliedBy', '==', 'Client'),
            where('supplierId', '==', currentUser.orgId),
            limit(200)
          )
        ),
        getDocs(
          query(
            collection(db, 'guards'),
            where('assignedClientIds', 'array-contains', currentUser.orgId),
            limit(300)
          )
        ),
        getDocs(
          query(collection(db, 'guards'), where('assignedClientIds', '==', []), limit(300))
        ),
      ]);
      const merged = new Map<string, GuardRecord>();
      for (const snap of [ownClientSnap, assignedSnap, globalSnap]) {
        snap.forEach((d) => {
          const item = d.data() as GuardRecord;
          if (!item.isDeleted) merged.set(item.id, item);
        });
      }
      return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
    }

    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'guards');
  }
}

export async function uploadGuardPhoto(guardId: string, file: File): Promise<string> {
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Guard photo exceeds 5 MB limit.');
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const sRef = storageRef(storage, `compliance/guard/${guardId}/photo/${Date.now()}_${safeName}`);
  await uploadBytes(sRef, file, { contentType: file.type || 'image/jpeg' });
  return getDownloadURL(sRef);
}

export interface SaveGuardInput {
  name: string;
  phone: string;
  gender: GuardGender;
  photoUrl?: string | null;
  idProofType?: string;
  idProofNumber?: string;
  suppliedBy: GuardSuppliedBy;
  supplierId: string;
  supplierName?: string;
  parentVendorId: string | null;
  assignedClientIds: string[];
  status: GuardStatus;
  complianceStatus?: FleetComplianceStatus;
  notes?: string;
}

export async function saveGuard(
  actorUid: string,
  input: SaveGuardInput,
  existing?: GuardRecord,
  docs: VendorDocumentRecord[] = []
): Promise<GuardRecord> {
  const id = existing?.id || makeGuardId(input.name);
  const requestedCompliance: FleetComplianceStatus =
    input.complianceStatus || existing?.complianceStatus || 'Compliant';

  const evalRes = evaluateGuardCompliance(
    {
      id,
      status: input.status,
      complianceStatus: requestedCompliance,
    },
    docs
  );

  const payload = {
    id,
    name: input.name.trim().slice(0, 120),
    phone: input.phone.trim().slice(0, 24),
    gender: input.gender,
    photoUrl: input.photoUrl ?? existing?.photoUrl ?? null,
    idProofType: (input.idProofType || 'Aadhaar').trim().slice(0, 48),
    idProofNumber: (input.idProofNumber || '').trim().slice(0, 64),
    suppliedBy: input.suppliedBy,
    supplierId: input.supplierId,
    supplierName: (input.supplierName || '').trim().slice(0, 160),
    parentVendorId: input.parentVendorId ?? null,
    assignedClientIds: Array.from(new Set(input.assignedClientIds)).slice(0, 100),
    status: input.status,
    complianceStatus: evalRes.complianceStatus,
    allocatable: evalRes.allocatable,
    notes: (input.notes || '').trim().slice(0, 500),
  };

  try {
    if (existing) {
      await updateDoc(doc(db, 'guards', id), {
        ...payload,
        isActive: payload.status === 'Active',
        ...buildUpdateAuditFields(actorUid),
      });
      await writeAuditLog({
        userId: actorUid,
        action: 'GUARD_UPDATED',
        entity: 'guards',
        entityId: id,
        before: { name: existing.name, status: existing.status, allocatable: existing.allocatable },
        after: { name: payload.name, status: payload.status, allocatable: payload.allocatable },
      });
      return {
        ...existing,
        ...payload,
        isActive: payload.status === 'Active',
        updatedBy: actorUid,
      };
    }

    const fullDoc = {
      ...payload,
      ...buildCreateAuditFields(actorUid),
      isActive: payload.status === 'Active',
    };
    await setDoc(doc(db, 'guards', id), fullDoc);
    await writeAuditLog({
      userId: actorUid,
      action: 'GUARD_CREATED',
      entity: 'guards',
      entityId: id,
      after: { name: payload.name, suppliedBy: payload.suppliedBy, supplierId: payload.supplierId },
    });
    return {
      ...fullDoc,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, `guards/${id}`);
  }
}

export async function toggleGuardStatus(
  actorUid: string,
  guard: GuardRecord,
  docs: VendorDocumentRecord[] = []
): Promise<GuardStatus> {
  const nextStatus: GuardStatus = guard.status === 'Active' ? 'Inactive' : 'Active';
  const evalRes = evaluateGuardCompliance(
    {
      id: guard.id,
      status: nextStatus,
      complianceStatus: guard.complianceStatus,
    },
    docs
  );
  try {
    await updateDoc(doc(db, 'guards', guard.id), {
      status: nextStatus,
      allocatable: evalRes.allocatable,
      isActive: nextStatus === 'Active',
      ...buildUpdateAuditFields(actorUid),
    });
    await writeAuditLog({
      userId: actorUid,
      action: nextStatus === 'Active' ? 'GUARD_ACTIVATED' : 'GUARD_DEACTIVATED',
      entity: 'guards',
      entityId: guard.id,
      before: { status: guard.status },
      after: { status: nextStatus, allocatable: evalRes.allocatable },
    });
    return nextStatus;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `guards/${guard.id}`);
  }
}

export async function listGuardTripHistory(
  currentUser: UserRecord,
  guardId: string
): Promise<TripRecord[]> {
  try {
    const constraints = [where('guardId', '==', guardId), limit(100)];
    if (currentUser.orgType === 'client') {
      constraints.push(where('clientId', '==', currentUser.orgId));
    } else if (currentUser.orgType === 'vendor') {
      constraints.push(where('vendorId', '==', currentUser.orgId));
    } else if (currentUser.orgType === 'subvendor') {
      constraints.push(where('subVendorId', '==', currentUser.orgId));
    }
    const snap = await getDocs(query(collection(db, 'trips'), ...constraints));
    return snap.docs
      .map((d) => d.data() as TripRecord)
      .filter((t) => !t.isDeleted)
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch {
    return [];
  }
}

export interface GuardImportRow {
  rowNumber: number;
  name: string;
  phone: string;
  gender: GuardGender;
  idProofType: string;
  idProofNumber: string;
  suppliedBy: GuardSuppliedBy;
  supplierCodeOrName: string;
  supplierId: string;
  supplierName: string;
  parentVendorId: string | null;
  status: GuardStatus;
  notes: string;
  errors: string[];
}

export function downloadGuardTemplate(): void {
  const sampleRows = [
    {
      'Guard Name *': 'Ramesh Verma',
      'Phone *': '9845011223',
      'Gender (Male/Female/Other)': 'Male',
      'ID Proof Type': 'Aadhaar',
      'ID Proof Number': 'XXXX-XXXX-4412',
      'Supplied By (Company/Vendor/Sub-vendor/Client)': 'Company',
      'Supplier Code or Name (for Vendor/Sub-vendor/Client)': 'FleetOps',
      'Status (Active/Inactive)': 'Active',
      Notes: 'Night shift experienced security guard',
    },
    {
      'Guard Name *': 'Sunita Rao',
      'Phone *': '9845099881',
      'Gender (Male/Female/Other)': 'Female',
      'ID Proof Type': 'Security Licence',
      'ID Proof Number': 'KA-SEC-88912',
      'Supplied By (Company/Vendor/Sub-vendor/Client)': 'Vendor',
      'Supplier Code or Name (for Vendor/Sub-vendor/Client)': 'VND001',
      'Status (Active/Inactive)': 'Active',
      Notes: '',
    },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sampleRows), 'Guards');
  XLSX.writeFile(wb, 'guard_bulk_upload_template.xlsx');
}

export async function parseGuardExcel(
  file: File,
  currentUser: UserRecord,
  vendors: VendorRecord[],
  clients: ClientRecord[]
): Promise<GuardImportRow[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  const vendorLookup = new Map<string, VendorRecord>();
  for (const v of vendors) {
    vendorLookup.set(v.id.toLowerCase(), v);
    vendorLookup.set(v.code.toLowerCase(), v);
    vendorLookup.set(v.legalName.toLowerCase(), v);
    if (v.tradeName) vendorLookup.set(v.tradeName.toLowerCase(), v);
  }
  const clientLookup = new Map<string, ClientRecord>();
  for (const c of clients) {
    clientLookup.set(c.id.toLowerCase(), c);
    clientLookup.set(c.code.toLowerCase(), c);
    clientLookup.set(c.name.toLowerCase(), c);
  }

  const pick = (row: Record<string, unknown>, keys: string[]) => {
    for (const k of keys) {
      for (const rk of Object.keys(row)) {
        if (rk.toLowerCase().replace(/[^a-z0-9]/g, '').includes(k.toLowerCase().replace(/[^a-z0-9]/g, ''))) {
          const v = String(row[rk] ?? '').trim();
          if (v) return v;
        }
      }
    }
    return '';
  };

  return rawRows.map((raw, idx) => {
    const errors: string[] = [];
    const name = pick(raw, ['Guard Name', 'Name']);
    const phone = pick(raw, ['Phone', 'Mobile']);
    const genderRaw = pick(raw, ['Gender']) || 'Male';
    const gender: GuardGender =
      genderRaw.toLowerCase().startsWith('f')
        ? 'Female'
        : genderRaw.toLowerCase().startsWith('o')
        ? 'Other'
        : 'Male';
    const idProofType = pick(raw, ['ID Proof Type', 'IdType']) || 'Aadhaar';
    const idProofNumber = pick(raw, ['ID Proof Number', 'IdNumber']);
    const suppliedByRaw = pick(raw, ['Supplied By', 'Supplier Type']) || (
      currentUser.orgType === 'vendor'
        ? 'Vendor'
        : currentUser.orgType === 'subvendor'
        ? 'Sub-vendor'
        : currentUser.orgType === 'client'
        ? 'Client'
        : 'Company'
    );

    let suppliedBy: GuardSuppliedBy = 'Company';
    const sbLow = suppliedByRaw.toLowerCase();
    if (sbLow.includes('sub')) suppliedBy = 'Sub-vendor';
    else if (sbLow.includes('vendor')) suppliedBy = 'Vendor';
    else if (sbLow.includes('client')) suppliedBy = 'Client';
    else suppliedBy = 'Company';

    const supplierCodeOrName = pick(raw, ['Supplier Code', 'Supplier Name', 'Supplier']);
    let supplierId = 'platform';
    let supplierName = 'Company (FleetOps)';
    let parentVendorId: string | null = null;

    if (currentUser.orgType === 'vendor') {
      if (suppliedBy === 'Sub-vendor' && supplierCodeOrName) {
        const sub = vendorLookup.get(supplierCodeOrName.toLowerCase());
        if (sub && sub.level === 'subvendor' && sub.parentVendorId === currentUser.orgId) {
          supplierId = sub.id;
          supplierName = sub.legalName;
          parentVendorId = currentUser.orgId;
        } else {
          errors.push(`Sub-vendor "${supplierCodeOrName}" not found under your vendor`);
        }
      } else {
        suppliedBy = 'Vendor';
        supplierId = currentUser.orgId;
        supplierName = currentUser.orgName;
      }
    } else if (currentUser.orgType === 'subvendor') {
      suppliedBy = 'Sub-vendor';
      supplierId = currentUser.orgId;
      supplierName = currentUser.orgName;
      parentVendorId = currentUser.parentVendorId ?? null;
    } else if (currentUser.orgType === 'client') {
      suppliedBy = 'Client';
      supplierId = currentUser.orgId;
      supplierName = currentUser.orgName;
    } else {
      if (suppliedBy === 'Vendor' || suppliedBy === 'Sub-vendor') {
        const v = vendorLookup.get(supplierCodeOrName.toLowerCase());
        if (!v) {
          errors.push(`Vendor/Sub-vendor "${supplierCodeOrName || '(blank)'}" not found`);
        } else {
          supplierId = v.id;
          supplierName = v.legalName;
          parentVendorId = v.parentVendorId ?? null;
          suppliedBy = v.level === 'subvendor' ? 'Sub-vendor' : 'Vendor';
        }
      } else if (suppliedBy === 'Client') {
        const c = clientLookup.get(supplierCodeOrName.toLowerCase());
        if (!c) {
          errors.push(`Client "${supplierCodeOrName || '(blank)'}" not found`);
        } else {
          supplierId = c.id;
          supplierName = c.name;
        }
      }
    }

    const statusRaw = pick(raw, ['Status']) || 'Active';
    const status: GuardStatus = statusRaw.toLowerCase() === 'inactive' ? 'Inactive' : 'Active';
    const notes = pick(raw, ['Notes', 'Remarks']);

    if (name.length < 2) errors.push('Name is required (min 2 chars)');
    if (phone.replace(/\D/g, '').length < 6) errors.push('Valid phone is required');

    return {
      rowNumber: idx + 2,
      name,
      phone,
      gender,
      idProofType,
      idProofNumber,
      suppliedBy,
      supplierCodeOrName,
      supplierId,
      supplierName,
      parentVendorId,
      status,
      notes,
      errors,
    };
  });
}

export async function bulkImportGuards(
  actorUid: string,
  rows: GuardImportRow[]
): Promise<{ createdCount: number; skippedCount: number }> {
  const validRows = rows.filter((r) => r.errors.length === 0);
  if (validRows.length === 0) return { createdCount: 0, skippedCount: rows.length };

  try {
    const batch = writeBatch(db);
    for (const r of validRows) {
      const id = makeGuardId(r.name);
      batch.set(doc(db, 'guards', id), {
        id,
        name: r.name.trim().slice(0, 120),
        phone: r.phone.trim().slice(0, 24),
        gender: r.gender,
        photoUrl: null,
        idProofType: r.idProofType.slice(0, 48),
        idProofNumber: r.idProofNumber.slice(0, 64),
        suppliedBy: r.suppliedBy,
        supplierId: r.supplierId,
        supplierName: r.supplierName.slice(0, 160),
        parentVendorId: r.parentVendorId ?? null,
        assignedClientIds: r.suppliedBy === 'Client' ? [r.supplierId] : [],
        status: r.status,
        complianceStatus: 'Pending Compliance',
        allocatable: false,
        notes: r.notes.slice(0, 500),
        ...buildCreateAuditFields(actorUid),
        isActive: r.status === 'Active',
      });
    }
    await batch.commit();
    await writeAuditLog({
      userId: actorUid,
      action: 'GUARDS_BULK_IMPORTED',
      entity: 'guards',
      entityId: `bulk_${Date.now()}`,
      after: { createdCount: validRows.length, skippedCount: rows.length - validRows.length },
    });
    return { createdCount: validRows.length, skippedCount: rows.length - validRows.length };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'guards/bulkImport');
  }
}
