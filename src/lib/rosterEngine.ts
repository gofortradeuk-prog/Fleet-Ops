import type { VendorRecord } from '../types/auth';
import type { EmployeeRecord } from '../types/employee';
import type {
  DriverRecord,
  FleetAvailabilityRecord,
  VehicleRecord,
} from '../types/fleet';
import {
  DEFAULT_GUARD_RULES,
  type GuardRecord,
  type GuardRulesConfig,
  type RouteGuardInfo,
} from '../types/guard';
import type {
  ShiftRecord,
  SiteRecord,
  VehicleTypeRecord,
  ZoneRecord,
} from '../types/masters';
import { calculateDetourDistanceKm } from './detourDistance';
import {
  DEFAULT_CAB_BILLING_RULES,
  type ClubCandidate,
  type DistanceMatrixEntry,
  type DistanceMatrixLookup,
  type EmployeeTravelDelta,
  type FleetGapRow,
  type FleetGapSummary,
  type RosterConfigRecord,
  type RosterDirection,
  type RosterRoute,
  type RosterStop,
  type UploadedRosterRow,
  type VendorAllocationRule,
} from '../types/roster';

export function buildDefaultRosterConfig(clientId: string): Omit<
  RosterConfigRecord,
  'isActive' | 'isDeleted' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
> {
  return {
    id: clientId,
    clientId,
    maxSeatsPerVehicle: 12,
    maxRouteDurationMin: 90,
    maxDetourMin: 15,
    maxDetourKm: 8,
    maxEmployeesPerRoute: 12,
    pickupWindowMinBeforeShift: 75,
    maxWaitMinAtPickup: 3,
    avgCitySpeedKmph: 24,
    femaleNotFirstPickupNight: true,
    femaleNotLastDropNight: true,
    escortMandatoryNight: false,
    allowSingleFemaleNight: false,
    clubbingMaxShiftGapMin: 30,
    timeBandWidthMin: 30,
    adjacentZoneMaxKm: 10,
    useGoogleDistanceMatrix: false,
    allowVehicleUpsizing: true,
    requireTripClosureApproval: true,
    enableTripOtp: false,
    driverAcceptTimeoutMin: 30,
    enableDriverPhoneOtp: false,
    emergencyContactPhones: [],
    trackingLeadMinBeforeStart: 15,
    gpsUpdateIntervalSec: 12,
    gpsUpdateDistanceM: 50,
    geofenceRadiusM: 100,
    trackRetentionDays: 90,
    lateStartAlertMin: 15,
    noSignalAlertMin: 5,
    routeDeviationMaxM: 1000,
    overspeedLimitKmph: 80,
    longStopAlertMin: 10,
    etaBufferAlertMin: 10,
    kmVarianceThresholdPct: 10,
    alertRepeatIntervalSec: 25,
    escalationMin: 3,
    idleThresholdMin: 30,
    maxDutyHours: 12,
    snoozeDurationMin: 5,
    defaultSoundVolumePct: 80,
    allowDutyCompleteOnlyWhenAllDropped: true,
    billDeadKmPerRateCard: false,
    taxiAutoApproveLimit: 2000,
    taxiDisputeWindowDays: 7,
    repeatDenialDelayAlertCount: 3,
    defaultTripPayableByReason: {
      CAB_DENIED: 'NOT_PAYABLE',
      DRIVER_DENIED: 'NOT_PAYABLE',
      DRIVER_LATE_PICKUP: 'NOT_PAYABLE',
      DRIVER_LATE_DROP: 'PARTIAL',
      BREAKDOWN_VEHICLE_ISSUE: 'NOT_PAYABLE',
      DRIVER_NO_SHOW: 'NOT_PAYABLE',
      OTHER: 'NOT_PAYABLE',
    },
    billClientUsingTaxiVehicleType: false,
    deductTaxiFromParentVendorToo: false,
    deductTaxiBeforeGst: false,
    notifyEmployeesOnTaxiDeploy: true,
    messagingCountryCode: '+91',
    hindiScript: 'roman',
    includeDriverPhoneInEmpMsg: true,
    includeEmpPhoneInDriverMsg: false,
    arrivalAlertMin: 10,
    arrivalAlertDistanceM: 1500,
    delayBufferMin: 10,
    pickupReminderLeadMin: 45,
    autoPrepareOnPublish: true,
    autoPrepareOnDriverChange: true,
    autoPrepareOnTaxiDeploy: true,
    autoPrepareOnCancel: true,
    quietHoursEnabled: false,
    quietHoursStart: '22:00',
    quietHoursEnd: '06:00',
    guardRules: { ...DEFAULT_GUARD_RULES },
    cabBillingRules: { ...DEFAULT_CAB_BILLING_RULES },
    vendorAllocations: [],
  };
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function makeDistanceKey(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): string {
  return `${lat1.toFixed(4)},${lng1.toFixed(4)}->${lat2.toFixed(4)},${lng2.toFixed(4)}`;
}

export function getSegmentTravel(
  lat1: number | null | undefined,
  lng1: number | null | undefined,
  lat2: number | null | undefined,
  lng2: number | null | undefined,
  avgCitySpeedKmph = 24,
  matrix?: DistanceMatrixLookup
): DistanceMatrixEntry {
  if (
    typeof lat1 !== 'number' ||
    typeof lng1 !== 'number' ||
    typeof lat2 !== 'number' ||
    typeof lng2 !== 'number' ||
    !Number.isFinite(lat1) ||
    !Number.isFinite(lng1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lng2)
  ) {
    // Graceful fallback when coordinates are missing on an employee row
    return { km: 3.5, min: 10 };
  }

  if (matrix) {
    const key = makeDistanceKey(lat1, lng1, lat2, lng2);
    if (matrix[key]) {
      return matrix[key];
    }
  }

  const straightKm = haversineKm(lat1, lng1, lat2, lng2);
  const roadKm = Math.round(straightKm * 1.28 * 100) / 100;
  const safeSpeed = Math.max(8, avgCitySpeedKmph || 24);
  const min = Math.max(1, Math.round((roadKm / safeSpeed) * 60));
  return { km: roadKm, min };
}

export function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = (hhmm || '09:00').split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 9 * 60;
  return h * 60 + m;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function isTimeInNightWindow(
  hhmm: string,
  nightStartHHmm = '20:00',
  nightEndHHmm = '06:00'
): boolean {
  const t = parseTimeToMinutes(hhmm);
  const start = parseTimeToMinutes(nightStartHHmm);
  const end = parseTimeToMinutes(nightEndHHmm);
  if (start <= end) {
    return t >= start && t <= end;
  }
  return t >= start || t <= end;
}

export function mergeGuardRules(config?: Partial<RosterConfigRecord> | null): GuardRulesConfig {
  const raw = config?.guardRules;
  return {
    ...DEFAULT_GUARD_RULES,
    ...(raw ?? {}),
    guardMode: raw?.guardMode === 'AUTO' ? 'AUTO' : 'MANUAL',
    showGuardAdvisory: raw?.showGuardAdvisory !== false,
    chargeOnlyIfBoarded: Boolean(raw?.chargeOnlyIfBoarded ?? DEFAULT_GUARD_RULES.chargeOnlyIfBoarded),
    chargeableByDefault: raw?.chargeableByDefault !== false,
    mandateShiftIds: Array.isArray(raw?.mandateShiftIds)
      ? raw!.mandateShiftIds
      : [],
  };
}

export function evaluateRouteGuardRequirement(params: {
  employees: EmployeeRecord[];
  stops?: RosterStop[];
  shift: ShiftRecord;
  site: SiteRecord;
  zonesById: Map<string, ZoneRecord>;
  config: RosterConfigRecord;
  uploadedRows?: UploadedRosterRow[];
}): { required: boolean; autoReason: string | null; advisoryReason: string | null } {
  const { employees, stops, shift, site, zonesById, config, uploadedRows } = params;
  const rules = mergeGuardRules(config);
  const nightShift = Boolean(shift.nightFlag);
  const shiftLoginInNight = isTimeInNightWindow(
    shift.loginTime || '09:00',
    rules.nightStartTime,
    rules.nightEndTime
  );
  const shiftLogoutInNight = isTimeInNightWindow(
    shift.logoutTime || '18:00',
    rules.nightStartTime,
    rules.nightEndTime
  );
  const shiftInNightWindow = shiftLoginInNight || shiftLogoutInNight;
  const anyStopInNightWindow = (stops ?? []).some((s) =>
    isTimeInNightWindow(s.plannedTime, rules.nightStartTime, rules.nightEndTime)
  );
  const hasFemale = employees.some((e) => e.gender === 'Female');
  const uploadedGuardEmpIds = new Set(
    (uploadedRows ?? []).filter((r) => r.guardRequired).map((r) => r.employeeDocId)
  );

  // Compute the rule match reason (used for AUTO mode OR as an optional yellow advisory in MANUAL mode)
  let matchedReason: string | null = null;
  if (employees.some((e) => e.escortRequired || uploadedGuardEmpIds.has(e.id))) {
    matchedReason = 'Employee / Daily Roster Guard flag';
  } else if (employees.some((e) => zonesById.get(e.zoneId)?.guardMandatory)) {
    matchedReason = 'Mandatory Guard Zone';
  } else if (rules.mandateShiftIds.includes(shift.id)) {
    matchedReason = `Mandated Shift (${shift.name})`;
  } else if (rules.mandateAllRoutesOnNightShift && (nightShift || shiftInNightWindow)) {
    matchedReason = 'All night-shift routes require Guard';
  } else if (
    hasFemale &&
    ((rules.femaleNightWindowEnabled &&
      (nightShift || shiftInNightWindow || anyStopInNightWindow)) ||
      (nightShift && (config.escortMandatoryNight || site.rules?.escortMandatoryNight)))
  ) {
    matchedReason = `Night route with a female employee (${rules.nightStartTime}–${rules.nightEndTime}). Tick Guard if the client requires one.`;
  }

  // In MANUAL mode nothing sets a guard automatically; return only optional advisory text.
  if (rules.guardMode !== 'AUTO') {
    return {
      required: false,
      autoReason: null,
      advisoryReason: rules.showGuardAdvisory !== false ? matchedReason : null,
    };
  }

  if (matchedReason) {
    return { required: true, autoReason: matchedReason, advisoryReason: null };
  }
  return { required: false, autoReason: null, advisoryReason: null };
}

export function buildDefaultRouteGuardInfo(params: {
  required: boolean;
  autoReason: string | null;
  advisoryReason?: string | null;
  existingGuard?: RouteGuardInfo | null;
  stops: RosterStop[];
  site: SiteRecord;
  shift: ShiftRecord;
  direction: RosterDirection;
  guardRules: GuardRulesConfig;
}): RouteGuardInfo {
  const {
    required,
    autoReason,
    advisoryReason = null,
    existingGuard,
    stops,
    site,
    shift,
    direction,
    guardRules,
  } = params;

  const manualRequired = Boolean(
    existingGuard?.required &&
      (existingGuard.autoRequiredReason === 'Manual' ||
        existingGuard.assignmentMode === 'TICKED' ||
        existingGuard.source === 'MANUAL_TICK')
  );
  const finalRequired = required || manualRequired;
  const defaultPickupPoint =
    direction === 'PICKUP'
      ? stops[0]?.address || site.address || site.name
      : site.address || site.name;
  const defaultPickupTime =
    direction === 'PICKUP'
      ? stops[0]?.plannedTime || shift.loginTime
      : shift.logoutTime;

  if (!finalRequired) {
    return {
      required: false,
      source: null,
      autoRequiredReason: null,
      advisoryReason: advisoryReason ?? existingGuard?.advisoryReason ?? null,
      assignmentMode: 'NONE',
      guardId: null,
      guardName: null,
      guardPhone: null,
      suppliedBy: null,
      supplierId: null,
      pickupPoint: '',
      pickupTime: '',
      status: 'Not Required',
      boarded: false,
      boardedAt: null,
      notBoardedReason: null,
      chargeable: false,
      tickedBy: null,
      tickedAt: null,
      remark: existingGuard?.remark ?? null,
    };
  }

  const assignmentMode =
    existingGuard && existingGuard.assignmentMode !== 'NONE'
      ? existingGuard.assignmentMode
      : manualRequired
      ? 'TICKED'
      : 'NONE';

  const status = existingGuard?.boarded
    ? 'Boarded'
    : assignmentMode === 'NAMED_GUARD' || assignmentMode === 'VENDOR_TO_ASSIGN'
    ? 'Assigned'
    : 'Required';

  const resolvedSource =
    existingGuard?.source ?? (manualRequired || assignmentMode === 'TICKED' ? 'MANUAL_TICK' : 'AUTO');

  return {
    required: true,
    source: resolvedSource,
    autoRequiredReason: autoReason || existingGuard?.autoRequiredReason || 'Manual',
    advisoryReason: advisoryReason ?? existingGuard?.advisoryReason ?? null,
    assignmentMode,
    guardId: existingGuard?.guardId ?? null,
    guardName: existingGuard?.guardName ?? null,
    guardPhone: existingGuard?.guardPhone ?? null,
    suppliedBy: existingGuard?.suppliedBy ?? null,
    supplierId: existingGuard?.supplierId ?? null,
    pickupPoint: existingGuard?.pickupPoint?.trim() || defaultPickupPoint,
    pickupTime: existingGuard?.pickupTime?.trim() || defaultPickupTime,
    status,
    boarded: Boolean(existingGuard?.boarded),
    boardedAt: existingGuard?.boardedAt ?? null,
    notBoardedReason: existingGuard?.notBoardedReason ?? null,
    chargeable:
      typeof existingGuard?.chargeable === 'boolean' && existingGuard.required
        ? existingGuard.chargeable
        : guardRules.chargeableByDefault,
    tickedBy: existingGuard?.tickedBy ?? null,
    tickedAt: existingGuard?.tickedAt ?? null,
    remark: existingGuard?.remark ?? null,
    ...(existingGuard?.supervisorOverride !== undefined
      ? { supervisorOverride: existingGuard.supervisorOverride }
      : {}),
    ...(existingGuard?.supervisorOverrideReason !== undefined
      ? { supervisorOverrideReason: existingGuard.supervisorOverrideReason }
      : {}),
    ...(existingGuard?.supervisorOverrideBy !== undefined
      ? { supervisorOverrideBy: existingGuard.supervisorOverrideBy }
      : {}),
    ...(existingGuard?.supervisorOverrideAt !== undefined
      ? { supervisorOverrideAt: existingGuard.supervisorOverrideAt }
      : {}),
    ...(existingGuard?.replacedFromGuardId !== undefined
      ? { replacedFromGuardId: existingGuard.replacedFromGuardId }
      : {}),
    ...(existingGuard?.replacedReason !== undefined
      ? { replacedReason: existingGuard.replacedReason }
      : {}),
  };
}

export function selectSmallestSuitableVehicleType(
  passengerCount: number,
  vehicleTypes: VehicleTypeRecord[],
  config: Pick<RosterConfigRecord, 'maxSeatsPerVehicle' | 'maxEmployeesPerRoute'>
): VehicleTypeRecord | null {
  const activeTypes = vehicleTypes
    .filter((vt) => vt.status === 'active' && !vt.isDeleted)
    .sort((a, b) => a.usableSeats - b.usableSeats);

  if (activeTypes.length === 0) return null;

  const maxCap = Math.min(config.maxSeatsPerVehicle, config.maxEmployeesPerRoute);
  const suitable = activeTypes.find(
    (vt) => vt.usableSeats >= passengerCount && vt.usableSeats <= maxCap
  );
  if (suitable) return suitable;

  const fitAny = activeTypes.find((vt) => vt.usableSeats >= passengerCount);
  if (fitAny) return fitAny;

  return activeTypes[activeTypes.length - 1];
}

function twoOptOptimize(
  points: { lat?: number | null; lng?: number | null }[],
  avgSpeed: number,
  matrix?: DistanceMatrixLookup
): number[] {
  const n = points.length;
  const order = Array.from({ length: n }, (_, i) => i);
  if (n <= 3) return order;

  const dist = (i: number, j: number) =>
    getSegmentTravel(
      points[i].lat,
      points[i].lng,
      points[j].lat,
      points[j].lng,
      avgSpeed,
      matrix
    ).km;

  let improved = true;
  let guard = 0;
  while (improved && guard < 20) {
    improved = false;
    guard++;
    // Keep index 0 and index n-1 anchors stable when beneficial, allow inner swap
    for (let i = 0; i < n - 2; i++) {
      for (let j = i + 2; j < n - 1; j++) {
        const dBefore = dist(order[i], order[i + 1]) + dist(order[j], order[j + 1]);
        const dAfter = dist(order[i], order[j]) + dist(order[i + 1], order[j + 1]);
        if (dAfter + 0.05 < dBefore) {
          const reversed = order.slice(i + 1, j + 1).reverse();
          order.splice(i + 1, j - i, ...reversed);
          improved = true;
        }
      }
    }
  }
  return order;
}

export function sequenceAndMetricsForEmployees(params: {
  routeId: string;
  routeCode: string;
  employees: EmployeeRecord[];
  site: SiteRecord;
  shift: ShiftRecord;
  direction: RosterDirection;
  vehicleType: VehicleTypeRecord;
  zonesById: Map<string, ZoneRecord>;
  config: RosterConfigRecord;
  matrix?: DistanceMatrixLookup;
  locked?: boolean;
  existingAllocation?: Pick<
    RosterRoute,
    | 'vendorId'
    | 'subVendorId'
    | 'vehicleId'
    | 'vehicleRegNo'
    | 'driverId'
    | 'driverName'
    | 'driverPhone'
    | 'allocationStatus'
  >;
  existingGuard?: RouteGuardInfo | null;
  uploadedRows?: UploadedRosterRow[];
  isClubbed?: boolean;
  clubGroupId?: string | null;
  originalZoneIds?: string[];
  preserveOrder?: boolean;
}): RosterRoute {
  const {
    routeId,
    routeCode,
    employees,
    site,
    shift,
    direction,
    vehicleType,
    zonesById,
    config,
    matrix,
    locked = false,
    existingAllocation,
    existingGuard,
    uploadedRows,
    isClubbed = false,
    clubGroupId = null,
    originalZoneIds,
    preserveOrder = false,
  } = params;

  const avgSpeed = config.avgCitySpeedKmph || 24;
  const nightShift = Boolean(shift.nightFlag);
  const guardRules = mergeGuardRules(config);
  const safetyWarnings: string[] = [];

  if (employees.length === 0) {
    return {
      id: routeId,
      code: routeCode,
      zoneIds: [],
      primaryZoneId: site.zoneId,
      vehicleTypeId: vehicleType.id,
      vehicleTypeName: vehicleType.name,
      usableSeats: vehicleType.usableSeats,
      stops: [],
      totalKm: 0,
      totalDurationMin: 0,
      seatsUsed: 0,
      escortNeeded: false,
      nightShift,
      safetyWarnings: ['Empty route'],
      locked,
      vendorId: existingAllocation?.vendorId ?? null,
      subVendorId: existingAllocation?.subVendorId ?? null,
      vehicleId: existingAllocation?.vehicleId ?? null,
      vehicleRegNo: existingAllocation?.vehicleRegNo ?? null,
      driverId: existingAllocation?.driverId ?? null,
      driverName: existingAllocation?.driverName ?? null,
      driverPhone: existingAllocation?.driverPhone ?? null,
      allocationStatus: existingAllocation?.allocationStatus ?? 'Unallocated',
      isClubbed,
      clubGroupId,
      originalZoneIds: originalZoneIds ?? [],
      guard: buildDefaultRouteGuardInfo({
        required: false,
        autoReason: null,
        stops: [],
        site,
        shift,
        direction,
        guardRules,
      }),
    };
  }

  let seqEmployees: EmployeeRecord[];
  if (preserveOrder) {
    // Keep the exact manual pickup/drop sequence chosen by the user
    seqEmployees = [...employees];
  } else {
    // Initial ordering: Nearest-neighbour starting from farthest (PICKUP) or closest to site (DROP)
    const remaining = [...employees];
    const withSiteDist = remaining.map((emp) => ({
      emp,
      siteTravel: getSegmentTravel(emp.lat, emp.lng, site.lat, site.lng, avgSpeed, matrix),
    }));

    withSiteDist.sort((a, b) =>
      direction === 'PICKUP'
        ? b.siteTravel.km - a.siteTravel.km
        : a.siteTravel.km - b.siteTravel.km
    );

    const orderedEmployees: EmployeeRecord[] = [];
    const firstItem = withSiteDist.shift()!;
    orderedEmployees.push(firstItem.emp);

    while (withSiteDist.length > 0) {
      const last = orderedEmployees[orderedEmployees.length - 1];
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < withSiteDist.length; i++) {
        const cand = withSiteDist[i].emp;
        const d = getSegmentTravel(last.lat, last.lng, cand.lat, cand.lng, avgSpeed, matrix).km;
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      orderedEmployees.push(withSiteDist.splice(bestIdx, 1)[0].emp);
    }

    // 2-opt refinement on employee stops
    const optIndices = twoOptOptimize(orderedEmployees, avgSpeed, matrix);
    seqEmployees = optIndices.map((idx) => orderedEmployees[idx]);

    // Enforce night safety rules on stop sequence
    if (nightShift) {
      if (direction === 'PICKUP' && config.femaleNotFirstPickupNight && seqEmployees.length > 1) {
        if (seqEmployees[0].gender === 'Female') {
          const nonFemaleIdx = seqEmployees.findIndex((e) => e.gender !== 'Female');
          if (nonFemaleIdx > 0) {
            const [maleStop] = seqEmployees.splice(nonFemaleIdx, 1);
            seqEmployees.unshift(maleStop);
          }
        }
      }
      if (direction === 'DROP' && config.femaleNotLastDropNight && seqEmployees.length > 1) {
        const lastIdx = seqEmployees.length - 1;
        if (seqEmployees[lastIdx].gender === 'Female') {
          let nonFemaleIdx = -1;
          for (let i = lastIdx - 1; i >= 0; i--) {
            if (seqEmployees[i].gender !== 'Female') {
              nonFemaleIdx = i;
              break;
            }
          }
          if (nonFemaleIdx >= 0) {
            const [maleStop] = seqEmployees.splice(nonFemaleIdx, 1);
            seqEmployees.push(maleStop);
          }
        }
      }
    }
  }

  const femaleCount = seqEmployees.filter((e) => e.gender === 'Female').length;

  if (nightShift) {
    if (direction === 'PICKUP' && config.femaleNotFirstPickupNight && seqEmployees[0]?.gender === 'Female') {
      safetyWarnings.push('First pickup on night route is a female employee (all-female route; Guard mandatory).');
    }
    if (
      direction === 'DROP' &&
      config.femaleNotLastDropNight &&
      seqEmployees[seqEmployees.length - 1]?.gender === 'Female'
    ) {
      safetyWarnings.push('Last drop on night route is a female employee (Guard mandatory).');
    }
    if (!config.allowSingleFemaleNight && femaleCount === 1 && seqEmployees.length === 1) {
      safetyWarnings.push('Single female employee alone on night route.');
    }
  }

  // Compute segment distances, durations, and direct site distances
  const segmentPrevKm: number[] = [];
  const segmentPrevMin: number[] = [];
  let totalKm = 0;

  if (direction === 'PICKUP') {
    for (let i = 0; i < seqEmployees.length; i++) {
      if (i === 0) {
        segmentPrevKm.push(0);
        segmentPrevMin.push(0);
      } else {
        const seg = getSegmentTravel(
          seqEmployees[i - 1].lat,
          seqEmployees[i - 1].lng,
          seqEmployees[i].lat,
          seqEmployees[i].lng,
          avgSpeed,
          matrix
        );
        segmentPrevKm.push(seg.km);
        segmentPrevMin.push(seg.min);
        totalKm += seg.km;
      }
    }
    // Final leg: last employee -> office site
    const lastEmp = seqEmployees[seqEmployees.length - 1];
    const lastLeg = getSegmentTravel(
      lastEmp.lat,
      lastEmp.lng,
      site.lat,
      site.lng,
      avgSpeed,
      matrix
    );
    totalKm += lastLeg.km;

    const totalWaitMin = Math.max(0, seqEmployees.length - 1) * config.maxWaitMinAtPickup;
    const totalTravelMin =
      segmentPrevMin.reduce((acc, m) => acc + m, 0) + lastLeg.min + totalWaitMin;

    const shiftLoginMin = parseTimeToMinutes(shift.loginTime);
    const targetSiteArrivalMin = shiftLoginMin - (shift.bufferMinutes || 0);

    // Work backwards from site arrival to assign planned pickup times
    const stopTimesMin = new Array<number>(seqEmployees.length);
    let cursorMin = targetSiteArrivalMin - lastLeg.min;
    for (let i = seqEmployees.length - 1; i >= 0; i--) {
      stopTimesMin[i] = cursorMin;
      if (i > 0) {
        cursorMin -= segmentPrevMin[i] + config.maxWaitMinAtPickup;
      }
    }

    const firstPickupLeadMin = shiftLoginMin - stopTimesMin[0];
    if (firstPickupLeadMin > config.pickupWindowMinBeforeShift) {
      safetyWarnings.push(
        `First pickup (${firstPickupLeadMin} min before shift) exceeds ${config.pickupWindowMinBeforeShift} min window.`
      );
    }

    // Compute remaining distance/time from each stop to site for detour check
    const stops: RosterStop[] = seqEmployees.map((emp, idx) => {
      let routeKmToSite = lastLeg.km;
      let routeMinToSite = lastLeg.min;
      for (let k = idx + 1; k < seqEmployees.length; k++) {
        routeKmToSite += segmentPrevKm[k];
        routeMinToSite += segmentPrevMin[k] + config.maxWaitMinAtPickup;
      }
      const direct = getSegmentTravel(emp.lat, emp.lng, site.lat, site.lng, avgSpeed, matrix);
      const detourOrigin = calculateDetourDistanceKm(emp, 'PICKUP', {
        avgCitySpeedKmph: avgSpeed,
        matrix,
      });
      const detourKm = Math.max(0, Math.round((routeKmToSite - direct.km) * 10) / 10);
      const detourMin = Math.max(0, Math.round(routeMinToSite - direct.min));
      const zone = zonesById.get(emp.zoneId);

      return {
        sequence: idx + 1,
        employeeDocId: emp.id,
        employeeId: emp.employeeId,
        employeeName: emp.name,
        gender: emp.gender,
        phone: emp.phone,
        address: emp.pickupPoint || emp.homeAddress,
        zoneId: emp.zoneId,
        zoneName: zone?.name ?? emp.zoneId,
        lat: emp.lat ?? null,
        lng: emp.lng ?? null,
        plannedTime: formatMinutesToHHMM(stopTimesMin[idx]),
        distanceFromPrevKm: segmentPrevKm[idx],
        travelMinFromPrev: segmentPrevMin[idx],
        detourKm,
        detourMin,
        directKmToSite: direct.km,
        directMinToSite: direct.min,
        detourOriginKm: detourOrigin.km,
        distanceMethod: detourOrigin.method,
        escortRequired: emp.escortRequired,
        specialNeeds: emp.specialNeeds,
      };
    });

    const guardEval = evaluateRouteGuardRequirement({
      employees: seqEmployees,
      stops,
      shift,
      site,
      zonesById,
      config,
      uploadedRows,
    });
    const guard = buildDefaultRouteGuardInfo({
      required: guardEval.required,
      autoReason: guardEval.autoReason,
      advisoryReason: guardEval.advisoryReason,
      existingGuard,
      stops,
      site,
      shift,
      direction,
      guardRules,
    });
    const escortNeeded = Boolean(guard.required);
    const guardSeats = escortNeeded && guardRules.guardOccupiesSeat ? 1 : 0;
    const totalSeatsUsed = seqEmployees.length + guardSeats;

    if (totalTravelMin > config.maxRouteDurationMin) {
      safetyWarnings.push(
        `Route duration (${totalTravelMin} min) exceeds max ${config.maxRouteDurationMin} min.`
      );
    }
    const maxObservedDetourMin = Math.max(0, ...stops.map((s) => s.detourMin));
    const maxObservedDetourKm = Math.max(0, ...stops.map((s) => s.detourKm));
    if (maxObservedDetourMin > config.maxDetourMin) {
      safetyWarnings.push(
        `Max employee detour (${maxObservedDetourMin} min) exceeds ${config.maxDetourMin} min.`
      );
    }
    if (maxObservedDetourKm > config.maxDetourKm) {
      safetyWarnings.push(
        `Max employee detour (${maxObservedDetourKm} km) exceeds ${config.maxDetourKm} km.`
      );
    }
    if (totalSeatsUsed > vehicleType.usableSeats) {
      safetyWarnings.push(
        `Capacity exceeded: ${seqEmployees.length} employee(s)${
          guardSeats ? ' + 1 Guard seat' : ''
        } = ${totalSeatsUsed} seats > ${vehicleType.name} (${vehicleType.usableSeats} seats).`
      );
    }

    const zoneIds = Array.from(new Set(seqEmployees.map((e) => e.zoneId).filter(Boolean)));
    const resolvedOriginalZones =
      originalZoneIds && originalZoneIds.length > 0 ? originalZoneIds : zoneIds;

    return {
      id: routeId,
      code: routeCode,
      zoneIds,
      primaryZoneId: zoneIds[0] ?? site.zoneId,
      vehicleTypeId: vehicleType.id,
      vehicleTypeName: vehicleType.name,
      usableSeats: vehicleType.usableSeats,
      stops,
      totalKm: Math.round(totalKm * 10) / 10,
      totalDurationMin: Math.round(totalTravelMin),
      seatsUsed: totalSeatsUsed,
      escortNeeded,
      nightShift,
      safetyWarnings,
      locked,
      vendorId: existingAllocation?.vendorId ?? null,
      subVendorId: existingAllocation?.subVendorId ?? null,
      vehicleId: existingAllocation?.vehicleId ?? null,
      vehicleRegNo: existingAllocation?.vehicleRegNo ?? null,
      driverId: existingAllocation?.driverId ?? null,
      driverName: existingAllocation?.driverName ?? null,
      driverPhone: existingAllocation?.driverPhone ?? null,
      allocationStatus: existingAllocation?.allocationStatus ?? 'Unallocated',
      isClubbed,
      clubGroupId,
      originalZoneIds: resolvedOriginalZones,
      guard,
    };
  } else {
    // DROP: office site -> stop 1 -> ... -> stop N
    const firstLeg = getSegmentTravel(
      site.lat,
      site.lng,
      seqEmployees[0].lat,
      seqEmployees[0].lng,
      avgSpeed,
      matrix
    );
    segmentPrevKm.push(firstLeg.km);
    segmentPrevMin.push(firstLeg.min);
    totalKm += firstLeg.km;

    for (let i = 1; i < seqEmployees.length; i++) {
      const seg = getSegmentTravel(
        seqEmployees[i - 1].lat,
        seqEmployees[i - 1].lng,
        seqEmployees[i].lat,
        seqEmployees[i].lng,
        avgSpeed,
        matrix
      );
      segmentPrevKm.push(seg.km);
      segmentPrevMin.push(seg.min);
      totalKm += seg.km;
    }

    const shiftLogoutMin = parseTimeToMinutes(shift.logoutTime);
    let cursorMin = shiftLogoutMin;
    let routeKmFromSite = 0;
    let routeMinFromSite = 0;

    const stops: RosterStop[] = seqEmployees.map((emp, idx) => {
      cursorMin += segmentPrevMin[idx] + (idx > 0 ? config.maxWaitMinAtPickup : 0);
      routeKmFromSite += segmentPrevKm[idx];
      routeMinFromSite += segmentPrevMin[idx] + (idx > 0 ? config.maxWaitMinAtPickup : 0);

      const direct = getSegmentTravel(site.lat, site.lng, emp.lat, emp.lng, avgSpeed, matrix);
      const detourOrigin = calculateDetourDistanceKm(emp, 'DROP', {
        avgCitySpeedKmph: avgSpeed,
        matrix,
      });
      const detourKm = Math.max(0, Math.round((routeKmFromSite - direct.km) * 10) / 10);
      const detourMin = Math.max(0, Math.round(routeMinFromSite - direct.min));
      const zone = zonesById.get(emp.zoneId);

      return {
        sequence: idx + 1,
        employeeDocId: emp.id,
        employeeId: emp.employeeId,
        employeeName: emp.name,
        gender: emp.gender,
        phone: emp.phone,
        address: emp.preferredDropPoint || emp.homeAddress,
        zoneId: emp.zoneId,
        zoneName: zone?.name ?? emp.zoneId,
        lat: emp.lat ?? null,
        lng: emp.lng ?? null,
        plannedTime: formatMinutesToHHMM(cursorMin),
        distanceFromPrevKm: segmentPrevKm[idx],
        travelMinFromPrev: segmentPrevMin[idx],
        detourKm,
        detourMin,
        directKmToSite: direct.km,
        directMinToSite: direct.min,
        detourOriginKm: detourOrigin.km,
        distanceMethod: detourOrigin.method,
        escortRequired: emp.escortRequired,
        specialNeeds: emp.specialNeeds,
      };
    });

    const totalTravelMin = routeMinFromSite;
    const guardEval = evaluateRouteGuardRequirement({
      employees: seqEmployees,
      stops,
      shift,
      site,
      zonesById,
      config,
      uploadedRows,
    });
    const guard = buildDefaultRouteGuardInfo({
      required: guardEval.required,
      autoReason: guardEval.autoReason,
      advisoryReason: guardEval.advisoryReason,
      existingGuard,
      stops,
      site,
      shift,
      direction,
      guardRules,
    });
    const escortNeeded = Boolean(guard.required);
    const guardSeats = escortNeeded && guardRules.guardOccupiesSeat ? 1 : 0;
    const totalSeatsUsed = seqEmployees.length + guardSeats;

    if (totalTravelMin > config.maxRouteDurationMin) {
      safetyWarnings.push(
        `Route duration (${totalTravelMin} min) exceeds max ${config.maxRouteDurationMin} min.`
      );
    }
    const maxObservedDetourMin = Math.max(0, ...stops.map((s) => s.detourMin));
    const maxObservedDetourKm = Math.max(0, ...stops.map((s) => s.detourKm));
    if (maxObservedDetourMin > config.maxDetourMin) {
      safetyWarnings.push(
        `Max employee detour (${maxObservedDetourMin} min) exceeds ${config.maxDetourMin} min.`
      );
    }
    if (maxObservedDetourKm > config.maxDetourKm) {
      safetyWarnings.push(
        `Max employee detour (${maxObservedDetourKm} km) exceeds ${config.maxDetourKm} km.`
      );
    }
    if (totalSeatsUsed > vehicleType.usableSeats) {
      safetyWarnings.push(
        `Capacity exceeded: ${seqEmployees.length} employee(s)${
          guardSeats ? ' + 1 Guard seat' : ''
        } = ${totalSeatsUsed} seats > ${vehicleType.name} (${vehicleType.usableSeats} seats).`
      );
    }

    const zoneIds = Array.from(new Set(seqEmployees.map((e) => e.zoneId).filter(Boolean)));
    const resolvedOriginalZones =
      originalZoneIds && originalZoneIds.length > 0 ? originalZoneIds : zoneIds;

    return {
      id: routeId,
      code: routeCode,
      zoneIds,
      primaryZoneId: zoneIds[0] ?? site.zoneId,
      vehicleTypeId: vehicleType.id,
      vehicleTypeName: vehicleType.name,
      usableSeats: vehicleType.usableSeats,
      stops,
      totalKm: Math.round(totalKm * 10) / 10,
      totalDurationMin: Math.round(totalTravelMin),
      seatsUsed: totalSeatsUsed,
      escortNeeded,
      nightShift,
      safetyWarnings,
      locked,
      vendorId: existingAllocation?.vendorId ?? null,
      subVendorId: existingAllocation?.subVendorId ?? null,
      vehicleId: existingAllocation?.vehicleId ?? null,
      vehicleRegNo: existingAllocation?.vehicleRegNo ?? null,
      driverId: existingAllocation?.driverId ?? null,
      driverName: existingAllocation?.driverName ?? null,
      driverPhone: existingAllocation?.driverPhone ?? null,
      allocationStatus: existingAllocation?.allocationStatus ?? 'Unallocated',
      isClubbed,
      clubGroupId,
      originalZoneIds: resolvedOriginalZones,
      guard,
    };
  }
}

export function generateRoutesForRoster(params: {
  employees: EmployeeRecord[];
  existingRoutes: RosterRoute[];
  site: SiteRecord;
  shift: ShiftRecord;
  direction: RosterDirection;
  vehicleTypes: VehicleTypeRecord[];
  zones: ZoneRecord[];
  config: RosterConfigRecord;
  matrix?: DistanceMatrixLookup;
  uploadedRows?: UploadedRosterRow[];
}): RosterRoute[] {
  const {
    employees,
    existingRoutes,
    site,
    shift,
    direction,
    vehicleTypes,
    zones,
    config,
    matrix,
    uploadedRows,
  } = params;

  const zonesById = new Map(zones.map((z) => [z.id, z]));
  const vtById = new Map(vehicleTypes.map((v) => [v.id, v]));
  const empByDocId = new Map(employees.map((e) => [e.id, e]));
  const guardRules = mergeGuardRules(config);

  // Keep locked routes intact
  const lockedRoutes = existingRoutes.filter((r) => r.locked);
  const lockedEmpIds = new Set<string>();
  lockedRoutes.forEach((r) =>
    r.stops.forEach((s) => lockedEmpIds.add(s.employeeDocId))
  );

  // Re-evaluate locked routes against current employee map just in case
  const preservedLockedRoutes = lockedRoutes.map((r) => {
    const routeEmps = r.stops
      .map((s) => empByDocId.get(s.employeeDocId))
      .filter((e): e is EmployeeRecord => Boolean(e));
    if (routeEmps.length === 0) return r;
    const vt =
      vtById.get(r.vehicleTypeId) ??
      selectSmallestSuitableVehicleType(routeEmps.length, vehicleTypes, config);
    if (!vt) return r;
    return sequenceAndMetricsForEmployees({
      routeId: r.id,
      routeCode: r.code,
      employees: routeEmps,
      site,
      shift,
      direction,
      vehicleType: vt,
      zonesById,
      config,
      matrix,
      locked: true,
      existingAllocation: r,
      existingGuard: r.guard,
      uploadedRows,
      isClubbed: r.isClubbed,
      clubGroupId: r.clubGroupId,
      originalZoneIds: r.originalZoneIds,
    });
  });

  const unlockedEmps = employees.filter((e) => !lockedEmpIds.has(e.id));

  // Group unlocked employees by zone first
  const byZone = new Map<string, EmployeeRecord[]>();
  for (const emp of unlockedEmps) {
    const zKey = emp.zoneId || 'UNMAPPED';
    const list = byZone.get(zKey) ?? [];
    list.push(emp);
    byZone.set(zKey, list);
  }

  const activeVehicleTypes = vehicleTypes
    .filter((vt) => vt.status === 'active' && !vt.isDeleted)
    .sort((a, b) => a.usableSeats - b.usableSeats);

  const maxVehicleSeats =
    activeVehicleTypes.length > 0
      ? Math.max(...activeVehicleTypes.map((vt) => vt.usableSeats))
      : 4;
  const maxGroupSize = Math.max(
    1,
    Math.min(config.maxSeatsPerVehicle, config.maxEmployeesPerRoute, maxVehicleSeats)
  );

  const generatedUnlocked: RosterRoute[] = [];
  let routeCounter = preservedLockedRoutes.length + 1;

  const sortedZoneKeys = Array.from(byZone.keys()).sort();
  for (const zoneId of sortedZoneKeys) {
    const pool = [...(byZone.get(zoneId) ?? [])];
    // Sort pool farthest to site first
    pool.sort((a, b) => {
      const da = getSegmentTravel(a.lat, a.lng, site.lat, site.lng, config.avgCitySpeedKmph, matrix).km;
      const db = getSegmentTravel(b.lat, b.lng, site.lat, site.lng, config.avgCitySpeedKmph, matrix).km;
      return db - da;
    });

    while (pool.length > 0) {
      const seed = pool.shift()!;
      const cluster: EmployeeRecord[] = [seed];

      while (pool.length > 0) {
        const currentGuardReq = evaluateRouteGuardRequirement({
          employees: cluster,
          shift,
          site,
          zonesById,
          config,
          uploadedRows,
        }).required;
        const currentSeatUsed =
          cluster.length + (currentGuardReq && guardRules.guardOccupiesSeat ? 1 : 0);
        if (currentSeatUsed >= maxGroupSize || cluster.length >= config.maxEmployeesPerRoute) {
          break;
        }

        const last = cluster[cluster.length - 1];
        // Find nearest employee in same zone
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let i = 0; i < pool.length; i++) {
          const cand = pool[i];
          const d = getSegmentTravel(
            last.lat,
            last.lng,
            cand.lat,
            cand.lng,
            config.avgCitySpeedKmph,
            matrix
          ).km;
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        if (bestIdx < 0) break;

        // Check trial cluster against seat (including Guard seat), duration, and detour limits
        const candidate = pool[bestIdx];
        const trial = [...cluster, candidate];
        const trialGuardReq = evaluateRouteGuardRequirement({
          employees: trial,
          shift,
          site,
          zonesById,
          config,
          uploadedRows,
        }).required;
        const trialSeatsNeeded =
          trial.length + (trialGuardReq && guardRules.guardOccupiesSeat ? 1 : 0);
        if (trialSeatsNeeded > maxGroupSize || trial.length > config.maxEmployeesPerRoute) {
          break;
        }

        const trialVt = selectSmallestSuitableVehicleType(trialSeatsNeeded, vehicleTypes, config);
        if (!trialVt) break;

        const trialRoute = sequenceAndMetricsForEmployees({
          routeId: 'trial',
          routeCode: 'TRIAL',
          employees: trial,
          site,
          shift,
          direction,
          vehicleType: trialVt,
          zonesById,
          config,
          matrix,
          uploadedRows,
        });

        const maxDetourKm = Math.max(0, ...trialRoute.stops.map((s) => s.detourKm));
        const maxDetourMin = Math.max(0, ...trialRoute.stops.map((s) => s.detourMin));

        if (
          trialRoute.totalDurationMin <= config.maxRouteDurationMin &&
          trialRoute.seatsUsed <= trialVt.usableSeats &&
          maxDetourKm <= config.maxDetourKm * 1.15 &&
          maxDetourMin <= config.maxDetourMin * 1.15
        ) {
          cluster.push(pool.splice(bestIdx, 1)[0]);
        } else {
          break;
        }
      }

      const finalGuardReq = evaluateRouteGuardRequirement({
        employees: cluster,
        shift,
        site,
        zonesById,
        config,
        uploadedRows,
      }).required;
      const finalSeatsNeeded =
        cluster.length + (finalGuardReq && guardRules.guardOccupiesSeat ? 1 : 0);

      const finalVt =
        selectSmallestSuitableVehicleType(finalSeatsNeeded, vehicleTypes, config) ??
        activeVehicleTypes[0] ?? {
          id: 'vt_default',
          code: 'SEDAN',
          name: 'Sedan (3+1)',
          totalSeats: 4,
          usableSeats: 3,
          fuelType: 'CNG',
          ac: true,
          status: 'active',
          isActive: true,
          isDeleted: false,
          createdBy: 'system',
          updatedBy: 'system',
          createdAt: null,
          updatedAt: null,
        };

      const zoneCode = zonesById.get(zoneId)?.code ?? zoneId.slice(0, 4).toUpperCase();
      const routeId = `rt_${Date.now().toString(36)}_${routeCounter}_${Math.random()
        .toString(36)
        .slice(2, 5)}`;
      const routeCode = `${direction === 'PICKUP' ? 'PK' : 'DR'}-${zoneCode}-${String(
        routeCounter
      ).padStart(2, '0')}`;
      routeCounter++;

      generatedUnlocked.push(
        sequenceAndMetricsForEmployees({
          routeId,
          routeCode,
          employees: cluster,
          site,
          shift,
          direction,
          vehicleType: finalVt,
          zonesById,
          config,
          matrix,
          uploadedRows,
        })
      );
    }
  }

  return [...preservedLockedRoutes, ...generatedUnlocked];
}

// ---------------------------------------------------------------------------
// 8C. CAB ALLOCATION & FLEET GAP ENGINE
// ---------------------------------------------------------------------------
export function isAssetAvailableOnDate(
  assetType: 'vehicle' | 'driver',
  assetId: string,
  dateStr: string,
  availabilityRecords: FleetAvailabilityRecord[]
): boolean {
  return !availabilityRecords.some(
    (rec) =>
      !rec.isDeleted &&
      rec.status === 'Active' &&
      rec.assetType === assetType &&
      rec.assetId === assetId &&
      rec.startDate <= dateStr &&
      dateStr <= rec.endDate
  );
}

export function getEligibleFleetForDate(params: {
  clientId: string;
  date: string;
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  vendors: VendorRecord[];
  availability: FleetAvailabilityRecord[];
  busyVehicleIds?: Set<string>;
  busyDriverIds?: Set<string>;
}) {
  const {
    clientId,
    date,
    vehicles,
    drivers,
    vendors,
    availability,
    busyVehicleIds = new Set<string>(),
    busyDriverIds = new Set<string>(),
  } = params;

  const activeVendorIds = new Set(
    vendors
      .filter((v) => !v.isDeleted && (v.status || '').toLowerCase() === 'active')
      .map((v) => v.id)
  );
  const enforceVendorActive = vendors.length > 0;

  const eligibleVehicles = vehicles.filter((v) => {
    if (v.isDeleted || (v.status || '').toLowerCase() !== 'active') return false;
    if (v.manualCompliant === false) return false;
    if (
      v.manualCompliant !== true &&
      (!v.allocatable || v.complianceStatus !== 'Compliant')
    ) {
      return false;
    }
    if (enforceVendorActive && v.ownerVendorId && !activeVendorIds.has(v.ownerVendorId)) {
      return false;
    }
    if (
      Array.isArray(v.assignedClientIds) &&
      v.assignedClientIds.length > 0 &&
      !v.assignedClientIds.includes(clientId)
    ) {
      return false;
    }
    if (busyVehicleIds.has(v.id)) return false;
    return isAssetAvailableOnDate('vehicle', v.id, date, availability);
  });

  const eligibleDrivers = drivers.filter((d) => {
    if (d.isDeleted || (d.status || '').toLowerCase() !== 'active') return false;
    if (d.manualCompliant === false) return false;
    if (
      d.manualCompliant !== true &&
      (!d.allocatable || d.complianceStatus !== 'Compliant')
    ) {
      return false;
    }
    if (enforceVendorActive && d.ownerVendorId && !activeVendorIds.has(d.ownerVendorId)) {
      return false;
    }
    if (busyDriverIds.has(d.id)) return false;
    return isAssetAvailableOnDate('driver', d.id, date, availability);
  });

  return { eligibleVehicles, eligibleDrivers };
}

export interface LinkedDriverResolution {
  driver: DriverRecord | null;
  reason: 'SELECTED' | 'NO_LINKED_DRIVER' | 'ASSIGNED_ELSEWHERE' | 'NOT_ELIGIBLE';
  unavailableDriver?: DriverRecord | null;
}

/**
 * Resolves the driver linked to a cab in priority order:
 * 1) currentDutyDriverId on vehicle
 * 2) defaultDriverId on vehicle
 * 3) reverse currentDutyVehicleId === vehicle.id on driver
 * 4) reverse defaultVehicleId === vehicle.id on driver
 */
export function resolveLinkedDriverForVehicle(params: {
  vehicle: VehicleRecord | null | undefined;
  eligibleDrivers: DriverRecord[];
  allDrivers?: DriverRecord[];
  usedDriverIds: Set<string>;
  currentRouteDriverId?: string | null;
}): LinkedDriverResolution {
  const { vehicle, eligibleDrivers, allDrivers, usedDriverIds, currentRouteDriverId } = params;
  if (!vehicle) {
    return { driver: null, reason: 'NO_LINKED_DRIVER', unavailableDriver: null };
  }

  const isAvailableForRoute = (d: DriverRecord) =>
    !usedDriverIds.has(d.id) || (Boolean(currentRouteDriverId) && d.id === currentRouteDriverId);

  const candidateIds: string[] = [];
  if (vehicle.currentDutyDriverId) candidateIds.push(vehicle.currentDutyDriverId);
  if (vehicle.defaultDriverId && !candidateIds.includes(vehicle.defaultDriverId)) {
    candidateIds.push(vehicle.defaultDriverId);
  }

  // First try direct links on the vehicle
  for (const id of candidateIds) {
    const elig = eligibleDrivers.find((d) => d.id === id);
    if (elig && isAvailableForRoute(elig)) {
      return { driver: elig, reason: 'SELECTED', unavailableDriver: null };
    }
  }

  // Next try reverse links on eligible drivers (in case only driver.defaultVehicleId was saved)
  const reverseDuty = eligibleDrivers.find(
    (d) => d.currentDutyVehicleId === vehicle.id && isAvailableForRoute(d)
  );
  if (reverseDuty) {
    return { driver: reverseDuty, reason: 'SELECTED', unavailableDriver: null };
  }
  const reverseDefault = eligibleDrivers.find(
    (d) => d.defaultVehicleId === vehicle.id && isAvailableForRoute(d)
  );
  if (reverseDefault) {
    return { driver: reverseDefault, reason: 'SELECTED', unavailableDriver: null };
  }

  // Explain why a linked driver wasn't auto-selected
  for (const id of candidateIds) {
    const elig = eligibleDrivers.find((d) => d.id === id);
    if (elig && !isAvailableForRoute(elig)) {
      return { driver: null, reason: 'ASSIGNED_ELSEWHERE', unavailableDriver: elig };
    }
  }
  const busyReverse = eligibleDrivers.find(
    (d) =>
      (d.currentDutyVehicleId === vehicle.id || d.defaultVehicleId === vehicle.id) &&
      !isAvailableForRoute(d)
  );
  if (busyReverse) {
    return { driver: null, reason: 'ASSIGNED_ELSEWHERE', unavailableDriver: busyReverse };
  }

  const pool = allDrivers ?? [];
  const ineligible =
    candidateIds.map((id) => pool.find((d) => !d.isDeleted && d.id === id)).find(Boolean) ??
    pool.find(
      (d) =>
        !d.isDeleted &&
        (d.currentDutyVehicleId === vehicle.id || d.defaultVehicleId === vehicle.id)
    ) ??
    null;

  if (ineligible) {
    return { driver: null, reason: 'NOT_ELIGIBLE', unavailableDriver: ineligible };
  }

  return { driver: null, reason: 'NO_LINKED_DRIVER', unavailableDriver: null };
}

export function getEligibleGuardsForDate(params: {
  clientId: string;
  date: string;
  guards: GuardRecord[];
  availability: FleetAvailabilityRecord[];
  vendors: VendorRecord[];
  busyGuardIds?: Set<string>;
}): GuardRecord[] {
  const {
    clientId,
    date,
    guards,
    availability,
    vendors,
    busyGuardIds = new Set<string>(),
  } = params;

  const activeVendorIds = new Set(
    vendors
      .filter((v) => !v.isDeleted && (v.status === 'Active' || v.status === 'active'))
      .map((v) => v.id)
  );

  return guards.filter((g) => {
    if (g.isDeleted || g.status !== 'Active') return false;
    if (!g.allocatable || g.complianceStatus !== 'Compliant') return false;
    if (g.suppliedBy === 'Vendor' || g.suppliedBy === 'Sub-vendor') {
      if (!activeVendorIds.has(g.supplierId)) return false;
    } else if (g.suppliedBy === 'Client') {
      if (g.supplierId !== clientId) return false;
    }
    if (
      Array.isArray(g.assignedClientIds) &&
      g.assignedClientIds.length > 0 &&
      !g.assignedClientIds.includes(clientId)
    ) {
      return false;
    }
    if (busyGuardIds.has(g.id)) return false;
    return !availability.some(
      (rec) =>
        !rec.isDeleted &&
        rec.status === 'Active' &&
        rec.assetId === g.id &&
        rec.startDate <= date &&
        date <= rec.endDate
    );
  });
}

function getRootVendorId(vendorId: string, vendorsById: Map<string, VendorRecord>): string {
  const v = vendorsById.get(vendorId);
  if (!v) return vendorId;
  return v.parentVendorId ? v.parentVendorId : v.id;
}

export function allocateCabsToRoutes(params: {
  routes: RosterRoute[];
  clientId: string;
  siteId: string;
  date: string;
  config: RosterConfigRecord;
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  vendors: VendorRecord[];
  vehicleTypes: VehicleTypeRecord[];
  availability: FleetAvailabilityRecord[];
  busyVehicleIds?: Set<string>;
  busyDriverIds?: Set<string>;
}): { routes: RosterRoute[]; fleetGap: FleetGapSummary } {
  const {
    routes,
    clientId,
    siteId,
    date,
    config,
    vehicles,
    drivers,
    vendors,
    vehicleTypes,
    availability,
    busyVehicleIds = new Set<string>(),
    busyDriverIds = new Set<string>(),
  } = params;

  const vendorsById = new Map(vendors.map((v) => [v.id, v]));
  const { eligibleVehicles, eligibleDrivers } = getEligibleFleetForDate({
    clientId,
    date,
    vehicles,
    drivers,
    vendors,
    availability,
    busyVehicleIds,
    busyDriverIds,
  });

  const usedVehicleIds = new Set<string>();
  const usedDriverIds = new Set<string>();

  // Preserve locked routes' already allocated cabs/drivers
  for (const route of routes) {
    if (route.locked) {
      if (route.vehicleId) usedVehicleIds.add(route.vehicleId);
      if (route.driverId) usedDriverIds.add(route.driverId);
    }
  }

  // Track allocation counts per root vendor for share% balancing
  const allocatedPerRootVendor = new Map<string, number>();
  const totalRoutesToAllocate = routes.length;

  const rules = [...(config.vendorAllocations ?? [])].sort(
    (a, b) => (a.priority ?? 99) - (b.priority ?? 99)
  );

  const pickVendorRuleOrder = (route: RosterRoute): VendorAllocationRule[] => {
    const matching = rules.filter((rule) => {
      const zoneMatch =
        rule.zoneIds.length === 0 ||
        route.zoneIds.some((zid) => rule.zoneIds.includes(zid));
      const siteMatch =
        rule.siteIds.length === 0 || rule.siteIds.includes(siteId);
      return zoneMatch && siteMatch;
    });

    if (matching.length === 0) return [];

    // Sort by whether vendor is currently under target sharePct, then by priority
    return [...matching].sort((a, b) => {
      const countA = allocatedPerRootVendor.get(a.vendorId) ?? 0;
      const countB = allocatedPerRootVendor.get(b.vendorId) ?? 0;
      const targetA = (a.sharePct / 100) * Math.max(1, totalRoutesToAllocate);
      const targetB = (b.sharePct / 100) * Math.max(1, totalRoutesToAllocate);
      const deficitA = targetA - countA;
      const deficitB = targetB - countB;
      if (Math.abs(deficitB - deficitA) >= 0.4) {
        return deficitB - deficitA;
      }
      return (a.priority ?? 99) - (b.priority ?? 99);
    });
  };

  const findDriverForVehicle = (veh: VehicleRecord): DriverRecord | null => {
    const preferredIds = [
      veh.currentDutyDate === date ? veh.currentDutyDriverId : null,
      veh.defaultDriverId,
    ].filter((id): id is string => Boolean(id));

    for (const prefId of preferredIds) {
      const drv = eligibleDrivers.find(
        (d) =>
          d.id === prefId &&
          !usedDriverIds.has(d.id) &&
          getRootVendorId(d.ownerVendorId, vendorsById) ===
            getRootVendorId(veh.ownerVendorId, vendorsById)
      );
      if (drv) return drv;
    }

    // Any available compliant driver under same owner vendor (or parent vendor pool)
    const ownerMatch = eligibleDrivers.find(
      (d) => d.ownerVendorId === veh.ownerVendorId && !usedDriverIds.has(d.id)
    );
    if (ownerMatch) return ownerMatch;

    const vehRoot = getRootVendorId(veh.ownerVendorId, vendorsById);
    const rootMatch = eligibleDrivers.find(
      (d) =>
        getRootVendorId(d.ownerVendorId, vendorsById) === vehRoot &&
        !usedDriverIds.has(d.id)
    );
    return rootMatch ?? null;
  };

  const updatedRoutes: RosterRoute[] = routes.map((route) => {
    if (route.locked && route.allocationStatus === 'Allocated') {
      if (route.vendorId) {
        allocatedPerRootVendor.set(
          route.vendorId,
          (allocatedPerRootVendor.get(route.vendorId) ?? 0) + 1
        );
      }
      return route;
    }

    const orderedVendorRules = pickVendorRuleOrder(route);
    const preferredVendorIds = orderedVendorRules.map((r) => r.vendorId);

    // Build candidate vehicle pool matching route.vehicleTypeId and zone constraints
    const matchVehicle = (veh: VehicleRecord, strictZone: boolean) => {
      if (usedVehicleIds.has(veh.id)) return false;
      if (veh.vehicleTypeId !== route.vehicleTypeId) return false;
      if (
        strictZone &&
        Array.isArray(veh.assignedZoneIds) &&
        veh.assignedZoneIds.length > 0 &&
        !route.zoneIds.some((z) => veh.assignedZoneIds.includes(z))
      ) {
        return false;
      }
      return true;
    };

    let chosenVehicle: VehicleRecord | undefined;
    let chosenVendorRuleId: string | null = null;

    // Pass 1: try matching preferred vendor rules in share/priority order
    for (const vId of preferredVendorIds) {
      chosenVehicle =
        eligibleVehicles.find(
          (veh) =>
            matchVehicle(veh, true) &&
            getRootVendorId(veh.ownerVendorId, vendorsById) === vId
        ) ??
        eligibleVehicles.find(
          (veh) =>
            matchVehicle(veh, false) &&
            getRootVendorId(veh.ownerVendorId, vendorsById) === vId
        );
      if (chosenVehicle) {
        chosenVendorRuleId = vId;
        break;
      }
    }

    // Pass 2: if no rules configured (or fallback allowed when rules empty), pick any eligible compliant cab
    if (!chosenVehicle && preferredVendorIds.length === 0) {
      chosenVehicle =
        eligibleVehicles.find((veh) => matchVehicle(veh, true)) ??
        eligibleVehicles.find((veh) => matchVehicle(veh, false));
    }

    if (chosenVehicle) {
      const driver = findDriverForVehicle(chosenVehicle);
      const ownerVendor = vendorsById.get(chosenVehicle.ownerVendorId);
      const isSub = ownerVendor?.level === 'subvendor';
      const primaryVendorId = isSub
        ? ownerVendor.parentVendorId ?? chosenVehicle.ownerVendorId
        : chosenVehicle.ownerVendorId;
      const subVendorId = isSub ? chosenVehicle.ownerVendorId : null;

      usedVehicleIds.add(chosenVehicle.id);
      if (driver) usedDriverIds.add(driver.id);

      const countedVendorId = chosenVendorRuleId ?? primaryVendorId;
      allocatedPerRootVendor.set(
        countedVendorId,
        (allocatedPerRootVendor.get(countedVendorId) ?? 0) + 1
      );

      return {
        ...route,
        vendorId: primaryVendorId,
        subVendorId,
        vehicleId: chosenVehicle.id,
        vehicleRegNo: chosenVehicle.regNo,
        driverId: driver?.id ?? null,
        driverName: driver?.name ?? null,
        driverPhone: driver?.phone ?? null,
        allocationStatus: driver ? 'Allocated' : 'Vendor to assign',
      };
    }

    // No vehicle available now, but if a vendor rule covers this zone/site, assign to vendor ('Vendor to assign')
    if (preferredVendorIds.length > 0) {
      const assignedVendorId = preferredVendorIds[0];
      allocatedPerRootVendor.set(
        assignedVendorId,
        (allocatedPerRootVendor.get(assignedVendorId) ?? 0) + 1
      );
      return {
        ...route,
        vendorId: assignedVendorId,
        subVendorId: null,
        vehicleId: null,
        vehicleRegNo: null,
        driverId: null,
        driverName: null,
        driverPhone: null,
        allocationStatus: 'Vendor to assign',
      };
    }

    // Completely unallocated
    return {
      ...route,
      vendorId: null,
      subVendorId: null,
      vehicleId: null,
      vehicleRegNo: null,
      driverId: null,
      driverName: null,
      driverPhone: null,
      allocationStatus: 'Unallocated',
    };
  });

  const fleetGap = computeFleetGapSummary({
    routes: updatedRoutes,
    vehicleTypes,
    eligibleVehicles,
  });

  return { routes: updatedRoutes, fleetGap };
}

export function computeFleetGapSummary(params: {
  routes: RosterRoute[];
  vehicleTypes: VehicleTypeRecord[];
  eligibleVehicles: VehicleRecord[];
}): FleetGapSummary {
  const { routes, vehicleTypes, eligibleVehicles } = params;
  const vtById = new Map(vehicleTypes.map((vt) => [vt.id, vt]));

  const requiredMap = new Map<string, number>();
  const allocatedMap = new Map<string, number>();
  const availableMap = new Map<string, number>();

  for (const r of routes) {
    requiredMap.set(r.vehicleTypeId, (requiredMap.get(r.vehicleTypeId) ?? 0) + 1);
    if (r.allocationStatus === 'Allocated') {
      allocatedMap.set(r.vehicleTypeId, (allocatedMap.get(r.vehicleTypeId) ?? 0) + 1);
    }
  }

  for (const v of eligibleVehicles) {
    availableMap.set(v.vehicleTypeId, (availableMap.get(v.vehicleTypeId) ?? 0) + 1);
  }

  const allVtIds = Array.from(
    new Set([...requiredMap.keys(), ...availableMap.keys()])
  );

  const rows: FleetGapRow[] = allVtIds
    .map((vtId) => {
      const vt = vtById.get(vtId);
      const req = requiredMap.get(vtId) ?? 0;
      const alloc = allocatedMap.get(vtId) ?? 0;
      const avail = availableMap.get(vtId) ?? 0;
      const shortfall = Math.max(0, req - avail);
      return {
        vehicleTypeId: vtId,
        vehicleTypeName: vt?.name ?? vtId,
        usableSeats: vt?.usableSeats ?? 0,
        requiredCount: req,
        allocatedCount: alloc,
        availableFleetCount: avail,
        shortfallCount: shortfall,
      };
    })
    .filter((row) => row.requiredCount > 0 || row.availableFleetCount > 0)
    .sort((a, b) => a.usableSeats - b.usableSeats);

  const totalRequired = routes.length;
  const totalAllocated = routes.filter((r) => r.allocationStatus === 'Allocated').length;
  const totalAvailable = eligibleVehicles.length;
  const unallocatedRoutes = routes.filter((r) => r.allocationStatus !== 'Allocated');
  const totalShortfall = Math.max(
    rows.reduce((sum, r) => sum + r.shortfallCount, 0),
    Math.max(0, totalRequired - totalAvailable)
  );

  const unassignedEmployeeNames = unallocatedRoutes.flatMap((r) =>
    r.stops.map((s) => `${s.employeeName} (${s.employeeId})`)
  );

  const suggestions: string[] = [];
  if (totalShortfall > 0 || unallocatedRoutes.length > 0) {
    suggestions.push('Try Auto-Club Routes to consolidate adjacent-zone cabs and eliminate seat waste.');
    suggestions.push('Request extra compliant cabs from primary vendors / sub-vendors for short vehicle types.');
    suggestions.push('Split shift timing by 30 minutes so existing cabs can run staggered back-to-back trips.');
    suggestions.push('Escalate unresolved shortfall to Transport Manager for ad-hoc vendor onboarding.');
  }

  return {
    rows,
    totalRequired,
    totalAllocated,
    totalAvailable,
    totalShortfall,
    unallocatedRouteIds: unallocatedRoutes.map((r) => r.id),
    unassignedEmployeeNames,
    suggestions,
  };
}

// ---------------------------------------------------------------------------
// 8D. ROUTE CLUBBING ENGINE
// ---------------------------------------------------------------------------
function areZonesAdjacent(
  zoneIdsA: string[],
  zoneIdsB: string[],
  zonesById: Map<string, ZoneRecord>,
  stopsA: RosterStop[],
  stopsB: RosterStop[],
  adjacentZoneMaxKm: number
): boolean {
  // Same zone
  if (zoneIdsA.some((z) => zoneIdsB.includes(z))) return true;

  // Distance band overlap / proximity
  for (const zaId of zoneIdsA) {
    const za = zonesById.get(zaId);
    if (!za) continue;
    for (const zbId of zoneIdsB) {
      const zb = zonesById.get(zbId);
      if (!zb) continue;
      const gap = Math.max(
        0,
        Math.max(za.distanceBand.minKm, zb.distanceBand.minKm) -
          Math.min(za.distanceBand.maxKm, zb.distanceBand.maxKm)
      );
      if (gap <= 6) return true;
    }
  }

  // Centroid proximity of stops
  const validA = stopsA.filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number');
  const validB = stopsB.filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number');
  if (validA.length > 0 && validB.length > 0) {
    const avgLatA = validA.reduce((s, p) => s + (p.lat ?? 0), 0) / validA.length;
    const avgLngA = validA.reduce((s, p) => s + (p.lng ?? 0), 0) / validA.length;
    const avgLatB = validB.reduce((s, p) => s + (p.lat ?? 0), 0) / validB.length;
    const avgLngB = validB.reduce((s, p) => s + (p.lng ?? 0), 0) / validB.length;
    if (haversineKm(avgLatA, avgLngA, avgLatB, avgLngB) <= adjacentZoneMaxKm) {
      return true;
    }
  }

  return false;
}

export function evaluateClubMerge(params: {
  selectedRoutes: RosterRoute[];
  employeesByDocId: Map<string, EmployeeRecord>;
  site: SiteRecord;
  shift: ShiftRecord;
  direction: RosterDirection;
  vehicleTypes: VehicleTypeRecord[];
  zonesById: Map<string, ZoneRecord>;
  config: RosterConfigRecord;
  eligibleVehicles?: VehicleRecord[];
  matrix?: DistanceMatrixLookup;
}): ClubCandidate | null {
  const {
    selectedRoutes,
    employeesByDocId,
    site,
    shift,
    direction,
    vehicleTypes,
    zonesById,
    config,
    eligibleVehicles = [],
    matrix,
  } = params;

  if (selectedRoutes.length < 2) return null;

  const combinedEmployees: EmployeeRecord[] = [];
  const seenEmpIds = new Set<string>();
  const oldEmployeeMinutes = new Map<string, number>();

  for (const r of selectedRoutes) {
    for (const s of r.stops) {
      if (!seenEmpIds.has(s.employeeDocId)) {
        seenEmpIds.add(s.employeeDocId);
        const emp = employeesByDocId.get(s.employeeDocId);
        if (emp) {
          combinedEmployees.push(emp);
        }
      }
      oldEmployeeMinutes.set(s.employeeDocId, s.directMinToSite + s.detourMin);
    }
  }

  if (combinedEmployees.length === 0) return null;

  const activeVts = vehicleTypes
    .filter((vt) => vt.status === 'active' && !vt.isDeleted)
    .sort((a, b) => a.usableSeats - b.usableSeats);
  if (activeVts.length === 0) return null;

  const maxOriginalSeats = Math.max(...selectedRoutes.map((r) => r.usableSeats));
  const guardRules = mergeGuardRules(config);
  const anySourceGuardRequired = selectedRoutes.some((r) =>
    Boolean(r.guard?.required || r.escortNeeded)
  );
  const autoGuardEval = evaluateRouteGuardRequirement({
    employees: combinedEmployees,
    shift,
    site,
    zonesById,
    config,
  });
  const guardNeeded = anySourceGuardRequired || autoGuardEval.required;
  const guardSeatCount = guardNeeded && guardRules.guardOccupiesSeat ? 1 : 0;
  const neededSeats = combinedEmployees.length + guardSeatCount;
  const maxAllowedSeats = Math.max(config.maxSeatsPerVehicle, neededSeats);

  let targetVt: VehicleTypeRecord | undefined;
  if (config.allowVehicleUpsizing) {
    // Prefer a vehicle type that fits employees + optional guard seat AND ideally has available fleet
    const fittingTypes = activeVts.filter(
      (vt) =>
        vt.usableSeats >= neededSeats &&
        vt.usableSeats <= config.maxSeatsPerVehicle &&
        combinedEmployees.length <= config.maxEmployeesPerRoute
    );
    const withAvail = fittingTypes.find((vt) =>
      eligibleVehicles.some((v) => v.vehicleTypeId === vt.id)
    );
    targetVt = withAvail ?? fittingTypes[0];
  } else {
    targetVt = activeVts.find(
      (vt) =>
        vt.usableSeats >= neededSeats &&
        vt.usableSeats <= maxOriginalSeats &&
        vt.usableSeats <= maxAllowedSeats &&
        combinedEmployees.length <= config.maxEmployeesPerRoute
    );
  }

  if (!targetVt) return null;

  // Keep only ONE guard on the merged route (inherit assigned named guard > vendor-to-assign > ticked > required)
  const inheritedGuard =
    selectedRoutes.find(
      (r) => r.guard?.required && r.guard.assignmentMode === 'NAMED_GUARD' && r.guard.guardId
    )?.guard ??
    selectedRoutes.find(
      (r) => r.guard?.required && r.guard.assignmentMode === 'VENDOR_TO_ASSIGN'
    )?.guard ??
    selectedRoutes.find(
      (r) => r.guard?.required && r.guard.assignmentMode === 'TICKED'
    )?.guard ??
    selectedRoutes.find((r) => r.guard?.required)?.guard ??
    (anySourceGuardRequired
      ? ({
          required: true,
          source: 'MANUAL_TICK',
          autoRequiredReason: 'Manual',
          assignmentMode: 'TICKED',
          guardId: null,
          guardName: null,
          guardPhone: null,
          suppliedBy: null,
          supplierId: null,
          pickupPoint: '',
          pickupTime: '',
          status: 'Required',
          boarded: false,
          chargeable: guardRules.chargeableByDefault,
        } as RouteGuardInfo)
      : null);

  const mergedZones = Array.from(
    new Set(selectedRoutes.flatMap((r) => (r.originalZoneIds?.length ? r.originalZoneIds : r.zoneIds)))
  );
  const clubGroupId = `club_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 5)}`;

  const effectiveShift = shiftWithRouteTime(selectedRoutes[0], shift, direction);
  const rawMergedRoute = sequenceAndMetricsForEmployees({
    routeId: selectedRoutes[0].id,
    routeCode: selectedRoutes[0].code,
    employees: combinedEmployees,
    site,
    shift: effectiveShift,
    direction,
    vehicleType: targetVt,
    zonesById,
    config,
    matrix,
    locked: false,
    existingAllocation:
      selectedRoutes.find((r) => r.allocationStatus === 'Allocated') ?? selectedRoutes[0],
    existingGuard: inheritedGuard,
    isClubbed: true,
    clubGroupId,
    originalZoneIds: mergedZones,
  });
  const mergedRoute = preserveRouteMeta(selectedRoutes[0], rawMergedRoute);

  const kmBefore = Math.round(
    selectedRoutes.reduce((sum, r) => sum + r.totalKm, 0) * 10
  ) / 10;
  const kmAfter = mergedRoute.totalKm;
  const extraKm = Math.round((kmAfter - kmBefore) * 10) / 10;

  const minBefore = Math.round(
    selectedRoutes.reduce((sum, r) => sum + r.totalDurationMin, 0)
  );
  const minAfter = mergedRoute.totalDurationMin;
  const extraMin = Math.round(minAfter - Math.max(...selectedRoutes.map((r) => r.totalDurationMin)));

  const totalSeatsBefore = selectedRoutes.reduce((sum, r) => sum + r.usableSeats, 0);
  const seatsUsedBefore = selectedRoutes.reduce((sum, r) => sum + r.seatsUsed, 0);
  const seatUtilBeforePct =
    totalSeatsBefore > 0
      ? Math.round((seatsUsedBefore / totalSeatsBefore) * 100)
      : 0;
  const seatUtilAfterPct = Math.round(
    (mergedRoute.seatsUsed / Math.max(1, targetVt.usableSeats)) * 100
  );

  const guardsRequiredBefore = selectedRoutes.filter((r) =>
    Boolean(r.guard?.required || r.escortNeeded)
  ).length;
  const guardsRequiredAfter = mergedRoute.guard?.required || mergedRoute.escortNeeded ? 1 : 0;
  const guardsReleased = Math.max(0, guardsRequiredBefore - guardsRequiredAfter);

  const employeeDeltas: EmployeeTravelDelta[] = mergedRoute.stops.map((s) => {
    const beforeMin = oldEmployeeMinutes.get(s.employeeDocId) ?? s.directMinToSite;
    const afterMin = s.directMinToSite + s.detourMin;
    return {
      employeeDocId: s.employeeDocId,
      employeeId: s.employeeId,
      employeeName: s.employeeName,
      beforeMin,
      afterMin,
      deltaMin: afterMin - beforeMin,
    };
  });

  const violations: string[] = [...mergedRoute.safetyWarnings];
  // Check band reference shiftTime gap across clubbed routes (multi-time rosters)
  const routeShiftTimes = selectedRoutes
    .map((r) => r.shiftTime)
    .filter((t): t is string => Boolean(t && /^\d{2}:\d{2}$/.test(t)))
    .map(parseTimeToMinutes);
  if (routeShiftTimes.length >= 2) {
    const rawGap = Math.max(...routeShiftTimes) - Math.min(...routeShiftTimes);
    const bandGap = Math.min(rawGap, 1440 - rawGap);
    if (bandGap > config.clubbingMaxShiftGapMin) {
      violations.push(
        `Band shift gap (${bandGap} min) exceeds ${config.clubbingMaxShiftGapMin} min limit.`
      );
    }
  }
  // Check pickup time spread between routes
  const firstPickupTimes = selectedRoutes
    .map((r) => r.stops[0]?.plannedTime)
    .filter((t): t is string => Boolean(t))
    .map(parseTimeToMinutes);
  if (firstPickupTimes.length >= 2) {
    const rawSpread = Math.max(...firstPickupTimes) - Math.min(...firstPickupTimes);
    const spread = Math.min(rawSpread, 1440 - rawSpread);
    if (spread > config.clubbingMaxShiftGapMin) {
      violations.push(
        `Pickup window gap (${spread} min) exceeds ${config.clubbingMaxShiftGapMin} min limit.`
      );
    }
  }

  const upsized = targetVt.usableSeats > maxOriginalSeats;
  // Higher score is better: high seat util, released guards, low extra km/min, 0 violations
  const penaltyForViolations = violations.length * 1000;
  const score =
    seatUtilAfterPct * 2 + guardsReleased * 15 - extraKm * 5 - Math.max(0, extraMin) * 2 - penaltyForViolations;

  return {
    id: `cand_${selectedRoutes.map((r) => r.id).join('_')}`,
    routeIds: selectedRoutes.map((r) => r.id),
    routeCodes: selectedRoutes.map((r) => r.code),
    zoneIds: mergedZones,
    zoneNames: mergedZones.map((zid) => zonesById.get(zid)?.name ?? zid),
    totalEmployees: combinedEmployees.length,
    targetVehicleTypeId: targetVt.id,
    targetVehicleTypeName: targetVt.name,
    targetUsableSeats: targetVt.usableSeats,
    upsized,
    kmBefore,
    kmAfter,
    extraKm,
    minBefore,
    minAfter,
    extraMin,
    seatUtilBeforePct,
    seatUtilAfterPct,
    employeeDeltas,
    guardsRequiredBefore,
    guardsRequiredAfter,
    guardsReleased,
    violations,
    score,
    mergedRoutePreview: mergedRoute,
  };
}

export function findClubCandidates(params: {
  routes: RosterRoute[];
  employeesByDocId: Map<string, EmployeeRecord>;
  site: SiteRecord;
  shift: ShiftRecord;
  direction: RosterDirection;
  vehicleTypes: VehicleTypeRecord[];
  zones: ZoneRecord[];
  config: RosterConfigRecord;
  eligibleVehicles?: VehicleRecord[];
  matrix?: DistanceMatrixLookup;
}): ClubCandidate[] {
  const {
    routes,
    employeesByDocId,
    site,
    shift,
    direction,
    vehicleTypes,
    zones,
    config,
    eligibleVehicles = [],
    matrix,
  } = params;

  const zonesById = new Map(zones.map((z) => [z.id, z]));
  const unlocked = routes.filter((r) => !r.locked);
  const candidates: ClubCandidate[] = [];

  for (let i = 0; i < unlocked.length; i++) {
    for (let j = i + 1; j < unlocked.length; j++) {
      const a = unlocked[i];
      const b = unlocked[j];

      if (
        !areZonesAdjacent(
          a.zoneIds,
          b.zoneIds,
          zonesById,
          a.stops,
          b.stops,
          config.adjacentZoneMaxKm || 10
        )
      ) {
        continue;
      }

      const cand = evaluateClubMerge({
        selectedRoutes: [a, b],
        employeesByDocId,
        site,
        shift,
        direction,
        vehicleTypes,
        zonesById,
        config,
        eligibleVehicles,
        matrix,
      });

      if (cand) {
        candidates.push(cand);
      }
    }
  }

  return candidates.sort((a, b) => b.score - a.score);
}

export function computeRouteStatsSummary(routes: RosterRoute[]) {
  const cabCount = routes.length;
  const totalSeats = routes.reduce((s, r) => s + r.usableSeats, 0);
  const totalEmployees = routes.reduce((s, r) => s + r.seatsUsed, 0);
  const seatUtilPct = totalSeats > 0 ? Math.round((totalEmployees / totalSeats) * 100) : 0;
  const totalKm = Math.round(routes.reduce((s, r) => s + r.totalKm, 0) * 10) / 10;
  const guardsCount = routes.filter((r) => Boolean(r.guard?.required || r.escortNeeded)).length;
  return { cabCount, totalSeats, totalEmployees, seatUtilPct, totalKm, guardsCount };
}

export function autoClubRoutesToFitFleet(params: {
  routes: RosterRoute[];
  employeesByDocId: Map<string, EmployeeRecord>;
  site: SiteRecord;
  shift: ShiftRecord;
  direction: RosterDirection;
  vehicleTypes: VehicleTypeRecord[];
  zones: ZoneRecord[];
  config: RosterConfigRecord;
  eligibleVehicles: VehicleRecord[];
  matrix?: DistanceMatrixLookup;
}): {
  resultingRoutes: RosterRoute[];
  appliedCandidates: ClubCandidate[];
} {
  let workingRoutes = [...params.routes];
  const appliedCandidates: ClubCandidate[] = [];

  let guard = 0;
  while (guard < 25) {
    guard++;
    const gap = computeFleetGapSummary({
      routes: workingRoutes,
      vehicleTypes: params.vehicleTypes,
      eligibleVehicles: params.eligibleVehicles,
    });
    if (gap.totalShortfall <= 0 && gap.totalRequired <= gap.totalAvailable) {
      break;
    }

    const candidates = findClubCandidates({
      ...params,
      routes: workingRoutes,
    }).filter((c) => c.violations.length === 0);

    if (candidates.length === 0) break;

    const best = candidates[0];
    appliedCandidates.push(best);
    workingRoutes = resequenceRouteCodes(
      replaceMergedRoutesInPlace(workingRoutes, best.routeIds, best.mergedRoutePreview)
    );
  }

  return { resultingRoutes: workingRoutes, appliedCandidates };
}

/**
 * Automatically re-sequences route codes in order so there are no gaps after
 * merging, moving, emptying, creating, or splitting routes (e.g., B0900-11 -> B0900-10).
 * Strips any legacy trailing `-C` clubbing suffixes.
 *  - Banded routes (`B0900-01`, `B0900-02`, ...): numbered sequentially per band prefix.
 *  - Single-shift routes (`PK-ZONE-01`, `DR-ZONE-02`, ...): preserves zone prefix with global sequence.
 */
export function resequenceRouteCodes(routes: RosterRoute[]): RosterRoute[] {
  const bandCounters = new Map<string, number>();
  let singleCounter = 0;

  return routes.map((route) => {
    const cleanCode = (route.code || '').replace(/(?:-C)+$/i, '');

    const bandMatch = /^(B\d{4})-\d+$/i.exec(cleanCode);
    if (bandMatch) {
      const prefix = bandMatch[1].toUpperCase();
      const nextNum = (bandCounters.get(prefix) ?? 0) + 1;
      bandCounters.set(prefix, nextNum);
      const nextCode = `${prefix}-${String(nextNum).padStart(2, '0')}`;
      return route.code === nextCode ? route : { ...route, code: nextCode };
    }

    const singleMatch = /^((?:PK|DR)-[A-Za-z0-9_]+)-\d+$/i.exec(cleanCode);
    if (singleMatch) {
      singleCounter += 1;
      const prefix = singleMatch[1];
      const nextCode = `${prefix}-${String(singleCounter).padStart(2, '0')}`;
      return route.code === nextCode ? route : { ...route, code: nextCode };
    }

    return cleanCode !== route.code ? { ...route, code: cleanCode } : route;
  });
}

/**
 * Preserves multi-time band identity & shift metadata when rebuilding a route.
 */
export function preserveRouteMeta(
  original: Pick<RosterRoute, 'bandId' | 'shiftTime' | 'shiftId' | 'nightShift'>,
  rebuilt: RosterRoute
): RosterRoute {
  return {
    ...rebuilt,
    ...(original.bandId !== undefined ? { bandId: original.bandId } : {}),
    ...(original.shiftTime !== undefined ? { shiftTime: original.shiftTime } : {}),
    ...(original.shiftId !== undefined ? { shiftId: original.shiftId } : {}),
    ...(typeof original.nightShift === 'boolean' ? { nightShift: original.nightShift } : {}),
  };
}

/**
 * Returns a shift object aligned with a route's own shiftTime (for multi-time rosters)
 * so automatic stop re-sequencing calculates plannedTimes from the correct time.
 */
export function shiftWithRouteTime(
  route: Pick<RosterRoute, 'shiftTime' | 'nightShift'>,
  fallbackShift: ShiftRecord,
  direction: RosterDirection
): ShiftRecord {
  const cleanTime = (route.shiftTime ?? '').trim();
  if (!/^\d{2}:\d{2}$/.test(cleanTime)) {
    return fallbackShift;
  }
  return {
    ...fallbackShift,
    loginTime: direction === 'PICKUP' ? cleanTime : fallbackShift.loginTime,
    logoutTime: direction === 'DROP' ? cleanTime : fallbackShift.logoutTime,
    nightFlag: typeof route.nightShift === 'boolean' ? route.nightShift : fallbackShift.nightFlag,
  };
}

/**
 * Replaces the first matched route slot with the merged route and drops the other
 * merged route IDs in place, preserving surrounding route numbering & order.
 */
export function replaceMergedRoutesInPlace(
  routes: RosterRoute[],
  mergedRouteIds: string[],
  mergedRoute: RosterRoute
): RosterRoute[] {
  const idSet = new Set(mergedRouteIds);
  let inserted = false;
  const out: RosterRoute[] = [];
  for (const r of routes) {
    if (idSet.has(r.id)) {
      if (!inserted) {
        out.push(mergedRoute);
        inserted = true;
      }
      continue;
    }
    out.push(r);
  }
  if (!inserted) out.push(mergedRoute);
  return out;
}
