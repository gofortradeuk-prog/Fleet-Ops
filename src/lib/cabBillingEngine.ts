import { evaluateTripThreeWay, isTripGuardEligibleForCharge } from './billingMath';
import { resolveOfficialTripBillingKm } from './detourDistance';
import type { ClientRecord, VendorRecord } from '../types/auth';
import type {
  CabBillingPortfolioResult,
  CabGpsVerificationStatus,
  CabMonthlyStatementRecord,
  CabPartyRollupSummary,
  CabReconciliationRow,
  CabSpecialCaseKind,
  CabStatementDeductionLine,
  CabStatementTripLine,
  CabTripEligibilityEvaluation,
  CabTripEligibilityStatus,
} from '../types/billing';
import type { DriverDutyLogRecord, DriverRecord, VehicleRecord } from '../types/fleet';
import type { ShiftRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type { RateCardRecord } from '../types/rateCard';
import {
  DEFAULT_CAB_BILLING_RULES,
  type CabBillingRulesConfig,
  type RosterConfigRecord,
  type RosterRecord,
  type TripRecord,
} from '../types/roster';
import type { CabDeductionRecord } from '../types/taxi';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function getDaysInMonth(billingMonth: string): number {
  const [yStr, mStr] = billingMonth.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function normalizeCabReg(reg?: string | null): string {
  return (reg || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function resolveCabKeyFromTrip(trip: TripRecord): {
  cabKey: string;
  vehicleId: string | null;
  vehicleRegNo: string;
  ownerPartyId: string;
  ownerPartyLevel: 'vendor' | 'subvendor' | 'platform';
  parentVendorId: string | null;
} {
  const isTaxi = Boolean(trip.status === 'Taxi Deployed' || trip.taxiDetails?.isExternalTaxi);
  const vehicleId = (isTaxi ? trip.originalVehicleId || trip.vehicleId : trip.vehicleId) ?? null;
  const vehicleRegNo =
    (isTaxi ? trip.originalVehicleRegNo || trip.vehicleRegNo : trip.vehicleRegNo) || 'UNASSIGNED';
  const subVendorId =
    (isTaxi ? trip.originalSubVendorId || trip.subVendorId : trip.subVendorId) ?? null;
  const vendorId = (isTaxi ? trip.originalVendorId || trip.vendorId : trip.vendorId) ?? null;

  const cabKey = vehicleId || normalizeCabReg(vehicleRegNo) || `UNASSIGNED_${trip.id}`;

  if (subVendorId) {
    return {
      cabKey,
      vehicleId,
      vehicleRegNo,
      ownerPartyId: subVendorId,
      ownerPartyLevel: 'subvendor',
      parentVendorId: vendorId,
    };
  }
  if (vendorId) {
    return {
      cabKey,
      vehicleId,
      vehicleRegNo,
      ownerPartyId: vendorId,
      ownerPartyLevel: 'vendor',
      parentVendorId: null,
    };
  }
  return {
    cabKey,
    vehicleId,
    vehicleRegNo,
    ownerPartyId: 'PLATFORM_FLEET',
    ownerPartyLevel: 'platform',
    parentVendorId: null,
  };
}

export interface EvaluateTripEligibilityParams {
  trip: TripRecord;
  roster?: RosterRecord | null;
  config?: Partial<RosterConfigRecord> | null;
}

export function evaluateTripCabEligibility(
  params: EvaluateTripEligibilityParams
): CabTripEligibilityEvaluation {
  const { trip, roster, config } = params;
  const rules: CabBillingRulesConfig = {
    ...DEFAULT_CAB_BILLING_RULES,
    ...(config?.cabBillingRules ?? {}),
  };

  const isTaxi = Boolean(trip.status === 'Taxi Deployed' || trip.taxiDetails?.isExternalTaxi);
  const override = trip.billingOverride ?? null;

  // 1. Check Published Roster allocation
  let allocatedThroughPublishedRoster = true;
  if (rules.requirePublishedRosterForBilling) {
    if (trip.source && trip.source !== 'ROSTER') {
      allocatedThroughPublishedRoster = false;
    } else if (!trip.rosterId) {
      allocatedThroughPublishedRoster = false;
    } else if (roster && roster.status !== 'Published' && roster.status !== 'Completed') {
      allocatedThroughPublishedRoster = false;
    }
  }

  // 2. Check Driver App Execution / Events
  const hasDriverEvents =
    (trip.driverEvents?.length ?? 0) > 0 ||
    Boolean(
      trip.startedAt ||
        trip.completedAt ||
        trip.actualStartTime ||
        trip.actualEndTime ||
        trip.startOdometer != null ||
        trip.endOdometer != null ||
        trip.driverAcceptedAt
    );

  const operatedInDriverApp = rules.requireDriverEventsForBilling
    ? hasDriverEvents || isTaxi
    : trip.status === 'Completed' || isTaxi || hasDriverEvents;

  // 3. Check Closure / Rate Approval
  const closureApproved =
    trip.closure?.closureStatus === 'Approved' || Boolean(trip.rateLocked);

  // 4. Special Cases detection
  const allStops = trip.stops ?? [];
  const hasEmpNoShowStop = allStops.some((s) => s.boardingStatus === 'No-show');
  const allStopsEmpNoShow =
    allStops.length > 0 &&
    allStops.every((s) => s.boardingStatus === 'No-show' || s.boardingStatus === 'Cancelled') &&
    hasEmpNoShowStop;

  const isDriverNoShow =
    (Boolean(trip.noShow) && !allStopsEmpNoShow) ||
    (trip.status === 'Cancelled' && Boolean(trip.driverRejectedAt) && !trip.startedAt);

  const isCancelledAfterDispatch =
    !isDriverNoShow &&
    (Boolean(override?.cancelledAfterDispatch) ||
      (trip.status === 'Cancelled' &&
        (Boolean(trip.startedAt) || Boolean(trip.driverAcceptedAt))));

  const isEmpNoShow = !isDriverNoShow && (trip.status === 'No-show' || allStopsEmpNoShow);

  let specialCase: CabSpecialCaseKind = 'NONE';
  if (isTaxi) {
    specialCase = 'TAXI_DEPLOYED';
  } else if (isDriverNoShow) {
    specialCase = 'DRIVER_NO_SHOW';
  } else if (isCancelledAfterDispatch) {
    specialCase = 'CANCELLED_AFTER_DISPATCH';
  } else if (isEmpNoShow) {
    specialCase = 'EMP_NO_SHOW';
  } else if (trip.isClubbed || (trip.originalZoneIds?.length ?? 0) > 1) {
    specialCase = 'CLUBBED';
  }

  // 5. GPS Verification
  let gpsVerification: CabGpsVerificationStatus = 'GPS Exception';
  let gpsExceptionReason: string | null = null;
  const flagNotes: string[] = [];

  if (trip.gpsExempt) {
    gpsVerification = 'GPS Exempt';
  } else if (override?.gpsManualApproved) {
    gpsVerification = 'GPS Verified';
    flagNotes.push(
      `GPS Exception manually approved${override.reason ? `: ${override.reason}` : ''}`
    );
  } else if (isTaxi) {
    gpsVerification = 'GPS Exempt';
  } else if (
    (trip.gpsStatus === 'AVAILABLE' || trip.gpsStatus === 'PARTIAL') &&
    !trip.kmVarianceFlagged
  ) {
    gpsVerification = 'GPS Verified';
  } else {
    gpsVerification = 'GPS Exception';
    if (trip.kmVarianceFlagged) {
      const pct = trip.kmVariancePct != null ? `${Number(trip.kmVariancePct).toFixed(1)}%` : 'exceeded';
      gpsExceptionReason = `GPS km variance ${pct} exceeds allowed threshold`;
    } else {
      gpsExceptionReason = 'Missing GPS track points for trip';
    }
  }

  // Guard anomaly check (required & chargeable, but not boarded)
  const guardNotBoardedAnomaly = Boolean(
    trip.guard?.required &&
      trip.guard?.chargeable !== false &&
      !trip.guard?.boarded &&
      !trip.escortVerified
  );
  if (guardNotBoardedAnomaly) {
    flagNotes.push('Guard required on route but guard did not board — guard charge excluded');
  }

  // 6. Final Eligibility Resolution
  const exclusionReasons: string[] = [];
  let eligibilityStatus: CabTripEligibilityStatus = 'BILLABLE';
  let billable = true;
  let requiresReconciliationAction = false;
  let reconciliationKind: CabTripEligibilityEvaluation['reconciliationKind'] = 'NONE';

  if (override?.unauthorizedDecision === 'REJECTED') {
    billable = false;
    eligibilityStatus = 'EXCLUDED';
    exclusionReasons.push(
      `Excluded via reconciliation${override.reason ? `: ${override.reason}` : ''}`
    );
  } else if (specialCase === 'DRIVER_NO_SHOW') {
    if (rules.driverNoShowRule === 'PENALTY') {
      // Included as penalty-bearing line in cab statement so penalty is deducted cleanly
      billable = true;
      eligibilityStatus = 'BILLABLE';
      flagNotes.push(
        `Driver no-show / vehicle not provided — penalty INR ${rules.driverNoShowPenaltyAmount} applied`
      );
    } else {
      billable = false;
      eligibilityStatus = 'EXCLUDED';
      exclusionReasons.push('Driver no-show / vehicle not provided (No Bill rule)');
    }
  } else if (specialCase === 'EMP_NO_SHOW') {
    if (!rules.employeeNoShowBillable) {
      billable = false;
      eligibilityStatus = 'EXCLUDED';
      exclusionReasons.push('Employee no-show (non-billable per client rule)');
    } else {
      flagNotes.push('Employee no-show — billable per client rule');
    }
  } else if (specialCase === 'CANCELLED_AFTER_DISPATCH') {
    if (!closureApproved && override?.cancelledAfterDispatch !== true) {
      billable = false;
      eligibilityStatus = 'PENDING_APPROVAL';
      exclusionReasons.push('Cancelled after dispatch awaiting approval');
      requiresReconciliationAction = true;
      reconciliationKind = 'UNAPPROVED_CLOSURE';
    } else {
      flagNotes.push('Cancelled after dispatch — cancellation charge applied');
    }
  } else if (trip.status === 'Cancelled') {
    billable = false;
    eligibilityStatus = 'EXCLUDED';
    if (allocatedThroughPublishedRoster && !operatedInDriverApp) {
      exclusionReasons.push('Allocated trip cancelled / not operated');
    } else {
      exclusionReasons.push('Trip cancelled before dispatch');
    }
  } else if (isTaxi) {
    // Taxi Deployed trips remain visible on the cab statement (₹0 if NOT_PAYABLE) + deduction tracked
    billable = true;
    eligibilityStatus = 'BILLABLE';
    const mode =
      trip.originalTripPayableMode ?? trip.taxiDetails?.originalTripPayableMode ?? 'NOT_PAYABLE';
    if (mode === 'NOT_PAYABLE') {
      flagNotes.push('Taxi deployed – not payable');
    } else if (mode === 'PARTIAL') {
      flagNotes.push('Taxi deployed – partial original cab payout');
    } else {
      flagNotes.push('Taxi deployed – payable');
    }
    requiresReconciliationAction = true;
    reconciliationKind = 'TAXI_DEPLOYED';
  } else {
    // Standard operated trip checks
    if (!allocatedThroughPublishedRoster && operatedInDriverApp) {
      if (override?.unauthorizedDecision === 'APPROVED') {
        flagNotes.push(
          `Ad-hoc / non-roster trip approved${override.reason ? `: ${override.reason}` : ''}`
        );
      } else {
        billable = false;
        eligibilityStatus = 'PENDING_APPROVAL';
        exclusionReasons.push('Operated without published roster allocation');
        requiresReconciliationAction = true;
        reconciliationKind = 'OPERATED_NOT_ALLOCATED';
      }
    }

    if (allocatedThroughPublishedRoster && !operatedInDriverApp) {
      billable = false;
      eligibilityStatus = 'EXCLUDED';
      exclusionReasons.push('Allocated in roster but no Driver App execution events');
      requiresReconciliationAction = true;
      reconciliationKind = 'ALLOCATED_NOT_OPERATED';
    }

    if (billable && !closureApproved) {
      billable = false;
      eligibilityStatus = 'PENDING_APPROVAL';
      exclusionReasons.push('Trip closure pending approval');
      if (reconciliationKind === 'NONE') {
        requiresReconciliationAction = true;
        reconciliationKind = 'UNAPPROVED_CLOSURE';
      }
    }

    if (gpsVerification === 'GPS Exception') {
      if (rules.gpsExceptionBillingPolicy === 'BLOCK_UNTIL_APPROVED') {
        billable = false;
        eligibilityStatus = 'GPS_BLOCKED';
        exclusionReasons.push(gpsExceptionReason || 'GPS Exception requires approval');
        requiresReconciliationAction = true;
        reconciliationKind = 'GPS_EXCEPTION';
      } else {
        flagNotes.push(gpsExceptionReason || 'GPS Exception flagged (billed per Settings)');
        requiresReconciliationAction = true;
        if (reconciliationKind === 'NONE') {
          reconciliationKind = 'GPS_EXCEPTION';
        }
      }
    }
  }

  if (guardNotBoardedAnomaly && reconciliationKind === 'NONE') {
    requiresReconciliationAction = true;
    reconciliationKind = 'GUARD_NOT_BOARDED';
  }

  return {
    tripId: trip.id,
    allocatedThroughPublishedRoster,
    operatedInDriverApp,
    closureApproved,
    gpsVerification,
    gpsExceptionReason,
    specialCase,
    eligibilityStatus,
    billable,
    exclusionReasons,
    flagNotes,
    requiresReconciliationAction,
    reconciliationKind,
  };
}

export interface BuildCabBillingPortfolioParams {
  billingMonth: string; // YYYY-MM
  trips: TripRecord[];
  rosters?: RosterRecord[];
  vehicles?: VehicleRecord[];
  drivers?: DriverRecord[];
  dutyLogs?: DriverDutyLogRecord[];
  deductions?: CabDeductionRecord[];
  rateCards: RateCardRecord[];
  zones: ZoneRecord[];
  vehicleTypes: VehicleTypeRecord[];
  shifts: ShiftRecord[];
  vendors: VendorRecord[];
  clients: ClientRecord[];
  configsMap: Map<string, RosterConfigRecord>;
  scopeFilter?: {
    orgType: 'platform' | 'client' | 'vendor' | 'subvendor';
    orgId: string;
  };
}

function getZoneDisplayName(trip: TripRecord, zoneMap: Map<string, ZoneRecord>): string {
  const zIds = Array.from(
    new Set(
      [...(trip.originalZoneIds ?? []), ...(trip.stops ?? []).map((s) => s.zoneId)].filter(
        (z): z is string => Boolean(z)
      )
    )
  );
  if (zIds.length === 0) return 'Unmapped Zone';
  return zIds.map((id) => zoneMap.get(id)?.name || id).join(' + ');
}

function resolvePartyActiveRateCard(params: {
  partyType: 'VENDOR' | 'SUB_VENDOR';
  partyId: string;
  rateCards: RateCardRecord[];
  monthPrefix: string;
}): RateCardRecord | null {
  const { partyType, partyId, rateCards, monthPrefix } = params;
  const monthStart = `${monthPrefix}-01`;
  const monthEnd = `${monthPrefix}-${String(getDaysInMonth(monthPrefix)).padStart(2, '0')}`;
  const candidates = rateCards
    .filter((rc) => {
      if (rc.isDeleted || rc.status === 'Draft') return false;
      if (rc.type !== partyType || rc.partyId !== partyId) return false;
      if (rc.effectiveFrom && rc.effectiveFrom > monthEnd) return false;
      if (rc.effectiveTo && rc.effectiveTo.trim() !== '' && rc.effectiveTo < monthStart) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const aPkg = a.billingModel === 'MONTHLY_FIXED_PACKAGE' ? 1 : 0;
      const bPkg = b.billingModel === 'MONTHLY_FIXED_PACKAGE' ? 1 : 0;
      if (aPkg !== bPkg) return bPkg - aPkg;
      const aAct = a.status === 'Active' || a.status === 'active' ? 1 : 0;
      const bAct = b.status === 'Active' || b.status === 'active' ? 1 : 0;
      if (aAct !== bAct) return bAct - aAct;
      return (b.version || 0) - (a.version || 0);
    });
  return candidates[0] ?? null;
}

export function buildCabWiseBillingPortfolio(
  params: BuildCabBillingPortfolioParams
): CabBillingPortfolioResult {
  const {
    billingMonth,
    trips,
    rosters = [],
    vehicles = [],
    drivers = [],
    dutyLogs = [],
    deductions = [],
    rateCards,
    zones,
    vehicleTypes,
    shifts,
    vendors,
    configsMap,
    scopeFilter,
  } = params;

  const daysInMonth = getDaysInMonth(billingMonth);
  const rosterMap = new Map(rosters.map((r) => [r.id, r]));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const vehicleByReg = new Map(vehicles.map((v) => [normalizeCabReg(v.regNo), v]));
  const driverMap = new Map(drivers.map((d) => [d.id, d]));
  const zoneMap = new Map(zones.map((z) => [z.id, z]));
  const vtMap = new Map(vehicleTypes.map((vt) => [vt.id, vt]));
  const shiftMap = new Map(shifts.map((s) => [s.id, s]));
  const vendorMap = new Map(vendors.map((v) => [v.id, v]));

  const monthTrips = trips.filter(
    (t) => !t.isDeleted && (t.date || '').slice(0, 7) === billingMonth
  );
  const monthDutyLogs = dutyLogs.filter(
    (l) => !l.isDeleted && (l.dutyDate || '').slice(0, 7) === billingMonth
  );
  const monthDeductions = deductions.filter((d) => !d.isDeleted && d.billingMonth === billingMonth);
  const approvedDeductionTripIds = new Set<string>();
  for (const ded of monthDeductions) {
    if (ded.status === 'Approved' || ded.status === 'Applied') {
      (ded.tripIds ?? []).forEach((tid) => {
        if (tid) approvedDeductionTripIds.add(tid);
      });
    }
  }
  const suppressedDeductionTripIds = new Set<string>();

  interface CabBucket {
    cabKey: string;
    vehicleId: string | null;
    vehicleRegNo: string;
    vehicleTypeId: string;
    vehicleTypeName: string;
    seatingCapacity: number;
    ownerPartyId: string;
    ownerPartyName: string;
    ownerPartyLevel: 'vendor' | 'subvendor' | 'platform';
    parentVendorId: string | null;
    parentVendorName: string | null;
    driverNames: Set<string>;
    dutyDates: Set<string>;
    allTrips: TripRecord[];
    evaluations: CabTripEligibilityEvaluation[];
    tripLines: CabStatementTripLine[];
    deductionLines: CabStatementDeductionLine[];
    pendingDeductions: CabStatementDeductionLine[];
    taxiDeployedTrips: CabReconciliationRow['taxiDeployedTrips'];
    guardNotBoardedTrips: CabReconciliationRow['guardNotBoardedTrips'];
    allocatedNotOperatedTrips: CabReconciliationRow['allocatedNotOperatedTrips'];
    operatedNotAllocatedTrips: CabReconciliationRow['operatedNotAllocatedTrips'];
    gpsExceptionTrips: CabReconciliationRow['gpsExceptionTrips'];
    unapprovedClosureTrips: CabReconciliationRow['unapprovedClosureTrips'];
  }

  const buckets = new Map<string, CabBucket>();

  const ensureBucket = (seed: {
    vehicleId?: string | null;
    vehicleRegNo?: string | null;
    vehicleTypeId?: string | null;
    vehicleTypeName?: string | null;
    ownerPartyId?: string | null;
    ownerPartyLevel?: 'vendor' | 'subvendor' | 'platform';
    parentVendorId?: string | null;
  }): CabBucket => {
    const masterVeh =
      (seed.vehicleId ? vehicleById.get(seed.vehicleId) : undefined) ||
      (seed.vehicleRegNo ? vehicleByReg.get(normalizeCabReg(seed.vehicleRegNo)) : undefined);

    const vehicleId = masterVeh?.id ?? seed.vehicleId ?? null;
    const vehicleRegNo = masterVeh?.regNo ?? seed.vehicleRegNo ?? 'UNASSIGNED';
    const cabKey = vehicleId || normalizeCabReg(vehicleRegNo) || 'UNASSIGNED';

    const existing = buckets.get(cabKey);
    if (existing) return existing;

    const ownerPartyId =
      seed.ownerPartyId ||
      masterVeh?.ownerVendorId ||
      'PLATFORM_FLEET';
    const ownerRec = vendorMap.get(ownerPartyId);
    const ownerPartyLevel: 'vendor' | 'subvendor' | 'platform' =
      seed.ownerPartyLevel ??
      (ownerRec?.level === 'subvendor'
        ? 'subvendor'
        : ownerRec?.level === 'vendor'
        ? 'vendor'
        : 'platform');
    const parentVendorId =
      seed.parentVendorId ?? ownerRec?.parentVendorId ?? masterVeh?.parentVendorId ?? null;
    const parentVendorRec = parentVendorId ? vendorMap.get(parentVendorId) : undefined;

    const vtId = masterVeh?.vehicleTypeId ?? seed.vehicleTypeId ?? '';
    const vtRec = vtId ? vtMap.get(vtId) : undefined;
    const seatingCapacity =
      Number(vtRec?.usableSeats ?? masterVeh?.seatingCapacity ?? 4) || 4;

    const bucket: CabBucket = {
      cabKey,
      vehicleId,
      vehicleRegNo,
      vehicleTypeId: vtId,
      vehicleTypeName: vtRec?.name ?? seed.vehicleTypeName ?? 'Standard Cab',
      seatingCapacity,
      ownerPartyId,
      ownerPartyName: ownerRec?.tradeName || ownerRec?.legalName || 'Platform Fleet',
      ownerPartyLevel,
      parentVendorId,
      parentVendorName: parentVendorRec?.tradeName || parentVendorRec?.legalName || null,
      driverNames: new Set(),
      dutyDates: new Set(),
      allTrips: [],
      evaluations: [],
      tripLines: [],
      deductionLines: [],
      pendingDeductions: [],
      taxiDeployedTrips: [],
      guardNotBoardedTrips: [],
      allocatedNotOperatedTrips: [],
      operatedNotAllocatedTrips: [],
      gpsExceptionTrips: [],
      unapprovedClosureTrips: [],
    };
    buckets.set(cabKey, bucket);
    return bucket;
  };

  // Seed buckets from active duty logs so dutyDays stay accurate even on zero-trip duty days
  for (const log of monthDutyLogs) {
    const b = ensureBucket({
      vehicleId: log.vehicleId,
      vehicleRegNo: log.vehicleRegNo,
      ownerPartyId: log.ownerVendorId,
      parentVendorId: log.parentVendorId,
    });
    if (log.dutyDate) b.dutyDates.add(log.dutyDate.slice(0, 10));
    if (log.driverName) b.driverNames.add(log.driverName);
  }

  // Evaluate each trip & place in cab bucket
  for (const trip of monthTrips) {
    const resolvedCab = resolveCabKeyFromTrip(trip);
    const b = ensureBucket({
      vehicleId: resolvedCab.vehicleId,
      vehicleRegNo: resolvedCab.vehicleRegNo,
      vehicleTypeId: trip.vehicleTypeId,
      vehicleTypeName: trip.vehicleTypeName,
      ownerPartyId: resolvedCab.ownerPartyId,
      ownerPartyLevel: resolvedCab.ownerPartyLevel,
      parentVendorId: resolvedCab.parentVendorId,
    });

    const isTaxi = Boolean(trip.status === 'Taxi Deployed' || trip.taxiDetails?.isExternalTaxi);
    const dName = isTaxi
      ? trip.originalDriverName || driverMap.get(trip.originalDriverId || '')?.name
      : trip.driverName || driverMap.get(trip.driverId || '')?.name;
    if (dName) b.driverNames.add(dName);

    const cfg = configsMap.get(trip.clientId) ?? null;
    const rules: CabBillingRulesConfig = {
      ...DEFAULT_CAB_BILLING_RULES,
      ...(cfg?.cabBillingRules ?? {}),
    };
    const roster = trip.rosterId ? rosterMap.get(trip.rosterId) ?? null : null;
    const evaluation = evaluateTripCabEligibility({ trip, roster, config: cfg });

    b.allTrips.push(trip);
    b.evaluations.push(evaluation);

    if (evaluation.operatedInDriverApp && trip.date) {
      b.dutyDates.add(trip.date.slice(0, 10));
    }

    // Track Anomaly Queues
    if (evaluation.reconciliationKind === 'TAXI_DEPLOYED') {
      b.taxiDeployedTrips.push({ trip, evaluation });
    } else if (evaluation.reconciliationKind === 'GPS_EXCEPTION') {
      b.gpsExceptionTrips.push({ trip, evaluation });
    } else if (evaluation.reconciliationKind === 'OPERATED_NOT_ALLOCATED') {
      b.operatedNotAllocatedTrips.push({ trip, evaluation });
    } else if (evaluation.reconciliationKind === 'ALLOCATED_NOT_OPERATED') {
      b.allocatedNotOperatedTrips.push({ trip, evaluation });
    } else if (evaluation.reconciliationKind === 'UNAPPROVED_CLOSURE') {
      b.unapprovedClosureTrips.push({ trip, evaluation });
    }

    if (
      trip.guard?.required &&
      trip.guard?.chargeable !== false &&
      !trip.guard?.boarded &&
      !trip.escortVerified
    ) {
      b.guardNotBoardedTrips.push({ trip, evaluation });
    }

    if (!evaluation.billable) continue;

    // Rate evaluation using party-specific rate card (SUB_VENDOR if subvendor cab, else VENDOR) + CLIENT revenue attribution
    const evalRes = evaluateTripThreeWay({
      trip,
      rateCards,
      shift: shiftMap.get(trip.shiftId) ?? null,
      config: cfg,
      guardRules: cfg?.guardRules,
      lockedBy: 'cab-billing-engine',
    });

    const partyEval =
      b.ownerPartyLevel === 'subvendor' && trip.subVendorId
        ? evalRes.subVendor
        : evalRes.vendor;

    const hideConfidentialRateData =
      scopeFilter?.orgType === 'vendor' || scopeFilter?.orgType === 'subvendor';
    const isSubVendorParty = b.ownerPartyLevel === 'subvendor' && Boolean(trip.subVendorId);
    const partyCardId = isSubVendorParty
      ? evalRes.snapshot.subVendorRateCardId
      : evalRes.snapshot.vendorRateCardId;
    const partyRateCard = partyCardId ? rateCards.find((rc) => rc.id === partyCardId) : undefined;
    const isManualGuardMode = (cfg?.guardRules?.guardMode ?? 'MANUAL') !== 'AUTO';
    const isManualTickTrip =
      trip.guard?.source === 'MANUAL_TICK' ||
      trip.guard?.assignmentMode === 'TICKED' ||
      trip.guard?.autoRequiredReason === 'Manual';
    const effectiveChargeOnlyIfBoarded =
      isManualGuardMode && isManualTickTrip
        ? Boolean(cfg?.guardRules?.chargeOnlyIfBoarded)
        : partyRateCard?.clubbingRule?.guardChargeOnlyIfBoarded ??
          (isSubVendorParty
            ? evalRes.snapshot.subVendorGuardChargeOnlyIfBoarded
            : evalRes.snapshot.vendorGuardChargeOnlyIfBoarded) ??
          cfg?.guardRules?.chargeOnlyIfBoarded ??
          false;
    const guardEligible = isTripGuardEligibleForCharge(trip, effectiveChargeOnlyIfBoarded);
    let rateApplied = round2(partyEval.baseRate);
    let guardRouteCharge = guardEligible ? round2(partyEval.guardAmount) : 0;
    let nightCharge = round2(partyEval.nightAmount);
    let waitingCharge = round2(partyEval.waitingAmount);
    let tollParkingCharge = round2(partyEval.tollAmount + partyEval.parkingAmount);
    let deadKmCharge = round2(partyEval.deadKmAmount);
    let otherAddOns = 0;
    let penaltyAmount = round2(partyEval.penaltyAmount);
    let clientRevenueAmount = hideConfidentialRateData
      ? 0
      : round2(evalRes.client.totalAmount);

    if (evaluation.specialCase === 'DRIVER_NO_SHOW' && rules.driverNoShowRule === 'PENALTY') {
      rateApplied = 0;
      guardRouteCharge = 0;
      nightCharge = 0;
      waitingCharge = 0;
      tollParkingCharge = 0;
      deadKmCharge = 0;
      clientRevenueAmount = 0;
      const hasApprovedTaxiDeduction = approvedDeductionTripIds.has(trip.id);
      const resolution = trip.billingOverride?.penaltyResolution ?? null;
      if (hasApprovedTaxiDeduction && resolution !== 'NO_SHOW_PENALTY') {
        penaltyAmount = 0;
        evaluation.flagNotes.push(
          resolution === 'TAXI_DEDUCTION'
            ? 'Approved taxi deduction kept — driver no-show penalty skipped (Admin choice)'
            : 'Warning: Approved taxi deduction exists for this trip — driver no-show penalty NOT applied to avoid double penalty. Choose one in Reconciliation.'
        );
      } else {
        penaltyAmount = round2(rules.driverNoShowPenaltyAmount);
        if (hasApprovedTaxiDeduction && resolution === 'NO_SHOW_PENALTY') {
          suppressedDeductionTripIds.add(trip.id);
          evaluation.flagNotes.push(
            'Driver no-show penalty applied — approved taxi deduction skipped (Admin choice)'
          );
        }
      }
    } else if (evaluation.specialCase === 'CANCELLED_AFTER_DISPATCH') {
      const cancelFee = round2(
        trip.billingOverride?.cancellationCharge ?? rules.cancelledAfterDispatchCharge
      );
      rateApplied = 0;
      guardRouteCharge = 0;
      nightCharge = 0;
      waitingCharge = 0;
      tollParkingCharge = 0;
      deadKmCharge = 0;
      otherAddOns = cancelFee;
    } else if (evaluation.specialCase === 'TAXI_DEPLOYED') {
      const payableMode =
        trip.originalTripPayableMode ??
        trip.taxiDetails?.originalTripPayableMode ??
        'NOT_PAYABLE';
      if (payableMode === 'NOT_PAYABLE') {
        rateApplied = 0;
        guardRouteCharge = 0;
        nightCharge = 0;
        waitingCharge = 0;
        tollParkingCharge = 0;
        deadKmCharge = 0;
        penaltyAmount = 0;
      } else if (payableMode === 'PARTIAL') {
        rateApplied = round2(
          trip.originalTripPayableAmount ?? trip.taxiDetails?.originalTripPayableAmount ?? 0
        );
        guardRouteCharge = 0;
        nightCharge = 0;
        waitingCharge = 0;
        tollParkingCharge = 0;
        deadKmCharge = 0;
      }
    }

    const tripAmountExGuard = round2(
      rateApplied + nightCharge + waitingCharge + tollParkingCharge + deadKmCharge
    );
    const totalTripAmount = round2(
      tripAmountExGuard + guardRouteCharge + otherAddOns - penaltyAmount
    );

    const activeEmployees = (trip.stops ?? []).filter(
      (s) => s.boardingStatus !== 'Cancelled'
    );
    const zoneIdsList = Array.from(
      new Set(
        [...(trip.originalZoneIds ?? []), ...(trip.stops ?? []).map((s) => s.zoneId)].filter(
          (z): z is string => Boolean(z)
        )
      )
    );

    b.tripLines.push({
      tripId: trip.id,
      rosterId: trip.rosterId,
      date: trip.date,
      routeCode: trip.routeCode || trip.routeId || trip.id.slice(0, 8),
      shiftTime:
        trip.shiftTime ||
        (trip.direction === 'DROP'
          ? shiftMap.get(trip.shiftId)?.logoutTime
          : shiftMap.get(trip.shiftId)?.loginTime) ||
        '-',
      direction: trip.direction,
      zoneId: zoneIdsList[0] || '',
      zoneName: getZoneDisplayName(trip, zoneMap),
      employeesCarried: trip.seatsUsed ?? activeEmployees.length,
      employeeNames: activeEmployees.map((s) => s.employeeName),
      plannedKm: round2(resolveOfficialTripBillingKm(trip).km),
      gpsKm:
        trip.gpsKm != null
          ? round2(Number(trip.gpsKm))
          : trip.actualKm != null
          ? round2(Number(trip.actualKm))
          : null,
      gpsVerification: evaluation.gpsVerification,
      specialCase: evaluation.specialCase,
      rateCardName: partyEval.rateCardName || 'Unmapped Rate Card',
      rateApplied,
      guardRouteCharge,
      nightCharge,
      waitingCharge,
      tollParkingCharge,
      deadKmCharge,
      otherAddOns,
      penaltyAmount,
      tripAmountExGuard,
      totalTripAmount,
      clientRevenueAmount,
      note:
        evaluation.flagNotes.length > 0
          ? evaluation.flagNotes.join(' · ')
          : partyEval.found
          ? null
          : 'Rate Missing',
    });
  }

  // Attach Taxi Deductions (Phase 9D) to each cab bucket
  for (const ded of monthDeductions) {
    const b = ensureBucket({
      vehicleId: ded.vehicleId,
      vehicleRegNo: ded.vehicleRegNo,
      ownerPartyId: ded.ownerPartyId || ded.subVendorId || ded.vendorId || 'PLATFORM_FLEET',
      ownerPartyLevel:
        ded.ownerPartyLevel ??
        (ded.subVendorId ? 'subvendor' : ded.vendorId ? 'vendor' : 'platform'),
      parentVendorId: ded.parentVendorId ?? ded.vendorId ?? null,
    });

    const line: CabStatementDeductionLine = {
      deductionId: ded.id,
      date: ded.date,
      tripIds: ded.tripIds ?? [],
      routeCodes: ded.routeCodes ?? [],
      taxiRegNo: ded.taxiRegNo || 'External Taxi',
      reason: ded.reasonLabel || ded.reason,
      remarks: ded.remarks || '',
      status: ded.status,
      amount: round2(Number(ded.amount) || 0),
    };

    const replacedByNoShowPenalty = (ded.tripIds ?? []).some((tid) =>
      suppressedDeductionTripIds.has(tid)
    );
    if (ded.status === 'Approved' || ded.status === 'Applied') {
      if (replacedByNoShowPenalty) {
        b.pendingDeductions.push({
          ...line,
          remarks: `${line.remarks ? `${line.remarks} · ` : ''}Skipped: Admin chose Driver No-Show Penalty instead of taxi deduction.`,
        });
      } else {
        b.deductionLines.push(line);
      }
    } else if (ded.status === 'Pending Approval' || ded.status === 'Disputed') {
      b.pendingDeductions.push(line);
    }
  }

  // Convert buckets into statements & reconciliation rows (with tenant filtering)
  const cabStatements: CabMonthlyStatementRecord[] = [];
  const reconciliationRows: CabReconciliationRow[] = [];

  for (const b of buckets.values()) {
    // Tenant Isolation:
    // - subvendor: only cabs where ownerPartyId === orgId
    // - vendor: cabs where ownerPartyId === orgId OR parentVendorId === orgId
    if (scopeFilter?.orgType === 'subvendor' && b.ownerPartyId !== scopeFilter.orgId) {
      continue;
    }
    if (
      scopeFilter?.orgType === 'vendor' &&
      b.ownerPartyId !== scopeFilter.orgId &&
      b.parentVendorId !== scopeFilter.orgId
    ) {
      continue;
    }
    if (scopeFilter?.orgType === 'client') {
      continue;
    }

    // Sort trip lines by date then shift
    b.tripLines.sort((a, c) => {
      const dCmp = a.date.localeCompare(c.date);
      if (dCmp !== 0) return dCmp;
      return a.shiftTime.localeCompare(c.shiftTime);
    });

    // Check owner party rate card for MONTHLY_FIXED_PACKAGE
    const partyType: 'VENDOR' | 'SUB_VENDOR' =
      b.ownerPartyLevel === 'subvendor' ? 'SUB_VENDOR' : 'VENDOR';
    const ownerRateCard =
      b.ownerPartyId !== 'PLATFORM_FLEET'
        ? resolvePartyActiveRateCard({
            partyType,
            partyId: b.ownerPartyId,
            rateCards,
            monthPrefix: billingMonth,
          })
        : null;

    const billingModel = ownerRateCard?.billingModel ?? 'PER_TRIP_ZONE';
    const pkg = ownerRateCard?.monthlyPackage ?? null;

    const totalTrips = b.tripLines.length;
    const totalPlannedKm = round2(b.tripLines.reduce((s, t) => s + t.plannedKm, 0));
    const totalGpsKm = round2(
      b.tripLines.reduce((s, t) => s + (t.gpsKm != null ? t.gpsKm : t.plannedKm), 0)
    );

    const perTripExGuardSum = round2(
      b.tripLines.reduce((s, t) => s + t.tripAmountExGuard, 0)
    );

    let packageFee = 0;
    let minGuaranteedKm = 0;
    let minGuaranteedTrips = 0;
    let extraKm = 0;
    let extraKmCharge = 0;
    let extraTrips = 0;
    let extraTripsCharge = 0;
    let tripAmountsExGuardTotal = perTripExGuardSum;

    if (
      billingModel === 'MONTHLY_FIXED_PACKAGE' &&
      pkg &&
      (totalTrips > 0 || b.dutyDates.size > 0)
    ) {
      packageFee = round2(Number(pkg.fee) || 0);
      minGuaranteedKm = round2(Number(pkg.minGuaranteedKm) || 0);
      minGuaranteedTrips = Math.max(0, Math.round(Number(pkg.minGuaranteedTrips) || 0));
      extraKm = Math.max(0, round2(totalGpsKm - minGuaranteedKm));
      extraKmCharge = round2(extraKm * (Number(pkg.extraPerKm) || 0));
      extraTrips = Math.max(0, totalTrips - minGuaranteedTrips);
      extraTripsCharge = round2(extraTrips * (Number(pkg.extraPerTrip) || 0));
      tripAmountsExGuardTotal = round2(packageFee + extraKmCharge + extraTripsCharge);
    }

    const guardLines = b.tripLines.filter((t) => t.guardRouteCharge > 0);
    const guardRoutesCount = guardLines.length;
    const guardChargesTotal = round2(
      b.tripLines.reduce((s, t) => s + t.guardRouteCharge, 0)
    );
    const otherAddOnsTotal = round2(b.tripLines.reduce((s, t) => s + t.otherAddOns, 0));
    const penaltiesTotal = round2(b.tripLines.reduce((s, t) => s + t.penaltyAmount, 0));
    const taxiDeductionsTotal = round2(b.deductionLines.reduce((s, d) => s + d.amount, 0));
    const pendingDeductionsTotal = round2(
      b.pendingDeductions.reduce((s, d) => s + d.amount, 0)
    );

    // Exact Cab Formula:
    // sum(trip amounts ex-guard) + guard route charges + other add-ons - penalties - Taxi deductions = net payable for the cab
    const netPayable = round2(
      tripAmountsExGuardTotal +
        guardChargesTotal +
        otherAddOnsTotal -
        penaltiesTotal -
        taxiDeductionsTotal
    );

    // Date-grouped trips
    const byDateMap = new Map<string, CabStatementTripLine[]>();
    for (const line of b.tripLines) {
      const list = byDateMap.get(line.date) ?? [];
      list.push(line);
      byDateMap.set(line.date, list);
    }
    const tripsByDate = Array.from(byDateMap.entries())
      .sort(([d1], [d2]) => d1.localeCompare(d2))
      .map(([date, list]) => ({
        date,
        trips: list,
        dayTotal: round2(list.reduce((s, t) => s + t.totalTripAmount, 0)),
      }));

    // Analytics metrics
    const dutyDays = Math.min(daysInMonth, b.dutyDates.size);
    const idleDays = Math.max(0, daysInMonth - dutyDays);
    const tripsPerDay = dutyDays > 0 ? round2(totalTrips / dutyDays) : 0;
    const kmPerDay = dutyDays > 0 ? round2(totalGpsKm / dutyDays) : 0;

    const totalSeatsUsed = b.tripLines.reduce((s, t) => s + t.employeesCarried, 0);
    const totalSeatsCapacity = totalTrips * Math.max(1, b.seatingCapacity);
    const seatUtilizationPct =
      totalSeatsCapacity > 0
        ? Math.min(100, round2((totalSeatsUsed / totalSeatsCapacity) * 100))
        : 0;

    const isVendorSideScope =
      scopeFilter?.orgType === 'vendor' || scopeFilter?.orgType === 'subvendor';
    const clientRevenueTotal = isVendorSideScope
      ? 0
      : round2(b.tripLines.reduce((s, t) => s + t.clientRevenueAmount, 0));
    const marginAmount = isVendorSideScope
      ? 0
      : round2(clientRevenueTotal - netPayable);
    const marginPct = isVendorSideScope
      ? 0
      : clientRevenueTotal > 0
      ? round2((marginAmount / clientRevenueTotal) * 100)
      : 0;

    cabStatements.push({
      cabKey: b.cabKey,
      vehicleId: b.vehicleId,
      vehicleRegNo: b.vehicleRegNo,
      vehicleTypeId: b.vehicleTypeId,
      vehicleTypeName: b.vehicleTypeName,
      seatingCapacity: b.seatingCapacity,
      ownerPartyId: b.ownerPartyId,
      ownerPartyName: b.ownerPartyName,
      ownerPartyLevel: b.ownerPartyLevel,
      parentVendorId: b.parentVendorId,
      parentVendorName: b.parentVendorName,
      drivers: Array.from(b.driverNames),
      dutyDays,
      daysInMonth,
      idleDays,
      totalTrips,
      totalGpsKm,
      totalPlannedKm,
      billingModel,
      rateCardName: isVendorSideScope
        ? null
        : ownerRateCard?.name ?? b.tripLines[0]?.rateCardName ?? null,
      packageFee,
      minGuaranteedKm,
      minGuaranteedTrips,
      extraKm,
      extraKmCharge,
      extraTrips,
      extraTripsCharge,
      tripsByDate,
      tripLines: b.tripLines,
      tripAmountsExGuardTotal,
      guardRoutesCount,
      guardChargesTotal,
      otherAddOnsTotal,
      penaltiesTotal,
      deductionLines: b.deductionLines.sort((a, c) => a.date.localeCompare(c.date)),
      taxiDeductionsTotal,
      pendingDeductionsTotal,
      netPayable,
      clientRevenueTotal,
      marginAmount,
      marginPct,
      tripsPerDay,
      kmPerDay,
      seatUtilizationPct,
    });

    // Build Reconciliation Row
    const allocatedCount = b.evaluations.filter(
      (e) => e.allocatedThroughPublishedRoster
    ).length;
    const operatedCount = b.evaluations.filter((e) => e.operatedInDriverApp).length;
    const gpsVerifiedCount = b.evaluations.filter(
      (e) => e.gpsVerification === 'GPS Verified' || e.gpsVerification === 'GPS Exempt'
    ).length;
    const billableCount = b.evaluations.filter((e) => e.billable).length;
    const excludedEvals = b.evaluations.filter((e) => !e.billable);
    const excludedSummary = Array.from(
      new Set(excludedEvals.flatMap((e) => e.exclusionReasons))
    );

    const anomalyCount =
      b.taxiDeployedTrips.length +
      b.guardNotBoardedTrips.length +
      b.allocatedNotOperatedTrips.length +
      b.operatedNotAllocatedTrips.length +
      b.gpsExceptionTrips.length +
      b.unapprovedClosureTrips.length +
      b.pendingDeductions.length;

    reconciliationRows.push({
      cabKey: b.cabKey,
      vehicleId: b.vehicleId,
      vehicleRegNo: b.vehicleRegNo,
      vehicleTypeName: b.vehicleTypeName,
      ownerPartyId: b.ownerPartyId,
      ownerPartyName: b.ownerPartyName,
      ownerPartyLevel: b.ownerPartyLevel,
      allocatedCount,
      operatedCount,
      gpsVerifiedCount,
      billableCount,
      excludedCount: excludedEvals.length,
      excludedSummary,
      taxiDeployedTrips: b.taxiDeployedTrips,
      guardNotBoardedTrips: b.guardNotBoardedTrips,
      allocatedNotOperatedTrips: b.allocatedNotOperatedTrips,
      operatedNotAllocatedTrips: b.operatedNotAllocatedTrips,
      gpsExceptionTrips: b.gpsExceptionTrips,
      unapprovedClosureTrips: b.unapprovedClosureTrips,
      pendingDisputedDeductions: b.pendingDeductions,
      anomalyCount,
      evaluations: b.evaluations,
    });
  }

  cabStatements.sort((a, b) => b.netPayable - a.netPayable || a.vehicleRegNo.localeCompare(b.vehicleRegNo));
  reconciliationRows.sort((a, b) => b.anomalyCount - a.anomalyCount || a.vehicleRegNo.localeCompare(b.vehicleRegNo));

  // Build Vendor & Sub-Vendor Roll-Ups
  const buildRollups = (level: 'vendor' | 'subvendor'): CabPartyRollupSummary[] => {
    const groups = new Map<string, CabMonthlyStatementRecord[]>();
    for (const cab of cabStatements) {
      if (cab.ownerPartyLevel !== level) continue;
      const list = groups.get(cab.ownerPartyId) ?? [];
      list.push(cab);
      groups.set(cab.ownerPartyId, list);
    }
    return Array.from(groups.entries())
      .map(([partyId, cabs]) => {
        const partyRec = vendorMap.get(partyId);
        const partyName =
          partyRec?.tradeName || partyRec?.legalName || cabs[0]?.ownerPartyName || partyId;
        const tripsExGuardTotal = round2(cabs.reduce((s, c) => s + c.tripAmountsExGuardTotal, 0));
        const guardRoutesCount = cabs.reduce((s, c) => s + c.guardRoutesCount, 0);
        const guardChargesTotal = round2(cabs.reduce((s, c) => s + c.guardChargesTotal, 0));
        const otherAddOnsTotal = round2(cabs.reduce((s, c) => s + c.otherAddOnsTotal, 0));
        const penaltiesTotal = round2(cabs.reduce((s, c) => s + c.penaltiesTotal, 0));
        const taxiDeductionsTotal = round2(cabs.reduce((s, c) => s + c.taxiDeductionsTotal, 0));
        const netPayable = round2(cabs.reduce((s, c) => s + c.netPayable, 0));
        const clientRevenueTotal = round2(cabs.reduce((s, c) => s + c.clientRevenueTotal, 0));
        const marginAmount = round2(clientRevenueTotal - netPayable);
        const marginPct =
          clientRevenueTotal > 0 ? round2((marginAmount / clientRevenueTotal) * 100) : 0;

        return {
          partyId,
          partyName,
          partyLevel: level,
          parentVendorId: partyRec?.parentVendorId ?? cabs[0]?.parentVendorId ?? null,
          cabCount: cabs.length,
          dutyDaysTotal: cabs.reduce((s, c) => s + c.dutyDays, 0),
          tripCount: cabs.reduce((s, c) => s + c.totalTrips, 0),
          totalKm: round2(cabs.reduce((s, c) => s + c.totalGpsKm, 0)),
          tripsExGuardTotal,
          guardRoutesCount,
          guardChargesTotal,
          otherAddOnsTotal,
          penaltiesTotal,
          taxiDeductionsTotal,
          netPayable,
          clientRevenueTotal,
          marginAmount,
          marginPct,
          cabs,
        };
      })
      .sort((a, b) => b.netPayable - a.netPayable);
  };

  return {
    billingMonth,
    cabStatements,
    vendorRollups: buildRollups('vendor'),
    subVendorRollups: buildRollups('subvendor'),
    reconciliationRows,
  };
}

/**
 * Deterministic worked example of a single cab running 3 trips across different zones
 * in one month, showcasing base rates, guard route charge, night/waiting/toll, SLA penalty,
 * and an approved Phase 9D Taxi replacement deduction feeding the exact Cab Formula.
 */
export function buildWorkedCabBillingExample(): CabMonthlyStatementRecord {
  const trip1Base = 950; // Zone A (Dwarka) Sedan Pickup Day
  const trip1ExGuard = trip1Base;

  const trip2Base = 1150; // Zone B (Rohini) Night Drop + Guard + Waiting + Toll
  const trip2Night = 200;
  const trip2Waiting = 100; // 30 min wait (15 free, 1x 15m block @ 100)
  const trip2Toll = 60;
  const trip2Guard = 300; // Guard required, chargeable & boarded
  const trip2ExGuard = round2(trip2Base + trip2Night + trip2Waiting + trip2Toll);

  const trip3Base = 1350; // Zone C (IGI Airport Corridor) Clubbed Pickup (Highest Zone Once) + Late Penalty
  const trip3Penalty = 150;
  const trip3ExGuard = trip3Base;

  const tripLines: CabStatementTripLine[] = [
    {
      tripId: 'EX-TRIP-01',
      rosterId: 'ROS-2026-12-04',
      date: '2026-12-04',
      routeCode: 'RT-04-P1',
      shiftTime: '09:00',
      direction: 'PICKUP',
      zoneId: 'zone_dwarka',
      zoneName: 'Zone A (Dwarka)',
      employeesCarried: 4,
      employeeNames: ['Aarav S.', 'Meera N.', 'Kiran P.', 'Divya R.'],
      plannedKm: 18.4,
      gpsKm: 18.9,
      gpsVerification: 'GPS Verified',
      specialCase: 'NONE',
      rateCardName: 'Metro Fleet Vendor FY26',
      rateApplied: trip1Base,
      guardRouteCharge: 0,
      nightCharge: 0,
      waitingCharge: 0,
      tollParkingCharge: 0,
      deadKmCharge: 0,
      otherAddOns: 0,
      penaltyAmount: 0,
      tripAmountExGuard: trip1ExGuard,
      totalTripAmount: trip1ExGuard,
      clientRevenueAmount: 1200,
      note: null,
    },
    {
      tripId: 'EX-TRIP-02',
      rosterId: 'ROS-2026-12-09',
      date: '2026-12-09',
      routeCode: 'RT-09-D4',
      shiftTime: '22:30',
      direction: 'DROP',
      zoneId: 'zone_rohini',
      zoneName: 'Zone B (Rohini)',
      employeesCarried: 3,
      employeeNames: ['Rohan M.', 'Priya K.', 'Sneha V.'],
      plannedKm: 26.0,
      gpsKm: 26.8,
      gpsVerification: 'GPS Verified',
      specialCase: 'NONE',
      rateCardName: 'Metro Fleet Vendor FY26',
      rateApplied: trip2Base,
      guardRouteCharge: trip2Guard,
      nightCharge: trip2Night,
      waitingCharge: trip2Waiting,
      tollParkingCharge: trip2Toll,
      deadKmCharge: 0,
      otherAddOns: 0,
      penaltyAmount: 0,
      tripAmountExGuard: trip2ExGuard,
      totalTripAmount: round2(trip2ExGuard + trip2Guard),
      clientRevenueAmount: 2150,
      note: 'Guard boarded · Night + 30m Wait + Expressway Toll',
    },
    {
      tripId: 'EX-TRIP-03',
      rosterId: 'ROS-2026-12-14',
      date: '2026-12-14',
      routeCode: 'RT-14-P2',
      shiftTime: '08:00',
      direction: 'PICKUP',
      zoneId: 'zone_airport',
      zoneName: 'Zone C (IGI Airport / Aerocity)',
      employeesCarried: 4,
      employeeNames: ['Vikram J.', 'Neha T.', 'Suresh B.', 'Ananya G.'],
      plannedKm: 34.5,
      gpsKm: 35.1,
      gpsVerification: 'GPS Verified',
      specialCase: 'CLUBBED',
      rateCardName: 'Metro Fleet Vendor FY26',
      rateApplied: trip3Base,
      guardRouteCharge: 0,
      nightCharge: 0,
      waitingCharge: 0,
      tollParkingCharge: 0,
      deadKmCharge: 0,
      otherAddOns: 0,
      penaltyAmount: trip3Penalty,
      tripAmountExGuard: trip3ExGuard,
      totalTripAmount: round2(trip3ExGuard - trip3Penalty),
      clientRevenueAmount: 1750,
      note: 'Clubbed (Highest Zone Once) · Late arrival SLA penalty -₹150',
    },
  ];

  const deductionLines: CabStatementDeductionLine[] = [
    {
      deductionId: 'DED-EX-01',
      date: '2026-12-16',
      tripIds: ['EX-TRIP-04'],
      routeCodes: ['RT-16-P3'],
      taxiRegNo: 'DL-01-TAXI-8891',
      reason: 'Driver Rejected / Delayed Pickup',
      remarks: 'Cab unavailable for 07:30 pickup; external taxi deployed at ₹850',
      status: 'Approved',
      amount: 850,
    },
  ];

  const tripAmountsExGuardTotal = round2(trip1ExGuard + trip2ExGuard + trip3ExGuard); // 950 + 1510 + 1350 = 3810
  const guardChargesTotal = trip2Guard; // 300
  const otherAddOnsTotal = 0;
  const penaltiesTotal = trip3Penalty; // 150
  const taxiDeductionsTotal = 850;
  const netPayable = round2(
    tripAmountsExGuardTotal + guardChargesTotal + otherAddOnsTotal - penaltiesTotal - taxiDeductionsTotal
  ); // 3810 + 300 + 0 - 150 - 850 = 3110
  const clientRevenueTotal = 1200 + 2150 + 1750; // 5100
  const marginAmount = round2(clientRevenueTotal - netPayable); // 1990

  return {
    cabKey: 'EX_DL01AB1234',
    vehicleId: 'veh_ex_1',
    vehicleRegNo: 'DL-01-AB-1234',
    vehicleTypeId: 'vt_sedan',
    vehicleTypeName: 'Sedan (4-Seater)',
    seatingCapacity: 4,
    ownerPartyId: 'vnd_metro',
    ownerPartyName: 'Metro Fleet Services',
    ownerPartyLevel: 'vendor',
    parentVendorId: null,
    parentVendorName: null,
    drivers: ['Ramesh Kumar'],
    dutyDays: 3,
    daysInMonth: 31,
    idleDays: 28,
    totalTrips: 3,
    totalGpsKm: 80.8,
    totalPlannedKm: 78.9,
    billingModel: 'PER_TRIP_ZONE',
    rateCardName: 'Metro Fleet Vendor FY26',
    packageFee: 0,
    minGuaranteedKm: 0,
    minGuaranteedTrips: 0,
    extraKm: 0,
    extraKmCharge: 0,
    extraTrips: 0,
    extraTripsCharge: 0,
    tripsByDate: tripLines.map((t) => ({
      date: t.date,
      trips: [t],
      dayTotal: t.totalTripAmount,
    })),
    tripLines,
    tripAmountsExGuardTotal,
    guardRoutesCount: 1,
    guardChargesTotal,
    otherAddOnsTotal,
    penaltiesTotal,
    deductionLines,
    taxiDeductionsTotal,
    pendingDeductionsTotal: 0,
    netPayable,
    clientRevenueTotal,
    marginAmount,
    marginPct: round2((marginAmount / clientRevenueTotal) * 100),
    tripsPerDay: 1,
    kmPerDay: 26.93,
    seatUtilizationPct: 91.67,
  };
}
