import type { AuditFields } from './auth';

export type RateCardType = 'CLIENT' | 'VENDOR' | 'SUB_VENDOR' | 'ATTACH_CAB';
export type RateCardStatus = 'Draft' | 'Active' | 'Expired';
export type RateTripType = 'PICKUP' | 'DROP' | 'BOTH';
export type RateShiftType = 'ALL' | 'DAY' | 'NIGHT';
export type TollMode = 'ACTUAL' | 'INCLUDED';
export type RatePricingMode = 'ZONE_FIXED' | 'DISTANCE_SLAB';
export type RateBillingModel = 'PER_TRIP_ZONE' | 'MONTHLY_FIXED_PACKAGE';

export interface MonthlyFixedPackageConfig {
  fee: number;
  minGuaranteedKm: number;
  minGuaranteedTrips: number;
  extraPerKm: number;
  extraPerTrip: number;
}

export type ClubbingRuleMode =
  | 'EACH_EMPLOYEE_ZONE'
  | 'HIGHEST_ZONE_ONCE'
  | 'FLAT_CLUBBED_ROUTE';

export interface RateClubbingRule {
  mode: ClubbingRuleMode;
  flatClubbedRate?: number;
  guardChargeOnlyIfBoarded?: boolean;
}

export interface RateSlabLine {
  id: string;
  zoneId: string;
  siteId?: string;
  vehicleTypeId: string;
  tripType: RateTripType;
  shiftType: RateShiftType;
  rate: number;
  escort: number;
  night: number;
  waitingFreeMin: number;
  waiting: number; // per 15 min after free minutes
  tollMode: TollMode;
  toll: number;
  minTripsGuarantee?: number;
}

export interface DistanceSlabLine {
  id: string;
  zoneId?: string;
  label: string;
  minKm: number;
  maxKm: number;
  vehicleTypeId?: string;
  rate: number;
  guardCharge?: number;
}

export type PenaltyRuleType =
  | 'NO_SHOW_DRIVER'
  | 'LATE_ARRIVAL'
  | 'VEHICLE_MISMATCH'
  | 'CUSTOM';

export type PenaltyCalcMode = 'AMOUNT' | 'PERCENTAGE';

export interface RatePenaltyRule {
  id: string;
  type: PenaltyRuleType;
  label: string;
  lateThresholdMin?: number;
  mode: PenaltyCalcMode;
  value: number;
}

export interface RateCardRecord extends AuditFields {
  id: string;
  seriesId?: string;
  name: string;
  type: RateCardType;
  partyId: string;
  parentVendorId: string | null;
  clientIds: string[];
  version: number;
  effectiveFrom: string;
  effectiveTo?: string;
  status: RateCardStatus | 'Archived' | 'active' | 'inactive';
  remarks?: string;
  billingModel?: RateBillingModel;
  monthlyPackage?: MonthlyFixedPackageConfig | null;
  pricingMode?: RatePricingMode;
  distanceSlabs?: DistanceSlabLine[];
  extraPerKm?: number;
  clubbingRule?: RateClubbingRule;
  guardBillingBasis?: 'PER_ROUTE' | 'PER_GUARD';
  slabs: RateSlabLine[];
  penalties?: RatePenaltyRule[];
}
