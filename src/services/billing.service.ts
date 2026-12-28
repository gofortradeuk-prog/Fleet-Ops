import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  buildCreateAuditFields,
  buildUpdateAuditFields,
  writeAuditLog,
} from '../lib/auditFields';
import {
  addDaysIso,
  buildInvoiceLinesAndAnnexure,
  DEFAULT_COMPANY_BILLING_SETTINGS,
  determineGstSupplyType,
  evaluateTripThreeWay,
  extractGstinStateCode,
  formatIndianRupeesInWords,
  getBillingMonthEndIso,
  getIndianFinancialYear,
  isValidBillingMonth,
  validateCompanyBillingProfile,
} from '../lib/billingMath';
import { evaluateTripCabEligibility } from '../lib/cabBillingEngine';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { buildPlaceholderBillingDefaults } from '../lib/locationDefaults';
import {
  emitDomainNotification,
  listActivePortalUsersForOrgs,
} from './notifications.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../types/auth';
import type {
  BillingRunCandidatePreview,
  BillingValidationIssue,
  CompanyBillingSettings,
  CreditDebitNoteKind,
  CreditDebitNoteRecord,
  InvoiceDisputeLine,
  InvoiceDisputeStatus,
  InvoiceManualAdjustmentInput,
  InvoicePartySnapshot,
  InvoicePaymentRecord,
  InvoiceRecord,
  InvoiceStatus,
  InvoiceType,
  PaymentMode,
} from '../types/billing';
import type { ShiftRecord, VehicleTypeRecord, ZoneRecord } from '../types/masters';
import type { RateCardRecord } from '../types/rateCard';
import type { RosterConfigRecord, TripRecord } from '../types/roster';
import type { CabDeductionRecord } from '../types/taxi';

function makeBillingDocId(prefix: string, seed: string): string {
  const clean = seed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 28);
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${clean || 'doc'}_${Date.now().toString(36)}_${rand}`;
}

function sanitizePrefix(raw: string | undefined | null, fallback: string): string {
  const clean = (raw || fallback)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
  return clean.slice(0, 12) || fallback;
}

// ---------------------------------------------------------------------------
// COMPANY BILLING SETTINGS (/settings/company)
// ---------------------------------------------------------------------------
export async function getCompanyBillingSettings(): Promise<CompanyBillingSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'company'));
    if (snap.exists()) {
      const data = snap.data() as Partial<CompanyBillingSettings>;
      return {
        ...DEFAULT_COMPANY_BILLING_SETTINGS,
        ...data,
        id: 'company',
        defaultGstPct:
          data.defaultGstPct !== undefined
            ? Number(data.defaultGstPct)
            : DEFAULT_COMPANY_BILLING_SETTINGS.defaultGstPct,
        defaultPaymentTermsDays:
          data.defaultPaymentTermsDays !== undefined
            ? Number(data.defaultPaymentTermsDays)
            : DEFAULT_COMPANY_BILLING_SETTINGS.defaultPaymentTermsDays,
        isActive: data.isActive ?? true,
        isDeleted: data.isDeleted ?? false,
        createdBy: data.createdBy ?? 'system',
        updatedBy: data.updatedBy ?? 'system',
        createdAt: data.createdAt ?? null,
        updatedAt: data.updatedAt ?? null,
      };
    }
  } catch {
    // Non-blocking fallback to default settings if /settings/company is not yet created
  }
  const locDefaults = buildPlaceholderBillingDefaults();
  return {
    ...DEFAULT_COMPANY_BILLING_SETTINGS,
    ...locDefaults,
    isActive: true,
    isDeleted: false,
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: null,
    updatedAt: null,
  };
}

export async function saveCompanyBillingSettings(
  input: Omit<
    CompanyBillingSettings,
    'id' | 'isActive' | 'isDeleted' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
  >,
  currentUser: UserRecord
): Promise<CompanyBillingSettings> {
  const actorUid = currentUser.uid ?? currentUser.email;
  const ref = doc(db, 'settings', 'company');
  try {
    const existing = await getDoc(ref);
    const derivedState =
      extractGstinStateCode(input.gstin) || input.stateCode.trim().padStart(2, '0') || '29';

    const payloadBase = {
      id: 'company' as const,
      legalName: input.legalName.trim().slice(0, 160),
      tradeName: (input.tradeName || input.legalName).trim().slice(0, 160),
      address: input.address.trim().slice(0, 320),
      stateName: input.stateName.trim().slice(0, 80),
      stateCode: derivedState,
      gstin: input.gstin.trim().toUpperCase().slice(0, 20),
      pan: input.pan.trim().toUpperCase().slice(0, 16),
      email: input.email.trim().slice(0, 160),
      phone: input.phone.trim().slice(0, 32),
      logoUrl: input.logoUrl?.trim() || null,
      bankName: input.bankName.trim().slice(0, 120),
      accountHolder: input.accountHolder.trim().slice(0, 160),
      accountNumber: input.accountNumber.trim().slice(0, 48),
      ifsc: input.ifsc.trim().toUpperCase().slice(0, 20),
      branchName: (input.branchName || '').trim().slice(0, 120),
      defaultClientPrefix: sanitizePrefix(input.defaultClientPrefix, 'INV'),
      defaultVendorPrefix: sanitizePrefix(input.defaultVendorPrefix, 'VND'),
      defaultSubVendorPrefix: sanitizePrefix(input.defaultSubVendorPrefix, 'SVND'),
      defaultGstPct: Math.max(0, Math.min(28, Number(input.defaultGstPct) || 0)),
      defaultPaymentTermsDays: Math.max(
        0,
        Math.min(180, Math.round(Number(input.defaultPaymentTermsDays) || 30))
      ),
      defaultTermsAndConditions: input.defaultTermsAndConditions.trim().slice(0, 1200),
    };

    if (existing.exists()) {
      await updateDoc(ref, {
        ...payloadBase,
        ...buildUpdateAuditFields(actorUid),
      });
    } else {
      await setDoc(ref, {
        ...payloadBase,
        ...buildCreateAuditFields(actorUid),
      });
    }

    await writeAuditLog({
      userId: actorUid,
      action: 'COMPANY_BILLING_SETTINGS_UPDATED',
      entity: 'settings',
      entityId: 'company',
      after: { legalName: payloadBase.legalName, gstin: payloadBase.gstin },
    });

    return {
      ...payloadBase,
      isActive: true,
      isDeleted: false,
      createdBy: actorUid,
      updatedBy: actorUid,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/company');
  }
}

// ---------------------------------------------------------------------------
// SCOPED INVOICE & CREDIT/DEBIT NOTE QUERIES
// ---------------------------------------------------------------------------
export async function listScopedInvoices(currentUser: UserRecord): Promise<InvoiceRecord[]> {
  try {
    let rows: InvoiceRecord[] = [];
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'invoices'), where('isDeleted', '==', false), limit(300))
      );
      rows = snap.docs.map((d) => d.data() as InvoiceRecord);
    } else if (currentUser.orgType === 'client') {
      const snap = await getDocs(
        query(
          collection(db, 'invoices'),
          where('clientId', '==', currentUser.orgId),
          limit(200)
        )
      );
      rows = snap.docs
        .map((d) => d.data() as InvoiceRecord)
        .filter((inv) => !inv.isDeleted && inv.invoiceType === 'CLIENT_INVOICE');
    } else {
      // Vendor & Sub-vendor isolation: strictly ONLY their own statements (partyId == orgId)
      const snap = await getDocs(
        query(collection(db, 'invoices'), where('partyId', '==', currentUser.orgId), limit(200))
      );
      rows = snap.docs
        .map((d) => d.data() as InvoiceRecord)
        .filter((inv) => !inv.isDeleted && inv.invoiceType !== 'CLIENT_INVOICE');
    }

    return rows.sort((a, b) => {
      const mCmp = b.billingMonth.localeCompare(a.billingMonth);
      if (mCmp !== 0) return mCmp;
      return b.invoiceNumber.localeCompare(a.invoiceNumber);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'invoices');
  }
}

export async function listScopedCreditDebitNotes(
  currentUser: UserRecord
): Promise<CreditDebitNoteRecord[]> {
  try {
    let rows: CreditDebitNoteRecord[] = [];
    if (currentUser.orgType === 'platform') {
      const snap = await getDocs(
        query(collection(db, 'creditDebitNotes'), where('isDeleted', '==', false), limit(200))
      );
      rows = snap.docs.map((d) => d.data() as CreditDebitNoteRecord);
    } else if (currentUser.orgType === 'client') {
      const snap = await getDocs(
        query(
          collection(db, 'creditDebitNotes'),
          where('clientId', '==', currentUser.orgId),
          limit(150)
        )
      );
      rows = snap.docs
        .map((d) => d.data() as CreditDebitNoteRecord)
        .filter((n) => !n.isDeleted && n.invoiceType === 'CLIENT_INVOICE');
    } else {
      const snap = await getDocs(
        query(
          collection(db, 'creditDebitNotes'),
          where('partyId', '==', currentUser.orgId),
          limit(150)
        )
      );
      rows = snap.docs
        .map((d) => d.data() as CreditDebitNoteRecord)
        .filter((n) => !n.isDeleted && n.invoiceType !== 'CLIENT_INVOICE');
    }
    return rows.sort((a, b) => b.noteNumber.localeCompare(a.noteNumber));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'creditDebitNotes');
  }
}

// ---------------------------------------------------------------------------
// RE-RATE TRIPS BATCH (FIX MISSING / UNRATED / UNLOCKED TRIPS)
// ---------------------------------------------------------------------------
export async function reRateTripsBatch(params: {
  currentUser: UserRecord;
  trips: TripRecord[];
  rateCards: RateCardRecord[];
  shifts: ShiftRecord[];
  configsMap: Map<string, RosterConfigRecord>;
}): Promise<{ updatedCount: number; newlyBillableCount: number; stillMissingCount: number }> {
  const { currentUser, trips, rateCards, shifts, configsMap } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const actorName = currentUser.name || actorUid;
  const nowIso = new Date().toISOString();
  const shiftMap = new Map(shifts.map((s) => [s.id, s]));

  let updatedCount = 0;
  let newlyBillableCount = 0;
  let stillMissingCount = 0;

  const eligibleTrips = trips.filter(
    (t) =>
      !t.isDeleted &&
      (t.status === 'Completed' || t.status === 'Taxi Deployed') &&
      t.billingStatus !== 'Billed'
  );

  // Batch up to 350 per commit
  for (let i = 0; i < eligibleTrips.length; i += 350) {
    const chunk = eligibleTrips.slice(i, i + 350);
    const batch = writeBatch(db);
    for (const trip of chunk) {
      const cfg = configsMap.get(trip.clientId) ?? null;
      const evalRes = evaluateTripThreeWay({
        trip,
        rateCards,
        shift: shiftMap.get(trip.shiftId) ?? null,
        config: cfg,
        guardRules: cfg?.guardRules,
        lockedBy: actorName,
      });

      const closureApproved = trip.closure?.closureStatus === 'Approved';
      const canLock = evalRes.ratingOk && closureApproved;
      const nextBillingStatus = !evalRes.ratingOk
        ? 'Rate Missing'
        : trip.disputed
        ? 'Disputed'
        : closureApproved
        ? 'Billable'
        : 'Pending';

      batch.update(doc(db, 'trips', trip.id), {
        billingStatus: nextBillingStatus,
        ratingMissingReason: evalRes.snapshot.ratingMissingReason ?? null,
        rateSnapshot: evalRes.snapshot,
        rateLocked: canLock,
        rateLockedAt: canLock ? trip.rateLockedAt ?? nowIso : null,
        rateLockedBy: canLock ? trip.rateLockedBy ?? actorName : null,
        ...buildUpdateAuditFields(actorUid),
      });

      updatedCount += 1;
      if (evalRes.ratingOk) newlyBillableCount += 1;
      else stillMissingCount += 1;
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'trips');
    }
  }

  if (updatedCount > 0) {
    await writeAuditLog({
      userId: actorUid,
      action: 'TRIPS_RERATED_BATCH',
      entity: 'trips',
      entityId: `batch_${updatedCount}`,
      after: { updatedCount, newlyBillableCount, stillMissingCount },
    });
  }

  return { updatedCount, newlyBillableCount, stillMissingCount };
}

// ---------------------------------------------------------------------------
// MONTHLY BILLING RUN VALIDATION & PREVIEW ENGINE
// ---------------------------------------------------------------------------
export function buildBillingRunPreviews(params: {
  billingMonth: string; // YYYY-MM
  invoiceTypes: InvoiceType[]; // e.g. ['CLIENT_INVOICE'] or all 3
  targetPartyId?: string | 'ALL';
  trips: TripRecord[];
  deductions: CabDeductionRecord[];
  clients: ClientRecord[];
  vendors: VendorRecord[];
  rateCards: RateCardRecord[];
  zones: ZoneRecord[];
  vehicleTypes: VehicleTypeRecord[];
  configsMap: Map<string, RosterConfigRecord>;
  companySettings: CompanyBillingSettings;
  existingInvoices: InvoiceRecord[];
  manualAdjustmentsByParty?: Record<string, InvoiceManualAdjustmentInput[]>;
}): {
  previews: BillingRunCandidatePreview[];
  globalIssues: BillingValidationIssue[];
} {
  const {
    billingMonth,
    invoiceTypes,
    targetPartyId = 'ALL',
    trips,
    deductions,
    clients,
    vendors,
    rateCards,
    zones,
    vehicleTypes,
    configsMap,
    companySettings,
    existingInvoices,
    manualAdjustmentsByParty = {},
  } = params;

  const clientMap = new Map(clients.map((c) => [c.id, c]));
  const vendorMap = new Map(vendors.map((v) => [v.id, v]));
  const zoneMap = new Map(zones.map((z) => [z.id, z]));
  const vtMap = new Map(vehicleTypes.map((vt) => [vt.id, vt]));

  const monthTrips = trips.filter((t) => !t.isDeleted && t.date.startsWith(billingMonth));
  const monthDeductions = deductions.filter(
    (d) => !d.isDeleted && d.billingMonth === billingMonth
  );

  const previews: BillingRunCandidatePreview[] = [];
  const globalIssues: BillingValidationIssue[] = [];

  if (!isValidBillingMonth(billingMonth)) {
    globalIssues.push({
      id: 'invalid_billing_month',
      severity: 'ERROR',
      code: 'NO_BILLABLE_TRIPS',
      partyId: 'SYSTEM',
      partyName: 'Billing Run Configuration',
      message: 'Select one specific billing month (YYYY-MM). Blank or "All" periods are not allowed.',
    });
    return { previews: [], globalIssues };
  }

  const profileCheck = validateCompanyBillingProfile(companySettings);
  if (!profileCheck.complete) {
    globalIssues.push({
      id: 'incomplete_company_profile',
      severity: 'ERROR',
      code: 'NO_BILLABLE_TRIPS',
      partyId: 'COMPANY',
      partyName: 'Company GST & Bank Profile',
      message: `Complete Company GST & Bank Profile before generating invoices. Missing: ${profileCheck.missingFields.join(', ')}.`,
      actionLink: '/billing',
    });
  }

  for (const invType of invoiceTypes) {
    // Collect distinct parties present in monthTrips/monthDeductions
    const partyIds = new Set<string>();
    if (targetPartyId !== 'ALL') {
      partyIds.add(targetPartyId);
    } else {
      for (const t of monthTrips) {
        if (invType === 'CLIENT_INVOICE' && t.clientId) partyIds.add(t.clientId);
        if (invType === 'VENDOR_STATEMENT' && t.vendorId) partyIds.add(t.vendorId);
        if (invType === 'SUB_VENDOR_STATEMENT' && t.subVendorId) partyIds.add(t.subVendorId);
      }
      if (invType !== 'CLIENT_INVOICE') {
        for (const d of monthDeductions) {
          if (invType === 'VENDOR_STATEMENT' && d.ownerPartyLevel === 'vendor' && d.ownerPartyId) {
            partyIds.add(d.ownerPartyId);
          }
          if (
            invType === 'SUB_VENDOR_STATEMENT' &&
            d.ownerPartyLevel === 'subvendor' &&
            d.ownerPartyId
          ) {
            partyIds.add(d.ownerPartyId);
          }
        }
      }
    }

    for (const partyId of Array.from(partyIds)) {
      const partyTripsAll = monthTrips.filter((t) => {
        if (invType === 'CLIENT_INVOICE') return t.clientId === partyId;
        if (invType === 'VENDOR_STATEMENT') return t.vendorId === partyId;
        return t.subVendorId === partyId;
      });

      const partyClient = invType === 'CLIENT_INVOICE' ? clientMap.get(partyId) : undefined;
      const partyVendor = invType !== 'CLIENT_INVOICE' ? vendorMap.get(partyId) : undefined;
      const partyName =
        partyClient?.name ||
        partyVendor?.tradeName ||
        partyVendor?.legalName ||
        partyId;

      // Skip already billed trips on THIS invoice type
      const alreadyBilledKey =
        invType === 'CLIENT_INVOICE'
          ? 'billedClientInvoiceId'
          : invType === 'VENDOR_STATEMENT'
          ? 'billedVendorInvoiceId'
          : 'billedSubVendorInvoiceId';

      const unbilledTrips = partyTripsAll.filter((t) => !t[alreadyBilledKey]);

      const warnings: BillingValidationIssue[] = [];
      const blockedErrors: BillingValidationIssue[] = [];

      // Check existing active non-cancelled invoice for same month/type/party
      const duplicateInvoice = existingInvoices.find(
        (inv) =>
          !inv.isDeleted &&
          inv.status !== 'Cancelled' &&
          inv.billingMonth === billingMonth &&
          inv.invoiceType === invType &&
          inv.partyId === partyId
      );
      if (duplicateInvoice) {
        warnings.push({
          id: `dup_${invType}_${partyId}`,
          severity: 'WARNING',
          code: 'NO_BILLABLE_TRIPS',
          partyId,
          partyName,
          message: `An invoice/statement (${duplicateInvoice.invoiceNumber} · ${duplicateInvoice.status}) already exists for ${billingMonth}. Generating another will only include unbilled trips.`,
        });
      }

      const eligibleTrips: TripRecord[] = [];

      for (const t of unbilledTrips) {
        const isCompletedOrTaxi = t.status === 'Completed' || t.status === 'Taxi Deployed';
        if (!isCompletedOrTaxi) {
          if (t.status !== 'Cancelled' && t.status !== 'No-show') {
            warnings.push({
              id: `open_${t.id}`,
              severity: 'WARNING',
              code: 'UNAPPROVED_TRIP',
              partyId,
              partyName,
              tripId: t.id,
              message: `Trip ${t.routeCode || t.routeId} (${t.date}) is still '${t.status}' and excluded.`,
              actionLink: '/trips',
            });
          }
          continue;
        }

        const evalRes = evaluateTripThreeWay({
          trip: t,
          rateCards,
          config: configsMap.get(t.clientId) ?? null,
          lockedBy: 'preview',
        });

        const partyMissing =
          invType === 'CLIENT_INVOICE'
            ? !evalRes.client.found
            : invType === 'VENDOR_STATEMENT'
            ? !evalRes.vendor.found
            : !evalRes.subVendor.found;

        const partyExpiredOnly =
          invType === 'CLIENT_INVOICE'
            ? evalRes.client.expiredCardOnly
            : invType === 'VENDOR_STATEMENT'
            ? evalRes.vendor.expiredCardOnly
            : evalRes.subVendor.expiredCardOnly;

        if (partyExpiredOnly) {
          blockedErrors.push({
            id: `exp_${t.id}_${invType}`,
            severity: 'ERROR',
            code: 'EXPIRED_RATE_CARD',
            partyId,
            partyName,
            tripId: t.id,
            message: `Expired rate card for ${partyName} on ${t.date} (Trip ${t.routeCode || t.routeId}).`,
            actionLink: '/rate-cards',
          });
          continue;
        }

        if (partyMissing || t.billingStatus === 'Rate Missing') {
          blockedErrors.push({
            id: `miss_${t.id}_${invType}`,
            severity: 'ERROR',
            code: 'RATE_MISSING',
            partyId,
            partyName,
            tripId: t.id,
            message: `Rate missing for Trip ${t.routeCode || t.routeId} (${t.date}): ${
              t.ratingMissingReason || evalRes.missingReasons[0] || 'Check slab configuration'
            }`,
            actionLink: '/rate-cards',
          });
          continue;
        }

        if (!t.rateLocked || t.closure?.closureStatus !== 'Approved') {
          blockedErrors.push({
            id: `unapp_${t.id}_${invType}`,
            severity: 'ERROR',
            code: 'UNAPPROVED_TRIP',
            partyId,
            partyName,
            tripId: t.id,
            message: `Unapproved trip ${t.routeCode || t.routeId} (${t.date}): closure must be Approved and rate-locked before billing run.`,
            actionLink: '/trips',
          });
          continue;
        }

        if (invType !== 'CLIENT_INVOICE') {
          const cabEval = evaluateTripCabEligibility({
            trip: t,
            config: configsMap.get(t.clientId) ?? null,
          });
          if (!cabEval.billable) {
            warnings.push({
              id: `cabelig_${t.id}`,
              severity: 'WARNING',
              code: 'UNAPPROVED_TRIP',
              partyId,
              partyName,
              tripId: t.id,
              message: `Trip ${t.routeCode || t.routeId} (${t.date}) excluded for cab billing: ${
                cabEval.exclusionReasons[0] || cabEval.eligibilityStatus
              }`,
              actionLink: '/billing',
            });
            continue;
          }
        }

        // Use latest rateSnapshot if locked, else evaluated snapshot
        eligibleTrips.push(
          t.rateSnapshot
            ? t
            : {
                ...t,
                rateSnapshot: evalRes.snapshot,
              }
        );
      }

      // Deductions validation for Vendor / Sub-vendor
      const partyDeductions =
        invType === 'CLIENT_INVOICE'
          ? []
          : monthDeductions.filter((d) => {
              if (invType === 'VENDOR_STATEMENT') {
                return (
                  d.ownerPartyId === partyId ||
                  (d.ownerPartyLevel === 'subvendor' && d.parentVendorId === partyId)
                );
              }
              return d.ownerPartyId === partyId;
            });

      const approvedDeductions: CabDeductionRecord[] = [];
      for (const d of partyDeductions) {
        if (d.status === 'Pending Approval') {
          warnings.push({
            id: `pded_${d.id}`,
            severity: 'WARNING',
            code: 'PENDING_DEDUCTION',
            partyId,
            partyName,
            deductionId: d.id,
            message: `Cab deduction ${d.vehicleRegNo} (₹${d.amount}) is Pending Approval.`,
            actionLink: '/taxi',
          });
        } else if (d.status === 'Disputed') {
          warnings.push({
            id: `dded_${d.id}`,
            severity: 'WARNING',
            code: 'DISPUTED_DEDUCTION',
            partyId,
            partyName,
            deductionId: d.id,
            message: `Cab deduction ${d.vehicleRegNo} (₹${d.amount}) is Disputed by vendor.`,
            actionLink: '/taxi',
          });
        } else if (d.status === 'Approved') {
          // Check deductTaxiFromParentVendorToo setting for sub-vendor deductions
          if (
            invType === 'VENDOR_STATEMENT' &&
            d.ownerPartyLevel === 'subvendor' &&
            d.parentVendorId === partyId
          ) {
            const cfg = configsMap.get(d.clientId);
            if (!cfg?.deductTaxiFromParentVendorToo) continue;
          }
          approvedDeductions.push(d);
        }
      }

      if (eligibleTrips.length === 0 && approvedDeductions.length === 0) {
        globalIssues.push(...blockedErrors, ...warnings);
        continue;
      }

      const adjustments = manualAdjustmentsByParty[`${invType}__${partyId}`] ?? [];
      const built = buildInvoiceLinesAndAnnexure({
        invoiceType: invType,
        trips: eligibleTrips,
        approvedDeductions,
        manualAdjustments: adjustments,
        zoneMap,
        vehicleTypeMap: vtMap,
        rateCards,
        configsMap,
      });

      const grossBeforeDeductions = Number(
        (built.tripsSubtotal + built.guardChargesSubtotal + built.adjustmentsTotal).toFixed(2)
      );

      // Check whether taxi deduction happens before GST (from first client config or default false)
      const firstTripClientId = eligibleTrips[0]?.clientId ?? approvedDeductions[0]?.clientId ?? '';
      const deductBeforeGst = Boolean(configsMap.get(firstTripClientId)?.deductTaxiBeforeGst);

      const taxableSubtotal = deductBeforeGst
        ? Math.max(0, Number((grossBeforeDeductions - built.deductionsTotal).toFixed(2)))
        : Math.max(0, grossBeforeDeductions);

      const gstApplicable =
        invType === 'CLIENT_INVOICE' ? true : partyVendor?.gstApplicable !== false;
      const gstPct =
        invType === 'CLIENT_INVOICE'
          ? companySettings.defaultGstPct
          : partyVendor?.gstApplicable === false
          ? 0
          : Number(partyVendor?.gstPct ?? companySettings.defaultGstPct);

      const partyGstin = invType === 'CLIENT_INVOICE' ? partyClient?.gst : partyVendor?.gst;
      const supplyType = determineGstSupplyType({
        companyGstin: companySettings.gstin,
        companyStateCode: companySettings.stateCode,
        partyGstin,
        gstApplicable,
      });

      let cgstAmount = 0;
      let sgstAmount = 0;
      let igstAmount = 0;
      if (supplyType === 'INTRA_STATE' && gstPct > 0) {
        cgstAmount = Number(((taxableSubtotal * (gstPct / 2)) / 100).toFixed(2));
        sgstAmount = Number(((taxableSubtotal * (gstPct / 2)) / 100).toFixed(2));
      } else if (supplyType === 'INTER_STATE' && gstPct > 0) {
        igstAmount = Number(((taxableSubtotal * gstPct) / 100).toFixed(2));
      }
      const totalTaxAmount = Number((cgstAmount + sgstAmount + igstAmount).toFixed(2));

      const tdsApplicable =
        invType !== 'CLIENT_INVOICE' && Boolean(partyVendor?.tdsApplicable);
      const tdsPct = tdsApplicable ? Number(partyVendor?.tdsPct ?? 2) : 0;
      // TDS is calculated on taxable base (before GST)
      const tdsAmount = tdsApplicable
        ? Number(((taxableSubtotal * tdsPct) / 100).toFixed(2))
        : 0;

      const postTaxBeforeRound = deductBeforeGst
        ? taxableSubtotal + totalTaxAmount - tdsAmount
        : grossBeforeDeductions + totalTaxAmount - built.deductionsTotal - tdsAmount;

      const preRoundTotal = Math.max(0, Number(postTaxBeforeRound.toFixed(2)));
      const grandTotal = Math.round(preRoundTotal);
      const roundOff = Number((grandTotal - preRoundTotal).toFixed(2));

      globalIssues.push(...blockedErrors, ...warnings);

      previews.push({
        invoiceType: invType,
        partyId,
        partyName,
        clientId: invType === 'CLIENT_INVOICE' ? partyId : eligibleTrips[0]?.clientId ?? null,
        parentVendorId:
          invType === 'SUB_VENDOR_STATEMENT' ? partyVendor?.parentVendorId ?? null : null,
        tripCount: eligibleTrips.length,
        trips: eligibleTrips,
        appliedDeductionIds: approvedDeductions.map((d) => d.id),
        deductionsTotal: built.deductionsTotal,
        groupedLines: built.groupedLines,
        cabAnnexure: built.cabAnnexure,
        tripsSubtotal: built.tripsSubtotal,
        guardChargesSubtotal: built.guardChargesSubtotal,
        adjustmentsTotal: built.adjustmentsTotal,
        taxableSubtotal,
        supplyType,
        gstPct,
        cgstAmount,
        sgstAmount,
        igstAmount,
        tdsApplicable,
        tdsPct,
        tdsAmount,
        roundOff,
        grandTotal,
        amountInWords: formatIndianRupeesInWords(grandTotal),
        warnings,
        blockedErrors,
      });
    }
  }

  return { previews, globalIssues };
}

// ---------------------------------------------------------------------------
// GENERATE MONTHLY INVOICES WITH GAP-FREE ATOMIC NUMBERING
// ---------------------------------------------------------------------------
function getSequenceSeriesRef(prefix: string, financialYear: string) {
  const cleanPrefix = sanitizePrefix(prefix, 'INV');
  const seriesKey = `${cleanPrefix}_${financialYear.replace(/[^0-9-]/g, '')}`;
  return {
    cleanPrefix,
    seriesKey,
    seqRef: doc(db, 'invoiceSequences', seriesKey),
  };
}

export async function generateMonthlyInvoices(params: {
  currentUser: UserRecord;
  billingMonth: string;
  invoiceDate?: string;
  previews: BillingRunCandidatePreview[];
  clients: ClientRecord[];
  vendors: VendorRecord[];
  companySettings: CompanyBillingSettings;
}): Promise<InvoiceRecord[]> {
  const {
    currentUser,
    billingMonth,
    invoiceDate = getBillingMonthEndIso(billingMonth),
    previews,
    clients,
    vendors,
    companySettings,
  } = params;

  if (!isValidBillingMonth(billingMonth)) {
    throw new Error('Select one specific billing month (YYYY-MM) before running billing.');
  }

  const profileCheck = validateCompanyBillingProfile(companySettings);
  if (!profileCheck.complete) {
    throw new Error(
      `Company GST & Bank Profile is incomplete (${profileCheck.missingFields.join(', ')}). Update it before running billing.`
    );
  }

  const blocked = previews.flatMap((p) => p.blockedErrors ?? []);
  if (blocked.length > 0) {
    throw new Error(
      `Cannot run billing while ${blocked.length} blocking trip/rate error(s) remain. Resolve them first.`
    );
  }

  const actorUid = currentUser.uid ?? currentUser.email;
  const fy = getIndianFinancialYear(invoiceDate);
  const clientMap = new Map(clients.map((c) => [c.id, c]));
  const vendorMap = new Map(vendors.map((v) => [v.id, v]));

  const createdInvoices: InvoiceRecord[] = [];

  for (const prev of previews) {
    const cli = prev.invoiceType === 'CLIENT_INVOICE' ? clientMap.get(prev.partyId) : undefined;
    const vnd = prev.invoiceType !== 'CLIENT_INVOICE' ? vendorMap.get(prev.partyId) : undefined;

    const prefix =
      prev.invoiceType === 'CLIENT_INVOICE'
        ? cli?.invoicePrefix || companySettings.defaultClientPrefix
        : prev.invoiceType === 'VENDOR_STATEMENT'
        ? companySettings.defaultVendorPrefix
        : companySettings.defaultSubVendorPrefix;

    const termsDays =
      prev.invoiceType === 'CLIENT_INVOICE'
        ? Number(cli?.paymentTermsDays ?? companySettings.defaultPaymentTermsDays) || 30
        : companySettings.defaultPaymentTermsDays || 30;
    const dueDate = addDaysIso(invoiceDate, termsDays);

    const partySnapshot: InvoicePartySnapshot =
      prev.invoiceType === 'CLIENT_INVOICE'
        ? {
            partyId: prev.partyId,
            partyName: cli?.name || prev.partyName,
            partyCode: cli?.code,
            orgType: 'client',
            gstin: cli?.gst ?? null,
            pan: cli?.pan ?? null,
            stateCode: extractGstinStateCode(cli?.gst) ?? null,
            address: cli?.address ?? null,
            email: cli?.contactPersons?.[0]?.email ?? null,
            phone: cli?.contactPersons?.[0]?.phone ?? null,
            paymentTerms: cli?.paymentTerms ?? `${termsDays} Days`,
            paymentTermsDays: termsDays,
          }
        : {
            partyId: prev.partyId,
            partyName: vnd?.tradeName || vnd?.legalName || prev.partyName,
            partyCode: vnd?.code,
            orgType: vnd?.level === 'subvendor' ? 'subvendor' : 'vendor',
            parentVendorId: vnd?.parentVendorId ?? null,
            gstin: vnd?.gst ?? null,
            pan: vnd?.pan ?? null,
            stateCode: extractGstinStateCode(vnd?.gst) ?? null,
            address: vnd?.address ?? null,
            email: vnd?.email ?? null,
            phone: vnd?.phone ?? null,
            paymentTerms: vnd?.paymentTerms ?? `${termsDays} Days`,
            paymentTermsDays: termsDays,
            tdsApplicable: Boolean(vnd?.tdsApplicable),
            tdsPct: Number(vnd?.tdsPct ?? 0),
            bankName: vnd?.bank?.bankName ?? null,
            accountHolder: vnd?.bank?.accountHolder ?? vnd?.bank?.accountName ?? null,
            accountNumber: vnd?.bank?.accountNumber ?? null,
            ifsc: vnd?.bank?.ifsc ?? null,
          };

    const totalTaxAmount = Number(
      (prev.cgstAmount + prev.sgstAmount + prev.igstAmount).toFixed(2)
    );
    const preRoundTotal = Number((prev.grandTotal - prev.roundOff).toFixed(2));
    const totalKm = Number(prev.cabAnnexure.reduce((s, c) => s + c.totalKm, 0).toFixed(1));
    const { cleanPrefix, seriesKey, seqRef } = getSequenceSeriesRef(prefix, fy);

    try {
      // Allocate the running number AND write the invoice document in ONE atomic transaction
      // so failed writes never burn a sequence number or leave gaps.
      const { invoiceId, invoiceNumber, docPayload } = await runTransaction(db, async (tx) => {
        const snap = await tx.get(seqRef);
        const current = snap.exists() ? Number(snap.data().lastSeq || 0) : 0;
        const nextSeq = current + 1;
        const padded = String(nextSeq).padStart(4, '0');
        const nextInvoiceNumber = `${cleanPrefix}/${fy}/${padded}`;
        const nextInvoiceId = makeBillingDocId('inv', nextInvoiceNumber);
        const invRef = doc(db, 'invoices', nextInvoiceId);

        const payload = {
          id: nextInvoiceId,
          invoiceNumber: nextInvoiceNumber,
          seriesKey,
          financialYear: fy,
          sequenceNumber: nextSeq,
          invoiceType: prev.invoiceType,
          billingMonth,
          invoiceDate,
          dueDate,
          clientId: prev.invoiceType === 'CLIENT_INVOICE' ? prev.partyId : prev.clientId ?? null,
          partyId: prev.partyId,
          partyName: partySnapshot.partyName,
          parentVendorId: prev.parentVendorId ?? null,
          partySnapshot,
          companySnapshot: {
            legalName: companySettings.legalName,
            address: companySettings.address,
            stateCode: extractGstinStateCode(companySettings.gstin) || companySettings.stateCode,
            stateName: companySettings.stateName,
            gstin: companySettings.gstin,
            pan: companySettings.pan,
            email: companySettings.email,
            phone: companySettings.phone,
            logoUrl: companySettings.logoUrl ?? null,
            bankName: companySettings.bankName,
            accountHolder: companySettings.accountHolder,
            accountNumber: companySettings.accountNumber,
            ifsc: companySettings.ifsc,
            branchName: companySettings.branchName ?? '',
            termsAndConditions: companySettings.defaultTermsAndConditions,
          },
          status: 'Draft' as InvoiceStatus,
          groupedLines: prev.groupedLines,
          tripIds: prev.trips.map((t) => t.id),
          appliedDeductionIds: prev.appliedDeductionIds,
          cabAnnexure: prev.cabAnnexure,
          tripCount: prev.tripCount,
          totalKm,
          tripsSubtotal: prev.tripsSubtotal,
          guardChargesSubtotal: prev.guardChargesSubtotal,
          deductionsTotal: prev.deductionsTotal,
          adjustmentsTotal: prev.adjustmentsTotal,
          taxableSubtotal: prev.taxableSubtotal,
          supplyType: prev.supplyType,
          gstPct: prev.gstPct,
          cgstPct: prev.supplyType === 'INTRA_STATE' ? Number((prev.gstPct / 2).toFixed(2)) : 0,
          cgstAmount: prev.cgstAmount,
          sgstPct: prev.supplyType === 'INTRA_STATE' ? Number((prev.gstPct / 2).toFixed(2)) : 0,
          sgstAmount: prev.sgstAmount,
          igstPct: prev.supplyType === 'INTER_STATE' ? prev.gstPct : 0,
          igstAmount: prev.igstAmount,
          totalTaxAmount,
          tdsApplicable: prev.tdsApplicable,
          tdsPct: prev.tdsPct,
          tdsAmount: prev.tdsAmount,
          preRoundTotal,
          roundOff: prev.roundOff,
          grandTotal: prev.grandTotal,
          amountInWords: prev.amountInWords,
          creditDebitAdjustmentTotal: 0,
          netPayableAmount: prev.grandTotal,
          paidAmount: 0,
          outstandingAmount: prev.grandTotal,
          payments: [] as InvoicePaymentRecord[],
          disputes: [] as InvoiceDisputeLine[],
          hasOpenDispute: false,
          approvedAt: null,
          approvedBy: null,
          approvedByName: null,
          sentAt: null,
          sentBy: null,
          cancelledAt: null,
          cancelledBy: null,
          cancellationReason: null,
          notes: null,
          ...buildCreateAuditFields(actorUid),
        };

        tx.set(seqRef, {
          id: seriesKey,
          seriesKey,
          prefix: cleanPrefix,
          financialYear: fy,
          lastSeq: nextSeq,
          updatedBy: actorUid,
          updatedAt: new Date().toISOString(),
        });
        tx.set(invRef, payload);

        return {
          invoiceId: nextInvoiceId,
          invoiceNumber: nextInvoiceNumber,
          docPayload: payload,
        };
      });

      // Mark included trips with per-ledger billed pointer to prevent duplicate billing
      const billedField =
        prev.invoiceType === 'CLIENT_INVOICE'
          ? 'billedClientInvoiceId'
          : prev.invoiceType === 'VENDOR_STATEMENT'
          ? 'billedVendorInvoiceId'
          : 'billedSubVendorInvoiceId';

      for (let i = 0; i < prev.trips.length; i += 350) {
        const chunk = prev.trips.slice(i, i + 350);
        const batch = writeBatch(db);
        for (const t of chunk) {
          batch.update(doc(db, 'trips', t.id), {
            [billedField]: invoiceId,
            billingStatus:
              prev.invoiceType === 'CLIENT_INVOICE' ? 'Billed' : t.billingStatus ?? 'Billable',
            ...buildUpdateAuditFields(actorUid),
          });
        }
        await batch.commit();
      }

      await writeAuditLog({
        userId: actorUid,
        action: 'INVOICE_GENERATED',
        entity: 'invoices',
        entityId: invoiceId,
        after: {
          invoiceNumber,
          invoiceType: prev.invoiceType,
          partyId: prev.partyId,
          billingMonth,
          tripCount: prev.tripCount,
          grandTotal: prev.grandTotal,
        },
      });

      void listActivePortalUsersForOrgs({
        includePlatformAdmins: true,
        clientId: prev.invoiceType === 'CLIENT_INVOICE' ? prev.partyId : null,
        vendorIds:
          prev.invoiceType !== 'CLIENT_INVOICE'
            ? [prev.partyId, ...(prev.parentVendorId ? [prev.parentVendorId] : [])]
            : [],
      }).then((recipients) =>
        emitDomainNotification({
          eventType: 'INVOICE_GENERATED',
          actorUid,
          recipients: recipients.map((u) => ({ uid: u.uid, name: u.name || u.email })),
          vars: {
            invoiceNumber,
            partyName: partySnapshot.partyName,
            billingMonth,
            amount: `₹${prev.grandTotal.toLocaleString('en-IN')}`,
          },
          link: '/billing',
          fallbackTitle: `Invoice ${invoiceNumber} generated`,
          fallbackMessage: `${invoiceNumber} for ${partySnapshot.partyName} (${billingMonth}) generated for ₹${prev.grandTotal.toLocaleString('en-IN')}.`,
          excludeActor: true,
        })
      );

      createdInvoices.push({
        ...(docPayload as unknown as InvoiceRecord),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `invoices/${seriesKey}`);
    }
  }

  return createdInvoices;
}

// ---------------------------------------------------------------------------
// INVOICE LIFECYCLE TRANSITIONS (DRAFT -> UNDER REVIEW -> APPROVED -> SENT -> CANCELLED)
// ---------------------------------------------------------------------------
export async function transitionInvoiceStatus(params: {
  currentUser: UserRecord;
  invoice: InvoiceRecord;
  nextStatus: 'Under Review' | 'Approved' | 'Sent' | 'Cancelled';
  reason?: string;
}): Promise<void> {
  const { currentUser, invoice, nextStatus, reason } = params;
  const actorUid = currentUser.uid ?? currentUser.email;
  const actorName = currentUser.name || actorUid;
  const nowIso = new Date().toISOString();

  if (invoice.status === 'Paid' || invoice.status === 'Cancelled') {
    throw new Error(`Cannot change status of a ${invoice.status} invoice.`);
  }
  if (
    nextStatus === 'Cancelled' &&
    ['Approved', 'Sent', 'Partially Paid', 'Paid'].includes(invoice.status)
  ) {
    throw new Error(
      'Approved invoices are read-only and cannot be cancelled. Issue a Credit Note for any adjustments.'
    );
  }
  if (nextStatus === 'Cancelled' && invoice.paidAmount > 0) {
    throw new Error('Cannot cancel an invoice that already has recorded payments.');
  }

  const updates: Record<string, unknown> = {
    status: nextStatus,
    ...buildUpdateAuditFields(actorUid),
  };

  if (nextStatus === 'Approved') {
    updates.approvedAt = nowIso;
    updates.approvedBy = actorUid;
    updates.approvedByName = actorName;
  } else if (nextStatus === 'Sent') {
    if (invoice.status === 'Draft' || invoice.status === 'Under Review') {
      throw new Error('Approve the invoice before marking it Sent.');
    }
    updates.sentAt = nowIso;
    updates.sentBy = actorUid;
  } else if (nextStatus === 'Cancelled') {
    updates.cancelledAt = nowIso;
    updates.cancelledBy = actorUid;
    updates.cancellationReason = (reason || 'Cancelled by billing manager').trim().slice(0, 300);
  }

  try {
    await updateDoc(doc(db, 'invoices', invoice.id), updates);

    // When Approved: mark linked Phase 9D CabDeductions as Applied to this invoiceNumber
    if (nextStatus === 'Approved' && invoice.appliedDeductionIds.length > 0) {
      const dedBatch = writeBatch(db);
      for (const dedId of invoice.appliedDeductionIds) {
        dedBatch.update(doc(db, 'cabDeductions', dedId), {
          status: 'Applied',
          appliedInvoiceId: invoice.invoiceNumber,
          appliedAt: nowIso,
          ...buildUpdateAuditFields(actorUid),
        });
      }
      await dedBatch.commit();
    }

    // When Cancelled: release trip billed pointers so trips can be re-billed in another run
    if (nextStatus === 'Cancelled' && invoice.tripIds.length > 0) {
      const billedField =
        invoice.invoiceType === 'CLIENT_INVOICE'
          ? 'billedClientInvoiceId'
          : invoice.invoiceType === 'VENDOR_STATEMENT'
          ? 'billedVendorInvoiceId'
          : 'billedSubVendorInvoiceId';

      for (let i = 0; i < invoice.tripIds.length; i += 350) {
        const chunk = invoice.tripIds.slice(i, i + 350);
        const batch = writeBatch(db);
        for (const tripId of chunk) {
          batch.update(doc(db, 'trips', tripId), {
            [billedField]: null,
            ...(invoice.invoiceType === 'CLIENT_INVOICE' ? { billingStatus: 'Billable' } : {}),
            ...buildUpdateAuditFields(actorUid),
          });
        }
        await batch.commit();
      }
    }

    await writeAuditLog({
      userId: actorUid,
      action: `INVOICE_STATUS_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
      entity: 'invoices',
      entityId: invoice.id,
      before: { status: invoice.status },
      after: { status: nextStatus, reason: reason ?? null },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoice.id}`);
  }
}

// ---------------------------------------------------------------------------
// RECORD PAYMENT AGAINST INVOICE
// ---------------------------------------------------------------------------
export async function recordInvoicePayment(params: {
  currentUser: UserRecord;
  invoice: InvoiceRecord;
  date: string;
  amount: number;
  mode: PaymentMode;
  reference: string;
  remarks?: string;
}): Promise<void> {
  const { currentUser, invoice, date, amount, mode, reference, remarks } = params;
  if (!['Approved', 'Sent', 'Partially Paid'].includes(invoice.status)) {
    throw new Error('Payments can only be recorded after invoice approval.');
  }
  const cleanAmt = Number(Number(amount).toFixed(2));
  if (!(cleanAmt > 0)) {
    throw new Error('Payment amount must be greater than ₹0.');
  }
  if (!reference.trim()) {
    throw new Error('Enter a UTR / Cheque / Reference number.');
  }

  const actorUid = currentUser.uid ?? currentUser.email;
  const actorName = currentUser.name || actorUid;

  const entry: InvoicePaymentRecord = {
    id: makeBillingDocId('pay', invoice.invoiceNumber),
    date: date.slice(0, 10),
    amount: cleanAmt,
    mode,
    reference: reference.trim().slice(0, 80),
    remarks: remarks?.trim() ? remarks.trim().slice(0, 240) : null,
    recordedBy: actorUid,
    recordedByName: actorName,
    recordedAt: new Date().toISOString(),
  };

  const nextPayments = [...(invoice.payments ?? []), entry];
  const nextPaid = Number(nextPayments.reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2));
  const netPayable = Number(invoice.netPayableAmount ?? invoice.grandTotal);
  const nextOutstanding = Math.max(0, Number((netPayable - nextPaid).toFixed(2)));
  const nextStatus: InvoiceStatus = nextOutstanding <= 0.5 ? 'Paid' : 'Partially Paid';

  try {
    await updateDoc(doc(db, 'invoices', invoice.id), {
      payments: nextPayments,
      paidAmount: nextPaid,
      outstandingAmount: nextOutstanding,
      status: nextStatus,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'INVOICE_PAYMENT_RECORDED',
      entity: 'invoices',
      entityId: invoice.id,
      after: { amount: cleanAmt, mode, reference: entry.reference, nextStatus, nextOutstanding },
    });

    void listActivePortalUsersForOrgs({
      includePlatformAdmins: true,
      clientId: invoice.invoiceType === 'CLIENT_INVOICE' ? invoice.partyId : null,
      vendorIds:
        invoice.invoiceType !== 'CLIENT_INVOICE'
          ? [invoice.partyId, ...(invoice.parentVendorId ? [invoice.parentVendorId] : [])]
          : [],
    }).then((recipients) =>
      emitDomainNotification({
        eventType: 'PAYMENT_RECORDED',
        actorUid,
        recipients: recipients.map((u) => ({ uid: u.uid, name: u.name || u.email })),
        vars: {
          invoiceNumber: invoice.invoiceNumber,
          partyName: invoice.partyName,
          amount: `₹${cleanAmt.toLocaleString('en-IN')}`,
          outstandingAmount: `₹${nextOutstanding.toLocaleString('en-IN')}`,
        },
        link: '/billing',
        fallbackTitle: `Payment recorded for ${invoice.invoiceNumber}`,
        fallbackMessage: `Payment of ₹${cleanAmt.toLocaleString('en-IN')} recorded for ${invoice.invoiceNumber}. Balance: ₹${nextOutstanding.toLocaleString('en-IN')}.`,
        excludeActor: true,
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoice.id}`);
  }
}

// ---------------------------------------------------------------------------
// DISPUTE WORKFLOW (CLIENT / VENDOR / SUB-VENDOR RAISE -> PLATFORM RESOLVE)
// ---------------------------------------------------------------------------
export async function raiseInvoiceDispute(params: {
  currentUser: UserRecord;
  invoice: InvoiceRecord;
  lineId?: string | null;
  lineDescription?: string | null;
  vehicleRegNo?: string | null;
  reason: string;
  disputedAmount?: number | null;
}): Promise<void> {
  const { currentUser, invoice, lineId, lineDescription, vehicleRegNo, reason, disputedAmount } =
    params;
  if (reason.trim().length < 6) {
    throw new Error('Enter a clear reason (at least 6 characters) for the dispute.');
  }
  const actorUid = currentUser.uid ?? currentUser.email;
  const newDispute: InvoiceDisputeLine = {
    id: makeBillingDocId('dsp', invoice.invoiceNumber),
    lineId: lineId ?? null,
    lineDescription: lineDescription ?? null,
    vehicleRegNo: vehicleRegNo ?? null,
    reason: reason.trim().slice(0, 360),
    disputedAmount: typeof disputedAmount === 'number' ? Number(disputedAmount.toFixed(2)) : null,
    raisedByUid: actorUid,
    raisedByName: currentUser.name || actorUid,
    raisedByOrgType: currentUser.orgType,
    raisedAt: new Date().toISOString(),
    status: 'Open',
    resolutionRemark: null,
    resolvedByUid: null,
    resolvedByName: null,
    resolvedAt: null,
  };

  const nextDisputes = [...(invoice.disputes ?? []), newDispute];
  const hasOpen = nextDisputes.some((d) => d.status === 'Open' || d.status === 'Under Review');

  try {
    await updateDoc(doc(db, 'invoices', invoice.id), {
      disputes: nextDisputes,
      hasOpenDispute: hasOpen,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'INVOICE_DISPUTE_RAISED',
      entity: 'invoices',
      entityId: invoice.id,
      after: { disputeId: newDispute.id, lineDescription: lineDescription ?? 'Invoice', reason },
    });

    void listActivePortalUsersForOrgs({
      includePlatformAdmins: true,
      clientId: invoice.invoiceType === 'CLIENT_INVOICE' ? invoice.partyId : null,
      vendorIds:
        invoice.invoiceType !== 'CLIENT_INVOICE'
          ? [invoice.partyId, ...(invoice.parentVendorId ? [invoice.parentVendorId] : [])]
          : [],
    }).then((recipients) =>
      emitDomainNotification({
        eventType: 'DISPUTE_RAISED',
        actorUid,
        recipients: recipients.map((u) => ({ uid: u.uid, name: u.name || u.email })),
        vars: {
          invoiceNumber: invoice.invoiceNumber,
          partyName: invoice.partyName,
          reason: newDispute.reason,
        },
        link: '/billing',
        fallbackTitle: `Dispute raised on ${invoice.invoiceNumber}`,
        fallbackMessage: `Dispute raised on ${invoice.invoiceNumber} (${invoice.partyName}): ${newDispute.reason}`,
        excludeActor: true,
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoice.id}`);
  }
}

export async function resolveInvoiceDispute(params: {
  currentUser: UserRecord;
  invoice: InvoiceRecord;
  disputeId: string;
  resolutionStatus: Exclude<InvoiceDisputeStatus, 'Open'>;
  resolutionRemark: string;
}): Promise<void> {
  const { currentUser, invoice, disputeId, resolutionStatus, resolutionRemark } = params;
  if (resolutionRemark.trim().length < 4) {
    throw new Error('Enter a resolution remark.');
  }
  const actorUid = currentUser.uid ?? currentUser.email;
  const actorName = currentUser.name || actorUid;
  const nowIso = new Date().toISOString();

  const nextDisputes = (invoice.disputes ?? []).map((d) =>
    d.id === disputeId
      ? {
          ...d,
          status: resolutionStatus,
          resolutionRemark: resolutionRemark.trim().slice(0, 360),
          resolvedByUid: actorUid,
          resolvedByName: actorName,
          resolvedAt: nowIso,
        }
      : d
  );
  const hasOpen = nextDisputes.some((d) => d.status === 'Open' || d.status === 'Under Review');

  try {
    await updateDoc(doc(db, 'invoices', invoice.id), {
      disputes: nextDisputes,
      hasOpenDispute: hasOpen,
      ...buildUpdateAuditFields(actorUid),
    });

    await writeAuditLog({
      userId: actorUid,
      action: 'INVOICE_DISPUTE_RESOLVED',
      entity: 'invoices',
      entityId: invoice.id,
      after: { disputeId, resolutionStatus, resolutionRemark },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoice.id}`);
  }
}

// ---------------------------------------------------------------------------
// POST-APPROVAL CREDIT / DEBIT NOTES (/creditDebitNotes/{noteId})
// ---------------------------------------------------------------------------
export async function createAndApplyCreditDebitNote(params: {
  currentUser: UserRecord;
  invoice: InvoiceRecord;
  kind: CreditDebitNoteKind;
  baseAmount: number;
  reason: string;
}): Promise<CreditDebitNoteRecord> {
  const { currentUser, invoice, kind, baseAmount, reason } = params;
  if (
    !['Approved', 'Sent', 'Partially Paid', 'Paid'].includes(invoice.status)
  ) {
    throw new Error(
      'Credit/Debit Notes can only be issued against Approved or Sent invoices (edit Draft invoices directly or regenerate).'
    );
  }
  const cleanBase = Number(Number(baseAmount).toFixed(2));
  if (!(cleanBase > 0)) {
    throw new Error('Note base amount must be greater than ₹0.');
  }
  if (reason.trim().length < 5) {
    throw new Error('Provide a clear justification for the Credit / Debit Note.');
  }

  const actorUid = currentUser.uid ?? currentUser.email;
  const nowIso = new Date().toISOString();
  const fy = getIndianFinancialYear(nowIso.slice(0, 10));
  const prefix = kind === 'CREDIT_NOTE' ? 'CN' : 'DN';
  const { cleanPrefix, seriesKey, seqRef } = getSequenceSeriesRef(prefix, fy);

  const gstPct = Number(invoice.gstPct || 0);
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;
  if (invoice.supplyType === 'INTRA_STATE' && gstPct > 0) {
    cgstAmount = Number(((cleanBase * (gstPct / 2)) / 100).toFixed(2));
    sgstAmount = Number(((cleanBase * (gstPct / 2)) / 100).toFixed(2));
  } else if (invoice.supplyType === 'INTER_STATE' && gstPct > 0) {
    igstAmount = Number(((cleanBase * gstPct) / 100).toFixed(2));
  }
  const totalAmount = Number((cleanBase + cgstAmount + sgstAmount + igstAmount).toFixed(2));
  const signedImpact = kind === 'CREDIT_NOTE' ? -totalAmount : totalAmount;

  try {
    const { noteId, noteNumber, notePayload, nextNetPayable } = await runTransaction(
      db,
      async (tx) => {
        const seqSnap = await tx.get(seqRef);
        const invRef = doc(db, 'invoices', invoice.id);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists()) {
          throw new Error('Invoice document not found.');
        }
        const liveInv = invSnap.data() as InvoiceRecord;
        const currentSeq = seqSnap.exists() ? Number(seqSnap.data().lastSeq || 0) : 0;
        const nextSeq = currentSeq + 1;
        const nextNoteNumber = `${cleanPrefix}/${fy}/${String(nextSeq).padStart(4, '0')}`;
        const nextNoteId = makeBillingDocId('cdn', nextNoteNumber);

        const payload = {
          id: nextNoteId,
          noteNumber: nextNoteNumber,
          financialYear: fy,
          kind,
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          invoiceType: invoice.invoiceType,
          billingMonth: invoice.billingMonth,
          clientId: invoice.clientId ?? null,
          partyId: invoice.partyId,
          partyName: invoice.partyName,
          parentVendorId: invoice.parentVendorId ?? null,
          reason: reason.trim().slice(0, 360),
          baseAmount: cleanBase,
          supplyType: invoice.supplyType,
          gstPct,
          cgstAmount,
          sgstAmount,
          igstAmount,
          totalAmount,
          status: 'Applied' as const,
          approvedBy: actorUid,
          approvedAt: nowIso,
          appliedAt: nowIso,
          ...buildCreateAuditFields(actorUid),
        };

        const adjTotal = Number(
          ((liveInv.creditDebitAdjustmentTotal ?? 0) + signedImpact).toFixed(2)
        );
        const netPayable = Math.max(0, Number((liveInv.grandTotal + adjTotal).toFixed(2)));
        const outstanding = Math.max(0, Number((netPayable - liveInv.paidAmount).toFixed(2)));
        const nextStatus: InvoiceStatus =
          liveInv.status === 'Paid' && outstanding > 0.5
            ? 'Partially Paid'
            : outstanding <= 0.5 && liveInv.paidAmount > 0
            ? 'Paid'
            : liveInv.status;

        tx.set(seqRef, {
          id: seriesKey,
          seriesKey,
          prefix: cleanPrefix,
          financialYear: fy,
          lastSeq: nextSeq,
          updatedBy: actorUid,
          updatedAt: nowIso,
        });
        tx.set(doc(db, 'creditDebitNotes', nextNoteId), payload);
        tx.update(invRef, {
          creditDebitAdjustmentTotal: adjTotal,
          netPayableAmount: netPayable,
          outstandingAmount: outstanding,
          status: nextStatus,
          ...buildUpdateAuditFields(actorUid),
        });

        return {
          noteId: nextNoteId,
          noteNumber: nextNoteNumber,
          notePayload: payload,
          nextNetPayable: netPayable,
        };
      }
    );

    await writeAuditLog({
      userId: actorUid,
      action: `${kind}_APPLIED`,
      entity: 'creditDebitNotes',
      entityId: noteId,
      after: { noteNumber, invoiceNumber: invoice.invoiceNumber, totalAmount, nextNetPayable },
    });

    return notePayload as unknown as CreditDebitNoteRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `creditDebitNotes/${seriesKey}`);
  }
}
