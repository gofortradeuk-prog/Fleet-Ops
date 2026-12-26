import type { AuditFields } from './auth';
import type { EmployeeGender } from './employee';
import type { RosterDirection } from './roster';

export type MasterImportMode = 'MERGE' | 'REPLACE';
export type MasterImportStatus = 'ACTIVE' | 'DELETED';
export type MasterLoginLogout = 'LOGIN' | 'LOGOUT';

export interface MasterImportCounts {
  rows: number;
  employees: number;
  dutyRows: number;
  zonesCreated: number;
  shiftsCreated: number;
  warnings: number;
}

export interface MasterImportRecord extends AuditFields {
  id: string;
  clientId: string;
  siteId: string;
  fileName: string;
  importedBy: string;
  importedAt: string;
  mode: MasterImportMode;
  isDummy: boolean;
  status: MasterImportStatus;
  counts: MasterImportCounts;
}

export interface EmployeeDutyRecord extends AuditFields {
  id: string;
  clientId: string;
  siteId: string;
  employeeDocId: string;
  employeeId: string;
  date: string; // YYYY-MM-DD
  direction: RosterDirection; // PICKUP | DROP
  loginLogout: MasterLoginLogout; // LOGIN | LOGOUT
  shiftTime: string; // HH:mm or ''
  shiftId: string; // shift doc id or ''
  zoneId: string; // zone doc id or ''
  zoneName: string; // original Billing Zone display name or ''
  address: string; // resolved address or ''
  guardRequired: boolean;
  importBatchId: string;
}

export type MasterCanonicalField =
  | 'employeeId'
  | 'name'
  | 'gender'
  | 'phone'
  | 'homeAddress'
  | 'selectedDestination'
  | 'nodalPoint'
  | 'zone'
  | 'date'
  | 'direction'
  | 'shiftTime';

export type MasterColumnMapping = Record<MasterCanonicalField, string>;

export interface MasterRowSkipReason {
  rowIndex: number; // 1-based spreadsheet row number (excluding header -> row 2+)
  employeeId: string;
  name: string;
  directionRaw: string;
  dateRaw: string;
  zoneRaw: string;
  reason: string;
}

export interface ParsedMasterDutyRow {
  rowIndex: number;
  employeeId: string;
  name: string;
  gender: EmployeeGender;
  phone: string;
  address: string;
  addressSource: 'HOME' | 'NODAL' | 'DESTINATION' | 'REUSED' | 'MISSING';
  zoneName: string; // display spelling preserved (trimmed + collapsed spaces)
  zoneKey: string; // lowercased normalized match key
  existingZoneId: string | null;
  isNewZone: boolean;
  date: string; // YYYY-MM-DD
  direction: RosterDirection;
  loginLogout: MasterLoginLogout;
  shiftTime: string; // HH:mm or ''
  shiftName: string; // e.g. 'Login 14:15' or 'Logout 01:25' or ''
  existingShiftId: string | null;
  isNewShift: boolean;
  isNightShift: boolean;
  guardRequired: boolean;
  isDuplicateInSheet: boolean;
  warnings: string[];
}

export interface NearDuplicateZonePair {
  zoneA: string;
  zoneB: string;
  similarityPct: number;
  sourceA: 'existing' | 'new';
  sourceB: 'existing' | 'new';
}

export interface ShiftGroupSummary {
  key: string;
  name: string;
  direction: RosterDirection;
  loginLogout: MasterLoginLogout;
  shiftTime: string;
  nightFlag: boolean;
  rowCount: number;
  isNew: boolean;
  existingShiftId: string | null;
}

export interface MasterImportPreview {
  totalRawRows: number;
  validRows: ParsedMasterDutyRow[];
  skippedRows: MasterRowSkipReason[];
  uniqueEmployeesCount: number;
  employeesToCreate: number;
  employeesToUpdate: number;
  dutyRowsCount: number;
  distinctZones: Array<{ name: string; key: string; isNew: boolean; rowCount: number }>;
  newZonesCount: number;
  nearDuplicateZones: NearDuplicateZonePair[];
  shiftGroups: ShiftGroupSummary[];
  newShiftsCount: number;
  missingAddressRows: number;
  missingPhoneRows: number;
  missingZoneRows: number;
  missingTimeRows: number;
  duplicateRows: number;
  warningCount: number;
  globalWarnings: string[];
  employeeConflicts: Array<{ employeeId: string; field: 'name' | 'gender'; kept: string; ignored: string; rowIndex: number }>;
}

export interface MasterImportResult {
  batchId: string;
  record: MasterImportRecord;
  counts: MasterImportCounts;
  skippedCount: number;
  employeesCreated: number;
  employeesUpdated: number;
}

export type SafeDeleteScope =
  | { kind: 'BATCH'; batchId: string }
  | { kind: 'ALL_MASTER'; clientId?: string }
  | { kind: 'CLIENT_REPLACE'; clientId: string };

export interface KeptReferenceItem {
  id: string;
  label: string;
  reason: string;
}

export interface SafeDeleteImpactPreview {
  scope: SafeDeleteScope;
  targetBatches: MasterImportRecord[];
  hasDummyBatch: boolean;
  employeesToDeleteIds: string[];
  employeesToArchive: KeptReferenceItem[];
  dutyIdsToDelete: string[];
  draftRosterIdsToDelete: string[];
  publishedRostersKeptCount: number;
  tripsKeptCount: number;
  invoicesKeptCount: number;
  zonesToRemove: Array<{ id: string; name: string }>;
  zonesKept: KeptReferenceItem[];
  shiftsToRemove: Array<{ id: string; name: string }>;
  shiftsKept: KeptReferenceItem[];
  testArchiveIdsAvailable: string[];
  testArchivesCheckSkipped: boolean;
}

export interface SafeDeleteProgress {
  phase: string;
  done: number;
  total: number;
  pct: number;
}

export interface SafeDeleteResult {
  deletedBatches: number;
  deletedEmployees: number;
  archivedEmployees: number;
  deletedDuties: number;
  deletedDraftRosters: number;
  removedZones: number;
  keptZones: number;
  removedShifts: number;
  keptShifts: number;
  deletedTestArchives: number;
  failedChunks: number;
  errors: string[];
}

export interface ZoneOutOfAreaFlag {
  zoneId: string;
  reason: string;
}

