import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  buildCreateAuditFields,
  buildUpdateAuditFields,
  writeAuditLog,
} from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import type { ReportsSourceBundle } from '../lib/phase11AnalyticsEngine';
import { listScopedBillingMonthLocks, listScopedDriverDutyLogsForMonth, listScopedRostersForBilling } from './cabBilling.service';
import { listScopedInvoices } from './billing.service';
import { listScopedShiftsForEmployees } from './employees.service';
import { getTodayIso, listScopedDrivers, listScopedVehicles } from './fleet.service';
import { listVehicleTypes } from './masters.service';
import { listScopedMessages } from './messaging.service';
import { listScopedRateCards } from './rateCards.service';
import { listScopedCabDeductions, listScopedTaxiDeployments } from './taxi.service';
import { listScopedAlerts, listScopedRosterConfigs, listScopedTrips } from './trips.service';
import { listScopedClientsSitesZones, listScopedDocuments, listScopedVendors } from './vendors.service';
import type { UserRecord } from '../types/auth';
import type { CabStatusRecord, FreeCabEventRecord } from '../types/fleet';
import type { ReportScheduleRecord, ScheduleFrequency } from '../types/reports';

function hasModuleView(user: UserRecord, mod: keyof UserRecord['permissions']): boolean {
  return user.role === 'SUPER_ADMIN' || Boolean(user.permissions?.[mod]?.view);
}

function makeScheduleId(reportKey: string): string {
  const clean = reportKey.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 24);
  return `rs_${clean}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function computeNextRunIso(
  frequency: ScheduleFrequency,
  runTime = '08:00'
): string {
  const now = new Date();
  const next = new Date(now);
  const [hh, mm] = runTime.split(':').map((n) => Number(n) || 0);
  next.setHours(hh, mm, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + (frequency === 'DAILY' ? 1 : frequency === 'WEEKLY' ? 7 : 30));
  }
  return next.toISOString();
}

async function listScopedCabStatusesSafe(user: UserRecord): Promise<CabStatusRecord[]> {
  if (
    !hasModuleView(user, 'controlDesk') &&
    !hasModuleView(user, 'trips') &&
    !hasModuleView(user, 'roster')
  ) {
    return [];
  }
  try {
    const q =
      user.orgType === 'platform'
        ? query(collection(db, 'cabStatus'), where('isDeleted', '==', false), limit(300))
        : user.orgType === 'vendor'
        ? query(collection(db, 'cabStatus'), where('vendorId', '==', user.orgId), limit(250))
        : user.orgType === 'subvendor'
        ? query(collection(db, 'cabStatus'), where('subVendorId', '==', user.orgId), limit(200))
        : query(collection(db, 'cabStatus'), where('clientIds', 'array-contains', user.orgId), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CabStatusRecord).filter((r) => !r.isDeleted);
  } catch {
    return [];
  }
}

async function listScopedFreeCabEventsSafe(user: UserRecord): Promise<FreeCabEventRecord[]> {
  if (
    !hasModuleView(user, 'controlDesk') &&
    !hasModuleView(user, 'trips') &&
    !hasModuleView(user, 'reports')
  ) {
    return [];
  }
  try {
    const q =
      user.orgType === 'platform'
        ? query(collection(db, 'freeCabEvents'), where('isDeleted', '==', false), limit(300))
        : user.orgType === 'vendor'
        ? query(collection(db, 'freeCabEvents'), where('vendorId', '==', user.orgId), limit(250))
        : user.orgType === 'subvendor'
        ? query(collection(db, 'freeCabEvents'), where('subVendorId', '==', user.orgId), limit(200))
        : query(collection(db, 'freeCabEvents'), where('clientIds', 'array-contains', user.orgId), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as FreeCabEventRecord).filter((r) => !r.isDeleted);
  } catch {
    return [];
  }
}

export async function loadPhase11Workspace(
  user: UserRecord,
  billingMonth = getTodayIso().slice(0, 7)
): Promise<ReportsSourceBundle> {
  const isClient = user.orgType === 'client';

  const canVehicles =
    !isClient &&
    (hasModuleView(user, 'vehicles') ||
      hasModuleView(user, 'compliance') ||
      hasModuleView(user, 'billing') ||
      hasModuleView(user, 'trips') ||
      hasModuleView(user, 'roster') ||
      hasModuleView(user, 'controlDesk'));

  const canDrivers =
    !isClient &&
    (hasModuleView(user, 'drivers') ||
      hasModuleView(user, 'compliance') ||
      hasModuleView(user, 'billing') ||
      hasModuleView(user, 'trips') ||
      hasModuleView(user, 'roster'));

  const canDocs =
    !isClient &&
    (hasModuleView(user, 'compliance') ||
      hasModuleView(user, 'vehicles') ||
      hasModuleView(user, 'drivers') ||
      hasModuleView(user, 'vendors') ||
      hasModuleView(user, 'subVendors'));

  const canTaxi =
    !isClient &&
    (hasModuleView(user, 'taxi') ||
      hasModuleView(user, 'controlDesk') ||
      hasModuleView(user, 'trips') ||
      hasModuleView(user, 'billing'));

  const canRateCards =
    !isClient &&
    (hasModuleView(user, 'rateCards') || hasModuleView(user, 'billing'));

  const canRosters = hasModuleView(user, 'roster') || hasModuleView(user, 'billing');
  const canInvoices = hasModuleView(user, 'billing');
  const canMessages = hasModuleView(user, 'messaging');

  const [
    trips,
    rosters,
    vendors,
    vehicles,
    drivers,
    documents,
    alerts,
    cabStatuses,
    freeCabEvents,
    dutyLogs,
    taxiDeployments,
    cabDeductions,
    messages,
    invoices,
    rateCards,
    vehicleTypes,
  ] = await Promise.all([
    hasModuleView(user, 'trips') || hasModuleView(user, 'roster') || hasModuleView(user, 'billing') || hasModuleView(user, 'reports') || hasModuleView(user, 'dashboard')
      ? listScopedTrips(user).catch(() => [])
      : Promise.resolve([]),
    canRosters ? listScopedRostersForBilling(user).catch(() => []) : Promise.resolve([]),
    !isClient ? listScopedVendors(user).catch(() => []) : Promise.resolve([]),
    canVehicles ? listScopedVehicles(user).catch(() => []) : Promise.resolve([]),
    canDrivers ? listScopedDrivers(user).catch(() => []) : Promise.resolve([]),
    canDocs ? listScopedDocuments(user).catch(() => []) : Promise.resolve([]),
    listScopedAlerts(user).catch(() => []),
    listScopedCabStatusesSafe(user),
    listScopedFreeCabEventsSafe(user),
    !isClient ? listScopedDriverDutyLogsForMonth(user, billingMonth).catch(() => []) : Promise.resolve([]),
    canTaxi ? listScopedTaxiDeployments(user).catch(() => []) : Promise.resolve([]),
    canTaxi ? listScopedCabDeductions(user).catch(() => []) : Promise.resolve([]),
    canMessages ? listScopedMessages(user).catch(() => []) : Promise.resolve([]),
    canInvoices ? listScopedInvoices(user).catch(() => []) : Promise.resolve([]),
    canRateCards ? listScopedRateCards(user).catch(() => []) : Promise.resolve([]),
    listVehicleTypes().catch(() => []),
    // Ensure lock check is harmlessly loaded if needed
    listScopedBillingMonthLocks(user).catch(() => []),
  ]);

  const masters = await listScopedClientsSitesZones(user, vendors).catch(() => ({
    clients: [],
    sites: [],
    zones: [],
  }));

  const clientIds = Array.from(
    new Set([
      ...masters.clients.map((c) => c.id),
      ...trips.map((t) => t.clientId),
      ...(isClient ? [user.orgId] : []),
    ])
  ).filter(Boolean);

  const [shifts, configsMap] = await Promise.all([
    clientIds.length > 0
      ? listScopedShiftsForEmployees(user, clientIds).catch(() => [])
      : Promise.resolve([]),
    clientIds.length > 0
      ? listScopedRosterConfigs(user, clientIds).catch(() => new Map())
      : Promise.resolve(new Map()),
  ]);

  // Sub-vendors and vendor staff see masked passenger phone
  const phoneMasking =
    user.orgType === 'subvendor' ||
    user.role === 'VENDOR_STAFF' ||
    user.role === 'SUB_VENDOR_STAFF';

  return {
    user,
    trips,
    rosters,
    clients: masters.clients,
    sites: masters.sites,
    zones: masters.zones,
    shifts,
    vehicleTypes,
    vendors,
    vehicles,
    drivers,
    documents,
    alerts,
    cabStatuses,
    freeCabEvents,
    dutyLogs,
    taxiDeployments,
    cabDeductions,
    messages,
    invoices,
    rateCards,
    configsMap,
    phoneMasking,
  };
}

// ---------------------------------------------------------------------------
// REPORT SCHEDULES (/reportSchedules/{scheduleId})
// ---------------------------------------------------------------------------
export async function listScopedReportSchedules(
  user: UserRecord
): Promise<ReportScheduleRecord[]> {
  try {
    const q =
      user.orgType === 'platform'
        ? query(collection(db, 'reportSchedules'), where('isDeleted', '==', false), limit(100))
        : query(collection(db, 'reportSchedules'), where('orgId', '==', user.orgId), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as ReportScheduleRecord)
      .filter((s) => !s.isDeleted)
      .sort((a, b) => a.reportTitle.localeCompare(b.reportTitle));
  } catch (err) {
    console.warn('listScopedReportSchedules warning:', err);
    return [];
  }
}

export async function createReportSchedule(params: {
  user: UserRecord;
  input: Omit<
    ReportScheduleRecord,
    | 'id'
    | 'orgType'
    | 'orgId'
    | 'nextRunAt'
    | 'createdByName'
    | 'isActive'
    | 'isDeleted'
    | 'createdBy'
    | 'updatedBy'
    | 'createdAt'
    | 'updatedAt'
  >;
}): Promise<ReportScheduleRecord> {
  const { user, input } = params;
  const actorUid = user.uid ?? user.email;
  const id = makeScheduleId(input.reportKey);
  const nextRunAt = computeNextRunIso(input.frequency, input.runTime);

  const payload = {
    id,
    orgType: user.orgType,
    orgId: user.orgId,
    reportKey: input.reportKey,
    reportTitle: input.reportTitle.slice(0, 120),
    frequency: input.frequency,
    runTime: input.runTime,
    dayOfWeek: input.dayOfWeek ?? null,
    dayOfMonth: input.dayOfMonth ?? null,
    format: input.format,
    recipients: input.recipients.slice(0, 20),
    filters: input.filters,
    status: 'active' as const,
    lastRunAt: null,
    nextRunAt,
    createdByName: user.name || user.email,
    ...buildCreateAuditFields(actorUid),
  };

  try {
    await setDoc(doc(db, 'reportSchedules', id), payload);
    await writeAuditLog({
      userId: actorUid,
      action: 'CREATE_REPORT_SCHEDULE',
      entity: 'reportSchedules',
      entityId: id,
      after: {
        reportKey: input.reportKey,
        frequency: input.frequency,
        format: input.format,
      },
    });
    return payload as ReportScheduleRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `reportSchedules/${id}`);
  }
}

export async function toggleReportScheduleStatus(params: {
  user: UserRecord;
  scheduleId: string;
  nextStatus: 'active' | 'paused';
}): Promise<void> {
  const { user, scheduleId, nextStatus } = params;
  const actorUid = user.uid ?? user.email;
  try {
    await updateDoc(doc(db, 'reportSchedules', scheduleId), {
      status: nextStatus,
      isActive: nextStatus === 'active',
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reportSchedules/${scheduleId}`);
  }
}

export async function deleteReportSchedule(params: {
  user: UserRecord;
  scheduleId: string;
}): Promise<void> {
  const { user, scheduleId } = params;
  const actorUid = user.uid ?? user.email;
  try {
    await updateDoc(doc(db, 'reportSchedules', scheduleId), {
      isActive: false,
      isDeleted: true,
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reportSchedules/${scheduleId}`);
  }
}
