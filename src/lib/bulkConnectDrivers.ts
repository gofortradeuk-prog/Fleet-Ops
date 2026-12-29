import {
  normalizeHeaderKey,
  type HeaderFieldSpec,
  type ParsedExcelRow,
} from './excel';
import type { UserRecord, VendorRecord } from '../types/auth';
import type {
  DriverRecord,
  DriverVehicleMappingRecord,
  VehicleRecord,
} from '../types/fleet';

export type BulkConnectConflictStrategy = 'REPLACE' | 'SKIP';

export const BULK_CONNECT_HEADERS = {
  regNo: [
    'registrationnumber',
    'regno',
    'registrationno',
    'vehicleno',
    'vehiclenumber',
    'cabnumber',
    'cabno',
    'vehicleregno',
    'regnumber',
  ],
  driverName: ['drivername', 'name', 'driver', 'fullname'],
  driverPhone: [
    'drivermobilenumber',
    'driverphone',
    'drivermobile',
    'mobilenumber',
    'mobile',
    'phone',
    'phonenumber',
    'contact',
    'contactnumber',
  ],
  vendorCode: ['vendorcode', 'vendor', 'vendorid', 'ownercode', 'owner'],
  licenceNo: ['licenceno', 'licenseno', 'licencenumber', 'licensenumber', 'dlno', 'dlnumber', 'dl'],
  licenceExpiry: ['licenceexpiry', 'licenseexpiry', 'dlexpiry', 'expirydate', 'licenceexpirydate', 'licenseexpirydate'],
} as const;

export const BULK_UPDATE_DRIVER_HEADERS = {
  driverPhone: [
    'driverphone',
    'drivermobilenumber',
    'drivermobile',
    'mobilenumber',
    'mobile',
    'phone',
    'phonenumber',
    'contact',
  ],
  licenceNo: ['licenceno', 'licenseno', 'licencenumber', 'licensenumber', 'dlno', 'dlnumber', 'dl'],
  licenceExpiry: ['licenceexpiry', 'licenseexpiry', 'dlexpiry', 'expirydate', 'licenceexpirydate', 'licenseexpirydate'],
  alternatePhone: ['alternatephone', 'altphone', 'altmobile', 'alternatemobile', 'secondaryphone'],
  email: ['email', 'emailid', 'emailaddress'],
  dob: ['dob', 'dateofbirth', 'birthdate'],
  aadhaarLast4: ['aadhaarlast4', 'aadharlast4', 'aadhaar', 'aadhar'],
} as const;

export const BULK_CONNECT_HEADER_FIELDS: HeaderFieldSpec[] = [
  { key: 'regNo', label: 'Registration Number', required: true, aliases: [...BULK_CONNECT_HEADERS.regNo] },
  { key: 'driverName', label: 'Driver Name', required: false, aliases: [...BULK_CONNECT_HEADERS.driverName] },
  { key: 'driverPhone', label: 'Driver Mobile Number', required: true, aliases: [...BULK_CONNECT_HEADERS.driverPhone] },
  { key: 'vendorCode', label: 'Vendor Code', required: false, aliases: [...BULK_CONNECT_HEADERS.vendorCode] },
  { key: 'licenceNo', label: 'Licence No', required: false, aliases: [...BULK_CONNECT_HEADERS.licenceNo] },
  { key: 'licenceExpiry', label: 'Licence Expiry', required: false, aliases: [...BULK_CONNECT_HEADERS.licenceExpiry] },
];

export const BULK_UPDATE_DRIVER_HEADER_FIELDS: HeaderFieldSpec[] = [
  { key: 'driverPhone', label: 'Driver Mobile Number', required: true, aliases: [...BULK_UPDATE_DRIVER_HEADERS.driverPhone] },
  { key: 'licenceNo', label: 'Licence No', required: false, aliases: [...BULK_UPDATE_DRIVER_HEADERS.licenceNo] },
  { key: 'licenceExpiry', label: 'Licence Expiry', required: false, aliases: [...BULK_UPDATE_DRIVER_HEADERS.licenceExpiry] },
  { key: 'alternatePhone', label: 'Alternate Phone', required: false, aliases: [...BULK_UPDATE_DRIVER_HEADERS.alternatePhone] },
  { key: 'email', label: 'Email', required: false, aliases: [...BULK_UPDATE_DRIVER_HEADERS.email] },
  { key: 'dob', label: 'DOB', required: false, aliases: [...BULK_UPDATE_DRIVER_HEADERS.dob] },
  { key: 'aadhaarLast4', label: 'Aadhaar Last 4', required: false, aliases: [...BULK_UPDATE_DRIVER_HEADERS.aadhaarLast4] },
];

export function autoMapBulkHeaders<T extends Record<string, readonly string[]>>(
  headers: string[],
  spec: T
): Partial<Record<keyof T, string>> {
  const result: Partial<Record<keyof T, string>> = {};
  const normalizedPairs = headers.map((h) => ({ raw: h, key: normalizeHeaderKey(h) }));
  for (const field of Object.keys(spec) as Array<keyof T>) {
    const aliases = new Set<string>(spec[field]);
    const match = normalizedPairs.find((p) => aliases.has(p.key));
    if (match) result[field] = match.raw;
  }
  return result;
}

/** Uppercase registration number with ALL spaces and dashes (and non-alphanumerics) removed. */
export function cleanBulkRegNo(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\u00A0/g, ' ')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 24);
}

/** Normalize Indian driver mobile to 10-digit text (removes +91, NBSP, spaces, dashes, .0). */
export function cleanBulkMobile(value: unknown): { value: string; valid: boolean; reason?: string } {
  if (value === null || value === undefined) return { value: '', valid: false, reason: 'Mobile number is empty' };
  let s = typeof value === 'number' ? String(value) : String(value);
  s = s.replace(/\u00A0/g, ' ').replace(/^['`]+/, '').trim();
  if (!s) return { value: '', valid: false, reason: 'Mobile number is empty' };

  // Handle scientific notation from Excel numeric cells (e.g. 9.87654321E+9)
  if (/^\d+(?:\.\d+)?[eE]\+?\d+$/.test(s)) {
    const num = Number(s);
    if (Number.isFinite(num)) s = Math.round(num).toString();
  }
  // Strip trailing .0 / .00 from numeric Excel exports
  s = s.replace(/\.0+$/, '');
  // Remove spaces, dashes, brackets, plus sign
  let digits = s.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (!/^\d{10}$/.test(digits)) {
    return {
      value: digits,
      valid: false,
      reason: `Mobile "${s}" must be a 10-digit number`,
    };
  }
  return { value: digits, valid: true };
}

/** Trim, collapse spaces, and apply normal Title Case capitalisation. */
export function cleanDriverName(value: unknown): string {
  if (value === null || value === undefined) return '';
  const cleaned = String(value)
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .toLowerCase()
    .split(' ')
    .map((word) => word.replace(/(^|[-'/])([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase()))
    .join(' ')
    .slice(0, 120);
}

export function cleanLicenceNo(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\u00A0/g, ' ')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .slice(0, 40);
}

export function cleanIsoDateYmd(value: unknown): { value: string; valid: boolean; empty: boolean } {
  if (value === null || value === undefined) return { value: '', valid: true, empty: true };
  // Handle Excel serial date numbers (e.g. 46000)
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    const epoch = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
    const iso = epoch.toISOString().slice(0, 10);
    return { value: iso, valid: true, empty: false };
  }
  const s = String(value).replace(/\u00A0/g, ' ').replace(/^['`]+/, '').trim();
  if (!s) return { value: '', valid: true, empty: true };

  // Already YYYY-MM-DD (or ISO timestamp)
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    if (isValidCalendarDate(Number(y), Number(m), Number(d))) {
      return { value: `${y}-${m}-${d}`, valid: true, empty: false };
    }
    return { value: s, valid: false, empty: false };
  }
  // Common DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    const yy = Number(y);
    const mm = Number(m);
    const dd = Number(d);
    if (isValidCalendarDate(yy, mm, dd)) {
      return {
        value: `${String(yy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
        valid: true,
        empty: false,
      };
    }
  }
  return { value: s, valid: false, empty: false };
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (y < 1920 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function cleanAadhaarLast4(value: unknown): { value: string; valid: boolean; empty: boolean } {
  if (value === null || value === undefined) return { value: '', valid: true, empty: true };
  const s = String(value).replace(/\u00A0/g, ' ').replace(/\.0+$/, '').trim();
  if (!s) return { value: '', valid: true, empty: true };
  const digits = s.replace(/\D/g, '');
  if (/^\d{4}$/.test(digits)) return { value: digits, valid: true, empty: false };
  return { value: s, valid: false, empty: false };
}

function getFieldVal(row: ParsedExcelRow, headerName?: string): unknown {
  if (!headerName) return undefined;
  return row.values[headerName];
}

export function resolveBulkVendor(
  vendorCode: string,
  vehicle: VehicleRecord,
  vendors: VendorRecord[],
  currentUser: UserRecord
): { vendor: VendorRecord | null; error?: string } {
  const activeVendors = vendors.filter((v) => !v.isDeleted);
  if (!vendorCode) {
    const owner = activeVendors.find((v) => v.id === vehicle.ownerVendorId) ?? null;
    if (!owner) {
      return { vendor: null, error: `Vehicle owner vendor (${vehicle.ownerVendorId}) not found` };
    }
    return { vendor: owner };
  }
  const needle = vendorCode.trim().toLowerCase();
  const match =
    activeVendors.find(
      (v) =>
        v.id.toLowerCase() === needle ||
        (v.code && v.code.trim().toLowerCase() === needle) ||
        v.legalName.trim().toLowerCase() === needle
    ) ?? null;
  if (!match) {
    return { vendor: null, error: `Vendor code "${vendorCode}" not found` };
  }
  if (currentUser.orgType === 'vendor') {
    const allowed = match.id === currentUser.orgId || match.parentVendorId === currentUser.orgId;
    if (!allowed) {
      return { vendor: null, error: `Vendor "${vendorCode}" is outside your organisation scope` };
    }
  }
  return { vendor: match };
}

export type PlannedConnectAction =
  | 'CREATE_AND_LINK'
  | 'LINK_EXISTING'
  | 'NO_CHANGE'
  | 'SKIP_CONFLICT'
  | 'ERROR';

export interface PlannedConnectRow {
  rowNumber: number;
  rawRegNo: string;
  regNo: string;
  driverName: string;
  driverPhone: string;
  vendorCode: string;
  licenceNo: string;
  licenceExpiry: string;
  action: PlannedConnectAction;
  missingLicence: boolean;
  isConflict: boolean;
  replaceVehicleDriver?: { oldDriverId: string; oldDriverName: string; newDriverName: string } | null;
  moveDriverFromVehicle?: { oldVehicleId: string; oldRegNo: string; newRegNo: string } | null;
  vehicleId?: string;
  vehicleRegNo?: string;
  ownerVendorId?: string;
  parentVendorId?: string | null;
  existingDriverId?: string | null;
  error?: string;
  warnings: string[];
}

export interface BulkConnectPlan {
  rows: PlannedConnectRow[];
  totalRows: number;
  driversToCreate: number;
  driversToReuse: number;
  linksToCreate: number;
  linksReplacingVehicleDriver: number;
  linksMovingDriverFromCab: number;
  conflictRows: PlannedConnectRow[];
  unchangedCount: number;
  skippedCount: number;
  errorRows: PlannedConnectRow[];
  duplicateRegNos: string[];
  duplicatePhones: string[];
  pendingComplianceCount: number;
  missingLicenceCount: number;
}

export function planBulkConnectDrivers(params: {
  rows: ParsedExcelRow[];
  columnMap: Partial<Record<keyof typeof BULK_CONNECT_HEADERS, string>>;
  conflictStrategy: BulkConnectConflictStrategy;
  currentUser: UserRecord;
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  vendors: VendorRecord[];
  mappings?: DriverVehicleMappingRecord[];
}): BulkConnectPlan {
  const {
    rows,
    columnMap,
    conflictStrategy,
    currentUser,
    vehicles,
    drivers,
    vendors,
  } = params;

  const isVendorAdmin = currentUser.orgType === 'vendor';
  const activeVehicles = vehicles.filter((v) => !v.isDeleted);
  const activeDrivers = drivers.filter((d) => !d.isDeleted);

  const vehicleByCleanReg = new Map<string, VehicleRecord>();
  for (const v of activeVehicles) {
    vehicleByCleanReg.set(cleanBulkRegNo(v.regNo), v);
  }
  const vehicleById = new Map<string, VehicleRecord>();
  for (const v of activeVehicles) vehicleById.set(v.id, v);

  const driverByCleanPhone = new Map<string, DriverRecord>();
  const driverById = new Map<string, DriverRecord>();
  const existingLicenceSet = new Set<string>();
  for (const d of activeDrivers) {
    driverById.set(d.id, d);
    const cleaned = cleanBulkMobile(d.phone);
    if (cleaned.valid) driverByCleanPhone.set(cleaned.value, d);
    const lic = cleanLicenceNo(d.licenceNo);
    if (lic) existingLicenceSet.add(lic);
  }

  // Track duplicates inside the uploaded file
  const regSeenCount = new Map<string, number>();
  const phoneSeenCount = new Map<string, number>();
  for (const r of rows) {
    const reg = cleanBulkRegNo(getFieldVal(r, columnMap.regNo));
    if (reg) regSeenCount.set(reg, (regSeenCount.get(reg) ?? 0) + 1);
    const ph = cleanBulkMobile(getFieldVal(r, columnMap.driverPhone));
    if (ph.valid) phoneSeenCount.set(ph.value, (phoneSeenCount.get(ph.value) ?? 0) + 1);
  }
  const duplicateRegNos = Array.from(regSeenCount.entries())
    .filter(([, count]) => count > 1)
    .map(([k]) => k);
  const duplicatePhones = Array.from(phoneSeenCount.entries())
    .filter(([, count]) => count > 1)
    .map(([k]) => k);
  const dupRegSet = new Set(duplicateRegNos);
  const dupPhoneSet = new Set(duplicatePhones);

  const plannedLicencesInFile = new Set<string>();
  const plannedRows: PlannedConnectRow[] = [];

  for (const row of rows) {
    const rawRegNo = String(getFieldVal(row, columnMap.regNo) ?? '').trim();
    const regNo = cleanBulkRegNo(rawRegNo);
    const driverName = cleanDriverName(getFieldVal(row, columnMap.driverName));
    const phoneRes = cleanBulkMobile(getFieldVal(row, columnMap.driverPhone));
    const vendorCode = String(getFieldVal(row, columnMap.vendorCode) ?? '').trim();
    const licenceNo = cleanLicenceNo(getFieldVal(row, columnMap.licenceNo));
    const licenceExpiryRes = cleanIsoDateYmd(getFieldVal(row, columnMap.licenceExpiry));
    const warnings: string[] = [];

    const fail = (error: string): PlannedConnectRow => ({
      rowNumber: row.rowNumber,
      rawRegNo,
      regNo,
      driverName,
      driverPhone: phoneRes.value,
      vendorCode,
      licenceNo,
      licenceExpiry: licenceExpiryRes.value,
      action: 'ERROR',
      missingLicence: false,
      isConflict: false,
      error,
      warnings,
    });

    if (!regNo) {
      plannedRows.push(fail('Registration Number is required'));
      continue;
    }
    if (!phoneRes.valid) {
      plannedRows.push(fail(phoneRes.reason || 'Invalid 10-digit mobile number'));
      continue;
    }
    if (dupRegSet.has(regNo)) {
      plannedRows.push(fail(`Duplicate registration number "${regNo}" inside file`));
      continue;
    }
    if (dupPhoneSet.has(phoneRes.value)) {
      plannedRows.push(fail(`Duplicate mobile number "${phoneRes.value}" inside file`));
      continue;
    }

    const vehicle = vehicleByCleanReg.get(regNo);
    if (!vehicle) {
      plannedRows.push(fail(`Vehicle "${regNo}" not found in Cab Inventory`));
      continue;
    }

    if (isVendorAdmin) {
      const ownsVehicle =
        vehicle.ownerVendorId === currentUser.orgId ||
        vehicle.parentVendorId === currentUser.orgId;
      if (!ownsVehicle) {
        plannedRows.push(fail(`Vehicle "${vehicle.regNo}" does not belong to your vendor account`));
        continue;
      }
    }

    const existingDriver = driverByCleanPhone.get(phoneRes.value) ?? null;

    if (!existingDriver && !driverName) {
      plannedRows.push(fail('Driver Name is required to create a new driver'));
      continue;
    }
    if (!existingDriver && driverName.length < 2) {
      plannedRows.push(fail(`Driver Name "${driverName}" must be at least 2 characters`));
      continue;
    }

    // Validate vendor for driver creation (or fallback to vehicle's owner)
    const vendorRes = resolveBulkVendor(vendorCode, vehicle, vendors, currentUser);
    if (!existingDriver && (!vendorRes.vendor || vendorRes.error)) {
      plannedRows.push(fail(vendorRes.error || 'Unable to resolve owner vendor'));
      continue;
    }

    // Licence validation when creating a driver
    const missingLicence = !existingDriver && (!licenceNo || licenceExpiryRes.empty);
    if (!existingDriver) {
      if (licenceNo) {
        if (licenceNo.length < 4) {
          plannedRows.push(fail(`Licence number "${licenceNo}" must be at least 4 characters`));
          continue;
        }
        if (existingLicenceSet.has(licenceNo) || plannedLicencesInFile.has(licenceNo)) {
          plannedRows.push(fail(`Duplicate licence number "${licenceNo}" already exists`));
          continue;
        }
        plannedLicencesInFile.add(licenceNo);
      }
      if (!licenceExpiryRes.empty && !licenceExpiryRes.valid) {
        plannedRows.push(fail(`Licence expiry "${licenceExpiryRes.value}" must be YYYY-MM-DD`));
        continue;
      }
      if (missingLicence) {
        warnings.push('Licence missing — driver will be Pending Compliance');
      }
    }

    const resolvedName = existingDriver ? existingDriver.name : driverName;
    const alreadyConnected =
      Boolean(existingDriver) &&
      vehicle.defaultDriverId === existingDriver!.id &&
      existingDriver!.defaultVehicleId === vehicle.id;

    if (alreadyConnected) {
      plannedRows.push({
        rowNumber: row.rowNumber,
        rawRegNo,
        regNo,
        driverName: resolvedName,
        driverPhone: phoneRes.value,
        vendorCode,
        licenceNo: existingDriver!.licenceNo || licenceNo,
        licenceExpiry: existingDriver!.licenceExpiry || licenceExpiryRes.value,
        action: 'NO_CHANGE',
        missingLicence: !existingDriver!.licenceNo || !existingDriver!.licenceExpiry,
        isConflict: false,
        vehicleId: vehicle.id,
        vehicleRegNo: vehicle.regNo,
        ownerVendorId: vehicle.ownerVendorId,
        parentVendorId: vehicle.parentVendorId ?? null,
        existingDriverId: existingDriver!.id,
        warnings,
      });
      continue;
    }

    // Check conflicts on either side
    const replaceVehicleDriver =
      vehicle.defaultDriverId && (!existingDriver || vehicle.defaultDriverId !== existingDriver.id)
        ? {
            oldDriverId: vehicle.defaultDriverId,
            oldDriverName: driverById.get(vehicle.defaultDriverId)?.name ?? vehicle.defaultDriverId,
            newDriverName: resolvedName,
          }
        : null;

    const moveDriverFromVehicle =
      existingDriver?.defaultVehicleId && existingDriver.defaultVehicleId !== vehicle.id
        ? {
            oldVehicleId: existingDriver.defaultVehicleId,
            oldRegNo:
              vehicleById.get(existingDriver.defaultVehicleId)?.regNo ??
              existingDriver.defaultVehicleId,
            newRegNo: vehicle.regNo,
          }
        : null;

    const isConflict = Boolean(replaceVehicleDriver || moveDriverFromVehicle);
    if (isConflict && conflictStrategy === 'SKIP') {
      plannedRows.push({
        rowNumber: row.rowNumber,
        rawRegNo,
        regNo,
        driverName: resolvedName,
        driverPhone: phoneRes.value,
        vendorCode,
        licenceNo,
        licenceExpiry: licenceExpiryRes.value,
        action: 'SKIP_CONFLICT',
        missingLicence,
        isConflict: true,
        replaceVehicleDriver,
        moveDriverFromVehicle,
        vehicleId: vehicle.id,
        vehicleRegNo: vehicle.regNo,
        ownerVendorId: existingDriver ? existingDriver.ownerVendorId : vendorRes.vendor!.id,
        parentVendorId: existingDriver
          ? existingDriver.parentVendorId ?? null
          : vendorRes.vendor!.level === 'subvendor'
          ? vendorRes.vendor!.parentVendorId ?? null
          : null,
        existingDriverId: existingDriver?.id ?? null,
        warnings: [...warnings, 'Skipped due to existing link conflict'],
      });
      continue;
    }

    plannedRows.push({
      rowNumber: row.rowNumber,
      rawRegNo,
      regNo,
      driverName: resolvedName,
      driverPhone: phoneRes.value,
      vendorCode,
      licenceNo: existingDriver ? existingDriver.licenceNo : licenceNo,
      licenceExpiry: existingDriver ? existingDriver.licenceExpiry : licenceExpiryRes.value,
      action: existingDriver ? 'LINK_EXISTING' : 'CREATE_AND_LINK',
      missingLicence,
      isConflict,
      replaceVehicleDriver,
      moveDriverFromVehicle,
      vehicleId: vehicle.id,
      vehicleRegNo: vehicle.regNo,
      ownerVendorId: existingDriver ? existingDriver.ownerVendorId : vendorRes.vendor!.id,
      parentVendorId: existingDriver
        ? existingDriver.parentVendorId ?? null
        : vendorRes.vendor!.level === 'subvendor'
        ? vendorRes.vendor!.parentVendorId ?? null
        : null,
      existingDriverId: existingDriver?.id ?? null,
      warnings,
    });
  }

  const driversToCreate = plannedRows.filter((r) => r.action === 'CREATE_AND_LINK').length;
  const driversToReuse = plannedRows.filter((r) => r.action === 'LINK_EXISTING').length;
  const linksToCreate = driversToCreate + driversToReuse;
  const conflictRows = plannedRows.filter((r) => r.isConflict && r.action !== 'ERROR');
  const linksReplacingVehicleDriver = plannedRows.filter(
    (r) => (r.action === 'CREATE_AND_LINK' || r.action === 'LINK_EXISTING') && r.replaceVehicleDriver
  ).length;
  const linksMovingDriverFromCab = plannedRows.filter(
    (r) => (r.action === 'CREATE_AND_LINK' || r.action === 'LINK_EXISTING') && r.moveDriverFromVehicle
  ).length;
  const unchangedCount = plannedRows.filter((r) => r.action === 'NO_CHANGE').length;
  const skippedCount = plannedRows.filter((r) => r.action === 'SKIP_CONFLICT').length;
  const errorRows = plannedRows.filter((r) => r.action === 'ERROR');
  const pendingComplianceCount = plannedRows.filter(
    (r) => r.action === 'CREATE_AND_LINK'
  ).length;
  const missingLicenceCount = plannedRows.filter(
    (r) => r.action === 'CREATE_AND_LINK' && r.missingLicence
  ).length;

  return {
    rows: plannedRows,
    totalRows: rows.length,
    driversToCreate,
    driversToReuse,
    linksToCreate,
    linksReplacingVehicleDriver,
    linksMovingDriverFromCab,
    conflictRows,
    unchangedCount,
    skippedCount,
    errorRows,
    duplicateRegNos,
    duplicatePhones,
    pendingComplianceCount,
    missingLicenceCount,
  };
}

export interface PlannedDriverUpdateRow {
  rowNumber: number;
  driverPhone: string;
  driverId?: string;
  driverName?: string;
  patch: Partial<
    Pick<
      DriverRecord,
      'licenceNo' | 'licenceExpiry' | 'alternatePhone' | 'email' | 'dob' | 'aadhaarLast4'
    >
  >;
  status: 'UPDATE' | 'NO_CHANGE' | 'UNMATCHED' | 'ERROR';
  reason?: string;
}

export interface BulkDriverUpdatePlan {
  rows: PlannedDriverUpdateRow[];
  totalRows: number;
  toUpdateCount: number;
  unchangedCount: number;
  unmatchedCount: number;
  errorCount: number;
}

export function planBulkUpdateDriverDetails(params: {
  rows: ParsedExcelRow[];
  columnMap: Partial<Record<keyof typeof BULK_UPDATE_DRIVER_HEADERS, string>>;
  currentUser: UserRecord;
  drivers: DriverRecord[];
}): BulkDriverUpdatePlan {
  const { rows, columnMap, currentUser, drivers } = params;
  const isVendorAdmin = currentUser.orgType === 'vendor';
  const activeDrivers = drivers.filter((d) => !d.isDeleted);

  const driverByPhone = new Map<string, DriverRecord>();
  const licenceOwnerByNo = new Map<string, string>();
  for (const d of activeDrivers) {
    const ph = cleanBulkMobile(d.phone);
    if (ph.valid) driverByPhone.set(ph.value, d);
    const lic = cleanLicenceNo(d.licenceNo);
    if (lic) licenceOwnerByNo.set(lic, d.id);
  }

  const seenLicencesInFile = new Map<string, string>();
  const planned: PlannedDriverUpdateRow[] = [];

  for (const row of rows) {
    const phoneRes = cleanBulkMobile(getFieldVal(row, columnMap.driverPhone));
    if (!phoneRes.valid) {
      planned.push({
        rowNumber: row.rowNumber,
        driverPhone: phoneRes.value,
        patch: {},
        status: 'ERROR',
        reason: phoneRes.reason || 'Invalid mobile number',
      });
      continue;
    }

    const driver = driverByPhone.get(phoneRes.value);
    if (!driver) {
      planned.push({
        rowNumber: row.rowNumber,
        driverPhone: phoneRes.value,
        patch: {},
        status: 'UNMATCHED',
        reason: `No driver found with mobile "${phoneRes.value}"`,
      });
      continue;
    }

    if (isVendorAdmin) {
      const owns =
        driver.ownerVendorId === currentUser.orgId ||
        driver.parentVendorId === currentUser.orgId;
      if (!owns) {
        planned.push({
          rowNumber: row.rowNumber,
          driverPhone: phoneRes.value,
          driverId: driver.id,
          driverName: driver.name,
          patch: {},
          status: 'ERROR',
          reason: 'Driver belongs to another vendor',
        });
        continue;
      }
    }

    const patch: PlannedDriverUpdateRow['patch'] = {};
    const licRaw = cleanLicenceNo(getFieldVal(row, columnMap.licenceNo));
    if (licRaw) {
      if (licRaw.length < 4) {
        planned.push({
          rowNumber: row.rowNumber,
          driverPhone: phoneRes.value,
          driverId: driver.id,
          driverName: driver.name,
          patch: {},
          status: 'ERROR',
          reason: `Licence "${licRaw}" must be at least 4 characters`,
        });
        continue;
      }
      const existingOwner = licenceOwnerByNo.get(licRaw);
      const fileOwner = seenLicencesInFile.get(licRaw);
      if ((existingOwner && existingOwner !== driver.id) || (fileOwner && fileOwner !== driver.id)) {
        planned.push({
          rowNumber: row.rowNumber,
          driverPhone: phoneRes.value,
          driverId: driver.id,
          driverName: driver.name,
          patch: {},
          status: 'ERROR',
          reason: `Licence "${licRaw}" is already assigned to another driver`,
        });
        continue;
      }
      seenLicencesInFile.set(licRaw, driver.id);
      if (licRaw !== driver.licenceNo) patch.licenceNo = licRaw;
    }

    const expRes = cleanIsoDateYmd(getFieldVal(row, columnMap.licenceExpiry));
    if (!expRes.empty) {
      if (!expRes.valid) {
        planned.push({
          rowNumber: row.rowNumber,
          driverPhone: phoneRes.value,
          driverId: driver.id,
          driverName: driver.name,
          patch: {},
          status: 'ERROR',
          reason: `Licence expiry "${expRes.value}" must be YYYY-MM-DD`,
        });
        continue;
      }
      if (expRes.value !== driver.licenceExpiry) patch.licenceExpiry = expRes.value;
    }

    const altRaw = getFieldVal(row, columnMap.alternatePhone);
    if (altRaw !== undefined && String(altRaw).trim() !== '') {
      const altRes = cleanBulkMobile(altRaw);
      if (!altRes.valid) {
        planned.push({
          rowNumber: row.rowNumber,
          driverPhone: phoneRes.value,
          driverId: driver.id,
          driverName: driver.name,
          patch: {},
          status: 'ERROR',
          reason: `Alternate phone invalid: ${altRes.reason}`,
        });
        continue;
      }
      if (altRes.value !== (driver.alternatePhone || '')) patch.alternatePhone = altRes.value;
    }

    const emailRaw = String(getFieldVal(row, columnMap.email) ?? '').trim().toLowerCase();
    if (emailRaw) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
        planned.push({
          rowNumber: row.rowNumber,
          driverPhone: phoneRes.value,
          driverId: driver.id,
          driverName: driver.name,
          patch: {},
          status: 'ERROR',
          reason: `Invalid email "${emailRaw}"`,
        });
        continue;
      }
      if (emailRaw !== (driver.email || '')) patch.email = emailRaw;
    }

    const dobRes = cleanIsoDateYmd(getFieldVal(row, columnMap.dob));
    if (!dobRes.empty) {
      if (!dobRes.valid) {
        planned.push({
          rowNumber: row.rowNumber,
          driverPhone: phoneRes.value,
          driverId: driver.id,
          driverName: driver.name,
          patch: {},
          status: 'ERROR',
          reason: `DOB "${dobRes.value}" must be YYYY-MM-DD`,
        });
        continue;
      }
      if (dobRes.value !== (driver.dob || '')) patch.dob = dobRes.value;
    }

    const aadhaarRes = cleanAadhaarLast4(getFieldVal(row, columnMap.aadhaarLast4));
    if (!aadhaarRes.empty) {
      if (!aadhaarRes.valid) {
        planned.push({
          rowNumber: row.rowNumber,
          driverPhone: phoneRes.value,
          driverId: driver.id,
          driverName: driver.name,
          patch: {},
          status: 'ERROR',
          reason: `Aadhaar last 4 "${aadhaarRes.value}" must be exactly 4 digits`,
        });
        continue;
      }
      if (aadhaarRes.value !== (driver.aadhaarLast4 || '')) patch.aadhaarLast4 = aadhaarRes.value;
    }

    const hasChanges = Object.keys(patch).length > 0;
    planned.push({
      rowNumber: row.rowNumber,
      driverPhone: phoneRes.value,
      driverId: driver.id,
      driverName: driver.name,
      patch,
      status: hasChanges ? 'UPDATE' : 'NO_CHANGE',
    });
  }

  return {
    rows: planned,
    totalRows: rows.length,
    toUpdateCount: planned.filter((r) => r.status === 'UPDATE').length,
    unchangedCount: planned.filter((r) => r.status === 'NO_CHANGE').length,
    unmatchedCount: planned.filter((r) => r.status === 'UNMATCHED').length,
    errorCount: planned.filter((r) => r.status === 'ERROR').length,
  };
}
