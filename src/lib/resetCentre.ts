import { evaluateRosterDeleteEligibility, evaluateTripDeleteBlockers } from './rosterDelete';
import type {
  ProtectedCollectionMeta,
  ResetCategoryKey,
  ResetCategoryMeta,
  ResetImpactOptions,
  ResetImpactPreview,
  ResetImpactRow,
  ResetModeSettings,
  ResetSelection,
} from '../types/resetCentre';
import type { RosterRecord, TripRecord } from '../types/roster';

export const RESET_MODE_DURATION_MS = 30 * 60 * 1000;
export const RESET_CHUNK_SIZE = 400;
export const RESET_CONFIRM_PHRASE = 'RESET';
export const RESET_UNLOCK_PHRASE = 'UNLOCK';

export const RESET_CATEGORIES: ResetCategoryMeta[] = [
  {
    key: 'rosters',
    label: 'Rosters & Roster Archive',
    description: 'Draft and unstarted rosters only (reuses Roster Delete rules), plus dummy/unstarted archives.',
    collections: ['rosters', 'rosterArchives'],
    dependantCategories: ['unbilledTrips'],
  },
  {
    key: 'employees',
    label: 'Employee Master, Duty Schedule & Import Batches',
    description: 'Removes employees, employeeDuties, and masterImports. Invoice-linked records are never deleted.',
    collections: ['employees', 'employeeDuties', 'masterImports'],
    dependantCategories: ['rosters', 'unbilledTrips'],
  },
  {
    key: 'sites',
    label: 'Sites',
    description: 'Office/campus sites. Blocked while employees, shifts, rosters, trips, or rate cards reference them.',
    collections: ['sites'],
    dependantCategories: ['employees', 'shifts', 'rosters', 'unbilledTrips', 'rateCards'],
  },
  {
    key: 'zones',
    label: 'Zones & Pincode Mapping',
    description: 'Zones and all attached pincode/area mappings. Blocked while employees, rosters, trips, or rate cards use them.',
    collections: ['zones'],
    dependantCategories: ['employees', 'rosters', 'unbilledTrips', 'rateCards'],
  },
  {
    key: 'shifts',
    label: 'Shifts',
    description: 'Shift timings. Blocked while employees, duties, rosters, or trips reference them.',
    collections: ['shifts'],
    dependantCategories: ['employees', 'rosters', 'unbilledTrips'],
  },
  {
    key: 'vehicleTypes',
    label: 'Vehicle Types',
    description: 'Vehicle category master. Blocked while vehicles or rate cards reference them.',
    collections: ['vehicleTypes'],
    dependantCategories: ['vehicles', 'rateCards'],
  },
  {
    key: 'vehicles',
    label: 'Vehicles (with Documents & Availability)',
    description: 'Deletes vehicles, vehicle documents, fleet availability, and vehicle-driver mappings. Does not delete drivers or trips.',
    collections: ['vehicles', 'documents', 'fleetAvailability', 'driverVehicleMappings'],
    dependantCategories: ['unbilledTrips'],
  },
  {
    key: 'drivers',
    label: 'Drivers (with Documents & Sessions)',
    description: 'Deletes drivers, driver documents, sessions, and duty logs. Does not delete vehicles or trips.',
    collections: ['drivers', 'documents', 'driverSessions', 'driverDutyLogs'],
    dependantCategories: ['unbilledTrips'],
  },
  {
    key: 'guards',
    label: 'Guards',
    description: 'Deletes guards and guard documents. Blocked if assigned to started/billed trips.',
    collections: ['guards', 'documents'],
    dependantCategories: ['unbilledTrips'],
  },
  {
    key: 'vendors',
    label: 'Vendors & Sub-vendors',
    description: 'Deletes vendors, sub-vendors, and vendor documents. Blocked if vehicles, drivers, rate cards, or invoices depend on them.',
    collections: ['vendors', 'documents'],
    dependantCategories: ['vehicles', 'drivers', 'guards', 'rateCards', 'unbilledTrips', 'unbilledTaxi'],
  },
  {
    key: 'rateCards',
    label: 'Rate Cards',
    description: 'Client, vendor, and sub-vendor rate cards. Cards linked to invoices are archived Inactive instead.',
    collections: ['rateCards'],
    dependantCategories: [],
  },
  {
    key: 'unbilledTrips',
    label: 'Trips That Are Not Billed',
    description: 'Deletes unstarted, unbilled trips and their events subcollection. Billed/started/approved trips are kept.',
    collections: ['trips'],
    dependantCategories: [],
  },
  {
    key: 'unbilledTaxi',
    label: 'Taxi Deployments & Deductions (Unbilled)',
    description: 'Deletes unbilled taxi deployments and cab deductions. Billed items are always kept.',
    collections: ['taxiDeployments', 'cabDeductions'],
    dependantCategories: [],
  },
  {
    key: 'operationalLogs',
    label: 'Operational Logs',
    description: 'Deletes messages, notifications, tracking points, alerts, and free-cab events.',
    collections: ['messages', 'notifications', 'trackPoints', 'alerts', 'freeCabEvents'],
    dependantCategories: [],
  },
  {
    key: 'demoData',
    label: 'All Demo & Test Data',
    description: 'Targets only records flagged isDummy or created by the demo loader (ID prefix demo_). Real and billed records stay untouched.',
    collections: [
      'clients',
      'sites',
      'zones',
      'shifts',
      'vehicleTypes',
      'vendors',
      'rateCards',
      'vehicles',
      'drivers',
      'guards',
      'employees',
      'employeeDuties',
      'masterImports',
      'documents',
      'fleetAvailability',
      'driverVehicleMappings',
      'driverSessions',
      'driverDutyLogs',
      'rosters',
      'rosterArchives',
      'trips',
      'taxiDeployments',
      'cabDeductions',
      'messages',
      'notifications',
      'alerts',
      'trackPoints',
      'freeCabEvents',
    ],
    dependantCategories: [],
  },
  {
    key: 'clients',
    label: 'Clients',
    description: 'Only deletable when nothing depends on them or all dependant categories are also selected.',
    collections: ['clients'],
    dependantCategories: ['sites', 'zones', 'shifts', 'employees', 'rosters', 'rateCards', 'unbilledTrips', 'unbilledTaxi'],
  },
];

export const PROTECTED_COLLECTIONS: ProtectedCollectionMeta[] = [
  { collection: 'users', label: 'Users & Permissions', reason: 'Required for login and RBAC access control.' },
  { collection: 'auditLogs', label: 'Audit Logs', reason: 'Immutable compliance trail of all actions.' },
  { collection: 'settings', label: 'Company, Billing & Reset Settings', reason: 'Includes legal profile, GSTIN, location, maps, and resetMode lock.' },
  { collection: 'invoices', label: 'Invoices & Payable Statements', reason: 'Financial records cannot be deleted from Reset Centre.' },
  { collection: 'creditDebitNotes', label: 'Credit & Debit Notes', reason: 'Financial adjustments remain permanently preserved.' },
  { collection: 'invoiceSequences', label: 'Invoice Sequences', reason: 'Preserves legal sequential numbering.' },
  { collection: 'billingMonthLocks', label: 'Billing Month Locks', reason: 'Prevents tampering with closed billing periods.' },
  { collection: 'complianceDocTypes', label: 'Compliance Document Types', reason: 'Core master configuration.' },
  { collection: 'rosterConfigs', label: 'Roster & Guard Rules Config', reason: 'Per-client operational settings.' },
  { collection: 'messageTemplates', label: 'Message Templates', reason: 'Configured WhatsApp/SMS templates.' },
  { collection: 'taxiSuppliers', label: 'Taxi Suppliers', reason: 'Reference vendor directory for billing history.' },
];

export const EMPTY_RESET_MODE: ResetModeSettings = {
  enabledUntil: null,
  enabledUntilMs: null,
  enabledBy: null,
  enabledByEmail: null,
  goLiveLocked: false,
  goLiveLockedAt: null,
  goLiveLockedBy: null,
  updatedAt: null,
  updatedBy: null,
};

export function isResetModeActive(settings: ResetModeSettings | null | undefined, nowMs = Date.now()): boolean {
  if (!settings) return false;
  if (settings.goLiveLocked) return false;
  if (!settings.enabledUntilMs) return false;
  return settings.enabledUntilMs > nowMs;
}

export function canEnableResetMode(settings: ResetModeSettings | null | undefined): boolean {
  if (!settings) return true;
  return !settings.goLiveLocked;
}

export function isDemoRecord(docId: string, data: Record<string, unknown> | undefined | null): boolean {
  if (docId.startsWith('demo_')) return true;
  if (!data) return false;
  if (data.isDummy === true) return true;
  if (data.source === 'DEMO_LOADER') return true;
  return false;
}

/** Loose generic document shape used by the pure dependency analyzer. */
export interface ResetRawDoc {
  id: string;
  data: Record<string, unknown>;
}

export interface ResetDataset {
  clients: ResetRawDoc[];
  sites: ResetRawDoc[];
  zones: ResetRawDoc[];
  shifts: ResetRawDoc[];
  vehicleTypes: ResetRawDoc[];
  vendors: ResetRawDoc[];
  rateCards: ResetRawDoc[];
  vehicles: ResetRawDoc[];
  drivers: ResetRawDoc[];
  guards: ResetRawDoc[];
  employees: ResetRawDoc[];
  employeeDuties: ResetRawDoc[];
  masterImports: ResetRawDoc[];
  documents: ResetRawDoc[];
  fleetAvailability: ResetRawDoc[];
  driverVehicleMappings: ResetRawDoc[];
  driverSessions: ResetRawDoc[];
  driverDutyLogs: ResetRawDoc[];
  rosters: ResetRawDoc[];
  rosterArchives: ResetRawDoc[];
  trips: ResetRawDoc[];
  taxiDeployments: ResetRawDoc[];
  cabDeductions: ResetRawDoc[];
  messages: ResetRawDoc[];
  notifications: ResetRawDoc[];
  alerts: ResetRawDoc[];
  trackPoints: ResetRawDoc[];
  freeCabEvents: ResetRawDoc[];
  invoices: ResetRawDoc[];
  creditDebitNotes: ResetRawDoc[];
}

export function createEmptyResetDataset(): ResetDataset {
  return {
    clients: [],
    sites: [],
    zones: [],
    shifts: [],
    vehicleTypes: [],
    vendors: [],
    rateCards: [],
    vehicles: [],
    drivers: [],
    guards: [],
    employees: [],
    employeeDuties: [],
    masterImports: [],
    documents: [],
    fleetAvailability: [],
    driverVehicleMappings: [],
    driverSessions: [],
    driverDutyLogs: [],
    rosters: [],
    rosterArchives: [],
    trips: [],
    taxiDeployments: [],
    cabDeductions: [],
    messages: [],
    notifications: [],
    alerts: [],
    trackPoints: [],
    freeCabEvents: [],
    invoices: [],
    creditDebitNotes: [],
  };
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function asStrArr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function isTripBilled(t: Record<string, unknown>): boolean {
  if (t.billingStatus === 'Billed') return true;
  if (asStr(t.billedClientInvoiceId)) return true;
  if (asStr(t.billedVendorInvoiceId)) return true;
  if (asStr(t.billedSubVendorInvoiceId)) return true;
  return false;
}

function isTripStartedOrProtected(t: Record<string, unknown>): boolean {
  if (isTripBilled(t)) return true;
  const blockers = evaluateTripDeleteBlockers(t as unknown as TripRecord);
  return blockers.length > 0;
}

function isTaxiBilled(d: Record<string, unknown>): boolean {
  if (d.billingStatus === 'Billed' || d.status === 'Billed') return true;
  if (asStr(d.billedClientInvoiceId) || asStr(d.billedVendorInvoiceId) || asStr(d.invoiceId)) return true;
  return false;
}

function collectInvoiceReferences(dataset: ResetDataset): {
  tripIds: Set<string>;
  clientIds: Set<string>;
  vendorIds: Set<string>;
  rateCardIds: Set<string>;
  deductionIds: Set<string>;
  taxiIds: Set<string>;
} {
  const tripIds = new Set<string>();
  const clientIds = new Set<string>();
  const vendorIds = new Set<string>();
  const rateCardIds = new Set<string>();
  const deductionIds = new Set<string>();
  const taxiIds = new Set<string>();

  for (const inv of dataset.invoices) {
    const d = inv.data;
    const partyId = asStr(d.partyId);
    const partyType = asStr(d.partyType);
    if (asStr(d.clientId)) clientIds.add(asStr(d.clientId));
    if (partyType === 'CLIENT' && partyId) clientIds.add(partyId);
    if (partyType === 'VENDOR' || partyType === 'SUB_VENDOR') {
      if (partyId) vendorIds.add(partyId);
    }
    if (asStr(d.vendorId)) vendorIds.add(asStr(d.vendorId));
    if (asStr(d.subVendorId)) vendorIds.add(asStr(d.subVendorId));
    for (const tid of asStrArr(d.tripIds)) tripIds.add(tid);
    for (const rcid of asStrArr(d.rateCardIds)) rateCardIds.add(rcid);
    for (const did of asStrArr(d.deductionIds)) deductionIds.add(did);
    for (const line of Array.isArray(d.lines) ? d.lines : []) {
      if (line && typeof line === 'object') {
        const l = line as Record<string, unknown>;
        if (asStr(l.tripId)) tripIds.add(asStr(l.tripId));
        if (asStr(l.rateCardId)) rateCardIds.add(asStr(l.rateCardId));
        if (asStr(l.deductionId)) deductionIds.add(asStr(l.deductionId));
        if (asStr(l.taxiDeploymentId)) taxiIds.add(asStr(l.taxiDeploymentId));
      }
    }
  }

  for (const cdn of dataset.creditDebitNotes) {
    const d = cdn.data;
    if (asStr(d.clientId)) clientIds.add(asStr(d.clientId));
    if (asStr(d.vendorId)) vendorIds.add(asStr(d.vendorId));
    if (asStr(d.partyId)) {
      if (asStr(d.partyType) === 'CLIENT') clientIds.add(asStr(d.partyId));
      else vendorIds.add(asStr(d.partyId));
    }
  }

  for (const t of dataset.trips) {
    if (isTripBilled(t.data)) {
      tripIds.add(t.id);
      if (asStr(t.data.clientId)) clientIds.add(asStr(t.data.clientId));
      if (asStr(t.data.vendorId)) vendorIds.add(asStr(t.data.vendorId));
      if (asStr(t.data.subVendorId)) vendorIds.add(asStr(t.data.subVendorId));
      if (asStr(t.data.rateCardId)) rateCardIds.add(asStr(t.data.rateCardId));
    }
  }

  return { tripIds, clientIds, vendorIds, rateCardIds, deductionIds, taxiIds };
}

function addId(map: Record<string, Set<string>>, col: string, id: string) {
  if (!map[col]) map[col] = new Set<string>();
  map[col].add(id);
}

function mergeSetsToRecord(map: Record<string, Set<string>>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [col, set] of Object.entries(map)) {
    if (set.size > 0) out[col] = Array.from(set);
  }
  return out;
}

export function getDemoDocCount(dataset: ResetDataset): number {
  let count = 0;
  const cols: Array<keyof ResetDataset> = [
    'clients',
    'sites',
    'zones',
    'shifts',
    'vehicleTypes',
    'vendors',
    'rateCards',
    'vehicles',
    'drivers',
    'guards',
    'employees',
    'employeeDuties',
    'masterImports',
    'documents',
    'fleetAvailability',
    'driverVehicleMappings',
    'driverSessions',
    'driverDutyLogs',
    'rosters',
    'rosterArchives',
    'trips',
    'taxiDeployments',
    'cabDeductions',
    'messages',
    'notifications',
    'alerts',
    'trackPoints',
    'freeCabEvents',
  ];
  for (const key of cols) {
    for (const item of dataset[key]) {
      if (isDemoRecord(item.id, item.data)) count++;
    }
  }
  return count;
}

export function getCategoryLiveCounts(dataset: ResetDataset): Record<ResetCategoryKey, number> {
  return {
    rosters: dataset.rosters.length + dataset.rosterArchives.length,
    employees: dataset.employees.length + dataset.employeeDuties.length + dataset.masterImports.length,
    sites: dataset.sites.length,
    zones: dataset.zones.length,
    shifts: dataset.shifts.length,
    vehicleTypes: dataset.vehicleTypes.length,
    vehicles:
      dataset.vehicles.length +
      dataset.documents.filter((d) => asStr(d.data.entityType).toLowerCase() === 'vehicle').length +
      dataset.fleetAvailability.length +
      dataset.driverVehicleMappings.length,
    drivers:
      dataset.drivers.length +
      dataset.documents.filter((d) => asStr(d.data.entityType).toLowerCase() === 'driver').length +
      dataset.driverSessions.length +
      dataset.driverDutyLogs.length,
    guards:
      dataset.guards.length +
      dataset.documents.filter((d) => asStr(d.data.entityType).toLowerCase() === 'guard').length,
    vendors:
      dataset.vendors.length +
      dataset.documents.filter((d) => asStr(d.data.entityType).toLowerCase().includes('vendor')).length,
    rateCards: dataset.rateCards.length,
    unbilledTrips: dataset.trips.filter((t) => !isTripBilled(t.data)).length,
    unbilledTaxi:
      dataset.taxiDeployments.filter((t) => !isTaxiBilled(t.data)).length +
      dataset.cabDeductions.filter((c) => !isTaxiBilled(c.data)).length,
    operationalLogs:
      dataset.messages.length +
      dataset.notifications.length +
      dataset.trackPoints.length +
      dataset.alerts.length +
      dataset.freeCabEvents.length,
    demoData: getDemoDocCount(dataset),
    clients: dataset.clients.length,
  };
}

export function expandSelectionWithDependants(
  selection: ResetSelection,
  dataset: ResetDataset
): ResetSelection {
  const next: ResetSelection = { ...selection };
  let changed = true;
  let iterations = 0;

  while (changed && iterations < 8) {
    changed = false;
    iterations++;
    const preview = computeResetImpactPreview(next, dataset);
    for (const dep of preview.suggestedDependants) {
      if (!next[dep]) {
        next[dep] = true;
        changed = true;
      }
    }
  }
  return next;
}

export function computeResetImpactPreview(
  selection: ResetSelection,
  dataset: ResetDataset,
  options: ResetImpactOptions = {}
): ResetImpactPreview {
  const invRefs = collectInvoiceReferences(dataset);
  const demoOnlyMode = Boolean(selection.demoData);
  const unlinkEmployeesFromZones = Boolean(options.unlinkEmployeesFromZones);

  const selectedKeys = RESET_CATEGORIES.map((c) => c.key).filter((k) => Boolean(selection[k]));
  const hasCat = (k: ResetCategoryKey) => Boolean(selection[k]);
  const inScope = (cat: ResetCategoryKey, doc: ResetRawDoc) =>
    hasCat(cat) || (demoOnlyMode && isDemoRecord(doc.id, doc.data));

  const deleteSets: Record<string, Set<string>> = {};
  const archiveSets: Record<string, Set<string>> = {};
  const unlinkEmployeeIdsForZones = new Set<string>();
  const tripIdsForEvents = new Set<string>();
  const archiveIdsForChunks = new Set<string>();
  const suggestedDependants = new Set<ResetCategoryKey>();
  const rows: ResetImpactRow[] = [];

  // Index trips by rosterId for Roster Delete rule evaluation
  const tripsByRosterId = new Map<string, TripRecord[]>();
  for (const t of dataset.trips) {
    const rid = asStr(t.data.rosterId);
    if (!rid) continue;
    const list = tripsByRosterId.get(rid) ?? [];
    list.push({ ...(t.data as unknown as TripRecord), id: t.id });
    tripsByRosterId.set(rid, list);
  }

  // Track which docs are already decided for deletion so dependency checks respect selected dependants
  const plannedTripsDeleted = new Set<string>();
  for (const t of dataset.trips) {
    if (!inScope('unbilledTrips', t)) continue;
    if (!invRefs.tripIds.has(t.id) && !isTripStartedOrProtected(t.data)) {
      plannedTripsDeleted.add(t.id);
    }
  }

  const plannedRostersDeleted = new Set<string>();
  for (const r of dataset.rosters) {
    if (!inScope('rosters', r)) continue;
    const elig = evaluateRosterDeleteEligibility(
      { ...(r.data as unknown as RosterRecord), id: r.id },
      tripsByRosterId.get(r.id) ?? []
    );
    if (elig.deletable) {
      plannedRostersDeleted.add(r.id);
    }
  }

  const plannedEmployeesDeleted = new Set<string>();
  for (const e of dataset.employees) {
    if (!inScope('employees', e)) continue;
    const usedByKeptTrip = dataset.trips.some((t) => {
      if (plannedTripsDeleted.has(t.id)) return false;
      const stops = Array.isArray(t.data.stops) ? (t.data.stops as Array<Record<string, unknown>>) : [];
      return stops.some((s) => asStr(s.employeeDocId) === e.id || asStr(s.employeeId) === asStr(e.data.employeeId));
    });
    if (!usedByKeptTrip) plannedEmployeesDeleted.add(e.id);
  }

  const plannedVehiclesDeleted = new Set<string>();
  const plannedDriversDeleted = new Set<string>();
  const plannedGuardsDeleted = new Set<string>();
  const plannedRateCardsDeleted = new Set<string>();
  const plannedSitesDeleted = new Set<string>();
  const plannedZonesDeleted = new Set<string>();
  const plannedShiftsDeleted = new Set<string>();
  const plannedVehicleTypesDeleted = new Set<string>();
  const plannedVendorsDeleted = new Set<string>();

  const pushRow = (row: ResetImpactRow) => {
    if (row.totalCount > 0 || hasCat(row.category)) {
      rows.push(row);
    }
  };

  // 1. unbilledTrips
  if (hasCat('unbilledTrips') || demoOnlyMode) {
    const scopeDocs = dataset.trips.filter((t) => inScope('unbilledTrips', t));
    const toDelete: string[] = [];
    const kept: string[] = [];
    const blockers: string[] = [];
    let billedBlocked = 0;
    let startedBlocked = 0;
    for (const t of scopeDocs) {
      if (invRefs.tripIds.has(t.id) || isTripBilled(t.data)) {
        kept.push(t.id);
        billedBlocked++;
      } else if (isTripStartedOrProtected(t.data)) {
        kept.push(t.id);
        startedBlocked++;
      } else {
        toDelete.push(t.id);
        addId(deleteSets, 'trips', t.id);
        tripIdsForEvents.add(t.id);
      }
    }
    if (billedBlocked > 0) blockers.push(`${billedBlocked} trip(s) are billed or linked to an invoice and will be kept.`);
    if (startedBlocked > 0) blockers.push(`${startedBlocked} trip(s) are started, approved, or have taxi/guard records and will be kept.`);
    pushRow({
      category: 'unbilledTrips',
      collection: 'trips',
      label: 'Trips (Unbilled / Unstarted)',
      totalCount: scopeDocs.length,
      toDeleteIds: toDelete,
      toArchiveIds: [],
      keptIds: kept,
      blockers,
      dependantCategories: [],
    });
  }

  // 2. rosters & rosterArchives
  if (hasCat('rosters') || demoOnlyMode) {
    const scopeRosters = dataset.rosters.filter((r) => inScope('rosters', r));
    const rDel: string[] = [];
    const rKept: string[] = [];
    const rBlockers: string[] = [];
    for (const r of scopeRosters) {
      if (plannedRostersDeleted.has(r.id)) {
        rDel.push(r.id);
        addId(deleteSets, 'rosters', r.id);
      } else {
        rKept.push(r.id);
        const elig = evaluateRosterDeleteEligibility(
          { ...(r.data as unknown as RosterRecord), id: r.id },
          tripsByRosterId.get(r.id) ?? []
        );
        const firstReason = elig.blockers[0]?.reason || 'Protected roster';
        if (rBlockers.length < 3) rBlockers.push(`${asStr(r.data.title) || r.id}: ${firstReason}`);
      }
    }
    if (rKept.length > 3) rBlockers.push(`...and ${rKept.length - 3} more kept roster(s).`);
    pushRow({
      category: 'rosters',
      collection: 'rosters',
      label: 'Rosters (Draft / Unstarted)',
      totalCount: scopeRosters.length,
      toDeleteIds: rDel,
      toArchiveIds: [],
      keptIds: rKept,
      blockers: rBlockers,
      dependantCategories: ['unbilledTrips'],
    });

    const scopeArch = dataset.rosterArchives.filter((a) => inScope('rosters', a));
    const aDel: string[] = [];
    const aKept: string[] = [];
    for (const a of scopeArch) {
      if (asStr(a.data.status) === 'Completed' || a.data.billed === true) {
        aKept.push(a.id);
      } else {
        aDel.push(a.id);
        addId(deleteSets, 'rosterArchives', a.id);
        archiveIdsForChunks.add(a.id);
      }
    }
    if (scopeArch.length > 0 || hasCat('rosters')) {
      pushRow({
        category: 'rosters',
        collection: 'rosterArchives',
        label: 'Roster Archives',
        totalCount: scopeArch.length,
        toDeleteIds: aDel,
        toArchiveIds: [],
        keptIds: aKept,
        blockers: aKept.length > 0 ? [`${aKept.length} completed/billed archive(s) kept.`] : [],
        dependantCategories: [],
      });
    }
  }

  // 3. employees, employeeDuties, masterImports
  if (hasCat('employees') || demoOnlyMode) {
    const scopeEmp = dataset.employees.filter((e) => inScope('employees', e));
    const eDel: string[] = [];
    const eArch: string[] = [];
    const eBlockers: string[] = [];
    for (const e of scopeEmp) {
      if (plannedEmployeesDeleted.has(e.id)) {
        eDel.push(e.id);
        addId(deleteSets, 'employees', e.id);
      } else {
        eArch.push(e.id);
        addId(archiveSets, 'employees', e.id);
      }
    }
    if (eArch.length > 0) {
      eBlockers.push(`${eArch.length} employee(s) appear on kept/billed trips — will be archived (Inactive) instead of deleted.`);
    }
    pushRow({
      category: 'employees',
      collection: 'employees',
      label: 'Employee Master',
      totalCount: scopeEmp.length,
      toDeleteIds: eDel,
      toArchiveIds: eArch,
      keptIds: [],
      blockers: eBlockers,
      dependantCategories: ['rosters', 'unbilledTrips'],
    });

    const scopeDuties = dataset.employeeDuties.filter((d) => inScope('employees', d));
    for (const d of scopeDuties) addId(deleteSets, 'employeeDuties', d.id);
    pushRow({
      category: 'employees',
      collection: 'employeeDuties',
      label: 'Employee Duty Schedule',
      totalCount: scopeDuties.length,
      toDeleteIds: scopeDuties.map((d) => d.id),
      toArchiveIds: [],
      keptIds: [],
      blockers: [],
      dependantCategories: [],
    });

    const scopeImports = dataset.masterImports.filter((m) => inScope('employees', m));
    for (const m of scopeImports) addId(deleteSets, 'masterImports', m.id);
    pushRow({
      category: 'employees',
      collection: 'masterImports',
      label: 'Master Import Batches',
      totalCount: scopeImports.length,
      toDeleteIds: scopeImports.map((m) => m.id),
      toArchiveIds: [],
      keptIds: [],
      blockers: [],
      dependantCategories: [],
    });
  }

  // 4. unbilledTaxi
  if (hasCat('unbilledTaxi') || demoOnlyMode) {
    const scopeTaxi = dataset.taxiDeployments.filter((t) => inScope('unbilledTaxi', t));
    const tDel: string[] = [];
    const tKept: string[] = [];
    for (const t of scopeTaxi) {
      if (isTaxiBilled(t.data) || invRefs.taxiIds.has(t.id)) tKept.push(t.id);
      else {
        tDel.push(t.id);
        addId(deleteSets, 'taxiDeployments', t.id);
      }
    }
    pushRow({
      category: 'unbilledTaxi',
      collection: 'taxiDeployments',
      label: 'Taxi Deployments (Unbilled)',
      totalCount: scopeTaxi.length,
      toDeleteIds: tDel,
      toArchiveIds: [],
      keptIds: tKept,
      blockers: tKept.length > 0 ? [`${tKept.length} billed taxi deployment(s) kept.`] : [],
      dependantCategories: [],
    });

    const scopeDed = dataset.cabDeductions.filter((c) => inScope('unbilledTaxi', c));
    const cDel: string[] = [];
    const cKept: string[] = [];
    for (const c of scopeDed) {
      if (isTaxiBilled(c.data) || invRefs.deductionIds.has(c.id)) cKept.push(c.id);
      else {
        cDel.push(c.id);
        addId(deleteSets, 'cabDeductions', c.id);
      }
    }
    pushRow({
      category: 'unbilledTaxi',
      collection: 'cabDeductions',
      label: 'Cab Deductions (Unbilled)',
      totalCount: scopeDed.length,
      toDeleteIds: cDel,
      toArchiveIds: [],
      keptIds: cKept,
      blockers: cKept.length > 0 ? [`${cKept.length} billed deduction(s) kept.`] : [],
      dependantCategories: [],
    });
  }

  // 5. rateCards
  if (hasCat('rateCards') || demoOnlyMode) {
    const scopeRc = dataset.rateCards.filter((rc) => inScope('rateCards', rc));
    const del: string[] = [];
    const arch: string[] = [];
    for (const rc of scopeRc) {
      if (invRefs.rateCardIds.has(rc.id)) {
        arch.push(rc.id);
        addId(archiveSets, 'rateCards', rc.id);
      } else {
        del.push(rc.id);
        plannedRateCardsDeleted.add(rc.id);
        addId(deleteSets, 'rateCards', rc.id);
      }
    }
    pushRow({
      category: 'rateCards',
      collection: 'rateCards',
      label: 'Rate Cards',
      totalCount: scopeRc.length,
      toDeleteIds: del,
      toArchiveIds: arch,
      keptIds: [],
      blockers: arch.length > 0 ? [`${arch.length} rate card(s) referenced by invoices — will be archived Inactive.`] : [],
      dependantCategories: [],
    });
  }

  // 6. vehicles (NEVER deletes drivers or trips!)
  if (hasCat('vehicles') || demoOnlyMode) {
    const scopeVeh = dataset.vehicles.filter((v) => inScope('vehicles', v));
    const del: string[] = [];
    const arch: string[] = [];
    const kept: string[] = [];
    const blockers: string[] = [];
    let billedBlocked = 0;
    let startedBlocked = 0;

    for (const v of scopeVeh) {
      const usedByBilledTrip = dataset.trips.some(
        (t) => asStr(t.data.vehicleId) === v.id && (invRefs.tripIds.has(t.id) || isTripBilled(t.data))
      );
      const usedByStartedTrip = dataset.trips.some(
        (t) =>
          asStr(t.data.vehicleId) === v.id &&
          !plannedTripsDeleted.has(t.id) &&
          isTripStartedOrProtected(t.data)
      );
      if (usedByBilledTrip) {
        arch.push(v.id);
        addId(archiveSets, 'vehicles', v.id);
        billedBlocked++;
      } else if (usedByStartedTrip) {
        kept.push(v.id);
        startedBlocked++;
      } else {
        del.push(v.id);
        plannedVehiclesDeleted.add(v.id);
        addId(deleteSets, 'vehicles', v.id);
      }
    }
    if (billedBlocked > 0) blockers.push(`${billedBlocked} vehicle(s) referenced by billed trips/invoices — will be archived Inactive.`);
    if (startedBlocked > 0) blockers.push(`${startedBlocked} vehicle(s) used by active/started trips — kept untouched.`);

    pushRow({
      category: 'vehicles',
      collection: 'vehicles',
      label: 'Vehicles',
      totalCount: scopeVeh.length,
      toDeleteIds: del,
      toArchiveIds: arch,
      keptIds: kept,
      blockers,
      dependantCategories: ['unbilledTrips'],
    });

    const vehDocs = dataset.documents.filter(
      (d) =>
        (hasCat('vehicles') && asStr(d.data.entityType).toLowerCase() === 'vehicle' && plannedVehiclesDeleted.has(asStr(d.data.entityId))) ||
        (demoOnlyMode && asStr(d.data.entityType).toLowerCase() === 'vehicle' && isDemoRecord(d.id, d.data))
    );
    for (const d of vehDocs) addId(deleteSets, 'documents', d.id);
    if (vehDocs.length > 0) {
      pushRow({
        category: 'vehicles',
        collection: 'documents',
        label: 'Vehicle Documents',
        totalCount: vehDocs.length,
        toDeleteIds: vehDocs.map((d) => d.id),
        toArchiveIds: [],
        keptIds: [],
        blockers: [],
        dependantCategories: [],
      });
    }

    const avail = dataset.fleetAvailability.filter(
      (a) =>
        (hasCat('vehicles') && (!asStr(a.data.vehicleId) || plannedVehiclesDeleted.has(asStr(a.data.vehicleId)))) ||
        (demoOnlyMode && isDemoRecord(a.id, a.data))
    );
    for (const a of avail) addId(deleteSets, 'fleetAvailability', a.id);
    if (avail.length > 0) {
      pushRow({
        category: 'vehicles',
        collection: 'fleetAvailability',
        label: 'Fleet Availability',
        totalCount: avail.length,
        toDeleteIds: avail.map((a) => a.id),
        toArchiveIds: [],
        keptIds: [],
        blockers: [],
        dependantCategories: [],
      });
    }

    const maps = dataset.driverVehicleMappings.filter(
      (m) =>
        (hasCat('vehicles') && plannedVehiclesDeleted.has(asStr(m.data.vehicleId))) ||
        (demoOnlyMode && isDemoRecord(m.id, m.data))
    );
    for (const m of maps) addId(deleteSets, 'driverVehicleMappings', m.id);
    if (maps.length > 0) {
      pushRow({
        category: 'vehicles',
        collection: 'driverVehicleMappings',
        label: 'Driver-Vehicle Mappings',
        totalCount: maps.length,
        toDeleteIds: maps.map((m) => m.id),
        toArchiveIds: [],
        keptIds: [],
        blockers: [],
        dependantCategories: [],
      });
    }
  }

  // 7. drivers (NEVER deletes vehicles or trips!)
  if (hasCat('drivers') || demoOnlyMode) {
    const scopeDrv = dataset.drivers.filter((d) => inScope('drivers', d));
    const del: string[] = [];
    const arch: string[] = [];
    const kept: string[] = [];
    const blockers: string[] = [];
    let billedBlocked = 0;
    let startedBlocked = 0;
    for (const d of scopeDrv) {
      const usedByBilled = dataset.trips.some(
        (t) => asStr(t.data.driverId) === d.id && (invRefs.tripIds.has(t.id) || isTripBilled(t.data))
      );
      const usedByStarted = dataset.trips.some(
        (t) => asStr(t.data.driverId) === d.id && !plannedTripsDeleted.has(t.id) && isTripStartedOrProtected(t.data)
      );
      if (usedByBilled) {
        arch.push(d.id);
        addId(archiveSets, 'drivers', d.id);
        billedBlocked++;
      } else if (usedByStarted) {
        kept.push(d.id);
        startedBlocked++;
      } else {
        del.push(d.id);
        plannedDriversDeleted.add(d.id);
        addId(deleteSets, 'drivers', d.id);
      }
    }
    if (billedBlocked > 0) blockers.push(`${billedBlocked} driver(s) referenced by billed trips — will be archived Inactive.`);
    if (startedBlocked > 0) blockers.push(`${startedBlocked} driver(s) assigned to active/started trips — kept untouched.`);
    pushRow({
      category: 'drivers',
      collection: 'drivers',
      label: 'Drivers',
      totalCount: scopeDrv.length,
      toDeleteIds: del,
      toArchiveIds: arch,
      keptIds: kept,
      blockers,
      dependantCategories: ['unbilledTrips'],
    });

    const drvDocs = dataset.documents.filter(
      (d) =>
        (hasCat('drivers') && asStr(d.data.entityType).toLowerCase() === 'driver' && plannedDriversDeleted.has(asStr(d.data.entityId))) ||
        (demoOnlyMode && asStr(d.data.entityType).toLowerCase() === 'driver' && isDemoRecord(d.id, d.data))
    );
    for (const d of drvDocs) addId(deleteSets, 'documents', d.id);
    if (drvDocs.length > 0) {
      pushRow({
        category: 'drivers',
        collection: 'documents',
        label: 'Driver Documents',
        totalCount: drvDocs.length,
        toDeleteIds: drvDocs.map((d) => d.id),
        toArchiveIds: [],
        keptIds: [],
        blockers: [],
        dependantCategories: [],
      });
    }

    const sessions = dataset.driverSessions.filter(
      (s) =>
        (hasCat('drivers') && plannedDriversDeleted.has(asStr(s.data.driverId))) ||
        (demoOnlyMode && isDemoRecord(s.id, s.data))
    );
    for (const s of sessions) addId(deleteSets, 'driverSessions', s.id);
    if (sessions.length > 0) {
      pushRow({
        category: 'drivers',
        collection: 'driverSessions',
        label: 'Driver Sessions',
        totalCount: sessions.length,
        toDeleteIds: sessions.map((s) => s.id),
        toArchiveIds: [],
        keptIds: [],
        blockers: [],
        dependantCategories: [],
      });
    }

    const dutyLogs = dataset.driverDutyLogs.filter(
      (s) =>
        (hasCat('drivers') && plannedDriversDeleted.has(asStr(s.data.driverId))) ||
        (demoOnlyMode && isDemoRecord(s.id, s.data))
    );
    for (const s of dutyLogs) addId(deleteSets, 'driverDutyLogs', s.id);
    if (dutyLogs.length > 0) {
      pushRow({
        category: 'drivers',
        collection: 'driverDutyLogs',
        label: 'Driver Duty Logs',
        totalCount: dutyLogs.length,
        toDeleteIds: dutyLogs.map((s) => s.id),
        toArchiveIds: [],
        keptIds: [],
        blockers: [],
        dependantCategories: [],
      });
    }
  }

  // 8. guards
  if (hasCat('guards') || demoOnlyMode) {
    const scopeGrd = dataset.guards.filter((g) => inScope('guards', g));
    const del: string[] = [];
    const arch: string[] = [];
    const kept: string[] = [];
    for (const g of scopeGrd) {
      const usedByBilled = dataset.trips.some(
        (t) => asStr(t.data.guardId) === g.id && (invRefs.tripIds.has(t.id) || isTripBilled(t.data))
      );
      const usedByStarted = dataset.trips.some(
        (t) => asStr(t.data.guardId) === g.id && !plannedTripsDeleted.has(t.id) && isTripStartedOrProtected(t.data)
      );
      if (usedByBilled) {
        arch.push(g.id);
        addId(archiveSets, 'guards', g.id);
      } else if (usedByStarted) {
        kept.push(g.id);
      } else {
        del.push(g.id);
        plannedGuardsDeleted.add(g.id);
        addId(deleteSets, 'guards', g.id);
      }
    }
    pushRow({
      category: 'guards',
      collection: 'guards',
      label: 'Guards',
      totalCount: scopeGrd.length,
      toDeleteIds: del,
      toArchiveIds: arch,
      keptIds: kept,
      blockers: [
        ...(arch.length > 0 ? [`${arch.length} guard(s) on billed trips — archived Inactive.`] : []),
        ...(kept.length > 0 ? [`${kept.length} guard(s) on started trips — kept.`] : []),
      ],
      dependantCategories: ['unbilledTrips'],
    });

    const grdDocs = dataset.documents.filter(
      (d) =>
        (hasCat('guards') && asStr(d.data.entityType).toLowerCase() === 'guard' && plannedGuardsDeleted.has(asStr(d.data.entityId))) ||
        (demoOnlyMode && asStr(d.data.entityType).toLowerCase() === 'guard' && isDemoRecord(d.id, d.data))
    );
    for (const d of grdDocs) addId(deleteSets, 'documents', d.id);
    if (grdDocs.length > 0) {
      pushRow({
        category: 'guards',
        collection: 'documents',
        label: 'Guard Documents',
        totalCount: grdDocs.length,
        toDeleteIds: grdDocs.map((d) => d.id),
        toArchiveIds: [],
        keptIds: [],
        blockers: [],
        dependantCategories: [],
      });
    }
  }

  // 9. vehicleTypes
  if (hasCat('vehicleTypes') || demoOnlyMode) {
    const scopeVt = dataset.vehicleTypes.filter((vt) => inScope('vehicleTypes', vt));
    const del: string[] = [];
    const kept: string[] = [];
    const blockers: string[] = [];
    let vehBlock = 0;
    let rcBlock = 0;
    for (const vt of scopeVt) {
      const usedByVeh = dataset.vehicles.some((v) => !plannedVehiclesDeleted.has(v.id) && asStr(v.data.vehicleTypeId) === vt.id);
      const usedByRc = dataset.rateCards.some((rc) => !plannedRateCardsDeleted.has(rc.id) && asStr(rc.data.vehicleTypeId) === vt.id);
      if (usedByVeh || usedByRc) {
        kept.push(vt.id);
        if (usedByVeh) {
          vehBlock++;
          suggestedDependants.add('vehicles');
        }
        if (usedByRc) {
          rcBlock++;
          suggestedDependants.add('rateCards');
        }
      } else {
        del.push(vt.id);
        plannedVehicleTypesDeleted.add(vt.id);
        addId(deleteSets, 'vehicleTypes', vt.id);
      }
    }
    if (vehBlock > 0) blockers.push(`${vehBlock} vehicle type(s) used by kept vehicles.`);
    if (rcBlock > 0) blockers.push(`${rcBlock} vehicle type(s) used by kept rate cards.`);
    pushRow({
      category: 'vehicleTypes',
      collection: 'vehicleTypes',
      label: 'Vehicle Types',
      totalCount: scopeVt.length,
      toDeleteIds: del,
      toArchiveIds: [],
      keptIds: kept,
      blockers,
      dependantCategories: ['vehicles', 'rateCards'],
    });
  }

  // 10. vendors & sub-vendors
  if (hasCat('vendors') || demoOnlyMode) {
    const scopeVnd = dataset.vendors.filter((v) => inScope('vendors', v));
    const del: string[] = [];
    const arch: string[] = [];
    const kept: string[] = [];
    const blockers: string[] = [];
    let invBlock = 0;
    let vehBlock = 0;
    let drvBlock = 0;
    let grdBlock = 0;
    let rcBlock = 0;
    for (const v of scopeVnd) {
      if (invRefs.vendorIds.has(v.id)) {
        arch.push(v.id);
        addId(archiveSets, 'vendors', v.id);
        invBlock++;
        continue;
      }
      const usedByVeh = dataset.vehicles.some((x) => !plannedVehiclesDeleted.has(x.id) && (asStr(x.data.vendorId) === v.id || asStr(x.data.subVendorId) === v.id));
      const usedByDrv = dataset.drivers.some((x) => !plannedDriversDeleted.has(x.id) && (asStr(x.data.vendorId) === v.id || asStr(x.data.subVendorId) === v.id));
      const usedByGrd = dataset.guards.some((x) => !plannedGuardsDeleted.has(x.id) && (asStr(x.data.vendorId) === v.id || asStr(x.data.subVendorId) === v.id));
      const usedByRc = dataset.rateCards.some((x) => !plannedRateCardsDeleted.has(x.id) && (asStr(x.data.vendorId) === v.id || asStr(x.data.partyId) === v.id));
      if (usedByVeh || usedByDrv || usedByGrd || usedByRc) {
        kept.push(v.id);
        if (usedByVeh) { vehBlock++; suggestedDependants.add('vehicles'); }
        if (usedByDrv) { drvBlock++; suggestedDependants.add('drivers'); }
        if (usedByGrd) { grdBlock++; suggestedDependants.add('guards'); }
        if (usedByRc) { rcBlock++; suggestedDependants.add('rateCards'); }
      } else {
        del.push(v.id);
        plannedVendorsDeleted.add(v.id);
        addId(deleteSets, 'vendors', v.id);
      }
    }
    if (invBlock > 0) blockers.push(`${invBlock} vendor(s) linked to invoices — archived Inactive instead.`);
    if (vehBlock > 0) blockers.push(`${vehBlock} vendor(s) own kept vehicles.`);
    if (drvBlock > 0) blockers.push(`${drvBlock} vendor(s) own kept drivers.`);
    if (grdBlock > 0) blockers.push(`${grdBlock} vendor(s) own kept guards.`);
    if (rcBlock > 0) blockers.push(`${rcBlock} vendor(s) linked to kept rate cards.`);
    pushRow({
      category: 'vendors',
      collection: 'vendors',
      label: 'Vendors & Sub-vendors',
      totalCount: scopeVnd.length,
      toDeleteIds: del,
      toArchiveIds: arch,
      keptIds: kept,
      blockers,
      dependantCategories: ['vehicles', 'drivers', 'guards', 'rateCards'],
    });
  }

  // 11. shifts
  if (hasCat('shifts') || demoOnlyMode) {
    const scopeSh = dataset.shifts.filter((s) => inScope('shifts', s));
    const del: string[] = [];
    const kept: string[] = [];
    const blockers: string[] = [];
    let empBlock = 0;
    let rosBlock = 0;
    let tripBlock = 0;
    for (const s of scopeSh) {
      const usedByEmp = dataset.employees.some((e) => !plannedEmployeesDeleted.has(e.id) && asStr(e.data.defaultShiftId) === s.id);
      const usedByRos = dataset.rosters.some((r) => !plannedRostersDeleted.has(r.id) && asStr(r.data.shiftId) === s.id);
      const usedByTrip = dataset.trips.some((t) => !plannedTripsDeleted.has(t.id) && asStr(t.data.shiftId) === s.id);
      if (usedByEmp || usedByRos || usedByTrip) {
        kept.push(s.id);
        if (usedByEmp) { empBlock++; suggestedDependants.add('employees'); }
        if (usedByRos) { rosBlock++; suggestedDependants.add('rosters'); }
        if (usedByTrip) { tripBlock++; suggestedDependants.add('unbilledTrips'); }
      } else {
        del.push(s.id);
        plannedShiftsDeleted.add(s.id);
        addId(deleteSets, 'shifts', s.id);
      }
    }
    if (empBlock > 0) blockers.push(`${empBlock} shift(s) referenced by kept employees.`);
    if (rosBlock > 0) blockers.push(`${rosBlock} shift(s) referenced by kept rosters.`);
    if (tripBlock > 0) blockers.push(`${tripBlock} shift(s) referenced by kept trips.`);
    pushRow({
      category: 'shifts',
      collection: 'shifts',
      label: 'Shifts',
      totalCount: scopeSh.length,
      toDeleteIds: del,
      toArchiveIds: [],
      keptIds: kept,
      blockers,
      dependantCategories: ['employees', 'rosters', 'unbilledTrips'],
    });
  }

  // 12. zones
  if (hasCat('zones') || demoOnlyMode) {
    const scopeZ = dataset.zones.filter((z) => inScope('zones', z));
    const del: string[] = [];
    const kept: string[] = [];
    const keptNames: string[] = [];
    const blockers: string[] = [];
    let empBlock = 0;
    let empRefCount = 0;
    let rosBlock = 0;
    let rcBlock = 0;
    let tripBlock = 0;
    for (const z of scopeZ) {
      const refEmps = dataset.employees.filter(
        (e) =>
          e.data.isDeleted !== true &&
          !plannedEmployeesDeleted.has(e.id) &&
          asStr(e.data.zoneId) === z.id
      );
      const usedByEmp = refEmps.length > 0;
      const usedByRos = dataset.rosters.some((r) => {
        if (r.data.isDeleted === true || plannedRostersDeleted.has(r.id)) return false;
        const routes = Array.isArray(r.data.routes) ? (r.data.routes as Array<Record<string, unknown>>) : [];
        return routes.some((rt) => asStrArr(rt.zoneIds).includes(z.id));
      });
      const usedByRc = dataset.rateCards.some((rc) => {
        if (rc.data.isDeleted === true || plannedRateCardsDeleted.has(rc.id)) return false;
        const slabs = Array.isArray(rc.data.slabs) ? (rc.data.slabs as Array<Record<string, unknown>>) : [];
        return slabs.some((sl) => asStr(sl.zoneId) === z.id);
      });
      const usedByTrip = dataset.trips.some((t) => {
        if (t.data.isDeleted === true || plannedTripsDeleted.has(t.id)) return false;
        return asStrArr(t.data.originalZoneIds).includes(z.id);
      });

      const hardBlocked = usedByRos || usedByRc || usedByTrip;
      if (hardBlocked || (usedByEmp && !unlinkEmployeesFromZones)) {
        kept.push(z.id);
        if (keptNames.length < 5) keptNames.push(asStr(z.data.name) || asStr(z.data.code) || z.id);
        if (usedByEmp) {
          empBlock++;
          empRefCount += refEmps.length;
          suggestedDependants.add('employees');
        }
        if (usedByRos) { rosBlock++; suggestedDependants.add('rosters'); }
        if (usedByRc) { rcBlock++; suggestedDependants.add('rateCards'); }
        if (usedByTrip) { tripBlock++; suggestedDependants.add('unbilledTrips'); }
      } else {
        if (usedByEmp && unlinkEmployeesFromZones) {
          for (const e of refEmps) unlinkEmployeeIdsForZones.add(e.id);
        }
        del.push(z.id);
        plannedZonesDeleted.add(z.id);
        addId(deleteSets, 'zones', z.id);
      }
    }
    if (empBlock > 0) blockers.push(`${empBlock} zone(s) referenced by ${empRefCount} active employee(s).`);
    if (rosBlock > 0) blockers.push(`${rosBlock} zone(s) referenced by kept rosters.`);
    if (rcBlock > 0) blockers.push(`${rcBlock} zone(s) referenced by kept rate cards.`);
    if (tripBlock > 0) blockers.push(`${tripBlock} zone(s) referenced by kept trips.`);
    if (keptNames.length > 0) {
      blockers.push(`Kept examples: ${keptNames.join(', ')}${kept.length > keptNames.length ? ` (+${kept.length - keptNames.length} more)` : ''}.`);
    }
    if (unlinkEmployeeIdsForZones.size > 0) {
      blockers.push(`Will clear zoneId on ${unlinkEmployeeIdsForZones.size} employee(s) without deleting them.`);
    }
    pushRow({
      category: 'zones',
      collection: 'zones',
      label: 'Zones & Pincode Mapping',
      totalCount: scopeZ.length,
      toDeleteIds: del,
      toArchiveIds: [],
      keptIds: kept,
      blockers,
      dependantCategories: ['employees', 'rosters', 'rateCards', 'unbilledTrips'],
    });
  }

  // 13. sites
  if (hasCat('sites') || demoOnlyMode) {
    const scopeS = dataset.sites.filter((s) => inScope('sites', s));
    const del: string[] = [];
    const kept: string[] = [];
    const blockers: string[] = [];
    let empBlock = 0;
    let shBlock = 0;
    let rosBlock = 0;
    let tripBlock = 0;
    let rcBlock = 0;
    for (const s of scopeS) {
      const usedByEmp = dataset.employees.some((e) => !plannedEmployeesDeleted.has(e.id) && asStr(e.data.siteId) === s.id);
      const usedBySh = dataset.shifts.some((sh) => !plannedShiftsDeleted.has(sh.id) && asStr(sh.data.siteId) === s.id);
      const usedByRos = dataset.rosters.some((r) => !plannedRostersDeleted.has(r.id) && asStr(r.data.siteId) === s.id);
      const usedByTrip = dataset.trips.some((t) => !plannedTripsDeleted.has(t.id) && asStr(t.data.siteId) === s.id);
      const usedByRc = dataset.rateCards.some((rc) => !plannedRateCardsDeleted.has(rc.id) && asStr(rc.data.siteId) === s.id);
      if (usedByEmp || usedBySh || usedByRos || usedByTrip || usedByRc) {
        kept.push(s.id);
        if (usedByEmp) { empBlock++; suggestedDependants.add('employees'); }
        if (usedBySh) { shBlock++; suggestedDependants.add('shifts'); }
        if (usedByRos) { rosBlock++; suggestedDependants.add('rosters'); }
        if (usedByTrip) { tripBlock++; suggestedDependants.add('unbilledTrips'); }
        if (usedByRc) { rcBlock++; suggestedDependants.add('rateCards'); }
      } else {
        del.push(s.id);
        plannedSitesDeleted.add(s.id);
        addId(deleteSets, 'sites', s.id);
      }
    }
    if (empBlock > 0) blockers.push(`${empBlock} site(s) referenced by kept employees.`);
    if (shBlock > 0) blockers.push(`${shBlock} site(s) referenced by kept shifts.`);
    if (rosBlock > 0) blockers.push(`${rosBlock} site(s) referenced by kept rosters.`);
    if (tripBlock > 0) blockers.push(`${tripBlock} site(s) referenced by kept trips.`);
    if (rcBlock > 0) blockers.push(`${rcBlock} site(s) referenced by kept rate cards.`);
    pushRow({
      category: 'sites',
      collection: 'sites',
      label: 'Sites',
      totalCount: scopeS.length,
      toDeleteIds: del,
      toArchiveIds: [],
      keptIds: kept,
      blockers,
      dependantCategories: ['employees', 'shifts', 'rosters', 'rateCards', 'unbilledTrips'],
    });
  }

  // 14. operationalLogs
  if (hasCat('operationalLogs') || demoOnlyMode) {
    const logCols: Array<{ key: keyof ResetDataset; label: string }> = [
      { key: 'messages', label: 'Messages' },
      { key: 'notifications', label: 'Notifications' },
      { key: 'trackPoints', label: 'GPS Tracking Points' },
      { key: 'alerts', label: 'Operational Alerts' },
      { key: 'freeCabEvents', label: 'Free Cab Events' },
    ];
    for (const lc of logCols) {
      const scopeDocs = dataset[lc.key].filter((d) => inScope('operationalLogs', d));
      for (const d of scopeDocs) addId(deleteSets, lc.key, d.id);
      if (scopeDocs.length > 0 || hasCat('operationalLogs')) {
        pushRow({
          category: 'operationalLogs',
          collection: lc.key,
          label: lc.label,
          totalCount: scopeDocs.length,
          toDeleteIds: scopeDocs.map((d) => d.id),
          toArchiveIds: [],
          keptIds: [],
          blockers: [],
          dependantCategories: [],
        });
      }
    }
  }

  // 15. clients (last, depends on everything scoped to a client)
  if (hasCat('clients') || demoOnlyMode) {
    const scopeCli = dataset.clients.filter((c) => inScope('clients', c));
    const del: string[] = [];
    const arch: string[] = [];
    const kept: string[] = [];
    const blockers: string[] = [];
    let invBlock = 0;
    let depBlock = 0;
    for (const c of scopeCli) {
      if (invRefs.clientIds.has(c.id)) {
        arch.push(c.id);
        addId(archiveSets, 'clients', c.id);
        invBlock++;
        continue;
      }
      const depCats: ResetCategoryKey[] = [];
      if (dataset.sites.some((x) => !plannedSitesDeleted.has(x.id) && asStr(x.data.clientId) === c.id)) depCats.push('sites');
      if (dataset.zones.some((x) => !plannedZonesDeleted.has(x.id) && asStr(x.data.clientId) === c.id)) depCats.push('zones');
      if (dataset.shifts.some((x) => !plannedShiftsDeleted.has(x.id) && asStr(x.data.clientId) === c.id)) depCats.push('shifts');
      if (dataset.employees.some((x) => !plannedEmployeesDeleted.has(x.id) && asStr(x.data.clientId) === c.id)) depCats.push('employees');
      if (dataset.rosters.some((x) => !plannedRostersDeleted.has(x.id) && asStr(x.data.clientId) === c.id)) depCats.push('rosters');
      if (dataset.rateCards.some((x) => !plannedRateCardsDeleted.has(x.id) && (asStr(x.data.clientId) === c.id || asStr(x.data.partyId) === c.id))) depCats.push('rateCards');
      if (dataset.trips.some((x) => !plannedTripsDeleted.has(x.id) && asStr(x.data.clientId) === c.id)) depCats.push('unbilledTrips');
      if (depCats.length > 0) {
        kept.push(c.id);
        depBlock++;
        for (const d of depCats) suggestedDependants.add(d);
      } else {
        del.push(c.id);
        addId(deleteSets, 'clients', c.id);
      }
    }
    if (invBlock > 0) blockers.push(`${invBlock} client(s) referenced by invoices — archived Inactive instead.`);
    if (depBlock > 0) blockers.push(`${depBlock} client(s) still have sites, zones, shifts, employees, rosters, rate cards, or trips.`);
    pushRow({
      category: 'clients',
      collection: 'clients',
      label: 'Clients',
      totalCount: scopeCli.length,
      toDeleteIds: del,
      toArchiveIds: arch,
      keptIds: kept,
      blockers,
      dependantCategories: ['sites', 'zones', 'shifts', 'employees', 'rosters', 'rateCards', 'unbilledTrips'],
    });
  }

  // Catch any orphaned demo documents (e.g. demo vendor docs) when demoData is selected
  if (demoOnlyMode) {
    const demoVendorDocs = dataset.documents.filter(
      (d) => asStr(d.data.entityType).toLowerCase().includes('vendor') && isDemoRecord(d.id, d.data)
    );
    for (const d of demoVendorDocs) addId(deleteSets, 'documents', d.id);
  }

  // Avoid archiving + deleting the same doc
  for (const [col, aSet] of Object.entries(archiveSets)) {
    const dSet = deleteSets[col];
    if (!dSet) continue;
    for (const id of aSet) dSet.delete(id);
  }

  const totalToDelete = rows.reduce((s, r) => s + r.toDeleteIds.length, 0);
  const totalToArchive = rows.reduce((s, r) => s + r.toArchiveIds.length, 0);
  const totalKept = rows.reduce((s, r) => s + r.keptIds.length, 0);
  const totalBlocked = rows.filter((r) => r.blockers.length > 0).length;

  // Never suggest already-selected categories
  for (const k of selectedKeys) {
    suggestedDependants.delete(k);
  }

  return {
    rows,
    totalToDelete,
    totalToArchive,
    totalKept,
    totalBlocked,
    hasBlockers: totalBlocked > 0,
    suggestedDependants: Array.from(suggestedDependants),
    deleteByCollection: mergeSetsToRecord(deleteSets),
    archiveByCollection: mergeSetsToRecord(archiveSets),
    unlinkEmployeeIdsForZones: Array.from(unlinkEmployeeIdsForZones),
    subcollectionsToSweep: {
      tripIdsForEvents: Array.from(tripIdsForEvents),
      archiveIdsForChunks: Array.from(archiveIdsForChunks),
    },
  };
}
