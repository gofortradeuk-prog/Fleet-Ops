import { resolveOfficialTripBillingKm } from './detourDistance';
import { hasOnlyExpiredRateCard, resolvePartyTripRateWithClubbing } from './rateResolver';
import { buildTripRateSnapshot } from '../services/trips.service';
import type {
  AgeingBucket,
  CompanyBillingSettings,
  GstSupplyType,
  InvoiceAnnexureTripItem,
  InvoiceCabAnnexureGroup,
  InvoiceGroupedLine,
  InvoiceManualAdjustmentInput,
  InvoiceStatus,
  InvoiceType,
  PartyRateEvaluation,
  TripThreeWayRatingResult,
} from '../types/billing';
import type { GuardRulesConfig } from '../types/guard';
import type { ShiftRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type { RateCardRecord } from '../types/rateCard';
import type { RosterConfigRecord, TripRecord } from '../types/roster';
import type { CabDeductionRecord } from '../types/taxi';

export const DEFAULT_COMPANY_BILLING_SETTINGS: Omit<
  CompanyBillingSettings,
  'isActive' | 'isDeleted' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
> = {
  id: 'company',
  legalName: 'FleetOps Mobility Services Pvt. Ltd.',
  tradeName: 'FleetOps Mobility',
  address: 'PLACEHOLDER — Update registered office address (Connaught Place, New Delhi, Delhi 110001) before billing',
  stateName: 'Delhi',
  stateCode: '07',
  gstin: '07AAACF0000A1Z0',
  pan: 'AAACF0000A',
  email: 'billing@fleetops.in',
  phone: '+91 11 0000 0000',
  logoUrl: null,
  bankName: 'HDFC Bank (Placeholder)',
  accountHolder: 'FleetOps Mobility Services Pvt. Ltd.',
  accountNumber: '00000000000000',
  ifsc: 'HDFC0000000',
  branchName: 'New Delhi (Placeholder)',
  defaultClientPrefix: 'INV',
  defaultVendorPrefix: 'VND',
  defaultSubVendorPrefix: 'SVND',
  defaultGstPct: 5,
  defaultPaymentTermsDays: 30,
  defaultTermsAndConditions:
    '1. Payment due as per agreed credit terms.\n2. All disputes must be raised within 7 days of invoice receipt.\n3. Interest @ 18% p.a. may apply on overdue invoices.',
};

export function formatInr(amount: number, includeDecimals = true): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: includeDecimals ? 2 : 0,
    maximumFractionDigits: includeDecimals ? 2 : 0,
  }).format(safe);
}

export function getIndianFinancialYear(dateIso: string): string {
  const clean = (dateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const year = Number(clean.slice(0, 4)) || new Date().getFullYear();
  const month = Number(clean.slice(5, 7)) || new Date().getMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

export function addDaysIso(dateIso: string, days: number): string {
  const base = new Date(`${dateIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return dateIso;
  base.setUTCDate(base.getUTCDate() + Math.max(0, Math.round(days)));
  return base.toISOString().slice(0, 10);
}

export function getBillingMonthEndIso(billingMonth: string): string {
  const [yStr, mStr] = billingMonth.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  const lastDay = new Date(Date.UTC(y, m, 0));
  return lastDay.toISOString().slice(0, 10);
}

export function extractGstinStateCode(gstin?: string | null): string | null {
  if (!gstin) return null;
  const clean = gstin.trim().toUpperCase();
  if (/^\d{2}[A-Z0-9]{13}$/.test(clean)) {
    return clean.slice(0, 2);
  }
  if (/^\d{2}$/.test(clean)) return clean;
  return null;
}

export function isValidBillingMonth(value?: string | null): boolean {
  if (!value) return false;
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value.trim());
}

export function isTripGuardEligibleForCharge(
  trip: TripRecord,
  chargeOnlyIfBoarded: boolean = false
): boolean {
  const required = Boolean(trip.guard?.required || trip.escortNeeded);
  if (!required) return false;
  if (trip.guard && trip.guard.chargeable === false) return false;
  if (!chargeOnlyIfBoarded) return true;
  return Boolean(trip.guard?.boarded || trip.escortVerified);
}

export interface CompanyProfileValidationResult {
  complete: boolean;
  missingFields: string[];
  isDefaultPlaceholder: boolean;
}

export function validateCompanyBillingProfile(
  settings?: CompanyBillingSettings | null
): CompanyProfileValidationResult {
  const missing: string[] = [];
  if (!settings) {
    return {
      complete: false,
      missingFields: ['Company GST & Bank Profile not configured'],
      isDefaultPlaceholder: true,
    };
  }

  const isDefaultPlaceholder =
    settings.createdBy === 'system' && !settings.updatedAt;

  if (!settings.legalName?.trim()) missing.push('Legal Entity Name');
  if (!settings.address?.trim()) missing.push('Registered Address');

  const gstin = (settings.gstin || '').trim().toUpperCase();
  if (!gstin) {
    missing.push('GSTIN');
  } else if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
    missing.push('Valid 15-char GSTIN');
  }

  const pan = (settings.pan || '').trim().toUpperCase();
  if (!pan) {
    missing.push('PAN');
  } else if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
    missing.push('Valid 10-char PAN');
  }

  const stateCode = (
    extractGstinStateCode(gstin) ||
    (settings.stateCode || '').trim()
  ).padStart(2, '0');
  if (!/^\d{2}$/.test(stateCode) || stateCode === '00') {
    missing.push('2-digit State Code');
  }

  if (!settings.bankName?.trim()) missing.push('Bank Name');
  if (!settings.accountHolder?.trim()) missing.push('Account Holder Name');
  if (!settings.accountNumber?.trim()) missing.push('Bank Account Number');

  const ifsc = (settings.ifsc || '').trim().toUpperCase();
  if (!ifsc) {
    missing.push('IFSC Code');
  } else if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
    missing.push('Valid 11-char IFSC Code');
  }

  if (isDefaultPlaceholder && missing.length === 0) {
    missing.push('Confirm & Save Company GST & Bank Profile (currently using default placeholder)');
  }

  return {
    complete: missing.length === 0,
    missingFields: missing,
    isDefaultPlaceholder,
  };
}

export function determineGstSupplyType(params: {
  companyGstin?: string | null;
  companyStateCode?: string | null;
  partyGstin?: string | null;
  partyStateCode?: string | null;
  gstApplicable?: boolean;
}): GstSupplyType {
  if (params.gstApplicable === false) return 'EXEMPT';
  const compCode =
    extractGstinStateCode(params.companyGstin) ||
    (params.companyStateCode ? params.companyStateCode.trim().padStart(2, '0') : null);
  const partyCode =
    extractGstinStateCode(params.partyGstin) ||
    (params.partyStateCode ? params.partyStateCode.trim().padStart(2, '0') : null);

  if (!compCode || !partyCode) return 'INTRA_STATE';
  return compCode === partyCode ? 'INTRA_STATE' : 'INTER_STATE';
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t]} ${ONES[o]}` : TENS[t];
}

function threeDigitsToWords(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(`${ONES[h]} Hundred`);
  if (rem > 0) parts.push(twoDigitsToWords(rem));
  return parts.join(' ');
}

export function numberToIndianWords(num: number): string {
  const whole = Math.floor(Math.abs(num));
  if (whole === 0) return 'Zero';
  const crore = Math.floor(whole / 10000000);
  const lakh = Math.floor((whole % 10000000) / 100000);
  const thousand = Math.floor((whole % 100000) / 1000);
  const rest = whole % 1000;
  const parts: string[] = [];
  if (crore > 0) parts.push(`${numberToIndianWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (rest > 0) parts.push(threeDigitsToWords(rest));
  return parts.join(' ').trim();
}

export function formatIndianRupeesInWords(amount: number): string {
  const safe = Math.max(0, Number.isFinite(amount) ? amount : 0);
  const rupees = Math.floor(safe);
  const paise = Math.round((safe - rupees) * 100);
  const rupeeWords = numberToIndianWords(rupees);
  if (paise > 0) {
    return `Rupees ${rupeeWords} and ${twoDigitsToWords(paise)} Paise Only`;
  }
  return `Rupees ${rupeeWords} Only`;
}

export function computeAgeingBucket(
  dueDateIso: string,
  status: InvoiceStatus,
  todayIso: string = new Date().toISOString().slice(0, 10)
): { bucket: AgeingBucket; overdueDays: number } {
  if (status === 'Paid' || status === 'Cancelled') {
    return { bucket: 'Current', overdueDays: 0 };
  }
  const dueMs = Date.parse(`${dueDateIso.slice(0, 10)}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dueMs) || Number.isNaN(todayMs)) {
    return { bucket: 'Current', overdueDays: 0 };
  }
  const diffDays = Math.floor((todayMs - dueMs) / 86400000);
  if (diffDays <= 0) return { bucket: 'Current', overdueDays: 0 };
  if (diffDays <= 30) return { bucket: '0-30', overdueDays: diffDays };
  if (diffDays <= 60) return { bucket: '31-60', overdueDays: diffDays };
  if (diffDays <= 90) return { bucket: '61-90', overdueDays: diffDays };
  return { bucket: '90+', overdueDays: diffDays };
}

export function evaluateTripThreeWay(params: {
  trip: TripRecord;
  rateCards: RateCardRecord[];
  shift?: ShiftRecord | null;
  config?: Partial<RosterConfigRecord> | null;
  guardRules?: Partial<GuardRulesConfig>;
  lockedBy: string;
}): TripThreeWayRatingResult {
  const { trip, rateCards, shift, config, guardRules, lockedBy } = params;
  const actualKm = resolveOfficialTripBillingKm(trip).km;
  const waitingMinutes = Number(trip.closure?.waitingMinutes ?? 0);
  const tollAmount = Number(trip.closure?.tollAmount ?? 0);
  const parkingAmount = Number(trip.closure?.parkingAmount ?? 0);
  const penaltyAmount = Number(trip.closure?.penaltyAmount ?? 0);
  const billDeadKm = Boolean(config?.billDeadKmPerRateCard);
  const billClientTaxiVt = Boolean(config?.billClientUsingTaxiVehicleType);

  const snapshot = buildTripRateSnapshot({
    trip,
    actualKm,
    waitingMinutes,
    tollAmount,
    parkingAmount,
    penaltyAmount,
    rateCards,
    shift,
    guardRules: guardRules ?? config?.guardRules,
    billDeadKmPerRateCard: billDeadKm,
    billClientUsingTaxiVehicleType: billClientTaxiVt,
    lockedBy,
  });

  const zoneId = trip.originalZoneIds?.[0] ?? trip.stops[0]?.zoneId ?? '';
  const allZoneIds = Array.from(
    new Set(
      [...(trip.originalZoneIds ?? []), ...(trip.stops ?? []).map((s) => s.zoneId), zoneId].filter(
        (z): z is string => Boolean(z)
      )
    )
  );
  const activeStopZones = (trip.stops ?? [])
    .filter((s) => s.boardingStatus !== 'Cancelled')
    .map((s) => s.zoneId)
    .filter((z): z is string => Boolean(z));
  const isClubbed = Boolean(trip.isClubbed || allZoneIds.length > 1);
  const shiftArg = shift ?? (trip.nightShift ? 'NIGHT' : 'DAY');

  const clientRes = zoneId
    ? resolvePartyTripRateWithClubbing({
        party: { type: 'CLIENT', partyId: trip.clientId, clientId: trip.clientId },
        isClubbed,
        primaryZoneId: zoneId,
        zoneIds: allZoneIds,
        employeeStopZones: activeStopZones,
        vehicleTypeId: snapshot.taxiVehicleTypeUsed || trip.vehicleTypeId,
        tripType: trip.direction,
        shift: shiftArg,
        tripDate: trip.date,
        options: {
          rateCards,
          siteId: trip.siteId,
          distanceKm: actualKm,
          escortRequired: false,
          waitingMinutes,
          actualToll: tollAmount,
        },
      })
    : null;

  const vendorRes =
    zoneId && trip.vendorId
      ? resolvePartyTripRateWithClubbing({
          party: { type: 'VENDOR', partyId: trip.vendorId, clientId: trip.clientId },
          isClubbed,
          primaryZoneId: zoneId,
          zoneIds: allZoneIds,
          employeeStopZones: activeStopZones,
          vehicleTypeId: trip.vehicleTypeId,
          tripType: trip.direction,
          shift: shiftArg,
          tripDate: trip.date,
          options: {
            rateCards,
            siteId: trip.siteId,
            distanceKm: actualKm,
            escortRequired: false,
            waitingMinutes,
            actualToll: tollAmount,
          },
        })
      : null;

  const subVendorRes =
    zoneId && trip.subVendorId
      ? resolvePartyTripRateWithClubbing({
          party: { type: 'SUB_VENDOR', partyId: trip.subVendorId, clientId: trip.clientId },
          isClubbed,
          primaryZoneId: zoneId,
          zoneIds: allZoneIds,
          employeeStopZones: activeStopZones,
          vehicleTypeId: trip.vehicleTypeId,
          tripType: trip.direction,
          shift: shiftArg,
          tripDate: trip.date,
          options: {
            rateCards,
            siteId: trip.siteId,
            distanceKm: actualKm,
            escortRequired: false,
            waitingMinutes,
            actualToll: tollAmount,
          },
        })
      : null;

  const cEval: PartyRateEvaluation = {
    partyType: 'CLIENT',
    partyId: trip.clientId,
    found: !snapshot.clientRateMissing,
    expiredCardOnly:
      Boolean(snapshot.clientRateMissing) &&
      hasOnlyExpiredRateCard(
        { type: 'CLIENT', partyId: trip.clientId, clientId: trip.clientId },
        trip.date,
        rateCards
      ),
    rateCardId: snapshot.clientRateCardId ?? null,
    rateCardName: clientRes?.rateCardName ?? null,
    clubbingMode: clientRes?.clubbingAppliedMode ?? 'HIGHEST_ZONE_ONCE',
    zoneUsed: snapshot.zoneId,
    baseRate: snapshot.clientBaseRate,
    guardAmount: snapshot.clientGuardAmount,
    nightAmount: snapshot.clientNightAmount,
    waitingAmount: snapshot.clientWaitingAmount,
    tollAmount: snapshot.clientTollAmount,
    parkingAmount: snapshot.clientParkingAmount,
    deadKmAmount: snapshot.clientDeadKmAmount ?? 0,
    penaltyAmount: snapshot.clientPenaltyAmount,
    totalAmount: snapshot.clientTotalBillable,
    reason: clientRes?.reason ?? null,
  };

  const vEval: PartyRateEvaluation = {
    partyType: 'VENDOR',
    partyId: trip.vendorId ?? null,
    found: !trip.vendorId || !snapshot.vendorRateMissing,
    expiredCardOnly:
      Boolean(trip.vendorId && snapshot.vendorRateMissing) &&
      hasOnlyExpiredRateCard(
        { type: 'VENDOR', partyId: trip.vendorId!, clientId: trip.clientId },
        trip.date,
        rateCards
      ),
    rateCardId: snapshot.vendorRateCardId ?? null,
    rateCardName: vendorRes?.rateCardName ?? null,
    clubbingMode: vendorRes?.clubbingAppliedMode ?? 'HIGHEST_ZONE_ONCE',
    zoneUsed: snapshot.zoneId,
    baseRate: snapshot.vendorBaseRate,
    guardAmount: snapshot.vendorGuardAmount,
    nightAmount: snapshot.vendorNightAmount,
    waitingAmount: snapshot.vendorWaitingAmount,
    tollAmount: snapshot.vendorTollAmount,
    parkingAmount: snapshot.vendorParkingAmount,
    deadKmAmount: snapshot.vendorDeadKmAmount ?? 0,
    penaltyAmount: snapshot.vendorPenaltyAmount,
    totalAmount: snapshot.vendorTotalPayable,
    reason: vendorRes?.reason ?? null,
  };

  const sEval: PartyRateEvaluation = {
    partyType: 'SUB_VENDOR',
    partyId: trip.subVendorId ?? null,
    found: !trip.subVendorId || !snapshot.subVendorRateMissing,
    expiredCardOnly:
      Boolean(trip.subVendorId && snapshot.subVendorRateMissing) &&
      hasOnlyExpiredRateCard(
        { type: 'SUB_VENDOR', partyId: trip.subVendorId!, clientId: trip.clientId },
        trip.date,
        rateCards
      ),
    rateCardId: snapshot.subVendorRateCardId ?? null,
    rateCardName: subVendorRes?.rateCardName ?? null,
    clubbingMode: subVendorRes?.clubbingAppliedMode ?? 'HIGHEST_ZONE_ONCE',
    zoneUsed: snapshot.zoneId,
    baseRate: snapshot.subVendorBaseRate,
    guardAmount: snapshot.subVendorGuardAmount,
    nightAmount: snapshot.subVendorNightAmount,
    waitingAmount: snapshot.subVendorWaitingAmount,
    tollAmount: snapshot.subVendorTollAmount,
    parkingAmount: snapshot.subVendorParkingAmount,
    deadKmAmount: snapshot.subVendorDeadKmAmount ?? 0,
    penaltyAmount: snapshot.subVendorPenaltyAmount,
    totalAmount: snapshot.subVendorTotalPayable,
    reason: subVendorRes?.reason ?? null,
  };

  const missingReasons: string[] = [];
  const expiredReasons: string[] = [];
  if (!cEval.found) {
    missingReasons.push(`Client rate missing (${cEval.reason || zoneId})`);
    if (cEval.expiredCardOnly) expiredReasons.push('Client rate card expired on trip date');
  }
  if (!vEval.found) {
    missingReasons.push(`Vendor rate missing (${vEval.reason || zoneId})`);
    if (vEval.expiredCardOnly) expiredReasons.push('Vendor rate card expired on trip date');
  }
  if (!sEval.found) {
    missingReasons.push(`Sub-vendor rate missing (${sEval.reason || zoneId})`);
    if (sEval.expiredCardOnly) expiredReasons.push('Sub-vendor rate card expired on trip date');
  }

  return {
    tripId: trip.id,
    ratingOk: cEval.found && vEval.found && sEval.found,
    missingReasons,
    expiredReasons,
    client: cEval,
    vendor: vEval,
    subVendor: sEval,
    clientMargin: snapshot.clientMargin ?? Number((cEval.totalAmount - vEval.totalAmount).toFixed(2)),
    vendorMargin:
      snapshot.vendorMargin ??
      (trip.subVendorId ? Number((vEval.totalAmount - sEval.totalAmount).toFixed(2)) : 0),
    snapshot,
  };
}

export function extractTripPartyAmounts(
  trip: TripRecord,
  invoiceType: InvoiceType,
  guardChargeOnlyIfBoarded?: boolean
): {
  base: number;
  guard: number;
  extras: number;
  penalty: number;
  total: number;
  vehicleTypeId: string;
  vehicleTypeName: string;
  zoneId: string;
} {
  const s = trip.rateSnapshot;
  const fallbackZone = trip.rateSnapshot?.zoneId || trip.originalZoneIds?.[0] || trip.stops[0]?.zoneId || '';
  if (!s) {
    return {
      base: 0,
      guard: 0,
      extras: 0,
      penalty: 0,
      total: 0,
      vehicleTypeId: trip.vehicleTypeId,
      vehicleTypeName: trip.vehicleTypeName || 'Cab',
      zoneId: fallbackZone,
    };
  }

  const snapshotOnlyIfBoarded =
    invoiceType === 'CLIENT_INVOICE'
      ? s.clientGuardChargeOnlyIfBoarded
      : invoiceType === 'VENDOR_STATEMENT'
      ? s.vendorGuardChargeOnlyIfBoarded
      : s.subVendorGuardChargeOnlyIfBoarded;
  const guardEligible = isTripGuardEligibleForCharge(
    trip,
    guardChargeOnlyIfBoarded ?? snapshotOnlyIfBoarded ?? false
  );

  if (invoiceType === 'CLIENT_INVOICE') {
    const extras = Number(
      (
        (s.clientNightAmount || 0) +
        (s.clientWaitingAmount || 0) +
        (s.clientTollAmount || 0) +
        (s.clientParkingAmount || 0) +
        (s.clientDeadKmAmount || 0)
      ).toFixed(2)
    );
    const rawGuard = Number(s.clientGuardAmount || 0);
    const guard = guardEligible ? rawGuard : 0;
    const rawTotal = Number(s.clientTotalBillable || 0);
    const total = guardEligible ? rawTotal : Math.max(0, Number((rawTotal - rawGuard).toFixed(2)));
    return {
      base: Number(s.clientBaseRate || 0),
      guard,
      extras,
      penalty: Number(s.clientPenaltyAmount || 0),
      total,
      vehicleTypeId: s.taxiVehicleTypeUsed || trip.vehicleTypeId,
      vehicleTypeName:
        (s.servedByTaxi && trip.taxiDetails?.vehicleTypeName) || trip.vehicleTypeName || 'Cab',
      zoneId: s.zoneId || fallbackZone,
    };
  }

  if (invoiceType === 'VENDOR_STATEMENT') {
    const extras = Number(
      (
        (s.vendorNightAmount || 0) +
        (s.vendorWaitingAmount || 0) +
        (s.vendorTollAmount || 0) +
        (s.vendorParkingAmount || 0) +
        (s.vendorDeadKmAmount || 0)
      ).toFixed(2)
    );
    const rawGuard = Number(s.vendorGuardAmount || 0);
    const guard = guardEligible ? rawGuard : 0;
    const rawTotal = Number(s.vendorTotalPayable || 0);
    const total = guardEligible ? rawTotal : Math.max(0, Number((rawTotal - rawGuard).toFixed(2)));
    return {
      base: Number(s.vendorBaseRate || 0),
      guard,
      extras,
      penalty: Number(s.vendorPenaltyAmount || 0),
      total,
      vehicleTypeId: trip.vehicleTypeId,
      vehicleTypeName: trip.vehicleTypeName || 'Cab',
      zoneId: s.zoneId || fallbackZone,
    };
  }

  const extras = Number(
    (
      (s.subVendorNightAmount || 0) +
      (s.subVendorWaitingAmount || 0) +
      (s.subVendorTollAmount || 0) +
      (s.subVendorParkingAmount || 0) +
      (s.subVendorDeadKmAmount || 0)
    ).toFixed(2)
  );
  const rawGuard = Number(s.subVendorGuardAmount || 0);
  const guard = guardEligible ? rawGuard : 0;
  const rawTotal = Number(s.subVendorTotalPayable || 0);
  const total = guardEligible ? rawTotal : Math.max(0, Number((rawTotal - rawGuard).toFixed(2)));
  return {
    base: Number(s.subVendorBaseRate || 0),
    guard,
    extras,
    penalty: Number(s.subVendorPenaltyAmount || 0),
    total,
    vehicleTypeId: trip.vehicleTypeId,
    vehicleTypeName: trip.vehicleTypeName || 'Cab',
    zoneId: s.zoneId || fallbackZone,
  };
}

export function buildInvoiceLinesAndAnnexure(params: {
  invoiceType: InvoiceType;
  trips: TripRecord[];
  approvedDeductions: CabDeductionRecord[];
  manualAdjustments?: InvoiceManualAdjustmentInput[];
  zoneMap: Map<string, ZoneRecord>;
  vehicleTypeMap: Map<string, VehicleTypeRecord>;
  rateCards?: RateCardRecord[];
  configsMap?: Map<string, RosterConfigRecord>;
}): {
  groupedLines: InvoiceGroupedLine[];
  cabAnnexure: InvoiceCabAnnexureGroup[];
  tripsSubtotal: number;
  guardChargesSubtotal: number;
  deductionsTotal: number;
  adjustmentsTotal: number;
  totalKm: number;
} {
  const {
    invoiceType,
    trips,
    approvedDeductions,
    manualAdjustments = [],
    zoneMap,
    vehicleTypeMap,
    rateCards = [],
    configsMap,
  } = params;
  const rateCardMap = new Map(rateCards.map((rc) => [rc.id, rc]));

  // Group trip charges strictly by (zoneId, vehicleTypeId, tripType) excluding Guard Route Charges
  const tripGroups = new Map<
    string,
    {
      zoneId: string;
      zoneName: string;
      vehicleTypeId: string;
      vehicleTypeName: string;
      direction: 'PICKUP' | 'DROP';
      tripCount: number;
      amount: number;
    }
  >();

  let guardTripCount = 0;
  let guardChargesSubtotal = 0;
  let tripsSubtotal = 0;
  let totalKm = 0;

  // Build Cab-grouped Annexure map (grouped by vehicleRegNo)
  const cabGroups = new Map<
    string,
    {
      vehicleRegNo: string;
      vehicleId: string | null;
      vehicleTypeName: string;
      trips: InvoiceAnnexureTripItem[];
    }
  >();

  for (const trip of trips) {
    const snapCardId =
      invoiceType === 'CLIENT_INVOICE'
        ? trip.rateSnapshot?.clientRateCardId
        : invoiceType === 'VENDOR_STATEMENT'
        ? trip.rateSnapshot?.vendorRateCardId
        : trip.rateSnapshot?.subVendorRateCardId;
    const matchedCard = snapCardId ? rateCardMap.get(snapCardId) : undefined;
    const snapshotOnlyIfBoarded =
      invoiceType === 'CLIENT_INVOICE'
        ? trip.rateSnapshot?.clientGuardChargeOnlyIfBoarded
        : invoiceType === 'VENDOR_STATEMENT'
        ? trip.rateSnapshot?.vendorGuardChargeOnlyIfBoarded
        : trip.rateSnapshot?.subVendorGuardChargeOnlyIfBoarded;
    const clientGuardRules = configsMap?.get(trip.clientId)?.guardRules;
    const isManualGuardMode =
      (clientGuardRules?.guardMode ?? 'MANUAL') !== 'AUTO';
    const isManualTickTrip =
      trip.guard?.source === 'MANUAL_TICK' ||
      trip.guard?.assignmentMode === 'TICKED' ||
      trip.guard?.autoRequiredReason === 'Manual';
    const effectiveChargeOnlyIfBoarded =
      isManualGuardMode && isManualTickTrip
        ? Boolean(clientGuardRules?.chargeOnlyIfBoarded)
        : matchedCard?.clubbingRule?.guardChargeOnlyIfBoarded ??
          snapshotOnlyIfBoarded ??
          clientGuardRules?.chargeOnlyIfBoarded ??
          false;
    const amts = extractTripPartyAmounts(trip, invoiceType, effectiveChargeOnlyIfBoarded);
    const zoneObj = zoneMap.get(amts.zoneId);
    const zoneName = zoneObj ? `${zoneObj.name} (${zoneObj.code})` : amts.zoneId || 'General Zone';
    const vtObj = vehicleTypeMap.get(amts.vehicleTypeId);
    const vtName = vtObj?.name || amts.vehicleTypeName || 'Cab';
    const tripExGuard = Number((amts.total - amts.guard).toFixed(2));
    const km = resolveOfficialTripBillingKm(trip).km;
    totalKm += km;

    const grpKey = `${amts.zoneId}__${amts.vehicleTypeId}__${trip.direction}`;
    const existingGrp = tripGroups.get(grpKey);
    if (existingGrp) {
      existingGrp.tripCount += 1;
      existingGrp.amount = Number((existingGrp.amount + tripExGuard).toFixed(2));
    } else {
      tripGroups.set(grpKey, {
        zoneId: amts.zoneId,
        zoneName,
        vehicleTypeId: amts.vehicleTypeId,
        vehicleTypeName: vtName,
        direction: trip.direction,
        tripCount: 1,
        amount: tripExGuard,
      });
    }
    tripsSubtotal = Number((tripsSubtotal + tripExGuard).toFixed(2));

    if (amts.guard > 0) {
      guardTripCount += 1;
      guardChargesSubtotal = Number((guardChargesSubtotal + amts.guard).toFixed(2));
    }

    // For Vendor/Sub-vendor statements, attribute to the original cab if a taxi replacement occurred so deductions line up per cab
    const regNo =
      invoiceType === 'CLIENT_INVOICE'
        ? trip.vehicleRegNo || trip.taxiDetails?.cabRegNo || 'UNASSIGNED'
        : trip.originalVehicleRegNo || trip.vehicleRegNo || 'UNASSIGNED';
    const vehId =
      invoiceType === 'CLIENT_INVOICE'
        ? trip.vehicleId ?? null
        : trip.originalVehicleId ?? trip.vehicleId ?? null;

    const empNames = (trip.stops ?? [])
      .filter((s) => s.boardingStatus !== 'Cancelled')
      .map((s) => s.employeeName)
      .filter(Boolean);

    const annexItem: InvoiceAnnexureTripItem = {
      tripId: trip.id,
      date: trip.date,
      routeCode: trip.routeCode || trip.routeId,
      shiftTime: trip.shiftTime,
      direction: trip.direction,
      zoneId: amts.zoneId,
      zoneName,
      vehicleTypeId: amts.vehicleTypeId,
      vehicleTypeName: vtName,
      vehicleRegNo: regNo,
      driverName:
        invoiceType === 'CLIENT_INVOICE'
          ? trip.driverName
          : trip.originalDriverName || trip.driverName,
      employeeNames: empNames.slice(0, 12),
      employeeCount: empNames.length,
      km: Number(km.toFixed(1)),
      baseAmount: amts.base,
      guardAmount: amts.guard,
      extraCharges: amts.extras,
      penaltyAmount: amts.penalty,
      totalAmount: amts.total,
      servedByTaxi: Boolean(trip.taxiDetails?.isExternalTaxi),
      note:
        invoiceType === 'CLIENT_INVOICE'
          ? trip.rateSnapshot?.annexureNote ?? null
          : trip.rateSnapshot?.vendorPayableNote ?? trip.rateSnapshot?.annexureNote ?? null,
    };

    const existingCab = cabGroups.get(regNo);
    if (existingCab) {
      existingCab.trips.push(annexItem);
    } else {
      cabGroups.set(regNo, {
        vehicleRegNo: regNo,
        vehicleId: vehId,
        vehicleTypeName: vtName,
        trips: [annexItem],
      });
    }
  }

  const groupedLines: InvoiceGroupedLine[] = [];
  let lineIdx = 1;
  for (const grp of Array.from(tripGroups.values()).sort((a, b) =>
    a.zoneName.localeCompare(b.zoneName)
  )) {
    const unitRate = grp.tripCount > 0 ? Number((grp.amount / grp.tripCount).toFixed(2)) : 0;
    groupedLines.push({
      id: `ln_${lineIdx++}`,
      lineKind: 'TRIP_GROUP',
      description: `${grp.zoneName} · ${grp.vehicleTypeName} · ${grp.direction}`,
      sacCode: '996412',
      zoneId: grp.zoneId,
      zoneName: grp.zoneName,
      vehicleTypeId: grp.vehicleTypeId,
      vehicleTypeName: grp.vehicleTypeName,
      tripType: grp.direction,
      tripCount: grp.tripCount,
      unitRate,
      amount: grp.amount,
      referenceId: null,
      remarks: null,
    });
  }

  // Separate line strictly for Guard Route Charges on every invoice/statement
  groupedLines.push({
    id: `ln_${lineIdx++}`,
    lineKind: 'GUARD_CHARGE',
    description: `Guard route charge (${guardTripCount} guard route${
      guardTripCount === 1 ? '' : 's'
    })`,
    sacCode: '998525',
    zoneId: null,
    zoneName: null,
    vehicleTypeId: null,
    vehicleTypeName: null,
    tripType: null,
    tripCount: guardTripCount,
    unitRate: guardTripCount > 0 ? Number((guardChargesSubtotal / guardTripCount).toFixed(2)) : 0,
    amount: guardChargesSubtotal,
    referenceId: null,
    remarks:
      guardTripCount > 0
        ? 'Separate guard route charge from this party’s own rate card.'
        : 'No guard routes billed in this period.',
  });

  // Map deductions by cab registration so Cab Annexure also reflects net payable per cab
  const dedByCab = new Map<string, number>();
  let deductionsTotal = 0;

  if (invoiceType !== 'CLIENT_INVOICE') {
    for (const ded of approvedDeductions) {
      const amt = Number(ded.amount || 0);
      if (amt <= 0) continue;
      deductionsTotal = Number((deductionsTotal + amt).toFixed(2));
      const cabKey = (ded.vehicleRegNo || 'UNASSIGNED').toUpperCase();
      dedByCab.set(cabKey, Number(((dedByCab.get(cabKey) ?? 0) + amt).toFixed(2)));
      groupedLines.push({
        id: `ln_${lineIdx++}`,
        lineKind: 'DEDUCTION',
        description: `Cab Deduction (${ded.vehicleRegNo}) · ${ded.reasonLabel || ded.reason} (${ded.date})`,
        sacCode: '996412',
        tripCount: 1,
        unitRate: -amt,
        amount: -amt,
        referenceId: ded.id,
        remarks: ded.remarks || null,
      });

      // Ensure cab appears in annexure even if zero payable trips remain
      if (!cabGroups.has(cabKey)) {
        cabGroups.set(cabKey, {
          vehicleRegNo: cabKey,
          vehicleId: ded.vehicleId ?? null,
          vehicleTypeName: 'Cab',
          trips: [],
        });
      }
    }
  }

  let adjustmentsTotal = 0;
  for (const adj of manualAdjustments) {
    const amt = Number(Number(adj.amount || 0).toFixed(2));
    if (amt === 0) continue;
    adjustmentsTotal = Number((adjustmentsTotal + amt).toFixed(2));
    groupedLines.push({
      id: `ln_${lineIdx++}`,
      lineKind: adj.lineKind,
      description: adj.description.trim(),
      tripCount: 1,
      unitRate: amt,
      amount: amt,
      referenceId: null,
      remarks: adj.remarks?.trim() || null,
    });
  }

  const cabAnnexure: InvoiceCabAnnexureGroup[] = Array.from(cabGroups.values())
    .sort((a, b) => a.vehicleRegNo.localeCompare(b.vehicleRegNo))
    .map((cg) => {
      const sortedTrips = [...cg.trips].sort((a, b) => a.date.localeCompare(b.date));
      const cabKm = Number(sortedTrips.reduce((s, t) => s + t.km, 0).toFixed(1));
      const baseTotal = Number(sortedTrips.reduce((s, t) => s + t.baseAmount, 0).toFixed(2));
      const guardTotal = Number(sortedTrips.reduce((s, t) => s + t.guardAmount, 0).toFixed(2));
      const extrasTotal = Number(sortedTrips.reduce((s, t) => s + t.extraCharges, 0).toFixed(2));
      const penaltyTotal = Number(sortedTrips.reduce((s, t) => s + t.penaltyAmount, 0).toFixed(2));
      const grossTotal = Number(sortedTrips.reduce((s, t) => s + t.totalAmount, 0).toFixed(2));
      const cabDed = dedByCab.get(cg.vehicleRegNo.toUpperCase()) ?? 0;
      const netPayable = Number((grossTotal - cabDed).toFixed(2));
      return {
        vehicleRegNo: cg.vehicleRegNo,
        vehicleId: cg.vehicleId,
        vehicleTypeName: cg.vehicleTypeName,
        tripCount: sortedTrips.length,
        totalKm: cabKm,
        baseTotal,
        guardTotal,
        extrasTotal,
        penaltyTotal,
        grossTotal,
        deductionsTotal: cabDed,
        netPayable,
        trips: sortedTrips,
      };
    });

  return {
    groupedLines,
    cabAnnexure,
    tripsSubtotal,
    guardChargesSubtotal,
    deductionsTotal,
    adjustmentsTotal,
    totalKm: Number(totalKm.toFixed(1)),
  };
}
