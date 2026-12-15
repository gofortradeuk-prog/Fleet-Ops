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
import type { UserRecord } from '../types/auth';
import {
  DEFAULT_GUARD_RULES,
  type AlertRecord,
  type GuardRecord,
  type GuardRulesConfig,
  type RouteGuardAssignmentMode,
  type RouteGuardInfo,
} from '../types/guard';
import type { RosterConfigRecord, TripRecord, TripStatus } from '../types/roster';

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
        if (filters?.status && filters.status !== 'ALL' && t.status !== filters.status) {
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
          guardRules: {
            ...DEFAULT_GUARD_RULES,
            ...(cfg.guardRules ?? {}),
          },
        });
      }
    } else if (clientIds && clientIds.length > 0) {
      // Vendor/sub-vendor may not have rosterConfigs read permission on all docs; fetch safely per client
      await Promise.all(
        Array.from(new Set(clientIds)).map(async (cid) => {
          try {
            const snap = await getDoc(doc(db, 'rosterConfigs', cid));
            if (snap.exists()) {
              const cfg = snap.data() as RosterConfigRecord;
              map.set(cfg.clientId, {
                ...buildDefaultRosterConfig(cfg.clientId),
                ...cfg,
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
    // Non-blocking: callers fall back to DEFAULT_GUARD_RULES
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

  if (required && !boarded) {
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

      await updateDoc(doc(db, 'trips', trip.id), {
        guard: nextGuard,
        escortNeeded: true,
        escortVerified: false,
        status: 'In Progress',
        dispatchStatus: 'ACTIVE',
        startedAt: nowIso,
        startedBy: currentUser.name || actorUid,
        actualStartTime: nowTime,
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
          boarded: true,
          boardedAt: nowIso,
          status: 'Boarded',
          notBoardedReason: null,
        })
      : sanitizeRouteGuardInfo({
          ...existingGuard,
          required: false,
          boarded: false,
          status: 'Not Required',
        });

    await updateDoc(doc(db, 'trips', trip.id), {
      guard: nextGuard,
      escortNeeded: required,
      escortVerified: required ? true : false,
      status: 'In Progress',
      dispatchStatus: 'ACTIVE',
      startedAt: nowIso,
      startedBy: currentUser.name || actorUid,
      actualStartTime: nowTime,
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
        guardBoarded: required ? true : false,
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

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      guard: nextGuard,
      escortNeeded: true,
      escortVerified: false,
      status: 'In Progress',
      dispatchStatus: 'ACTIVE',
      startedAt: trip.startedAt ?? nowIso,
      startedBy: trip.startedBy ?? (currentUser.name || actorUid),
      actualStartTime: trip.actualStartTime ?? nowTime,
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
  trip: TripRecord;
}): Promise<void> {
  const { actorUid, trip } = params;
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      status: 'Completed',
      dispatchStatus: 'COMPLETED',
      completedAt: nowIso,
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
