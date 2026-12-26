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
import {
  buildCreateAuditFields,
  buildUpdateAuditFields,
  writeAuditLog,
} from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { buildDefaultRosterConfig } from '../lib/rosterEngine';
import { prepareMessagesForTrips } from './messaging.service';
import {
  emitDomainNotification,
  listActivePortalUsersForOrgs,
} from './notifications.service';
import type { UserRecord } from '../types/auth';
import type { EmployeeRecord } from '../types/employee';
import { DEFAULT_GUARD_RULES, type GuardRulesConfig } from '../types/guard';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord } from '../types/masters';
import {
  DEFAULT_CAB_BILLING_RULES,
  type CabBillingRulesConfig,
  type RecurrenceRule,
  type RosterConfigInput,
  type RosterConfigRecord,
  type RosterDirection,
  type RosterEmployeeSource,
  type RosterRecord,
  type RosterRoute,
  type RosterStatus,
  type TripDispatchStatus,
  type TripRecord,
  type TripStatus,
  type UploadedRosterRow,
} from '../types/roster';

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

export function extractAssignedVendorIds(routes: RosterRoute[]): string[] {
  const set = new Set<string>();
  for (const r of routes) {
    if (r.vendorId) set.add(r.vendorId);
    if (r.subVendorId) set.add(r.subVendorId);
  }
  return Array.from(set);
}

// ---------------------------------------------------------------------------
// ROSTER CONFIG (PER CLIENT IN SETTINGS)
// ---------------------------------------------------------------------------
export async function getRosterConfig(clientId: string): Promise<RosterConfigRecord> {
  if (!clientId) {
    return {
      ...buildDefaultRosterConfig('default'),
      isActive: true,
      isDeleted: false,
      createdBy: 'system',
      updatedBy: 'system',
      createdAt: null,
      updatedAt: null,
    };
  }
  try {
    const snap = await getDoc(doc(db, 'rosterConfigs', clientId));
    const defaults = buildDefaultRosterConfig(clientId);
    if (snap.exists()) {
      const data = snap.data() as RosterConfigRecord;
      return {
        ...defaults,
        ...data,
        requireTripClosureApproval: data.requireTripClosureApproval !== false,
        enableTripOtp: Boolean(data.enableTripOtp),
        driverAcceptTimeoutMin: Number(data.driverAcceptTimeoutMin) || 30,
        enableDriverPhoneOtp: Boolean(data.enableDriverPhoneOtp),
        emergencyContactPhones: Array.isArray(data.emergencyContactPhones)
          ? data.emergencyContactPhones
          : [],
        trackingLeadMinBeforeStart:
          data.trackingLeadMinBeforeStart !== undefined
            ? Number(data.trackingLeadMinBeforeStart)
            : 15,
        gpsUpdateIntervalSec: Number(data.gpsUpdateIntervalSec) || 12,
        gpsUpdateDistanceM: Number(data.gpsUpdateDistanceM) || 50,
        geofenceRadiusM: Number(data.geofenceRadiusM) || 100,
        trackRetentionDays: Number(data.trackRetentionDays) || 90,
        lateStartAlertMin: Number(data.lateStartAlertMin) || 15,
        noSignalAlertMin: Number(data.noSignalAlertMin) || 5,
        routeDeviationMaxM: Number(data.routeDeviationMaxM) || 1000,
        overspeedLimitKmph: Number(data.overspeedLimitKmph) || 80,
        longStopAlertMin: Number(data.longStopAlertMin) || 10,
        etaBufferAlertMin: Number(data.etaBufferAlertMin) || 10,
        kmVarianceThresholdPct:
          data.kmVarianceThresholdPct !== undefined
            ? Number(data.kmVarianceThresholdPct)
            : 10,
        alertRepeatIntervalSec: Number(data.alertRepeatIntervalSec) || 25,
        escalationMin: Number(data.escalationMin) || 3,
        idleThresholdMin: Number(data.idleThresholdMin) || 30,
        maxDutyHours: Number(data.maxDutyHours) || 12,
        snoozeDurationMin: Number(data.snoozeDurationMin) || 5,
        defaultSoundVolumePct:
          data.defaultSoundVolumePct !== undefined ? Number(data.defaultSoundVolumePct) : 80,
        allowDutyCompleteOnlyWhenAllDropped: data.allowDutyCompleteOnlyWhenAllDropped !== false,
        billDeadKmPerRateCard: Boolean(data.billDeadKmPerRateCard),
        taxiAutoApproveLimit:
          data.taxiAutoApproveLimit !== undefined ? Number(data.taxiAutoApproveLimit) : 2000,
        taxiDisputeWindowDays: Number(data.taxiDisputeWindowDays) || 7,
        repeatDenialDelayAlertCount: Number(data.repeatDenialDelayAlertCount) || 3,
        defaultTripPayableByReason: {
          ...(defaults.defaultTripPayableByReason ?? {}),
          ...(data.defaultTripPayableByReason ?? {}),
        },
        billClientUsingTaxiVehicleType: Boolean(data.billClientUsingTaxiVehicleType),
        deductTaxiFromParentVendorToo: Boolean(data.deductTaxiFromParentVendorToo),
        deductTaxiBeforeGst: Boolean(data.deductTaxiBeforeGst),
        notifyEmployeesOnTaxiDeploy: data.notifyEmployeesOnTaxiDeploy !== false,
        hindiScript: data.hindiScript === 'devanagari' ? 'devanagari' : 'roman',
        guardRules: {
          ...DEFAULT_GUARD_RULES,
          ...(data.guardRules ?? {}),
          mandateShiftIds: Array.isArray(data.guardRules?.mandateShiftIds)
            ? data.guardRules!.mandateShiftIds
            : [],
        },
        cabBillingRules: {
          ...DEFAULT_CAB_BILLING_RULES,
          ...(data.cabBillingRules ?? {}),
        },
      };
    }
    return {
      ...defaults,
      isActive: true,
      isDeleted: false,
      createdBy: 'system',
      updatedBy: 'system',
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `rosterConfigs/${clientId}`);
  }
}

export async function saveRosterConfig(
  actorUid: string,
  clientId: string,
  input: RosterConfigInput
): Promise<RosterConfigRecord> {
  const ref = doc(db, 'rosterConfigs', clientId);
  try {
    const existing = await getDoc(ref);
    const cleanAllocations = (input.vendorAllocations ?? []).map((a) => ({
      vendorId: a.vendorId,
      zoneIds: Array.isArray(a.zoneIds) ? a.zoneIds : [],
      siteIds: Array.isArray(a.siteIds) ? a.siteIds : [],
      sharePct: Math.max(0, Math.min(100, Number(a.sharePct) || 0)),
      priority: Math.max(1, Number(a.priority) || 1),
    }));

    const rawCabBilling = input.cabBillingRules ?? DEFAULT_CAB_BILLING_RULES;
    const cleanCabBillingRules: CabBillingRulesConfig = {
      gpsExceptionBillingPolicy:
        rawCabBilling.gpsExceptionBillingPolicy === 'BILL_BUT_FLAG'
          ? 'BILL_BUT_FLAG'
          : 'BLOCK_UNTIL_APPROVED',
      driverNoShowRule: rawCabBilling.driverNoShowRule === 'PENALTY' ? 'PENALTY' : 'NO_BILL',
      driverNoShowPenaltyAmount: Math.max(
        0,
        Math.min(100000, Number(rawCabBilling.driverNoShowPenaltyAmount ?? 500))
      ),
      employeeNoShowBillable: rawCabBilling.employeeNoShowBillable !== false,
      cancelledAfterDispatchCharge: Math.max(
        0,
        Math.min(100000, Number(rawCabBilling.cancelledAfterDispatchCharge ?? 250))
      ),
      requirePublishedRosterForBilling: rawCabBilling.requirePublishedRosterForBilling !== false,
      requireDriverEventsForBilling: rawCabBilling.requireDriverEventsForBilling !== false,
    };

    const rawGuard = input.guardRules ?? DEFAULT_GUARD_RULES;
    const cleanGuardRules: GuardRulesConfig = {
      nightStartTime: rawGuard.nightStartTime || '20:00',
      nightEndTime: rawGuard.nightEndTime || '06:00',
      femaleNightWindowEnabled: Boolean(rawGuard.femaleNightWindowEnabled),
      mandateAllRoutesOnNightShift: Boolean(rawGuard.mandateAllRoutesOnNightShift),
      mandateShiftIds: Array.isArray(rawGuard.mandateShiftIds)
        ? Array.from(new Set(rawGuard.mandateShiftIds.filter(Boolean))).slice(0, 50)
        : [],
      guardOccupiesSeat: rawGuard.guardOccupiesSeat !== false,
      chargeableByDefault: rawGuard.chargeableByDefault !== false,
      chargeOnlyIfBoarded: rawGuard.chargeOnlyIfBoarded !== false,
      blockTripStartWithoutGuard: Boolean(rawGuard.blockTripStartWithoutGuard),
      guardBillingMode: rawGuard.guardBillingMode === 'PER_GUARD' ? 'PER_GUARD' : 'PER_ROUTE',
    };

    const baseData = {
      id: clientId,
      clientId,
      maxSeatsPerVehicle: Math.max(1, Math.min(80, Number(input.maxSeatsPerVehicle) || 12)),
      maxRouteDurationMin: Math.max(15, Math.min(360, Number(input.maxRouteDurationMin) || 90)),
      maxDetourMin: Math.max(1, Math.min(120, Number(input.maxDetourMin) || 15)),
      maxDetourKm: Math.max(1, Math.min(100, Number(input.maxDetourKm) || 8)),
      maxEmployeesPerRoute: Math.max(1, Math.min(80, Number(input.maxEmployeesPerRoute) || 12)),
      pickupWindowMinBeforeShift: Math.max(
        10,
        Math.min(240, Number(input.pickupWindowMinBeforeShift) || 75)
      ),
      maxWaitMinAtPickup: Math.max(0, Math.min(30, Number(input.maxWaitMinAtPickup) || 3)),
      avgCitySpeedKmph: Math.max(5, Math.min(100, Number(input.avgCitySpeedKmph) || 24)),
      femaleNotFirstPickupNight: Boolean(input.femaleNotFirstPickupNight),
      femaleNotLastDropNight: Boolean(input.femaleNotLastDropNight),
      escortMandatoryNight: Boolean(input.escortMandatoryNight),
      allowSingleFemaleNight: Boolean(input.allowSingleFemaleNight),
      clubbingMaxShiftGapMin: Math.max(
        0,
        Math.min(180, Number(input.clubbingMaxShiftGapMin) || 30)
      ),
      timeBandWidthMin: Math.max(
        0,
        Math.min(180, Number(input.timeBandWidthMin ?? input.clubbingMaxShiftGapMin ?? 30))
      ),
      adjacentZoneMaxKm: Math.max(1, Math.min(100, Number(input.adjacentZoneMaxKm) || 10)),
      useGoogleDistanceMatrix: Boolean(input.useGoogleDistanceMatrix),
      allowVehicleUpsizing: Boolean(input.allowVehicleUpsizing),
      requireTripClosureApproval: input.requireTripClosureApproval !== false,
      enableTripOtp: Boolean(input.enableTripOtp),
      driverAcceptTimeoutMin: Math.max(
        5,
        Math.min(240, Number(input.driverAcceptTimeoutMin) || 30)
      ),
      enableDriverPhoneOtp: Boolean(input.enableDriverPhoneOtp),
      emergencyContactPhones: Array.isArray(input.emergencyContactPhones)
        ? input.emergencyContactPhones.map((s) => String(s).trim()).filter(Boolean).slice(0, 5)
        : [],
      trackingLeadMinBeforeStart: Math.max(
        0,
        Math.min(60, Number(input.trackingLeadMinBeforeStart ?? 15))
      ),
      gpsUpdateIntervalSec: Math.max(5, Math.min(60, Number(input.gpsUpdateIntervalSec) || 12)),
      gpsUpdateDistanceM: Math.max(10, Math.min(500, Number(input.gpsUpdateDistanceM) || 50)),
      geofenceRadiusM: Math.max(25, Math.min(1000, Number(input.geofenceRadiusM) || 100)),
      trackRetentionDays: Math.max(7, Math.min(730, Number(input.trackRetentionDays) || 90)),
      lateStartAlertMin: Math.max(1, Math.min(120, Number(input.lateStartAlertMin) || 15)),
      noSignalAlertMin: Math.max(1, Math.min(60, Number(input.noSignalAlertMin) || 5)),
      routeDeviationMaxM: Math.max(100, Math.min(10000, Number(input.routeDeviationMaxM) || 1000)),
      overspeedLimitKmph: Math.max(30, Math.min(160, Number(input.overspeedLimitKmph) || 80)),
      longStopAlertMin: Math.max(2, Math.min(120, Number(input.longStopAlertMin) || 10)),
      etaBufferAlertMin: Math.max(1, Math.min(60, Number(input.etaBufferAlertMin) || 10)),
      kmVarianceThresholdPct: Math.max(
        1,
        Math.min(100, Number(input.kmVarianceThresholdPct ?? 10))
      ),
      alertRepeatIntervalSec: Math.max(
        10,
        Math.min(120, Number(input.alertRepeatIntervalSec) || 25)
      ),
      escalationMin: Math.max(1, Math.min(30, Number(input.escalationMin) || 3)),
      idleThresholdMin: Math.max(5, Math.min(180, Number(input.idleThresholdMin) || 30)),
      maxDutyHours: Math.max(6, Math.min(18, Number(input.maxDutyHours) || 12)),
      snoozeDurationMin: Math.max(1, Math.min(30, Number(input.snoozeDurationMin) || 5)),
      defaultSoundVolumePct: Math.max(
        0,
        Math.min(100, Number(input.defaultSoundVolumePct ?? 80))
      ),
      allowDutyCompleteOnlyWhenAllDropped: input.allowDutyCompleteOnlyWhenAllDropped !== false,
      billDeadKmPerRateCard: Boolean(input.billDeadKmPerRateCard),
      taxiAutoApproveLimit: Math.max(
        0,
        Math.min(100000, Number(input.taxiAutoApproveLimit ?? 2000))
      ),
      taxiDisputeWindowDays: Math.max(
        1,
        Math.min(60, Number(input.taxiDisputeWindowDays) || 7)
      ),
      repeatDenialDelayAlertCount: Math.max(
        1,
        Math.min(50, Number(input.repeatDenialDelayAlertCount) || 3)
      ),
      defaultTripPayableByReason: {
        ...(buildDefaultRosterConfig(clientId).defaultTripPayableByReason ?? {}),
        ...(input.defaultTripPayableByReason ?? {}),
      },
      billClientUsingTaxiVehicleType: Boolean(input.billClientUsingTaxiVehicleType),
      deductTaxiFromParentVendorToo: Boolean(input.deductTaxiFromParentVendorToo),
      deductTaxiBeforeGst: Boolean(input.deductTaxiBeforeGst),
      notifyEmployeesOnTaxiDeploy: input.notifyEmployeesOnTaxiDeploy !== false,
      hindiScript: (input.hindiScript === 'devanagari' ? 'devanagari' : 'roman') as
        | 'roman'
        | 'devanagari',
      guardRules: cleanGuardRules,
      cabBillingRules: cleanCabBillingRules,
      vendorAllocations: cleanAllocations,
    };

    if (existing.exists()) {
      await updateDoc(ref, {
        ...baseData,
        ...buildUpdateAuditFields(actorUid),
      });
    } else {
      await setDoc(ref, {
        ...baseData,
        ...buildCreateAuditFields(actorUid),
      });
    }

    try {
      const driverAppRef = doc(db, 'settings', 'driverApp');
      const driverAppSnap = await getDoc(driverAppRef);
      const driverAppFields = {
        enableDriverPhoneOtp: baseData.enableDriverPhoneOtp,
        updatedBy: actorUid,
      };
      if (driverAppSnap.exists()) {
        await updateDoc(driverAppRef, {
          ...driverAppFields,
          ...buildUpdateAuditFields(actorUid),
        });
      } else {
        await setDoc(driverAppRef, {
          ...driverAppFields,
          ...buildCreateAuditFields(actorUid),
        });
      }
    } catch {
      // Non-blocking if settings doc creation is restricted to settings.edit role
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'ROSTER_CONFIG_SAVED',
      entity: 'rosterConfigs',
      entityId: clientId,
      after: {
        maxRouteDurationMin: baseData.maxRouteDurationMin,
        useGoogleDistanceMatrix: baseData.useGoogleDistanceMatrix,
        vendorCount: cleanAllocations.length,
        guardRules: cleanGuardRules,
      },
    });

    return {
      ...baseData,
      isActive: true,
      isDeleted: false,
      createdBy: actorUid,
      updatedBy: actorUid,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `rosterConfigs/${clientId}`);
  }
}

// ---------------------------------------------------------------------------
// ROSTERS CRUD & RECURRING GENERATION
// ---------------------------------------------------------------------------
export async function listScopedRosters(currentUser: UserRecord): Promise<RosterRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const q = query(collection(db, 'rosters'), where('isDeleted', '==', false), limit(300));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => d.data() as RosterRecord)
        .sort((a, b) => b.date.localeCompare(a.date));
    }

    if (currentUser.orgType === 'client') {
      const q = query(
        collection(db, 'rosters'),
        where('clientId', '==', currentUser.orgId),
        limit(300)
      );
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => d.data() as RosterRecord)
        .filter((r) => !r.isDeleted)
        .sort((a, b) => b.date.localeCompare(a.date));
    }

    // Vendor / Sub-vendor: read assigned rosters
    const q = query(
      collection(db, 'rosters'),
      where('assignedVendorIds', 'array-contains', currentUser.orgId),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as RosterRecord)
      .filter((r) => !r.isDeleted)
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'rosters');
  }
}

export async function listTripsForDate(
  currentUser: UserRecord,
  date: string
): Promise<TripRecord[]> {
  try {
    if (currentUser.orgType === 'platform') {
      const q = query(collection(db, 'trips'), where('date', '==', date), limit(400));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as TripRecord).filter((t) => !t.isDeleted);
    }
    if (currentUser.orgType === 'client') {
      const q = query(
        collection(db, 'trips'),
        where('clientId', '==', currentUser.orgId),
        limit(400)
      );
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => d.data() as TripRecord)
        .filter((t) => !t.isDeleted && t.date === date);
    }
    const field = currentUser.orgType === 'vendor' ? 'vendorId' : 'subVendorId';
    const q = query(collection(db, 'trips'), where(field, '==', currentUser.orgId), limit(400));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as TripRecord)
      .filter((t) => !t.isDeleted && t.date === date);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'trips');
  }
}

const WEEKDAY_KEYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function expandRosterDates(
  startDate: string,
  endDate: string | undefined,
  recurrence: RecurrenceRule | null
): string[] {
  const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${effectiveEnd}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return [startDate];
  }

  const results: string[] = [];
  const cursor = new Date(start);
  let guard = 0;

  while (cursor <= end && guard < 45) {
    guard++;
    const iso = cursor.toISOString().slice(0, 10);
    const dayName = WEEKDAY_KEYS[cursor.getUTCDay()];
    const dayNum = cursor.getUTCDate();

    if (!recurrence || recurrence.frequency === 'NONE' || recurrence.frequency === 'DAILY') {
      results.push(iso);
    } else if (recurrence.frequency === 'WEEKLY') {
      const allowed = recurrence.weekdays ?? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
      if (allowed.includes(dayName)) {
        results.push(iso);
      }
    } else if (recurrence.frequency === 'MONTHLY') {
      const targetDay = recurrence.dayOfMonth ?? start.getUTCDate();
      if (dayNum === targetDay) {
        results.push(iso);
      }
    }

    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return results.length > 0 ? results : [startDate];
}

export async function createRostersBatch(
  actorUid: string,
  params: {
    clientId: string;
    siteId: string;
    shiftId: string;
    startDate: string;
    endDate?: string;
    direction: RosterDirection;
    title?: string;
    recurrenceRule?: RecurrenceRule | null;
    employeeSource: RosterEmployeeSource;
    uploadedRosterRows?: UploadedRosterRow[];
    manualEmployeeIds?: string[];
  }
): Promise<RosterRecord[]> {
  const dates = expandRosterDates(
    params.startDate,
    params.endDate,
    params.recurrenceRule ?? null
  );
  const recurrenceGroupId =
    dates.length > 1 ? makeDocId('rgrp', `${params.clientId}_${params.shiftId}`) : null;

  const batch = writeBatch(db);
  const created: RosterRecord[] = [];

  for (const date of dates) {
    const id = makeDocId('ros', `${params.clientId}_${date}_${params.direction}`);
    const payload = {
      id,
      clientId: params.clientId,
      siteId: params.siteId,
      shiftId: params.shiftId,
      date,
      direction: params.direction,
      title: params.title?.trim() || `${date} ${params.direction}`,
      status: 'Draft' as RosterStatus,
      recurrenceGroupId,
      recurrenceRule: params.recurrenceRule ?? null,
      employeeSource: params.employeeSource,
      manualEmployeeIds: params.manualEmployeeIds ?? [],
      removedEmployeeIds: [],
      excludedEmployees: [],
      uploadedRosterRows: params.uploadedRosterRows ?? [],
      routes: [],
      assignedVendorIds: [],
      clubHistory: [],
      shortfallSummary: null,
      publishedAt: null,
      publishedBy: null,
      controlledEditCount: 0,
      lastControlledEditReason: null,
      lastControlledEditAt: null,
      lastControlledEditBy: null,
      ...buildCreateAuditFields(actorUid),
    };
    batch.set(doc(db, 'rosters', id), payload);
    created.push({
      ...payload,
      createdAt: null,
      updatedAt: null,
    });
  }

  try {
    await batch.commit();
    await writeAuditLog({
      userId: actorUid,
      action: 'ROSTER_CREATED',
      entity: 'rosters',
      entityId: created[0]?.id ?? 'batch',
      after: {
        count: created.length,
        clientId: params.clientId,
        shiftId: params.shiftId,
        dates,
        direction: params.direction,
      },
    });
    return created;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'rosters');
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      const cleaned: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v !== undefined) {
          cleaned[k] = stripUndefinedDeep(v);
        }
      }
      return cleaned as T;
    }
  }
  return value;
}

export async function updateRosterDoc(
  actorUid: string,
  rosterId: string,
  patch: Partial<
    Pick<
      RosterRecord,
      | 'status'
      | 'employeeSource'
      | 'manualEmployeeIds'
      | 'removedEmployeeIds'
      | 'excludedEmployees'
      | 'uploadedRosterRows'
      | 'bands'
      | 'routes'
      | 'clubHistory'
      | 'shortfallSummary'
      | 'guardSummary'
    >
  >
): Promise<void> {
  const cleanedPatch = stripUndefinedDeep(patch);
  const assignedVendorIds = cleanedPatch.routes
    ? extractAssignedVendorIds(cleanedPatch.routes)
    : undefined;
  try {
    await updateDoc(doc(db, 'rosters', rosterId), {
      ...cleanedPatch,
      ...(assignedVendorIds !== undefined ? { assignedVendorIds } : {}),
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `rosters/${rosterId}`);
  }
}

// ---------------------------------------------------------------------------
// DAILY ROSTER EXCEL TEMPLATE & PARSER
// ---------------------------------------------------------------------------
export async function downloadDailyRosterTemplate(): Promise<void> {
  const XLSX = await import('xlsx');
  const sampleRows = [
    {
      'Employee ID': 'EMP001',
      Date: new Date().toISOString().slice(0, 10),
      Shift: 'Morning 09:00',
      Direction: 'PICKUP',
      'Guard Required': 'No',
    },
    {
      'Employee ID': 'EMP002',
      Date: new Date().toISOString().slice(0, 10),
      Shift: 'Night 22:00',
      Direction: 'PICKUP',
      'Guard Required': 'Yes',
    },
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Daily Roster');
  XLSX.writeFile(wb, 'daily_roster_upload_template.xlsx');
}

export interface ParsedDailyRosterResult {
  matchedRows: UploadedRosterRow[];
  unknownEmployeeIds: string[];
  totalRows: number;
}

export async function parseDailyRosterExcel(
  file: File,
  clientEmployees: EmployeeRecord[],
  clientShifts: ShiftRecord[],
  targetDirection: RosterDirection
): Promise<ParsedDailyRosterResult> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
  });

  const empByEmpId = new Map(
    clientEmployees.map((e) => [e.employeeId.trim().toUpperCase(), e])
  );
  const shiftByName = new Map(
    clientShifts.map((s) => [s.name.trim().toLowerCase(), s])
  );

  const matchedRows: UploadedRosterRow[] = [];
  const unknownEmployeeIds: string[] = [];
  const seenEmpDocIds = new Set<string>();

  for (const row of rawRows) {
    const rawEmpId = String(
      row['Employee ID'] ?? row['employeeId'] ?? row['Emp ID'] ?? row['EMP_ID'] ?? ''
    ).trim();
    if (!rawEmpId) continue;

    const emp = empByEmpId.get(rawEmpId.toUpperCase());
    if (!emp) {
      unknownEmployeeIds.push(rawEmpId);
      continue;
    }

    const rawDir = String(row['Direction'] ?? row['direction'] ?? '')
      .trim()
      .toUpperCase();
    const rowDir: RosterDirection =
      rawDir === 'DROP' ? 'DROP' : rawDir === 'PICKUP' ? 'PICKUP' : targetDirection;

    const rawShiftName = String(row['Shift'] ?? row['shift'] ?? '').trim().toLowerCase();
    const matchedShift = rawShiftName ? shiftByName.get(rawShiftName) : undefined;

    const rawGuard = String(
      row['Guard Required'] ??
        row['Guard'] ??
        row['Escort Required'] ??
        row['guardRequired'] ??
        ''
    )
      .trim()
      .toLowerCase();
    const guardRequired = ['yes', 'y', 'true', '1'].includes(rawGuard);

    if (!seenEmpDocIds.has(emp.id)) {
      seenEmpDocIds.add(emp.id);
      matchedRows.push({
        employeeDocId: emp.id,
        employeeId: emp.employeeId,
        shiftId: matchedShift?.id,
        direction: rowDir,
        ...(guardRequired ? { guardRequired: true } : {}),
      });
    }
  }

  return {
    matchedRows,
    unknownEmployeeIds,
    totalRows: rawRows.length,
  };
}

// ---------------------------------------------------------------------------
// 8E. PUBLISH ROSTER -> CREATE TRIPS + NOTIFY VENDORS + CONTROLLED EDITS
// ---------------------------------------------------------------------------
function makeTripId(rosterId: string, routeId: string): string {
  const cleanRoster = rosterId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 56);
  const cleanRoute = routeId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 56);
  return `trp_${cleanRoster}_${cleanRoute}`.slice(0, 128);
}

function makeTripOtp(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function buildTripPayloadFromRoute(params: {
  actorUid: string;
  roster: RosterRecord;
  route: RosterRoute;
  shift: ShiftRecord;
  vehicleTypesById: Map<string, VehicleTypeRecord>;
  controlledEditReason?: string | null;
  otpEnabled?: boolean;
  driverAcceptTimeoutMin?: number;
}) {
  const {
    actorUid,
    roster,
    route,
    shift,
    vehicleTypesById,
    controlledEditReason,
    otpEnabled,
    driverAcceptTimeoutMin,
  } = params;
  const tripId = makeTripId(roster.id, route.id);
  const vt = vehicleTypesById.get(route.vehicleTypeId);
  const nowIso = new Date().toISOString();
  const timeoutMin = Math.max(5, Number(driverAcceptTimeoutMin) || 30);
  const acceptDeadline = route.driverId
    ? new Date(Date.now() + timeoutMin * 60_000).toISOString()
    : null;

  let status: TripStatus = 'Planned';
  let dispatchStatus: TripDispatchStatus = 'PENDING_VENDOR';
  if (route.vehicleId && route.driverId) {
    status = 'Vehicle & Driver Assigned';
    dispatchStatus = 'PUSHED_TO_DRIVER';
  } else if (route.subVendorId) {
    status = 'Sub-vendor Assigned';
    dispatchStatus = 'PENDING_ALLOCATION';
  } else if (route.vendorId) {
    status = 'Vendor Assigned';
    dispatchStatus = 'PENDING_ALLOCATION';
  }

  const normalizedStops = route.stops.map((s) => ({
    ...s,
    boardingStatus: s.boardingStatus ?? ('Pending' as const),
    actualTime: s.actualTime ?? null,
    delayMin: s.delayMin ?? null,
    otp: otpEnabled ? s.otp ?? makeTripOtp() : s.otp ?? null,
    otpVerified: Boolean(s.otpVerified),
    boardingRemark: s.boardingRemark ?? null,
  }));

  return {
    id: tripId,
    rosterId: roster.id,
    routeId: route.id,
    routeCode: route.code,
    source: 'ROSTER' as const,
    clientId: roster.clientId,
    siteId: roster.siteId,
    shiftId: route.shiftId || roster.shiftId,
    date: roster.date,
    direction: roster.direction,
    shiftTime:
      route.shiftTime || (roster.direction === 'PICKUP' ? shift.loginTime : shift.logoutTime),
    nightShift:
      typeof route.nightShift === 'boolean' ? route.nightShift : Boolean(shift.nightFlag),
    vehicleTypeId: route.vehicleTypeId,
    vehicleTypeName: vt?.name ?? route.vehicleTypeName,
    vendorId: route.vendorId ?? null,
    subVendorId: route.subVendorId ?? null,
    vehicleId: route.vehicleId ?? null,
    vehicleRegNo: route.vehicleRegNo ?? null,
    driverId: route.driverId ?? null,
    driverName: route.driverName ?? null,
    driverPhone: route.driverPhone ?? null,
    escortNeeded: Boolean(route.guard?.required || route.escortNeeded),
    escortVerified: Boolean(route.guard?.boarded),
    guardId: route.guard?.guardId ?? null,
    guard: route.guard ?? null,
    taxiDetails: null,
    isClubbed: Boolean(route.isClubbed),
    clubGroupId: route.clubGroupId ?? null,
    originalZoneIds: route.originalZoneIds?.length ? route.originalZoneIds : route.zoneIds,
    stops: normalizedStops,
    employeeIds: normalizedStops.map((s) => s.employeeDocId),
    totalKm: route.totalKm,
    totalDurationMin: route.totalDurationMin,
    actualKm: null,
    actualDurationMin: null,
    seatsUsed: route.seatsUsed,
    status,
    dispatchStatus,
    statusHistory: [
      {
        status,
        timestamp: nowIso,
        userId: actorUid,
        userName: actorUid,
        remark: controlledEditReason
          ? `Controlled roster edit: ${controlledEditReason}`
          : 'Trip generated from published roster',
      },
    ],
    remarks: null,
    otpEnabled: Boolean(otpEnabled),
    closure: null,
    billingStatus: 'Pending' as const,
    rateLocked: false,
    rateLockedAt: null,
    rateLockedBy: null,
    rateSnapshot: null,
    disputed: false,
    disputeStatus: 'None' as const,
    disputeComments: [],
    driverAppStatus: 'OFFLINE' as const,
    liveLocation: null,
    driverEvents: [],
    driverAcceptedAt: null,
    driverRejectedAt: null,
    driverRejectedReason: null,
    driverAcceptDeadlineAt: acceptDeadline,
    startOdometer: null,
    endOdometer: null,
    startOdometerPhotoUrl: null,
    endOdometerPhotoUrl: null,
    tollReceiptPhotoUrl: null,
    driverChecklist: null,
    onTime: true,
    noShow: false,
    cancelled: false,
    controlledEditReason: controlledEditReason ?? null,
    ...buildCreateAuditFields(actorUid),
  };
}

async function notifyAssignedVendorUsers(params: {
  actorUid: string;
  roster: RosterRecord;
  siteName: string;
  shiftName: string;
}) {
  const { actorUid, roster, siteName, shiftName } = params;
  const vendorIds = Array.from(
    new Set(
      roster.routes.flatMap((r) => [r.vendorId, r.subVendorId]).filter((v): v is string => Boolean(v))
    )
  );

  try {
    const portalUsers = await listActivePortalUsersForOrgs({
      includePlatformAdmins: false,
      clientId: roster.clientId,
      vendorIds,
    });
    if (portalUsers.length === 0) return;

    await emitDomainNotification({
      eventType: 'ROSTER_PUBLISHED',
      actorUid,
      recipients: portalUsers.map((u) => ({ uid: u.uid, name: u.name || u.email })),
      vars: {
        rosterCode: roster.id,
        date: roster.date,
        shiftName,
        siteName,
        tripCount: roster.routes.length,
      },
      link: '/roster',
      fallbackTitle: `Roster published for ${roster.date} (${shiftName})`,
      fallbackMessage: `Roster published for ${roster.date} (${shiftName}, ${siteName}) with ${roster.routes.length} trip(s).`,
      metadata: { rosterId: roster.id, date: roster.date },
    });

    const assignedRoute = roster.routes.find((r) => r.vehicleRegNo || r.driverName);
    if (assignedRoute && vendorIds.length > 0) {
      const vendorUsers = portalUsers.filter((u) => vendorIds.includes(u.orgId));
      await emitDomainNotification({
        eventType: 'TRIP_ALLOCATED',
        actorUid,
        recipients: vendorUsers.map((u) => ({ uid: u.uid, name: u.name || u.email })),
        vars: {
          tripCode: assignedRoute.code || roster.id,
          cabRegNo: assignedRoute.vehicleRegNo || 'Assigned Vendor',
          driverName: assignedRoute.driverName || 'Pending Driver',
          date: roster.date,
          shiftName,
        },
        link: '/trips',
        fallbackTitle: `Trips allocated for ${roster.date} (${shiftName})`,
        fallbackMessage: `${roster.routes.length} trip(s) in ${siteName} (${shiftName}) are ready for vendor dispatch.`,
      });
    }
  } catch (err) {
    console.warn('Notification warning on roster publish:', err);
  }
}

export async function publishRoster(params: {
  actorUid: string;
  currentUser?: UserRecord;
  roster: RosterRecord;
  site: SiteRecord;
  shift: ShiftRecord;
  vehicleTypes: VehicleTypeRecord[];
}): Promise<{ tripCount: number; preparedDriverCount: number; preparedEmployeeCount: number }> {
  const { actorUid, currentUser, roster, site, shift, vehicleTypes } = params;
  const vtMap = new Map(vehicleTypes.map((vt) => [vt.id, vt]));
  const assignedVendorIds = extractAssignedVendorIds(roster.routes);
  const nowIso = new Date().toISOString();

  let otpEnabled = false;
  let driverAcceptTimeoutMin = 30;
  let autoPrepareOnPublish = true;
  let cfgLoaded: RosterConfigRecord | null = null;
  try {
    const cfg = await getRosterConfig(roster.clientId);
    cfgLoaded = cfg;
    otpEnabled = Boolean(cfg.enableTripOtp);
    driverAcceptTimeoutMin = Number(cfg.driverAcceptTimeoutMin) || 30;
    autoPrepareOnPublish = cfg.autoPrepareOnPublish !== false;
  } catch {
    otpEnabled = false;
  }

  try {
    const batch = writeBatch(db);
    const createdTrips: TripRecord[] = [];
    for (const route of roster.routes) {
      const tripPayload = buildTripPayloadFromRoute({
        actorUid,
        roster,
        route,
        shift,
        vehicleTypesById: vtMap,
        otpEnabled,
        driverAcceptTimeoutMin,
      });
      batch.set(doc(db, 'trips', tripPayload.id), tripPayload);
      createdTrips.push({ ...tripPayload, createdAt: null, updatedAt: null } as unknown as TripRecord);
    }

    batch.update(doc(db, 'rosters', roster.id), {
      status: 'Published' as RosterStatus,
      assignedVendorIds,
      publishedAt: nowIso,
      publishedBy: actorUid,
      ...buildUpdateAuditFields(actorUid),
    });

    await batch.commit();

    await notifyAssignedVendorUsers({
      actorUid,
      roster,
      siteName: site.name,
      shiftName: shift.name,
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'ROSTER_PUBLISHED',
      entity: 'rosters',
      entityId: roster.id,
      after: {
        date: roster.date,
        shiftId: roster.shiftId,
        routeCount: roster.routes.length,
        assignedVendorIds,
      },
    });

    let preparedDriverCount = 0;
    let preparedEmployeeCount = 0;
    if (autoPrepareOnPublish && currentUser && createdTrips.length > 0) {
      try {
        const res = await prepareMessagesForTrips({
          currentUser,
          trips: createdTrips,
          includeDriver: true,
          includeEmployees: true,
          driverMessageType: 'DRIVER_ROSTER',
          employeeMessageType: 'EMP_BOOKING',
          trigger: 'ROSTER_PUBLISH',
          sitesById: new Map([[site.id, site]]),
          shiftsById: new Map([[shift.id, shift]]),
          configByClientId: cfgLoaded ? new Map([[roster.clientId, cfgLoaded]]) : undefined,
        });
        preparedDriverCount = res.driverCount;
        preparedEmployeeCount = res.employeeCount;
      } catch (prepErr) {
        console.warn('Auto-prepare messages on publish warning:', prepErr);
      }
    }

    return {
      tripCount: roster.routes.length,
      preparedDriverCount,
      preparedEmployeeCount,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `rosters/${roster.id}`);
  }
}

export async function controlledEditPublishedRoster(params: {
  actorUid: string;
  roster: RosterRecord;
  shift: ShiftRecord;
  vehicleTypes: VehicleTypeRecord[];
  updatedRoutes: RosterRoute[];
  reason: string;
}): Promise<void> {
  const { actorUid, roster, shift, vehicleTypes, updatedRoutes, reason } = params;
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 5) {
    throw new Error('Controlled edit on a published roster requires a reason (min 5 characters).');
  }

  const vtMap = new Map(vehicleTypes.map((vt) => [vt.id, vt]));
  const assignedVendorIds = extractAssignedVendorIds(updatedRoutes);
  const nowIso = new Date().toISOString();

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'rosters', roster.id), {
      routes: updatedRoutes,
      assignedVendorIds,
      controlledEditCount: (roster.controlledEditCount ?? 0) + 1,
      lastControlledEditReason: trimmedReason,
      lastControlledEditAt: nowIso,
      lastControlledEditBy: actorUid,
      ...buildUpdateAuditFields(actorUid),
    });

    for (const route of updatedRoutes) {
      const tripId = makeTripId(roster.id, route.id);
      const existingTripSnap = await getDoc(doc(db, 'trips', tripId));
      const payload = buildTripPayloadFromRoute({
        actorUid,
        roster,
        route,
        shift,
        vehicleTypesById: vtMap,
        controlledEditReason: trimmedReason,
      });

      if (existingTripSnap.exists()) {
        batch.update(doc(db, 'trips', tripId), {
          vehicleTypeId: payload.vehicleTypeId,
          vehicleTypeName: payload.vehicleTypeName,
          vendorId: payload.vendorId,
          subVendorId: payload.subVendorId,
          vehicleId: payload.vehicleId,
          vehicleRegNo: payload.vehicleRegNo,
          driverId: payload.driverId,
          driverName: payload.driverName,
          driverPhone: payload.driverPhone,
          escortNeeded: payload.escortNeeded,
          escortVerified: payload.escortVerified,
          guardId: payload.guardId,
          guard: payload.guard,
          isClubbed: payload.isClubbed,
          clubGroupId: payload.clubGroupId,
          originalZoneIds: payload.originalZoneIds,
          stops: payload.stops,
          employeeIds: payload.employeeIds,
          totalKm: payload.totalKm,
          totalDurationMin: payload.totalDurationMin,
          seatsUsed: payload.seatsUsed,
          status: payload.status,
          dispatchStatus: payload.dispatchStatus,
          controlledEditReason: trimmedReason,
          ...buildUpdateAuditFields(actorUid),
        });
      } else {
        batch.set(doc(db, 'trips', tripId), payload);
      }
    }

    await batch.commit();

    await writeAuditLog({
      userId: actorUid,
      action: 'ROSTER_CONTROLLED_EDIT',
      entity: 'rosters',
      entityId: roster.id,
      before: { routeCount: roster.routes.length },
      after: { routeCount: updatedRoutes.length, reason: trimmedReason },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `rosters/${roster.id}`);
  }
}

export async function updateRouteAllocationAndSyncTrip(params: {
  actorUid: string;
  roster: RosterRecord;
  updatedRoutes: RosterRoute[];
  targetRoute: RosterRoute;
}): Promise<void> {
  const { actorUid, roster, updatedRoutes, targetRoute } = params;
  const cleanedRoutes = stripUndefinedDeep(updatedRoutes);
  const assignedVendorIds = extractAssignedVendorIds(cleanedRoutes);
  try {
    await updateDoc(doc(db, 'rosters', roster.id), {
      routes: cleanedRoutes,
      assignedVendorIds,
      ...buildUpdateAuditFields(actorUid),
    });

    if (roster.status === 'Published' || roster.status === 'Completed') {
      const tripId = makeTripId(roster.id, targetRoute.id);
      const tripSnap = await getDoc(doc(db, 'trips', tripId));
      if (tripSnap.exists()) {
        const status: TripStatus =
          targetRoute.vehicleId && targetRoute.driverId
            ? 'Vehicle & Driver Assigned'
            : targetRoute.subVendorId
            ? 'Sub-vendor Assigned'
            : targetRoute.vendorId
            ? 'Vendor Assigned'
            : 'Planned';
        const dispatchStatus: TripDispatchStatus =
          targetRoute.vehicleId && targetRoute.driverId
            ? 'PUSHED_TO_DRIVER'
            : targetRoute.vendorId
            ? 'PENDING_ALLOCATION'
            : 'PENDING_VENDOR';

        await updateDoc(doc(db, 'trips', tripId), {
          vendorId: targetRoute.vendorId ?? null,
          subVendorId: targetRoute.subVendorId ?? null,
          vehicleId: targetRoute.vehicleId ?? null,
          vehicleRegNo: targetRoute.vehicleRegNo ?? null,
          driverId: targetRoute.driverId ?? null,
          driverName: targetRoute.driverName ?? null,
          driverPhone: targetRoute.driverPhone ?? null,
          escortNeeded: Boolean(targetRoute.guard?.required || targetRoute.escortNeeded),
          escortVerified: Boolean(targetRoute.guard?.boarded),
          guardId: targetRoute.guard?.guardId ?? null,
          guard: targetRoute.guard ?? null,
          status,
          dispatchStatus,
          ...buildUpdateAuditFields(actorUid),
        });
      }
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'ROUTE_ALLOCATION_UPDATED',
      entity: 'rosters',
      entityId: roster.id,
      after: {
        routeId: targetRoute.id,
        vendorId: targetRoute.vendorId,
        subVendorId: targetRoute.subVendorId,
        vehicleRegNo: targetRoute.vehicleRegNo,
        driverName: targetRoute.driverName,
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `rosters/${roster.id}`);
  }
}
