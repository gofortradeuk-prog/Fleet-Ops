import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Plus,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import {
  extractGstinStateCode,
  formatInr,
  getBillingMonthEndIso,
  isValidBillingMonth,
  validateCompanyBillingProfile,
} from '../../lib/billingMath';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  buildBillingRunPreviews,
  generateMonthlyInvoices,
} from '../../services/billing.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type {
  CompanyBillingSettings,
  InvoiceManualAdjustmentInput,
  InvoiceRecord,
  InvoiceType,
} from '../../types/billing';
import type { VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';
import type { CabDeductionRecord } from '../../types/taxi';

interface BillingRunWizardModalProps {
  open: boolean;
  onClose: () => void;
  currentUser: UserRecord;
  defaultBillingMonth: string;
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
  onGenerated: (created: InvoiceRecord[]) => Promise<void>;
  onNavigateTab?: (tab: 'COMPANY_PROFILE' | 'RATING') => void;
}

type RunLedgerMode = 'ALL' | InvoiceType;

export const BillingRunWizardModal: React.FC<BillingRunWizardModalProps> = ({
  open,
  onClose,
  currentUser,
  defaultBillingMonth,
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
  onGenerated,
  onNavigateTab,
}) => {
  const { showToast } = useToast();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [billingMonth, setBillingMonth] = useState<string>(defaultBillingMonth);
  const [invoiceDate, setInvoiceDate] = useState<string>(() =>
    getBillingMonthEndIso(defaultBillingMonth)
  );
  const [ledgerMode, setLedgerMode] = useState<RunLedgerMode>('ALL');
  const [targetPartyId, setTargetPartyId] = useState<string>('ALL');
  const [excludedKeys, setExcludedKeys] = useState<Set<string>>(new Set());
  const [manualAdjByKey, setManualAdjByKey] = useState<
    Record<string, InvoiceManualAdjustmentInput[]>
  >({});
  const [newAdjKey, setNewAdjKey] = useState<string>('');
  const [newAdjDesc, setNewAdjDesc] = useState<string>('');
  const [newAdjAmt, setNewAdjAmt] = useState<string>('');
  const [newAdjKind, setNewAdjKind] = useState<'ADJUSTMENT' | 'ADVANCE'>('ADJUSTMENT');
  const [generating, setGenerating] = useState(false);

  const invoiceTypes: InvoiceType[] = useMemo(() => {
    if (ledgerMode === 'ALL') {
      return ['CLIENT_INVOICE', 'VENDOR_STATEMENT', 'SUB_VENDOR_STATEMENT'];
    }
    return [ledgerMode];
  }, [ledgerMode]);

  const partyOptions = useMemo(() => {
    if (ledgerMode === 'CLIENT_INVOICE') {
      return clients
        .filter((c) => !c.isDeleted)
        .map((c) => ({ id: c.id, label: `${c.name} (${c.code})` }));
    }
    if (ledgerMode === 'VENDOR_STATEMENT') {
      return vendors
        .filter((v) => !v.isDeleted && v.level === 'vendor')
        .map((v) => ({ id: v.id, label: `${v.tradeName || v.legalName} (${v.code})` }));
    }
    if (ledgerMode === 'SUB_VENDOR_STATEMENT') {
      return vendors
        .filter((v) => !v.isDeleted && v.level === 'subvendor')
        .map((v) => ({ id: v.id, label: `${v.tradeName || v.legalName} (${v.code})` }));
    }
    return [];
  }, [ledgerMode, clients, vendors]);

  const { previews, globalIssues } = useMemo(() => {
    if (!open) return { previews: [], globalIssues: [] };
    return buildBillingRunPreviews({
      billingMonth,
      invoiceTypes,
      targetPartyId: ledgerMode === 'ALL' ? 'ALL' : targetPartyId,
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
      manualAdjustmentsByParty: manualAdjByKey,
    });
  }, [
    open,
    billingMonth,
    invoiceTypes,
    ledgerMode,
    targetPartyId,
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
    manualAdjByKey,
  ]);

  const selectedPreviews = useMemo(
    () => previews.filter((p) => !excludedKeys.has(`${p.invoiceType}__${p.partyId}`)),
    [previews, excludedKeys]
  );

  const validMonth = isValidBillingMonth(billingMonth);
  const profileCheck = useMemo(
    () => validateCompanyBillingProfile(companySettings),
    [companySettings]
  );

  const errorIssues = useMemo(
    () => globalIssues.filter((i) => i.severity === 'ERROR'),
    [globalIssues]
  );
  const warningIssues = useMemo(
    () => globalIssues.filter((i) => i.severity === 'WARNING'),
    [globalIssues]
  );

  const unapprovedErrors = useMemo(
    () => errorIssues.filter((i) => i.code === 'UNAPPROVED_TRIP'),
    [errorIssues]
  );
  const rateMissingErrors = useMemo(
    () =>
      errorIssues.filter(
        (i) => i.code === 'RATE_MISSING' || i.code === 'EXPIRED_RATE_CARD'
      ),
    [errorIssues]
  );

  const blockerChecklist = useMemo(
    () => [
      {
        id: 'month',
        label: 'One specific billing month selected',
        passed: validMonth,
        detail: validMonth
          ? `Selected period: ${billingMonth}`
          : 'Pick a single YYYY-MM month (blank or "All" periods are blocked).',
        actionType: null as null | 'PROFILE' | 'RATING' | 'TRIPS',
      },
      {
        id: 'profile',
        label: 'Company GST & Bank Profile complete',
        passed: profileCheck.complete,
        detail: profileCheck.complete
          ? `${companySettings.legalName} · GSTIN ${companySettings.gstin} · Bank ${companySettings.bankName}`
          : `Missing / unconfirmed: ${profileCheck.missingFields.join(', ')}`,
        actionType: profileCheck.complete ? null : ('PROFILE' as const),
      },
      {
        id: 'unapproved',
        label: 'No unapproved trips in period',
        passed: validMonth && unapprovedErrors.length === 0,
        detail: !validMonth
          ? 'Select a valid month first to check trip approvals.'
          : unapprovedErrors.length === 0
          ? 'All completed/taxi trips in scope are approved & rate-locked.'
          : `${unapprovedErrors.length} trip(s) are not yet Approved & rate-locked.`,
        actionType: unapprovedErrors.length > 0 ? ('TRIPS' as const) : null,
      },
      {
        id: 'rates',
        label: 'No Rate Missing / expired rate cards',
        passed: validMonth && rateMissingErrors.length === 0,
        detail: !validMonth
          ? 'Select a valid month first to check rate coverage.'
          : rateMissingErrors.length === 0
          ? 'Every trip in scope matched a valid active rate card.'
          : `${rateMissingErrors.length} trip(s) have Rate Missing or an expired rate card.`,
        actionType: rateMissingErrors.length > 0 ? ('RATING' as const) : null,
      },
    ],
    [
      validMonth,
      billingMonth,
      profileCheck,
      companySettings.legalName,
      companySettings.gstin,
      companySettings.bankName,
      unapprovedErrors.length,
      rateMissingErrors.length,
    ]
  );

  const hasBlockers = blockerChecklist.some((item) => !item.passed);
  const canAdvanceFromStep =
    step === 1
      ? validMonth
      : step === 3
      ? !hasBlockers
      : true;

  if (!open) return null;

  const handleAddAdjustment = () => {
    const amt = Number(newAdjAmt);
    if (!newAdjKey || !newAdjDesc.trim() || !Number.isFinite(amt) || amt === 0) return;
    const signed = newAdjKind === 'ADVANCE' ? -Math.abs(amt) : amt;
    setManualAdjByKey((prev) => ({
      ...prev,
      [newAdjKey]: [
        ...(prev[newAdjKey] ?? []),
        {
          description: newAdjDesc.trim(),
          lineKind: newAdjKind,
          amount: signed,
        },
      ],
    }));
    setNewAdjDesc('');
    setNewAdjAmt('');
  };

  const handleGenerate = async () => {
    if (selectedPreviews.length === 0 || hasBlockers) return;
    setGenerating(true);
    try {
      const created = await generateMonthlyInvoices({
        currentUser,
        billingMonth,
        invoiceDate,
        previews: selectedPreviews,
        clients,
        vendors,
        companySettings,
      });
      await onGenerated(created);
      showToast({
        title: `Generated ${created.length} Draft Document${created.length === 1 ? '' : 's'}`,
        description: created.map((c) => c.invoiceNumber).slice(0, 4).join(', '),
        variant: 'success',
      });
      onClose();
    } catch (err) {
      showToast({
        title: 'Failed to generate invoices',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Monthly Billing Run Wizard
            </h2>
            <p className="text-xs text-slate-500">
              Step {step} of 4 ·{' '}
              {step === 1
                ? 'Choose Billing Month & Ledger'
                : step === 2
                ? 'Choose Party Scope'
                : step === 3
                ? 'Validate Exceptions & Unapproved Trips'
                : 'Preview Tax Breakup & Generate Invoices'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Step Bar */}
        <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50 text-xs">
          {[
            { n: 1, label: '1. Month & Ledger' },
            { n: 2, label: '2. Client / Vendor' },
            { n: 3, label: '3. Validation' },
            { n: 4, label: '4. Preview & Generate' },
          ].map((s) => (
            <div
              key={s.n}
              className={`px-4 py-2.5 font-medium ${
                step === s.n
                  ? 'border-b-2 border-slate-900 bg-white text-slate-900 font-semibold'
                  : step > s.n
                  ? 'text-emerald-700'
                  : 'text-slate-400'
              }`}
            >
              {s.label}
            </div>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {step === 1 && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Billing Month <span className="text-rose-600">*</span>
                </label>
                <input
                  type="month"
                  required
                  value={billingMonth}
                  onChange={(e) => {
                    const val = e.target.value;
                    setBillingMonth(val);
                    if (val) setInvoiceDate(getBillingMonthEndIso(val));
                  }}
                  className={`mt-1.5 w-full rounded-lg border px-3 py-2 text-sm font-mono ${
                    validMonth ? 'border-slate-300' : 'border-rose-400 bg-rose-50/40'
                  }`}
                />
                {!validMonth && (
                  <p className="mt-1 text-[11px] font-medium text-rose-700">
                    Required: select exactly one month (YYYY-MM).
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Invoice / Statement Date
                </label>
                <input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-2">
                  Document Series to Generate
                </label>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    {
                      id: 'ALL' as const,
                      title: 'Bulk All Eligible (Client + Vendor + Sub-vendor)',
                      desc: 'Generates one invoice per client and one payable statement per vendor/sub-vendor.',
                    },
                    {
                      id: 'CLIENT_INVOICE' as const,
                      title: 'Client Tax Invoices Only',
                      desc: 'Generate receivable Tax Invoices for corporate clients.',
                    },
                    {
                      id: 'VENDOR_STATEMENT' as const,
                      title: 'Vendor Payable Statements Only',
                      desc: 'Generate primary vendor payable statements with approved cab deductions & TDS.',
                    },
                    {
                      id: 'SUB_VENDOR_STATEMENT' as const,
                      title: 'Sub-Vendor Payable Statements Only',
                      desc: 'Generate sub-vendor payable statements isolated from parent vendor.',
                    },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setLedgerMode(opt.id);
                        setTargetPartyId('ALL');
                      }}
                      className={`rounded-xl border p-3.5 text-left transition ${
                        ledgerMode === opt.id
                          ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-xs font-semibold text-slate-900">{opt.title}</p>
                      <p className="mt-1 text-[11px] text-slate-500">{opt.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Pre-run Blocker Checklist Preview */}
              <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <ShieldAlert className="h-4 w-4 text-slate-700" />
                    Monthly Billing Run Pre-Flight Checklist
                  </p>
                  <span
                    className={`text-[11px] font-semibold ${
                      hasBlockers ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {hasBlockers ? 'Blocked — resolve items below' : 'All checks passed'}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {blockerChecklist.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <div className="flex items-start gap-2">
                        {item.passed ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                        ) : (
                          <XCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                        )}
                        <div>
                          <p className="font-semibold text-slate-900">{item.label}</p>
                          <p className="text-[11px] text-slate-600">{item.detail}</p>
                        </div>
                      </div>
                      {!item.passed && item.actionType === 'PROFILE' && onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateTab('COMPANY_PROFILE');
                          }}
                          className="shrink-0 font-semibold text-teal-700 hover:underline"
                        >
                          Fix Profile
                        </button>
                      )}
                      {!item.passed && item.actionType === 'RATING' && onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateTab('RATING');
                          }}
                          className="shrink-0 font-semibold text-teal-700 hover:underline"
                        >
                          Review Rates
                        </button>
                      )}
                      {!item.passed && item.actionType === 'TRIPS' && (
                        <Link
                          to="/trips"
                          onClick={onClose}
                          className="shrink-0 font-semibold text-teal-700 hover:underline"
                        >
                          Approve Trips
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Target Party
                </label>
                {ledgerMode === 'ALL' ? (
                  <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                    Bulk Run will scan all Clients, Vendors, and Sub-vendors with unbilled eligible trips or approved cab deductions in{' '}
                    <span className="font-mono font-semibold">{billingMonth}</span>.
                  </p>
                ) : (
                  <select
                    value={targetPartyId}
                    onChange={(e) => setTargetPartyId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="ALL">All Eligible Parties in {billingMonth}</option>
                    {partyOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs space-y-1">
                <p className="font-semibold text-slate-800">Company Tax & GST Profile Snapshot</p>
                <p className="text-slate-600">
                  {companySettings.legalName} · GSTIN:{' '}
                  <span className="font-mono font-semibold">{companySettings.gstin}</span> · State Code:{' '}
                  <span className="font-mono">{companySettings.stateCode}</span> · Default GST:{' '}
                  <span className="font-mono">{companySettings.defaultGstPct}%</span>
                </p>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-200 p-3">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">
                    Eligible Documents
                  </p>
                  <p className="mt-1 text-xl font-bold font-mono text-slate-900">
                    {previews.length}
                  </p>
                </div>
                <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-3">
                  <p className="text-[11px] font-semibold uppercase text-rose-700">
                    Rate / Card Errors
                  </p>
                  <p className="mt-1 text-xl font-bold font-mono text-rose-700">
                    {errorIssues.length}
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
                  <p className="text-[11px] font-semibold uppercase text-amber-700">
                    Warnings (Excluded / Pending)
                  </p>
                  <p className="mt-1 text-xl font-bold font-mono text-amber-700">
                    {warningIssues.length}
                  </p>
                </div>
              </div>

              {/* Blocking Checklist Banner */}
              <div
                className={`rounded-xl border p-4 space-y-2 ${
                  hasBlockers
                    ? 'border-rose-300 bg-rose-50/70'
                    : 'border-emerald-200 bg-emerald-50'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  {hasBlockers ? (
                    <>
                      <XCircle className="h-4 w-4 shrink-0 text-rose-700" />
                      <span className="text-rose-900">
                        Billing Run Blocked — fix every failing item below to continue
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                      <span className="text-emerald-900">
                        All pre-run checks passed for {billingMonth}. Ready to preview and generate.
                      </span>
                    </>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {blockerChecklist.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 rounded-lg border border-white/80 bg-white px-3 py-2 text-xs"
                    >
                      <div className="flex items-start gap-2">
                        {item.passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 mt-0.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600 mt-0.5" />
                        )}
                        <div>
                          <p className="font-semibold text-slate-900">{item.label}</p>
                          <p className="text-[11px] text-slate-600">{item.detail}</p>
                        </div>
                      </div>
                      {!item.passed && item.actionType === 'PROFILE' && onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateTab('COMPANY_PROFILE');
                          }}
                          className="shrink-0 font-semibold text-teal-700 hover:underline"
                        >
                          Open
                        </button>
                      )}
                      {!item.passed && item.actionType === 'RATING' && onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateTab('RATING');
                          }}
                          className="shrink-0 font-semibold text-teal-700 hover:underline"
                        >
                          Open
                        </button>
                      )}
                      {!item.passed && item.actionType === 'TRIPS' && (
                        <Link
                          to="/trips"
                          onClick={onClose}
                          className="shrink-0 font-semibold text-teal-700 hover:underline"
                        >
                          Open
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {globalIssues.length === 0 ? (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    All trips and deductions passed validation for {billingMonth}. Ready to preview and generate.
                  </span>
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                  {globalIssues.map((iss) => (
                    <div
                      key={iss.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle
                          className={`h-4 w-4 shrink-0 mt-0.5 ${
                            iss.severity === 'ERROR' ? 'text-rose-600' : 'text-amber-600'
                          }`}
                        />
                        <div>
                          <p className="font-semibold text-slate-900">
                            {iss.partyName} · {iss.code.replace(/_/g, ' ')}
                          </p>
                          <p className="text-slate-600">{iss.message}</p>
                        </div>
                      </div>
                      {iss.actionLink && (
                        <Link
                          to={iss.actionLink}
                          onClick={onClose}
                          className="shrink-0 font-semibold text-teal-700 hover:underline"
                        >
                          Open
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              {previews.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center text-xs text-slate-500">
                  No eligible unbilled rate-locked trips or approved cab deductions found for{' '}
                  {billingMonth}. Approve pending trip closures or fix missing rates first.
                </div>
              ) : (
                <>
                  {/* Quick manual adjustment / advance adder */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                    <p className="text-xs font-semibold text-slate-800">
                      Add Advance Deduction or Manual Adjustment (Optional)
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                      <select
                        value={newAdjKey}
                        onChange={(e) => setNewAdjKey(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
                      >
                        <option value="">Select party invoice...</option>
                        {previews.map((p) => {
                          const key = `${p.invoiceType}__${p.partyId}`;
                          return (
                            <option key={key} value={key}>
                              {p.partyName} ({p.invoiceType.replace(/_/g, ' ')})
                            </option>
                          );
                        })}
                      </select>
                      <select
                        value={newAdjKind}
                        onChange={(e) =>
                          setNewAdjKind(e.target.value as 'ADJUSTMENT' | 'ADVANCE')
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="ADJUSTMENT">Adjustment (+/-)</option>
                        <option value="ADVANCE">Advance Recovery (-)</option>
                      </select>
                      <input
                        type="text"
                        placeholder="Reason / Description"
                        value={newAdjDesc}
                        onChange={(e) => setNewAdjDesc(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          placeholder="Amount"
                          value={newAdjAmt}
                          onChange={(e) => setNewAdjAmt(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={handleAddAdjustment}
                          className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-white hover:bg-slate-800"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Preview List */}
                  <div className="space-y-3">
                    {previews.map((prev) => {
                      const key = `${prev.invoiceType}__${prev.partyId}`;
                      const included = !excludedKeys.has(key);
                      const adjs = manualAdjByKey[key] ?? [];
                      return (
                        <div
                          key={key}
                          className={`rounded-xl border p-4 transition ${
                            included
                              ? 'border-slate-200 bg-white'
                              : 'border-slate-200 bg-slate-50 opacity-60'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                            <label className="flex items-start gap-2.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={included}
                                onChange={() => {
                                  setExcludedKeys((old) => {
                                    const next = new Set(old);
                                    if (next.has(key)) next.delete(key);
                                    else next.add(key);
                                    return next;
                                  });
                                }}
                                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                              />
                              <div>
                                <p className="text-sm font-semibold text-slate-900">
                                  {prev.partyName}
                                </p>
                                <p className="text-xs text-slate-500">
                                  {prev.invoiceType.replace(/_/g, ' ')} · {prev.tripCount} trips ·{' '}
                                  {prev.cabAnnexure.length} cabs ·{' '}
                                  {prev.supplyType === 'INTRA_STATE'
                                    ? `CGST+SGST (${prev.gstPct}% · State ${extractGstinStateCode(companySettings.gstin) || companySettings.stateCode} match)`
                                    : prev.supplyType === 'INTER_STATE'
                                    ? `IGST (${prev.gstPct}% · Supplier ${extractGstinStateCode(companySettings.gstin) || companySettings.stateCode} → Inter-State)`
                                    : 'Tax Exempt'}
                                  {prev.tdsApplicable ? ` · TDS ${prev.tdsPct}%` : ''}
                                </p>
                              </div>
                            </label>
                            <div className="text-right">
                              <p className="text-base font-bold font-mono text-slate-900 tabular-nums">
                                {formatInr(prev.grandTotal)}
                              </p>
                              <p className="text-[11px] text-slate-500">{prev.amountInWords}</p>
                            </div>
                          </div>

                          <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                            <div>
                              <span className="text-slate-500">Trips Base/Extras</span>
                              <p className="font-mono font-medium">
                                {formatInr(prev.tripsSubtotal)}
                              </p>
                            </div>
                            <div>
                              <span className="text-slate-500">Guard Charges</span>
                              <p className="font-mono font-medium">
                                {formatInr(prev.guardChargesSubtotal)}
                              </p>
                            </div>
                            <div>
                              <span className="text-slate-500">Cab Deductions</span>
                              <p className="font-mono font-medium text-rose-700">
                                -{formatInr(prev.deductionsTotal)}
                              </p>
                            </div>
                            <div>
                              <span className="text-slate-500">GST Tax</span>
                              <p className="font-mono font-medium">
                                {formatInr(prev.cgstAmount + prev.sgstAmount + prev.igstAmount)}
                              </p>
                            </div>
                            <div>
                              <span className="text-slate-500">TDS / Round-Off</span>
                              <p className="font-mono font-medium">
                                -{formatInr(prev.tdsAmount)} / {prev.roundOff >= 0 ? '+' : ''}
                                {prev.roundOff.toFixed(2)}
                              </p>
                            </div>
                          </div>

                          {adjs.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                              {adjs.map((a, idx) => (
                                <span
                                  key={idx}
                                  className="inline-flex items-center gap-1.5 rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700"
                                >
                                  {a.description}: <strong className="font-mono">{formatInr(a.amount)}</strong>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setManualAdjByKey((old) => ({
                                        ...old,
                                        [key]: (old[key] ?? []).filter((_, i) => i !== idx),
                                      }));
                                    }}
                                    className="text-slate-400 hover:text-rose-600"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            disabled={step === 1 || generating}
            onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>

          {step < 4 ? (
            <button
              type="button"
              disabled={!canAdvanceFromStep}
              onClick={() => setStep((s) => (s < 4 ? ((s + 1) as 1 | 2 | 3 | 4) : s))}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              {step === 3 && hasBlockers ? 'Resolve Blockers to Continue' : 'Next Step'}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={generating || hasBlockers || selectedPreviews.length === 0}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              {generating
                ? 'Generating Invoices...'
                : hasBlockers
                ? 'Blocked by Validation Checklist'
                : `Generate ${selectedPreviews.length} Draft Document${
                    selectedPreviews.length === 1 ? '' : 's'
                  }`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
