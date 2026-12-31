import type { AuditFields } from './auth';
import type { FuelType } from './masters';

export type VehicleStatus = 'Active' | 'Under Maintenance' | 'Inactive' | 'Blocked';

export type DriverStatus = 'Active' | 'Inactive' | 'Blocked' | 'Pending Compliance';

export type FleetComplianceStatus =
  | 'Compliant'
  | 'Pending Compliance'
  | 'Expired Docs'
  | 'Non-Compliant';

export type PoliceVerificationStatus = 'Pending' | 'Verified' | 'Expired' | 'Rejected';

export type BackgroundCheckStatus = 'Pending' | 'Verified' | 'Failed' | 'Not Initiated';

export type AvailabilityReason =
  | 'Maintenance'
  | 'Leave'
  | 'Breakdown'
  | 'Compliance Hold'
  | 'Training'
  | 'Other';

export const VEHICLE_MANDATORY_DOC_TYPES = [
  'RC',
  'Insurance',
  'Fitness',
  'PUC',
  'Permit',
] as const;

export const VEHICLE_OPTIONAL_DOC_TYPES = [
  'National Permit',
  'Road Tax',
  'GPS Certificate',
  'Fire Extinguisher & First Aid',
] as const;

export const VEHICLE_ALL_DOC_TYPES = [
  ...VEHICLE_MANDATORY_DOC_TYPES,
  ...VEHICLE_OPTIONAL_DOC_TYPES,
] as const;

export const DRIVER_MANDATORY_DOC_TYPES = [
  'Driving Licence',
  'Police Verification',
  'Medical Fitness',
] as const;

export const DRIVER_OPTIONAL_DOC_TYPES = [
  'Aadhaar KYC (Masked)',
  'Badge Certificate',
  'BGV Report',
  'Defensive Driving Certificate',
] as const;

export const DRIVER_ALL_DOC_TYPES = [
  ...DRIVER_MANDATORY_DOC_TYPES,
  ...DRIVER_OPTIONAL_DOC_TYPES,
] as const;

export interface PhoneLocationSnapshot {
  lat: number;
  lng: number;
  updatedAt: string;
  driverId?: string;
}

export type VehicleOwnershipType = 'OWN' | 'ATTACHED';

export interface VehicleRecord extends AuditFields {
  id: string;
  regNo: string;
  vehicleTypeId: string;
  make?: string;
  model?: string;
  year?: number | null;
  fuelType: FuelType;
  seatingCapacity: number;
  colour?: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  ownershipType?: VehicleOwnershipType;
  attachedOwnerName?: string;
  attachedOwnerPhone?: string;
  attachedOwnerPan?: string;
  attachedOwnerAddress?: string;
  gpsDeviceId?: string;
  status: VehicleStatus;
  assignedClientIds: string[];
  assignedZoneIds: string[];
  defaultDriverId: string | null;
  currentDutyDriverId: string | null;
  currentDutyDate: string | null;
  currentDutyCheckInAt: string | null;
  lastPhoneLocation?: PhoneLocationSnapshot | null;
  complianceStatus: FleetComplianceStatus;
  allocatable: boolean;
  manualCompliant?: boolean;
  notes?: string;
}

export function isAttachedCab(v?: Pick<VehicleRecord, 'ownershipType'> | null): boolean {
  return v?.ownershipType === 'ATTACHED';
}

export interface DriverPerformance {
  tripsDone: number;
  onTimePct: number | null;
  complaints: number;
  sosIncidents: number;
  rating: number;
}

export interface DriverRecord extends AuditFields {
  id: string;
  name: string;
  phone: string;
  alternatePhone?: string;
  email?: string;
  dob?: string;
  bloodGroup?: string;
  address?: string;
  photoUrl?: string | null;
  licenceNo: string;
  licenceType?: string;
  licenceExpiry: string;
  aadhaarLast4?: string;
  policeVerificationStatus: PoliceVerificationStatus;
  backgroundCheckStatus: BackgroundCheckStatus;
  badgeNumber?: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  status: DriverStatus;
  joiningDate?: string;
  defaultVehicleId: string | null;
  currentDutyVehicleId: string | null;
  currentDutyDate: string | null;
  complianceStatus: FleetComplianceStatus;
  allocatable: boolean;
  manualCompliant?: boolean;
  trackingConsentAt?: string | null;
  performance?: DriverPerformance;
  notes?: string;
}

export interface DriverVehicleMappingRecord extends AuditFields {
  id: string;
  vehicleId: string;
  regNo: string;
  driverId: string;
  driverName: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  mappingType: 'DEFAULT_ASSIGNMENT' | 'DAILY_DUTY_CHECKIN';
  dutyDate?: string | null;
  assignedFrom: string;
  assignedTo: string | null;
  isCurrent: boolean;
  locationSource?: 'DRIVER_PHONE' | 'GPS_DEVICE' | 'MANUAL';
  notes?: string;
}

export interface FleetAvailabilityRecord extends AuditFields {
  id: string;
  assetType: 'vehicle' | 'driver' | 'guard';
  assetId: string;
  assetLabel: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  startDate: string;
  endDate: string;
  reason: AvailabilityReason;
  notes?: string;
  status: 'Active' | 'Cancelled';
}

export interface FleetComplianceEvaluation {
  complianceStatus: FleetComplianceStatus;
  allocatable: boolean;
  blockingReasons: string[];
  expiredDocTypes: string[];
  expiringSoonDocTypes: string[];
  rejectedDocTypes: string[];
  verifiedMandatoryCount: number;
  requiredMandatoryCount: number;
  missingMandatoryTypes: string[];
}

export type DriverDutyStatus = 'ON_DUTY' | 'DUTY_COMPLETE' | 'OFF_DUTY';

export type DriverShiftSlot = 'first' | 'second';

export type LocationPunchEventType =
  | 'location_punch'
  | 'duty_started'
  | 'reported_at_hub'
  | 'duty_ended'
  | 'shift_concluded_14h';

export interface LocationPunchRecord extends AuditFields {
  id: string;
  vehicleId: string;
  vehicleRegNo: string;
  driverId: string;
  driverName: string;
  driverPhone?: string | null;
  driverSlot?: DriverShiftSlot;
  driverSlotLabel?: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  dutyId?: string | null;
  dutyDate: string;
  eventType: LocationPunchEventType;
  locationText: string;
  lat: number;
  lng: number;
  accuracyM?: number | null;
  speedKmph?: number | null;
  heading?: number | null;
  punchSource?: 'mobile-gps' | 'network-gps' | 'manual' | 'offline-sync';
  notes?: string | null;
  timestamp: string;
  timestampMs: number;
  offlineQueuedAt?: string | null;
}

export interface DriverDutyLogRecord extends AuditFields {
  id: string;
  driverId: string;
  driverName: string;
  driverPhone?: string | null;
  driverSlot?: DriverShiftSlot;
  driverSlotLabel?: string;
  vehicleId: string;
  vehicleRegNo: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  dutyDate: string;
  status: DriverDutyStatus;
  checkInAt: string;
  dutyCompletedAt?: string | null;
  checkOutAt?: string | null;
  totalDutyMinutes?: number | null;
  startOdometer?: number | null;
  startOdometerPhotoUrl?: string | null;
  endOdometer?: number | null;
  endOdometerPhotoUrl?: string | null;
  checkInLat?: number | null;
  checkInLng?: number | null;
  checkInLocationText?: string | null;
  checkOutLat?: number | null;
  checkOutLng?: number | null;
  checkOutLocationText?: string | null;
  concludedReason?: string | null;
  notes?: string | null;
}

export interface DeviceTokenRecord extends AuditFields {
  id: string;
  driverId: string;
  authUid: string;
  deviceId: string;
  deviceLabel?: string | null;
  fcmToken?: string | null;
  platform?: string | null;
  active: boolean;
  lastActiveAt: string;
}

export interface DriverSessionRecord {
  uid: string;
  driverId: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  email?: string | null;
  phone?: string | null;
  deviceId: string;
  active: boolean;
  updatedAt: unknown;
}

export type CabOperationalStatus =
  | 'OFF_DUTY'
  | 'FREE'
  | 'ALLOCATED'
  | 'ON_TRIP'
  | 'SOS'
  | 'NO_SIGNAL';

export type SupervisorDirective =
  | 'NONE'
  | 'STANDBY'
  | 'RETURN_TO_BASE'
  | 'RELEASE_OFF_DUTY';

export interface CabStatusRecord {
  id: string;
  vehicleId: string;
  regNo: string;
  vehicleTypeId: string;
  vehicleTypeName?: string | null;
  usableSeats?: number | null;
  status: CabOperationalStatus;
  driverId: string | null;
  driverName: string | null;
  driverPhone?: string | null;
  tripId: string | null;
  tripCode?: string | null;
  clientId?: string | null;
  clientIds?: string[];
  lat: number | null;
  lng: number | null;
  address?: string | null;
  nearestSiteId?: string | null;
  nearestSiteName?: string | null;
  nearestZoneId?: string | null;
  nearestZoneName?: string | null;
  freeSince: string | null;
  freeSinceMs?: number | null;
  lastUpdated: string;
  lastUpdatedMs: number;
  vendorId: string;
  subVendorId: string | null;
  dutyStartAt?: string | null;
  dutyDate?: string | null;
  dutyLogId?: string | null;
  lastTripId?: string | null;
  lastTripSummary?: string | null;
  supervisorDirective?: SupervisorDirective;
  supervisorDirectiveNote?: string | null;
  supervisorDirectiveAt?: string | null;
  supervisorDirectiveBy?: string | null;
  isSimulated?: boolean;
  isActive: boolean;
  isDeleted: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type FreeCabResolutionAction =
  | 'ALLOCATED'
  | 'ACKNOWLEDGED'
  | 'STANDBY'
  | 'RETURN_BASE'
  | 'RELEASED'
  | 'OFF_DUTY';

export interface FreeCabEventRecord extends AuditFields {
  id: string;
  vehicleId: string;
  regNo: string;
  vehicleTypeId: string;
  vehicleTypeName?: string | null;
  usableSeats?: number | null;
  driverId: string;
  driverName: string;
  driverPhone?: string | null;
  vendorId: string;
  subVendorId: string | null;
  clientIds?: string[];
  lat: number | null;
  lng: number | null;
  address: string;
  nearestSiteId?: string | null;
  nearestSiteName?: string | null;
  nearestZoneId?: string | null;
  nearestZoneName?: string | null;
  freeAt: string;
  freeAtMs: number;
  lastTripId?: string | null;
  lastTripSummary?: string | null;
  dutyDate?: string | null;
  dutyStartAt?: string | null;
  acknowledged: boolean;
  acknowledgedBy?: string | null;
  acknowledgedByName?: string | null;
  acknowledgedAt?: string | null;
  acknowledgedMs?: number | null;
  snoozedUntilMs?: number | null;
  allocatedTripId?: string | null;
  allocatedTripCode?: string | null;
  allocatedAt?: string | null;
  allocatedAtMs?: number | null;
  allocatedBy?: string | null;
  allocatedByName?: string | null;
  deadKm?: number | null;
  idleMinutes?: number | null;
  escalationLevel: number;
  escalatedAt?: string | null;
  resolutionAction?: FreeCabResolutionAction | null;
  supervisorDirective?: SupervisorDirective | null;
  supervisorDirectiveNote?: string | null;
  active: boolean;
  isSimulated?: boolean;
}

