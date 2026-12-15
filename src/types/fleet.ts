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
  notes?: string;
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
