import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { buildUpdateAuditFields, writeAuditLog } from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { haversineKm } from '../lib/rosterEngine';
import { normalizeZoneMatchKey } from './masterData.service';
import type { ClientRecord } from '../types/auth';
import type { EmployeeRecord } from '../types/employee';
import type {
  EmployeeDutyRecord,
  KeptReferenceItem,
  MasterImportRecord,
  SafeDeleteImpactPreview,
  SafeDeleteProgress,
  SafeDeleteResult,
  SafeDeleteScope,
  ZoneOutOfAreaFlag,
} from '../types/masterData';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../types/masters';
import type { RateCardRecord } from '../types/rateCard';
import type { RosterRecord, TripRecord } from '../types/roster';

const BATCH_SIZE = 400;

function collapseSpaces(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function getZoneCityCluster(text: string): string | null {
  const s = text.toLowerCase();
  if (/(noida|greater noida|gnoida|ghaziabad|indirapuram|vaishali|vasundhara|loni)/.test(s)) {
    return 'EAST_NCR';
  }
  if (/(gurugram|gurgaon|manesar|sohna|faridabad|ballabhgarh)/.test(s)) {
    return 'SOUTH_NCR';
  }
  if (/(mumbai|thane|navi mumbai|pune|kalyan|mira road)/.test(s)) {
    return 'MAHARASHTRA';
  }
  if (/(electronic city|mysore|deccan|marathahalli|indiranagar|btm\s*layout|jp\s*nagar)/.test(s)) {
    return 'SOUTH_INDIA';
  }
  if (/(hyderabad|secunderabad|gachibowli|hitech)/.test(s)) {
    return 'TELANGANA';
  }
  if (/(chennai|tambaram|velachery|omr)/.test(s)) {
    return 'TAMIL_NADU';
  }
  if (/(kolkata|howrah|salt lake|new town)/.test(s)) {
    return 'WEST_BENGAL';
  }
  if (/(jaipur|udaipur|jodhpur|chandigarh|mohali|panchkula|lucknow|kanpur|agra|meerut|sonipat|panipat|rohtak|alwar|bhiwadi|rewari|palwal)/.test(s)) {
    return 'OTHER_OUTSTATION';
  }
  return null;
}

/**
 * Flags zones that look out of area relative to the client's sites or employee GPS spread.
 */
export function detectOutOfAreaZones(
  zones: ZoneRecord[],
  sites: SiteRecord[],
  employees: EmployeeRecord[]
): Map<string, ZoneOutOfAreaFlag> {
  const flags = new Map<string, ZoneOutOfAreaFlag>();

  const siteByClient = new Map<string, SiteRecord[]>();
  for (const s of sites) {
    const list = siteByClient.get(s.clientId) ?? [];
    list.push(s);
    siteByClient.set(s.clientId, list);
  }

  const empsByZone = new Map<string, EmployeeRecord[]>();
  for (const e of employees) {
    if (!e.zoneId || e.isDeleted) continue;
    const list = empsByZone.get(e.zoneId) ?? [];
    list.push(e);
    empsByZone.set(e.zoneId, list);
  }

  for (const z of zones) {
    if (z.isDeleted) continue;
    const label = `${z.name} ${z.city ?? ''} ${(z.areas ?? []).join(' ')}`.toLowerCase();

    // 1. Explicit placeholder/non-residential zone names
    if (
      /\b(airport|igi|t1|t2|t3|terminal|unknown|unassigned|outstation|misc|other|temp|dummy|test)\b/.test(
        label
      )
    ) {
      flags.set(z.id, {
        zoneId: z.id,
        reason: 'Generic / non-locality zone name (review before billing)',
      });
      continue;
    }

    const clientSites = siteByClient.get(z.clientId) ?? [];
    const primarySite = clientSites[0];

    // 2. Coordinate distance check when employees & site have GPS coordinates
    if (primarySite && primarySite.lat && primarySite.lng) {
      const zEmps = empsByZone.get(z.id) ?? [];
      const withCoords = zEmps.filter(
        (e) =>
          typeof e.lat === 'number' &&
          typeof e.lng === 'number' &&
          Number.isFinite(e.lat) &&
          Number.isFinite(e.lng)
      );
      if (withCoords.length > 0) {
        const avgLat = withCoords.reduce((acc, e) => acc + (e.lat as number), 0) / withCoords.length;
        const avgLng = withCoords.reduce((acc, e) => acc + (e.lng as number), 0) / withCoords.length;
        const distKm = haversineKm(primarySite.lat, primarySite.lng, avgLat, avgLng);
        if (distKm > 65) {
          flags.set(z.id, {
            zoneId: z.id,
            reason: `Average employee location is ~${Math.round(distKm)} km from site`,
          });
          continue;
        }
      }

      // 3. Cross-region heuristic compared to site address/name
      const siteCluster = getZoneCityCluster(`${primarySite.name} ${primarySite.address}`);
      const zoneCluster = getZoneCityCluster(label);
      if (zoneCluster === 'OTHER_OUTSTATION') {
        flags.set(z.id, {
          zoneId: z.id,
          reason: 'Looks like an outstation / distant city',
        });
        continue;
      }
      if (
        siteCluster &&
        zoneCluster &&
        siteCluster !== zoneCluster &&
        !(
          (siteCluster === 'EAST_NCR' && zoneCluster === 'SOUTH_NCR') ||
          (siteCluster === 'SOUTH_NCR' && zoneCluster === 'EAST_NCR')
        )
      ) {
        flags.set(z.id, {
          zoneId: z.id,
          reason: 'Appears to be in a different city/region than the site',
        });
      }
    }
  }

  return flags;
}

// ---------------------------------------------------------------------------
// DUTY SCHEDULE LISTING
// ---------------------------------------------------------------------------
export async function listEmployeeDuties(
  clientId?: string,
  maxRows = 5000
): Promise<EmployeeDutyRecord[]> {
  try {
    const q = clientId
      ? query(
          collection(db, 'employeeDuties'),
          where('clientId', '==', clientId),
          limit(maxRows)
        )
      : query(collection(db, 'employeeDuties'), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as EmployeeDutyRecord)
      .filter((r) => !r.isDeleted)
      .sort((a, b) => {
        const dc = b.date.localeCompare(a.date);
        if (dc !== 0) return dc;
        return a.employeeId.localeCompare(b.employeeId);
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'employeeDuties');
  }
}

// ---------------------------------------------------------------------------
// INLINE EMPLOYEE EDIT (NAME / PHONE / ADDRESS / ZONE)
// ---------------------------------------------------------------------------
export interface EmployeeInlinePatch {
  name: string;
  phone: string;
  homeAddress: string;
  zoneId: string;
}

export async function updateEmployeeInline(
  actorUid: string,
  emp: EmployeeRecord,
  patch: EmployeeInlinePatch,
  zones: ZoneRecord[]
): Promise<EmployeeRecord> {
  const cleanName = collapseSpaces(patch.name).slice(0, 120);
  if (cleanName.length < 2) {
    throw new Error('Employee name must be at least 2 characters.');
  }
  const cleanPhone = patch.phone.trim().slice(0, 24);
  const cleanAddress = collapseSpaces(patch.homeAddress).slice(0, 300);
  const cleanZoneId = patch.zoneId.trim();
  const targetZone = zones.find((z) => z.id === cleanZoneId);

  const dataQuality = {
    phoneMissing: !cleanPhone,
    addressMissing: !cleanAddress,
    zoneAutoCreated: Boolean(targetZone?.autoCreated),
  };

  try {
    await updateDoc(doc(db, 'employees', emp.id), {
      name: cleanName,
      phone: cleanPhone,
      homeAddress: cleanAddress,
      zoneId: cleanZoneId,
      dataQuality,
      ...buildUpdateAuditFields(actorUid),
    });

    // Keep matching employeeDuties aligned if address or zone changed
    if (cleanZoneId !== emp.zoneId || cleanAddress !== emp.homeAddress) {
      const dutiesSnap = await getDocs(
        query(
          collection(db, 'employeeDuties'),
          where('clientId', '==', emp.clientId),
          where('employeeId', '==', emp.employeeId),
          limit(500)
        )
      );
      if (!dutiesSnap.empty) {
        const docs = dutiesSnap.docs;
        for (let i = 0; i < docs.length; i += BATCH_SIZE) {
          const chunk = docs.slice(i, i + BATCH_SIZE);
          const batch = writeBatch(db);
          for (const d of chunk) {
            batch.update(d.ref, {
              zoneId: cleanZoneId,
              zoneName: targetZone?.name ?? (d.data() as EmployeeDutyRecord).zoneName,
              address: cleanAddress || (d.data() as EmployeeDutyRecord).address,
              ...buildUpdateAuditFields(actorUid),
            });
          }
          await batch.commit();
        }
      }
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'MASTER_EMPLOYEE_UPDATED',
      entity: 'employees',
      entityId: emp.id,
      before: {
        name: emp.name,
        phone: emp.phone,
        homeAddress: emp.homeAddress,
        zoneId: emp.zoneId,
      },
      after: {
        name: cleanName,
        phone: cleanPhone,
        homeAddress: cleanAddress,
        zoneId: cleanZoneId,
        dataQuality,
      },
    });

    return {
      ...emp,
      name: cleanName,
      phone: cleanPhone,
      homeAddress: cleanAddress,
      zoneId: cleanZoneId,
      dataQuality,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employees/${emp.id}`);
  }
}

// ---------------------------------------------------------------------------
// ZONE MANAGEMENT: RENAME, MERGE, SAFE DELETE (SOFT-DELETE PER RULES)
// ---------------------------------------------------------------------------
export async function renameZoneSafe(
  actorUid: string,
  zone: ZoneRecord,
  newNameRaw: string,
  existingZones: ZoneRecord[]
): Promise<{ updatedDuties: number }> {
  const newName = collapseSpaces(newNameRaw).slice(0, 100);
  if (newName.length < 2) {
    throw new Error('Zone name must be at least 2 characters.');
  }
  const newKey = normalizeZoneMatchKey(newName);
  const conflict = existingZones.find(
    (z) =>
      !z.isDeleted &&
      z.id !== zone.id &&
      z.clientId === zone.clientId &&
      normalizeZoneMatchKey(z.name) === newKey
  );
  if (conflict) {
    throw new Error(`Another zone named "${conflict.name}" already exists. Use Merge instead.`);
  }

  try {
    await updateDoc(doc(db, 'zones', zone.id), {
      name: newName,
      ...buildUpdateAuditFields(actorUid),
    });

    const dutiesSnap = await getDocs(
      query(
        collection(db, 'employeeDuties'),
        where('clientId', '==', zone.clientId),
        where('zoneId', '==', zone.id),
        limit(5000)
      )
    );
    const docs = dutiesSnap.docs;
    for (let i = 0; i < docs.length; i += BATCH_SIZE) {
      const chunk = docs.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const d of chunk) {
        batch.update(d.ref, {
          zoneName: newName,
          ...buildUpdateAuditFields(actorUid),
        });
      }
      await batch.commit();
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'MASTER_ZONE_RENAMED',
      entity: 'zones',
      entityId: zone.id,
      before: { name: zone.name },
      after: { name: newName, updatedDuties: docs.length },
    });

    return { updatedDuties: docs.length };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `zones/${zone.id}`);
  }
}

export async function mergeZonesSafe(
  actorUid: string,
  sourceZone: ZoneRecord,
  targetZone: ZoneRecord
): Promise<{ movedEmployees: number; movedDuties: number }> {
  if (sourceZone.id === targetZone.id) {
    throw new Error('Source and target zones must be different.');
  }
  if (sourceZone.clientId !== targetZone.clientId) {
    throw new Error('Zones must belong to the same client.');
  }

  try {
    const [empSnap, dutySnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'employees'),
          where('clientId', '==', sourceZone.clientId),
          limit(5000)
        )
      ),
      getDocs(
        query(
          collection(db, 'employeeDuties'),
          where('clientId', '==', sourceZone.clientId),
          where('zoneId', '==', sourceZone.id),
          limit(5000)
        )
      ),
    ]);

    const empsToMove = empSnap.docs.filter(
      (d) => (d.data() as EmployeeRecord).zoneId === sourceZone.id && !(d.data() as EmployeeRecord).isDeleted
    );
    const dutiesToMove = dutySnap.docs;

    for (let i = 0; i < empsToMove.length; i += BATCH_SIZE) {
      const chunk = empsToMove.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const d of chunk) {
        const empData = d.data() as EmployeeRecord;
        batch.update(d.ref, {
          zoneId: targetZone.id,
          dataQuality: {
            phoneMissing: Boolean(empData.dataQuality?.phoneMissing ?? !empData.phone),
            addressMissing: Boolean(empData.dataQuality?.addressMissing ?? !empData.homeAddress),
            zoneAutoCreated: Boolean(targetZone.autoCreated),
          },
          ...buildUpdateAuditFields(actorUid),
        });
      }
      await batch.commit();
    }

    for (let i = 0; i < dutiesToMove.length; i += BATCH_SIZE) {
      const chunk = dutiesToMove.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const d of chunk) {
        batch.update(d.ref, {
          zoneId: targetZone.id,
          zoneName: targetZone.name,
          ...buildUpdateAuditFields(actorUid),
        });
      }
      await batch.commit();
    }

    // Soft-delete source zone (zones collection keeps allow delete: if false)
    await updateDoc(doc(db, 'zones', sourceZone.id), {
      status: 'inactive',
      isActive: false,
      isDeleted: true,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'MASTER_ZONES_MERGED',
      entity: 'zones',
      entityId: sourceZone.id,
      before: { sourceZoneId: sourceZone.id, sourceZoneName: sourceZone.name },
      after: {
        targetZoneId: targetZone.id,
        targetZoneName: targetZone.name,
        movedEmployees: empsToMove.length,
        movedDuties: dutiesToMove.length,
      },
    });

    return {
      movedEmployees: empsToMove.length,
      movedDuties: dutiesToMove.length,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `zones/${sourceZone.id}`);
  }
}

export async function deleteUnusedZoneSafe(
  actorUid: string,
  zone: ZoneRecord
): Promise<void> {
  try {
    const [empSnap, dutySnap, rosterSnap, tripSnap, rateCardSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'employees'), where('clientId', '==', zone.clientId), limit(5000))
      ),
      getDocs(
        query(
          collection(db, 'employeeDuties'),
          where('clientId', '==', zone.clientId),
          where('zoneId', '==', zone.id),
          limit(50)
        )
      ),
      getDocs(
        query(collection(db, 'rosters'), where('clientId', '==', zone.clientId), limit(500))
      ),
      getDocs(
        query(collection(db, 'trips'), where('clientId', '==', zone.clientId), limit(1000))
      ),
      getDocs(query(collection(db, 'rateCards'), where('isDeleted', '==', false), limit(300))),
    ]);

    const empCount = empSnap.docs.filter(
      (d) => !(d.data() as EmployeeRecord).isDeleted && (d.data() as EmployeeRecord).zoneId === zone.id
    ).length;
    if (empCount > 0) {
      throw new Error(`Cannot delete "${zone.name}": ${empCount} employee(s) still use this zone.`);
    }
    if (!dutySnap.empty) {
      throw new Error(`Cannot delete "${zone.name}": duty schedule rows still reference this zone.`);
    }

    const usedInRoster = rosterSnap.docs.some((d) => {
      const r = d.data() as RosterRecord;
      if (r.isDeleted) return false;
      return (r.routes ?? []).some(
        (rt) =>
          (rt.zoneIds ?? []).includes(zone.id) ||
          (rt.stops ?? []).some((st) => st.zoneId === zone.id)
      );
    });
    if (usedInRoster) {
      throw new Error(`Cannot delete "${zone.name}": referenced by an existing roster.`);
    }

    const usedInTrip = tripSnap.docs.some((d) => {
      const t = d.data() as TripRecord;
      if (t.isDeleted) return false;
      return (
        (t.originalZoneIds ?? []).includes(zone.id) ||
        (t.stops ?? []).some((st) => st.zoneId === zone.id)
      );
    });
    if (usedInTrip) {
      throw new Error(`Cannot delete "${zone.name}": referenced by a trip.`);
    }

    const usedInRateCard = rateCardSnap.docs.some((d) => {
      const rc = d.data() as RateCardRecord;
      if (rc.isDeleted) return false;
      return (rc.slabs ?? []).some((sl) => sl.zoneId === zone.id);
    });
    if (usedInRateCard) {
      throw new Error(`Cannot delete "${zone.name}": used in a Rate Card slab.`);
    }

    await updateDoc(doc(db, 'zones', zone.id), {
      status: 'inactive',
      isActive: false,
      isDeleted: true,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'MASTER_ZONE_REMOVED',
      entity: 'zones',
      entityId: zone.id,
      before: { name: zone.name, code: zone.code, autoCreated: Boolean(zone.autoCreated) },
    });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Cannot delete')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `zones/${zone.id}`);
  }
}

// ---------------------------------------------------------------------------
// EXCEL EXPORTS (DYNAMIC XLSX IMPORT)
// ---------------------------------------------------------------------------
export async function exportMasterEmployeesExcel(
  employees: EmployeeRecord[],
  zones: ZoneRecord[],
  shifts: ShiftRecord[],
  clients: ClientRecord[],
  sites: SiteRecord[],
  fileName?: string
): Promise<void> {
  const XLSX = await import('xlsx');
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const shiftById = new Map(shifts.map((s) => [s.id, s]));
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const siteById = new Map(sites.map((s) => [s.id, s]));

  const rows = employees.map((e) => ({
    'Client': clientById.get(e.clientId)?.name ?? e.clientId,
    'Site': siteById.get(e.siteId)?.name ?? e.siteId,
    'EmpId': e.employeeId,
    'Name': e.name,
    'Gender': e.gender,
    'Phone': e.phone || '',
    'Home Address': e.homeAddress || '',
    'Billing Zone': zoneById.get(e.zoneId)?.name ?? '',
    'Default Shift': shiftById.get(e.defaultShiftId)?.name ?? '',
    'Last Direction':
      e.lastDirection === 'PICKUP'
        ? 'LOGIN'
        : e.lastDirection === 'DROP'
        ? 'LOGOUT'
        : '',
    'Last Shift Time': e.lastShiftTime ?? '',
    'Guard Flag': e.escortRequired ? 'YES' : 'NO',
    'Source': e.source ?? 'MANUAL',
    'Batch ID': e.importBatchId ?? '',
    'Status': e.status,
    'Phone Missing': e.dataQuality?.phoneMissing || !e.phone ? 'YES' : 'NO',
    'Address Missing': e.dataQuality?.addressMissing || !e.homeAddress ? 'YES' : 'NO',
    'Zone Missing': !e.zoneId ? 'YES' : 'NO',
    'Zone Auto-Created': e.dataQuality?.zoneAutoCreated ? 'YES' : 'NO',
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Employees Master');
  const outName = fileName ?? `FleetOps_Master_Employees_${new Date().toISOString().slice(0, 10)}.xlsx`;
  XLSX.writeFile(wb, outName);
}

export async function exportDataQualityIssuesExcel(
  employees: EmployeeRecord[],
  zones: ZoneRecord[],
  clients: ClientRecord[],
  fileName?: string
): Promise<void> {
  const XLSX = await import('xlsx');
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const clientById = new Map(clients.map((c) => [c.id, c]));

  const rows = employees
    .filter((e) => !e.homeAddress || !e.phone || !e.zoneId)
    .map((e) => {
      const issues: string[] = [];
      if (!e.homeAddress) issues.push('Address missing');
      if (!e.phone) issues.push('Phone missing');
      if (!e.zoneId) issues.push('Zone missing');
      return {
        'Client': clientById.get(e.clientId)?.name ?? e.clientId,
        'EmpId': e.employeeId,
        'Name': e.name,
        'Gender': e.gender,
        'Phone': e.phone || '',
        'Home Address': e.homeAddress || '',
        'Billing Zone': zoneById.get(e.zoneId)?.name ?? '',
        'Issues': issues.join('; '),
        'Source': e.source ?? 'MANUAL',
        'Batch ID': e.importBatchId ?? '',
      };
    });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Data Quality Issues');
  const outName =
    fileName ?? `FleetOps_Data_Quality_Issues_${new Date().toISOString().slice(0, 10)}.xlsx`;
  XLSX.writeFile(wb, outName);
}

// ---------------------------------------------------------------------------
// SAFE DELETE ENGINE (PREVIEW + CHUNKED EXECUTION + RETRYABLE + AUDIT LOG)
// ---------------------------------------------------------------------------
function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

export async function computeSafeDeleteImpact(
  scope: SafeDeleteScope
): Promise<SafeDeleteImpactPreview> {
  const [
    importsSnap,
    empSnap,
    dutySnap,
    zoneSnap,
    shiftSnap,
    rosterSnap,
    tripSnap,
    rateCardSnap,
    invoiceSnap,
  ] = await Promise.all([
    getDocs(collection(db, 'masterImports')),
    getDocs(collection(db, 'employees')),
    getDocs(collection(db, 'employeeDuties')),
    getDocs(collection(db, 'zones')),
    getDocs(collection(db, 'shifts')),
    getDocs(collection(db, 'rosters')),
    getDocs(collection(db, 'trips')),
    getDocs(collection(db, 'rateCards')),
    getDocs(collection(db, 'invoices')).catch(() => null),
  ]);

  const allImports = importsSnap.docs
    .map((d) => d.data() as MasterImportRecord)
    .filter((m) => !m.isDeleted && m.status === 'ACTIVE');

  let targetBatches: MasterImportRecord[] = [];
  if (scope.kind === 'BATCH') {
    targetBatches = allImports.filter((m) => m.id === scope.batchId);
  } else if (scope.kind === 'CLIENT_REPLACE') {
    targetBatches = allImports.filter((m) => m.clientId === scope.clientId);
  } else {
    targetBatches = scope.clientId
      ? allImports.filter((m) => m.clientId === scope.clientId)
      : allImports;
  }

  const targetBatchIds = new Set(targetBatches.map((b) => b.id));
  if (scope.kind === 'BATCH' && targetBatchIds.size === 0) {
    targetBatchIds.add(scope.batchId);
  }
  const hasDummyBatch = targetBatches.some((b) => b.isDummy);

  const scopeClientFilter =
    scope.kind === 'CLIENT_REPLACE'
      ? scope.clientId
      : scope.kind === 'ALL_MASTER'
      ? scope.clientId
      : undefined;

  const allEmployees = empSnap.docs.map((d) => d.data() as EmployeeRecord);
  const allDuties = dutySnap.docs.map((d) => d.data() as EmployeeDutyRecord);
  const allZones = zoneSnap.docs.map((d) => d.data() as ZoneRecord).filter((z) => !z.isDeleted);
  const allShifts = shiftSnap.docs.map((d) => d.data() as ShiftRecord).filter((s) => !s.isDeleted);
  const allRosters = rosterSnap.docs.map((d) => d.data() as RosterRecord).filter((r) => !r.isDeleted);
  const allTrips = tripSnap.docs.map((d) => d.data() as TripRecord).filter((t) => !t.isDeleted);
  const allRateCards = rateCardSnap.docs
    .map((d) => d.data() as RateCardRecord)
    .filter((rc) => !rc.isDeleted);
  const allInvoices = invoiceSnap ? invoiceSnap.docs.map((d) => d.data() as Record<string, unknown>) : [];

  // Target duties to hard-delete
  const targetDuties = allDuties.filter((du) => {
    if (scope.kind === 'BATCH') return du.importBatchId === scope.batchId;
    if (scopeClientFilter) return du.clientId === scopeClientFilter;
    return targetBatchIds.has(du.importBatchId) || Boolean(du.importBatchId);
  });
  const dutyIdsToDelete = targetDuties.map((d) => d.id);
  const deletingDutyIdsSet = new Set(dutyIdsToDelete);

  // Target MASTER_UPLOAD employees belonging to scope
  const targetEmployees = allEmployees.filter((e) => {
    if (e.source !== 'MASTER_UPLOAD') return false;
    if (scope.kind === 'BATCH') return e.importBatchId === scope.batchId;
    if (scopeClientFilter) return e.clientId === scopeClientFilter;
    return true;
  });
  const targetEmpDocIds = new Set(targetEmployees.map((e) => e.id));
  const targetEmpCodes = new Set(targetEmployees.map((e) => e.employeeId.toUpperCase()));

  // Classify rosters: Draft vs Published/Completed/Locked
  const draftRostersToDelete: RosterRecord[] = [];
  const keptRosters: RosterRecord[] = [];

  for (const r of allRosters) {
    if (scopeClientFilter && r.clientId !== scopeClientFilter) {
      keptRosters.push(r);
      continue;
    }
    const usesTargetEmp =
      (r.routes ?? []).some((rt) =>
        (rt.stops ?? []).some(
          (st) =>
            targetEmpDocIds.has(st.employeeDocId) ||
            targetEmpCodes.has((st.employeeId ?? '').toUpperCase())
        )
      ) ||
      (r.uploadedRosterRows ?? []).some(
        (row) =>
          targetEmpDocIds.has(row.employeeDocId) ||
          targetEmpCodes.has((row.employeeId ?? '').toUpperCase())
      );

    if (r.status === 'Draft' && usesTargetEmp) {
      draftRostersToDelete.push(r);
    } else {
      keptRosters.push(r);
    }
  }
  const deletingDraftRosterIds = new Set(draftRostersToDelete.map((r) => r.id));

  // Track employee references in kept (Published/Completed/etc.) rosters and all trips
  const empRefReasons = new Map<string, Set<string>>();
  const markEmpRef = (empDocId: string, reason: string) => {
    if (!empDocId) return;
    const set = empRefReasons.get(empDocId) ?? new Set<string>();
    set.add(reason);
    empRefReasons.set(empDocId, set);
  };

  let publishedRostersKeptCount = 0;
  for (const r of keptRosters) {
    let touchesTarget = false;
    for (const rt of r.routes ?? []) {
      for (const st of rt.stops ?? []) {
        if (targetEmpDocIds.has(st.employeeDocId)) {
          touchesTarget = true;
          markEmpRef(st.employeeDocId, `${r.status} roster (${r.date})`);
        }
      }
    }
    for (const row of r.uploadedRosterRows ?? []) {
      if (targetEmpDocIds.has(row.employeeDocId)) {
        touchesTarget = true;
        markEmpRef(row.employeeDocId, `${r.status} roster (${r.date})`);
      }
    }
    if (touchesTarget) publishedRostersKeptCount++;
  }

  let tripsKeptCount = 0;
  for (const t of allTrips) {
    let touchesTarget = false;
    for (const empKey of t.employeeIds ?? []) {
      if (targetEmpDocIds.has(empKey)) {
        touchesTarget = true;
        markEmpRef(empKey, `Trip ${t.date}`);
      }
    }
    for (const st of t.stops ?? []) {
      if (targetEmpDocIds.has(st.employeeDocId)) {
        touchesTarget = true;
        markEmpRef(st.employeeDocId, `Trip ${t.date}`);
      }
    }
    if (touchesTarget) tripsKeptCount++;
  }

  // Check invoices that link to any trip referencing target employees
  const tripsTouchingTarget = new Set(
    allTrips
      .filter((t) =>
        (t.stops ?? []).some((st) => targetEmpDocIds.has(st.employeeDocId)) ||
        (t.employeeIds ?? []).some((id) => targetEmpDocIds.has(id))
      )
      .map((t) => t.id)
  );
  let invoicesKeptCount = 0;
  for (const inv of allInvoices) {
    const tripIds = Array.isArray(inv.tripIds) ? (inv.tripIds as string[]) : [];
    const hit = tripIds.some((id) => tripsTouchingTarget.has(id));
    if (hit) invoicesKeptCount++;
  }

  // Split target employees into hard-delete vs archive/deactivate
  const employeesToDeleteIds: string[] = [];
  const employeesToArchive: KeptReferenceItem[] = [];
  const survivingEmployeeIds = new Set<string>();

  for (const e of targetEmployees) {
    const reasons = empRefReasons.get(e.id);
    if (reasons && reasons.size > 0) {
      survivingEmployeeIds.add(e.id);
      employeesToArchive.push({
        id: e.id,
        label: `${e.employeeId} — ${e.name}`,
        reason: `Referenced by ${Array.from(reasons).slice(0, 2).join(', ')}. Will deactivate & archive instead of deleting.`,
      });
    } else {
      employeesToDeleteIds.push(e.id);
    }
  }

  // Remaining employees that will NOT be deleted
  const keptEmployees = allEmployees.filter(
    (e) => !e.isDeleted && (!targetEmpDocIds.has(e.id) || survivingEmployeeIds.has(e.id))
  );
  const keptDuties = allDuties.filter((d) => !d.isDeleted && !deletingDutyIdsSet.has(d.id));
  const keptRostersFinal = allRosters.filter((r) => !deletingDraftRosterIds.has(r.id));

  // Evaluate auto-created zones belonging to scope
  const candidateZones = allZones.filter((z) => {
    if (!z.autoCreated) return false;
    if (scope.kind === 'BATCH') return z.importBatchId === scope.batchId;
    if (scopeClientFilter) return z.clientId === scopeClientFilter;
    return Boolean(z.importBatchId);
  });

  const zonesToRemove: Array<{ id: string; name: string }> = [];
  const zonesKept: KeptReferenceItem[] = [];

  for (const z of candidateZones) {
    const reasons: string[] = [];
    const usedByEmp = keptEmployees.filter((e) => e.zoneId === z.id).length;
    if (usedByEmp > 0) reasons.push(`${usedByEmp} kept employee(s)`);
    const usedByDuty = keptDuties.some((d) => d.zoneId === z.id);
    if (usedByDuty) reasons.push('other batch duty rows');
    const usedByRoster = keptRostersFinal.some((r) =>
      (r.routes ?? []).some(
        (rt) => (rt.zoneIds ?? []).includes(z.id) || (rt.stops ?? []).some((st) => st.zoneId === z.id)
      )
    );
    if (usedByRoster) reasons.push('published/kept roster');
    const usedByTrip = allTrips.some(
      (t) => (t.originalZoneIds ?? []).includes(z.id) || (t.stops ?? []).some((st) => st.zoneId === z.id)
    );
    if (usedByTrip) reasons.push('trip history');
    const usedByRateCard = allRateCards.some((rc) => (rc.slabs ?? []).some((sl) => sl.zoneId === z.id));
    if (usedByRateCard) reasons.push('rate card slab');

    if (reasons.length > 0) {
      zonesKept.push({
        id: z.id,
        label: z.name,
        reason: `Used by ${reasons.join(', ')}`,
      });
    } else {
      zonesToRemove.push({ id: z.id, name: z.name });
    }
  }

  // Evaluate auto-created shifts belonging to scope
  const candidateShifts = allShifts.filter((s) => {
    if (!s.autoCreated) return false;
    if (scope.kind === 'BATCH') return s.importBatchId === scope.batchId;
    if (scopeClientFilter) return s.clientId === scopeClientFilter;
    return Boolean(s.importBatchId);
  });

  const shiftsToRemove: Array<{ id: string; name: string }> = [];
  const shiftsKept: KeptReferenceItem[] = [];

  for (const s of candidateShifts) {
    const reasons: string[] = [];
    const usedByEmp = keptEmployees.filter((e) => e.defaultShiftId === s.id).length;
    if (usedByEmp > 0) reasons.push(`${usedByEmp} kept employee(s)`);
    const usedByDuty = keptDuties.some((d) => d.shiftId === s.id);
    if (usedByDuty) reasons.push('other batch duty rows');
    const usedByRoster = keptRostersFinal.some((r) => r.shiftId === s.id);
    if (usedByRoster) reasons.push('published/kept roster');
    const usedByTrip = allTrips.some((t) => t.shiftId === s.id);
    if (usedByTrip) reasons.push('trip history');

    if (reasons.length > 0) {
      shiftsKept.push({
        id: s.id,
        label: s.name,
        reason: `Used by ${reasons.join(', ')}`,
      });
    } else {
      shiftsToRemove.push({ id: s.id, name: s.name });
    }
  }

  // Gracefully inspect rosterArchives (collection is introduced in a later step)
  let testArchiveIdsAvailable: string[] = [];
  let testArchivesCheckSkipped = false;
  try {
    const archivesSnap = await getDocs(
      query(collection(db, 'rosterArchives'), where('isDummy', '==', true), limit(500))
    );
    testArchiveIdsAvailable = archivesSnap.docs.map((d) => d.id);
  } catch {
    testArchivesCheckSkipped = true;
    testArchiveIdsAvailable = [];
  }

  return {
    scope,
    targetBatches,
    hasDummyBatch,
    employeesToDeleteIds,
    employeesToArchive,
    dutyIdsToDelete,
    draftRosterIdsToDelete: draftRostersToDelete.map((r) => r.id),
    publishedRostersKeptCount,
    tripsKeptCount,
    invoicesKeptCount,
    zonesToRemove,
    zonesKept,
    shiftsToRemove,
    shiftsKept,
    testArchiveIdsAvailable,
    testArchivesCheckSkipped,
  };
}

export async function executeSafeDeleteMasterData(params: {
  actorUid: string;
  impact: SafeDeleteImpactPreview;
  deleteTestArchives: boolean;
  onProgress?: (progress: SafeDeleteProgress) => void;
}): Promise<SafeDeleteResult> {
  const { actorUid, impact, deleteTestArchives, onProgress } = params;
  const nowIso = new Date().toISOString();

  const totalOps =
    impact.dutyIdsToDelete.length +
    impact.draftRosterIdsToDelete.length +
    impact.employeesToDeleteIds.length +
    impact.employeesToArchive.length +
    impact.zonesToRemove.length +
    impact.shiftsToRemove.length +
    (deleteTestArchives ? impact.testArchiveIdsAvailable.length : 0) +
    impact.targetBatches.length;

  let doneOps = 0;
  const report = (phase: string) => {
    const pct = totalOps > 0 ? Math.min(100, Math.round((doneOps / totalOps) * 100)) : 100;
    onProgress?.({ phase, done: doneOps, total: Math.max(1, totalOps), pct });
  };

  const result: SafeDeleteResult = {
    deletedBatches: 0,
    deletedEmployees: 0,
    archivedEmployees: 0,
    deletedDuties: 0,
    deletedDraftRosters: 0,
    removedZones: 0,
    keptZones: impact.zonesKept.length,
    removedShifts: 0,
    keptShifts: impact.shiftsKept.length,
    deletedTestArchives: 0,
    failedChunks: 0,
    errors: [],
  };

  const runChunk = async (
    label: string,
    items: string[],
    applyItem: (batch: ReturnType<typeof writeBatch>, id: string) => void,
    onSuccess: (count: number) => void
  ) => {
    for (const chunk of chunkArray(items, BATCH_SIZE)) {
      try {
        const batch = writeBatch(db);
        for (const id of chunk) applyItem(batch, id);
        await batch.commit();
        onSuccess(chunk.length);
      } catch (err) {
        result.failedChunks++;
        result.errors.push(`${label}: ${err instanceof Error ? err.message : 'Batch write failed'}`);
      }
      doneOps += chunk.length;
      report(`${label} (${doneOps}/${totalOps})`);
    }
  };

  // 1. Delete duty rows
  await runChunk(
    'Removing duty schedule rows',
    impact.dutyIdsToDelete,
    (b, id) => b.delete(doc(db, 'employeeDuties', id)),
    (n) => {
      result.deletedDuties += n;
    }
  );

  // 2. Delete Draft rosters built from batch
  await runChunk(
    'Removing Draft rosters',
    impact.draftRosterIdsToDelete,
    (b, id) => b.delete(doc(db, 'rosters', id)),
    (n) => {
      result.deletedDraftRosters += n;
    }
  );

  // 3. Hard-delete unreferenced MASTER_UPLOAD employees
  await runChunk(
    'Removing unreferenced employees',
    impact.employeesToDeleteIds,
    (b, id) => b.delete(doc(db, 'employees', id)),
    (n) => {
      result.deletedEmployees += n;
    }
  );

  // 4. Archive/deactivate employees referenced by published rosters or trips
  const archiveReasonMap = new Map(impact.employeesToArchive.map((item) => [item.id, item.reason]));
  await runChunk(
    'Archiving employees with trip/roster history',
    impact.employeesToArchive.map((i) => i.id),
    (b, id) =>
      b.update(doc(db, 'employees', id), {
        status: 'Inactive',
        isActive: false,
        archived: true,
        archivedAt: nowIso,
        archivedReason: (archiveReasonMap.get(id) ?? 'Referenced by history').slice(0, 200),
        ...buildUpdateAuditFields(actorUid),
      }),
    (n) => {
      result.archivedEmployees += n;
    }
  );

  // 5. Soft-delete unused auto-created zones (rules keep allow delete: if false)
  await runChunk(
    'Deactivating unused auto-created zones',
    impact.zonesToRemove.map((z) => z.id),
    (b, id) =>
      b.update(doc(db, 'zones', id), {
        status: 'inactive',
        isActive: false,
        isDeleted: true,
        ...buildUpdateAuditFields(actorUid),
      }),
    (n) => {
      result.removedZones += n;
    }
  );

  // 6. Soft-delete unused auto-created shifts (rules keep allow delete: if false)
  await runChunk(
    'Deactivating unused auto-created shifts',
    impact.shiftsToRemove.map((s) => s.id),
    (b, id) =>
      b.update(doc(db, 'shifts', id), {
        status: 'inactive',
        isActive: false,
        isDeleted: true,
        ...buildUpdateAuditFields(actorUid),
      }),
    (n) => {
      result.removedShifts += n;
    }
  );

  // 7. Optionally delete dummy test archives (safe no-op if collection not yet created)
  if (deleteTestArchives && impact.testArchiveIdsAvailable.length > 0) {
    await runChunk(
      'Removing dummy test archives',
      impact.testArchiveIdsAvailable,
      (b, id) => b.delete(doc(db, 'rosterArchives', id)),
      (n) => {
        result.deletedTestArchives += n;
      }
    );
  }

  // 8. Mark target masterImports docs as status: 'DELETED'
  await runChunk(
    'Marking import batch(es) as DELETED',
    impact.targetBatches.map((m) => m.id),
    (b, id) =>
      b.update(doc(db, 'masterImports', id), {
        status: 'DELETED',
        isActive: false,
        isDeleted: true,
        ...buildUpdateAuditFields(actorUid),
      }),
    (n) => {
      result.deletedBatches += n;
    }
  );

  report('Writing audit log…');
  await writeAuditLog({
    userId: actorUid,
    action: 'MASTER_DATA_DELETED',
    entity: 'masterImports',
    entityId:
      impact.scope.kind === 'BATCH'
        ? impact.scope.batchId
        : impact.scope.kind === 'CLIENT_REPLACE'
        ? `replace_${impact.scope.clientId}`
        : 'all_master',
    after: {
      scope: impact.scope,
      batchIds: impact.targetBatches.map((b) => b.id),
      counts: {
        deletedBatches: result.deletedBatches,
        deletedEmployees: result.deletedEmployees,
        archivedEmployees: result.archivedEmployees,
        deletedDuties: result.deletedDuties,
        deletedDraftRosters: result.deletedDraftRosters,
        removedZones: result.removedZones,
        keptZones: result.keptZones,
        removedShifts: result.removedShifts,
        keptShifts: result.keptShifts,
        deletedTestArchives: result.deletedTestArchives,
      },
      failedChunks: result.failedChunks,
    },
  });

  report('Safe delete completed');
  return result;
}
