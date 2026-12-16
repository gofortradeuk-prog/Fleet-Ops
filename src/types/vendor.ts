import type { AuditFields } from './auth';

export type VendorLifecycleStatus =
  | 'Draft'
  | 'Pending Compliance'
  | 'Active'
  | 'Suspended'
  | 'Blacklisted';

export interface VendorBankDetails {
  accountHolder?: string;
  accountNumber?: string;
  ifsc?: string;
  bankName?: string;
}

export interface VendorClientAssignment {
  clientId: string;
  zoneIds: string[];
  siteIds: string[];
}

export type ComplianceDocWorkflowStatus =
  | 'Uploaded'
  | 'Under Review'
  | 'Approved'
  | 'Rejected'
  | 'Expired'
  | 'Pending'
  | 'Verified';

export interface VendorDocumentRecord extends AuditFields {
  id: string;
  entityType: 'vendor' | 'subvendor' | 'vehicle' | 'driver' | 'guard';
  entityId: string;
  entityLabel?: string;
  ownerVendorId: string;
  parentVendorId: string | null;
  docTypeId?: string | null;
  docType: string;
  docNumber?: string;
  issueDate?: string;
  expiryDate?: string;
  fileUrl: string;
  fileName?: string;
  mimeType?: string;
  fileSizeBytes?: number;
  storagePath?: string;
  status: ComplianceDocWorkflowStatus;
  reviewedBy?: string;
  reviewedAt?: string | null;
  rejectReason?: string;
  version: number;
}

export interface VendorScorecard {
  vendorId: string;
  tripCount: number;
  completedTrips: number;
  onTimePct: number | null;
  cancellations: number;
  noShows: number;
  complaints: number;
  compliancePct: number;
  verifiedDocsCount: number;
  requiredDocsCount: number;
  fleetCount: number;
  driverCount: number;
  subVendorCount: number;
  taxiDenialsDelaysCount?: number;
  repeatOffenderVehiclesCount?: number;
  overallRating: number;
}

export const VENDOR_REQUIRED_DOC_TYPES = [
  'Agreement',
  'GST Certificate',
  'PAN Card',
  'Cancelled Cheque',
  'Insurance',
] as const;
