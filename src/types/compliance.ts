import type { AuditFields } from './auth';
import type { VendorDocumentRecord } from './vendor';

export type ComplianceDocEntityCategory = 'vehicle' | 'driver' | 'vendor' | 'guard';
export type ComplianceAssetEntityType = 'vehicle' | 'driver' | 'vendor' | 'subvendor' | 'guard';

export type ComplianceStatusLabel = 'Compliant' | 'Expiring Soon' | 'Non-Compliant';

export interface ComplianceDocTypeRecord extends AuditFields {
  id: string;
  entityType: ComplianceDocEntityCategory;
  code: string;
  name: string;
  mandatory: boolean;
  hasExpiry: boolean;
  applicableClientIds: string[]; // empty array = applies to all clients
  reminderDays: number[]; // default [30, 15, 7]
  status: 'active' | 'inactive';
}

export interface ComplianceDocTypeSeed {
  id: string;
  entityType: ComplianceDocEntityCategory;
  code: string;
  name: string;
  mandatory: boolean;
  hasExpiry: boolean;
  reminderDays: number[];
}

export const STANDARD_COMPLIANCE_DOC_TYPES: ComplianceDocTypeSeed[] = [
  // Vehicle Documents
  {
    id: 'cdt_veh_rc',
    entityType: 'vehicle',
    code: 'VEH_RC',
    name: 'RC',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_insurance',
    entityType: 'vehicle',
    code: 'VEH_INSURANCE',
    name: 'Insurance',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_fitness',
    entityType: 'vehicle',
    code: 'VEH_FITNESS',
    name: 'Fitness certificate',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_permit',
    entityType: 'vehicle',
    code: 'VEH_PERMIT',
    name: 'Permit',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_puc',
    entityType: 'vehicle',
    code: 'VEH_PUC',
    name: 'PUC',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_road_tax',
    entityType: 'vehicle',
    code: 'VEH_ROAD_TAX',
    name: 'Road Tax',
    mandatory: false,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_commercial_permit',
    entityType: 'vehicle',
    code: 'VEH_COMMERCIAL_PERMIT',
    name: 'Commercial/Taxi permit',
    mandatory: false,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_gps_panic',
    entityType: 'vehicle',
    code: 'VEH_GPS_PANIC',
    name: 'GPS/Panic button certificate',
    mandatory: false,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_photo_front',
    entityType: 'vehicle',
    code: 'VEH_PHOTO_FRONT',
    name: 'Vehicle photo - Front',
    mandatory: false,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_photo_back',
    entityType: 'vehicle',
    code: 'VEH_PHOTO_BACK',
    name: 'Vehicle photo - Back',
    mandatory: false,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_photo_left',
    entityType: 'vehicle',
    code: 'VEH_PHOTO_LEFT',
    name: 'Vehicle photo - Left',
    mandatory: false,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_photo_right',
    entityType: 'vehicle',
    code: 'VEH_PHOTO_RIGHT',
    name: 'Vehicle photo - Right',
    mandatory: false,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_veh_photo_interior',
    entityType: 'vehicle',
    code: 'VEH_PHOTO_INTERIOR',
    name: 'Vehicle photo - Interior',
    mandatory: false,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },

  // Driver Documents
  {
    id: 'cdt_drv_dl',
    entityType: 'driver',
    code: 'DRV_DL',
    name: 'Driving Licence',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_drv_badge',
    entityType: 'driver',
    code: 'DRV_BADGE',
    name: 'Badge',
    mandatory: false,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_drv_police',
    entityType: 'driver',
    code: 'DRV_POLICE',
    name: 'Police Verification',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_drv_aadhaar',
    entityType: 'driver',
    code: 'DRV_AADHAAR_ID',
    name: 'Aadhaar/ID proof',
    mandatory: true,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_drv_photo',
    entityType: 'driver',
    code: 'DRV_PHOTO',
    name: 'Photo',
    mandatory: false,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_drv_medical',
    entityType: 'driver',
    code: 'DRV_MEDICAL',
    name: 'Medical fitness',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_drv_training',
    entityType: 'driver',
    code: 'DRV_TRAINING',
    name: 'Training/POSH/Defensive driving certificate',
    mandatory: false,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_drv_bgv',
    entityType: 'driver',
    code: 'DRV_BGV',
    name: 'Background verification report',
    mandatory: false,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },

  // Vendor & Sub-vendor Documents
  {
    id: 'cdt_vnd_agreement',
    entityType: 'vendor',
    code: 'VND_AGREEMENT',
    name: 'Agreement',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_vnd_gst',
    entityType: 'vendor',
    code: 'VND_GST',
    name: 'GST',
    mandatory: true,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_vnd_pan',
    entityType: 'vendor',
    code: 'VND_PAN',
    name: 'PAN',
    mandatory: true,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_vnd_cheque',
    entityType: 'vendor',
    code: 'VND_CHEQUE',
    name: 'Cancelled cheque',
    mandatory: true,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_vnd_insurance',
    entityType: 'vendor',
    code: 'VND_INSURANCE',
    name: 'Insurance',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },

  // Guard Documents
  {
    id: 'cdt_grd_id_proof',
    entityType: 'guard',
    code: 'GRD_ID_PROOF',
    name: 'ID Proof',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_grd_police',
    entityType: 'guard',
    code: 'GRD_POLICE',
    name: 'Police Verification',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_grd_sec_licence',
    entityType: 'guard',
    code: 'GRD_SECURITY_LICENCE',
    name: 'Security Licence',
    mandatory: true,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_grd_photo',
    entityType: 'guard',
    code: 'GRD_PHOTO',
    name: 'Photo',
    mandatory: false,
    hasExpiry: false,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_grd_medical',
    entityType: 'guard',
    code: 'GRD_MEDICAL',
    name: 'Medical Fitness',
    mandatory: false,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
  {
    id: 'cdt_grd_training',
    entityType: 'guard',
    code: 'GRD_TRAINING',
    name: 'Training Certificate',
    mandatory: false,
    hasExpiry: true,
    reminderDays: [30, 15, 7],
  },
];

export interface EntityComplianceReport {
  entityType: ComplianceAssetEntityType;
  entityId: string;
  entityLabel: string;
  subLabel?: string;
  ownerVendorId: string;
  ownerVendorName: string;
  parentVendorId: string | null;
  applicableClientIds: string[];
  computedStatus: ComplianceStatusLabel;
  mandatoryTotal: number;
  mandatoryApproved: number;
  missingMandatory: string[];
  unapprovedMandatory: string[];
  expiredDocs: VendorDocumentRecord[];
  expiringIn7: VendorDocumentRecord[];
  expiringIn15: VendorDocumentRecord[];
  expiringIn30: VendorDocumentRecord[];
  pendingReviewDocs: VendorDocumentRecord[];
  rejectedDocs: VendorDocumentRecord[];
  latestDocsByKey: Record<string, VendorDocumentRecord>;
  allocatable: boolean;
}

export interface VendorComplianceBreakdown {
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  level: 'vendor' | 'subvendor';
  totalEntities: number;
  compliantCount: number;
  expiringSoonCount: number;
  nonCompliantCount: number;
  expiredDocsCount: number;
  expiring30Count: number;
  pendingReviewCount: number;
  rejectedCount: number;
}

export interface DailyComplianceCheckSummary {
  ranAt: string;
  expiredMarkedCount: number;
  entitiesUpdatedCount: number;
  notificationsCreated: number;
  expiring7Count: number;
  expiring15Count: number;
  expiring30Count: number;
  expiredCount: number;
}
