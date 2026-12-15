import type { AuditFields } from './auth';
import type { EmployeeGender } from './employee';
import type { GuardRulesConfig, RosterGuardSummary, RouteGuardInfo } from './guard';

export type RosterStatus =
  | 'Draft'
  | 'Routes Generated'
  | 'Cabs Allocated'
  | 'Published'
  | 'Completed';

export type RosterDirection = 'PICKUP' | 'DROP';

export type RosterEmployeeSource = 'MASTER' | 'EXCEL' | 'MIXED';

export type RosterExclusionReason = 'Leave' | 'WFH';

export type RouteAllocationStatus = 'Allocated' | 'Vendor to assign' | 'Unallocated';

export type RecurrenceFrequency = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';

export interface VendorAllocationRule {
  vendorId: string;
  zoneIds: string[];
  siteIds: string[];
  sharePct: number;
  priority: number;
}

export interface RosterConfigRecord extends AuditFields {
  id: string;
  clientId: string;
  maxSeatsPerVehicle: number;
  maxRouteDurationMin: number;
  maxDetourMin: number;
  maxDetourKm: number;
  maxEmployeesPerRoute: number;
  pickupWindowMinBeforeShift: number;
  maxWaitMinAtPickup: number;
  avgCitySpeedKmph: number;
  femaleNotFirstPickupNight: boolean;
  femaleNotLastDropNight: boolean;
  escortMandatoryNight: boolean;
  allowSingleFemaleNight: boolean;
  clubbingMaxShiftGapMin: number;
  adjacentZoneMaxKm: number;
  useGoogleDistanceMatrix: boolean;
  allowVehicleUpsizing: boolean;
  guardRules?: GuardRulesConfig;
  vendorAllocations: VendorAllocationRule[];
}

export type RosterConfigInput = Omit<
  RosterConfigRecord,
  'id' | 'isActive' | 'isDeleted' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
>;

export interface RosterExclusion {
  employeeDocId: string;
  employeeId: string;
  reason: RosterExclusionReason;
}

export interface UploadedRosterRow {
  employeeDocId: string;
  employeeId: string;
  shiftId?: string;
  direction?: RosterDirection;
  guardRequired?: boolean;
}

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  weekdays?: string[];
  dayOfMonth?: number;
  endDate?: string;
}

export interface RosterStop {
  sequence: number;
  employeeDocId: string;
  employeeId: string;
  employeeName: string;
  gender: EmployeeGender;
  phone: string;
  address: string;
  zoneId: string;
  zoneName: string;
  lat: number | null;
  lng: number | null;
  plannedTime: string;
  distanceFromPrevKm: number;
  travelMinFromPrev: number;
  detourKm: number;
  detourMin: number;
  directKmToSite: number;
  directMinToSite: number;
  escortRequired: boolean;
  specialNeeds: boolean;
}

export interface RosterRoute {
  id: string;
  code: string;
  zoneIds: string[];
  primaryZoneId: string;
  vehicleTypeId: string;
  vehicleTypeName: string;
  usableSeats: number;
  stops: RosterStop[];
  totalKm: number;
  totalDurationMin: number;
  seatsUsed: number;
  escortNeeded: boolean;
  nightShift: boolean;
  safetyWarnings: string[];
  locked: boolean;
  vendorId: string | null;
  subVendorId: string | null;
  vehicleId: string | null;
  vehicleRegNo: string | null;
  driverId: string | null;
  driverName: string | null;
  driverPhone: string | null;
  allocationStatus: RouteAllocationStatus;
  isClubbed: boolean;
  clubGroupId: string | null;
  originalZoneIds: string[];
  guard?: RouteGuardInfo;
}

export interface RosterClubHistoryEntry {
  id: string;
  timestamp: string;
  actorUid: string;
  action: 'AUTO_CLUB' | 'MANUAL_CLUB' | 'ACCEPT_SELECTED' | 'UNDO';
  summary: string;
  routeCountBefore: number;
  routeCountAfter: number;
  seatUtilBeforePct: number;
  seatUtilAfterPct: number;
  totalKmBefore: number;
  totalKmAfter: number;
  guardsBefore?: number;
  guardsAfter?: number;
  clubbedRouteIds: string[];
  snapshotRoutes?: RosterRoute[];
}

export interface RosterShortfallSummary {
  unassignedEmployeeIds: string[];
  totalShortfall: number;
  suggestions: string[];
}

export interface RosterRecord extends AuditFields {
  id: string;
  clientId: string;
  siteId: string;
  shiftId: string;
  date: string;
  direction: RosterDirection;
  title?: string | null;
  status: RosterStatus;
  recurrenceGroupId?: string | null;
  recurrenceRule?: RecurrenceRule | null;
  employeeSource: RosterEmployeeSource;
  manualEmployeeIds: string[];
  removedEmployeeIds: string[];
  excludedEmployees: RosterExclusion[];
  uploadedRosterRows: UploadedRosterRow[];
  routes: RosterRoute[];
  assignedVendorIds: string[];
  clubHistory: RosterClubHistoryEntry[];
  shortfallSummary?: RosterShortfallSummary | null;
  guardSummary?: RosterGuardSummary | null;
  publishedAt?: string | null;
  publishedBy?: string | null;
  controlledEditCount?: number;
  lastControlledEditReason?: string | null;
  lastControlledEditAt?: string | null;
  lastControlledEditBy?: string | null;
}

export interface EmployeeTravelDelta {
  employeeDocId: string;
  employeeId: string;
  employeeName: string;
  beforeMin: number;
  afterMin: number;
  deltaMin: number;
}

export interface ClubCandidate {
  id: string;
  routeIds: string[];
  routeCodes: string[];
  zoneIds: string[];
  zoneNames: string[];
  totalEmployees: number;
  targetVehicleTypeId: string;
  targetVehicleTypeName: string;
  targetUsableSeats: number;
  upsized: boolean;
  kmBefore: number;
  kmAfter: number;
  extraKm: number;
  minBefore: number;
  minAfter: number;
  extraMin: number;
  seatUtilBeforePct: number;
  seatUtilAfterPct: number;
  employeeDeltas: EmployeeTravelDelta[];
  guardsRequiredBefore?: number;
  guardsRequiredAfter?: number;
  guardsReleased?: number;
  violations: string[];
  score: number;
  mergedRoutePreview: RosterRoute;
}

export interface FleetGapRow {
  vehicleTypeId: string;
  vehicleTypeName: string;
  usableSeats: number;
  requiredCount: number;
  allocatedCount: number;
  availableFleetCount: number;
  shortfallCount: number;
}

export interface FleetGapSummary {
  rows: FleetGapRow[];
  totalRequired: number;
  totalAllocated: number;
  totalAvailable: number;
  totalShortfall: number;
  unallocatedRouteIds: string[];
  unassignedEmployeeNames: string[];
  suggestions: string[];
}

export type TripStatus =
  | 'Scheduled'
  | 'Vendor Pending'
  | 'Driver Assigned'
  | 'In Progress'
  | 'Completed'
  | 'Cancelled';

export type TripDispatchStatus =
  | 'PENDING_VENDOR'
  | 'PENDING_ALLOCATION'
  | 'PUSHED_TO_DRIVER'
  | 'ACTIVE'
  | 'COMPLETED';

export interface TripRecord extends AuditFields {
  id: string;
  rosterId: string;
  routeId: string;
  routeCode?: string;
  clientId: string;
  siteId: string;
  shiftId: string;
  date: string;
  direction: RosterDirection;
  shiftTime?: string;
  nightShift?: boolean;
  vehicleTypeId: string;
  vehicleTypeName?: string;
  vendorId: string | null;
  subVendorId: string | null;
  vehicleId: string | null;
  vehicleRegNo: string | null;
  driverId: string | null;
  driverName: string | null;
  driverPhone: string | null;
  escortNeeded?: boolean;
  escortVerified?: boolean;
  guardId?: string | null;
  guard?: RouteGuardInfo | null;
  startedAt?: string | null;
  startedBy?: string | null;
  completedAt?: string | null;
  actualStartTime?: string | null;
  isClubbed?: boolean;
  clubGroupId?: string | null;
  originalZoneIds?: string[];
  stops: RosterStop[];
  employeeIds: string[];
  totalKm?: number;
  totalDurationMin?: number;
  seatsUsed?: number;
  status: TripStatus;
  dispatchStatus?: TripDispatchStatus;
  onTime?: boolean;
  noShow?: boolean;
  cancelled?: boolean;
  controlledEditReason?: string | null;
}

export interface DistanceMatrixEntry {
  km: number;
  min: number;
}

export type DistanceMatrixLookup = Record<string, DistanceMatrixEntry>;
