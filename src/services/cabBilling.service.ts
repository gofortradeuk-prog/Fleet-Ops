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
import { db } from '../config/firebase';
import {
  buildCreateAuditFields,
  buildUpdateAuditFields,
  writeAuditLog,
} from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import type { UserRecord } from '../types/auth';
import type {
  BillingMonthLockRecord,
  CabMonthlyStatementRecord,
} from '../types/billing';
import type { DriverDutyLogRecord } from '../types/fleet';
import type { RosterRecord, TripBillingOverride, TripRecord } from '../types/roster';
import type { CabDeductionRecord } from '../types/taxi';

export async function listScopedBillingMonthLocks(
  currentUser: UserRecord
): Promise<BillingMonthLockRecord[]> {
  if (currentUser.orgType === 'client') return [];
  try {
    const q =
      currentUser.orgType === 'platform'
        ? query(collection(db, 'billingMonthLocks'), where('isDeleted', '==', false), limit(120))
        : query(
            collection(db, 'billingMonthLocks'),
            where('scopeKey', '==', currentUser.orgId),
            limit(120)
          );
    const snap = await getDocs(q);
    const all = snap.docs
      .map((d) => d.data() as BillingMonthLockRecord)
      .filter((l) => !l.isDeleted);
    return all.sort((a, b) => b.billingMonth.localeCompare(a.billingMonth));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'billingMonthLocks');
  }
}

export async function listScopedRostersForBilling(
  currentUser: UserRecord
): Promise<RosterRecord[]> {
  try {
    const q =
      currentUser.orgType === 'platform'
        ? query(collection(db, 'rosters'), where('isDeleted', '==', false), limit(250))
        : currentUser.orgType === 'client'
        ? query(collection(db, 'rosters'), where('clientId', '==', currentUser.orgId), limit(150))
        : query(collection(db, 'rosters'), where('isDeleted', '==', false), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as RosterRecord)
      .filter((r) => !r.isDeleted);
  } catch (err) {
    console.warn('listScopedRostersForBilling fallback:', err);
    return [];
  }
}

export async function listScopedDriverDutyLogsForMonth(
  currentUser: UserRecord,
  billingMonth: string
): Promise<DriverDutyLogRecord[]> {
  if (currentUser.orgType === 'client') return [];
  try {
    let rows: DriverDutyLogRecord[] = [];
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'driverDutyLogs'), where('isDeleted', '==', false), limit(500))
      );
      rows = snap.docs.map((d) => d.data() as DriverDutyLogRecord);
    } else if (currentUser.orgType === 'subvendor') {
      const snap = await getDocs(
        query(
          collection(db, 'driverDutyLogs'),
          where('ownerVendorId', '==', currentUser.orgId),
          limit(300)
        )
      );
      rows = snap.docs.map((d) => d.data() as DriverDutyLogRecord);
    } else {
      // Vendor sees both directly owned vehicles and child sub-vendor vehicles
      const [ownSnap, childSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'driverDutyLogs'),
            where('ownerVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
        getDocs(
          query(
            collection(db, 'driverDutyLogs'),
            where('parentVendorId', '==', currentUser.orgId),
            limit(300)
          )
        ),
      ]);
      const seen = new Map<string, DriverDutyLogRecord>();
      for (const d of [...ownSnap.docs, ...childSnap.docs]) {
        const rec = d.data() as DriverDutyLogRecord;
        if (!rec.isDeleted) seen.set(rec.id, rec);
      }
      rows = Array.from(seen.values());
    }

    return rows.filter(
      (r) => !r.isDeleted && (r.dutyDate || '').slice(0, 7) === billingMonth
    );
  } catch (err) {
    console.warn('listScopedDriverDutyLogsForMonth warning:', err);
    return [];
  }
}

export type CabReconciliationAction =
  | 'APPROVE_GPS'
  | 'APPROVE_UNAUTHORIZED'
  | 'REJECT_UNAUTHORIZED'
  | 'MARK_CANCELLED_AFTER_DISPATCH'
  | 'CHOOSE_TAXI_DEDUCTION'
  | 'CHOOSE_NO_SHOW_PENALTY';

export async function approveOrRejectTripReconciliation(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  action: CabReconciliationAction;
  reason: string;
  cancellationCharge?: number | null;
}): Promise<TripBillingOverride> {
  const { currentUser, trip, action, reason, cancellationCharge } = params;
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 3) {
    throw new Error('Please enter a clear audit reason (minimum 3 characters).');
  }

  const actorUid = currentUser.uid ?? currentUser.email;
  const actorName = currentUser.name || currentUser.email || actorUid;
  const nowIso = new Date().toISOString();

  const existingOverride = trip.billingOverride ?? {};
  const nextOverride: TripBillingOverride = {
    ...existingOverride,
    reason: trimmedReason.slice(0, 240),
    actorUid,
    actorName,
    timestamp: nowIso,
  };

  const tripUpdate: Record<string, unknown> = {
    billingOverride: nextOverride,
    ...buildUpdateAuditFields(actorUid),
  };

  if (action === 'APPROVE_GPS') {
    nextOverride.gpsManualApproved = true;
    tripUpdate.gpsApprovalRequired = false;
    tripUpdate.gpsApprovalReason = trimmedReason.slice(0, 240);
  } else if (action === 'APPROVE_UNAUTHORIZED') {
    nextOverride.unauthorizedDecision = 'APPROVED';
  } else if (action === 'REJECT_UNAUTHORIZED') {
    nextOverride.unauthorizedDecision = 'REJECTED';
  } else if (action === 'MARK_CANCELLED_AFTER_DISPATCH') {
    nextOverride.cancelledAfterDispatch = true;
    nextOverride.cancellationCharge =
      cancellationCharge != null ? Math.max(0, Number(cancellationCharge) || 0) : null;
  } else if (action === 'CHOOSE_TAXI_DEDUCTION') {
    nextOverride.penaltyResolution = 'TAXI_DEDUCTION';
  } else if (action === 'CHOOSE_NO_SHOW_PENALTY') {
    nextOverride.penaltyResolution = 'NO_SHOW_PENALTY';
  }

  try {
    await updateDoc(doc(db, 'trips', trip.id), tripUpdate);
    await writeAuditLog({
      userId: actorUid,
      action: `CAB_RECON_${action}`,
      entity: 'trips',
      entityId: trip.id,
      before: { ...existingOverride },
      after: { ...nextOverride },
    });
    return nextOverride;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

export async function lockBillingMonth(params: {
  currentUser: UserRecord;
  billingMonth: string;
  scopeKey: string; // 'ALL' or partyId
  scopeName: string;
  statements: CabMonthlyStatementRecord[];
  deductionsToApply: CabDeductionRecord[];
  remarks?: string;
}): Promise<BillingMonthLockRecord> {
  const {
    currentUser,
    billingMonth,
    scopeKey,
    scopeName,
    statements,
    deductionsToApply,
    remarks,
  } = params;

  const actorUid = currentUser.uid ?? currentUser.email;
  const actorName = currentUser.name || currentUser.email || actorUid;
  const nowIso = new Date().toISOString();
  const cleanScope = scopeKey.replace(/[^a-zA-Z0-9_-]/g, '_') || 'ALL';
  const lockId = `${billingMonth}__${cleanScope}`;

  const billableTripCount = statements.reduce((s, c) => s + c.totalTrips, 0);
  const netPayableTotal = Math.round(
    statements.reduce((s, c) => s + c.netPayable, 0) * 100
  ) / 100;

  const eligibleDeductions = deductionsToApply.filter(
    (d) =>
      !d.isDeleted &&
      d.billingMonth === billingMonth &&
      d.status === 'Approved' &&
      (scopeKey === 'ALL' ||
        d.ownerPartyId === scopeKey ||
        d.parentVendorId === scopeKey ||
        d.vendorId === scopeKey ||
        d.subVendorId === scopeKey)
  );

  const lockPayload: Omit<BillingMonthLockRecord, 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy' | 'isActive' | 'isDeleted'> = {
    id: lockId,
    billingMonth,
    scopeKey,
    scopeName: scopeName.slice(0, 120),
    locked: true,
    lockedAt: nowIso,
    lockedBy: actorUid,
    lockedByName: actorName,
    cabCount: statements.length,
    billableTripCount,
    netPayableTotal,
    appliedDeductionsCount: eligibleDeductions.length,
    remarks: remarks?.trim() ? remarks.trim().slice(0, 240) : null,
  };

  try {
    await setDoc(doc(db, 'billingMonthLocks', lockId), {
      ...lockPayload,
      ...buildCreateAuditFields(actorUid),
    });

    // Apply approved deductions
    for (let i = 0; i < eligibleDeductions.length; i += 350) {
      const chunk = eligibleDeductions.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const ded of chunk) {
        batch.update(doc(db, 'cabDeductions', ded.id), {
          status: 'Applied',
          appliedInvoiceId: lockId,
          appliedAt: nowIso,
          ...buildUpdateAuditFields(actorUid),
        });
      }
      await batch.commit();
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'BILLING_MONTH_LOCKED',
      entity: 'billingMonthLocks',
      entityId: lockId,
      after: {
        billingMonth,
        scopeKey,
        cabCount: statements.length,
        billableTripCount,
        netPayableTotal,
        appliedDeductionsCount: eligibleDeductions.length,
      },
    });

    return {
      ...lockPayload,
      isActive: true,
      isDeleted: false,
      createdBy: actorUid,
      updatedBy: actorUid,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `billingMonthLocks/${lockId}`);
  }
}
