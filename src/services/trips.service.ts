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
import { computeTripGuardAmounts, resolvePartyTripRateWithClubbing } from '../lib/rateResolver';
import { buildDefaultRosterConfig, parseTimeToMinutes } from '../lib/rosterEngine';
import { prepareMessagesForTrips } from './messaging.service';
import {
  emitDomainNotification,
  listActivePortalUsersForOrgs,
} from './notifications.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../types/auth';
import type { EmployeeRecord } from '../types/employee';
import type { DriverRecord, VehicleRecord } from '../types/fleet';
import {
  DEFAULT_GUARD_RULES,
  type AlertRecord,
  type GuardRecord,
  type GuardRulesConfig,
  type RouteGuardAssignmentMode,
  type RouteGuardInfo,
} from '../types/guard';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type { RateCardRecord } from '../types/rateCard';
import type {
  RosterConfigRecord,
  RosterDirection,
  RosterStop,
  TripClosureDetails,
  TripClosureStatus,
  TripDispatchStatus,
  TripDisputeComment,
  TripDisputeStatus,
  TripRateSnapshot,
  TripRecord,
  TripStatus,
  TripStatusHistoryEntry,
  TripTaxiDeployment,
} from '../types/roster';
import { maskPhoneNumber } from './employees.service';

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

function makeTripOtp(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export const PHASE9_TRIP_STATUSES: TripStatus[] = [
  'Planned',
  'Vendor Assigned',
  'Sub-vendor Assigned',
  'Vehicle & Driver Assigned',
  'Dispatched',
  'In Progress',
  'Taxi Deployed',
  'Completed',
  'Cancelled',
  'No-show',
];

export function normalizePhase9TripStatus(status: TripStatus): TripStatus {
  if (status === 'Scheduled') return 'Planned';
  if (status === 'Vendor Pending') return 'Vendor Assigned';
  if (status === 'Driver Assigned') return 'Vehicle & Driver Assigned';
  return status;
}

export function canShowFullPassengerPhones(
  user: UserRecord | null,
  trip: TripRecord
): boolean {
  if (!user) return false;
  if (user.orgType === 'platform') return true;
  if (user.orgType === 'client' && trip.clientId === user.orgId) return true;
  // Vendor/sub-vendor users never see raw employee phone numbers in UI lists or exports
  return false;
}

export function formatStopPhoneForViewer(
  phone: string,
  user: UserRecord | null,
  trip: TripRecord
): string {
  if (!phone) return '—';
  if (canShowFullPassengerPhones(user, trip)) return phone;
  return maskPhoneNumber(phone);
}

export function computeDelayMinutes(
  plannedHHmm?: string | null,
  actualHHmm?: string | null
): number | null {
  if (!plannedHHmm || !actualHHmm) return null;
  const pMin = parseTimeToMinutes(plannedHHmm);
  const aMin = parseTimeToMinutes(actualHHmm);
  let diff = aMin - pMin;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff;
}

function appendStatusHistory(
  existingHistory: TripStatusHistoryEntry[] | undefined,
  status: TripStatus,
  userId: string,
  userName: string,
  remark?: string | null
): TripStatusHistoryEntry[] {
  const prev = Array.isArray(existingHistory) ? existingHistory : [];
  const next: TripStatusHistoryEntry = {
    status,
    timestamp: new Date().toISOString(),
    userId,
    userName: (userName || userId).slice(0, 80),
    remark: remark ? remark.slice(0, 240) : null,
  };
  return [...prev, next].slice(-50);
}

export function sanitizeRouteGuardInfo(guard?: RouteGuardInfo | null): RouteGuardInfo | null {
  if (!guard) return null;
  const clean: RouteGuardInfo = {
    required: Boolean(guard.required),
    autoRequiredReason: guard.autoRequiredReason ?? null,
    assignmentMode: guard.assignmentMode ?? 'NONE',
    guardId: guard.guardId ?? null,
    guardName: guard.guardName ?? null,
    guardPhone: guard.guardPhone ?? null,
    suppliedBy: guard.suppliedBy ?? null,
    supplierId: guard.supplierId ?? null,
    pickupPoint: guard.pickupPoint ?? '',
    pickupTime: guard.pickupTime ?? '',
    status: guard.status ?? (guard.required ? 'Required' : 'Not Required'),
    boarded: Boolean(guard.boarded),
    boardedAt: guard.boardedAt ?? null,
    notBoardedReason: guard.notBoardedReason ?? null,
    chargeable: guard.chargeable !== false,
    remark: guard.remark ?? null,
    supervisorOverride: Boolean(guard.supervisorOverride),
    supervisorOverrideReason: guard.supervisorOverrideReason ?? null,
    supervisorOverrideBy: guard.supervisorOverrideBy ?? null,
    supervisorOverrideAt: guard.supervisorOverrideAt ?? null,
    replacedFromGuardId: guard.replacedFromGuardId ?? null,
    replacedReason: guard.replacedReason ?? null,
  };
  return clean;
}

export interface ListTripsFilter {
  date?: string;
  fromDate?: string;
  toDate?: string;
  clientId?: string;
  status?: TripStatus | 'ALL';
  guardRequiredOnly?: boolean;
}

export async function listScopedTrips(
  currentUser: UserRecord,
  filters?: ListTripsFilter
): Promise<TripRecord[]> {
  try {
    let docs: TripRecord[] = [];
    if (currentUser.orgType === 'platform') {
      const constraints = [where('isDeleted', '==', false)];
      if (filters?.clientId && filters.clientId !== 'ALL') {
        constraints.push(where('clientId', '==', filters.clientId));
      }
      if (filters?.date) {
        constraints.push(where('date', '==', filters.date));
      }
      const snap = await getDocs(query(collection(db, 'trips'), ...constraints, limit(400)));
      docs = snap.docs.map((d) => d.data() as TripRecord);
    } else if (currentUser.orgType === 'client') {
      const snap = await getDocs(
        query(collection(db, 'trips'), where('clientId', '==', currentUser.orgId), limit(400))
      );
      docs = snap.docs.map((d) => d.data() as TripRecord).filter((t) => !t.isDeleted);
    } else if (currentUser.orgType === 'vendor') {
      const snap = await getDocs(
        query(collection(db, 'trips'), where('vendorId', '==', currentUser.orgId), limit(400))
      );
      docs = snap.docs.map((d) => d.data() as TripRecord).filter((t) => !t.isDeleted);
    } else {
      const snap = await getDocs(
        query(collection(db, 'trips'), where('subVendorId', '==', currentUser.orgId), limit(400))
      );
      docs = snap.docs.map((d) => d.data() as TripRecord).filter((t) => !t.isDeleted);
    }

    return docs
      .filter((t) => {
        if (filters?.clientId && filters.clientId !== 'ALL' && t.clientId !== filters.clientId) {
          return false;
        }
        if (filters?.date && t.date !== filters.date) return false;
        if (filters?.fromDate && t.date < filters.fromDate) return false;
        if (filters?.toDate && t.date > filters.toDate) return false;
        if (
          filters?.status &&
          filters.status !== 'ALL' &&
          normalizePhase9TripStatus(t.status) !== normalizePhase9TripStatus(filters.status)
        ) {
          return false;
        }
        if (filters?.guardRequiredOnly && !(t.guard?.required || t.escortNeeded)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const dCmp = b.date.localeCompare(a.date);
        if (dCmp !== 0) return dCmp;
        return (a.routeCode ?? a.routeId).localeCompare(b.routeCode ?? b.routeId);
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'trips');
  }
}

export async function listScopedRosterConfigs(
  currentUser: UserRecord,
  clientIds?: string[]
): Promise<Map<string, RosterConfigRecord>> {
  const map = new Map<string, RosterConfigRecord>();
  try {
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'rosterConfigs'), where('isDeleted', '==', false), limit(150))
      );
      snap.docs.forEach((d) => {
        const cfg = d.data() as RosterConfigRecord;
        map.set(cfg.clientId, {
          ...buildDefaultRosterConfig(cfg.clientId),
          ...cfg,
          requireTripClosureApproval: cfg.requireTripClosureApproval !== false,
          enableTripOtp: Boolean(cfg.enableTripOtp),
          driverAcceptTimeoutMin: Number(cfg.driverAcceptTimeoutMin) || 30,
          enableDriverPhoneOtp: Boolean(cfg.enableDriverPhoneOtp),
          emergencyContactPhones: Array.isArray(cfg.emergencyContactPhones)
            ? cfg.emergencyContactPhones
            : [],
          guardRules: {
            ...DEFAULT_GUARD_RULES,
            ...(cfg.guardRules ?? {}),
          },
        });
      });
    } else if (currentUser.orgType === 'client') {
      const snap = await getDoc(doc(db, 'rosterConfigs', currentUser.orgId));
      if (snap.exists()) {
        const cfg = snap.data() as RosterConfigRecord;
        map.set(cfg.clientId, {
          ...buildDefaultRosterConfig(cfg.clientId),
          ...cfg,
          requireTripClosureApproval: cfg.requireTripClosureApproval !== false,
          enableTripOtp: Boolean(cfg.enableTripOtp),
          driverAcceptTimeoutMin: Number(cfg.driverAcceptTimeoutMin) || 30,
          enableDriverPhoneOtp: Boolean(cfg.enableDriverPhoneOtp),
          emergencyContactPhones: Array.isArray(cfg.emergencyContactPhones)
            ? cfg.emergencyContactPhones
            : [],
          guardRules: {
            ...DEFAULT_GUARD_RULES,
            ...(cfg.guardRules ?? {}),
          },
        });
      }
    } else if (clientIds && clientIds.length > 0) {
      await Promise.all(
        Array.from(new Set(clientIds)).map(async (cid) => {
          try {
            const snap = await getDoc(doc(db, 'rosterConfigs', cid));
            if (snap.exists()) {
              const cfg = snap.data() as RosterConfigRecord;
              map.set(cfg.clientId, {
                ...buildDefaultRosterConfig(cfg.clientId),
                ...cfg,
                requireTripClosureApproval: cfg.requireTripClosureApproval !== false,
                enableTripOtp: Boolean(cfg.enableTripOtp),
                driverAcceptTimeoutMin: Number(cfg.driverAcceptTimeoutMin) || 30,
                enableDriverPhoneOtp: Boolean(cfg.enableDriverPhoneOtp),
                emergencyContactPhones: Array.isArray(cfg.emergencyContactPhones)
                  ? cfg.emergencyContactPhones
                  : [],
                guardRules: {
                  ...DEFAULT_GUARD_RULES,
                  ...(cfg.guardRules ?? {}),
                },
              });
            }
          } catch {
            // Fallback to default rules if rosterConfigs not readable
          }
        })
      );
    }
  } catch {
    // Non-blocking: callers fall back to defaults
  }
  return map;
}

export async function listScopedAlerts(currentUser: UserRecord): Promise<AlertRecord[]> {
  try {
    let rows: AlertRecord[] = [];
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'alerts'), where('isDeleted', '==', false), limit(200))
      );
      rows = snap.docs.map((d) => d.data() as AlertRecord);
    } else if (currentUser.orgType === 'client') {
      const snap = await getDocs(
        query(collection(db, 'alerts'), where('clientId', '==', currentUser.orgId), limit(200))
      );
      rows = snap.docs.map((d) => d.data() as AlertRecord).filter((a) => !a.isDeleted);
    } else if (currentUser.orgType === 'vendor') {
      const snap = await getDocs(
        query(collection(db, 'alerts'), where('vendorId', '==', currentUser.orgId), limit(200))
      );
      rows = snap.docs.map((d) => d.data() as AlertRecord).filter((a) => !a.isDeleted);
    } else {
      const snap = await getDocs(
        query(collection(db, 'alerts'), where('subVendorId', '==', currentUser.orgId), limit(200))
      );
      rows = snap.docs.map((d) => d.data() as AlertRecord).filter((a) => !a.isDeleted);
    }

    const orderScore = (s: AlertRecord['status']) =>
      s === 'Open' ? 0 : s === 'Acknowledged' ? 1 : 2;
    return rows.sort((a, b) => orderScore(a.status) - orderScore(b.status));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'alerts');
  }
}

export async function resolveAlert(params: {
  actorUid: string;
  alertId: string;
  nextStatus: 'Acknowledged' | 'Resolved';
}): Promise<void> {
  const { actorUid, alertId, nextStatus } = params;
  try {
    await updateDoc(doc(db, 'alerts', alertId), {
      status: nextStatus,
      resolvedBy: nextStatus === 'Resolved' ? actorUid : null,
      resolvedAt: nextStatus === 'Resolved' ? new Date().toISOString() : null,
      ...buildUpdateAuditFields(actorUid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `alerts/${alertId}`);
  }
}

async function notifySupervisorsGuardAlert(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  message: string;
}) {
  const { currentUser, trip, message } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const targetUids = new Set<string>();

  if (currentUser.orgType === 'platform') {
    try {
      const snap = await getDocs(
        query(
          collection(db, 'users'),
          where('role', 'in', ['SUPER_ADMIN', 'ADMIN']),
          limit(30)
        )
      );
      snap.forEach((d) => {
        const u = d.data() as UserRecord;
        if (u.uid && u.status === 'active' && !u.isDeleted) {
          targetUids.add(u.uid);
        }
      });
    } catch {
      // Ignore if caller cannot list users
    }
  }
  if (currentUser.uid) {
    targetUids.add(currentUser.uid);
  }

  if (targetUids.size === 0) return;

  try {
    const batch = writeBatch(db);
    for (const uid of targetUids) {
      const notifId = makeDocId('ntf', `${trip.id}_${uid}`);
      batch.set(doc(db, 'notifications', notifId), {
        userId: uid,
        type: 'GUARD_NOT_BOARDED',
        message: message.slice(0, 295),
        read: false,
        link: '/trips',
        ...buildCreateAuditFields(actorUid),
      });
    }
    await batch.commit();
  } catch (err) {
    console.warn('Guard notification warning:', err);
  }
}

async function notifyScopedOrgUsers(params: {
  currentUser: UserRecord;
  orgIds: string[];
  type: string;
  message: string;
}) {
  const { currentUser, orgIds, type, message } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const cleanOrgIds = Array.from(new Set(orgIds.filter(Boolean)));
  if (cleanOrgIds.length === 0) return;

  const targetUids = new Set<string>();
  if (currentUser.orgType === 'platform') {
    try {
      const snap = await getDocs(
        query(
          collection(db, 'users'),
          where('orgType', 'in', ['client', 'vendor', 'subvendor']),
          limit(200)
        )
      );
      snap.forEach((d) => {
        const u = d.data() as UserRecord;
        if (u.uid && u.status === 'active' && !u.isDeleted && cleanOrgIds.includes(u.orgId)) {
          targetUids.add(u.uid);
        }
      });
    } catch {
      // Non-blocking fallback
    }
  } else if (currentUser.uid) {
    targetUids.add(currentUser.uid);
  }

  if (targetUids.size === 0) return;
  try {
    const batch = writeBatch(db);
    for (const uid of targetUids) {
      const notifId = makeDocId('ntf', `${type}_${uid}`);
      batch.set(doc(db, 'notifications', notifId), {
        userId: uid,
        type: type.slice(0, 48),
        message: message.slice(0, 295),
        read: false,
        link: '/trips',
        ...buildCreateAuditFields(actorUid),
      });
    }
    await batch.commit();
  } catch (err) {
    console.warn('Trip notification warning:', err);
  }
}

export interface StartTripGuardResult {
  started: boolean;
  blockedByRule: boolean;
  alertId?: string;
  message: string;
}

export async function startTripWithGuardCheck(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  guardRules: GuardRulesConfig;
  boarded: boolean;
  notBoardedReason?: string;
}): Promise<StartTripGuardResult> {
  const { currentUser, trip, guardRules, boarded, notBoardedReason } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();
  const nowTime = nowIso.slice(11, 16);

  const required = Boolean(trip.guard?.required || trip.escortNeeded);
  const existingGuard: RouteGuardInfo = trip.guard ?? {
    required,
    autoRequiredReason: required ? 'Guard required' : null,
    assignmentMode: trip.guardId ? 'NAMED_GUARD' : 'NONE',
    guardId: trip.guardId ?? null,
    guardName: null,
    guardPhone: null,
    suppliedBy: null,
    supplierId: null,
    pickupPoint: trip.stops[0]?.address ?? '',
    pickupTime: trip.stops[0]?.plannedTime ?? trip.shiftTime ?? '',
    status: required ? 'Required' : 'Not Required',
    boarded: false,
    chargeable: guardRules.chargeableByDefault !== false,
  };

  const isManualOptionalBoarding =
    guardRules.guardMode !== 'AUTO' &&
    !guardRules.chargeOnlyIfBoarded &&
    !guardRules.blockTripStartWithoutGuard;

  if (required && !boarded && !isManualOptionalBoarding) {
    const trimmedReason = (notBoardedReason ?? '').trim();
    if (trimmedReason.length < 3) {
      throw new Error('Please enter a reason why the Guard did not board (min 3 characters).');
    }

    const alertId = makeDocId('alt', `${trip.id}_guard`);
    const category =
      existingGuard.assignmentMode === 'NONE' && !existingGuard.guardId
        ? 'GUARD_MISSING'
        : 'GUARD_NOT_BOARDED';
    const alertMessage = `Route ${trip.routeCode ?? trip.routeId} (${trip.date}) started check without Guard: ${trimmedReason}`;

    try {
      await setDoc(doc(db, 'alerts', alertId), {
        id: alertId,
        clientId: trip.clientId,
        vendorId: trip.vendorId ?? null,
        subVendorId: trip.subVendorId ?? null,
        tripId: trip.id,
        rosterId: trip.rosterId,
        category,
        severity: 'HIGH',
        message: alertMessage.slice(0, 390),
        status: 'Open',
        resolvedBy: null,
        resolvedAt: null,
        ...buildCreateAuditFields(actorUid),
      });

      await notifySupervisorsGuardAlert({
        currentUser,
        trip,
        message: alertMessage,
      });

      const nextGuard = sanitizeRouteGuardInfo({
        ...existingGuard,
        required: true,
        boarded: false,
        boardedAt: null,
        status: 'Not Boarded',
        notBoardedReason: trimmedReason,
      });

      if (guardRules.blockTripStartWithoutGuard && !existingGuard.supervisorOverride) {
        await updateDoc(doc(db, 'trips', trip.id), {
          guard: nextGuard,
          escortNeeded: true,
          escortVerified: false,
          ...buildUpdateAuditFields(actorUid),
        });

        await writeAuditLog({
          userId: actorUid,
          action: 'TRIP_START_BLOCKED_NO_GUARD',
          entity: 'trips',
          entityId: trip.id,
          after: {
            routeCode: trip.routeCode ?? trip.routeId,
            reason: trimmedReason,
            alertId,
          },
        });

        return {
          started: false,
          blockedByRule: true,
          alertId,
          message:
            'Trip start blocked by client Guard rule. Alert logged—Supervisor Override is required to start without a Guard.',
        };
      }

      const nextHistory = appendStatusHistory(
        trip.statusHistory,
        'In Progress',
        actorUid,
        currentUser.name || actorUid,
        `Trip started without guard (${trimmedReason})`
      );

      await updateDoc(doc(db, 'trips', trip.id), {
        guard: nextGuard,
        escortNeeded: true,
        escortVerified: false,
        status: 'In Progress',
        dispatchStatus: 'ACTIVE',
        driverAppStatus: 'IN_PROGRESS',
        startedAt: nowIso,
        startedBy: currentUser.name || actorUid,
        actualStartTime: nowTime,
        statusHistory: nextHistory,
        ...buildUpdateAuditFields(actorUid),
      });

      await writeAuditLog({
        userId: actorUid,
        action: 'TRIP_STARTED_WITHOUT_GUARD',
        entity: 'trips',
        entityId: trip.id,
        after: {
          routeCode: trip.routeCode ?? trip.routeId,
          reason: trimmedReason,
          alertId,
        },
      });

      return {
        started: true,
        blockedByRule: false,
        alertId,
        message: 'Trip started with Guard Not Boarded alert raised to supervisor.',
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
    }
  }

  // Normal start (no guard required OR guard confirmed boarded)
  try {
    const nextGuard = required
      ? sanitizeRouteGuardInfo({
          ...existingGuard,
          required: true,
          boarded: Boolean(boarded),
          boardedAt: boarded ? nowIso : existingGuard.boardedAt ?? null,
          status: boarded ? 'Boarded' : existingGuard.status || 'Required',
          notBoardedReason: boarded ? null : existingGuard.notBoardedReason ?? null,
        })
      : sanitizeRouteGuardInfo({
          ...existingGuard,
          required: false,
          boarded: false,
          status: 'Not Required',
        });

    const nextHistory = appendStatusHistory(
      trip.statusHistory,
      'In Progress',
      actorUid,
      currentUser.name || actorUid,
      required ? 'Trip started with Guard boarded' : 'Trip started'
    );

    await updateDoc(doc(db, 'trips', trip.id), {
      guard: nextGuard,
      escortNeeded: required,
      escortVerified: required ? true : false,
      status: 'In Progress',
      dispatchStatus: 'ACTIVE',
      driverAppStatus: 'IN_PROGRESS',
      startedAt: nowIso,
      startedBy: currentUser.name || actorUid,
      actualStartTime: nowTime,
      statusHistory: nextHistory,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_STARTED',
      entity: 'trips',
      entityId: trip.id,
      after: {
        routeCode: trip.routeCode ?? trip.routeId,
        guardRequired: required,
        guardBoarded: required ? Boolean(boarded) : false,
      },
    });

    return {
      started: true,
      blockedByRule: false,
      message: required
        ? 'Trip started with Guard boarding confirmed.'
        : 'Trip started.',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

export function canUserOverrideTripGuard(user: UserRecord | null): boolean {
  if (!user) return false;
  if (['SUPER_ADMIN', 'ADMIN', 'ROSTER_PLANNER'].includes(user.role)) {
    return true;
  }
  return Boolean(user.permissions?.trips?.approve);
}

export async function supervisorOverrideTripGuard(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  reason: string;
}): Promise<void> {
  const { currentUser, trip, reason } = params;
  if (!canUserOverrideTripGuard(currentUser)) {
    throw new Error('Only an authorized supervisor can override the Guard start block.');
  }
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 5) {
    throw new Error('Supervisor override reason must be at least 5 characters.');
  }

  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();
  const nowTime = nowIso.slice(11, 16);

  const existingGuard: RouteGuardInfo = trip.guard ?? {
    required: true,
    autoRequiredReason: 'Guard required',
    assignmentMode: trip.guardId ? 'NAMED_GUARD' : 'NONE',
    guardId: trip.guardId ?? null,
    guardName: null,
    guardPhone: null,
    suppliedBy: null,
    supplierId: null,
    pickupPoint: trip.stops[0]?.address ?? '',
    pickupTime: trip.stops[0]?.plannedTime ?? trip.shiftTime ?? '',
    status: 'Not Boarded',
    boarded: false,
    chargeable: true,
  };

  const nextGuard = sanitizeRouteGuardInfo({
    ...existingGuard,
    required: true,
    boarded: false,
    status: 'Not Boarded',
    supervisorOverride: true,
    supervisorOverrideReason: trimmedReason,
    supervisorOverrideBy: `${currentUser.name} (${currentUser.role})`,
    supervisorOverrideAt: nowIso,
  });

  const nextHistory = appendStatusHistory(
    trip.statusHistory,
    'In Progress',
    actorUid,
    currentUser.name || actorUid,
    `Guard start override: ${trimmedReason}`
  );

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      guard: nextGuard,
      escortNeeded: true,
      escortVerified: false,
      status: 'In Progress',
      dispatchStatus: 'ACTIVE',
      driverAppStatus: 'IN_PROGRESS',
      startedAt: trip.startedAt ?? nowIso,
      startedBy: trip.startedBy ?? (currentUser.name || actorUid),
      actualStartTime: trip.actualStartTime ?? nowTime,
      statusHistory: nextHistory,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_GUARD_SUPERVISOR_OVERRIDE',
      entity: 'trips',
      entityId: trip.id,
      before: {
        status: trip.status,
        guardStatus: existingGuard.status,
        guardBoarded: existingGuard.boarded,
      },
      after: {
        status: 'In Progress',
        supervisorOverride: true,
        supervisorOverrideReason: trimmedReason,
        supervisorOverrideBy: currentUser.name,
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

export async function replaceTripGuard(params: {
  actorUid: string;
  trip: TripRecord;
  mode: RouteGuardAssignmentMode;
  newGuard: GuardRecord | null;
  pickupPoint?: string;
  pickupTime?: string;
  remark?: string;
  reason: string;
}): Promise<void> {
  const { actorUid, trip, mode, newGuard, pickupPoint, pickupTime, remark, reason } = params;
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 4) {
    throw new Error('Please enter a reason for replacing the Guard (min 4 characters).');
  }
  if (mode === 'NAMED_GUARD' && !newGuard) {
    throw new Error('Select a compliant Guard to assign.');
  }

  const prevGuard = trip.guard;
  const nextGuard = sanitizeRouteGuardInfo({
    required: true,
    autoRequiredReason: prevGuard?.autoRequiredReason ?? 'Guard required',
    assignmentMode: mode,
    guardId: mode === 'NAMED_GUARD' ? newGuard?.id ?? null : null,
    guardName: mode === 'NAMED_GUARD' ? newGuard?.name ?? null : null,
    guardPhone: mode === 'NAMED_GUARD' ? newGuard?.phone ?? null : null,
    suppliedBy: mode === 'NAMED_GUARD' ? newGuard?.suppliedBy ?? null : null,
    supplierId: mode === 'NAMED_GUARD' ? newGuard?.supplierId ?? null : null,
    pickupPoint: pickupPoint ?? prevGuard?.pickupPoint ?? trip.stops[0]?.address ?? '',
    pickupTime: pickupTime ?? prevGuard?.pickupTime ?? trip.stops[0]?.plannedTime ?? '',
    status: mode === 'NAMED_GUARD' ? 'Assigned' : 'Required',
    boarded: false,
    boardedAt: null,
    notBoardedReason: null,
    chargeable: prevGuard?.chargeable !== false,
    remark: remark ?? prevGuard?.remark ?? null,
    supervisorOverride: prevGuard?.supervisorOverride ?? false,
    supervisorOverrideReason: prevGuard?.supervisorOverrideReason ?? null,
    supervisorOverrideBy: prevGuard?.supervisorOverrideBy ?? null,
    supervisorOverrideAt: prevGuard?.supervisorOverrideAt ?? null,
    replacedFromGuardId: prevGuard?.guardId ?? null,
    replacedReason: trimmedReason,
  });

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      guardId: nextGuard?.guardId ?? null,
      guard: nextGuard,
      escortNeeded: true,
      escortVerified: false,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_GUARD_REPLACED',
      entity: 'trips',
      entityId: trip.id,
      before: {
        guardId: prevGuard?.guardId ?? null,
        guardName: prevGuard?.guardName ?? null,
        assignmentMode: prevGuard?.assignmentMode ?? 'NONE',
      },
      after: {
        guardId: nextGuard?.guardId ?? null,
        guardName: nextGuard?.guardName ?? null,
        assignmentMode: nextGuard?.assignmentMode ?? 'NONE',
        reason: trimmedReason,
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

export async function completeTrip(params: {
  actorUid: string;
  actorName?: string;
  trip: TripRecord;
}): Promise<void> {
  const { actorUid, actorName, trip } = params;
  const nowIso = new Date().toISOString();
  const nextHistory = appendStatusHistory(
    trip.statusHistory,
    'Completed',
    actorUid,
    actorName || actorUid,
    'Trip marked Completed'
  );
  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      status: 'Completed',
      dispatchStatus: 'COMPLETED',
      driverAppStatus: 'COMPLETED',
      completedAt: nowIso,
      actualEndTime: nowIso.slice(11, 16),
      statusHistory: nextHistory,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_COMPLETED',
      entity: 'trips',
      entityId: trip.id,
      before: { status: trip.status },
      after: { status: 'Completed', completedAt: nowIso },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

// ---------------------------------------------------------------------------
// PHASE 9: DISPATCH, DELEGATION & RE-ALLOCATION
// ---------------------------------------------------------------------------
export async function delegateTripToSubVendor(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  subVendor: VendorRecord;
  remark?: string;
}): Promise<void> {
  const { currentUser, trip, subVendor, remark } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  if (!trip.vendorId) {
    throw new Error('Assign a primary vendor before delegating to a sub-vendor.');
  }
  if (subVendor.level !== 'subvendor' || subVendor.parentVendorId !== trip.vendorId) {
    throw new Error('Selected sub-vendor does not belong to the assigned primary vendor.');
  }

  const nextHistory = appendStatusHistory(
    trip.statusHistory,
    'Sub-vendor Assigned',
    actorUid,
    currentUser.name || actorUid,
    remark || `Delegated to sub-vendor ${subVendor.tradeName || subVendor.legalName}`
  );

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      subVendorId: subVendor.id,
      vehicleId: null,
      vehicleRegNo: null,
      driverId: null,
      driverName: null,
      driverPhone: null,
      taxiDetails: null,
      status: 'Sub-vendor Assigned',
      dispatchStatus: 'PENDING_ALLOCATION',
      statusHistory: nextHistory,
      ...buildUpdateAuditFields(actorUid),
    });

    await notifyScopedOrgUsers({
      currentUser,
      orgIds: [subVendor.id],
      type: 'TRIP_DELEGATED',
      message: `Trip ${trip.routeCode ?? trip.routeId} (${trip.date}) delegated to you for vehicle & driver assignment.`,
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_DELEGATED_SUB_VENDOR',
      entity: 'trips',
      entityId: trip.id,
      before: { subVendorId: trip.subVendorId, status: trip.status },
      after: {
        subVendorId: subVendor.id,
        subVendorName: subVendor.tradeName || subVendor.legalName,
        status: 'Sub-vendor Assigned',
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

export async function assignCompliantCabAndDriver(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  vendorId?: string | null;
  subVendorId?: string | null;
  vehicle: VehicleRecord | null;
  driver: DriverRecord | null;
  taxiDetails?: TripTaxiDeployment | null;
  markDispatched?: boolean;
  remark?: string;
}): Promise<void> {
  const {
    currentUser,
    trip,
    vendorId,
    subVendorId,
    vehicle,
    driver,
    taxiDetails,
    markDispatched,
    remark,
  } = params;
  const actorUid = currentUser.uid ?? currentUser.email;

  const isTaxi = Boolean(taxiDetails?.isExternalTaxi);
  if (!isTaxi) {
    if (!vehicle || !driver) {
      throw new Error('Select both a compliant vehicle and a compliant driver.');
    }
    if (!vehicle.allocatable || vehicle.complianceStatus !== 'Compliant') {
      throw new Error(`Vehicle ${vehicle.regNo} is non-compliant and cannot be assigned.`);
    }
    if (!driver.allocatable || driver.complianceStatus !== 'Compliant') {
      throw new Error(`Driver ${driver.name} is non-compliant and cannot be assigned.`);
    }
  } else if (!taxiDetails?.cabRegNo?.trim() || !taxiDetails?.driverName?.trim()) {
    throw new Error('Enter external taxi cab registration and driver name.');
  }

  const nextStatus: TripStatus = markDispatched
    ? 'Dispatched'
    : 'Vehicle & Driver Assigned';
  const nextDispatchStatus: TripDispatchStatus = 'PUSHED_TO_DRIVER';

  const resolvedVendorId = vendorId !== undefined ? vendorId : trip.vendorId;
  const resolvedSubVendorId = subVendorId !== undefined ? subVendorId : trip.subVendorId;

  const regNo = isTaxi ? taxiDetails!.cabRegNo!.trim().toUpperCase() : vehicle!.regNo;
  const driverName = isTaxi ? taxiDetails!.driverName!.trim() : driver!.name;
  const driverPhone = isTaxi
    ? (taxiDetails!.driverPhone ?? '').trim() || null
    : driver!.phone || null;

  const summary = isTaxi
    ? `External taxi ${regNo} / ${driverName} assigned`
    : `Assigned ${regNo} / ${driverName}`;

  const nextHistory = appendStatusHistory(
    trip.statusHistory,
    nextStatus,
    actorUid,
    currentUser.name || actorUid,
    remark || summary
  );

  const cleanTaxi: TripTaxiDeployment | null = isTaxi
    ? {
        isExternalTaxi: true,
        supplierName: (taxiDetails!.supplierName ?? '').trim(),
        cabRegNo: regNo,
        driverName,
        driverPhone: driverPhone ?? '',
        fixedAmount:
          typeof taxiDetails!.fixedAmount === 'number' && Number.isFinite(taxiDetails!.fixedAmount)
            ? taxiDetails!.fixedAmount
            : null,
        notes: (taxiDetails!.notes ?? '').trim(),
      }
    : null;

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      vendorId: resolvedVendorId ?? null,
      subVendorId: resolvedSubVendorId ?? null,
      vehicleId: isTaxi ? null : vehicle!.id,
      vehicleRegNo: regNo,
      driverId: isTaxi ? null : driver!.id,
      driverName,
      driverPhone,
      taxiDetails: cleanTaxi,
      status: nextStatus,
      dispatchStatus: nextDispatchStatus,
      driverAppStatus: markDispatched ? 'ON_DUTY' : trip.driverAppStatus ?? 'OFFLINE',
      driverAcceptedAt: null,
      driverRejectedAt: null,
      driverRejectedReason: null,
      driverAcceptDeadlineAt: !isTaxi && driver ? new Date(Date.now() + 30 * 60_000).toISOString() : null,
      statusHistory: nextHistory,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: markDispatched ? 'TRIP_DISPATCHED' : 'TRIP_VEHICLE_DRIVER_ASSIGNED',
      entity: 'trips',
      entityId: trip.id,
      before: {
        status: trip.status,
        vehicleRegNo: trip.vehicleRegNo,
        driverName: trip.driverName,
      },
      after: {
        status: nextStatus,
        vehicleRegNo: regNo,
        driverName,
        isExternalTaxi: isTaxi,
      },
    });

    const notifyOrgs = [trip.clientId, resolvedVendorId ?? '', resolvedSubVendorId ?? ''].filter(
      Boolean
    );
    void listActivePortalUsersForOrgs({
      includePlatformAdmins: true,
      clientId: trip.clientId,
      vendorIds: notifyOrgs.filter((id) => id !== trip.clientId),
    }).then((recipients) =>
      emitDomainNotification({
        eventType: 'TRIP_ALLOCATED',
        actorUid,
        recipients: recipients.map((u) => ({ uid: u.uid, name: u.name || u.email })),
        vars: {
          tripCode: trip.routeCode ?? trip.routeId,
          cabRegNo: regNo,
          driverName,
          date: trip.date,
          shiftName: trip.shiftTime || trip.shiftId,
        },
        link: '/trips',
        fallbackTitle: `Trip ${trip.routeCode ?? trip.routeId} allocated to ${regNo}`,
        fallbackMessage: `Trip ${trip.routeCode ?? trip.routeId} (${trip.date}) allocated to Cab ${regNo} / ${driverName}.`,
        excludeActor: true,
      })
    );

    void prepareMessagesForTrips({
      currentUser,
      trips: [
        {
          ...trip,
          vendorId: resolvedVendorId ?? null,
          subVendorId: resolvedSubVendorId ?? null,
          vehicleId: isTaxi ? null : vehicle!.id,
          vehicleRegNo: regNo,
          driverId: isTaxi ? null : driver!.id,
          driverName,
          driverPhone,
          taxiDetails: cleanTaxi,
          status: nextStatus,
        },
      ],
      includeDriver: true,
      includeEmployees: currentUser.orgType === 'platform' || currentUser.orgType === 'client',
      driverMessageType: trip.driverId ? 'DRIVER_UPDATE' : 'DRIVER_ROSTER',
      employeeMessageType: trip.driverId ? 'EMP_CAB_CHANGE' : 'EMP_BOOKING',
      trigger: 'DRIVER_ASSIGNED',
    }).catch(() => undefined);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

export async function assignVendorOrUpdateStatus(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  vendorId?: string | null;
  subVendorId?: string | null;
  nextStatus: TripStatus;
  remark?: string;
}): Promise<void> {
  const { currentUser, trip, vendorId, subVendorId, nextStatus, remark } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const nextHistory = appendStatusHistory(
    trip.statusHistory,
    nextStatus,
    actorUid,
    currentUser.name || actorUid,
    remark || `Status changed to ${nextStatus}`
  );

  const nextDispatch: TripDispatchStatus =
    nextStatus === 'Completed'
      ? 'COMPLETED'
      : nextStatus === 'In Progress'
      ? 'ACTIVE'
      : nextStatus === 'Dispatched' || nextStatus === 'Vehicle & Driver Assigned'
      ? 'PUSHED_TO_DRIVER'
      : vendorId ?? trip.vendorId
      ? 'PENDING_ALLOCATION'
      : 'PENDING_VENDOR';

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      ...(vendorId !== undefined ? { vendorId } : {}),
      ...(subVendorId !== undefined ? { subVendorId } : {}),
      status: nextStatus,
      dispatchStatus: nextDispatch,
      noShow: nextStatus === 'No-show' ? true : trip.noShow ?? false,
      cancelled: nextStatus === 'Cancelled' ? true : trip.cancelled ?? false,
      ...(remark ? { remarks: remark.slice(0, 480) } : {}),
      statusHistory: nextHistory,
      ...buildUpdateAuditFields(actorUid),
    });

    if (vendorId && vendorId !== trip.vendorId) {
      const recipients = await listActivePortalUsersForOrgs({
        clientId: trip.clientId,
        vendorIds: [vendorId, ...(subVendorId ? [subVendorId] : [])],
      });
      await emitDomainNotification({
        eventType: 'TRIP_ALLOCATED',
        actorUid,
        recipients: recipients.map((u) => ({ uid: u.uid, name: u.name || u.email })),
        vars: {
          tripCode: trip.routeCode ?? trip.routeId,
          cabRegNo: trip.vehicleRegNo || 'Vendor Pending Cab',
          driverName: trip.driverName || 'Pending',
          date: trip.date,
          shiftName: trip.shiftTime || trip.shiftId,
        },
        link: '/trips',
        fallbackTitle: `Trip ${trip.routeCode ?? trip.routeId} allocated`,
        fallbackMessage: `Trip ${trip.routeCode ?? trip.routeId} (${trip.date}) assigned to vendor for cab allocation.`,
        excludeActor: true,
      });
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_STATUS_UPDATED',
      entity: 'trips',
      entityId: trip.id,
      before: { status: trip.status, vendorId: trip.vendorId },
      after: { status: nextStatus, vendorId: vendorId ?? trip.vendorId, remark: remark ?? null },
    });

    if (nextStatus === 'Cancelled') {
      void prepareMessagesForTrips({
        currentUser,
        trips: [{ ...trip, status: 'Cancelled' }],
        includeDriver: Boolean(trip.driverId || trip.taxiDetails?.isExternalTaxi),
        includeEmployees: currentUser.orgType === 'platform' || currentUser.orgType === 'client',
        driverMessageType: 'DRIVER_CANCELLED',
        employeeMessageType: 'EMP_CANCELLED',
        trigger: 'TRIP_CANCELLED',
      }).catch(() => undefined);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

export async function reallocateTripAssets(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  vendorId: string | null;
  subVendorId: string | null;
  vehicle: VehicleRecord | null;
  driver: DriverRecord | null;
  taxiDetails?: TripTaxiDeployment | null;
  reason: string;
}): Promise<void> {
  const { currentUser, trip, vendorId, subVendorId, vehicle, driver, taxiDetails, reason } =
    params;
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 4) {
    throw new Error('Please provide a re-allocation reason (min 4 characters).');
  }

  const actorUid = currentUser.uid ?? currentUser.email;
  const isTaxi = Boolean(taxiDetails?.isExternalTaxi);
  if (!isTaxi && vehicle && (!vehicle.allocatable || vehicle.complianceStatus !== 'Compliant')) {
    throw new Error(`Vehicle ${vehicle.regNo} is non-compliant and cannot be allocated.`);
  }
  if (!isTaxi && driver && (!driver.allocatable || driver.complianceStatus !== 'Compliant')) {
    throw new Error(`Driver ${driver.name} is non-compliant and cannot be allocated.`);
  }

  let nextStatus: TripStatus = 'Planned';
  let nextDispatch: TripDispatchStatus = 'PENDING_VENDOR';
  if (isTaxi || (vehicle && driver)) {
    nextStatus =
      trip.status === 'In Progress'
        ? 'In Progress'
        : trip.status === 'Dispatched'
        ? 'Dispatched'
        : 'Vehicle & Driver Assigned';
    nextDispatch = trip.status === 'In Progress' ? 'ACTIVE' : 'PUSHED_TO_DRIVER';
  } else if (subVendorId) {
    nextStatus = 'Sub-vendor Assigned';
    nextDispatch = 'PENDING_ALLOCATION';
  } else if (vendorId) {
    nextStatus = 'Vendor Assigned';
    nextDispatch = 'PENDING_ALLOCATION';
  }

  const regNo = isTaxi ? (taxiDetails!.cabRegNo ?? '').trim().toUpperCase() : vehicle?.regNo ?? null;
  const dName = isTaxi ? (taxiDetails!.driverName ?? '').trim() : driver?.name ?? null;
  const dPhone = isTaxi ? (taxiDetails!.driverPhone ?? '').trim() || null : driver?.phone ?? null;

  const cleanTaxi: TripTaxiDeployment | null = isTaxi
    ? {
        isExternalTaxi: true,
        supplierName: (taxiDetails!.supplierName ?? '').trim(),
        cabRegNo: regNo ?? '',
        driverName: dName ?? '',
        driverPhone: dPhone ?? '',
        fixedAmount:
          typeof taxiDetails!.fixedAmount === 'number' ? taxiDetails!.fixedAmount : null,
        notes: (taxiDetails!.notes ?? '').trim(),
      }
    : null;

  const nextHistory = appendStatusHistory(
    trip.statusHistory,
    nextStatus,
    actorUid,
    currentUser.name || actorUid,
    `Re-allocated (${trimmedReason}): ${regNo || 'No Cab'} / ${dName || 'No Driver'}`
  );

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      vendorId: vendorId ?? null,
      subVendorId: subVendorId ?? null,
      vehicleId: isTaxi ? null : vehicle?.id ?? null,
      vehicleRegNo: regNo,
      driverId: isTaxi ? null : driver?.id ?? null,
      driverName: dName,
      driverPhone: dPhone,
      taxiDetails: cleanTaxi,
      status: nextStatus,
      dispatchStatus: nextDispatch,
      driverAcceptedAt: null,
      driverRejectedAt: null,
      driverRejectedReason: null,
      driverAcceptDeadlineAt: !isTaxi && driver ? new Date(Date.now() + 30 * 60_000).toISOString() : null,
      statusHistory: nextHistory,
      remarks: `Re-allocated: ${trimmedReason}`.slice(0, 480),
      ...buildUpdateAuditFields(actorUid),
    });

    const alertId = makeDocId('alt', `${trip.id}_realloc`);
    const msg = `Trip ${trip.routeCode ?? trip.routeId} (${trip.date}) re-allocated: ${trimmedReason}. Cab: ${regNo ?? 'Unassigned'}, Driver: ${dName ?? 'Unassigned'}.`;
    await setDoc(doc(db, 'alerts', alertId), {
      id: alertId,
      clientId: trip.clientId,
      vendorId: vendorId ?? trip.vendorId ?? null,
      subVendorId: subVendorId ?? trip.subVendorId ?? null,
      tripId: trip.id,
      rosterId: trip.rosterId,
      category: 'TRIP_REALLOCATED',
      severity: 'MEDIUM',
      message: msg.slice(0, 390),
      status: 'Open',
      resolvedBy: null,
      resolvedAt: null,
      ...buildCreateAuditFields(actorUid),
    });

    const vendorOrgIds = [
      trip.vendorId ?? '',
      trip.subVendorId ?? '',
      vendorId ?? '',
      subVendorId ?? '',
    ].filter(Boolean);
    const reallocRecipients = await listActivePortalUsersForOrgs({
      includePlatformAdmins: true,
      clientId: trip.clientId,
      vendorIds: vendorOrgIds,
    });
    await emitDomainNotification({
      eventType: 'TRIP_REASSIGNED',
      actorUid,
      recipients: reallocRecipients.map((u) => ({ uid: u.uid, name: u.name || u.email })),
      vars: {
        tripCode: trip.routeCode ?? trip.routeId,
        cabRegNo: regNo ?? 'Unassigned',
        previousCabRegNo: trip.vehicleRegNo ?? 'Unassigned',
        driverName: dName ?? 'Unassigned',
        reason: trimmedReason,
      },
      link: '/trips',
      fallbackTitle: `Trip ${trip.routeCode ?? trip.routeId} reassigned`,
      fallbackMessage: msg,
      excludeActor: true,
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_REALLOCATED',
      entity: 'trips',
      entityId: trip.id,
      before: {
        vendorId: trip.vendorId,
        subVendorId: trip.subVendorId,
        vehicleRegNo: trip.vehicleRegNo,
        driverName: trip.driverName,
      },
      after: {
        vendorId,
        subVendorId,
        vehicleRegNo: regNo,
        driverName: dName,
        reason: trimmedReason,
      },
    });

    if (regNo || dName) {
      void prepareMessagesForTrips({
        currentUser,
        trips: [
          {
            ...trip,
            vendorId: vendorId ?? null,
            subVendorId: subVendorId ?? null,
            vehicleId: isTaxi ? null : vehicle?.id ?? null,
            vehicleRegNo: regNo,
            driverId: isTaxi ? null : driver?.id ?? null,
            driverName: dName,
            driverPhone: dPhone,
            taxiDetails: cleanTaxi,
            status: nextStatus,
          },
        ],
        includeDriver: true,
        includeEmployees: currentUser.orgType === 'platform' || currentUser.orgType === 'client',
        driverMessageType: 'DRIVER_UPDATE',
        employeeMessageType: 'EMP_CAB_CHANGE',
        trigger: 'REALLOCATION',
      }).catch(() => undefined);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

// ---------------------------------------------------------------------------
// EMPLOYEE BOARDING & DELAYS
// ---------------------------------------------------------------------------
export async function updateTripEmployeeBoarding(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  stops: RosterStop[];
  markAllNoShow?: boolean;
  remark?: string;
}): Promise<void> {
  const { currentUser, trip, stops, markAllNoShow, remark } = params;
  const actorUid = currentUser.uid ?? currentUser.email;

  const normalizedStops: RosterStop[] = stops.map((s) => {
    const delayMin =
      s.actualTime && s.plannedTime ? computeDelayMinutes(s.plannedTime, s.actualTime) : s.delayMin ?? null;
    return {
      ...s,
      boardingStatus: s.boardingStatus ?? 'Pending',
      actualTime: s.actualTime ?? null,
      delayMin,
      otp: s.otp ?? null,
      otpVerified: Boolean(s.otpVerified),
      boardingRemark: s.boardingRemark ?? null,
    };
  });

  const anyDelayed = normalizedStops.some((s) => typeof s.delayMin === 'number' && s.delayMin > 10);
  const allNoShow =
    Boolean(markAllNoShow) ||
    (normalizedStops.length > 0 && normalizedStops.every((s) => s.boardingStatus === 'No-show'));

  const nextStatus: TripStatus = allNoShow ? 'No-show' : trip.status;
  const nextHistory = allNoShow
    ? appendStatusHistory(
        trip.statusHistory,
        'No-show',
        actorUid,
        currentUser.name || actorUid,
        remark || 'All stops marked No-show'
      )
    : trip.statusHistory ?? [];

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      stops: normalizedStops,
      onTime: !anyDelayed,
      noShow: allNoShow,
      status: nextStatus,
      statusHistory: nextHistory,
      ...(remark !== undefined ? { remarks: remark ? remark.slice(0, 480) : null } : {}),
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_BOARDING_UPDATED',
      entity: 'trips',
      entityId: trip.id,
      after: {
        boardedCount: normalizedStops.filter((s) => s.boardingStatus === 'Boarded').length,
        noShowCount: normalizedStops.filter((s) => s.boardingStatus === 'No-show').length,
        cancelledCount: normalizedStops.filter((s) => s.boardingStatus === 'Cancelled').length,
        onTime: !anyDelayed,
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

// ---------------------------------------------------------------------------
// TRIP CLOSURE, RATE LOCK SNAPSHOT & BULK EXCEL CLOSURE
// ---------------------------------------------------------------------------
export function buildTripRateSnapshot(params: {
  trip: TripRecord;
  actualKm: number;
  waitingMinutes: number;
  tollAmount: number;
  parkingAmount: number;
  penaltyAmount: number;
  rateCards: RateCardRecord[];
  shift?: ShiftRecord | null;
  guardRules?: Partial<GuardRulesConfig>;
  billDeadKmPerRateCard?: boolean;
  billClientUsingTaxiVehicleType?: boolean;
  lockedBy: string;
}): TripRateSnapshot {
  const {
    trip,
    actualKm,
    waitingMinutes,
    tollAmount,
    parkingAmount,
    penaltyAmount,
    rateCards,
    shift,
    guardRules,
    billDeadKmPerRateCard = false,
    billClientUsingTaxiVehicleType = false,
    lockedBy,
  } = params;

  const zoneId = trip.originalZoneIds?.[0] ?? trip.stops[0]?.zoneId ?? '';
  const allZoneIds = Array.from(
    new Set(
      [
        ...(trip.originalZoneIds ?? []),
        ...(trip.stops ?? []).map((s) => s.zoneId),
        zoneId,
      ].filter((z): z is string => Boolean(z))
    )
  );
  const activeStopZones = (trip.stops ?? [])
    .filter((s) => s.boardingStatus !== 'Cancelled')
    .map((s) => s.zoneId)
    .filter((z): z is string => Boolean(z));
  const isClubbed = Boolean(trip.isClubbed || allZoneIds.length > 1);
  const shiftArg = shift ?? (trip.nightShift ? 'NIGHT' : 'DAY');
  const isTaxiServed = Boolean(trip.taxiDetails?.isExternalTaxi);
  const clientVehicleTypeId =
    isTaxiServed &&
    billClientUsingTaxiVehicleType &&
    trip.taxiDetails?.vehicleTypeId
      ? trip.taxiDetails.vehicleTypeId
      : trip.vehicleTypeId;

  const clientRate = zoneId
    ? resolvePartyTripRateWithClubbing({
        party: { type: 'CLIENT', partyId: trip.clientId, clientId: trip.clientId },
        isClubbed,
        primaryZoneId: zoneId,
        zoneIds: allZoneIds,
        employeeStopZones: activeStopZones,
        vehicleTypeId: clientVehicleTypeId,
        tripType: trip.direction,
        shift: shiftArg,
        tripDate: trip.date,
        options: {
          rateCards,
          siteId: trip.siteId,
          distanceKm: actualKm,
          escortRequired: false,
          waitingMinutes,
          actualToll: tollAmount,
        },
      })
    : null;

  const vendorRate =
    zoneId && trip.vendorId
      ? resolvePartyTripRateWithClubbing({
          party: { type: 'VENDOR', partyId: trip.vendorId, clientId: trip.clientId },
          isClubbed,
          primaryZoneId: zoneId,
          zoneIds: allZoneIds,
          employeeStopZones: activeStopZones,
          vehicleTypeId: trip.vehicleTypeId,
          tripType: trip.direction,
          shift: shiftArg,
          tripDate: trip.date,
          options: {
            rateCards,
            siteId: trip.siteId,
            distanceKm: actualKm,
            escortRequired: false,
            waitingMinutes,
            actualToll: tollAmount,
          },
        })
      : null;

  const subVendorRate =
    zoneId && trip.subVendorId
      ? resolvePartyTripRateWithClubbing({
          party: { type: 'SUB_VENDOR', partyId: trip.subVendorId, clientId: trip.clientId },
          isClubbed,
          primaryZoneId: zoneId,
          zoneIds: allZoneIds,
          employeeStopZones: activeStopZones,
          vehicleTypeId: trip.vehicleTypeId,
          tripType: trip.direction,
          shift: shiftArg,
          tripDate: trip.date,
          options: {
            rateCards,
            siteId: trip.siteId,
            distanceKm: actualKm,
            escortRequired: false,
            waitingMinutes,
            actualToll: tollAmount,
          },
        })
      : null;

  const guardBilling = zoneId
    ? computeTripGuardAmounts({
        tripDate: trip.date,
        clientId: trip.clientId,
        siteId: trip.siteId,
        zoneId,
        vehicleTypeId: trip.vehicleTypeId,
        tripType: trip.direction,
        shift: shiftArg,
        nightShift: trip.nightShift,
        vendorId: trip.vendorId,
        subVendorId: trip.subVendorId,
        vehicleId: trip.vehicleId,
        distanceKm: actualKm,
        guard: trip.guard ?? null,
        escortNeeded: trip.escortNeeded,
        escortVerified: trip.escortVerified,
        rateCards,
        guardRules,
        assumeBoardedForEstimate: false,
      })
    : {
        eligibleForBilling: false,
        reason: 'No zone',
        clientGuardAmount: 0,
        vendorGuardAmount: 0,
        subVendorGuardAmount: 0,
        attachCabGuardAmount: 0,
        clientGuardChargeOnlyIfBoarded: false,
        vendorGuardChargeOnlyIfBoarded: false,
        subVendorGuardChargeOnlyIfBoarded: false,
        attachCabGuardChargeOnlyIfBoarded: false,
      };

  const deadKm = Math.max(0, Number(trip.deadKm ?? 0));
  const deadKmBilled = Boolean(billDeadKmPerRateCard && deadKm > 0);
  const cExtraRate = clientRate?.rateCardId
    ? Number(rateCards.find((rc) => rc.id === clientRate.rateCardId)?.extraPerKm ?? 0)
    : 0;
  const vExtraRate = vendorRate?.rateCardId
    ? Number(rateCards.find((rc) => rc.id === vendorRate.rateCardId)?.extraPerKm ?? 0)
    : 0;
  const sExtraRate = subVendorRate?.rateCardId
    ? Number(rateCards.find((rc) => rc.id === subVendorRate.rateCardId)?.extraPerKm ?? 0)
    : 0;

  const clientDeadKmAmount = deadKmBilled ? Number((deadKm * cExtraRate).toFixed(2)) : 0;
  const vendorDeadKmAmount = deadKmBilled ? Number((deadKm * vExtraRate).toFixed(2)) : 0;
  const subVendorDeadKmAmount = deadKmBilled ? Number((deadKm * sExtraRate).toFixed(2)) : 0;

  const cBase = Number(clientRate?.baseRate ?? 0);
  const cGuard = Number(guardBilling.clientGuardAmount ?? 0);
  const cNight = Number(clientRate?.nightCharge ?? 0);
  const cWait = Number(clientRate?.waitingCharge ?? 0);
  const cToll = clientRate?.found ? Number(clientRate.tollCharge ?? 0) : Number(tollAmount || 0);
  const cPark = Number(parkingAmount || 0);
  const cPen = Number(penaltyAmount || 0);
  const cTotal = Number(
    Math.max(0, cBase + cGuard + cNight + cWait + cToll + cPark + clientDeadKmAmount - cPen).toFixed(2)
  );

  const payableMode = isTaxiServed
    ? trip.originalTripPayableMode ?? trip.taxiDetails?.originalTripPayableMode ?? 'NOT_PAYABLE'
    : 'PAYABLE';

  let vBase = Number(vendorRate?.baseRate ?? 0);
  let vGuard = Number(guardBilling.vendorGuardAmount ?? 0);
  let vNight = Number(vendorRate?.nightCharge ?? 0);
  let vWait = Number(vendorRate?.waitingCharge ?? 0);
  let vToll = vendorRate?.found ? Number(vendorRate.tollCharge ?? 0) : Number(tollAmount || 0);
  let vPark = Number(parkingAmount || 0);
  let vPen = Number(penaltyAmount || 0);
  let vTotal = Number(
    Math.max(0, vBase + vGuard + vNight + vWait + vToll + vPark + vendorDeadKmAmount - vPen).toFixed(2)
  );

  let sBase = Number(subVendorRate?.baseRate ?? 0);
  let sGuard = Number(guardBilling.subVendorGuardAmount ?? 0);
  let sNight = Number(subVendorRate?.nightCharge ?? 0);
  let sWait = Number(subVendorRate?.waitingCharge ?? 0);
  let sToll = subVendorRate?.found ? Number(subVendorRate.tollCharge ?? 0) : Number(tollAmount || 0);
  let sPark = Number(parkingAmount || 0);
  let sPen = Number(penaltyAmount || 0);
  let sTotal = Number(
    Math.max(0, sBase + sGuard + sNight + sWait + sToll + sPark + subVendorDeadKmAmount - sPen).toFixed(2)
  );

  let vendorPayableNote: string | null = null;
  if (isTaxiServed) {
    if (payableMode === 'NOT_PAYABLE') {
      vBase = 0;
      vGuard = 0;
      vNight = 0;
      vWait = 0;
      vToll = 0;
      vPark = 0;
      vPen = 0;
      vTotal = 0;
      sBase = 0;
      sGuard = 0;
      sNight = 0;
      sWait = 0;
      sToll = 0;
      sPark = 0;
      sPen = 0;
      sTotal = 0;
      vendorPayableNote = 'Taxi deployed – not payable';
    } else if (payableMode === 'PARTIAL') {
      const partialAmt = Number(
        trip.originalTripPayableAmount ?? trip.taxiDetails?.originalTripPayableAmount ?? 0
      );
      vBase = partialAmt;
      vTotal = partialAmt;
      sBase = trip.subVendorId ? partialAmt : 0;
      sTotal = trip.subVendorId ? partialAmt : 0;
      vendorPayableNote = `Partial payable (₹${partialAmt})`;
    } else {
      vendorPayableNote = 'Payable (taxi cost deducted separately)';
    }
  }

  const clientRateMissing = !clientRate?.found;
  const vendorPayableExpected = Boolean(trip.vendorId) && (!isTaxiServed || payableMode === 'PAYABLE');
  const vendorRateMissing = vendorPayableExpected && !vendorRate?.found;
  const subVendorPayableExpected =
    Boolean(trip.subVendorId) && (!isTaxiServed || payableMode === 'PAYABLE');
  const subVendorRateMissing = subVendorPayableExpected && !subVendorRate?.found;

  const missingParts: string[] = [];
  if (clientRateMissing) {
    missingParts.push(
      `Client: ${clientRate?.reason || (!zoneId ? 'No zone on trip' : 'Missing client rate card/slab')}`
    );
  }
  if (vendorRateMissing) {
    missingParts.push(`Vendor: ${vendorRate?.reason || 'Missing vendor rate card/slab'}`);
  }
  if (subVendorRateMissing) {
    missingParts.push(
      `Sub-vendor: ${subVendorRate?.reason || 'Missing sub-vendor rate card/slab'}`
    );
  }

  return {
    lockedAt: new Date().toISOString(),
    lockedBy,
    zoneId: clientRate?.zoneUsed || zoneId,
    clientRateCardId: clientRate?.rateCardId ?? null,
    vendorRateCardId: vendorRate?.rateCardId ?? null,
    subVendorRateCardId: subVendorRate?.rateCardId ?? null,
    clientBaseRate: cBase,
    clientGuardAmount: cGuard,
    clientNightAmount: cNight,
    clientWaitingAmount: cWait,
    clientTollAmount: cToll,
    clientParkingAmount: cPark,
    clientPenaltyAmount: cPen,
    clientTotalBillable: cTotal,
    vendorBaseRate: vBase,
    vendorGuardAmount: vGuard,
    vendorNightAmount: vNight,
    vendorWaitingAmount: vWait,
    vendorTollAmount: vToll,
    vendorParkingAmount: vPark,
    vendorPenaltyAmount: vPen,
    vendorTotalPayable: vTotal,
    subVendorBaseRate: sBase,
    subVendorGuardAmount: sGuard,
    subVendorNightAmount: sNight,
    subVendorWaitingAmount: sWait,
    subVendorTollAmount: sToll,
    subVendorParkingAmount: sPark,
    subVendorPenaltyAmount: sPen,
    subVendorTotalPayable: sTotal,
    deadKm,
    deadKmBilled,
    clientDeadKmAmount,
    vendorDeadKmAmount,
    subVendorDeadKmAmount,
    servedByTaxi: isTaxiServed,
    annexureNote: isTaxiServed ? 'Served by taxi' : null,
    taxiVehicleTypeUsed: isTaxiServed ? clientVehicleTypeId : null,
    vendorPayableNote,
    clubbingModeUsed: clientRate?.clubbingAppliedMode ?? null,
    clientMargin: Number((cTotal - vTotal).toFixed(2)),
    vendorMargin: trip.subVendorId ? Number((vTotal - sTotal).toFixed(2)) : 0,
    clientRateMissing,
    vendorRateMissing,
    subVendorRateMissing,
    ratingMissingReason: missingParts.length > 0 ? missingParts.join(' | ').slice(0, 300) : null,
    clientGuardChargeOnlyIfBoarded:
      guardBilling.clientGuardChargeOnlyIfBoarded ?? guardRules?.chargeOnlyIfBoarded ?? false,
    vendorGuardChargeOnlyIfBoarded:
      guardBilling.vendorGuardChargeOnlyIfBoarded ?? guardRules?.chargeOnlyIfBoarded ?? false,
    subVendorGuardChargeOnlyIfBoarded:
      guardBilling.subVendorGuardChargeOnlyIfBoarded ?? guardRules?.chargeOnlyIfBoarded ?? false,
  };
}

export interface TripClosureInput {
  actualKm: number;
  actualDurationMin: number;
  tollAmount: number;
  parkingAmount: number;
  waitingMinutes: number;
  penaltyAmount: number;
  penaltyReason?: string;
  closureNotes?: string;
  gpsApprovalReason?: string;
}

export async function submitTripClosure(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  closureInput: TripClosureInput;
  rateCards: RateCardRecord[];
  shift?: ShiftRecord | null;
  guardRules?: Partial<GuardRulesConfig>;
  requireApproval: boolean;
  billDeadKmPerRateCard?: boolean;
  billClientUsingTaxiVehicleType?: boolean;
}): Promise<{ autoApproved: boolean }> {
  const {
    currentUser,
    trip,
    closureInput,
    rateCards,
    shift,
    guardRules,
    requireApproval,
    billDeadKmPerRateCard = false,
    billClientUsingTaxiVehicleType = false,
  } = params;
  if (trip.rateLocked) {
    throw new Error('This trip closure is already approved and its rates are locked.');
  }
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();

  const cleanKm = Math.max(0, Math.min(5000, Number(closureInput.actualKm) || 0));
  const cleanMin = Math.max(0, Math.min(2880, Number(closureInput.actualDurationMin) || 0));
  const cleanToll = Math.max(0, Number(closureInput.tollAmount) || 0);
  const cleanParking = Math.max(0, Number(closureInput.parkingAmount) || 0);
  const cleanWait = Math.max(0, Math.min(1440, Number(closureInput.waitingMinutes) || 0));
  const cleanPenalty = Math.max(0, Number(closureInput.penaltyAmount) || 0);

  const callerCanAutoLock =
    !requireApproval &&
    (Boolean(currentUser.permissions?.trips?.approve) ||
      ((currentUser.orgType === 'platform' || currentUser.orgType === 'client') &&
        Boolean(currentUser.permissions?.trips?.edit)));

  const nextStatus: TripStatus =
    trip.status === 'Cancelled' || trip.status === 'No-show' ? trip.status : 'Completed';
  const nextHistory =
    normalizePhase9TripStatus(trip.status) === 'Completed'
      ? trip.statusHistory ?? []
      : appendStatusHistory(
          trip.statusHistory,
          nextStatus,
          actorUid,
          currentUser.name || actorUid,
          `Trip closure submitted (${cleanKm} km)`
        );

  const closureStatus: TripClosureStatus = callerCanAutoLock
    ? 'Approved'
    : 'Pending Approval';

  const closure: TripClosureDetails = {
    actualKm: cleanKm,
    actualDurationMin: cleanMin,
    tollAmount: cleanToll,
    parkingAmount: cleanParking,
    waitingMinutes: cleanWait,
    penaltyAmount: cleanPenalty,
    penaltyReason: (closureInput.penaltyReason ?? '').trim() || null,
    closureNotes: (closureInput.closureNotes ?? '').trim() || null,
    submittedBy: currentUser.name || actorUid,
    submittedAt: nowIso,
    closureStatus,
    approvedBy: callerCanAutoLock ? currentUser.name || actorUid : null,
    approvedAt: callerCanAutoLock ? nowIso : null,
    rejectionReason: null,
  };

  try {
    if (callerCanAutoLock) {
      const snapshot = buildTripRateSnapshot({
        trip,
        actualKm: cleanKm,
        waitingMinutes: cleanWait,
        tollAmount: cleanToll,
        parkingAmount: cleanParking,
        penaltyAmount: cleanPenalty,
        rateCards,
        shift,
        guardRules,
        billDeadKmPerRateCard,
        billClientUsingTaxiVehicleType,
        lockedBy: currentUser.name || actorUid,
      });

      const anyMissingRate = Boolean(
        snapshot.clientRateMissing || snapshot.vendorRateMissing || snapshot.subVendorRateMissing
      );
      await updateDoc(doc(db, 'trips', trip.id), {
        actualKm: cleanKm,
        actualDurationMin: cleanMin,
        closure,
        ...(closureInput.gpsApprovalReason?.trim()
          ? { gpsApprovalReason: closureInput.gpsApprovalReason.trim().slice(0, 280) }
          : {}),
        status: nextStatus,
        dispatchStatus: 'COMPLETED',
        driverAppStatus: 'COMPLETED',
        completedAt: trip.completedAt ?? nowIso,
        billingStatus: anyMissingRate ? 'Rate Missing' : 'Billable',
        ratingMissingReason: snapshot.ratingMissingReason ?? null,
        rateLocked: !anyMissingRate,
        rateLockedAt: anyMissingRate ? null : nowIso,
        rateLockedBy: anyMissingRate ? null : currentUser.name || actorUid,
        rateSnapshot: snapshot,
        statusHistory: nextHistory,
        ...buildUpdateAuditFields(actorUid),
      });

      await writeAuditLog({
        userId: actorUid,
        action: 'TRIP_CLOSURE_AUTO_APPROVED_LOCKED',
        entity: 'trips',
        entityId: trip.id,
        after: {
          actualKm: cleanKm,
          clientTotalBillable: snapshot.clientTotalBillable,
          vendorTotalPayable: snapshot.vendorTotalPayable,
          rateLocked: true,
        },
      });
      return { autoApproved: true };
    }

    await updateDoc(doc(db, 'trips', trip.id), {
      actualKm: cleanKm,
      actualDurationMin: cleanMin,
      closure,
      ...(closureInput.gpsApprovalReason?.trim()
        ? { gpsApprovalReason: closureInput.gpsApprovalReason.trim().slice(0, 280) }
        : {}),
      status: nextStatus,
      dispatchStatus: 'COMPLETED',
      driverAppStatus: 'COMPLETED',
      completedAt: trip.completedAt ?? nowIso,
      billingStatus: trip.disputed ? 'Disputed' : 'Pending',
      statusHistory: nextHistory,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_CLOSURE_SUBMITTED',
      entity: 'trips',
      entityId: trip.id,
      after: {
        actualKm: cleanKm,
        tollAmount: cleanToll,
        parkingAmount: cleanParking,
        waitingMinutes: cleanWait,
        penaltyAmount: cleanPenalty,
        closureStatus: 'Pending Approval',
      },
    });
    return { autoApproved: false };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

export async function approveTripClosureAndLockRate(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  rateCards: RateCardRecord[];
  shift?: ShiftRecord | null;
  guardRules?: Partial<GuardRulesConfig>;
  billDeadKmPerRateCard?: boolean;
  billClientUsingTaxiVehicleType?: boolean;
  gpsApprovalReason?: string;
}): Promise<TripRateSnapshot> {
  const {
    currentUser,
    trip,
    rateCards,
    shift,
    guardRules,
    billDeadKmPerRateCard = false,
    billClientUsingTaxiVehicleType = false,
    gpsApprovalReason,
  } = params;
  if (trip.rateLocked && trip.rateSnapshot) {
    return trip.rateSnapshot;
  }
  const cleanGpsReason = (gpsApprovalReason ?? trip.gpsApprovalReason ?? '').trim();
  const isTaxiGpsExempt = Boolean(trip.gpsExempt || trip.taxiDetails?.isExternalTaxi);
  if (trip.gpsStatus === 'GPS_NOT_AVAILABLE' && !isTaxiGpsExempt && cleanGpsReason.length < 4) {
    throw new Error(
      'GPS Not Available on this trip. Please enter a manual approval reason before locking for billing.'
    );
  }
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();

  const c = trip.closure ?? {
    actualKm: Number(trip.actualKm ?? trip.totalKm ?? 0),
    actualDurationMin: Number(trip.actualDurationMin ?? trip.totalDurationMin ?? 0),
    tollAmount: 0,
    parkingAmount: 0,
    waitingMinutes: 0,
    penaltyAmount: 0,
    penaltyReason: null,
    closureNotes: null,
    submittedBy: currentUser.name || actorUid,
    submittedAt: nowIso,
    closureStatus: 'Approved' as TripClosureStatus,
  };

  const snapshot = buildTripRateSnapshot({
    trip,
    actualKm: c.actualKm,
    waitingMinutes: c.waitingMinutes,
    tollAmount: c.tollAmount,
    parkingAmount: c.parkingAmount,
    penaltyAmount: c.penaltyAmount,
    rateCards,
    shift,
    guardRules,
    billDeadKmPerRateCard,
    billClientUsingTaxiVehicleType,
    lockedBy: currentUser.name || actorUid,
  });

  const nextClosure: TripClosureDetails = {
    ...c,
    closureStatus: 'Approved',
    approvedBy: currentUser.name || actorUid,
    approvedAt: nowIso,
    rejectionReason: null,
  };

  const nextStatus: TripStatus =
    trip.status === 'Cancelled' || trip.status === 'No-show' ? trip.status : 'Completed';
  const nextHistory =
    normalizePhase9TripStatus(trip.status) === 'Completed'
      ? trip.statusHistory ?? []
      : appendStatusHistory(
          trip.statusHistory,
          nextStatus,
          actorUid,
          currentUser.name || actorUid,
          'Closure approved & rates locked'
        );

  const anyMissingRate = Boolean(
    snapshot.clientRateMissing || snapshot.vendorRateMissing || snapshot.subVendorRateMissing
  );

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      actualKm: c.actualKm,
      actualDurationMin: c.actualDurationMin,
      closure: nextClosure,
      ...(cleanGpsReason ? { gpsApprovalReason: cleanGpsReason.slice(0, 280) } : {}),
      status: nextStatus,
      dispatchStatus: 'COMPLETED',
      driverAppStatus: 'COMPLETED',
      completedAt: trip.completedAt ?? nowIso,
      billingStatus: anyMissingRate ? 'Rate Missing' : 'Billable',
      ratingMissingReason: snapshot.ratingMissingReason ?? null,
      rateLocked: !anyMissingRate,
      rateLockedAt: anyMissingRate ? null : nowIso,
      rateLockedBy: anyMissingRate ? null : currentUser.name || actorUid,
      rateSnapshot: snapshot,
      statusHistory: nextHistory,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_CLOSURE_APPROVED_RATE_LOCKED',
      entity: 'trips',
      entityId: trip.id,
      after: {
        billingStatus: 'Billable',
        rateLocked: true,
        clientTotalBillable: snapshot.clientTotalBillable,
        vendorTotalPayable: snapshot.vendorTotalPayable,
        subVendorTotalPayable: snapshot.subVendorTotalPayable,
      },
    });

    return snapshot;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

export async function rejectTripClosure(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  reason: string;
}): Promise<void> {
  const { currentUser, trip, reason } = params;
  if (trip.rateLocked) {
    throw new Error('Locked trips cannot be rejected.');
  }
  if (!trip.closure) {
    throw new Error('No closure submission exists on this trip.');
  }
  const trimmed = reason.trim();
  if (trimmed.length < 3) {
    throw new Error('Please provide a rejection reason.');
  }
  const actorUid = currentUser.uid ?? currentUser.email;

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      closure: {
        ...trip.closure,
        closureStatus: 'Rejected',
        rejectionReason: trimmed,
      },
      billingStatus: 'Pending',
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_CLOSURE_REJECTED',
      entity: 'trips',
      entityId: trip.id,
      after: { reason: trimmed },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

// ---------------------------------------------------------------------------
// DISPUTE FLAGGING & CROSS-PARTY COMMENTS
// ---------------------------------------------------------------------------
export async function flagOrUpdateDispute(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  disputeStatus: TripDisputeStatus;
  comment: string;
}): Promise<void> {
  const { currentUser, trip, disputeStatus, comment } = params;
  const trimmed = comment.trim();
  if (trimmed.length < 2) {
    throw new Error('Please enter a dispute comment (min 2 characters).');
  }
  const actorUid = currentUser.uid ?? currentUser.email;
  const entry: TripDisputeComment = {
    id: makeDocId('dsp', actorUid),
    authorUid: actorUid,
    authorName: currentUser.name || currentUser.email,
    orgType: currentUser.orgType,
    message: trimmed.slice(0, 400),
    createdAt: new Date().toISOString(),
  };

  const nextComments = [...(trip.disputeComments ?? []), entry].slice(-50);
  const nextDisputed = disputeStatus !== 'Resolved' && disputeStatus !== 'None';

  try {
    // Only touch dispute fields + updatedAt/updatedBy so any in-scope party can post comments per firestore.rules
    await updateDoc(doc(db, 'trips', trip.id), {
      disputed: nextDisputed,
      disputeStatus,
      disputeComments: nextComments,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TRIP_DISPUTE_UPDATED',
      entity: 'trips',
      entityId: trip.id,
      after: {
        disputed: nextDisputed,
        disputeStatus,
        comment: trimmed.slice(0, 120),
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

// ---------------------------------------------------------------------------
// MANUAL AD-HOC TRIP ENTRY & EXCEL IMPORT / CLOSURE UPLOAD
// ---------------------------------------------------------------------------
export interface ManualTripInput {
  date: string;
  clientId: string;
  siteId: string;
  shiftId: string;
  direction: RosterDirection;
  vehicleTypeId: string;
  vehicleTypeName?: string;
  routeCode?: string;
  vendorId?: string | null;
  subVendorId?: string | null;
  vehicle?: VehicleRecord | null;
  driver?: DriverRecord | null;
  taxiDetails?: TripTaxiDeployment | null;
  employees: EmployeeRecord[];
  zonesById: Map<string, ZoneRecord>;
  plannedKm: number;
  plannedDurationMin: number;
  guardRequired: boolean;
  otpEnabled?: boolean;
  remarks?: string;
}

export async function createManualTrip(params: {
  currentUser: UserRecord;
  input: ManualTripInput;
}): Promise<TripRecord> {
  const { currentUser, input } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();

  if (!input.clientId || !input.siteId || !input.shiftId || !input.vehicleTypeId) {
    throw new Error('Client, Site, Shift, and Vehicle Type are required.');
  }

  const tripId = makeDocId('trp', `${input.date}_${input.routeCode || 'manual'}`);
  const routeCode = (input.routeCode ?? '').trim() || `ADHOC-${tripId.slice(-5).toUpperCase()}`;

  const isTaxi = Boolean(input.taxiDetails?.isExternalTaxi);
  const hasCabDriver =
    isTaxi
      ? Boolean(input.taxiDetails?.cabRegNo && input.taxiDetails?.driverName)
      : Boolean(input.vehicle && input.driver);

  let status: TripStatus = 'Planned';
  let dispatchStatus: TripDispatchStatus = 'PENDING_VENDOR';
  if (hasCabDriver) {
    status = 'Vehicle & Driver Assigned';
    dispatchStatus = 'PUSHED_TO_DRIVER';
  } else if (input.subVendorId) {
    status = 'Sub-vendor Assigned';
    dispatchStatus = 'PENDING_ALLOCATION';
  } else if (input.vendorId) {
    status = 'Vendor Assigned';
    dispatchStatus = 'PENDING_ALLOCATION';
  }

  const stops: RosterStop[] = input.employees.map((emp, idx) => ({
    sequence: idx + 1,
    employeeDocId: emp.id,
    employeeId: emp.employeeId,
    employeeName: emp.name,
    gender: emp.gender,
    phone: emp.phone,
    address: emp.pickupPoint || emp.homeAddress || '',
    zoneId: emp.zoneId,
    zoneName: input.zonesById.get(emp.zoneId)?.name ?? emp.zoneId,
    lat: emp.lat ?? null,
    lng: emp.lng ?? null,
    plannedTime: '',
    distanceFromPrevKm: 0,
    travelMinFromPrev: 0,
    detourKm: 0,
    detourMin: 0,
    directKmToSite: 0,
    directMinToSite: 0,
    escortRequired: Boolean(input.guardRequired || emp.escortRequired),
    specialNeeds: Boolean(emp.specialNeeds),
    boardingStatus: 'Pending',
    actualTime: null,
    delayMin: null,
    otp: input.otpEnabled ? makeTripOtp() : null,
    otpVerified: false,
    boardingRemark: null,
  }));

  const originalZoneIds = Array.from(new Set(stops.map((s) => s.zoneId).filter(Boolean)));
  const guardObj: RouteGuardInfo | null = input.guardRequired
    ? sanitizeRouteGuardInfo({
        required: true,
        autoRequiredReason: 'Manual trip guard flagged',
        assignmentMode: 'NONE',
        guardId: null,
        guardName: null,
        guardPhone: null,
        suppliedBy: null,
        supplierId: null,
        pickupPoint: stops[0]?.address ?? '',
        pickupTime: '',
        status: 'Required',
        boarded: false,
        chargeable: true,
      })
    : null;

  const payload = {
    id: tripId,
    rosterId: `manual_${input.date.replace(/[^0-9]/g, '')}`,
    routeId: tripId,
    routeCode,
    source: 'MANUAL' as const,
    clientId: input.clientId,
    siteId: input.siteId,
    shiftId: input.shiftId,
    date: input.date,
    direction: input.direction,
    shiftTime: '',
    nightShift: false,
    vehicleTypeId: input.vehicleTypeId,
    vehicleTypeName: input.vehicleTypeName || input.vehicleTypeId,
    vendorId: input.vendorId ?? null,
    subVendorId: input.subVendorId ?? null,
    vehicleId: isTaxi ? null : input.vehicle?.id ?? null,
    vehicleRegNo: isTaxi
      ? (input.taxiDetails!.cabRegNo ?? '').trim().toUpperCase() || null
      : input.vehicle?.regNo ?? null,
    driverId: isTaxi ? null : input.driver?.id ?? null,
    driverName: isTaxi
      ? (input.taxiDetails!.driverName ?? '').trim() || null
      : input.driver?.name ?? null,
    driverPhone: isTaxi
      ? (input.taxiDetails!.driverPhone ?? '').trim() || null
      : input.driver?.phone ?? null,
    escortNeeded: Boolean(input.guardRequired),
    escortVerified: false,
    guardId: null,
    guard: guardObj,
    taxiDetails: isTaxi ? input.taxiDetails ?? null : null,
    isClubbed: false,
    clubGroupId: null,
    originalZoneIds,
    stops,
    employeeIds: stops.map((s) => s.employeeDocId),
    totalKm: Math.max(0, Number(input.plannedKm) || 0),
    totalDurationMin: Math.max(0, Number(input.plannedDurationMin) || 0),
    actualKm: null,
    actualDurationMin: null,
    seatsUsed: stops.length,
    status,
    dispatchStatus,
    statusHistory: [
      {
        status,
        timestamp: nowIso,
        userId: actorUid,
        userName: currentUser.name || actorUid,
        remark: 'Manual ad-hoc trip created',
      },
    ],
    remarks: (input.remarks ?? '').trim() || null,
    otpEnabled: Boolean(input.otpEnabled),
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
    onTime: true,
    noShow: false,
    cancelled: false,
    controlledEditReason: null,
    ...buildCreateAuditFields(actorUid),
  };

  try {
    await setDoc(doc(db, 'trips', tripId), payload);
    await writeAuditLog({
      userId: actorUid,
      action: 'MANUAL_TRIP_CREATED',
      entity: 'trips',
      entityId: tripId,
      after: {
        routeCode,
        date: input.date,
        clientId: input.clientId,
        employeeCount: stops.length,
        status,
      },
    });
    return {
      ...payload,
      createdAt: null,
      updatedAt: null,
    } as TripRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `trips/${tripId}`);
  }
}

export interface ParsedTripImportRow {
  rowIndex: number;
  date: string;
  routeCode: string;
  clientId: string;
  clientName: string;
  siteId: string;
  siteName: string;
  shiftId: string;
  shiftName: string;
  direction: RosterDirection;
  vehicleTypeId: string;
  vehicleTypeName: string;
  vendorId: string | null;
  employees: EmployeeRecord[];
  plannedKm: number;
  plannedDurationMin: number;
  guardRequired: boolean;
  remarks: string;
  errors: string[];
}

export async function downloadTripImportTemplate(): Promise<void> {
  const XLSX = await import('xlsx');
  const sample = [
    {
      Date: new Date().toISOString().slice(0, 10),
      'Route Code': 'ADHOC-01',
      'Client Code': 'ACME',
      'Site Name': 'HQ Campus',
      Shift: 'Morning 09:00',
      Direction: 'PICKUP',
      'Vehicle Type': 'Sedan',
      'Vendor Code': '',
      'Employee IDs (comma separated)': 'EMP001,EMP002',
      'Planned Km': 18,
      'Planned Duration Min': 45,
      'Guard Required': 'No',
      Remarks: 'Ad-hoc client request',
    },
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sample);
  XLSX.utils.book_append_sheet(wb, ws, 'Trips Upload');
  XLSX.writeFile(wb, 'trips_upload_template.xlsx');
}

export async function parseTripImportExcel(params: {
  file: File;
  clients: ClientRecord[];
  sites: SiteRecord[];
  shifts: ShiftRecord[];
  vehicleTypes: VehicleTypeRecord[];
  vendors: VendorRecord[];
  employees: EmployeeRecord[];
}): Promise<ParsedTripImportRow[]> {
  const XLSX = await import('xlsx');
  const { file, clients, sites, shifts, vehicleTypes, vendors, employees } = params;
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });

  const clientByCodeOrName = new Map<string, ClientRecord>();
  clients.forEach((c) => {
    clientByCodeOrName.set(c.code.trim().toLowerCase(), c);
    clientByCodeOrName.set(c.name.trim().toLowerCase(), c);
  });
  const vtByName = new Map(vehicleTypes.map((v) => [v.name.trim().toLowerCase(), v]));
  const vendorByCodeOrName = new Map<string, VendorRecord>();
  vendors.forEach((v) => {
    vendorByCodeOrName.set(v.code.trim().toLowerCase(), v);
    vendorByCodeOrName.set((v.tradeName || v.legalName).trim().toLowerCase(), v);
  });

  return rawRows.map((row, idx) => {
    const errors: string[] = [];
    const dateRaw = String(row['Date'] ?? row['date'] ?? '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRaw)) {
      errors.push('Date must be YYYY-MM-DD');
    }

    const clientKey = String(row['Client Code'] ?? row['Client'] ?? row['client'] ?? '')
      .trim()
      .toLowerCase();
    const client = clientByCodeOrName.get(clientKey);
    if (!client) {
      errors.push(`Unknown client "${clientKey || 'empty'}"`);
    }

    const siteKey = String(row['Site Name'] ?? row['Site'] ?? '').trim().toLowerCase();
    const site = sites.find(
      (s) =>
        (!client || s.clientId === client.id) &&
        (s.name.trim().toLowerCase() === siteKey || s.id.trim().toLowerCase() === siteKey)
    );
    if (!site) {
      errors.push(`Unknown site "${siteKey || 'empty'}"`);
    }

    const shiftKey = String(row['Shift'] ?? row['shift'] ?? '').trim().toLowerCase();
    const shift = shifts.find(
      (sh) => (!client || sh.clientId === client.id) && sh.name.trim().toLowerCase() === shiftKey
    );
    if (!shift) {
      errors.push(`Unknown shift "${shiftKey || 'empty'}"`);
    }

    const dirRaw = String(row['Direction'] ?? 'PICKUP').trim().toUpperCase();
    const direction: RosterDirection = dirRaw === 'DROP' ? 'DROP' : 'PICKUP';

    const vtKey = String(row['Vehicle Type'] ?? '').trim().toLowerCase();
    const vt = vtByName.get(vtKey);
    if (!vt) {
      errors.push(`Unknown vehicle type "${vtKey || 'empty'}"`);
    }

    const vKey = String(row['Vendor Code'] ?? row['Vendor'] ?? '').trim().toLowerCase();
    const vendor = vKey ? vendorByCodeOrName.get(vKey) ?? null : null;
    if (vKey && !vendor) {
      errors.push(`Unknown vendor "${vKey}"`);
    }

    const empRaw = String(row['Employee IDs (comma separated)'] ?? row['Employee IDs'] ?? '');
    const empTokens = empRaw
      .split(/[,;\s]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const matchedEmps: EmployeeRecord[] = [];
    for (const tok of empTokens) {
      const found = employees.find(
        (e) => (!client || e.clientId === client.id) && e.employeeId.trim().toUpperCase() === tok
      );
      if (!found) {
        errors.push(`Unknown employee ID ${tok}`);
      } else {
        matchedEmps.push(found);
      }
    }

    const guardRaw = String(row['Guard Required'] ?? '').trim().toLowerCase();
    const guardRequired = ['yes', 'y', 'true', '1'].includes(guardRaw);

    return {
      rowIndex: idx + 2,
      date: dateRaw,
      routeCode: String(row['Route Code'] ?? '').trim() || `XLS-${idx + 1}`,
      clientId: client?.id ?? '',
      clientName: client?.name ?? clientKey,
      siteId: site?.id ?? '',
      siteName: site?.name ?? siteKey,
      shiftId: shift?.id ?? '',
      shiftName: shift?.name ?? shiftKey,
      direction,
      vehicleTypeId: vt?.id ?? '',
      vehicleTypeName: vt?.name ?? vtKey,
      vendorId: vendor?.id ?? null,
      employees: matchedEmps,
      plannedKm: Math.max(0, Number(row['Planned Km']) || 0),
      plannedDurationMin: Math.max(0, Number(row['Planned Duration Min']) || 0),
      guardRequired,
      remarks: String(row['Remarks'] ?? '').trim(),
      errors,
    };
  });
}

export async function bulkImportTripsFromParsedRows(params: {
  currentUser: UserRecord;
  rows: ParsedTripImportRow[];
  zonesById: Map<string, ZoneRecord>;
  configsMap: Map<string, RosterConfigRecord>;
}): Promise<{ createdCount: number }> {
  const { currentUser, rows, zonesById, configsMap } = params;
  const validRows = rows.filter((r) => r.errors.length === 0);
  if (validRows.length === 0) {
    throw new Error('No valid rows to import.');
  }
  let createdCount = 0;
  for (const row of validRows) {
    const cfg = configsMap.get(row.clientId);
    await createManualTrip({
      currentUser,
      input: {
        date: row.date,
        clientId: row.clientId,
        siteId: row.siteId,
        shiftId: row.shiftId,
        direction: row.direction,
        vehicleTypeId: row.vehicleTypeId,
        vehicleTypeName: row.vehicleTypeName,
        routeCode: row.routeCode,
        vendorId: row.vendorId,
        employees: row.employees,
        zonesById,
        plannedKm: row.plannedKm,
        plannedDurationMin: row.plannedDurationMin,
        guardRequired: row.guardRequired,
        otpEnabled: Boolean(cfg?.enableTripOtp),
        remarks: row.remarks,
      },
    });
    createdCount++;
  }
  return { createdCount };
}

export async function downloadTripClosureTemplate(trips: TripRecord[]): Promise<void> {
  const XLSX = await import('xlsx');
  const unlocked = trips.filter((t) => !t.rateLocked).slice(0, 50);
  const rows =
    unlocked.length > 0
      ? unlocked.map((t) => ({
          'Trip ID': t.id,
          'Route Code': t.routeCode ?? t.routeId,
          Date: t.date,
          'Actual Km': t.actualKm ?? t.totalKm ?? 0,
          'Actual Duration Min': t.actualDurationMin ?? t.totalDurationMin ?? 0,
          'Toll Amount': t.closure?.tollAmount ?? 0,
          'Parking Amount': t.closure?.parkingAmount ?? 0,
          'Waiting Minutes': t.closure?.waitingMinutes ?? 0,
          'Penalty Amount': t.closure?.penaltyAmount ?? 0,
          'Penalty Reason': t.closure?.penaltyReason ?? '',
          Notes: t.closure?.closureNotes ?? '',
        }))
      : [
          {
            'Trip ID': 'trp_example',
            'Route Code': 'R-01',
            Date: new Date().toISOString().slice(0, 10),
            'Actual Km': 22.5,
            'Actual Duration Min': 55,
            'Toll Amount': 80,
            'Parking Amount': 0,
            'Waiting Minutes': 10,
            'Penalty Amount': 0,
            'Penalty Reason': '',
            Notes: 'Completed smoothly',
          },
        ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Trip Closures');
  XLSX.writeFile(wb, 'trip_closure_upload_template.xlsx');
}

export async function bulkUploadTripClosuresFromExcel(params: {
  currentUser: UserRecord;
  file: File;
  trips: TripRecord[];
  rateCards: RateCardRecord[];
  shiftsById: Map<string, ShiftRecord>;
  configsMap: Map<string, RosterConfigRecord>;
}): Promise<{ updated: number; autoApproved: number; skippedLocked: number; notFound: number }> {
  const XLSX = await import('xlsx');
  const { currentUser, file, trips, rateCards, shiftsById, configsMap } = params;
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });

  const tripById = new Map(trips.map((t) => [t.id, t]));
  const tripByRouteDate = new Map(
    trips.map((t) => [`${(t.routeCode ?? t.routeId).toUpperCase()}|${t.date}`, t])
  );

  let updated = 0;
  let autoApproved = 0;
  let skippedLocked = 0;
  let notFound = 0;

  for (const row of rawRows) {
    const idVal = String(row['Trip ID'] ?? row['tripId'] ?? '').trim();
    const rcVal = String(row['Route Code'] ?? row['routeCode'] ?? '').trim().toUpperCase();
    const dtVal = String(row['Date'] ?? row['date'] ?? '').trim().slice(0, 10);

    const trip = tripById.get(idVal) ?? tripByRouteDate.get(`${rcVal}|${dtVal}`);
    if (!trip) {
      notFound++;
      continue;
    }
    if (trip.rateLocked) {
      skippedLocked++;
      continue;
    }

    const cfg = configsMap.get(trip.clientId);
    const guardRules = { ...DEFAULT_GUARD_RULES, ...(cfg?.guardRules ?? {}) };
    const requireApproval = cfg ? cfg.requireTripClosureApproval !== false : true;
    const shift = shiftsById.get(trip.shiftId) ?? null;

    const res = await submitTripClosure({
      currentUser,
      trip,
      closureInput: {
        actualKm: Math.max(0, Number(row['Actual Km']) || 0),
        actualDurationMin: Math.max(0, Number(row['Actual Duration Min']) || 0),
        tollAmount: Math.max(0, Number(row['Toll Amount']) || 0),
        parkingAmount: Math.max(0, Number(row['Parking Amount']) || 0),
        waitingMinutes: Math.max(0, Number(row['Waiting Minutes']) || 0),
        penaltyAmount: Math.max(0, Number(row['Penalty Amount']) || 0),
        penaltyReason: String(row['Penalty Reason'] ?? '').trim(),
        closureNotes: String(row['Notes'] ?? '').trim(),
      },
      rateCards,
      shift,
      guardRules,
      requireApproval,
      billDeadKmPerRateCard: Boolean(cfg?.billDeadKmPerRateCard),
    });

    updated++;
    if (res.autoApproved) autoApproved++;
  }

  return { updated, autoApproved, skippedLocked, notFound };
}
