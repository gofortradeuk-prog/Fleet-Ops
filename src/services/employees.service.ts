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
  writeBatch,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { buildCreateAuditFields, buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { listShifts, resolveAddressToZone } from './masters.service';
import type { UserRecord } from '../types/auth';
import type { EmployeeGender, EmployeeInput, EmployeeRecord, EmployeeStatus } from '../types/employee';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../types/masters';

export function makeEmployeeDocId(clientId: string, employeeId: string): string {
  const cleanClient = clientId
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 48);
  const cleanEmp = employeeId
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 64);

  const combined = `emp_${cleanClient || 'client'}_${cleanEmp || Date.now().toString(36)}`;
  return combined.slice(0, 128);
}

export function normalizeIndianPhone(raw: string): { valid: boolean; formatted: string } {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return { valid: true, formatted: `+91 ${digits}` };
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    return { valid: true, formatted: `+91 ${digits.slice(2)}` };
  }
  if (digits.length >= 8 && digits.length <= 15) {
    return { valid: true, formatted: trimmed };
  }
  return { valid: false, formatted: trimmed };
}

export function extractPincodeFromAddress(address: string, explicitPincode?: string): string {
  const pin = (explicitPincode ?? '').trim();
  if (/^\d{6}$/.test(pin)) return pin;
  const match = address.match(/\b(\d{6})\b/);
  return match ? match[1] : pin;
}

export function autoMapZoneForEmployee(
  zones: ZoneRecord[],
  clientId: string,
  homeAddress: string,
  pincode?: string,
  pickupPoint?: string
): ZoneRecord | null {
  if (!clientId) return null;
  const extractedPin = extractPincodeFromAddress(homeAddress, pincode);
  const areaCandidate = `${homeAddress} ${pickupPoint ?? ''}`.trim();

  const direct = resolveAddressToZone(zones, clientId, {
    pincode: extractedPin,
    area: areaCandidate,
  });
  if (direct) return direct;

  // Secondary fuzzy pass checking individual comma-separated tokens from address/landmark
  const clientZones = zones.filter((z) => z.clientId === clientId && z.status === 'active');
  const tokens = areaCandidate
    .toLowerCase()
    .split(/[,;/|\n]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);

  for (const token of tokens) {
    const matched = clientZones.find((z) =>
      z.areas?.some((a) => {
        const areaLower = a.trim().toLowerCase();
        return areaLower.length >= 3 && (token.includes(areaLower) || areaLower.includes(token));
      })
    );
    if (matched) return matched;
  }

  return null;
}

export function computeEscortRequired(
  gender: EmployeeGender,
  shift: ShiftRecord | undefined,
  site: SiteRecord | undefined,
  manualFlag?: boolean,
  guardMode: 'MANUAL' | 'AUTO' = 'MANUAL'
): boolean {
  if (guardMode !== 'AUTO') {
    return Boolean(manualFlag);
  }
  const nightMandatory = site?.rules?.escortMandatoryNight ?? false;
  if (gender === 'Female' && Boolean(shift?.nightFlag) && nightMandatory) {
    return true;
  }
  return Boolean(manualFlag);
}

export function maskPhoneNumber(phone: string): string {
  const clean = (phone ?? '').trim();
  if (!clean) return '—';
  const digits = clean.replace(/\D/g, '');
  if (digits.length <= 4) return '••••';
  const last4 = digits.slice(-4);
  if (clean.startsWith('+91')) {
    return `+91 ••••••${last4}`;
  }
  return `••••••${last4}`;
}

export function isPhoneMaskedForUser(
  currentUser: UserRecord,
  _employeeDoc: EmployeeRecord,
  _assignedTripEmployeeIds: Set<string> | null
): boolean {
  if (currentUser.orgType === 'vendor' || currentUser.orgType === 'subvendor') {
    return true;
  }
  return false;
}

export async function listScopedEmployees(
  currentUser: UserRecord,
  vendorClientIds?: string[]
): Promise<EmployeeRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const q = query(collection(db, 'employees'), where('isDeleted', '==', false), limit(1000));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as EmployeeRecord);
    }

    if (currentUser.orgType === 'client') {
      const q = query(
        collection(db, 'employees'),
        where('clientId', '==', currentUser.orgId),
        limit(1000)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as EmployeeRecord).filter((e) => !e.isDeleted);
    }

    const assignedIds = Array.from(new Set(vendorClientIds ?? [])).slice(0, 30);
    if (assignedIds.length === 0) return [];

    const snaps = await Promise.all(
      assignedIds.map((cid) =>
        getDocs(query(collection(db, 'employees'), where('clientId', '==', cid), limit(500)))
      )
    );
    return snaps.flatMap((s) =>
      s.docs.map((d) => d.data() as EmployeeRecord).filter((e) => !e.isDeleted)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'employees');
  }
}

export async function listScopedShiftsForEmployees(
  currentUser: UserRecord,
  vendorClientIds?: string[]
): Promise<ShiftRecord[]> {
  if (currentUser.orgType === 'platform' || currentUser.orgType === 'client') {
    return listShifts(currentUser);
  }
  const assignedIds = Array.from(new Set(vendorClientIds ?? [])).slice(0, 30);
  if (assignedIds.length === 0) return [];
  try {
    const snaps = await Promise.all(
      assignedIds.map((cid) =>
        getDocs(query(collection(db, 'shifts'), where('clientId', '==', cid), limit(100)))
      )
    );
    return snaps.flatMap((s) =>
      s.docs.map((d) => d.data() as ShiftRecord).filter((sh) => !sh.isDeleted)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'shifts');
  }
}

export async function listAssignedTripEmployeeIdsForVendor(
  currentUser: UserRecord
): Promise<Set<string> | null> {
  if (currentUser.orgType !== 'vendor' && currentUser.orgType !== 'subvendor') {
    return null;
  }

  try {
    const fieldName = currentUser.orgType === 'vendor' ? 'vendorId' : 'subVendorId';
    const q = query(
      collection(db, 'trips'),
      where(fieldName, '==', currentUser.orgId),
      limit(500)
    );
    const snap = await getDocs(q);
    const allowed = new Set<string>();
    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>;
      if (data.isDeleted === true) continue;
      const status = String(data.status ?? '').toLowerCase();
      if (status === 'cancelled') continue;

      if (typeof data.employeeId === 'string' && data.employeeId) {
        allowed.add(data.employeeId);
      }
      if (Array.isArray(data.employeeIds)) {
        for (const eid of data.employeeIds) {
          if (typeof eid === 'string' && eid) allowed.add(eid);
        }
      }
      if (Array.isArray(data.stops)) {
        for (const stop of data.stops) {
          if (stop && typeof stop === 'object' && typeof (stop as { employeeId?: unknown }).employeeId === 'string') {
            allowed.add((stop as { employeeId: string }).employeeId);
          }
        }
      }
    }
    return allowed;
  } catch {
    // Fail safe: keep phone numbers masked if trips cannot be read
    return new Set<string>();
  }
}

export async function upsertEmployee(
  actorUid: string,
  input: EmployeeInput,
  existingDocId?: string
): Promise<EmployeeRecord> {
  const docId = existingDocId || makeEmployeeDocId(input.clientId, input.employeeId);
  const docRef = doc(db, 'employees', docId);

  try {
    const existingSnap = await getDoc(docRef);
    if (!existingDocId && existingSnap.exists()) {
      const existingRecord = existingSnap.data() as EmployeeRecord;
      if (!existingRecord.isDeleted) {
        throw new Error(
          `Employee ID "${input.employeeId.trim()}" already exists for this client.`
        );
      }
    }

    const rawPhone = (input.phone ?? '').trim();
    let normalizedPhone = '';
    if (rawPhone) {
      const phoneValidation = normalizeIndianPhone(rawPhone);
      if (!phoneValidation.valid) {
        throw new Error('Enter a valid 10-digit Indian mobile number (+91XXXXXXXXXX).');
      }
      normalizedPhone = phoneValidation.formatted;
    }
    const cleanAddress = (input.homeAddress ?? '').trim();
    const cleanShiftId = (input.defaultShiftId ?? '').trim();
    const dataQuality = {
      phoneMissing: !normalizedPhone,
      addressMissing: !cleanAddress,
      zoneAutoCreated: Boolean(input.dataQuality?.zoneAutoCreated),
    };
    const baseFields = {
      id: docId,
      employeeId: input.employeeId.trim(),
      name: input.name.trim(),
      gender: input.gender,
      phone: normalizedPhone,
      email: input.email?.trim().toLowerCase() || null,
      clientId: input.clientId,
      department: input.department?.trim() || null,
      siteId: input.siteId,
      homeAddress: cleanAddress,
      pincode: input.pincode?.trim() || null,
      lat: typeof input.lat === 'number' && !Number.isNaN(input.lat) ? input.lat : null,
      lng: typeof input.lng === 'number' && !Number.isNaN(input.lng) ? input.lng : null,
      zoneId: input.zoneId.trim(),
      defaultShiftId: cleanShiftId,
      pickupPoint: input.pickupPoint?.trim() || null,
      preferredDropPoint: input.preferredDropPoint?.trim() || null,
      specialNeeds: Boolean(input.specialNeeds),
      escortRequired: Boolean(input.escortRequired),
      preferredLanguage: input.preferredLanguage === 'hi' ? ('hi' as const) : ('en' as const),
      doNotMessage: Boolean(input.doNotMessage),
      ...(input.source ? { source: input.source } : {}),
      ...(input.importBatchId !== undefined ? { importBatchId: input.importBatchId } : {}),
      dataQuality,
      ...(input.lastDirection !== undefined ? { lastDirection: input.lastDirection } : {}),
      ...(input.lastShiftTime !== undefined ? { lastShiftTime: input.lastShiftTime } : {}),
      status: input.status,
    };

    if (existingSnap.exists()) {
      await updateDoc(docRef, {
        ...baseFields,
        ...buildUpdateAuditFields(actorUid),
        isActive: input.status === 'Active',
      });
      await writeAuditLog({
        userId: actorUid,
        action: 'EMPLOYEE_UPDATED',
        entity: 'employees',
        entityId: docId,
        after: {
          employeeId: baseFields.employeeId,
          name: baseFields.name,
          zoneId: baseFields.zoneId,
          defaultShiftId: baseFields.defaultShiftId,
          status: baseFields.status,
        },
      });
      const existingData = existingSnap.data() as EmployeeRecord;
      return {
        ...existingData,
        ...baseFields,
        isActive: input.status === 'Active',
        updatedBy: actorUid,
      };
    } else {
      const payload = {
        ...baseFields,
        ...buildCreateAuditFields(actorUid),
        isActive: input.status === 'Active',
      };
      await setDoc(docRef, payload);
      await writeAuditLog({
        userId: actorUid,
        action: 'EMPLOYEE_CREATED',
        entity: 'employees',
        entityId: docId,
        after: {
          employeeId: baseFields.employeeId,
          name: baseFields.name,
          clientId: baseFields.clientId,
          siteId: baseFields.siteId,
        },
      });
      return {
        ...payload,
        createdAt: null,
        updatedAt: null,
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `employees/${docId}`);
  }
}

export async function toggleEmployeeStatus(
  actorUid: string,
  employee: EmployeeRecord,
  nextStatus: EmployeeStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'employees', employee.id), {
      status: nextStatus,
      isActive: nextStatus === 'Active',
      ...buildUpdateAuditFields(actorUid),
    });
    await writeAuditLog({
      userId: actorUid,
      action: 'EMPLOYEE_STATUS_CHANGED',
      entity: 'employees',
      entityId: employee.id,
      before: { status: employee.status },
      after: { status: nextStatus },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employees/${employee.id}`);
  }
}

export async function bulkDeactivateEmployees(
  actorUid: string,
  employees: EmployeeRecord[]
): Promise<number> {
  if (employees.length === 0) return 0;
  let updated = 0;
  try {
    for (let i = 0; i < employees.length; i += 400) {
      const chunk = employees.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const emp of chunk) {
        batch.update(doc(db, 'employees', emp.id), {
          status: 'Inactive',
          isActive: false,
          ...buildUpdateAuditFields(actorUid),
        });
        updated++;
      }
      await batch.commit();
    }
    await writeAuditLog({
      userId: actorUid,
      action: 'EMPLOYEES_BULK_DEACTIVATED',
      entity: 'employees',
      entityId: `batch_${Date.now()}`,
      after: { count: updated },
    });
    return updated;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'employees');
  }
}

export async function bulkChangeEmployeeShift(
  actorUid: string,
  employees: EmployeeRecord[],
  targetShift: ShiftRecord,
  sitesById: Record<string, SiteRecord>
): Promise<number> {
  if (employees.length === 0) return 0;
  let updated = 0;
  try {
    for (let i = 0; i < employees.length; i += 400) {
      const chunk = employees.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const emp of chunk) {
        const site = sitesById[emp.siteId];
        const nextEscort = computeEscortRequired(
          emp.gender,
          targetShift,
          site,
          emp.escortRequired
        );
        batch.update(doc(db, 'employees', emp.id), {
          defaultShiftId: targetShift.id,
          escortRequired: nextEscort,
          ...buildUpdateAuditFields(actorUid),
        });
        updated++;
      }
      await batch.commit();
    }
    await writeAuditLog({
      userId: actorUid,
      action: 'EMPLOYEES_BULK_SHIFT_CHANGED',
      entity: 'employees',
      entityId: `shift_${targetShift.id}_${Date.now()}`,
      after: { count: updated, defaultShiftId: targetShift.id, shiftName: targetShift.name },
    });
    return updated;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'employees');
  }
}

export async function bulkUpsertEmployees(
  actorUid: string,
  items: EmployeeInput[],
  existingEmployeeIdsMap: Record<string, EmployeeRecord>
): Promise<{ created: number; updated: number }> {
  if (items.length === 0) return { created: 0, updated: 0 };
  let created = 0;
  let updated = 0;

  try {
    for (let i = 0; i < items.length; i += 400) {
      const chunk = items.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const docId = makeEmployeeDocId(item.clientId, item.employeeId);
        const key = `${item.clientId}::${item.employeeId.trim().toLowerCase()}`;
        const existing = existingEmployeeIdsMap[docId] ?? existingEmployeeIdsMap[key];
        const targetId = existing ? existing.id : docId;
        const targetRef = doc(db, 'employees', targetId);
        const rawPhone = (item.phone ?? '').trim();
        const normalizedPhone = rawPhone ? normalizeIndianPhone(rawPhone).formatted : '';
        const incomingAddr = (item.homeAddress ?? '').trim();
        const incomingShiftId = (item.defaultShiftId ?? '').trim();

        const effectivePhone = normalizedPhone || existing?.phone || '';
        const effectiveAddr = incomingAddr || existing?.homeAddress || '';
        const effectiveShiftId = incomingShiftId || existing?.defaultShiftId || '';

        const dataQuality = {
          phoneMissing: !effectivePhone,
          addressMissing: !effectiveAddr,
          zoneAutoCreated: Boolean(
            item.dataQuality?.zoneAutoCreated ?? existing?.dataQuality?.zoneAutoCreated
          ),
        };

        const baseFields = {
          id: targetId,
          employeeId: item.employeeId.trim(),
          name: item.name.trim(),
          gender: item.gender,
          phone: effectivePhone,
          email: item.email?.trim().toLowerCase() || existing?.email || null,
          clientId: item.clientId,
          department: item.department?.trim() || existing?.department || null,
          siteId: item.siteId,
          homeAddress: effectiveAddr,
          pincode: item.pincode?.trim() || existing?.pincode || null,
          lat:
            typeof item.lat === 'number' && !Number.isNaN(item.lat)
              ? item.lat
              : existing?.lat ?? null,
          lng:
            typeof item.lng === 'number' && !Number.isNaN(item.lng)
              ? item.lng
              : existing?.lng ?? null,
          zoneId: item.zoneId.trim() || existing?.zoneId || '',
          defaultShiftId: effectiveShiftId,
          pickupPoint: item.pickupPoint?.trim() || existing?.pickupPoint || null,
          preferredDropPoint:
            item.preferredDropPoint?.trim() || existing?.preferredDropPoint || null,
          specialNeeds: Boolean(item.specialNeeds || existing?.specialNeeds),
          escortRequired: Boolean(item.escortRequired || existing?.escortRequired),
          ...(item.source ? { source: item.source } : {}),
          ...(item.importBatchId !== undefined ? { importBatchId: item.importBatchId } : {}),
          dataQuality,
          ...(item.lastDirection !== undefined ? { lastDirection: item.lastDirection } : {}),
          ...(item.lastShiftTime !== undefined ? { lastShiftTime: item.lastShiftTime } : {}),
          status: item.status,
          isActive: item.status === 'Active',
        };

        if (existing) {
          batch.update(targetRef, {
            ...baseFields,
            ...buildUpdateAuditFields(actorUid),
          });
          updated++;
        } else {
          batch.set(targetRef, {
            ...baseFields,
            ...buildCreateAuditFields(actorUid),
            isActive: item.status === 'Active',
          });
          created++;
        }
      }
      await batch.commit();
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'EMPLOYEES_BULK_IMPORTED',
      entity: 'employees',
      entityId: `import_${Date.now()}`,
      after: { created, updated },
    });

    return { created, updated };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'employees');
  }
}
