import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { db, storage } from '../config/firebase';
import {
  buildCreateAuditFields,
  buildUpdateAuditFields,
  writeAuditLog,
} from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { getRate } from '../lib/rateResolver';
import { buildDefaultRosterConfig } from '../lib/rosterEngine';
import { prepareMessagesForTrips } from './messaging.service';
import type { UserRecord, VendorRecord } from '../types/auth';
import type { CabStatusRecord } from '../types/fleet';
import type { RateCardRecord } from '../types/rateCard';
import type {
  RosterConfigRecord,
  TripRecord,
  TripStatusHistoryEntry,
  TripTaxiDeployment,
} from '../types/roster';
import type {
  CabDeductionRecord,
  CabDeductionStatus,
  CabStatementDeductionLine,
  CabStatementSummary,
  CabStatementTripLine,
  OriginalTripPayableMode,
  RepeatOffenceEntry,
  TaxiDeploymentRecord,
  TaxiReasonCode,
  TaxiSupplierRecord,
} from '../types/taxi';
import { createOrGetTripShareLink } from './tracking.service';

export const TAXI_REASONS: Array<{
  code: TaxiReasonCode;
  label: string;
  requiresDelayMinutes: boolean;
}> = [
  { code: 'CAB_DENIED', label: 'Cab denied', requiresDelayMinutes: false },
  { code: 'DRIVER_DENIED', label: 'Driver denied', requiresDelayMinutes: false },
  { code: 'DRIVER_LATE_PICKUP', label: 'Driver late for pickup', requiresDelayMinutes: true },
  { code: 'DRIVER_LATE_DROP', label: 'Driver late for drop', requiresDelayMinutes: true },
  { code: 'BREAKDOWN_VEHICLE_ISSUE', label: 'Breakdown / vehicle issue', requiresDelayMinutes: false },
  { code: 'DRIVER_NO_SHOW', label: 'Driver no-show', requiresDelayMinutes: false },
  { code: 'OTHER', label: 'Other', requiresDelayMinutes: false },
];

export const TAXI_REASON_LABELS: Record<TaxiReasonCode, string> = TAXI_REASONS.reduce(
  (acc, r) => {
    acc[r.code] = r.label;
    return acc;
  },
  {} as Record<TaxiReasonCode, string>
);

export const DEFAULT_PAYABLE_BY_REASON: Record<TaxiReasonCode, OriginalTripPayableMode> = {
  CAB_DENIED: 'NOT_PAYABLE',
  DRIVER_DENIED: 'NOT_PAYABLE',
  DRIVER_LATE_PICKUP: 'NOT_PAYABLE',
  DRIVER_LATE_DROP: 'PARTIAL',
  BREAKDOWN_VEHICLE_ISSUE: 'NOT_PAYABLE',
  DRIVER_NO_SHOW: 'NOT_PAYABLE',
  OTHER: 'NOT_PAYABLE',
};

function makeTaxiDocId(prefix: string, seed = 'tx'): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 28);
  return `${prefix}_${clean || 'item'}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

function appendTaxiHistory(
  existing: TripStatusHistoryEntry[] | undefined,
  status: TripRecord['status'],
  userId: string,
  userName: string,
  remark: string
): TripStatusHistoryEntry[] {
  const prev = Array.isArray(existing) ? existing : [];
  return [
    ...prev,
    {
      status,
      timestamp: new Date().toISOString(),
      userId,
      userName: (userName || userId).slice(0, 80),
      remark: remark.slice(0, 240),
    },
  ].slice(-50);
}

// ---------------------------------------------------------------------------
// TAXI SUPPLIER MASTER
// ---------------------------------------------------------------------------
export async function listTaxiSuppliers(): Promise<TaxiSupplierRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'taxiSuppliers'), where('isDeleted', '==', false), limit(200))
    );
    return snap.docs
      .map((d) => d.data() as TaxiSupplierRecord)
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'taxiSuppliers');
  }
}

export async function createTaxiSupplier(
  actorUid: string,
  input: {
    name: string;
    contactPerson: string;
    phone: string;
    email?: string;
    defaultBaseRate?: number | null;
    notes?: string;
  }
): Promise<TaxiSupplierRecord> {
  const name = input.name.trim();
  const phone = input.phone.trim();
  if (name.length < 2) throw new Error('Supplier name is required.');
  if (phone.length < 7) throw new Error('Supplier phone is required.');

  const id = makeTaxiDocId('tsup', name);
  const payload = {
    id,
    name: name.slice(0, 120),
    contactPerson: (input.contactPerson || name).trim().slice(0, 100),
    phone: phone.slice(0, 24),
    email: input.email?.trim() ? input.email.trim().slice(0, 140) : null,
    defaultBaseRate:
      input.defaultBaseRate != null && Number.isFinite(Number(input.defaultBaseRate))
        ? Math.max(0, Number(input.defaultBaseRate))
        : null,
    notes: input.notes?.trim() ? input.notes.trim().slice(0, 280) : null,
    status: 'active' as const,
    ...buildCreateAuditFields(actorUid),
  };

  try {
    await setDoc(doc(db, 'taxiSuppliers', id), payload);
    await writeAuditLog({
      userId: actorUid,
      action: 'TAXI_SUPPLIER_CREATED',
      entity: 'taxiSuppliers',
      entityId: id,
      after: { name: payload.name, phone: payload.phone },
    });
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `taxiSuppliers/${id}`);
  }
}

// ---------------------------------------------------------------------------
// EVIDENCE UPLOAD
// ---------------------------------------------------------------------------
export async function uploadTaxiEvidenceFile(
  tripId: string,
  file: File
): Promise<{ fileUrl: string; fileName: string }> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `taxi_evidence/${tripId}/${Date.now()}_${safeName}`;
  const sRef = storageRef(storage, path);
  await uploadBytes(sRef, file);
  const fileUrl = await getDownloadURL(sRef);
  return { fileUrl, fileName: file.name };
}

// ---------------------------------------------------------------------------
// SHARE MESSAGES (TAXI DRIVER & EMPLOYEES — NO window.open / alert)
// ---------------------------------------------------------------------------
export function buildTaxiDriverShareText(params: {
  trips: TripRecord[];
  taxiRegNo: string;
  taxiDriverName: string;
  siteName?: string;
  trackingUrl?: string | null;
}): string {
  const primary = params.trips[0];
  if (!primary) return '';
  const stopsText = primary.stops
    .map(
      (s) =>
        `#${s.sequence} ${s.employeeName} (${s.phone || 'No phone'}) @ ${s.plannedTime} - ${
          s.address || s.zoneName
        }`
    )
    .join('\n');

  const lines = [
    `FleetOps Replacement Taxi Dispatch`,
    `Trip(s): ${params.trips.map((t) => t.routeCode || t.routeId).join(', ')}`,
    `Date: ${primary.date} | Shift: ${primary.shiftTime || primary.shiftId} | ${primary.direction}`,
    `Site: ${params.siteName || primary.siteId}`,
    `Taxi Cab: ${params.taxiRegNo} (${params.taxiDriverName})`,
    `Stops (${primary.stops.length}):`,
    stopsText,
  ];
  if (params.trackingUrl) {
    lines.push(`Live Share Link: ${params.trackingUrl}`);
  }
  return lines.join('\n');
}

export function buildTaxiDriverWhatsAppUrl(params: {
  trips: TripRecord[];
  taxiRegNo: string;
  taxiDriverName: string;
  taxiDriverPhone: string;
  siteName?: string;
  trackingUrl?: string | null;
}): string {
  const digits = params.taxiDriverPhone.replace(/[^0-9]/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits;
  const text = buildTaxiDriverShareText(params);
  if (!phone) {
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

export function buildTaxiDriverSmsUrl(params: {
  trips: TripRecord[];
  taxiRegNo: string;
  taxiDriverName: string;
  taxiDriverPhone: string;
  siteName?: string;
  trackingUrl?: string | null;
}): string {
  const digits = params.taxiDriverPhone.replace(/[^0-9+]/g, '');
  const text = buildTaxiDriverShareText(params);
  return `sms:${digits}?body=${encodeURIComponent(text)}`;
}

export interface EmployeeTaxiUpdateMessage {
  employeeDocId: string;
  employeeName: string;
  phone: string;
  plannedTime: string;
  routeCode: string;
  message: string;
  whatsappUrl: string;
  smsUrl: string;
}

export function buildEmployeeTaxiUpdateMessages(params: {
  trips: TripRecord[];
  taxiRegNo: string;
  taxiDriverName: string;
  taxiDriverPhone: string;
  etaText?: string;
}): EmployeeTaxiUpdateMessage[] {
  const etaNote = params.etaText?.trim() || 'on schedule';
  const rows: EmployeeTaxiUpdateMessage[] = [];
  for (const trip of params.trips) {
    const routeCode = trip.routeCode || trip.routeId;
    for (const stop of trip.stops) {
      const msg = [
        `Updated cab details for your ${trip.direction} trip (${routeCode}, ${trip.date}):`,
        `Replacement Taxi: ${params.taxiRegNo}`,
        `Driver: ${params.taxiDriverName} (${params.taxiDriverPhone})`,
        `Scheduled Stop #${stop.sequence} (${stop.plannedTime}): ${etaNote}.`,
      ].join(' ');
      const digits = (stop.phone || '').replace(/[^0-9]/g, '');
      const waPhone = digits.length === 10 ? `91${digits}` : digits;
      rows.push({
        employeeDocId: stop.employeeDocId,
        employeeName: stop.employeeName,
        phone: stop.phone || '',
        plannedTime: stop.plannedTime,
        routeCode,
        message: msg,
        whatsappUrl: waPhone
          ? `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`
          : `https://wa.me/?text=${encodeURIComponent(msg)}`,
        smsUrl: `sms:${(stop.phone || '').replace(/[^0-9+]/g, '')}?body=${encodeURIComponent(msg)}`,
      });
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// NOTIFICATION HELPER (VENDOR / SUB-VENDOR + ADMINS)
// ---------------------------------------------------------------------------
async function notifyStakeholdersForTaxiDeployment(params: {
  actorUid: string;
  vendorId: string | null;
  subVendorId: string | null;
  message: string;
  link: string;
}): Promise<void> {
  const { actorUid, vendorId, subVendorId, message, link } = params;
  const targetUserUids = new Set<string>();

  try {
    const adminSnap = await getDocs(
      query(collection(db, 'users'), where('orgType', '==', 'platform'), limit(40))
    );
    adminSnap.docs.forEach((d) => {
      const u = d.data() as UserRecord;
      if (
        !u.isDeleted &&
        u.status === 'active' &&
        u.uid &&
        (u.role === 'SUPER_ADMIN' ||
          u.role === 'ADMIN' ||
          u.role === 'BILLING_MANAGER' ||
          u.role === 'SUPERVISOR_DISPATCHER')
      ) {
        targetUserUids.add(u.uid);
      }
    });

    if (vendorId) {
      const vSnap = await getDocs(
        query(
          collection(db, 'users'),
          where('orgType', '==', 'vendor'),
          where('orgId', '==', vendorId),
          limit(25)
        )
      );
      vSnap.docs.forEach((d) => {
        const u = d.data() as UserRecord;
        if (!u.isDeleted && u.status === 'active' && u.uid) targetUserUids.add(u.uid);
      });
    }

    if (subVendorId) {
      const sSnap = await getDocs(
        query(
          collection(db, 'users'),
          where('orgType', '==', 'subvendor'),
          where('orgId', '==', subVendorId),
          limit(25)
        )
      );
      sSnap.docs.forEach((d) => {
        const u = d.data() as UserRecord;
        if (!u.isDeleted && u.status === 'active' && u.uid) targetUserUids.add(u.uid);
      });
    }

    await Promise.all(
      Array.from(targetUserUids).map(async (uid) => {
        const nid = makeTaxiDocId('notif', 'taxi');
        await setDoc(doc(db, 'notifications', nid), {
          id: nid,
          userId: uid,
          type: 'TAXI_DEPLOYED',
          message: message.slice(0, 290),
          read: false,
          link,
          ...buildCreateAuditFields(actorUid),
        });
      })
    );
  } catch {
    // Non-blocking notification fan-out
  }
}

// ---------------------------------------------------------------------------
// DEPLOY TAXI REPLACEMENT & CREATE CAB DEDUCTION
// ---------------------------------------------------------------------------
export interface DeployTaxiInput {
  currentUser: UserRecord;
  trips: TripRecord[];
  reason: TaxiReasonCode;
  delayMinutes?: number | null;
  supplierId: string;
  supplierName: string;
  taxiRegNo: string;
  taxiDriverName: string;
  taxiDriverPhone: string;
  taxiVehicleTypeId: string;
  taxiVehicleTypeName: string;
  taxiAmount: number;
  deductionAmount: number;
  deductionDiffRemark?: string;
  remarks: string;
  originalTripPayableMode: OriginalTripPayableMode;
  originalTripPayableAmount?: number | null;
  evidenceUrl?: string | null;
  evidenceFileName?: string | null;
  generateTrackingLink?: boolean;
  siteName?: string;
  triggerAlertId?: string | null;
  config?: RosterConfigRecord | null;
}

export async function deployTaxiReplacement(
  input: DeployTaxiInput
): Promise<{
  deployment: TaxiDeploymentRecord;
  deduction: CabDeductionRecord;
  trackingUrl: string | null;
}> {
  const { currentUser, trips } = input;
  if (!trips.length) {
    throw new Error('Select at least one trip to deploy a taxi.');
  }
  const primary = trips[0];
  if (trips.some((t) => t.rateLocked)) {
    throw new Error('Cannot deploy taxi on a rate-locked trip.');
  }

  const taxiRegClean = input.taxiRegNo.trim().toUpperCase();
  const taxiDriverClean = input.taxiDriverName.trim();
  const taxiPhoneClean = input.taxiDriverPhone.trim();
  const remarksClean = input.remarks.trim();

  if (taxiRegClean.length < 3) throw new Error('Enter the replacement taxi registration number.');
  if (taxiDriverClean.length < 2) throw new Error('Enter the taxi driver name.');
  if (taxiPhoneClean.length < 7) throw new Error('Enter the taxi driver phone number.');
  if (!(Number(input.taxiAmount) > 0)) throw new Error('Taxi amount must be greater than ₹0.');
  if (Number(input.deductionAmount) < 0) throw new Error('Deduction amount cannot be negative.');
  if (
    Math.abs(Number(input.deductionAmount) - Number(input.taxiAmount)) > 0.01 &&
    (input.deductionDiffRemark ?? '').trim().length < 4
  ) {
    throw new Error('Enter a remark explaining why Deduction Amount differs from Taxi Amount.');
  }
  if (remarksClean.length < 10) {
    throw new Error('Remarks must be at least 10 characters explaining the replacement.');
  }

  const reasonObj = TAXI_REASONS.find((r) => r.code === input.reason);
  if (reasonObj?.requiresDelayMinutes && !(Number(input.delayMinutes) > 0)) {
    throw new Error('Enter the delay in minutes for late pickup/drop.');
  }
  if (
    input.originalTripPayableMode === 'PARTIAL' &&
    !(Number(input.originalTripPayableAmount) >= 0)
  ) {
    throw new Error('Enter a valid partial payable amount for the original trip.');
  }

  const actorUid = currentUser.uid ?? currentUser.email;
  const actorName = currentUser.name || actorUid;
  const nowIso = new Date().toISOString();

  const effectiveConfig = input.config ?? {
    ...buildDefaultRosterConfig(primary.clientId),
    isActive: true,
    isDeleted: false,
    createdBy: actorUid,
    updatedBy: actorUid,
    createdAt: null,
    updatedAt: null,
  };
  const autoApproveLimit = Number(effectiveConfig.taxiAutoApproveLimit ?? 2000);
  const cleanTaxiAmount = Number(Number(input.taxiAmount).toFixed(2));
  const cleanDeductionAmount = Number(Number(input.deductionAmount).toFixed(2));
  const autoApproved = cleanDeductionAmount <= autoApproveLimit;

  const originalVehicleId = primary.originalVehicleId ?? primary.vehicleId ?? null;
  const originalVehicleRegNo = primary.originalVehicleRegNo ?? primary.vehicleRegNo ?? null;
  const originalDriverId = primary.originalDriverId ?? primary.driverId ?? null;
  const originalDriverName = primary.originalDriverName ?? primary.driverName ?? null;
  const originalVendorId = primary.originalVendorId ?? primary.vendorId ?? null;
  const originalSubVendorId = primary.originalSubVendorId ?? primary.subVendorId ?? null;

  const ownerPartyId = originalSubVendorId || originalVendorId || 'platform';
  const ownerPartyLevel: 'vendor' | 'subvendor' | 'platform' = originalSubVendorId
    ? 'subvendor'
    : originalVendorId
    ? 'vendor'
    : 'platform';
  const parentVendorId = originalSubVendorId ? originalVendorId : null;

  const deploymentId = makeTaxiDocId('tdep', primary.routeCode || primary.id);
  const deductionId = makeTaxiDocId('ded', originalVehicleRegNo || primary.id);

  // Zero-PII tracking link if requested
  let trackingToken: string | null = null;
  let trackingUrl: string | null = null;
  if (input.generateTrackingLink) {
    try {
      const linkRec = await createOrGetTripShareLink({
        currentUser,
        trip: {
          ...primary,
          vehicleRegNo: taxiRegClean,
          driverName: taxiDriverClean,
          driverId: null,
        },
        siteName: input.siteName || 'Office Site',
      });
      trackingToken = linkRec.token;
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      trackingUrl = `${origin}/track/${linkRec.token}`;
    } catch {
      // Non-blocking if share link creation fails
    }
  }

  const allEmployeeNames = Array.from(
    new Set(trips.flatMap((t) => t.stops.map((s) => s.employeeName)))
  );
  const routeCodes = trips.map((t) => t.routeCode || t.routeId);
  const reasonLabel = TAXI_REASON_LABELS[input.reason] || input.reason;
  const billingMonth = primary.date.slice(0, 7);

  const taxiDetailsPayload: TripTaxiDeployment = {
    isExternalTaxi: true,
    taxiDeploymentId: deploymentId,
    supplierId: input.supplierId || null,
    supplierName: input.supplierName.trim().slice(0, 120),
    cabRegNo: taxiRegClean,
    driverName: taxiDriverClean.slice(0, 120),
    driverPhone: taxiPhoneClean.slice(0, 24),
    vehicleTypeId: input.taxiVehicleTypeId || null,
    vehicleTypeName: input.taxiVehicleTypeName || null,
    reason: input.reason,
    delayMinutes: reasonObj?.requiresDelayMinutes ? Number(input.delayMinutes) || 0 : null,
    fixedAmount: cleanTaxiAmount,
    deductionAmount: cleanDeductionAmount,
    deductionId,
    originalTripPayableMode: input.originalTripPayableMode,
    originalTripPayableAmount:
      input.originalTripPayableMode === 'PARTIAL'
        ? Number(input.originalTripPayableAmount ?? 0)
        : input.originalTripPayableMode === 'NOT_PAYABLE'
        ? 0
        : null,
    shareToken: trackingToken,
    trackingUrl,
    evidenceUrl: input.evidenceUrl ?? null,
    deployedAt: nowIso,
    deployedBy: actorName,
    gpsExempt: true,
    notes: remarksClean.slice(0, 400),
  };

  try {
    // 1. Update each affected trip to 'Taxi Deployed' & free original cab assignment
    for (const t of trips) {
      const origVehId = t.originalVehicleId ?? t.vehicleId ?? null;
      const origVehReg = t.originalVehicleRegNo ?? t.vehicleRegNo ?? null;
      const origDrvId = t.originalDriverId ?? t.driverId ?? null;
      const origDrvName = t.originalDriverName ?? t.driverName ?? null;
      const origVenId = t.originalVendorId ?? t.vendorId ?? null;
      const origSubId = t.originalSubVendorId ?? t.subVendorId ?? null;

      await updateDoc(doc(db, 'trips', t.id), {
        status: 'Taxi Deployed',
        dispatchStatus: 'ACTIVE',
        originalVehicleId: origVehId,
        originalVehicleRegNo: origVehReg,
        originalDriverId: origDrvId,
        originalDriverName: origDrvName,
        originalVendorId: origVenId,
        originalSubVendorId: origSubId,
        vehicleId: null,
        vehicleRegNo: taxiRegClean,
        driverId: null,
        driverName: taxiDriverClean,
        driverPhone: taxiPhoneClean,
        taxiDetails: taxiDetailsPayload,
        reassignedToTaxiAt: nowIso,
        gpsExempt: true,
        gpsStatus: 'GPS_NOT_AVAILABLE',
        originalTripPayableMode: input.originalTripPayableMode,
        originalTripPayableAmount:
          input.originalTripPayableMode === 'PARTIAL'
            ? Number(input.originalTripPayableAmount ?? 0)
            : input.originalTripPayableMode === 'NOT_PAYABLE'
            ? 0
            : null,
        remarks: `[TAXI DEPLOYED: ${reasonLabel}] ${remarksClean}`.slice(0, 400),
        statusHistory: appendTaxiHistory(
          t.statusHistory,
          'Taxi Deployed',
          actorUid,
          actorName,
          `Taxi ${taxiRegClean} (${input.supplierName}) deployed (${reasonLabel}) against ${
            origVehReg || 'Unassigned Cab'
          }. Deduction: ₹${cleanDeductionAmount}.`
        ),
        ...buildUpdateAuditFields(actorUid),
      });
    }

    // 2. Release original cab in cabStatus/{originalVehicleId} to FREE ONLY if currently on-duty
    if (originalVehicleId) {
      try {
        const cabRef = doc(db, 'cabStatus', originalVehicleId);
        const cabSnap = await getDoc(cabRef);
        if (cabSnap.exists()) {
          const cabData = cabSnap.data() as CabStatusRecord;
          const isTripOnThisCab = trips.some((t) => cabData.tripId === t.id);
          if (cabData.status !== 'OFF_DUTY') {
            await updateDoc(cabRef, {
              status: 'FREE',
              tripId: isTripOnThisCab ? null : cabData.tripId ?? null,
              tripCode: isTripOnThisCab ? null : cabData.tripCode ?? null,
              freeSince: nowIso,
              freeSinceMs: Date.now(),
              lastUpdated: nowIso,
              lastUpdatedMs: Date.now(),
              lastTripSummary: `Trip ${routeCodes.join(', ')} reassigned to Taxi ${taxiRegClean}`,
              ...buildUpdateAuditFields(actorUid),
            });
          } else if (isTripOnThisCab) {
            await updateDoc(cabRef, {
              tripId: null,
              tripCode: null,
              lastUpdated: nowIso,
              lastUpdatedMs: Date.now(),
              ...buildUpdateAuditFields(actorUid),
            });
          }
        }
      } catch {
        // Non-blocking if cabStatus doc does not exist yet
      }
    }

    // 3. Create taxiDeployments/{deploymentId}
    const deploymentPayload = {
      id: deploymentId,
      tripIds: trips.map((t) => t.id),
      primaryTripId: primary.id,
      routeCodes,
      date: primary.date,
      billingMonth,
      clientId: primary.clientId,
      siteId: primary.siteId,
      shiftId: primary.shiftId,
      reason: input.reason,
      reasonLabel,
      delayMinutes: reasonObj?.requiresDelayMinutes ? Number(input.delayMinutes) || 0 : null,
      originalVehicleId,
      originalVehicleRegNo,
      originalDriverId,
      originalDriverName,
      originalVendorId,
      originalSubVendorId,
      ownerPartyId,
      ownerPartyLevel,
      parentVendorId,
      employeeNames: allEmployeeNames.slice(0, 60),
      employeeCount: allEmployeeNames.length,
      supplierId: input.supplierId || 'manual',
      supplierName: input.supplierName.trim().slice(0, 120),
      taxiRegNo: taxiRegClean,
      taxiDriverName: taxiDriverClean.slice(0, 120),
      taxiDriverPhone: taxiPhoneClean.slice(0, 24),
      taxiVehicleTypeId: input.taxiVehicleTypeId || primary.vehicleTypeId,
      taxiVehicleTypeName: input.taxiVehicleTypeName || primary.vehicleTypeName || 'Taxi',
      taxiAmount: cleanTaxiAmount,
      deductionAmount: cleanDeductionAmount,
      deductionDiffRemark: input.deductionDiffRemark?.trim()
        ? input.deductionDiffRemark.trim().slice(0, 300)
        : null,
      remarks: remarksClean.slice(0, 400),
      evidenceUrl: input.evidenceUrl ?? null,
      evidenceFileName: input.evidenceFileName ?? null,
      originalTripPayableMode: input.originalTripPayableMode,
      originalTripPayableAmount:
        input.originalTripPayableMode === 'PARTIAL'
          ? Number(input.originalTripPayableAmount ?? 0)
          : null,
      deductionId,
      trackingToken,
      trackingUrl,
      deployedBy: actorUid,
      deployedByName: actorName.slice(0, 100),
      deployedAt: nowIso,
      triggerAlertId: input.triggerAlertId ?? null,
      ...buildCreateAuditFields(actorUid),
    };
    await setDoc(doc(db, 'taxiDeployments', deploymentId), deploymentPayload);

    // 4. Create cabDeductions/{deductionId}
    const deductionStatus: CabDeductionStatus = autoApproved ? 'Approved' : 'Pending Approval';
    const deductionPayload = {
      id: deductionId,
      deploymentId,
      tripIds: trips.map((t) => t.id),
      primaryTripId: primary.id,
      routeCodes,
      date: primary.date,
      billingMonth,
      clientId: primary.clientId,
      vehicleId: originalVehicleId,
      vehicleRegNo: originalVehicleRegNo,
      driverId: originalDriverId,
      driverName: originalDriverName,
      vendorId: originalVendorId,
      subVendorId: originalSubVendorId,
      ownerPartyId,
      ownerPartyLevel,
      parentVendorId,
      supplierId: input.supplierId || 'manual',
      supplierName: input.supplierName.trim().slice(0, 120),
      taxiRegNo: taxiRegClean,
      reason: input.reason,
      reasonLabel,
      taxiCost: cleanTaxiAmount,
      amount: cleanDeductionAmount,
      originalDeductionAmount: cleanDeductionAmount,
      remarks: remarksClean.slice(0, 400),
      deductionDiffRemark: input.deductionDiffRemark?.trim()
        ? input.deductionDiffRemark.trim().slice(0, 300)
        : null,
      evidenceUrl: input.evidenceUrl ?? null,
      status: deductionStatus,
      autoApproved,
      approvedBy: autoApproved ? 'SYSTEM_AUTO' : null,
      approvedByName: autoApproved ? `Auto-approved (<= ₹${autoApproveLimit})` : null,
      approvedAt: autoApproved ? nowIso : null,
      appliedInvoiceId: null,
      appliedAt: null,
      dispute: null,
      ...buildCreateAuditFields(actorUid),
    };
    await setDoc(doc(db, 'cabDeductions', deductionId), deductionPayload);

    // 5. Resolve trigger alert if deployed from an alert popup/card
    if (input.triggerAlertId) {
      try {
        await updateDoc(doc(db, 'alerts', input.triggerAlertId), {
          status: 'Resolved',
          resolvedBy: actorUid,
          resolvedAt: nowIso,
          ...buildUpdateAuditFields(actorUid),
        });
      } catch {
        // Non-blocking
      }
    }

    // 6. Audit logs
    await writeAuditLog({
      userId: actorUid,
      action: 'TAXI_DEPLOYED',
      entity: 'taxiDeployments',
      entityId: deploymentId,
      after: {
        tripIds: deploymentPayload.tripIds,
        originalVehicleRegNo,
        taxiRegNo: taxiRegClean,
        taxiAmount: cleanTaxiAmount,
        deductionAmount: cleanDeductionAmount,
        deductionStatus,
        reason: input.reason,
      },
    });

    // 7. Notify Vendor / Sub-vendor & Admins
    void notifyStakeholdersForTaxiDeployment({
      actorUid,
      vendorId: originalVendorId,
      subVendorId: originalSubVendorId,
      message: `Taxi ${taxiRegClean} deployed for ${routeCodes.join(', ')} (${reasonLabel}). Cab ${
        originalVehicleRegNo || 'Unassigned'
      } deduction: ₹${cleanDeductionAmount} (${deductionStatus}).`,
      link: '/taxi',
    });

    if (effectiveConfig.notifyEmployeesOnTaxiDeploy !== false) {
      const updatedTripsForMsg = trips.map((t) => ({
        ...t,
        vehicleId: null,
        vehicleRegNo: taxiRegClean,
        driverId: null,
        driverName: taxiDriverClean,
        driverPhone: taxiPhoneClean,
        activeShareToken: trackingToken || t.activeShareToken || null,
        taxiDetails: {
          isExternalTaxi: true,
          taxiDeploymentId: deploymentId,
          supplierId: input.supplierId || 'manual',
          supplierName: input.supplierName.trim(),
          cabRegNo: taxiRegClean,
          driverName: taxiDriverClean,
          driverPhone: taxiPhoneClean,
          vehicleTypeId: input.taxiVehicleTypeId || t.vehicleTypeId,
          vehicleTypeName: input.taxiVehicleTypeName || t.vehicleTypeName || 'Taxi',
        },
        status: 'Taxi Deployed' as const,
      }));
      void prepareMessagesForTrips({
        currentUser,
        trips: updatedTripsForMsg,
        includeDriver: true,
        includeEmployees: true,
        driverMessageType: 'DRIVER_UPDATE',
        employeeMessageType: 'EMP_CAB_CHANGE',
        trigger: 'TAXI_DEPLOYED',
      }).catch(() => undefined);
    }

    return {
      deployment: { ...deploymentPayload, createdAt: null, updatedAt: null },
      deduction: { ...deductionPayload, createdAt: null, updatedAt: null },
      trackingUrl,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `taxiDeployments/${deploymentId}`);
  }
}

// ---------------------------------------------------------------------------
// MANUAL COMPLETION FOR 'TAXI DEPLOYED' TRIPS (GPS EXEMPT)
// ---------------------------------------------------------------------------
export async function completeTaxiTripManual(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  actualKm: number;
  actualStartTime: string;
  actualEndTime: string;
  remarks?: string;
}): Promise<void> {
  const { currentUser, trip, actualKm, actualStartTime, actualEndTime, remarks } = params;
  if (trip.rateLocked) {
    throw new Error('This trip is already rate locked.');
  }
  const cleanKm = Math.max(0.1, Number(actualKm) || Number(trip.totalKm) || 1);
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();

  let durationMin = Number(trip.totalDurationMin ?? 45);
  if (/^\d{2}:\d{2}$/.test(actualStartTime) && /^\d{2}:\d{2}$/.test(actualEndTime)) {
    const [sh, sm] = actualStartTime.split(':').map(Number);
    const [eh, em] = actualEndTime.split(':').map(Number);
    let diff = eh * 60 + em - (sh * 60 + sm);
    if (diff < 0) diff += 1440;
    if (diff > 0) durationMin = diff;
  }

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      status: 'Completed',
      dispatchStatus: 'COMPLETED',
      driverAppStatus: 'COMPLETED',
      actualKm: cleanKm,
      actualDurationMin: durationMin,
      actualStartTime: actualStartTime || null,
      actualEndTime: actualEndTime || null,
      completedAt: nowIso,
      gpsExempt: true,
      gpsStatus: 'GPS_NOT_AVAILABLE',
      gpsApprovalReason: 'Taxi Deployed manual supervisor completion (GPS Exempt)',
      statusHistory: appendTaxiHistory(
        trip.statusHistory,
        'Completed',
        actorUid,
        currentUser.name || actorUid,
        `Taxi trip manually completed by supervisor (${cleanKm} km)${
          remarks ? `: ${remarks.trim()}` : ''
        }`
      ),
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'TAXI_TRIP_MANUALLY_COMPLETED',
      entity: 'trips',
      entityId: trip.id,
      after: { actualKm: cleanKm, actualStartTime, actualEndTime },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `trips/${trip.id}`);
  }
}

// ---------------------------------------------------------------------------
// SCOPED QUERIES & REAL-TIME LISTENERS
// ---------------------------------------------------------------------------
export async function listScopedTaxiDeployments(
  currentUser: UserRecord
): Promise<TaxiDeploymentRecord[]> {
  try {
    let rows: TaxiDeploymentRecord[] = [];
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'taxiDeployments'), where('isDeleted', '==', false), limit(300))
      );
      rows = snap.docs.map((d) => d.data() as TaxiDeploymentRecord);
    } else if (currentUser.orgType === 'vendor') {
      const snap = await getDocs(
        query(
          collection(db, 'taxiDeployments'),
          where('originalVendorId', '==', currentUser.orgId),
          limit(250)
        )
      );
      rows = snap.docs.map((d) => d.data() as TaxiDeploymentRecord).filter((r) => !r.isDeleted);
    } else if (currentUser.orgType === 'subvendor') {
      const snap = await getDocs(
        query(
          collection(db, 'taxiDeployments'),
          where('originalSubVendorId', '==', currentUser.orgId),
          limit(250)
        )
      );
      rows = snap.docs.map((d) => d.data() as TaxiDeploymentRecord).filter((r) => !r.isDeleted);
    } else if (currentUser.orgType === 'client') {
      const snap = await getDocs(
        query(
          collection(db, 'taxiDeployments'),
          where('clientId', '==', currentUser.orgId),
          limit(250)
        )
      );
      rows = snap.docs.map((d) => d.data() as TaxiDeploymentRecord).filter((r) => !r.isDeleted);
    }
    return rows.sort((a, b) => b.deployedAt.localeCompare(a.deployedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'taxiDeployments');
  }
}

export async function listScopedCabDeductions(
  currentUser: UserRecord
): Promise<CabDeductionRecord[]> {
  try {
    let rows: CabDeductionRecord[] = [];
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'cabDeductions'), where('isDeleted', '==', false), limit(400))
      );
      rows = snap.docs.map((d) => d.data() as CabDeductionRecord);
    } else if (currentUser.orgType === 'vendor') {
      const snap = await getDocs(
        query(
          collection(db, 'cabDeductions'),
          where('vendorId', '==', currentUser.orgId),
          limit(300)
        )
      );
      rows = snap.docs.map((d) => d.data() as CabDeductionRecord).filter((r) => !r.isDeleted);
    } else if (currentUser.orgType === 'subvendor') {
      const snap = await getDocs(
        query(
          collection(db, 'cabDeductions'),
          where('subVendorId', '==', currentUser.orgId),
          limit(300)
        )
      );
      rows = snap.docs.map((d) => d.data() as CabDeductionRecord).filter((r) => !r.isDeleted);
    } else {
      return [];
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'cabDeductions');
  }
}

export function subscribeDriverTaxiReassignments(
  driverId: string,
  onUpdate: (deployments: TaxiDeploymentRecord[]) => void
): Unsubscribe {
  if (!driverId) {
    onUpdate([]);
    return () => undefined;
  }
  const q = query(
    collection(db, 'taxiDeployments'),
    where('originalDriverId', '==', driverId),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => d.data() as TaxiDeploymentRecord)
        .filter((r) => !r.isDeleted)
        .sort((a, b) => b.deployedAt.localeCompare(a.deployedAt));
      onUpdate(rows);
    },
    () => onUpdate([])
  );
}

// ---------------------------------------------------------------------------
// CAB DEDUCTION APPROVAL, DISPUTE, RESOLUTION & INVOICE LOCK
// ---------------------------------------------------------------------------
export async function approveCabDeduction(
  currentUser: UserRecord,
  deduction: CabDeductionRecord
): Promise<void> {
  if (deduction.status === 'Applied' || deduction.appliedInvoiceId) {
    throw new Error('This deduction is already applied to a month-end invoice and is locked.');
  }
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'cabDeductions', deduction.id), {
      status: 'Approved',
      approvedBy: actorUid,
      approvedByName: currentUser.name || actorUid,
      approvedAt: nowIso,
      ...buildUpdateAuditFields(actorUid),
    });
    await writeAuditLog({
      userId: actorUid,
      action: 'CAB_DEDUCTION_APPROVED',
      entity: 'cabDeductions',
      entityId: deduction.id,
      before: { status: deduction.status, amount: deduction.amount },
      after: { status: 'Approved', amount: deduction.amount },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `cabDeductions/${deduction.id}`);
  }
}

export async function raiseCabDeductionDispute(params: {
  currentUser: UserRecord;
  deduction: CabDeductionRecord;
  reason: string;
  disputeWindowDays: number;
}): Promise<void> {
  const { currentUser, deduction, reason, disputeWindowDays } = params;
  if (deduction.status === 'Applied' || deduction.appliedInvoiceId) {
    throw new Error(
      'Locked: deduction already applied to a month-end invoice. Request a Credit/Debit Note adjustment in the next cycle.'
    );
  }
  if (deduction.status === 'Waived') {
    throw new Error('This deduction has already been waived.');
  }
  const tripMs = new Date(`${deduction.date}T00:00:00Z`).getTime();
  const daysElapsed = Math.floor((Date.now() - tripMs) / 86400_000);
  if (daysElapsed > disputeWindowDays) {
    throw new Error(
      `Dispute window expired (${disputeWindowDays} days from ${deduction.date}). Contact Transport Admin.`
    );
  }
  const cleanReason = reason.trim();
  if (cleanReason.length < 6) {
    throw new Error('Enter a clear dispute reason (at least 6 characters).');
  }

  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();

  try {
    await updateDoc(doc(db, 'cabDeductions', deduction.id), {
      status: 'Disputed',
      dispute: {
        raisedBy: actorUid,
        raisedByName: currentUser.name || actorUid,
        raisedAt: nowIso,
        reason: cleanReason.slice(0, 400),
        resolution: null,
        resolvedBy: null,
        resolvedByName: null,
        resolvedAt: null,
        resolutionRemark: null,
        previousAmount: deduction.amount,
        updatedAmount: null,
      },
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'CAB_DEDUCTION_DISPUTED',
      entity: 'cabDeductions',
      entityId: deduction.id,
      before: { status: deduction.status, amount: deduction.amount },
      after: { status: 'Disputed', reason: cleanReason },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `cabDeductions/${deduction.id}`);
  }
}

export async function resolveCabDeductionDispute(params: {
  currentUser: UserRecord;
  deduction: CabDeductionRecord;
  decision: 'UPHOLD' | 'REDUCE' | 'WAIVE';
  reducedAmount?: number;
  resolutionRemark: string;
}): Promise<void> {
  const { currentUser, deduction, decision, reducedAmount, resolutionRemark } = params;
  if (deduction.status === 'Applied' || deduction.appliedInvoiceId) {
    throw new Error(
      'This deduction is locked on a month-end invoice. Adjust via Credit/Debit Note next cycle.'
    );
  }
  const remarkClean = resolutionRemark.trim();
  if (remarkClean.length < 5) {
    throw new Error('Enter a resolution remark (min 5 characters).');
  }
  let nextAmount = deduction.amount;
  let nextStatus: CabDeductionStatus = 'Approved';

  if (decision === 'REDUCE') {
    const val = Number(reducedAmount);
    if (!Number.isFinite(val) || val < 0 || val >= deduction.amount) {
      throw new Error(`Reduced amount must be between ₹0 and ₹${deduction.amount - 1}.`);
    }
    nextAmount = Number(val.toFixed(2));
    nextStatus = 'Approved';
  } else if (decision === 'WAIVE') {
    nextAmount = 0;
    nextStatus = 'Waived';
  }

  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();

  try {
    await updateDoc(doc(db, 'cabDeductions', deduction.id), {
      status: nextStatus,
      amount: nextAmount,
      approvedBy: actorUid,
      approvedByName: currentUser.name || actorUid,
      approvedAt: nowIso,
      dispute: {
        ...(deduction.dispute ?? {
          raisedBy: actorUid,
          raisedByName: 'Admin adjustment',
          raisedAt: nowIso,
          reason: 'Administrative review',
        }),
        resolution: decision,
        resolvedBy: actorUid,
        resolvedByName: currentUser.name || actorUid,
        resolvedAt: nowIso,
        resolutionRemark: remarkClean.slice(0, 400),
        previousAmount: deduction.amount,
        updatedAmount: nextAmount,
      },
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: `CAB_DEDUCTION_DISPUTE_${decision}`,
      entity: 'cabDeductions',
      entityId: deduction.id,
      before: { status: deduction.status, amount: deduction.amount },
      after: { status: nextStatus, amount: nextAmount, resolutionRemark: remarkClean },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `cabDeductions/${deduction.id}`);
  }
}

export async function applyDeductionsToMonthStatement(params: {
  currentUser: UserRecord;
  billingMonth: string;
  partyId: string;
  deductions: CabDeductionRecord[];
}): Promise<{ invoiceId: string; count: number }> {
  const { currentUser, billingMonth, partyId, deductions } = params;
  const eligible = deductions.filter((d) => d.status === 'Approved');
  if (eligible.length === 0) {
    throw new Error('No Approved deductions available to lock on this statement.');
  }
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();
  const invoiceId = `INV_${billingMonth.replace('-', '')}_${partyId
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 12)
    .toUpperCase()}`;

  try {
    for (const d of eligible) {
      await updateDoc(doc(db, 'cabDeductions', d.id), {
        status: 'Applied',
        appliedInvoiceId: invoiceId,
        appliedAt: nowIso,
        ...buildUpdateAuditFields(actorUid),
      });
    }
    await writeAuditLog({
      userId: actorUid,
      action: 'CAB_DEDUCTIONS_APPLIED_TO_INVOICE',
      entity: 'cabDeductions',
      entityId: invoiceId,
      after: { billingMonth, partyId, count: eligible.length, invoiceId },
    });
    return { invoiceId, count: eligible.length };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'cabDeductions');
  }
}

// ---------------------------------------------------------------------------
// REPEAT-OFFENCE FLAGGING (CAB & DRIVER PER MONTH)
// ---------------------------------------------------------------------------
export function computeRepeatOffenceStats(params: {
  deployments: TaxiDeploymentRecord[];
  billingMonth: string;
  threshold: number;
}): {
  vehicles: RepeatOffenceEntry[];
  drivers: RepeatOffenceEntry[];
  flaggedVehicleIds: Set<string>;
  flaggedDriverIds: Set<string>;
} {
  const { deployments, billingMonth, threshold } = params;
  const vehMap = new Map<string, RepeatOffenceEntry>();
  const drvMap = new Map<string, RepeatOffenceEntry>();

  for (const dep of deployments) {
    if (dep.billingMonth !== billingMonth) continue;
    if (dep.originalVehicleId) {
      const existing = vehMap.get(dep.originalVehicleId);
      if (existing) {
        existing.count += 1;
        existing.reasons.push(dep.reasonLabel);
        existing.flagged = existing.count >= threshold;
      } else {
        vehMap.set(dep.originalVehicleId, {
          entityType: 'VEHICLE',
          entityId: dep.originalVehicleId,
          label: dep.originalVehicleRegNo || dep.originalVehicleId,
          vendorId: dep.originalVendorId,
          subVendorId: dep.originalSubVendorId,
          count: 1,
          flagged: 1 >= threshold,
          reasons: [dep.reasonLabel],
        });
      }
    }
    if (dep.originalDriverId) {
      const existing = drvMap.get(dep.originalDriverId);
      if (existing) {
        existing.count += 1;
        existing.reasons.push(dep.reasonLabel);
        existing.flagged = existing.count >= threshold;
      } else {
        drvMap.set(dep.originalDriverId, {
          entityType: 'DRIVER',
          entityId: dep.originalDriverId,
          label: dep.originalDriverName || dep.originalDriverId,
          vendorId: dep.originalVendorId,
          subVendorId: dep.originalSubVendorId,
          count: 1,
          flagged: 1 >= threshold,
          reasons: [dep.reasonLabel],
        });
      }
    }
  }

  const vehicles = Array.from(vehMap.values()).sort((a, b) => b.count - a.count);
  const drivers = Array.from(drvMap.values()).sort((a, b) => b.count - a.count);
  return {
    vehicles,
    drivers,
    flaggedVehicleIds: new Set(vehicles.filter((v) => v.flagged).map((v) => v.entityId)),
    flaggedDriverIds: new Set(drivers.filter((d) => d.flagged).map((d) => d.entityId)),
  };
}

// ---------------------------------------------------------------------------
// MONTH-END CAB STATEMENT ENGINE
// ---------------------------------------------------------------------------
export function buildMonthlyCabStatements(params: {
  billingMonth: string;
  trips: TripRecord[];
  deductions: CabDeductionRecord[];
  vendors: VendorRecord[];
  rateCards: RateCardRecord[];
  configsMap: Map<string, RosterConfigRecord>;
  partyFilter?: string;
}): CabStatementSummary[] {
  const { billingMonth, trips, deductions, vendors, rateCards, configsMap, partyFilter } = params;
  const vendorMap = new Map(vendors.map((v) => [v.id, v]));

  const resolvePartyForTrip = (
    t: TripRecord
  ): { id: string; name: string; level: 'vendor' | 'subvendor' | 'platform' } => {
    const subId = t.originalSubVendorId ?? t.subVendorId;
    const venId = t.originalVendorId ?? t.vendorId;
    if (subId) {
      const v = vendorMap.get(subId);
      return { id: subId, name: v?.tradeName || v?.legalName || subId, level: 'subvendor' };
    }
    if (venId) {
      const v = vendorMap.get(venId);
      return { id: venId, name: v?.tradeName || v?.legalName || venId, level: 'vendor' };
    }
    return { id: 'platform', name: 'Platform Fleet', level: 'platform' };
  };

  const partyBuckets = new Map<
    string,
    {
      partyId: string;
      partyName: string;
      partyLevel: 'vendor' | 'subvendor' | 'platform';
      tripLines: CabStatementTripLine[];
      deductionLines: CabStatementDeductionLine[];
      deductBeforeGst: boolean;
    }
  >();

  const ensureBucket = (
    partyId: string,
    partyName: string,
    partyLevel: 'vendor' | 'subvendor' | 'platform'
  ) => {
    let b = partyBuckets.get(partyId);
    if (!b) {
      b = {
        partyId,
        partyName,
        partyLevel,
        tripLines: [],
        deductionLines: [],
        deductBeforeGst: false,
      };
      partyBuckets.set(partyId, b);
    }
    return b;
  };

  // 1. Add completed / Taxi Deployed trips in the month
  for (const t of trips) {
    if (!t.date.startsWith(billingMonth)) continue;
    const isCompletedOrTaxi =
      t.status === 'Completed' ||
      t.status === 'Taxi Deployed' ||
      Boolean(t.taxiDetails?.isExternalTaxi);
    if (!isCompletedOrTaxi) continue;

    const party = resolvePartyForTrip(t);
    const bucket = ensureBucket(party.id, party.name, party.level);
    const cfg = configsMap.get(t.clientId);
    if (cfg?.deductTaxiBeforeGst) bucket.deductBeforeGst = true;

    const servedByTaxi = Boolean(t.taxiDetails?.isExternalTaxi);
    const payableMode: OriginalTripPayableMode | 'NORMAL' = servedByTaxi
      ? t.originalTripPayableMode ?? t.taxiDetails?.originalTripPayableMode ?? 'NOT_PAYABLE'
      : 'NORMAL';

    let grossAmount = 0;
    let payableNote = 'Normal Trip Rate';

    if (payableMode === 'NOT_PAYABLE') {
      grossAmount = 0;
      payableNote = 'Taxi deployed – not payable';
    } else if (payableMode === 'PARTIAL') {
      grossAmount = Number(
        t.originalTripPayableAmount ?? t.taxiDetails?.originalTripPayableAmount ?? 0
      );
      payableNote = `Partial payable (Taxi deployed)`;
    } else if (t.rateSnapshot) {
      grossAmount =
        party.level === 'subvendor'
          ? t.rateSnapshot.subVendorTotalPayable
          : t.rateSnapshot.vendorTotalPayable;
    } else {
      const zoneId = t.originalZoneIds?.[0] ?? t.stops[0]?.zoneId ?? '';
      if (zoneId && party.id !== 'platform') {
        const res = getRate(
          {
            type: party.level === 'subvendor' ? 'SUB_VENDOR' : 'VENDOR',
            partyId: party.id,
            clientId: t.clientId,
          },
          zoneId,
          t.vehicleTypeId,
          t.direction,
          t.nightShift ? 'NIGHT' : 'DAY',
          t.date,
          { rateCards, siteId: t.siteId, distanceKm: t.actualKm ?? t.totalKm ?? 0 }
        );
        grossAmount = Number(res.totalTripRate ?? res.baseRate ?? 0);
      }
    }

    bucket.tripLines.push({
      tripId: t.id,
      date: t.date,
      routeCode: t.routeCode || t.routeId,
      clientId: t.clientId,
      vehicleRegNo: t.originalVehicleRegNo || t.vehicleRegNo || 'Unassigned',
      driverName: t.originalDriverName || t.driverName || '—',
      status: t.status,
      servedByTaxi,
      payableMode,
      payableNote,
      grossAmount: Number(grossAmount.toFixed(2)),
    });
  }

  // 2. Add Cab Deductions for the month
  for (const d of deductions) {
    if (d.billingMonth !== billingMonth) continue;
    if (d.status === 'Waived') continue;

    const cfg = configsMap.get(d.clientId);
    const deductParentToo = Boolean(cfg?.deductTaxiFromParentVendorToo);

    const targets: Array<{ id: string; level: 'vendor' | 'subvendor' | 'platform' }> = [
      { id: d.ownerPartyId, level: d.ownerPartyLevel },
    ];
    if (deductParentToo && d.ownerPartyLevel === 'subvendor' && d.parentVendorId) {
      targets.push({ id: d.parentVendorId, level: 'vendor' });
    }

    for (const target of targets) {
      const v = vendorMap.get(target.id);
      const bucket = ensureBucket(
        target.id,
        v?.tradeName || v?.legalName || target.id,
        target.level
      );
      if (cfg?.deductTaxiBeforeGst) bucket.deductBeforeGst = true;

      bucket.deductionLines.push({
        deductionId: d.id,
        deploymentId: d.deploymentId,
        date: d.date,
        routeCodes: d.routeCodes,
        vehicleRegNo: d.vehicleRegNo || 'Unassigned',
        taxiRegNo: d.taxiRegNo,
        reasonLabel: d.reasonLabel,
        remarks: d.remarks,
        status: d.status,
        amount: d.amount,
      });
    }
  }

  const summaries: CabStatementSummary[] = [];
  for (const b of partyBuckets.values()) {
    if (partyFilter && partyFilter !== 'ALL' && b.partyId !== partyFilter) continue;

    const vendorDoc = vendorMap.get(b.partyId);
    const gstPct = vendorDoc?.gstApplicable === false ? 0 : Number(vendorDoc?.gstPct ?? 5);
    const tdsPct = vendorDoc?.tdsApplicable === false ? 0 : Number(vendorDoc?.tdsPct ?? 1);

    const grossTripPayable = Number(
      b.tripLines.reduce((sum, l) => sum + l.grossAmount, 0).toFixed(2)
    );
    const approvedDeductionsTotal = Number(
      b.deductionLines
        .filter((d) => d.status === 'Approved' || d.status === 'Applied')
        .reduce((sum, d) => sum + d.amount, 0)
        .toFixed(2)
    );

    const taxableBase = b.deductBeforeGst
      ? Math.max(0, grossTripPayable - approvedDeductionsTotal)
      : grossTripPayable;
    const gstAmount = Number(((taxableBase * gstPct) / 100).toFixed(2));
    const tdsAmount = Number(((taxableBase * tdsPct) / 100).toFixed(2));

    const netPayable = b.deductBeforeGst
      ? Number((taxableBase + gstAmount - tdsAmount).toFixed(2))
      : Number((grossTripPayable + gstAmount - tdsAmount - approvedDeductionsTotal).toFixed(2));

    summaries.push({
      billingMonth,
      partyId: b.partyId,
      partyName: b.partyName,
      partyLevel: b.partyLevel,
      gstPct,
      tdsPct,
      deductBeforeGst: b.deductBeforeGst,
      tripLines: b.tripLines.sort((a, c) => a.date.localeCompare(c.date)),
      deductionLines: b.deductionLines.sort((a, c) => a.date.localeCompare(c.date)),
      grossTripPayable,
      approvedDeductionsTotal,
      gstAmount,
      tdsAmount,
      netPayable,
      taxiReplacedTripsCount: b.tripLines.filter((t) => t.servedByTaxi).length,
      notPayableTripsCount: b.tripLines.filter((t) => t.payableMode === 'NOT_PAYABLE').length,
    });
  }

  return summaries.sort((a, b) => a.partyName.localeCompare(b.partyName));
}

// ---------------------------------------------------------------------------
// CONTROL DESK TEST SIMULATION: DRIVER DENIAL EVENT
// ---------------------------------------------------------------------------
export async function simulateDriverDenialEvent(params: {
  currentUser: UserRecord;
  trip: TripRecord;
  reason?: string;
}): Promise<{ alertId: string; tripId: string }> {
  const { currentUser, trip, reason = 'Driver denied assigned trip (Simulated)' } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();
  const alertId = makeTaxiDocId('alrt', `sim_denial_${trip.id}`);

  try {
    await updateDoc(doc(db, 'trips', trip.id), {
      driverRejectedAt: nowIso,
      driverRejectedReason: reason,
      statusHistory: appendTaxiHistory(
        trip.statusHistory,
        trip.status,
        actorUid,
        currentUser.name || actorUid,
        `[Simulated Denial] ${reason} (${trip.vehicleRegNo || 'Unassigned'} / ${
          trip.driverName || 'Driver'
        })`
      ),
      ...buildUpdateAuditFields(actorUid),
    });

    await setDoc(doc(db, 'alerts', alertId), {
      id: alertId,
      clientId: trip.clientId,
      vendorId: trip.vendorId ?? null,
      subVendorId: trip.subVendorId ?? null,
      tripId: trip.id,
      rosterId: trip.rosterId ?? null,
      category: 'DRIVER_REJECTED_TRIP',
      severity: 'CRITICAL',
      message: `Driver ${trip.driverName || 'Assigned Driver'} rejected trip ${
        trip.routeCode || trip.routeId
      } (Cab ${trip.vehicleRegNo || 'Unassigned'}). Reason: ${reason}`,
      status: 'Open',
      resolvedBy: null,
      resolvedAt: null,
      ...buildCreateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'SIMULATED_DRIVER_DENIAL',
      entity: 'alerts',
      entityId: alertId,
      after: { tripId: trip.id, vehicleRegNo: trip.vehicleRegNo, reason },
    });

    return { alertId, tripId: trip.id };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `alerts/${alertId}`);
  }
}
