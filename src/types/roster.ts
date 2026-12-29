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
  timeBandWidthMin?: number;
  adjacentZoneMaxKm: number;
  useGoogleDistanceMatrix: boolean;
  allowVehicleUpsizing: boolean;
  requireTripClosureApproval?: boolean;
  enableTripOtp?: boolean;
  driverAcceptTimeoutMin?: number;
  enableDriverPhoneOtp?: boolean;
  emergencyContactPhones?: string[];
  trackingLeadMinBeforeStart?: number;
  gpsUpdateIntervalSec?: number;
  gpsUpdateDistanceM?: number;
  geofenceRadiusM?: number;
  trackRetentionDays?: number;
  lateStartAlertMin?: number;
  noSignalAlertMin?: number;
  routeDeviationMaxM?: number;
  overspeedLimitKmph?: number;
  longStopAlertMin?: number;
  etaBufferAlertMin?: number;
  kmVarianceThresholdPct?: number;
  alertRepeatIntervalSec?: number;
  escalationMin?: number;
  idleThresholdMin?: number;
  maxDutyHours?: number;
  snoozeDurationMin?: number;
  defaultSoundVolumePct?: number;
  allowDutyCompleteOnlyWhenAllDropped?: boolean;
  billDeadKmPerRateCard?: boolean;
  taxiAutoApproveLimit?: number;
  taxiDisputeWindowDays?: number;
  repeatDenialDelayAlertCount?: number;
  defaultTripPayableByReason?: Record<string, 'NOT_PAYABLE' | 'PAYABLE' | 'PARTIAL'>;
  billClientUsingTaxiVehicleType?: boolean;
  deductTaxiFromParentVendorToo?: boolean;
  deductTaxiBeforeGst?: boolean;
  notifyEmployeesOnTaxiDeploy?: boolean;
  messagingCountryCode?: string;
  hindiScript?: 'roman' | 'devanagari';
  includeDriverPhoneInEmpMsg?: boolean;
  includeEmpPhoneInDriverMsg?: boolean;
  arrivalAlertMin?: number;
  arrivalAlertDistanceM?: number;
  delayBufferMin?: number;
  pickupReminderLeadMin?: number;
  autoPrepareOnPublish?: boolean;
  autoPrepareOnDriverChange?: boolean;
  autoPrepareOnTaxiDeploy?: boolean;
  autoPrepareOnCancel?: boolean;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  guardRules?: GuardRulesConfig;
  cabBillingRules?: CabBillingRulesConfig;
  vendorAllocations: VendorAllocationRule[];
}

export interface CabBillingRulesConfig {
  gpsExceptionBillingPolicy: 'BLOCK_UNTIL_APPROVED' | 'BILL_BUT_FLAG';
  driverNoShowRule: 'NO_BILL' | 'PENALTY';
  driverNoShowPenaltyAmount: number;
  employeeNoShowBillable: boolean;
  cancelledAfterDispatchCharge: number;
  requirePublishedRosterForBilling: boolean;
  requireDriverEventsForBilling: boolean;
}

export const DEFAULT_CAB_BILLING_RULES: CabBillingRulesConfig = {
  gpsExceptionBillingPolicy: 'BLOCK_UNTIL_APPROVED',
  driverNoShowRule: 'NO_BILL',
  driverNoShowPenaltyAmount: 500,
  employeeNoShowBillable: true,
  cancelledAfterDispatchCharge: 250,
  requirePublishedRosterForBilling: true,
  requireDriverEventsForBilling: true,
};

export type RosterConfigInput = Omit<
  RosterConfigRecord,
  'id' | 'isActive' | 'isDeleted' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
>;

export interface RosterExclusion {
  employeeDocId: string;
  employeeId: string;
  reason: RosterExclusionReason;
}

export type RosterShiftMode = 'SINGLE' | 'MULTI';

export interface UploadedRosterRow {
  employeeDocId: string;
  employeeId: string;
  shiftId?: string;
  shiftTime?: string;
  direction?: RosterDirection;
  guardRequired?: boolean;
  zoneId?: string;
  zoneName?: string;
  address?: string;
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
  detourOriginKm?: number | null;
  distanceMethod?: 'GOOGLE_MATRIX' | 'HAVERSINE_ROAD' | 'MISSING_COORDS';
  escortRequired: boolean;
  specialNeeds: boolean;
  boardingStatus?: 'Pending' | 'Boarded' | 'Dropped' | 'No-show' | 'Cancelled';
  dropped?: boolean;
  droppedAt?: string | null;
  actualTime?: string | null;
  delayMin?: number | null;
  otp?: string | null;
  otpVerified?: boolean;
  boardingRemark?: string | null;
  waitingStartedAt?: string | null;
  callAttemptCount?: number;
  lastCalledAt?: string | null;
  noShowPhotoUrl?: string | null;
  geofenceRadiusM?: number;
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
  bandId?: string;
  shiftTime?: string;
  shiftId?: string;
  guard?: RouteGuardInfo;
}

export interface RosterTimeBand {
  bandId: string;
  referenceTime: string; // HH:mm (earliest for LOGIN, latest for LOGOUT)
  shiftId: string;
  employeeCount: number;
  locked?: boolean;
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
  shiftMode?: RosterShiftMode | null;
  bands?: RosterTimeBand[];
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
  | 'Planned'
  | 'Vendor Assigned'
  | 'Sub-vendor Assigned'
  | 'Vehicle & Driver Assigned'
  | 'Dispatched'
  | 'In Progress'
  | 'Taxi Deployed'
  | 'Completed'
  | 'Cancelled'
  | 'No-show'
  | 'Scheduled'
  | 'Vendor Pending'
  | 'Driver Assigned';

export type TripDispatchStatus =
  | 'PENDING_VENDOR'
  | 'PENDING_ALLOCATION'
  | 'PUSHED_TO_DRIVER'
  | 'ACTIVE'
  | 'COMPLETED';

export type TripBillingStatus = 'Pending' | 'Billable' | 'Billed' | 'Disputed' | 'Rate Missing';

export type TripClosureStatus = 'Open' | 'Pending Approval' | 'Approved' | 'Rejected';

export type TripDisputeStatus = 'None' | 'Open' | 'Under Review' | 'Resolved';

export type DriverAppLiveStatus =
  | 'OFFLINE'
  | 'ON_DUTY'
  | 'EN_ROUTE'
  | 'AT_STOP'
  | 'IN_PROGRESS'
  | 'COMPLETED';

export interface TripStatusHistoryEntry {
  status: TripStatus;
  timestamp: string;
  userId: string;
  userName?: string;
  remark?: string | null;
}

export interface TripTaxiDeployment {
  isExternalTaxi: boolean;
  taxiDeploymentId?: string | null;
  supplierId?: string | null;
  supplierName?: string;
  cabRegNo?: string;
  driverName?: string;
  driverPhone?: string;
  vehicleTypeId?: string | null;
  vehicleTypeName?: string | null;
  reason?: string | null;
  delayMinutes?: number | null;
  fixedAmount?: number | null;
  deductionAmount?: number | null;
  deductionId?: string | null;
  originalTripPayableMode?: 'NOT_PAYABLE' | 'PAYABLE' | 'PARTIAL';
  originalTripPayableAmount?: number | null;
  shareToken?: string | null;
  trackingUrl?: string | null;
  evidenceUrl?: string | null;
  deployedAt?: string | null;
  deployedBy?: string | null;
  gpsExempt?: boolean;
  notes?: string;
}

export interface TripClosureDetails {
  actualKm: number;
  actualDurationMin: number;
  tollAmount: number;
  parkingAmount: number;
  waitingMinutes: number;
  penaltyAmount: number;
  penaltyReason?: string | null;
  closureNotes?: string | null;
  submittedBy?: string | null;
  submittedAt?: string | null;
  closureStatus: TripClosureStatus;
  approvedBy?: string | null;
  approvedAt?: string | null;
  rejectionReason?: string | null;
}

export interface TripRateSnapshot {
  lockedAt: string;
  lockedBy: string;
  zoneId: string;
  clientRateCardId?: string | null;
  vendorRateCardId?: string | null;
  subVendorRateCardId?: string | null;
  clientBaseRate: number;
  clientGuardAmount: number;
  clientNightAmount: number;
  clientWaitingAmount: number;
  clientTollAmount: number;
  clientParkingAmount: number;
  clientPenaltyAmount: number;
  clientTotalBillable: number;
  vendorBaseRate: number;
  vendorGuardAmount: number;
  vendorNightAmount: number;
  vendorWaitingAmount: number;
  vendorTollAmount: number;
  vendorParkingAmount: number;
  vendorPenaltyAmount: number;
  vendorTotalPayable: number;
  subVendorBaseRate: number;
  subVendorGuardAmount: number;
  subVendorNightAmount: number;
  subVendorWaitingAmount: number;
  subVendorTollAmount: number;
  subVendorParkingAmount: number;
  subVendorPenaltyAmount: number;
  subVendorTotalPayable: number;
  deadKm?: number;
  deadKmBilled?: boolean;
  clientDeadKmAmount?: number;
  vendorDeadKmAmount?: number;
  subVendorDeadKmAmount?: number;
  servedByTaxi?: boolean;
  annexureNote?: string | null;
  taxiVehicleTypeUsed?: string | null;
  vendorPayableNote?: string | null;
  clubbingModeUsed?: 'EACH_EMPLOYEE_ZONE' | 'HIGHEST_ZONE_ONCE' | 'FLAT_CLUBBED_ROUTE' | null;
  clientMargin?: number;
  vendorMargin?: number;
  clientRateMissing?: boolean;
  vendorRateMissing?: boolean;
  subVendorRateMissing?: boolean;
  ratingMissingReason?: string | null;
  clientGuardChargeOnlyIfBoarded?: boolean;
  vendorGuardChargeOnlyIfBoarded?: boolean;
  subVendorGuardChargeOnlyIfBoarded?: boolean;
}

export interface TripDisputeComment {
  id: string;
  authorUid: string;
  authorName: string;
  orgType: 'platform' | 'client' | 'vendor' | 'subvendor';
  message: string;
  createdAt: string;
}

export interface TripDriverLiveLocation {
  lat: number;
  lng: number;
  speedKmph?: number;
  heading?: number;
  updatedAt: string;
}

export interface TripDriverEvent {
  id: string;
  type: string;
  label: string;
  timestamp: string;
  lat?: number;
  lng?: number;
  note?: string;
}

export interface DriverChecklistState {
  vehicleClean: boolean;
  acWorking: boolean;
  gpsOn: boolean;
  docsCarried: boolean;
  completedAt: string;
}

export interface TripSubEventRecord {
  id: string;
  tripId: string;
  driverId: string;
  type:
    | 'ACCEPT_TRIP'
    | 'REJECT_TRIP'
    | 'START_TRIP'
    | 'GUARD_BOARDED'
    | 'GUARD_NOT_BOARDED'
    | 'ARRIVED_STOP'
    | 'BOARDED_STOP'
    | 'NO_SHOW_STOP'
    | 'REACHED_DROP'
    | 'COMPLETE_TRIP'
    | 'SOS'
    | 'ISSUE_REPORT'
    | 'GPS_PING';
  label: string;
  stopSequence?: number | null;
  employeeDocId?: string | null;
  employeeName?: string | null;
  lat?: number | null;
  lng?: number | null;
  note?: string | null;
  photoUrl?: string | null;
  actorUid: string;
  timestamp: string;
  createdAt?: unknown;
}

export interface TripRecord extends AuditFields {
  id: string;
  rosterId: string;
  routeId: string;
  routeCode?: string;
  source?: 'ROSTER' | 'MANUAL' | 'EXCEL';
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
  taxiDetails?: TripTaxiDeployment | null;
  startedAt?: string | null;
  startedBy?: string | null;
  completedAt?: string | null;
  actualStartTime?: string | null;
  actualEndTime?: string | null;
  isClubbed?: boolean;
  clubGroupId?: string | null;
  originalZoneIds?: string[];
  stops: RosterStop[];
  employeeIds: string[];
  totalKm?: number;
  totalDurationMin?: number;
  actualKm?: number | null;
  actualDurationMin?: number | null;
  seatsUsed?: number;
  status: TripStatus;
  dispatchStatus?: TripDispatchStatus;
  statusHistory?: TripStatusHistoryEntry[];
  remarks?: string | null;
  otpEnabled?: boolean;
  closure?: TripClosureDetails | null;
  billingStatus?: TripBillingStatus;
  ratingMissingReason?: string | null;
  billedClientInvoiceId?: string | null;
  billedVendorInvoiceId?: string | null;
  billedSubVendorInvoiceId?: string | null;
  rateLocked?: boolean;
  rateLockedAt?: string | null;
  rateLockedBy?: string | null;
  rateSnapshot?: TripRateSnapshot | null;
  disputed?: boolean;
  disputeStatus?: TripDisputeStatus;
  disputeComments?: TripDisputeComment[];
  driverAppStatus?: DriverAppLiveStatus;
  liveLocation?: TripDriverLiveLocation | null;
  driverEvents?: TripDriverEvent[];
  driverAcceptedAt?: string | null;
  driverRejectedAt?: string | null;
  driverRejectedReason?: string | null;
  driverAcceptDeadlineAt?: string | null;
  startOdometer?: number | null;
  endOdometer?: number | null;
  startOdometerPhotoUrl?: string | null;
  endOdometerPhotoUrl?: string | null;
  tollReceiptPhotoUrl?: string | null;
  driverChecklist?: DriverChecklistState | null;
  onTime?: boolean;
  noShow?: boolean;
  cancelled?: boolean;
  controlledEditReason?: string | null;
  gpsKm?: number | null;
  gpsStatus?: 'PENDING' | 'AVAILABLE' | 'PARTIAL' | 'GPS_NOT_AVAILABLE';
  kmVariancePct?: number | null;
  kmVarianceFlagged?: boolean;
  gpsApprovalRequired?: boolean;
  gpsApprovalReason?: string | null;
  geofenceSuggestions?: TripGeofenceSuggestion[];
  activeShareToken?: string | null;
  deadKm?: number | null;
  idleMinutesBeforeStart?: number | null;
  supervisorAckAt?: string | null;
  supervisorAllocAt?: string | null;
  supervisorAllocatedBy?: string | null;
  freeCabEventId?: string | null;
  originalVehicleId?: string | null;
  originalVehicleRegNo?: string | null;
  originalDriverId?: string | null;
  originalDriverName?: string | null;
  originalVendorId?: string | null;
  originalSubVendorId?: string | null;
  reassignedToTaxiAt?: string | null;
  gpsExempt?: boolean;
  originalTripPayableMode?: 'NOT_PAYABLE' | 'PAYABLE' | 'PARTIAL' | null;
  originalTripPayableAmount?: number | null;
  billingOverride?: TripBillingOverride | null;
}

export interface TripBillingOverride {
  gpsManualApproved?: boolean;
  unauthorizedDecision?: 'APPROVED' | 'REJECTED' | 'PENDING';
  cancelledAfterDispatch?: boolean;
  cancellationCharge?: number | null;
  penaltyResolution?: 'TAXI_DEDUCTION' | 'NO_SHOW_PENALTY' | null;
  reason?: string | null;
  actorUid?: string | null;
  actorName?: string | null;
  timestamp?: string | null;
}

export interface TripGeofenceSuggestion {
  id: string;
  kind: 'ARRIVED_STOP' | 'REACHED_OFFICE';
  stopSequence?: number | null;
  employeeName?: string | null;
  label: string;
  detectedAt: string;
  lat: number;
  lng: number;
  distanceM: number;
  confirmed?: boolean;
  dismissed?: boolean;
}

export type LiveCabMarkerStatus =
  | 'On time'
  | 'Delayed'
  | 'Not started'
  | 'SOS'
  | 'No signal';

export interface LiveLocationRecord {
  id: string;
  vehicleId: string;
  vehicleRegNo: string;
  tripId: string;
  routeCode?: string | null;
  driverId: string;
  driverName: string;
  clientId: string;
  siteId: string;
  shiftId: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  lat: number;
  lng: number;
  speedKmph: number;
  heading: number;
  accuracyM: number;
  batteryPct?: number | null;
  timestamp: string;
  updatedAtEpochMs: number;
  status: LiveCabMarkerStatus;
  activeTrip: boolean;
  nextStopLabel?: string | null;
  etaMin?: number | null;
  delayMin?: number | null;
  updatedBy: string;
  updatedAt: unknown;
}

export interface TrackPointSample {
  lat: number;
  lng: number;
  speedKmph: number;
  heading: number;
  accuracyM: number;
  batteryPct?: number | null;
  timestamp: string;
  epochMs: number;
}

export interface TrackPointChunkRecord extends AuditFields {
  id: string;
  tripId: string;
  vehicleId: string;
  driverId: string;
  clientId: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  seq: number;
  startTime: string;
  endTime: string;
  pointCount: number;
  expiresAtMs: number;
  points: TrackPointSample[];
}

export interface TrackingLinkRecord extends AuditFields {
  id: string;
  token: string;
  tripId: string;
  routeCode?: string | null;
  clientId: string;
  siteName: string;
  direction: RosterDirection;
  driverId?: string | null;
  vehicleRegNo: string;
  driverFirstName: string;
  status: LiveCabMarkerStatus | string;
  lat: number | null;
  lng: number | null;
  speedKmph?: number | null;
  heading?: number | null;
  nextStopArea?: string | null;
  etaMin?: number | null;
  expiresAt: string;
  expiresAtMs: number;
  active: boolean;
}

export interface DistanceMatrixEntry {
  km: number;
  min: number;
}

export type DistanceMatrixLookup = Record<string, DistanceMatrixEntry>;
