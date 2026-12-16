import type { AuditFields } from './auth';

export type TaxiReasonCode =
  | 'CAB_DENIED'
  | 'DRIVER_DENIED'
  | 'DRIVER_LATE_PICKUP'
  | 'DRIVER_LATE_DROP'
  | 'BREAKDOWN_VEHICLE_ISSUE'
  | 'DRIVER_NO_SHOW'
  | 'OTHER';

export type OriginalTripPayableMode = 'NOT_PAYABLE' | 'PAYABLE' | 'PARTIAL';

export type CabDeductionStatus =
  | 'Pending Approval'
  | 'Approved'
  | 'Disputed'
  | 'Waived'
  | 'Applied';

export interface TaxiSupplierRecord extends AuditFields {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email?: string | null;
  defaultBaseRate?: number | null;
  notes?: string | null;
  status: 'active' | 'inactive';
}

export interface TaxiDeploymentRecord extends AuditFields {
  id: string;
  tripIds: string[];
  primaryTripId: string;
  routeCodes: string[];
  date: string;
  billingMonth: string; // YYYY-MM
  clientId: string;
  siteId: string;
  shiftId: string;
  reason: TaxiReasonCode;
  reasonLabel: string;
  delayMinutes?: number | null;
  originalVehicleId: string | null;
  originalVehicleRegNo: string | null;
  originalDriverId: string | null;
  originalDriverName: string | null;
  originalVendorId: string | null;
  originalSubVendorId: string | null;
  ownerPartyId: string; // subVendorId if sub-vendor owns cab, else vendorId
  ownerPartyLevel: 'vendor' | 'subvendor' | 'platform';
  parentVendorId: string | null;
  employeeNames: string[];
  employeeCount: number;
  supplierId: string;
  supplierName: string;
  taxiRegNo: string;
  taxiDriverName: string;
  taxiDriverPhone: string;
  taxiVehicleTypeId: string;
  taxiVehicleTypeName: string;
  taxiAmount: number;
  deductionAmount: number;
  deductionDiffRemark?: string | null;
  remarks: string;
  evidenceUrl?: string | null;
  evidenceFileName?: string | null;
  originalTripPayableMode: OriginalTripPayableMode;
  originalTripPayableAmount?: number | null;
  deductionId?: string | null;
  trackingToken?: string | null;
  trackingUrl?: string | null;
  deployedBy: string;
  deployedByName: string;
  deployedAt: string;
  triggerAlertId?: string | null;
}

export interface CabDeductionDispute {
  raisedBy: string;
  raisedByName: string;
  raisedAt: string;
  reason: string;
  evidenceUrl?: string | null;
  resolution?: 'UPHOLD' | 'REDUCE' | 'WAIVE' | null;
  resolvedBy?: string | null;
  resolvedByName?: string | null;
  resolvedAt?: string | null;
  resolutionRemark?: string | null;
  previousAmount?: number | null;
  updatedAmount?: number | null;
}

export interface CabDeductionRecord extends AuditFields {
  id: string;
  deploymentId: string;
  tripIds: string[];
  primaryTripId: string;
  routeCodes: string[];
  date: string;
  billingMonth: string; // YYYY-MM
  clientId: string;
  vehicleId: string | null;
  vehicleRegNo: string | null;
  driverId: string | null;
  driverName: string | null;
  vendorId: string | null;
  subVendorId: string | null;
  ownerPartyId: string;
  ownerPartyLevel: 'vendor' | 'subvendor' | 'platform';
  parentVendorId: string | null;
  supplierId: string;
  supplierName: string;
  taxiRegNo: string;
  reason: TaxiReasonCode;
  reasonLabel: string;
  taxiCost: number;
  amount: number;
  originalDeductionAmount: number;
  remarks: string;
  deductionDiffRemark?: string | null;
  evidenceUrl?: string | null;
  status: CabDeductionStatus;
  autoApproved: boolean;
  approvedBy?: string | null;
  approvedByName?: string | null;
  approvedAt?: string | null;
  appliedInvoiceId?: string | null;
  appliedAt?: string | null;
  dispute?: CabDeductionDispute | null;
}

export interface RepeatOffenceEntry {
  entityType: 'VEHICLE' | 'DRIVER';
  entityId: string;
  label: string;
  vendorId: string | null;
  subVendorId: string | null;
  count: number;
  flagged: boolean;
  reasons: string[];
}

export interface CabStatementTripLine {
  tripId: string;
  date: string;
  routeCode: string;
  clientId: string;
  vehicleRegNo: string;
  driverName: string;
  status: string;
  servedByTaxi: boolean;
  payableMode: OriginalTripPayableMode | 'NORMAL';
  payableNote: string;
  grossAmount: number;
}

export interface CabStatementDeductionLine {
  deductionId: string;
  deploymentId: string;
  date: string;
  routeCodes: string[];
  vehicleRegNo: string;
  taxiRegNo: string;
  reasonLabel: string;
  remarks: string;
  status: CabDeductionStatus;
  amount: number;
}

export interface CabStatementSummary {
  billingMonth: string;
  partyId: string;
  partyName: string;
  partyLevel: 'vendor' | 'subvendor' | 'platform';
  gstPct: number;
  tdsPct: number;
  deductBeforeGst: boolean;
  tripLines: CabStatementTripLine[];
  deductionLines: CabStatementDeductionLine[];
  grossTripPayable: number;
  approvedDeductionsTotal: number;
  gstAmount: number;
  tdsAmount: number;
  netPayable: number;
  taxiReplacedTripsCount: number;
  notPayableTripsCount: number;
}
