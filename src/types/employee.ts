import type { AuditFields } from './auth';

export type EmployeeGender = 'Male' | 'Female' | 'Other';
export type EmployeeStatus = 'Active' | 'Inactive';
export type EmployeeSource = 'MANUAL' | 'BULK_UPLOAD' | 'MASTER_UPLOAD';

export interface EmployeeDataQuality {
  phoneMissing: boolean;
  addressMissing: boolean;
  zoneAutoCreated: boolean;
}

export interface EmployeeRecord extends AuditFields {
  id: string;
  employeeId: string;
  name: string;
  gender: EmployeeGender;
  phone: string;
  email?: string | null;
  clientId: string;
  department?: string | null;
  siteId: string;
  homeAddress: string;
  pincode?: string | null;
  lat?: number | null;
  lng?: number | null;
  zoneId: string;
  defaultShiftId: string;
  pickupPoint?: string | null;
  preferredDropPoint?: string | null;
  specialNeeds: boolean;
  escortRequired: boolean;
  preferredLanguage?: 'en' | 'hi';
  doNotMessage?: boolean;
  source?: EmployeeSource;
  importBatchId?: string | null;
  dataQuality?: EmployeeDataQuality;
  lastDirection?: 'PICKUP' | 'DROP' | null;
  lastShiftTime?: string | null;
  archived?: boolean;
  archivedAt?: string | null;
  archivedReason?: string | null;
  status: EmployeeStatus;
}

export interface EmployeeInput {
  employeeId: string;
  name: string;
  gender: EmployeeGender;
  phone?: string;
  email?: string;
  clientId: string;
  department?: string;
  siteId: string;
  homeAddress?: string;
  pincode?: string;
  lat?: number | null;
  lng?: number | null;
  zoneId: string;
  defaultShiftId?: string;
  pickupPoint?: string;
  preferredDropPoint?: string;
  specialNeeds: boolean;
  escortRequired: boolean;
  preferredLanguage?: 'en' | 'hi';
  doNotMessage?: boolean;
  source?: EmployeeSource;
  importBatchId?: string | null;
  dataQuality?: EmployeeDataQuality;
  lastDirection?: 'PICKUP' | 'DROP' | null;
  lastShiftTime?: string | null;
  archived?: boolean;
  archivedAt?: string | null;
  archivedReason?: string | null;
  status: EmployeeStatus;
}

export interface EmployeeBulkRowValidation {
  rowIndex: number;
  rawRow: Record<string, unknown>;
  employeeId: string;
  name: string;
  gender: EmployeeGender;
  phone: string;
  email: string;
  clientId: string;
  clientCode: string;
  department: string;
  siteId: string;
  siteName: string;
  homeAddress: string;
  pincode: string;
  lat: number | null;
  lng: number | null;
  zoneId: string;
  zoneMissing: boolean;
  defaultShiftId: string;
  shiftName: string;
  pickupPoint: string;
  preferredDropPoint: string;
  specialNeeds: boolean;
  escortRequired: boolean;
  status: EmployeeStatus;
  isUpdate: boolean;
  errors: string[];
  warnings: string[];
}
