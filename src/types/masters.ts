import type { AuditFields } from './auth';

export interface SiteSecurityRules {
  escortMandatoryNight: boolean;
  femaleLastDropGuard: boolean;
  otpBoardingRequired: boolean;
  geofenceRadiusMeters: number;
  notes?: string;
}

export interface SiteRecord extends AuditFields {
  id: string;
  clientId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  zoneId: string;
  shiftIds: string[];
  rules: SiteSecurityRules;
  status: 'active' | 'inactive';
}

export interface DistanceBand {
  minKm: number;
  maxKm: number;
}

export type ZonePricingModel = 'SITE_TO_ZONE' | 'ZONE_TO_ZONE';

export interface ZoneRecord extends AuditFields {
  id: string;
  clientId: string;
  city?: string;
  name: string;
  code: string;
  description?: string;
  pincodes: string[];
  areas: string[];
  distanceBand: DistanceBand;
  pricingModel: ZonePricingModel;
  guardMandatory?: boolean;
  autoCreated?: boolean;
  importBatchId?: string | null;
  status: 'active' | 'inactive';
}

export type ShiftTripType = 'PICKUP' | 'DROP' | 'BOTH';

export interface ShiftRecord extends AuditFields {
  id: string;
  clientId: string;
  name: string;
  loginTime: string;
  logoutTime: string;
  tripType: ShiftTripType;
  nightFlag: boolean;
  days: string[];
  bufferMinutes: number;
  autoCreated?: boolean;
  importBatchId?: string | null;
  status: 'active' | 'inactive';
}

export type FuelType = 'PETROL' | 'DIESEL' | 'CNG' | 'EV' | 'HYBRID';

export interface VehicleTypeRecord extends AuditFields {
  id: string;
  code: string;
  name: string;
  totalSeats: number;
  usableSeats: number;
  fuelType: FuelType;
  ac: boolean;
  status: 'active' | 'inactive';
}
