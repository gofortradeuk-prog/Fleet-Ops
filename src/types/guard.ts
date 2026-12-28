import type { AuditFields } from './auth';
import type { FleetComplianceStatus } from './fleet';

export type GuardSuppliedBy = 'Company' | 'Vendor' | 'Sub-vendor' | 'Client';
export type GuardGender = 'Male' | 'Female' | 'Other';
export type GuardStatus = 'Active' | 'Inactive';
export type GuardMode = 'MANUAL' | 'AUTO';
export type GuardBillingMode = 'PER_ROUTE' | 'PER_GUARD';

export type RouteGuardStatus =
  | 'Not Required'
  | 'Required'
  | 'Assigned'
  | 'Boarded'
  | 'Not Boarded'
  | 'Absent';

export type RouteGuardAssignmentMode =
  | 'NONE'
  | 'TICKED'
  | 'NAMED_GUARD'
  | 'VENDOR_TO_ASSIGN';

export const GUARD_MANDATORY_DOC_TYPES = [
  'ID Proof',
  'Police Verification',
  'Security Licence',
] as const;

export const GUARD_OPTIONAL_DOC_TYPES = [
  'Photo',
  'Medical Fitness',
  'Training Certificate',
] as const;

export const GUARD_ALL_DOC_TYPES = [
  ...GUARD_MANDATORY_DOC_TYPES,
  ...GUARD_OPTIONAL_DOC_TYPES,
] as const;

export interface GuardRecord extends AuditFields {
  id: string;
  name: string;
  phone: string;
  gender: GuardGender;
  photoUrl?: string | null;
  idProofType?: string;
  idProofNumber?: string;
  suppliedBy: GuardSuppliedBy;
  supplierId: string;
  supplierName?: string;
  parentVendorId: string | null;
  assignedClientIds: string[];
  status: GuardStatus;
  complianceStatus: FleetComplianceStatus;
  allocatable: boolean;
  notes?: string;
}

export interface GuardRulesConfig {
  guardMode: GuardMode;
  showGuardAdvisory: boolean;
  nightStartTime: string;
  nightEndTime: string;
  femaleNightWindowEnabled: boolean;
  mandateAllRoutesOnNightShift: boolean;
  mandateShiftIds: string[];
  guardOccupiesSeat: boolean;
  chargeableByDefault: boolean;
  chargeOnlyIfBoarded: boolean;
  blockTripStartWithoutGuard: boolean;
  guardBillingMode: GuardBillingMode;
}

export const DEFAULT_GUARD_RULES: GuardRulesConfig = {
  guardMode: 'MANUAL',
  showGuardAdvisory: true,
  nightStartTime: '20:00',
  nightEndTime: '06:00',
  femaleNightWindowEnabled: true,
  mandateAllRoutesOnNightShift: false,
  mandateShiftIds: [],
  guardOccupiesSeat: true,
  chargeableByDefault: true,
  chargeOnlyIfBoarded: false,
  blockTripStartWithoutGuard: false,
  guardBillingMode: 'PER_ROUTE',
};

export interface RouteGuardInfo {
  required: boolean;
  source?: 'MANUAL_TICK' | 'AUTO' | null;
  autoRequiredReason?: string | null;
  advisoryReason?: string | null;
  assignmentMode: RouteGuardAssignmentMode;
  guardId: string | null;
  guardName: string | null;
  guardPhone: string | null;
  suppliedBy: GuardSuppliedBy | null;
  supplierId?: string | null;
  pickupPoint: string;
  pickupTime: string;
  status: RouteGuardStatus;
  boarded: boolean;
  boardedAt?: string | null;
  notBoardedReason?: string | null;
  chargeable: boolean;
  tickedBy?: string | null;
  tickedAt?: string | null;
  remark?: string | null;
  supervisorOverride?: boolean;
  supervisorOverrideReason?: string | null;
  supervisorOverrideBy?: string | null;
  supervisorOverrideAt?: string | null;
  replacedFromGuardId?: string | null;
  replacedReason?: string | null;
}

export interface RosterGuardSummary {
  guardRoutesCount: number;
  guardsRequiredCount: number;
  guardsAssignedCount: number;
  guardsAvailableCount: number;
  shortfallCount: number;
  estClientCharge: number;
  estVendorCharge: number;
  estSubVendorCharge: number;
}

export interface AlertRecord extends AuditFields {
  id: string;
  clientId?: string | null;
  vendorId?: string | null;
  subVendorId?: string | null;
  tripId?: string | null;
  rosterId?: string | null;
  category: string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  message: string;
  status: 'Open' | 'Acknowledged' | 'Resolved';
  resolvedBy?: string | null;
  resolvedAt?: string | null;
}
