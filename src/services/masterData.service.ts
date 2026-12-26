import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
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
import { isTimeInNightWindow, mergeGuardRules } from '../lib/rosterEngine';
import {
  computeEscortRequired,
  makeEmployeeDocId,
  normalizeIndianPhone,
} from './employees.service';
import type { EmployeeGender, EmployeeRecord } from '../types/employee';
import type {
  EmployeeDutyRecord,
  MasterCanonicalField,
  MasterColumnMapping,
  MasterImportMode,
  MasterImportPreview,
  MasterImportRecord,
  MasterImportResult,
  MasterLoginLogout,
  MasterRowSkipReason,
  NearDuplicateZonePair,
  ParsedMasterDutyRow,
  SafeDeleteImpactPreview,
  ShiftGroupSummary,
} from '../types/masterData';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../types/masters';
import type { RosterConfigRecord, RosterDirection } from '../types/roster';

const BATCH_SIZE = 400;

export const MASTER_FIELD_META: Array<{
  key: MasterCanonicalField;
  label: string;
  required?: boolean;
  hint: string;
}> = [
  { key: 'employeeId', label: 'EmpId (Employee ID)', required: true, hint: 'Treated as text' },
  { key: 'name', label: 'Name', hint: 'Trimmed, trailing dot removed' },
  { key: 'gender', label: 'Gender', hint: 'Male / Female / Other' },
  { key: 'phone', label: 'Phone / Mobile', hint: 'Optional' },
  { key: 'zone', label: 'Billing Zone (KEY)', hint: 'Primary pricing & routing zone' },
  { key: 'date', label: 'Date (Duty Date)', required: false, hint: 'Required unless fallback date set' },
  { key: 'direction', label: 'Direction (LOGIN/LOGOUT)', required: true, hint: 'LOGIN=Pickup, LOGOUT=Drop' },
  { key: 'shiftTime', label: 'Shift Type/Time', hint: 'Parsed as HH:mm' },
  { key: 'homeAddress', label: 'Home Address (preferred)', hint: 'Preferred if present & valid' },
  { key: 'nodalPoint', label: 'Nodal Point (for LOGIN)', hint: 'Used when Direction is LOGIN' },
  { key: 'selectedDestination', label: 'Selected Destination (for LOGOUT)', hint: 'Used when Direction is LOGOUT' },
];

const HEADER_ALIASES: Record<MasterCanonicalField, string[]> = {
  employeeId: [
    'empid',
    'emp id',
    'employee id',
    'emp_id',
    'employee_id',
    'emp code',
    'employee code',
    'emp no',
    'empno',
    'employee no',
    'staff id',
    'id',
  ],
  name: [
    'name',
    'employee name',
    'emp name',
    'employee_name',
    'emp_name',
    'full name',
    'staff name',
    'passenger name',
  ],
  gender: ['gender', 'sex', 'emp gender'],
  phone: [
    'phone',
    'mobile',
    'employee contact',
    'emp contact',
    'contact',
    'contact no',
    'contact number',
    'mobile no',
    'mobile number',
    'phone no',
    'phone number',
    'emp mobile',
    'emp phone',
  ],
  homeAddress: [
    'home address',
    'address',
    'pickup address',
    'employee address',
    'residence address',
    'residential address',
    'home_address',
    'emp address',
  ],
  selectedDestination: [
    'selected destination',
    'destination',
    'drop address',
    'drop location',
    'drop point',
    'selected_destination',
  ],
  nodalPoint: [
    'nodal point',
    'nodal',
    'pickup point',
    'pickup location',
    'boarding point',
    'nodal_point',
  ],
  zone: [
    'billing zone',
    'zone',
    'zone name',
    'billing_zone',
    'cab zone',
    'area zone',
    'emp zone',
  ],
  date: [
    'date',
    'duty date',
    'trip date',
    'roster date',
    'shift date',
    'service date',
    'travel date',
  ],
  direction: [
    'direction',
    'trip type',
    'login/logout',
    'login logout',
    'login-logout',
    'shift direction',
    'trip direction',
    'pickup/drop',
    'mode',
    'type',
  ],
  shiftTime: [
    'shift type/time',
    'shift time',
    'shift_time',
    'shift type time',
    'reporting time',
    'login/logout time',
    'time',
    'shift',
  ],
};

const INVALID_ADDRESS_VALUES = new Set([
  '',
  'delhi airport',
  'delhi igi t3',
  'igi t3',
  'na',
  'n/a',
  '--',
  '-',
  '---',
  'nil',
  'null',
  'none',
  'tbd',
]);

function normalizeHeaderToken(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function collapseSpaces(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function cleanEmployeeId(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    // Avoid scientific notation for integer employee IDs
    if (Math.abs(val - Math.round(val)) < 1e-6) {
      return BigInt(Math.round(val)).toString();
    }
    return val.toLocaleString('fullwide', { useGrouping: false }).trim();
  }
  const str = String(val).trim();
  if (!str) return '';
  // Recover plain text if a spreadsheet exported scientific notation string like "1.23456E+07"
  if (/^\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
    const parsed = Number(str);
    if (Number.isFinite(parsed) && Math.abs(parsed - Math.round(parsed)) < 1e-6) {
      return BigInt(Math.round(parsed)).toString();
    }
  }
  return str.replace(/\.0$/, '');
}

export function cleanEmployeeName(val: unknown): string {
  if (val === null || val === undefined) return '';
  return collapseSpaces(String(val)).replace(/[.\s]+$/, '').trim();
}

export function normalizeGender(val: unknown): { gender: EmployeeGender; valid: boolean } {
  const s = collapseSpaces(String(val ?? '')).toLowerCase();
  if (!s) return { gender: 'Other', valid: false };
  if (s === 'm' || s === 'male' || s.startsWith('male')) return { gender: 'Male', valid: true };
  if (s === 'f' || s === 'female' || s.startsWith('female')) return { gender: 'Female', valid: true };
  if (s === 'o' || s === 'other') return { gender: 'Other', valid: true };
  return { gender: 'Other', valid: false };
}

export function isInvalidAddressLiteral(val: unknown): boolean {
  const cleaned = collapseSpaces(String(val ?? '')).toLowerCase();
  return INVALID_ADDRESS_VALUES.has(cleaned);
}

export function cleanAddressValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  const cleaned = collapseSpaces(String(val));
  if (isInvalidAddressLiteral(cleaned)) return '';
  return cleaned.slice(0, 300);
}

export function normalizeZoneDisplayName(val: unknown): string {
  if (val === null || val === undefined) return '';
  return collapseSpaces(String(val)).slice(0, 100);
}

export function normalizeZoneMatchKey(name: string): string {
  return collapseSpaces(name).toLowerCase();
}

function makeSafeIdSegment(raw: string, maxLen: number): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen) || 'x';
}

export function makeEmployeeDutyDocId(
  clientId: string,
  employeeId: string,
  date: string,
  direction: RosterDirection
): string {
  const c = makeSafeIdSegment(clientId, 44);
  const e = makeSafeIdSegment(employeeId, 48);
  const d = date.replace(/[^0-9-]/g, '').slice(0, 10);
  const dir = direction === 'DROP' ? 'DROP' : 'PICKUP';
  return `${c}_${e}_${d}_${dir}`.slice(0, 128);
}

function makeZoneCodeFromName(name: string, usedCodes: Set<string>): string {
  const base = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 18) || 'ZONE';
  let candidate = base.length >= 2 ? base : `Z_${base}`;
  let suffix = 2;
  while (usedCodes.has(candidate)) {
    const suf = `_${suffix}`;
    candidate = `${base.slice(0, 24 - suf.length)}${suf}`;
    suffix++;
  }
  usedCodes.add(candidate);
  return candidate;
}

function excelSerialToDateParts(serial: number): { y: number; m: number; d: number } {
  const utcDays = Math.floor(serial - 25569);
  const ms = utcDays * 86400 * 1000;
  const dt = new Date(ms);
  return {
    y: dt.getUTCFullYear(),
    m: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export function parseDutyDate(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return `${val.getFullYear()}-${pad2(val.getMonth() + 1)}-${pad2(val.getDate())}`;
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 90000) {
    const { y, m, d } = excelSerialToDateParts(val);
    return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  const raw = collapseSpaces(String(val));
  if (!raw) return '';

  // ISO YYYY-MM-DD or YYYY/MM/DD (with optional time suffix)
  let m = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }

  // DD-MM-YYYY or DD/MM/YYYY
  m = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/);
  if (m) {
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    const y = Number(m[3]);
    // Indian date dumps are DD-MM-YYYY; if p2 > 12 swap
    const d = p2 > 12 ? p2 : p1;
    const mo = p2 > 12 ? p1 : p2;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }

  // DD-MMM-YYYY or DD MMM YYYY
  m = raw.match(/^(\d{1,2})[-\s/]([a-zA-Z]+)[-\s/](\d{2,4})\b/);
  if (m) {
    const d = Number(m[1]);
    const mo = MONTH_MAP[m[2].toLowerCase()];
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (mo && d >= 1 && d <= 31) {
      return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }

  // Excel serial passed as numeric string
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const num = Number(raw);
    if (num > 20000 && num < 90000) {
      const { y, m: mo, d } = excelSerialToDateParts(num);
      return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2000 && parsed.getFullYear() <= 2100) {
    return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`;
  }
  return '';
}

export function parseMasterDirection(
  val: unknown
): { direction: RosterDirection; loginLogout: MasterLoginLogout } | null {
  const s = collapseSpaces(String(val ?? '')).toUpperCase();
  if (!s) return null;
  if (s === 'LOGIN' || s === 'LOG IN' || s === 'LOG-IN' || s === 'PICKUP' || s === 'PICK UP' || s === 'IN') {
    return { direction: 'PICKUP', loginLogout: 'LOGIN' };
  }
  if (s === 'LOGOUT' || s === 'LOG OUT' || s === 'LOG-OUT' || s === 'LOGOFF' || s === 'DROP' || s === 'OUT') {
    return { direction: 'DROP', loginLogout: 'LOGOUT' };
  }
  if (s.includes('LOGOUT') || s.includes('LOG OUT') || s.includes('DROP')) {
    return { direction: 'DROP', loginLogout: 'LOGOUT' };
  }
  if (s.includes('LOGIN') || s.includes('LOG IN') || s.includes('PICKUP')) {
    return { direction: 'PICKUP', loginLogout: 'LOGIN' };
  }
  return null;
}

export function parseShiftTimeHHmm(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return `${pad2(val.getHours())}:${pad2(val.getMinutes())}`;
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    // Fractional day (Excel time) or Excel date-time serial
    const frac = val - Math.floor(val);
    const totalMinutes = Math.round(frac * 24 * 60) % (24 * 60);
    const h = Math.floor(totalMinutes / 60);
    const min = totalMinutes % 60;
    return `${pad2(h)}:${pad2(min)}`;
  }

  const raw = collapseSpaces(String(val));
  if (!raw) return '';

  // Numeric string Excel time/serial
  if (/^\d*(\.\d+)$/.test(raw)) {
    const num = Number(raw);
    if (Number.isFinite(num)) {
      const frac = num - Math.floor(num);
      const totalMinutes = Math.round(frac * 24 * 60) % (24 * 60);
      return `${pad2(Math.floor(totalMinutes / 60))}:${pad2(totalMinutes % 60)}`;
    }
  }

  // Match HH:mm (with optional seconds and optional AM/PM) anywhere in string e.g. "Login 14:15", "2:15 PM", "2026-12-20 01:25:00"
  const m = raw.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM|am|pm)?\b/);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2]);
    const ampm = m[3]?.toUpperCase();
    if (min >= 0 && min <= 59) {
      if (ampm === 'PM' && h < 12) h += 12;
      if (ampm === 'AM' && h === 12) h = 0;
      if (h >= 0 && h <= 23) {
        return `${pad2(h)}:${pad2(min)}`;
      }
    }
  }

  // Compact HHmm like "1415" or "0125"
  const compact = raw.match(/^(\d{2})(\d{2})$/);
  if (compact) {
    const h = Number(compact[1]);
    const min = Number(compact[2]);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
      return `${pad2(h)}:${pad2(min)}`;
    }
  }

  return '';
}

function buildShiftDisplayName(loginLogout: MasterLoginLogout, hhmm: string): string {
  if (!hhmm) return '';
  return `${loginLogout === 'LOGIN' ? 'Login' : 'Logout'} ${hhmm}`;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

export function computeZoneSimilarityPct(a: string, b: string): number {
  const na = normalizeZoneMatchKey(a);
  const nb = normalizeZoneMatchKey(b);
  if (!na || !nb || na === nb) return 0;

  const tokensA = Array.from(new Set(na.split(/[^a-z0-9]+/).filter(Boolean))).sort();
  const tokensB = Array.from(new Set(nb.split(/[^a-z0-9]+/).filter(Boolean))).sort();

  const sortedA = tokensA.join(' ');
  const sortedB = tokensB.join(' ');
  const maxLen = Math.max(sortedA.length, sortedB.length);
  if (maxLen === 0) return 0;

  const editSim = (1 - levenshteinDistance(sortedA, sortedB) / maxLen) * 100;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) overlap++;
  }
  const diceSim =
    tokensA.length + tokensB.length > 0
      ? ((2 * overlap) / (tokensA.length + tokensB.length)) * 100
      : 0;

  return Math.round(Math.max(editSim, diceSim));
}

export function detectNearDuplicateZones(
  existingZones: ZoneRecord[],
  newZoneNames: string[]
): NearDuplicateZonePair[] {
  const allEntries: Array<{ name: string; key: string; source: 'existing' | 'new' }> = [];
  const seenKeys = new Set<string>();

  for (const z of existingZones) {
    const key = normalizeZoneMatchKey(z.name);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    allEntries.push({ name: z.name, key, source: 'existing' });
  }
  for (const name of newZoneNames) {
    const key = normalizeZoneMatchKey(name);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    allEntries.push({ name, key, source: 'new' });
  }

  const pairs: NearDuplicateZonePair[] = [];
  for (let i = 0; i < allEntries.length; i++) {
    for (let j = i + 1; j < allEntries.length; j++) {
      // Only flag pairs involving at least one new zone
      if (allEntries[i].source === 'existing' && allEntries[j].source === 'existing') continue;
      const sim = computeZoneSimilarityPct(allEntries[i].name, allEntries[j].name);
      if (sim >= 90) {
        pairs.push({
          zoneA: allEntries[i].name,
          zoneB: allEntries[j].name,
          similarityPct: sim,
          sourceA: allEntries[i].source,
          sourceB: allEntries[j].source,
        });
      }
    }
  }
  return pairs.sort((a, b) => b.similarityPct - a.similarityPct);
}

export function autoDetectMasterColumnMapping(headers: string[]): MasterColumnMapping {
  const mapping: MasterColumnMapping = {
    employeeId: '',
    name: '',
    gender: '',
    phone: '',
    homeAddress: '',
    selectedDestination: '',
    nodalPoint: '',
    zone: '',
    date: '',
    direction: '',
    shiftTime: '',
  };

  const normalizedHeaders = headers.map((h) => ({ raw: h, norm: normalizeHeaderToken(h) }));
  const usedHeaders = new Set<string>();

  const fieldOrder: MasterCanonicalField[] = [
    'employeeId',
    'zone',
    'direction',
    'shiftTime',
    'date',
    'name',
    'gender',
    'phone',
    'homeAddress',
    'selectedDestination',
    'nodalPoint',
  ];

  // Exact match pass first
  for (const field of fieldOrder) {
    const aliases = HEADER_ALIASES[field];
    for (const alias of aliases) {
      const hit = normalizedHeaders.find((h) => !usedHeaders.has(h.raw) && h.norm === alias);
      if (hit) {
        mapping[field] = hit.raw;
        usedHeaders.add(hit.raw);
        break;
      }
    }
  }

  // Contains match fallback for unmapped fields (skip overly broad single words like 'id'/'type'/'time')
  for (const field of fieldOrder) {
    if (mapping[field]) continue;
    const aliases = HEADER_ALIASES[field].filter((a) => a.length >= 4 && a !== 'type' && a !== 'mode' && a !== 'time' && a !== 'name');
    for (const alias of aliases) {
      const hit = normalizedHeaders.find(
        (h) => !usedHeaders.has(h.raw) && h.norm.includes(alias)
      );
      if (hit) {
        mapping[field] = hit.raw;
        usedHeaders.add(hit.raw);
        break;
      }
    }
  }

  return mapping;
}

export async function downloadMasterCleanTemplate(): Promise<void> {
  const XLSX = await import('xlsx');
  const today = new Date().toISOString().slice(0, 10);
  const sampleRows = [
    {
      EmpId: 'EMP1001',
      Name: 'Asha Sharma',
      Gender: 'Female',
      Phone: '9876543210',
      'Home Address': 'Sector 62, Noida',
      Zone: 'Noida Sec 62',
      Date: today,
      Direction: 'LOGIN',
      'Shift Time': '22:00',
    },
    {
      EmpId: 'EMP1001',
      Name: 'Asha Sharma',
      Gender: 'Female',
      Phone: '9876543210',
      'Home Address': 'Sector 62, Noida',
      Zone: 'Noida Sec 62',
      Date: today,
      Direction: 'LOGOUT',
      'Shift Time': '07:00',
    },
    {
      EmpId: 'EMP1002',
      Name: 'Rohan Verma',
      Gender: 'Male',
      Phone: '',
      'Home Address': 'Indirapuram, Ghaziabad',
      Zone: 'Indirapuram',
      Date: today,
      Direction: 'LOGIN',
      'Shift Time': '14:15',
    },
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Master Data');
  XLSX.writeFile(wb, 'fleetops_master_data_template.xlsx');
}

export async function downloadMasterErrorReport(
  skippedRows: MasterRowSkipReason[],
  sourceFileName: string
): Promise<void> {
  const XLSX = await import('xlsx');
  const rows = skippedRows.map((r) => ({
    'Sheet Row #': r.rowIndex,
    'Employee ID': r.employeeId || '—',
    Name: r.name || '—',
    Direction: r.directionRaw || '—',
    Date: r.dateRaw || '—',
    Zone: r.zoneRaw || '—',
    'Skip Reason': r.reason,
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Info: 'No skipped rows' }]);
  XLSX.utils.book_append_sheet(wb, ws, 'Skipped Rows');
  const base = sourceFileName.replace(/\.[^.]+$/, '') || 'master_import';
  XLSX.writeFile(wb, `${base}_error_report.xlsx`);
}

export interface ParsedMasterSheetFile {
  sheetName: string;
  headers: string[];
  rows: Record<string, unknown>[];
  fileName: string;
}

export async function readMasterSheetFile(file: File): Promise<ParsedMasterSheetFile> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('The uploaded file contains no worksheets.');
  }
  const sheet = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true });
  if (matrix.length === 0) {
    throw new Error('The first worksheet is empty.');
  }

  const headerRow = matrix[0] ?? [];
  const headers: string[] = [];
  const seen = new Map<string, number>();
  for (let c = 0; c < headerRow.length; c++) {
    const rawH = collapseSpaces(String(headerRow[c] ?? ''));
    const label = rawH || `Column ${c + 1}`;
    const count = seen.get(label) ?? 0;
    seen.set(label, count + 1);
    headers.push(count === 0 ? label : `${label} (${count + 1})`);
  }

  const rows: Record<string, unknown>[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const arr = matrix[r] ?? [];
    let hasValue = false;
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const v = arr[c] ?? '';
      if (v !== '' && v !== null && v !== undefined) hasValue = true;
      obj[headers[c]] = v;
    }
    if (hasValue) rows.push(obj);
  }

  return {
    sheetName,
    headers,
    rows,
    fileName: file.name,
  };
}

export function buildMasterImportPreview(params: {
  rows: Record<string, unknown>[];
  mapping: MasterColumnMapping;
  fallbackDate: string;
  clientId: string;
  site: SiteRecord | undefined;
  existingEmployees: EmployeeRecord[];
  existingZones: ZoneRecord[];
  existingShifts: ShiftRecord[];
  rosterConfig: Partial<RosterConfigRecord> | null;
}): MasterImportPreview {
  const {
    rows,
    mapping,
    fallbackDate,
    site,
    existingEmployees,
    existingZones,
    existingShifts,
    rosterConfig,
  } = params;

  const guardRules = mergeGuardRules(rosterConfig);
  const hasCustomNightWindow = Boolean(
    rosterConfig?.guardRules?.nightStartTime && rosterConfig?.guardRules?.nightEndTime
  );
  const nightStart = hasCustomNightWindow ? guardRules.nightStartTime : '22:00';
  const nightEnd = hasCustomNightWindow ? guardRules.nightEndTime : '06:00';

  const existingEmpByKey = new Map<string, EmployeeRecord>();
  for (const e of existingEmployees) {
    existingEmpByKey.set(e.employeeId.trim().toUpperCase(), e);
  }

  const existingZoneByKey = new Map<string, ZoneRecord>();
  for (const z of existingZones) {
    const key = normalizeZoneMatchKey(z.name);
    if (key && !existingZoneByKey.has(key)) {
      existingZoneByKey.set(key, z);
    }
  }

  const existingShiftByNameKey = new Map<string, ShiftRecord>();
  for (const s of existingShifts) {
    const key = collapseSpaces(s.name).toLowerCase();
    if (key && !existingShiftByNameKey.has(key)) {
      existingShiftByNameKey.set(key, s);
    }
  }

  const skippedRows: MasterRowSkipReason[] = [];
  const validRows: ParsedMasterDutyRow[] = [];
  const empFirstMeta = new Map<string, { name: string; gender: EmployeeGender }>();
  const empValidAddress = new Map<string, string>();
  const employeeConflicts: MasterImportPreview['employeeConflicts'] = [];
  const seenDutyKeys = new Set<string>();
  const zoneCounts = new Map<string, { name: string; key: string; isNew: boolean; rowCount: number }>();
  const shiftGroupMap = new Map<string, ShiftGroupSummary>();

  let missingAddressRows = 0;
  let missingPhoneRows = 0;
  let missingZoneRows = 0;
  let missingTimeRows = 0;
  let duplicateRows = 0;
  let warningCount = 0;

  const globalWarnings: string[] = [];
  if (!mapping.employeeId) globalWarnings.push('Map the Employee ID (EmpId) column to continue.');
  if (!mapping.direction) globalWarnings.push('Map the Direction (LOGIN/LOGOUT) column to continue.');
  if (!mapping.date && !fallbackDate) {
    globalWarnings.push('Map a Date column or enter a Fallback Duty Date.');
  }

  // Pass 1: parse rows and collect first valid address per employee
  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const rowIndex = idx + 2; // 1-based sheet row (row 1 is header)

    const rawEmpId = mapping.employeeId ? row[mapping.employeeId] : '';
    const employeeId = cleanEmployeeId(rawEmpId);
    const rawName = mapping.name ? row[mapping.name] : '';
    const cleanedName = cleanEmployeeName(rawName);
    const rawDir = mapping.direction ? row[mapping.direction] : '';
    const parsedDir = parseMasterDirection(rawDir);
    const rawDate = mapping.date ? row[mapping.date] : '';
    const parsedDate = parseDutyDate(rawDate) || fallbackDate.trim();
    const rawZone = mapping.zone ? row[mapping.zone] : '';
    const zoneName = normalizeZoneDisplayName(rawZone);

    // Blocking validations only
    if (!employeeId) {
      skippedRows.push({
        rowIndex,
        employeeId: '',
        name: cleanedName,
        directionRaw: String(rawDir ?? ''),
        dateRaw: String(rawDate ?? ''),
        zoneRaw: zoneName,
        reason: 'Missing Employee ID',
      });
      continue;
    }
    if (!parsedDir) {
      skippedRows.push({
        rowIndex,
        employeeId,
        name: cleanedName,
        directionRaw: String(rawDir ?? ''),
        dateRaw: String(rawDate ?? ''),
        zoneRaw: zoneName,
        reason: 'Missing or invalid Direction (expected LOGIN or LOGOUT)',
      });
      continue;
    }
    if (!parsedDate) {
      skippedRows.push({
        rowIndex,
        employeeId,
        name: cleanedName,
        directionRaw: String(rawDir ?? ''),
        dateRaw: String(rawDate ?? ''),
        zoneRaw: zoneName,
        reason: 'Missing Duty Date (and no fallback date set)',
      });
      continue;
    }

    const rowWarnings: string[] = [];
    const empKey = employeeId.toUpperCase();

    // Gender & Name conflict handling: keep first, add warning
    const { gender: parsedGender, valid: genderValid } = normalizeGender(
      mapping.gender ? row[mapping.gender] : ''
    );
    const existingFirst = empFirstMeta.get(empKey);
    let finalName = cleanedName || existingEmpByKey.get(empKey)?.name || employeeId;
    let finalGender: EmployeeGender = parsedGender;

    if (!existingFirst) {
      if (!genderValid && mapping.gender) {
        rowWarnings.push('Gender missing or unrecognized');
      }
      empFirstMeta.set(empKey, { name: finalName, gender: finalGender });
    } else {
      if (cleanedName && cleanedName.toLowerCase() !== existingFirst.name.toLowerCase()) {
        employeeConflicts.push({
          employeeId,
          field: 'name',
          kept: existingFirst.name,
          ignored: cleanedName,
          rowIndex,
        });
        rowWarnings.push(`Name conflict (kept "${existingFirst.name}")`);
      }
      finalName = existingFirst.name;

      if (genderValid && parsedGender !== existingFirst.gender) {
        employeeConflicts.push({
          employeeId,
          field: 'gender',
          kept: existingFirst.gender,
          ignored: parsedGender,
          rowIndex,
        });
        rowWarnings.push(`Gender conflict (kept ${existingFirst.gender})`);
      }
      finalGender = existingFirst.gender;
    }

    // Phone (optional)
    const rawPhone = mapping.phone ? String(row[mapping.phone] ?? '').trim() : '';
    let cleanPhone = '';
    if (rawPhone) {
      const check = normalizeIndianPhone(rawPhone);
      if (check.valid) {
        cleanPhone = check.formatted;
      } else {
        cleanPhone = '';
        rowWarnings.push('Invalid phone format (cleared)');
      }
    }
    if (!cleanPhone) {
      missingPhoneRows++;
      rowWarnings.push('No phone');
    }

    // Address resolution: prefer Home Address, else direction-conditional column
    const homeCandidate = mapping.homeAddress ? cleanAddressValue(row[mapping.homeAddress]) : '';
    const nodalCandidate = mapping.nodalPoint ? cleanAddressValue(row[mapping.nodalPoint]) : '';
    const destCandidate = mapping.selectedDestination
      ? cleanAddressValue(row[mapping.selectedDestination])
      : '';

    let address = '';
    let addressSource: ParsedMasterDutyRow['addressSource'] = 'MISSING';
    if (homeCandidate) {
      address = homeCandidate;
      addressSource = 'HOME';
    } else if (parsedDir.loginLogout === 'LOGOUT' && destCandidate) {
      address = destCandidate;
      addressSource = 'DESTINATION';
    } else if (parsedDir.loginLogout === 'LOGIN' && nodalCandidate) {
      address = nodalCandidate;
      addressSource = 'NODAL';
    }
    if (address && !empValidAddress.has(empKey)) {
      empValidAddress.set(empKey, address);
    }

    // Zone (key field)
    const zoneKey = normalizeZoneMatchKey(zoneName);
    const matchedZone = zoneKey ? existingZoneByKey.get(zoneKey) : undefined;
    const isNewZone = Boolean(zoneKey && !matchedZone);
    if (!zoneKey) {
      missingZoneRows++;
      rowWarnings.push('Billing Zone missing');
    } else {
      const cur = zoneCounts.get(zoneKey);
      if (cur) {
        cur.rowCount++;
      } else {
        zoneCounts.set(zoneKey, {
          name: matchedZone ? matchedZone.name : zoneName,
          key: zoneKey,
          isNew: isNewZone,
          rowCount: 1,
        });
      }
    }

    // Shift time & grouping
    const shiftTime = mapping.shiftTime ? parseShiftTimeHHmm(row[mapping.shiftTime]) : '';
    const shiftName = shiftTime ? buildShiftDisplayName(parsedDir.loginLogout, shiftTime) : '';
    const shiftNameKey = shiftName.toLowerCase();
    const matchedShift = shiftNameKey ? existingShiftByNameKey.get(shiftNameKey) : undefined;
    const isNewShift = Boolean(shiftName && !matchedShift);
    const isNightShift = shiftTime ? isTimeInNightWindow(shiftTime, nightStart, nightEnd) : false;

    if (!shiftTime) {
      missingTimeRows++;
      rowWarnings.push('Shift time missing');
    } else {
      const prevShiftGroup = shiftGroupMap.get(shiftNameKey);
      if (prevShiftGroup) {
        prevShiftGroup.rowCount++;
      } else {
        shiftGroupMap.set(shiftNameKey, {
          key: shiftNameKey,
          name: matchedShift ? matchedShift.name : shiftName,
          direction: parsedDir.direction,
          loginLogout: parsedDir.loginLogout,
          shiftTime,
          nightFlag: matchedShift ? matchedShift.nightFlag : isNightShift,
          rowCount: 1,
          isNew: isNewShift,
          existingShiftId: matchedShift?.id ?? null,
        });
      }
    }

    // Guard requirement using existing computeEscortRequired + night window + zone/client rule
    const effectiveNight = matchedShift ? matchedShift.nightFlag : isNightShift;
    const syntheticShift: ShiftRecord | undefined = shiftTime
      ? {
          id: matchedShift?.id ?? '',
          clientId: params.clientId,
          name: shiftName,
          loginTime: parsedDir.direction === 'PICKUP' ? shiftTime : '',
          logoutTime: parsedDir.direction === 'DROP' ? shiftTime : '',
          tripType: parsedDir.direction,
          nightFlag: effectiveNight,
          days: [],
          bufferMinutes: 0,
          status: 'active',
          isActive: true,
          isDeleted: false,
          createdBy: '',
          updatedBy: '',
          createdAt: null,
          updatedAt: null,
        }
      : undefined;

    const baseEscort = computeEscortRequired(finalGender, syntheticShift, site, false);
    const zoneGuard = Boolean(matchedZone?.guardMandatory);
    const clientAllNightGuard = Boolean(
      guardRules.mandateAllRoutesOnNightShift && effectiveNight
    );
    const femaleNightRule = Boolean(
      finalGender === 'Female' &&
        (guardRules.femaleNightWindowEnabled || rosterConfig?.escortMandatoryNight) &&
        effectiveNight
    );
    const guardRequired = baseEscort || zoneGuard || clientAllNightGuard || femaleNightRule;

    // Duplicate detection within sheet: EmpId + Date + Direction
    const dutyKey = `${empKey}::${parsedDate}::${parsedDir.direction}`;
    const isDuplicateInSheet = seenDutyKeys.has(dutyKey);
    if (isDuplicateInSheet) {
      duplicateRows++;
      rowWarnings.push('Duplicate duty in sheet (will overwrite)');
    } else {
      seenDutyKeys.add(dutyKey);
    }

    validRows.push({
      rowIndex,
      employeeId,
      name: finalName,
      gender: finalGender,
      phone: cleanPhone,
      address,
      addressSource,
      zoneName: matchedZone ? matchedZone.name : zoneName,
      zoneKey,
      existingZoneId: matchedZone?.id ?? null,
      isNewZone,
      date: parsedDate,
      direction: parsedDir.direction,
      loginLogout: parsedDir.loginLogout,
      shiftTime,
      shiftName: matchedShift ? matchedShift.name : shiftName,
      existingShiftId: matchedShift?.id ?? null,
      isNewShift,
      isNightShift: effectiveNight,
      guardRequired,
      isDuplicateInSheet,
      warnings: rowWarnings,
    });
  }

  // Pass 2: reuse address from another row of the same employee if missing
  for (const vr of validRows) {
    if (!vr.address) {
      const reused = empValidAddress.get(vr.employeeId.toUpperCase());
      if (reused) {
        vr.address = reused;
        vr.addressSource = 'REUSED';
      } else {
        missingAddressRows++;
        vr.warnings.push('Address missing');
      }
    }
    warningCount += vr.warnings.length;
  }

  // Unique employee stats
  const uniqueEmpKeys = new Set(validRows.map((r) => r.employeeId.toUpperCase()));
  let employeesToCreate = 0;
  let employeesToUpdate = 0;
  for (const key of uniqueEmpKeys) {
    if (existingEmpByKey.has(key)) employeesToUpdate++;
    else employeesToCreate++;
  }

  const distinctZones = Array.from(zoneCounts.values()).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const newZoneNames = distinctZones.filter((z) => z.isNew).map((z) => z.name);
  const nearDuplicateZones = detectNearDuplicateZones(existingZones, newZoneNames);

  const shiftGroups = Array.from(shiftGroupMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  return {
    totalRawRows: rows.length,
    validRows,
    skippedRows,
    uniqueEmployeesCount: uniqueEmpKeys.size,
    employeesToCreate,
    employeesToUpdate,
    dutyRowsCount: seenDutyKeys.size,
    distinctZones,
    newZonesCount: newZoneNames.length,
    nearDuplicateZones,
    shiftGroups,
    newShiftsCount: shiftGroups.filter((s) => s.isNew).length,
    missingAddressRows,
    missingPhoneRows,
    missingZoneRows,
    missingTimeRows,
    duplicateRows,
    warningCount,
    globalWarnings,
    employeeConflicts,
  };
}

export interface ImportProgress {
  phase: string;
  done: number;
  total: number;
  pct: number;
}

export async function executeMasterImport(params: {
  actorUid: string;
  clientId: string;
  siteId: string;
  fileName: string;
  mode: MasterImportMode;
  isDummy: boolean;
  preview: MasterImportPreview;
  existingEmployees: EmployeeRecord[];
  existingZones: ZoneRecord[];
  existingShifts: ShiftRecord[];
  replaceImpact?: SafeDeleteImpactPreview | null;
  deleteTestArchives?: boolean;
  onProgress?: (progress: ImportProgress) => void;
}): Promise<MasterImportResult> {
  const {
    actorUid,
    clientId,
    siteId,
    fileName,
    mode,
    isDummy,
    preview,
    existingEmployees: rawExistingEmployees,
    existingZones: rawExistingZones,
    existingShifts: rawExistingShifts,
    replaceImpact,
    deleteTestArchives = false,
    onProgress,
  } = params;

  if (preview.validRows.length === 0) {
    throw new Error('No valid rows to import.');
  }

  const batchId = `mimp_${makeSafeIdSegment(clientId, 24)}_${Date.now().toString(36)}`;
  const nowIso = new Date().toISOString();

  // Deduplicate duties by deterministic key (last row wins)
  const dutyMap = new Map<string, ParsedMasterDutyRow>();
  for (const r of preview.validRows) {
    const key = makeEmployeeDutyDocId(clientId, r.employeeId, r.date, r.direction);
    dutyMap.set(key, r);
  }
  const uniqueDutyRows = Array.from(dutyMap.entries());

  // Unique employees aggregation
  interface AggEmp {
    employeeId: string;
    name: string;
    gender: EmployeeGender;
    phone: string;
    address: string;
    zoneKey: string;
    shiftNameKey: string;
    lastDirection: RosterDirection;
    lastShiftTime: string;
    anyGuard: boolean;
  }
  const empAggMap = new Map<string, AggEmp>();
  for (const r of preview.validRows) {
    const k = r.employeeId.toUpperCase();
    const cur = empAggMap.get(k);
    if (!cur) {
      empAggMap.set(k, {
        employeeId: r.employeeId,
        name: r.name,
        gender: r.gender,
        phone: r.phone,
        address: r.address,
        zoneKey: r.zoneKey,
        shiftNameKey: r.shiftName.toLowerCase(),
        lastDirection: r.direction,
        lastShiftTime: r.shiftTime,
        anyGuard: r.guardRequired,
      });
    } else {
      if (!cur.phone && r.phone) cur.phone = r.phone;
      if (!cur.address && r.address) cur.address = r.address;
      if (!cur.zoneKey && r.zoneKey) cur.zoneKey = r.zoneKey;
      if (!cur.shiftNameKey && r.shiftName) cur.shiftNameKey = r.shiftName.toLowerCase();
      cur.lastDirection = r.direction;
      if (r.shiftTime) cur.lastShiftTime = r.shiftTime;
      if (r.guardRequired) cur.anyGuard = true;
    }
  }
  const empList = Array.from(empAggMap.values());

  const newZonesToCreate = preview.distinctZones.filter((z) => z.isNew);
  const newShiftsToCreate = preview.shiftGroups.filter((s) => s.isNew);

  const totalOps =
    newZonesToCreate.length +
    newShiftsToCreate.length +
    empList.length +
    uniqueDutyRows.length +
    1;
  let completedOps = 0;

  const report = (phase: string) => {
    const pct = totalOps > 0 ? Math.min(100, Math.round((completedOps / totalOps) * 100)) : 0;
    onProgress?.({ phase, done: completedOps, total: totalOps, pct });
  };

  let existingEmployees = rawExistingEmployees;
  let existingZones = rawExistingZones;
  let existingShifts = rawExistingShifts;

  try {
    // REPLACE mode: run full Step R2 safe delete first, then prune removed records before re-import
    if (mode === 'REPLACE') {
      const { computeSafeDeleteImpact, executeSafeDeleteMasterData } = await import(
        './masterDataManager.service'
      );
      report('Analyzing existing master data for safe replace…');
      const impact =
        replaceImpact ?? (await computeSafeDeleteImpact({ kind: 'CLIENT_REPLACE', clientId }));

      const hasWork =
        impact.targetBatches.length > 0 ||
        impact.dutyIdsToDelete.length > 0 ||
        impact.employeesToDeleteIds.length > 0 ||
        impact.employeesToArchive.length > 0 ||
        impact.draftRosterIdsToDelete.length > 0 ||
        impact.zonesToRemove.length > 0 ||
        impact.shiftsToRemove.length > 0;

      if (hasWork) {
        const delResult = await executeSafeDeleteMasterData({
          actorUid,
          impact,
          deleteTestArchives: Boolean(deleteTestArchives),
          onProgress: (p) =>
            onProgress?.({
              phase: `Safe delete: ${p.phase}`,
              done: p.done,
              total: p.total,
              pct: Math.round(p.pct * 0.4),
            }),
        });
        if (delResult.failedChunks > 0) {
          throw new Error(
            `Safe replace aborted before import because ${delResult.failedChunks} cleanup batch(es) failed: ${delResult.errors[0] ?? 'Unknown error'}`
          );
        }
        const deletedEmpSet = new Set(impact.employeesToDeleteIds);
        const removedZoneSet = new Set(impact.zonesToRemove.map((z) => z.id));
        const removedShiftSet = new Set(impact.shiftsToRemove.map((s) => s.id));
        existingEmployees = rawExistingEmployees.filter((e) => !deletedEmpSet.has(e.id));
        existingZones = rawExistingZones.filter((z) => !removedZoneSet.has(z.id));
        existingShifts = rawExistingShifts.filter((s) => !removedShiftSet.has(s.id));
      }
    }

    // 1. Create new zones (autoCreated: true, importBatchId)
    const zoneIdByKey = new Map<string, { id: string; name: string; autoCreated: boolean }>();
    const usedZoneCodes = new Set(existingZones.map((z) => z.code.toUpperCase()));
    for (const z of existingZones) {
      zoneIdByKey.set(normalizeZoneMatchKey(z.name), {
        id: z.id,
        name: z.name,
        autoCreated: Boolean(z.autoCreated),
      });
    }

    for (let i = 0; i < newZonesToCreate.length; i += BATCH_SIZE) {
      const chunk = newZonesToCreate.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const zItem of chunk) {
        const code = makeZoneCodeFromName(zItem.name, usedZoneCodes);
        const zId = `zone_${makeSafeIdSegment(clientId, 20)}_${makeSafeIdSegment(zItem.name, 32)}_${Date.now().toString(36).slice(-4)}`.slice(0, 128);
        batch.set(doc(db, 'zones', zId), {
          id: zId,
          clientId,
          city: '',
          name: zItem.name,
          code,
          description: 'Auto-created from Master Sheet upload',
          pincodes: [],
          areas: [],
          distanceBand: { minKm: 0, maxKm: 0 },
          pricingModel: 'SITE_TO_ZONE',
          guardMandatory: false,
          autoCreated: true,
          importBatchId: batchId,
          status: 'active',
          ...buildCreateAuditFields(actorUid),
        });
        zoneIdByKey.set(zItem.key, { id: zId, name: zItem.name, autoCreated: true });
        completedOps++;
      }
      await batch.commit();
      report(`Created zones (${completedOps}/${totalOps})`);
    }

    // 2. Create new shifts (autoCreated: true, importBatchId)
    const shiftIdByNameKey = new Map<string, string>();
    for (const s of existingShifts) {
      shiftIdByNameKey.set(collapseSpaces(s.name).toLowerCase(), s.id);
    }

    for (let i = 0; i < newShiftsToCreate.length; i += BATCH_SIZE) {
      const chunk = newShiftsToCreate.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const sItem of chunk) {
        const sId = `shf_${makeSafeIdSegment(clientId, 20)}_${makeSafeIdSegment(sItem.name, 32)}_${Date.now().toString(36).slice(-4)}`.slice(0, 128);
        batch.set(doc(db, 'shifts', sId), {
          id: sId,
          clientId,
          name: sItem.name,
          loginTime: sItem.direction === 'PICKUP' ? sItem.shiftTime : '',
          logoutTime: sItem.direction === 'DROP' ? sItem.shiftTime : '',
          tripType: sItem.direction,
          nightFlag: sItem.nightFlag,
          days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
          bufferMinutes: 0,
          autoCreated: true,
          importBatchId: batchId,
          status: 'active',
          ...buildCreateAuditFields(actorUid),
        });
        shiftIdByNameKey.set(sItem.key, sId);
        completedOps++;
      }
      await batch.commit();
      report(`Created shifts (${completedOps}/${totalOps})`);
    }

    // 3. Upsert employees in batches of 400
    const existingEmpByKey = new Map<string, EmployeeRecord>();
    for (const e of existingEmployees) {
      existingEmpByKey.set(e.employeeId.trim().toUpperCase(), e);
    }

    const empDocIdByEmpKey = new Map<string, string>();
    let employeesCreated = 0;
    let employeesUpdated = 0;

    for (let i = 0; i < empList.length; i += BATCH_SIZE) {
      const chunk = empList.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const empKey = item.employeeId.toUpperCase();
        const existing = existingEmpByKey.get(empKey);
        const docId = existing ? existing.id : makeEmployeeDocId(clientId, item.employeeId);
        empDocIdByEmpKey.set(empKey, docId);

        const zoneInfo = item.zoneKey ? zoneIdByKey.get(item.zoneKey) : undefined;
        const resolvedZoneId = zoneInfo?.id ?? existing?.zoneId ?? '';
        const resolvedShiftId =
          (item.shiftNameKey ? shiftIdByNameKey.get(item.shiftNameKey) : '') ||
          existing?.defaultShiftId ||
          '';

        const effectivePhone = item.phone || existing?.phone || '';
        const effectiveAddr = item.address || existing?.homeAddress || '';

        const dataQuality = {
          phoneMissing: !effectivePhone,
          addressMissing: !effectiveAddr,
          zoneAutoCreated: Boolean(zoneInfo?.autoCreated ?? existing?.dataQuality?.zoneAutoCreated),
        };

        const fields = {
          id: docId,
          employeeId: item.employeeId,
          name: item.name,
          gender: item.gender,
          phone: effectivePhone,
          email: existing?.email ?? null,
          clientId,
          department: existing?.department ?? null,
          siteId,
          homeAddress: effectiveAddr,
          pincode: existing?.pincode ?? null,
          lat: existing?.lat ?? null,
          lng: existing?.lng ?? null,
          zoneId: resolvedZoneId,
          defaultShiftId: resolvedShiftId,
          pickupPoint: existing?.pickupPoint ?? null,
          preferredDropPoint: existing?.preferredDropPoint ?? null,
          specialNeeds: Boolean(existing?.specialNeeds),
          escortRequired: Boolean(existing?.escortRequired || item.anyGuard),
          ...(existing?.preferredLanguage ? { preferredLanguage: existing.preferredLanguage } : {}),
          ...(existing?.doNotMessage !== undefined ? { doNotMessage: existing.doNotMessage } : {}),
          source: 'MASTER_UPLOAD' as const,
          importBatchId: batchId,
          dataQuality,
          lastDirection: item.lastDirection,
          lastShiftTime: item.lastShiftTime || null,
          status: 'Active' as const,
          isActive: true,
        };

        if (existing) {
          batch.update(doc(db, 'employees', docId), {
            ...fields,
            ...buildUpdateAuditFields(actorUid),
          });
          employeesUpdated++;
        } else {
          batch.set(doc(db, 'employees', docId), {
            ...fields,
            ...buildCreateAuditFields(actorUid),
          });
          employeesCreated++;
        }
        completedOps++;
      }
      await batch.commit();
      report(`Upserted employees (${completedOps}/${totalOps})`);
    }

    // 4. Upsert employeeDuties deterministically in batches of 400
    // In MERGE mode, detect existing duty doc IDs so updates preserve createdAt/createdBy audit invariants.
    const existingDutyIds = new Set<string>();
    if (mode === 'MERGE') {
      const existingDutiesSnap = await getDocs(
        query(collection(db, 'employeeDuties'), where('clientId', '==', clientId), limit(5000))
      );
      existingDutiesSnap.forEach((d) => existingDutyIds.add(d.id));
    }

    for (let i = 0; i < uniqueDutyRows.length; i += BATCH_SIZE) {
      const chunk = uniqueDutyRows.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const [dutyId, r] of chunk) {
        const empKey = r.employeeId.toUpperCase();
        const employeeDocId =
          empDocIdByEmpKey.get(empKey) ?? makeEmployeeDocId(clientId, r.employeeId);
        const zoneInfo = r.zoneKey ? zoneIdByKey.get(r.zoneKey) : undefined;
        const shiftId = r.shiftName
          ? shiftIdByNameKey.get(r.shiftName.toLowerCase()) ?? ''
          : '';

        const baseFields = {
          id: dutyId,
          clientId,
          siteId,
          employeeDocId,
          employeeId: r.employeeId,
          date: r.date,
          direction: r.direction,
          loginLogout: r.loginLogout,
          shiftTime: r.shiftTime,
          shiftId,
          zoneId: zoneInfo?.id ?? '',
          zoneName: zoneInfo?.name ?? r.zoneName,
          address: r.address,
          guardRequired: Boolean(r.guardRequired),
          importBatchId: batchId,
          isActive: true,
          isDeleted: false,
        };
        if (existingDutyIds.has(dutyId)) {
          batch.update(doc(db, 'employeeDuties', dutyId), {
            ...baseFields,
            ...buildUpdateAuditFields(actorUid),
          });
        } else {
          batch.set(doc(db, 'employeeDuties', dutyId), {
            ...baseFields,
            ...buildCreateAuditFields(actorUid),
          });
        }
        completedOps++;
      }
      await batch.commit();
      report(`Saved duty rows (${completedOps}/${totalOps})`);
    }

    // 5. Save masterImports metadata record
    const counts = {
      rows: preview.totalRawRows,
      employees: empList.length,
      dutyRows: uniqueDutyRows.length,
      zonesCreated: newZonesToCreate.length,
      shiftsCreated: newShiftsToCreate.length,
      warnings: preview.warningCount,
    };

    const masterImportPayload = {
      id: batchId,
      clientId,
      siteId,
      fileName: fileName.slice(0, 255),
      importedBy: actorUid,
      importedAt: nowIso,
      mode,
      isDummy: Boolean(isDummy),
      status: 'ACTIVE' as const,
      counts,
      ...buildCreateAuditFields(actorUid),
    };

    await setDoc(doc(db, 'masterImports', batchId), masterImportPayload);
    completedOps++;
    report('Finalizing audit log…');

    await writeAuditLog({
      userId: actorUid,
      action: 'MASTER_SHEET_IMPORTED',
      entity: 'masterImports',
      entityId: batchId,
      after: {
        clientId,
        siteId,
        fileName,
        mode,
        isDummy,
        counts,
        employeesCreated,
        employeesUpdated,
        skippedCount: preview.skippedRows.length,
      },
    });

    const record: MasterImportRecord = {
      ...masterImportPayload,
      isDeleted: false,
      createdBy: actorUid,
      updatedBy: actorUid,
      createdAt: null,
      updatedAt: null,
    };

    return {
      batchId,
      record,
      counts,
      skippedCount: preview.skippedRows.length,
      employeesCreated,
      employeesUpdated,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `masterImports/${batchId}`);
  }
}

export async function listMasterImports(clientId?: string): Promise<MasterImportRecord[]> {
  try {
    const q = clientId
      ? query(
          collection(db, 'masterImports'),
          where('clientId', '==', clientId),
          limit(100)
        )
      : query(collection(db, 'masterImports'), where('isDeleted', '==', false), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as MasterImportRecord)
      .filter((r) => !r.isDeleted)
      .sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'masterImports');
  }
}

export type { EmployeeDutyRecord };
