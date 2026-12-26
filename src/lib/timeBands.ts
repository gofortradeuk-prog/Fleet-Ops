import {
  generateRoutesForRoster,
  isTimeInNightWindow,
  mergeGuardRules,
  parseTimeToMinutes,
} from './rosterEngine';
import type { EmployeeRecord } from '../types/employee';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type {
  DistanceMatrixLookup,
  RosterConfigRecord,
  RosterDirection,
  RosterRoute,
  RosterTimeBand,
  UploadedRosterRow,
} from '../types/roster';

export interface GroupedTimeBand extends RosterTimeBand {
  minTime: string;
  maxTime: string;
  nightFlag: boolean;
  employees: EmployeeRecord[];
  shiftTimes: string[];
}

export interface BandFleetGapRow {
  bandId: string;
  referenceTime: string;
  employeeCount: number;
  routesCount: number;
  cabsAllocated: number;
  shortfall: number;
}

function formatMinToHHmm(totalMin: number): string {
  const norm = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function resolveTimeBandWidthMin(config?: Partial<RosterConfigRecord> | null): number {
  const val = Number(config?.timeBandWidthMin ?? config?.clubbingMaxShiftGapMin ?? 30);
  if (!Number.isFinite(val) || val < 0) return 30;
  return Math.min(180, Math.round(val));
}

/**
 * Group a roster's employees into time bands where shift times fall within `bandWidthMin`.
 * - LOGIN (PICKUP): referenceTime is the EARLIEST shift time in the band.
 * - LOGOUT (DROP): referenceTime is the LATEST shift time in the band.
 */
export function buildTimeBandsForRoster(params: {
  employees: EmployeeRecord[];
  uploadedRows?: UploadedRosterRow[];
  direction: RosterDirection;
  bandWidthMin: number;
  shifts?: ShiftRecord[];
  config?: Partial<RosterConfigRecord> | null;
  existingBands?: RosterTimeBand[];
  clientId?: string;
}): GroupedTimeBand[] {
  const {
    employees,
    uploadedRows = [],
    direction,
    bandWidthMin,
    shifts = [],
    config,
    existingBands = [],
    clientId = 'client',
  } = params;

  if (employees.length === 0) return [];

  const rowByEmpDoc = new Map<string, UploadedRosterRow>();
  for (const r of uploadedRows) rowByEmpDoc.set(r.employeeDocId, r);

  const shiftById = new Map(shifts.map((s) => [s.id, s]));
  const existingLockByBandId = new Map(existingBands.map((b) => [b.bandId, Boolean(b.locked)]));
  const guardRules = mergeGuardRules(config);
  const nightStart = guardRules.nightStartTime || '20:00';
  const nightEnd = guardRules.nightEndTime || '06:00';

  const entries = employees.map((emp) => {
    const up = rowByEmpDoc.get(emp.id);
    const defaultShift = emp.defaultShiftId ? shiftById.get(emp.defaultShiftId) : undefined;
    const rawTime =
      up?.shiftTime ||
      (direction === 'PICKUP' ? defaultShift?.loginTime : defaultShift?.logoutTime) ||
      emp.lastShiftTime ||
      (direction === 'PICKUP' ? '09:00' : '18:00');
    const cleanTime = /^\d{2}:\d{2}$/.test(rawTime)
      ? rawTime
      : direction === 'PICKUP'
      ? '09:00'
      : '18:00';
    const minutes = parseTimeToMinutes(cleanTime);
    const shiftId = up?.shiftId || defaultShift?.id || '';
    return { emp, cleanTime, minutes, shiftId };
  });

  entries.sort((a, b) => a.minutes - b.minutes || a.emp.employeeId.localeCompare(b.emp.employeeId));

  const clusters: Array<typeof entries> = [];
  for (const entry of entries) {
    const current = clusters[clusters.length - 1];
    if (!current || entry.minutes - current[0].minutes > bandWidthMin) {
      clusters.push([entry]);
    } else {
      current.push(entry);
    }
  }

  return clusters.map((cluster, idx) => {
    const sortedMins = cluster.map((c) => c.minutes);
    const minMin = Math.min(...sortedMins);
    const maxMin = Math.max(...sortedMins);
    const minTime = formatMinToHHmm(minMin);
    const maxTime = formatMinToHHmm(maxMin);
    // LOGIN -> earliest time in band; LOGOUT -> latest time in band
    const referenceTime = direction === 'PICKUP' ? minTime : maxTime;
    const refEntry =
      direction === 'PICKUP'
        ? cluster[0]
        : cluster[cluster.length - 1];

    const matchedShift =
      refEntry.shiftId ||
      shifts.find(
        (s) =>
          !s.isDeleted &&
          (s.tripType === direction || s.tripType === 'BOTH') &&
          (direction === 'PICKUP' ? s.loginTime === referenceTime : s.logoutTime === referenceTime)
      )?.id ||
      `band_${direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT'}_${referenceTime.replace(':', '')}`;

    const bandId = `band_${direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT'}_${referenceTime.replace(':', '')}`;
    const nightFlag = isTimeInNightWindow(referenceTime, nightStart, nightEnd);

    // Ensure unique bandId if two clusters somehow resolve to the same HH:mm
    const finalBandId = existingLockByBandId.has(bandId) ? bandId : `${bandId}${idx > 0 && clusters[idx - 1][0].cleanTime === refEntry.cleanTime ? `_${idx + 1}` : ''}`;

    return {
      bandId: finalBandId,
      referenceTime,
      shiftId: matchedShift,
      employeeCount: cluster.length,
      locked: existingLockByBandId.get(finalBandId) ?? false,
      minTime,
      maxTime,
      nightFlag,
      employees: cluster.map((c) => c.emp),
      shiftTimes: Array.from(new Set(cluster.map((c) => c.cleanTime))).sort(),
    };
  });
}

export function buildSyntheticShiftForBand(params: {
  clientId: string;
  direction: RosterDirection;
  band: GroupedTimeBand;
}): ShiftRecord {
  const { clientId, direction, band } = params;
  const dirLabel = direction === 'PICKUP' ? 'Login' : 'Logout';
  return {
    id: band.shiftId || band.bandId,
    clientId,
    name: `${dirLabel} ${band.referenceTime}`,
    loginTime: direction === 'PICKUP' ? band.referenceTime : '',
    logoutTime: direction === 'DROP' ? band.referenceTime : '',
    tripType: direction,
    nightFlag: band.nightFlag,
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    bufferMinutes: 0,
    status: 'active',
    isActive: true,
    isDeleted: false,
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: null,
    updatedAt: null,
  };
}

/**
 * Strip heavy runtime fields before storing bands[] inside Firestore RosterRecord.
 */
export function toPersistedTimeBands(bands: GroupedTimeBand[]): RosterTimeBand[] {
  return bands.map((b) => ({
    bandId: b.bandId,
    referenceTime: b.referenceTime,
    shiftId: b.shiftId,
    employeeCount: b.employeeCount,
    locked: Boolean(b.locked),
  }));
}

/**
 * Run the existing route generation engine ONCE per time band (never rewriting the engine)
 * and combine results into a single routes list while respecting locked routes and locked bands.
 */
export function generateRoutesByTimeBands(params: {
  bands: GroupedTimeBand[];
  existingRoutes: RosterRoute[];
  clientId: string;
  site: SiteRecord;
  direction: RosterDirection;
  vehicleTypes: VehicleTypeRecord[];
  zones: ZoneRecord[];
  config: RosterConfigRecord;
  matrix?: DistanceMatrixLookup;
  uploadedRows?: UploadedRosterRow[];
  onlyBandId?: string;
}): RosterRoute[] {
  const {
    bands,
    existingRoutes,
    clientId,
    site,
    direction,
    vehicleTypes,
    zones,
    config,
    matrix,
    uploadedRows,
    onlyBandId,
  } = params;

  const combined: RosterRoute[] = [];
  const activeBandIds = new Set(bands.map((b) => b.bandId));

  // Keep any existing routes that belong to bands we are NOT regenerating
  const existingByBand = new Map<string, RosterRoute[]>();
  for (const r of existingRoutes) {
    const bKey = r.bandId || '__UNBANDED__';
    const list = existingByBand.get(bKey) ?? [];
    list.push(r);
    existingByBand.set(bKey, list);
  }

  for (const band of bands) {
    const existingForBand = existingByBand.get(band.bandId) ?? [];
    const shouldSkip = (onlyBandId && band.bandId !== onlyBandId) || (band.locked && !onlyBandId);

    if (shouldSkip) {
      combined.push(...existingForBand);
      continue;
    }

    const syntheticShift = buildSyntheticShiftForBand({ clientId, direction, band });
    const bandCodePrefix = `B${band.referenceTime.replace(':', '')}`;

    const generated = generateRoutesForRoster({
      employees: band.employees,
      existingRoutes: existingForBand,
      site,
      shift: syntheticShift,
      direction,
      vehicleTypes,
      zones,
      config,
      matrix,
      uploadedRows,
    });

    const tagged: RosterRoute[] = generated.map((r, idx) => ({
      ...r,
      id: r.id.startsWith(`${band.bandId}_`) ? r.id : `${band.bandId}_${r.id}`,
      code: r.code.startsWith(bandCodePrefix)
        ? r.code
        : `${bandCodePrefix}-${String(idx + 1).padStart(2, '0')}`,
      bandId: band.bandId,
      shiftTime: band.referenceTime,
      shiftId: band.shiftId,
      nightShift: band.nightFlag,
    }));

    combined.push(...tagged);
  }

  // Keep locked orphan routes if any employee moved out of active bands
  if (onlyBandId) {
    for (const [bKey, rList] of existingByBand.entries()) {
      if (!activeBandIds.has(bKey)) {
        combined.push(...rList.filter((r) => r.locked));
      }
    }
  }

  return combined;
}

/**
 * Compute cab/route shortfall breakdown per band for the Fleet Gap panel.
 */
export function computeFleetGapByBand(
  bands: GroupedTimeBand[],
  routes: RosterRoute[]
): BandFleetGapRow[] {
  return bands.map((b) => {
    const bRoutes = routes.filter((r) => r.bandId === b.bandId);
    const allocated = bRoutes.filter((r) => Boolean(r.vehicleId && r.driverId)).length;
    return {
      bandId: b.bandId,
      referenceTime: b.referenceTime,
      employeeCount: b.employeeCount,
      routesCount: bRoutes.length,
      cabsAllocated: allocated,
      shortfall: Math.max(0, bRoutes.length - allocated),
    };
  });
}
