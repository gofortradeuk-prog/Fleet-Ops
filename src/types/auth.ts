import type { Timestamp } from 'firebase/firestore';
import type { DefaultCityCode } from '../lib/locationDefaults';

export type UserRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'SUPERVISOR_DISPATCHER'
  | 'ROSTER_PLANNER'
  | 'BILLING_MANAGER'
  | 'COMPLIANCE_MANAGER'
  | 'CLIENT_VIEWER'
  | 'VENDOR_ADMIN'
  | 'VENDOR_STAFF'
  | 'SUB_VENDOR_ADMIN'
  | 'SUB_VENDOR_STAFF';

export type OrgType = 'platform' | 'client' | 'vendor' | 'subvendor';

export type AppModule =
  | 'dashboard'
  | 'clients'
  | 'sitesZones'
  | 'vendors'
  | 'subVendors'
  | 'rateCards'
  | 'vehicles'
  | 'drivers'
  | 'guards'
  | 'compliance'
  | 'employees'
  | 'roster'
  | 'trips'
  | 'controlDesk'
  | 'taxi'
  | 'messaging'
  | 'billing'
  | 'reports'
  | 'users'
  | 'settings';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';

export type ModulePermissions = Record<PermissionAction, boolean>;
export type PermissionsMatrix = Record<AppModule, ModulePermissions>;

export interface AuditFields {
  isActive: boolean;
  isDeleted: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp | Date | null;
  updatedAt: Timestamp | Date | null;
}

export interface UserRecord extends AuditFields {
  uid: string | null;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  orgType: OrgType;
  orgId: string;
  orgName: string;
  parentVendorId: string | null;
  assignedClientIds?: string[];
  assignedVendorIds?: string[];
  permissions: PermissionsMatrix;
  status: 'active' | 'inactive';
  photoUrl?: string | null;
  lastLoginAt?: Timestamp | Date | null;
}

export interface ClientContactPerson {
  name: string;
  email: string;
  phone: string;
  designation?: string;
}

export interface ClientRecord extends AuditFields {
  id: string;
  name: string;
  code: string;
  gst?: string;
  pan?: string;
  address?: string;
  contactPersons?: ClientContactPerson[];
  billingCycle?: string;
  paymentTerms?: string;
  paymentTermsDays?: number;
  invoicePrefix?: string;
  logoUrl?: string;
  city?: DefaultCityCode | null;
  status: 'active' | 'inactive';
}

export interface VendorRecord extends AuditFields {
  id: string;
  legalName: string;
  tradeName?: string;
  code: string;
  parentVendorId: string | null;
  level: 'vendor' | 'subvendor';
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  gst?: string;
  pan?: string;
  bank?: {
    accountHolder?: string;
    accountName?: string;
    accountNumber?: string;
    ifsc?: string;
    bankName?: string;
  };
  tdsApplicable?: boolean;
  tdsPct?: number;
  gstApplicable?: boolean;
  gstPct?: number;
  paymentTerms?: string;
  clientIds?: string[];
  zoneIds?: string[];
  siteIds?: string[];
  clientAssignments?: Array<{
    clientId: string;
    zoneIds: string[];
    siteIds: string[];
  }>;
  status:
    | 'Draft'
    | 'Pending Compliance'
    | 'Active'
    | 'Suspended'
    | 'Blacklisted'
    | 'active'
    | 'inactive';
}

export interface NotificationRecord extends AuditFields {
  id: string;
  userId: string;
  type: string;
  eventType?: string;
  title?: string;
  message: string;
  read: boolean;
  link?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditLogRecord extends AuditFields {
  id: string;
  userId: string;
  action: string;
  entity: string;
  entityId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  timestamp: Timestamp | Date | null;
}
