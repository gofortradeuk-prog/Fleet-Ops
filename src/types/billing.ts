import type { AuditFields } from './auth';

export type InvoiceType = 'CLIENT_INVOICE' | 'VENDOR_STATEMENT' | 'SUB_VENDOR_STATEMENT';

export type InvoiceStatus =
  | 'Draft'
  | 'Under Review'
  | 'Approved'
  | 'Sent'
  | 'Partially Paid'
  | 'Paid'
  | 'Cancelled';

export type GstSupplyType = 'INTRA_STATE' | 'INTER_STATE' | 'EXEMPT';

export type InvoiceLineKind =
  | 'TRIP_GROUP'
  | 'GUARD_CHARGE'
  | 'DEDUCTION'
  | 'ADJUSTMENT'
  | 'CREDIT_DEBIT_NOTE'
  | 'ADVANCE';

export type PaymentMode = 'NEFT' | 'RTGS' | 'IMPS' | 'UPI' | 'CHEQUE' | 'TDS_CERT' | 'OTHER';

export type AgeingBucket = 'Current' | '0-30' | '31-60' | '61-90' | '90+';

export type InvoiceDisputeStatus = 'Open' | 'Under Review' | 'Accepted' | 'Rejected';

export type CreditDebitNoteKind = 'CREDIT_NOTE' | 'DEBIT_NOTE';

export type CreditDebitNoteStatus = 'Draft' | 'Approved' | 'Applied' | 'Cancelled';

export interface CompanyBillingSettings extends AuditFields {
  id: 'company';
  legalName: string;
  tradeName?: string;
  address: string;
  stateName: string;
  stateCode: string; // e.g. '29' for Karnataka, '27' for Maharashtra
  gstin: string;
  pan: string;
  email: string;
  phone: string;
  logoUrl?: string | null;
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  ifsc: string;
  branchName?: string;
  defaultClientPrefix: string;
  defaultVendorPrefix: string;
  defaultSubVendorPrefix: string;
  defaultGstPct: number;
  defaultPaymentTermsDays: number;
  defaultTermsAndConditions: string;
}

export interface InvoiceGroupedLine {
  id: string;
  lineKind: InvoiceLineKind;
  description: string;
  sacCode?: string;
  zoneId?: string | null;
  zoneName?: string | null;
  vehicleTypeId?: string | null;
  vehicleTypeName?: string | null;
  tripType?: 'PICKUP' | 'DROP' | 'BOTH' | null;
  tripCount: number;
  unitRate: number;
  amount: number; // positive for charges/debit, negative for deductions/credit/advance
  referenceId?: string | null; // e.g. deductionId or noteId
  remarks?: string | null;
}

export interface InvoiceAnnexureTripItem {
  tripId: string;
  date: string;
  routeCode: string;
  shiftTime?: string;
  direction: 'PICKUP' | 'DROP';
  zoneId: string;
  zoneName: string;
  vehicleTypeId: string;
  vehicleTypeName: string;
  vehicleRegNo: string;
  driverName?: string | null;
  employeeNames: string[];
  employeeCount: number;
  km: number;
  baseAmount: number;
  guardAmount: number;
  extraCharges: number; // night + waiting + toll + parking + deadKm
  penaltyAmount: number;
  totalAmount: number;
  servedByTaxi?: boolean;
  note?: string | null;
}

export interface InvoiceCabAnnexureGroup {
  vehicleRegNo: string;
  vehicleId?: string | null;
  vehicleTypeName: string;
  tripCount: number;
  totalKm: number;
  baseTotal: number;
  guardTotal: number;
  extrasTotal: number;
  penaltyTotal: number;
  grossTotal: number;
  deductionsTotal: number;
  netPayable: number;
  trips: InvoiceAnnexureTripItem[];
}

export interface InvoicePaymentRecord {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number;
  mode: PaymentMode;
  reference: string;
  remarks?: string | null;
  recordedBy: string;
  recordedByName: string;
  recordedAt: string;
}

export interface InvoiceDisputeLine {
  id: string;
  lineId?: string | null;
  lineDescription?: string | null;
  vehicleRegNo?: string | null;
  tripId?: string | null;
  reason: string;
  disputedAmount?: number | null;
  raisedByUid: string;
  raisedByName: string;
  raisedByOrgType: 'client' | 'vendor' | 'subvendor' | 'platform';
  raisedAt: string;
  status: InvoiceDisputeStatus;
  resolutionRemark?: string | null;
  resolvedByUid?: string | null;
  resolvedByName?: string | null;
  resolvedAt?: string | null;
}

export interface InvoiceManualAdjustmentInput {
  description: string;
  lineKind: 'ADJUSTMENT' | 'ADVANCE';
  amount: number; // positive adds, negative deducts
  remarks?: string;
}

export interface InvoicePartySnapshot {
  partyId: string;
  partyName: string;
  partyCode?: string;
  orgType: 'client' | 'vendor' | 'subvendor';
  parentVendorId?: string | null;
  gstin?: string | null;
  pan?: string | null;
  stateCode?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  paymentTerms?: string | null;
  paymentTermsDays: number;
  tdsApplicable?: boolean;
  tdsPct?: number;
  bankName?: string | null;
  accountHolder?: string | null;
  accountNumber?: string | null;
  ifsc?: string | null;
}

export interface InvoiceRecord extends AuditFields {
  id: string;
  invoiceNumber: string;
  seriesKey: string;
  financialYear: string; // e.g. '2026-27'
  sequenceNumber: number;
  invoiceType: InvoiceType;
  billingMonth: string; // YYYY-MM
  invoiceDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD

  clientId?: string | null; // primary clientId when CLIENT_INVOICE
  partyId: string; // clientId or vendorId or subVendorId
  partyName: string;
  parentVendorId?: string | null; // if SUB_VENDOR_STATEMENT
  partySnapshot: InvoicePartySnapshot;
  companySnapshot: {
    legalName: string;
    address: string;
    stateCode: string;
    stateName: string;
    gstin: string;
    pan: string;
    email: string;
    phone: string;
    logoUrl?: string | null;
    bankName: string;
    accountHolder: string;
    accountNumber: string;
    ifsc: string;
    branchName?: string;
    termsAndConditions: string;
  };

  status: InvoiceStatus;
  groupedLines: InvoiceGroupedLine[];
  tripIds: string[];
  appliedDeductionIds: string[];
  cabAnnexure: InvoiceCabAnnexureGroup[];

  tripCount: number;
  totalKm: number;
  tripsSubtotal: number;
  guardChargesSubtotal: number;
  deductionsTotal: number; // positive magnitude subtracted
  adjustmentsTotal: number; // signed
  taxableSubtotal: number;

  supplyType: GstSupplyType;
  gstPct: number;
  cgstPct: number;
  cgstAmount: number;
  sgstPct: number;
  sgstAmount: number;
  igstPct: number;
  igstAmount: number;
  totalTaxAmount: number;

  tdsApplicable: boolean;
  tdsPct: number;
  tdsAmount: number;

  preRoundTotal: number;
  roundOff: number;
  grandTotal: number;
  amountInWords: string;

  creditDebitAdjustmentTotal: number; // post-approval C/D notes applied
  netPayableAmount: number; // grandTotal + creditDebitAdjustmentTotal
  paidAmount: number;
  outstandingAmount: number;

  payments: InvoicePaymentRecord[];
  disputes: InvoiceDisputeLine[];
  hasOpenDispute: boolean;

  approvedAt?: string | null;
  approvedBy?: string | null;
  approvedByName?: string | null;
  sentAt?: string | null;
  sentBy?: string | null;
  cancelledAt?: string | null;
  cancelledBy?: string | null;
  cancellationReason?: string | null;
  notes?: string | null;
}

export interface CreditDebitNoteRecord extends AuditFields {
  id: string;
  noteNumber: string;
  financialYear: string;
  kind: CreditDebitNoteKind;
  invoiceId: string;
  invoiceNumber: string;
  invoiceType: InvoiceType;
  billingMonth: string;
  clientId?: string | null;
  partyId: string;
  partyName: string;
  parentVendorId?: string | null;
  reason: string;
  baseAmount: number;
  supplyType: GstSupplyType;
  gstPct: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
  status: CreditDebitNoteStatus;
  approvedBy?: string | null;
  approvedAt?: string | null;
  appliedAt?: string | null;
}

export interface InvoiceSequenceRecord {
  id: string;
  seriesKey: string;
  prefix: string;
  financialYear: string;
  lastSeq: number;
  updatedAt: unknown;
  updatedBy: string;
}

export interface BillingValidationIssue {
  id: string;
  severity: 'ERROR' | 'WARNING';
  code:
    | 'UNAPPROVED_TRIP'
    | 'RATE_MISSING'
    | 'EXPIRED_RATE_CARD'
    | 'PENDING_DEDUCTION'
    | 'DISPUTED_DEDUCTION'
    | 'NO_BILLABLE_TRIPS';
  partyId: string;
  partyName: string;
  tripId?: string;
  deductionId?: string;
  message: string;
  actionLink?: string;
}

export interface BillingRunCandidatePreview {
  invoiceType: InvoiceType;
  partyId: string;
  partyName: string;
  clientId?: string | null;
  parentVendorId?: string | null;
  tripCount: number;
  trips: import('./roster').TripRecord[];
  appliedDeductionIds: string[];
  deductionsTotal: number;
  groupedLines: InvoiceGroupedLine[];
  cabAnnexure: InvoiceCabAnnexureGroup[];
  tripsSubtotal: number;
  guardChargesSubtotal: number;
  adjustmentsTotal: number;
  taxableSubtotal: number;
  supplyType: GstSupplyType;
  gstPct: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  tdsApplicable: boolean;
  tdsPct: number;
  tdsAmount: number;
  roundOff: number;
  grandTotal: number;
  amountInWords: string;
  warnings: BillingValidationIssue[];
  blockedErrors: BillingValidationIssue[];
}

export interface PartyRateEvaluation {
  partyType: 'CLIENT' | 'VENDOR' | 'SUB_VENDOR';
  partyId: string | null;
  found: boolean;
  expiredCardOnly: boolean;
  rateCardId: string | null;
  rateCardName: string | null;
  clubbingMode: 'EACH_EMPLOYEE_ZONE' | 'HIGHEST_ZONE_ONCE' | 'FLAT_CLUBBED_ROUTE';
  zoneUsed: string;
  baseRate: number;
  guardAmount: number;
  nightAmount: number;
  waitingAmount: number;
  tollAmount: number;
  parkingAmount: number;
  deadKmAmount: number;
  penaltyAmount: number;
  totalAmount: number;
  reason?: string | null;
}

export interface TripThreeWayRatingResult {
  tripId: string;
  ratingOk: boolean;
  missingReasons: string[];
  expiredReasons: string[];
  client: PartyRateEvaluation;
  vendor: PartyRateEvaluation;
  subVendor: PartyRateEvaluation;
  clientMargin: number; // client - vendor
  vendorMargin: number; // vendor - subVendor
  snapshot: import('./roster').TripRateSnapshot;
}

// ---------------------------------------------------------------------------
// PHASE 10A: CAB-WISE MONTHLY BILLING, RECONCILIATION, LOCKS & ANALYTICS
// ---------------------------------------------------------------------------

export type CabGpsVerificationStatus = 'GPS Verified' | 'GPS Exception' | 'GPS Exempt';

export type CabTripEligibilityStatus = 'BILLABLE' | 'EXCLUDED';

export type CabSpecialCaseKind =
  | 'STANDARD'
  | 'CLUBBED'
  | 'TAXI_REPLACED_NOT_PAYABLE'
  | 'TAXI_REPLACED_PARTIAL'
  | 'TAXI_REPLACED_PAYABLE'
  | 'DRIVER_NO_SHOW'
  | 'EMPLOYEE_NO_SHOW'
  | 'CANCELLED_AFTER_DISPATCH'
  | 'UNAUTHORIZED_OPERATED';

export interface CabTripEligibilityEvaluation {
  tripId: string;
  date: string;
  routeCode: string;
  vehicleId: string | null;
  vehicleRegNo: string;
  allocatedThroughPublishedRoster: boolean;
  operatedInDriverApp: boolean;
  closureApproved: boolean;
  gpsVerification: CabGpsVerificationStatus;
  gpsExceptionReason: string | null;
  hasTrackPoints: boolean;
  gpsKm: number | null;
  plannedKm: number;
  variancePct: number | null;
  specialCase: CabSpecialCaseKind;
  eligible: boolean;
  eligibilityStatus: CabTripEligibilityStatus;
  exclusionReasons: string[];
  flagNotes: string[];
  requiresReconciliationAction: boolean;
  reconciliationKind:
    | 'NONE'
    | 'GPS_EXCEPTION'
    | 'OPERATED_NOT_ALLOCATED'
    | 'ALLOCATED_NOT_OPERATED'
    | 'UNAPPROVED_CLOSURE'
    | 'GUARD_NOT_BOARDED'
    | 'TAXI_DEPLOYED';
}

export interface CabStatementTripLine {
  tripId: string;
  rosterId: string;
  date: string;
  routeCode: string;
  shiftTime: string;
  direction: 'PICKUP' | 'DROP';
  zoneId: string;
  zoneName: string;
  employeesCarried: number;
  employeeNames: string[];
  plannedKm: number;
  gpsKm: number | null;
  gpsVerification: CabGpsVerificationStatus;
  specialCase: CabSpecialCaseKind;
  rateCardName: string;
  rateApplied: number; // Base rate ex-guard
  guardRouteCharge: number; // Separate guard charge if required & chargeable & boarded
  nightCharge: number;
  waitingCharge: number;
  tollParkingCharge: number;
  deadKmCharge: number;
  otherAddOns: number; // e.g., cancellation fee
  penaltyAmount: number;
  tripAmountExGuard: number; // rateApplied + night + waiting + tollParking + deadKm + otherAddOns - penalty
  totalTripAmount: number; // tripAmountExGuard + guardRouteCharge
  clientRevenueAmount: number;
  note: string | null;
}

export interface CabStatementDeductionLine {
  deductionId: string;
  date: string;
  tripIds: string[];
  routeCodes: string[];
  taxiRegNo: string;
  reason: string;
  remarks: string;
  status: import('./taxi').CabDeductionStatus;
  amount: number;
}

export interface CabMonthlyStatementRecord {
  cabKey: string; // normalized regNo or vehicleId
  vehicleId: string | null;
  vehicleRegNo: string;
  vehicleTypeId: string;
  vehicleTypeName: string;
  seatingCapacity: number; // usableSeats
  ownerPartyId: string;
  ownerPartyName: string;
  ownerPartyLevel: 'vendor' | 'subvendor' | 'platform';
  parentVendorId: string | null;
  parentVendorName: string | null;
  drivers: string[];
  dutyDays: number;
  daysInMonth: number;
  idleDays: number;
  totalTrips: number;
  totalGpsKm: number;
  totalPlannedKm: number;
  billingModel: 'PER_TRIP_ZONE' | 'MONTHLY_FIXED_PACKAGE';
  rateCardName: string | null;
  // Package breakdown when MONTHLY_FIXED_PACKAGE
  packageFee: number;
  minGuaranteedKm: number;
  minGuaranteedTrips: number;
  extraKm: number;
  extraKmCharge: number;
  extraTrips: number;
  extraTripsCharge: number;
  // Date-grouped trips & financial components
  tripsByDate: Array<{ date: string; trips: CabStatementTripLine[]; dayTotal: number }>;
  tripLines: CabStatementTripLine[];
  tripAmountsExGuardTotal: number; // sum(trip amounts ex-guard) or package total ex-guard
  guardRoutesCount: number;
  guardChargesTotal: number;
  otherAddOnsTotal: number;
  penaltiesTotal: number;
  deductionLines: CabStatementDeductionLine[];
  taxiDeductionsTotal: number;
  pendingDeductionsTotal: number;
  netPayable: number; // tripsExGuard + guard + addOns - penalties - taxiDeductions (using exact formula)
  // Profitability & Utilisation analytics
  clientRevenueTotal: number;
  marginAmount: number;
  marginPct: number;
  tripsPerDay: number;
  kmPerDay: number;
  seatUtilizationPct: number;
}

export interface CabPartyRollupSummary {
  partyId: string;
  partyName: string;
  partyLevel: 'vendor' | 'subvendor';
  parentVendorId: string | null;
  cabCount: number;
  dutyDaysTotal: number;
  tripCount: number;
  totalKm: number;
  tripsExGuardTotal: number;
  guardRoutesCount: number;
  guardChargesTotal: number;
  otherAddOnsTotal: number;
  penaltiesTotal: number;
  taxiDeductionsTotal: number;
  netPayable: number;
  clientRevenueTotal: number;
  marginAmount: number;
  marginPct: number;
  cabs: CabMonthlyStatementRecord[];
}

export interface CabReconciliationRow {
  cabKey: string;
  vehicleId: string | null;
  vehicleRegNo: string;
  vehicleTypeName: string;
  ownerPartyId: string;
  ownerPartyName: string;
  ownerPartyLevel: 'vendor' | 'subvendor' | 'platform';
  allocatedCount: number;
  operatedCount: number;
  gpsVerifiedCount: number;
  billableCount: number;
  excludedCount: number;
  excludedSummary: string[];
  taxiDeployedTrips: TripRecordForRecon[];
  guardNotBoardedTrips: TripRecordForRecon[];
  allocatedNotOperatedTrips: TripRecordForRecon[];
  operatedNotAllocatedTrips: TripRecordForRecon[];
  gpsExceptionTrips: TripRecordForRecon[];
  unapprovedClosureTrips: TripRecordForRecon[];
  pendingDisputedDeductions: CabStatementDeductionLine[];
  anomalyCount: number;
  evaluations: CabTripEligibilityEvaluation[];
}

export interface TripRecordForRecon {
  trip: import('./roster').TripRecord;
  evaluation: CabTripEligibilityEvaluation;
}

export interface BillingMonthLockRecord extends AuditFields {
  id: string; // e.g. '2026-12__ALL' or '2026-12__partyId'
  billingMonth: string; // YYYY-MM
  scopeKey: string; // 'ALL' or partyId
  scopeName: string;
  locked: boolean;
  lockedAt: string;
  lockedBy: string;
  lockedByName: string;
  cabCount: number;
  billableTripCount: number;
  netPayableTotal: number;
  appliedDeductionsCount: number;
  remarks?: string | null;
}

export interface CabBillingPortfolioResult {
  billingMonth: string;
  cabStatements: CabMonthlyStatementRecord[];
  vendorRollups: CabPartyRollupSummary[];
  subVendorRollups: CabPartyRollupSummary[];
  reconciliationRows: CabReconciliationRow[];
}


