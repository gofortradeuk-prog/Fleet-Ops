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
} from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  buildCreateAuditFields,
  buildUpdateAuditFields,
  writeAuditLog,
} from '../lib/auditFields';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { isTimeInNightWindow, mergeGuardRules } from '../lib/rosterEngine';
import { computeEscortRequired } from './employees.service';
import {
  cleanEmployeeId,
  parseMasterDirection,
  parseShiftTimeHHmm,
} from './masterData.service';
import type { ClientRecord } from '../types/auth';
import type { EmployeeGender, EmployeeRecord } from '../types/employee';
import type { EmployeeDutyRecord } from '../types/masterData';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../types/masters';
import type { RateCardRecord } from '../types/rateCard';
import type {
  RosterConfigRecord,
  RosterDirection,
  RosterRecord,
  RosterStatus,
  UploadedRosterRow,
} from '../types/roster';

export type MasterRosterTypeChoice = 'LOGIN' | 'LOGOUT' | 'BOTH';

export type MasterRosterLineStatus =
  | 'OK'
  | 'Address missing'
  | 'Zone missing'
  | 'Not in master'
  | 'Needs direction'
  | 'Needs time'
  | 'Assumed from last duty'
  | 'Duplicate in list';

export interface MasterRosterSeedEntry {
  employeeId: string;
  directionHint?: RosterDirection | null;
  shiftTimeHint?: string;
  source: 'PASTE' | 'FILE' | 'MASTER_DATE' | 'SEARCH';
}

export interface MasterRosterPreviewLine {
  rowKey: string;
  employeeDocId: string;
  employeeId: string;
  name: string;
  gender: EmployeeGender;
  direction: RosterDirection | null; // PICKUP (Login) | DROP (Logout) | null when Needs direction
  shiftTime: string; // HH:mm or ''
  shiftId: string; // matching shift doc id if available
  address: string;
  zoneId: string;
  zoneName: string;
  guardRequired: boolean;
  status: MasterRosterLineStatus;
  timeAssumed: boolean;
  timeConfirmed: boolean;
  warnings: string[];
  missingRateWarning?: string | null;
}

export type ExistingDraftAction = 'REPLACE' | 'ADD_MISSING' | 'CANCEL';

function makeSafeIdSegment(raw: string, maxLen: number): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen) || 'x';
}

/**
 * Deterministic roster document ID per (client, site, date, direction).
 * Strictly matches ^[a-zA-Z0-9_\-]+$ and stays <= 128 chars.
 */
export function makeMasterRosterDocId(
  clientId: string,
  siteId: string,
  date: string,
  direction: RosterDirection
): string {
  const c = makeSafeIdSegment(clientId, 32);
  const s = makeSafeIdSegment(siteId, 32);
  const d = date.replace(/[^0-9-]/g, '').slice(0, 12);
  const dir = direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT';
  return `ros_${c}_${s}_${d}_${dir}`.slice(0, 128);
}

/**
 * Format YYYY-MM-DD as dd-mm-yyyy for roster title.
 */
export function formatDateDdMmYyyy(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export function buildMasterRosterTitle(
  client: ClientRecord | undefined,
  site: SiteRecord | undefined,
  date: string,
  direction: RosterDirection
): string {
  const cName = client?.code || client?.name || 'Client';
  const sName = site?.name || 'Site';
  const label = direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT';
  return `${cName} ${sName} ${formatDateDdMmYyyy(date)} ${label}`.slice(0, 160);
}

/**
 * Parse pasted employee IDs separated by commas, spaces, tabs, semicolons, or newlines.
 */
export function parsePastedEmployeeIds(rawText: string): MasterRosterSeedEntry[] {
  const tokens = rawText
    .split(/[\s,;\t\r\n]+/)
    .map((t) => cleanEmployeeId(t))
    .filter(Boolean);
  return tokens.map((id) => ({
    employeeId: id,
    directionHint: null,
    shiftTimeHint: '',
    source: 'PASTE' as const,
  }));
}

/**
 * Parse an uploaded Excel or CSV file containing EmpId, optionally Direction and Shift Time.
 * Loads xlsx dynamically so initial and Driver App bundles stay lean.
 */
export async function parseMasterRosterInputFile(
  file: File
): Promise<MasterRosterSeedEntry[]> {
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', raw: false, cellDates: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('The uploaded file contains no sheets.');
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: false,
  });
  if (rows.length === 0) throw new Error('The uploaded file has no data rows.');

  const normalizeKey = (k: string) => k.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const pickField = (row: Record<string, unknown>, candidates: string[]): unknown => {
    const entries = Object.entries(row);
    for (const c of candidates) {
      const hit = entries.find(([k]) => normalizeKey(k) === c);
      if (hit && hit[1] !== '' && hit[1] !== null && hit[1] !== undefined) return hit[1];
    }
    return '';
  };

  const results: MasterRosterSeedEntry[] = [];
  for (const row of rows) {
    const rawId = pickField(row, [
      'empid',
      'employeeid',
      'empcode',
      'employeecode',
      'empno',
      'staffid',
      'id',
    ]);
    const empId = cleanEmployeeId(rawId);
    if (!empId) continue;

    const rawDir = pickField(row, ['direction', 'loginlogout', 'triptype', 'mode', 'type']);
    const dirParsed = parseMasterDirection(rawDir);

    const rawTime = pickField(row, [
      'shifttime',
      'shifttypetime',
      'time',
      'reportingtime',
      'shift',
    ]);
    const timeParsed = parseShiftTimeHHmm(rawTime);

    results.push({
      employeeId: empId,
      directionHint: dirParsed?.direction ?? null,
      shiftTimeHint: timeParsed ?? '',
      source: 'FILE',
    });
  }

  return results;
}

/**
 * Load master duty rows for a specific (clientId, date) — optionally filtered by siteId.
 */
export async function loadDutiesForClientDate(
  clientId: string,
  date: string,
  siteId?: string
): Promise<EmployeeDutyRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'employeeDuties'),
        where('clientId', '==', clientId),
        where('date', '==', date),
        limit(5000)
      )
    );
    return snap.docs
      .map((d) => d.data() as EmployeeDutyRecord)
      .filter((r) => !r.isDeleted && (!siteId || r.siteId === siteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'employeeDuties');
  }
}

/**
 * Match a shift doc ID for (direction, shiftTime) from client's shifts.
 */
export function findMatchingShiftId(
  direction: RosterDirection,
  shiftTime: string,
  shifts: ShiftRecord[]
): string {
  if (!shiftTime) return '';
  const targetPrefix = direction === 'PICKUP' ? 'login' : 'logout';
  const targetName = `${targetPrefix} ${shiftTime}`.toLowerCase();
  const byName = shifts.find((s) => !s.isDeleted && s.name.trim().toLowerCase() === targetName);
  if (byName) return byName.id;
  const byTime = shifts.find(
    (s) =>
      !s.isDeleted &&
      (s.tripType === direction || s.tripType === 'BOTH') &&
      (direction === 'PICKUP' ? s.loginTime === shiftTime : s.logoutTime === shiftTime)
  );
  return byTime?.id ?? '';
}

/**
 * Check whether a zone has at least one active rate card slab on the given date
 * across CLIENT, VENDOR, and SUB_VENDOR rate cards applicable to the client.
 */
export function checkZoneMissingRate(params: {
  zoneId: string;
  clientId: string;
  date: string;
  rateCards: RateCardRecord[];
}): { missingClient: boolean; missingVendor: boolean; missingSubVendor: boolean; warning: string | null } {
  const { zoneId, clientId, date, rateCards } = params;
  if (!zoneId) {
    return {
      missingClient: true,
      missingVendor: true,
      missingSubVendor: true,
      warning: 'No zone — cannot match rate card',
    };
  }

  const activeForClient = rateCards.filter((rc) => {
    if (rc.isDeleted) return false;
    const isActiveStatus = rc.status === 'Active' || rc.status === 'active';
    if (!isActiveStatus) return false;
    if (rc.effectiveFrom && date < rc.effectiveFrom) return false;
    if (rc.effectiveTo && date > rc.effectiveTo) return false;
    return rc.partyId === clientId || (rc.clientIds ?? []).includes(clientId);
  });

  const hasSlabForType = (type: RateCardRecord['type']) => {
    const cards = activeForClient.filter((rc) => rc.type === type);
    if (cards.length === 0) return null; // no card configured for this party type
    return cards.some((rc) => (rc.slabs ?? []).some((sl) => sl.zoneId === zoneId && Number(sl.rate) > 0));
  };

  const clientHas = hasSlabForType('CLIENT');
  const vendorHas = hasSlabForType('VENDOR');
  const subVendorHas = hasSlabForType('SUB_VENDOR');

  const missingParties: string[] = [];
  if (clientHas === false) missingParties.push('Client');
  if (vendorHas === false) missingParties.push('Vendor');
  if (subVendorHas === false) missingParties.push('Sub-vendor');
  if (clientHas === null && vendorHas === null && subVendorHas === null) {
    return {
      missingClient: true,
      missingVendor: false,
      missingSubVendor: false,
      warning: 'No active rate card found for this client/zone',
    };
  }

  return {
    missingClient: clientHas === false,
    missingVendor: vendorHas === false,
    missingSubVendor: subVendorHas === false,
    warning:
      missingParties.length > 0
        ? `No rate for this zone in ${missingParties.join(', ')} rate card`
        : null,
  };
}

function computePrimaryStatus(line: {
  notInMaster: boolean;
  isDuplicate: boolean;
  direction: RosterDirection | null;
  zoneId: string;
  shiftTime: string;
  timeAssumed: boolean;
  timeConfirmed: boolean;
  address: string;
}): MasterRosterLineStatus {
  if (line.notInMaster) return 'Not in master';
  if (line.isDuplicate) return 'Duplicate in list';
  if (!line.direction) return 'Needs direction';
  if (!line.zoneId) return 'Zone missing';
  if (!line.shiftTime) return 'Needs time';
  if (line.timeAssumed && !line.timeConfirmed) return 'Assumed from last duty';
  if (!line.address) return 'Address missing';
  return 'OK';
}

export function resolveMasterRosterLines(params: {
  seeds: MasterRosterSeedEntry[];
  rosterType: MasterRosterTypeChoice;
  clientId: string;
  date: string;
  employees: EmployeeRecord[];
  dutiesForDate: EmployeeDutyRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  rateCards: RateCardRecord[];
  rosterConfig?: RosterConfigRecord | null;
}): MasterRosterPreviewLine[] {
  const {
    seeds,
    rosterType,
    clientId,
    date,
    employees,
    dutiesForDate,
    zones,
    shifts,
    rateCards,
    rosterConfig,
  } = params;

  const empByCode = new Map<string, EmployeeRecord>();
  for (const e of employees) {
    if (e.isDeleted || e.clientId !== clientId) continue;
    empByCode.set(e.employeeId.trim().toUpperCase(), e);
  }

  const dutiesByCode = new Map<string, EmployeeDutyRecord[]>();
  for (const d of dutiesForDate) {
    const key = d.employeeId.trim().toUpperCase();
    const list = dutiesByCode.get(key) ?? [];
    list.push(d);
    dutiesByCode.set(key, list);
  }

  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const guardRules = mergeGuardRules(rosterConfig);
  const nightStart = guardRules.nightStartTime || '20:00';
  const nightEnd = guardRules.nightEndTime || '06:00';

  const seenDirKeys = new Set<string>();
  const lines: MasterRosterPreviewLine[] = [];
  let seq = 0;

  const pushResolved = (
    empCode: string,
    emp: EmployeeRecord | undefined,
    direction: RosterDirection | null,
    fileTimeHint: string,
    matchedDuty: EmployeeDutyRecord | undefined,
    extraWarnings: string[]
  ) => {
    seq++;
    const dirKey = `${empCode.toUpperCase()}__${direction ?? 'NONE'}`;
    const isDuplicate = seenDirKeys.has(dirKey);
    seenDirKeys.add(dirKey);

    if (!emp) {
      lines.push({
        rowKey: `row_${seq}_${empCode}`,
        employeeDocId: '',
        employeeId: empCode,
        name: '—',
        gender: 'Other',
        direction: direction,
        shiftTime: fileTimeHint,
        shiftId: '',
        address: '',
        zoneId: '',
        zoneName: '',
        guardRequired: false,
        status: 'Not in master',
        timeAssumed: false,
        timeConfirmed: false,
        warnings: ['Employee ID not found in master for this client'],
        missingRateWarning: null,
      });
      return;
    }

    const warnings = [...extraWarnings];
    let shiftTime = '';
    let timeAssumed = false;

    if (matchedDuty?.shiftTime) {
      shiftTime = matchedDuty.shiftTime;
    } else if (fileTimeHint) {
      shiftTime = fileTimeHint;
    } else if (emp.lastShiftTime) {
      shiftTime = emp.lastShiftTime;
      timeAssumed = true;
      warnings.push('Time assumed from last duty — please confirm');
    } else {
      warnings.push('No shift time found — enter HH:mm');
    }

    const zoneId = emp.zoneId || '';
    const zoneObj = zoneId ? zoneById.get(zoneId) : undefined;
    const zoneName = zoneObj?.name ?? '';
    const address = emp.homeAddress || emp.pickupPoint || matchedDuty?.address || '';
    if (!address) warnings.push('Address missing (allowed, routing uses zone & distance)');
    if (!zoneId) warnings.push('Zone missing — select a zone before creating');

    const isNight = shiftTime ? isTimeInNightWindow(shiftTime, nightStart, nightEnd) : false;
    const empDefaultShift = emp.defaultShiftId
      ? shifts.find((s) => s.id === emp.defaultShiftId)
      : undefined;
    // Informational only — route generation ignores this in MANUAL guard mode.
    const guardRequired =
      Boolean(matchedDuty?.guardRequired) ||
      computeEscortRequired(emp.gender, empDefaultShift, undefined, emp.escortRequired, 'MANUAL');
    void isNight;

    const shiftId =
      matchedDuty?.shiftId || (direction && shiftTime ? findMatchingShiftId(direction, shiftTime, shifts) : '');

    const rateCheck = checkZoneMissingRate({ zoneId, clientId, date, rateCards });
    if (rateCheck.warning) {
      warnings.push(rateCheck.warning);
    }

    const status = computePrimaryStatus({
      notInMaster: false,
      isDuplicate,
      direction,
      zoneId,
      shiftTime,
      timeAssumed,
      timeConfirmed: false,
      address,
    });

    lines.push({
      rowKey: `row_${seq}_${emp.id}_${direction ?? 'NONE'}`,
      employeeDocId: emp.id,
      employeeId: emp.employeeId,
      name: emp.name,
      gender: emp.gender,
      direction,
      shiftTime,
      shiftId,
      address,
      zoneId,
      zoneName,
      guardRequired,
      status,
      timeAssumed,
      timeConfirmed: false,
      warnings,
      missingRateWarning: rateCheck.warning,
    });
  };

  for (const seed of seeds) {
    const empCode = cleanEmployeeId(seed.employeeId);
    if (!empCode) continue;
    const key = empCode.toUpperCase();
    const emp = empByCode.get(key);
    const empDuties = dutiesByCode.get(key) ?? [];

    if (rosterType === 'LOGIN' || rosterType === 'LOGOUT') {
      const targetDir: RosterDirection = rosterType === 'LOGIN' ? 'PICKUP' : 'DROP';
      const matchingDuty = empDuties.find((d) => d.direction === targetDir);
      const extraWarnings: string[] = [];

      if (!matchingDuty && empDuties.length > 0) {
        const otherDir = empDuties[0].direction === 'PICKUP' ? 'Login' : 'Logout';
        extraWarnings.push(`Master says ${otherDir} for this date`);
      }

      pushResolved(empCode, emp, targetDir, seed.shiftTimeHint ?? '', matchingDuty, extraWarnings);
    } else {
      // BOTH mode: split by file direction hint, else master duty rows for that date, else lastDirection
      if (seed.directionHint) {
        const matchingDuty = empDuties.find((d) => d.direction === seed.directionHint);
        const extraWarnings: string[] = [];
        if (!matchingDuty && empDuties.length > 0) {
          const otherDir = empDuties[0].direction === 'PICKUP' ? 'Login' : 'Logout';
          extraWarnings.push(`Master says ${otherDir} for this date`);
        }
        pushResolved(
          empCode,
          emp,
          seed.directionHint,
          seed.shiftTimeHint ?? '',
          matchingDuty,
          extraWarnings
        );
      } else if (empDuties.length > 0) {
        // Emit once for each distinct direction scheduled in the master for this date
        const loginDuty = empDuties.find((d) => d.direction === 'PICKUP');
        const logoutDuty = empDuties.find((d) => d.direction === 'DROP');
        if (loginDuty) {
          pushResolved(empCode, emp, 'PICKUP', seed.shiftTimeHint ?? '', loginDuty, []);
        }
        if (logoutDuty) {
          pushResolved(empCode, emp, 'DROP', seed.shiftTimeHint ?? '', logoutDuty, []);
        }
      } else if (emp?.lastDirection) {
        pushResolved(empCode, emp, emp.lastDirection, seed.shiftTimeHint ?? '', undefined, [
          `Direction assumed from last duty (${emp.lastDirection === 'PICKUP' ? 'Login' : 'Logout'})`,
        ]);
      } else {
        pushResolved(empCode, emp, null, seed.shiftTimeHint ?? '', undefined, [
          'Needs Login/Logout direction',
        ]);
      }
    }
  }

  return lines;
}

export function recomputePreviewLineStatus(
  line: MasterRosterPreviewLine,
  allLines: MasterRosterPreviewLine[]
): MasterRosterLineStatus {
  if (!line.employeeDocId) return 'Not in master';
  const dupCount = allLines.filter(
    (other) =>
      other.employeeDocId &&
      other.employeeDocId === line.employeeDocId &&
      other.direction === line.direction
  ).length;
  return computePrimaryStatus({
    notInMaster: false,
    isDuplicate: dupCount > 1 && allLines.find((x) => x.employeeDocId === line.employeeDocId && x.direction === line.direction)?.rowKey !== line.rowKey,
    direction: line.direction,
    zoneId: line.zoneId,
    shiftTime: line.shiftTime,
    timeAssumed: line.timeAssumed,
    timeConfirmed: line.timeConfirmed,
    address: line.address,
  });
}

export async function findExistingMasterRoster(
  clientId: string,
  siteId: string,
  date: string,
  direction: RosterDirection
): Promise<RosterRecord | null> {
  const id = makeMasterRosterDocId(clientId, siteId, date, direction);
  const snap = await getDoc(doc(db, 'rosters', id));
  if (!snap.exists()) return null;
  const data = snap.data() as RosterRecord;
  if (data.isDeleted) return null;
  return data;
}

export async function saveMultiTimeMasterRoster(params: {
  actorUid: string;
  client: ClientRecord;
  site: SiteRecord;
  date: string;
  direction: RosterDirection;
  lines: MasterRosterPreviewLine[];
  existingAction?: ExistingDraftAction;
}): Promise<{ roster: RosterRecord; action: 'CREATED' | 'REPLACED' | 'MERGED' | 'SKIPPED_PUBLISHED' | 'CANCELLED' }> {
  const { actorUid, client, site, date, direction, lines, existingAction = 'REPLACE' } = params;
  const id = makeMasterRosterDocId(client.id, site.id, date, direction);
  const title = buildMasterRosterTitle(client, site, date, direction);

  const validLines = lines.filter(
    (l) =>
      Boolean(l.employeeDocId) &&
      l.direction === direction &&
      Boolean(l.zoneId) &&
      Boolean(l.shiftTime) &&
      l.status !== 'Duplicate in list' &&
      l.status !== 'Not in master'
  );

  const toUploadedRow = (l: MasterRosterPreviewLine): UploadedRosterRow => ({
    employeeDocId: l.employeeDocId,
    employeeId: l.employeeId,
    shiftId: l.shiftId || '',
    shiftTime: l.shiftTime,
    direction,
    guardRequired: Boolean(l.guardRequired),
    zoneId: l.zoneId,
    zoneName: l.zoneName,
    address: l.address,
  });

  const existing = await findExistingMasterRoster(client.id, site.id, date, direction);

  if (existing && (existing.status === 'Published' || existing.status === 'Completed')) {
    return { roster: existing, action: 'SKIPPED_PUBLISHED' };
  }

  if (existing && existingAction === 'CANCEL') {
    return { roster: existing, action: 'CANCELLED' };
  }

  try {
    if (existing && existingAction === 'ADD_MISSING') {
      const existingRows = existing.uploadedRosterRows ?? [];
      const existingDocIds = new Set(existingRows.map((r) => r.employeeDocId));
      const additions = validLines.filter((l) => !existingDocIds.has(l.employeeDocId)).map(toUploadedRow);
      const mergedRows = [...existingRows, ...additions];

      await updateDoc(doc(db, 'rosters', id), {
        uploadedRosterRows: mergedRows,
        shiftId: 'MULTI',
        shiftMode: 'MULTI',
        title,
        ...buildUpdateAuditFields(actorUid),
      });

      await writeAuditLog({
        userId: actorUid,
        action: 'MASTER_ROSTER_UPDATED',
        entity: 'rosters',
        entityId: id,
        after: { mode: 'ADD_MISSING', addedCount: additions.length, totalEmployees: mergedRows.length },
      });

      return {
        roster: { ...existing, uploadedRosterRows: mergedRows, shiftId: 'MULTI', shiftMode: 'MULTI', title },
        action: 'MERGED',
      };
    }

    const uploadedRows = validLines.map(toUploadedRow);

    if (existing && existingAction === 'REPLACE') {
      await updateDoc(doc(db, 'rosters', id), {
        clientId: client.id,
        siteId: site.id,
        shiftId: 'MULTI',
        shiftMode: 'MULTI',
        date,
        direction,
        title,
        status: 'Draft' as RosterStatus,
        employeeSource: 'MASTER',
        manualEmployeeIds: [],
        removedEmployeeIds: [],
        excludedEmployees: [],
        uploadedRosterRows: uploadedRows,
        routes: [],
        assignedVendorIds: [],
        clubHistory: [],
        shortfallSummary: null,
        ...buildUpdateAuditFields(actorUid),
      });

      await writeAuditLog({
        userId: actorUid,
        action: 'MASTER_ROSTER_UPDATED',
        entity: 'rosters',
        entityId: id,
        after: { mode: 'REPLACE', employeeCount: uploadedRows.length, direction, date },
      });

      return {
        roster: {
          ...existing,
          shiftId: 'MULTI',
          shiftMode: 'MULTI',
          title,
          status: 'Draft',
          uploadedRosterRows: uploadedRows,
          routes: [],
        },
        action: 'REPLACED',
      };
    }

    // Create brand new deterministic roster document
    const payload = {
      id,
      clientId: client.id,
      siteId: site.id,
      shiftId: 'MULTI',
      shiftMode: 'MULTI' as const,
      date,
      direction,
      title,
      status: 'Draft' as RosterStatus,
      recurrenceGroupId: null,
      recurrenceRule: null,
      employeeSource: 'MASTER' as const,
      manualEmployeeIds: [],
      removedEmployeeIds: [],
      excludedEmployees: [],
      uploadedRosterRows: uploadedRows,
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

    await setDoc(doc(db, 'rosters', id), payload);

    await writeAuditLog({
      userId: actorUid,
      action: 'MASTER_ROSTER_CREATED',
      entity: 'rosters',
      entityId: id,
      after: { employeeCount: uploadedRows.length, direction, date, title },
    });

    return {
      roster: {
        ...payload,
        createdAt: null,
        updatedAt: null,
      },
      action: 'CREATED',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `rosters/${id}`);
  }
}
