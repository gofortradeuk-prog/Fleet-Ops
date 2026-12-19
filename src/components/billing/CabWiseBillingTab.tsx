import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { formatInr } from '../../lib/billingMath';
import { buildWorkedCabBillingExample } from '../../lib/cabBillingEngine';
import {
  downloadCabStatementPdf,
  exportCabStatementsToExcel,
} from '../../lib/cabStatementExport';
import type { UserRecord } from '../../types/auth';
import type {
  BillingMonthLockRecord,
  CabBillingPortfolioResult,
  CabMonthlyStatementRecord,
  CompanyBillingSettings,
} from '../../types/billing';

interface CabWiseBillingTabProps {
  currentUser: UserRecord;
  billingMonth: string;
  portfolio: CabBillingPortfolioResult;
  companySettings: CompanyBillingSettings;
  monthLock: BillingMonthLockRecord | null;
  loading?: boolean;
}

export const CabWiseBillingTab: React.FC<CabWiseBillingTabProps> = ({
  currentUser,
  billingMonth,
  portfolio,
  companySettings,
  monthLock,
  loading = false,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [partyFilter, setPartyFilter] = useState<string>('ALL');
  const [modelFilter, setModelFilter] = useState<'ALL' | 'PER_TRIP_ZONE' | 'MONTHLY_FIXED_PACKAGE'>('ALL');
  const [expandedCabKey, setExpandedCabKey] = useState<string | null>(null);
  const [showWorkedExample, setShowWorkedExample] = useState(false);

  const isPlatform = currentUser.orgType === 'platform';
  const isVendorSide =
    currentUser.orgType === 'vendor' || currentUser.orgType === 'subvendor';

  const ownerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of portfolio.cabStatements) {
      map.set(c.ownerPartyId, `${c.ownerPartyName} (${c.ownerPartyLevel})`);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [portfolio.cabStatements]);

  const filteredCabs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return portfolio.cabStatements.filter((cab) => {
      if (partyFilter !== 'ALL' && cab.ownerPartyId !== partyFilter) return false;
      if (modelFilter !== 'ALL' && cab.billingModel !== modelFilter) return false;
      if (!q) return true;
      return (
        cab.vehicleRegNo.toLowerCase().includes(q) ||
        cab.vehicleTypeName.toLowerCase().includes(q) ||
        cab.ownerPartyName.toLowerCase().includes(q) ||
        cab.drivers.some((d) => d.toLowerCase().includes(q)) ||
        (isPlatform && (cab.rateCardName || '').toLowerCase().includes(q))
      );
    });
  }, [portfolio.cabStatements, partyFilter, modelFilter, searchQuery, isPlatform]);

  const totals = useMemo(() => {
    return filteredCabs.reduce(
      (acc, c) => ({
        cabs: acc.cabs + 1,
        trips: acc.trips + c.totalTrips,
        gpsKm: acc.gpsKm + c.totalGpsKm,
        tripsExGuard: acc.tripsExGuard + c.tripAmountsExGuardTotal,
        guardRoutes: acc.guardRoutes + c.guardRoutesCount,
        guardCharges: acc.guardCharges + c.guardChargesTotal,
        addOns: acc.addOns + c.otherAddOnsTotal,
        penalties: acc.penalties + c.penaltiesTotal,
        deductions: acc.deductions + c.taxiDeductionsTotal,
        netPayable: acc.netPayable + c.netPayable,
      }),
      {
        cabs: 0,
        trips: 0,
        gpsKm: 0,
        tripsExGuard: 0,
        guardRoutes: 0,
        guardCharges: 0,
        addOns: 0,
        penalties: 0,
        deductions: 0,
        netPayable: 0,
      }
    );
  }, [filteredCabs]);

  const workedExample = useMemo(() => buildWorkedCabBillingExample(), []);

  const handleDownloadSingleCabPdf = (cab: CabMonthlyStatementRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    downloadCabStatementPdf({
      billingMonth,
      statements: [cab],
      companySettings,
      includeRateInfo: isPlatform,
    });
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
        Computing cab-wise billing statements for {billingMonth}…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {monthLock?.locked && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-emerald-700 shrink-0" />
            <span>
              <strong>Month Locked ({monthLock.billingMonth})</strong> · Approved by{' '}
              {monthLock.lockedByName} on {monthLock.lockedAt.slice(0, 10)} · Post-lock
              adjustments require Credit / Debit Notes.
            </span>
          </div>
          <span className="font-mono tabular-nums font-semibold">
            {monthLock.cabCount} cabs · {formatInr(monthLock.netPayableTotal)}
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Active Cabs
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {totals.cabs}
          </p>
          <p className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500">
            {totals.trips} trips · {totals.gpsKm.toFixed(1)} km
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Trips Ex-Guard
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {formatInr(totals.tripsExGuard)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">Base + surcharges</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Guard Charges
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-teal-700">
            {formatInr(totals.guardCharges)}
          </p>
          <p className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500">
            {totals.guardRoutes} boarded guard routes
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Add-Ons / Penalties
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {formatInr(totals.addOns - totals.penalties)}
          </p>
          <p className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500">
            +{formatInr(totals.addOns, false)} / -{formatInr(totals.penalties, false)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Taxi Deductions
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-rose-700">
            -{formatInr(totals.deductions)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">Approved &amp; applied</p>
        </div>

        <div className="rounded-xl border border-slate-900 bg-slate-900 p-4 text-white">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-300">
            Net Cab Payable
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums">
            {formatInr(totals.netPayable)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-300">
            Scoped · {currentUser.orgType}
          </p>
        </div>
      </div>

      {/* Filters & Export Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search cab reg, driver, party…"
              className="w-60 rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-sm"
            />
          </div>

          {ownerOptions.length > 1 && (
            <select
              value={partyFilter}
              onChange={(e) => setPartyFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="ALL">All Owners ({ownerOptions.length})</option>
              {ownerOptions.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          )}

          <select
            value={modelFilter}
            onChange={(e) =>
              setModelFilter(e.target.value as 'ALL' | 'PER_TRIP_ZONE' | 'MONTHLY_FIXED_PACKAGE')
            }
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="ALL">All Pricing Models</option>
            <option value="PER_TRIP_ZONE">Per-Trip Zone / Slab</option>
            <option value="MONTHLY_FIXED_PACKAGE">Monthly Fixed Package</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isPlatform && (
            <button
              type="button"
              onClick={() => setShowWorkedExample((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <BookOpen className="h-3.5 w-3.5" />
              {showWorkedExample ? 'Hide 3-Trip Example' : 'Worked 3-Trip Example'}
            </button>
          )}

          <button
            type="button"
            disabled={filteredCabs.length === 0}
            onClick={() =>
              exportCabStatementsToExcel({
                billingMonth,
                statements: filteredCabs,
                vendorRollups: portfolio.vendorRollups,
                subVendorRollups: portfolio.subVendorRollups,
                includeMarginColumns: isPlatform,
                includeRateInfo: isPlatform,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export Excel
          </button>

          <button
            type="button"
            disabled={filteredCabs.length === 0}
            onClick={() =>
              downloadCabStatementPdf({
                billingMonth,
                statements: filteredCabs,
                companySettings,
                includeRateInfo: isPlatform,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Download Portfolio PDF
          </button>
        </div>
      </div>

      {/* Worked 3-Trip Reference Panel */}
      {isPlatform && showWorkedExample && (
        <div className="rounded-xl border border-teal-200 bg-white p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Reference Calculation · 1 Cab · 3 Zones · Guard + Surcharges + Taxi Deduction
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                {workedExample.vehicleRegNo} ({workedExample.vehicleTypeName}) ·{' '}
                {workedExample.ownerPartyName} · Formula verified:{' '}
                <span className="font-mono">
                  Trips Ex-Guard + Guard + Add-Ons − Penalties − Taxi Deductions = Net Payable
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowWorkedExample(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Close worked example"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead>
                <tr className="text-left font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-3">Trip / Date</th>
                  <th className="py-2 pr-3">Zone</th>
                  <th className="py-2 pr-3 text-right">Base Rate</th>
                  <th className="py-2 pr-3 text-right">Night / Wait / Toll</th>
                  <th className="py-2 pr-3 text-right">Trip Ex-Guard</th>
                  <th className="py-2 pr-3 text-right">Guard Route</th>
                  <th className="py-2 pr-3 text-right">Penalty</th>
                  <th className="py-2 text-right">Trip Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {workedExample.tripLines.map((t) => (
                  <tr key={t.tripId}>
                    <td className="py-2 pr-3 font-sans">
                      <span className="font-medium text-slate-900">{t.routeCode}</span>{' '}
                      <span className="text-slate-500">· {t.date} ({t.shiftTime})</span>
                      {t.note && <div className="text-[11px] text-slate-500">{t.note}</div>}
                    </td>
                    <td className="py-2 pr-3 font-sans text-slate-700">{t.zoneName}</td>
                    <td className="py-2 pr-3 text-right">{formatInr(t.rateApplied)}</td>
                    <td className="py-2 pr-3 text-right">
                      {formatInr(t.nightCharge + t.waitingCharge + t.tollParkingCharge)}
                    </td>
                    <td className="py-2 pr-3 text-right font-semibold text-slate-900">
                      {formatInr(t.tripAmountExGuard)}
                    </td>
                    <td className="py-2 pr-3 text-right text-teal-700">
                      {formatInr(t.guardRouteCharge)}
                    </td>
                    <td className="py-2 pr-3 text-right text-rose-700">
                      {t.penaltyAmount > 0 ? `-${formatInr(t.penaltyAmount)}` : formatInr(0)}
                    </td>
                    <td className="py-2 text-right font-semibold text-slate-900">
                      {formatInr(t.totalTripAmount)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-rose-50/50 text-rose-800">
                  <td className="py-2 pr-3 font-sans" colSpan={7}>
                    <strong>Taxi Deduction ({workedExample.deductionLines[0].taxiRegNo}):</strong>{' '}
                    {workedExample.deductionLines[0].reason} —{' '}
                    {workedExample.deductionLines[0].remarks}
                  </td>
                  <td className="py-2 text-right font-semibold">
                    -{formatInr(workedExample.taxiDeductionsTotal)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-900 px-4 py-3 text-xs text-white font-mono tabular-nums">
            <span>
              Ex-Guard {formatInr(workedExample.tripAmountsExGuardTotal)} + Guard{' '}
              {formatInr(workedExample.guardChargesTotal)} + Add-ons{' '}
              {formatInr(workedExample.otherAddOnsTotal)} − Penalties{' '}
              {formatInr(workedExample.penaltiesTotal)} − Taxi Ded{' '}
              {formatInr(workedExample.taxiDeductionsTotal)}
            </span>
            <span className="text-sm font-bold">
              = Net Payable {formatInr(workedExample.netPayable)}
            </span>
          </div>
        </div>
      )}

      {/* Cab Statements List */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-3.5 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Cab-Wise Monthly Statements ({billingMonth})
            </h2>
            <p className="text-xs text-slate-500">
              Click any cab row to inspect date-grouped trips, boarded guard subtotal, taxi deductions, and settlement formula.
            </p>
          </div>
        </div>

        {filteredCabs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No billable cab statements or deductions found for {billingMonth}. Check Cab
            Reconciliation for trips pending approval or GPS exceptions.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 text-left font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pl-4 pr-2 w-8" />
                  <th className="py-2.5 pr-3">Cab &amp; Type</th>
                  <th className="py-2.5 pr-3">Owner &amp; Drivers</th>
                  <th className="py-2.5 pr-3 text-right">Duty Days</th>
                  <th className="py-2.5 pr-3 text-right">Trips</th>
                  <th className="py-2.5 pr-3 text-right">GPS Km</th>
                  <th className="py-2.5 pr-3 text-right">Trips Ex-Guard</th>
                  <th className="py-2.5 pr-3 text-right">Guard</th>
                  <th className="py-2.5 pr-3 text-right">Pen / Taxi Ded</th>
                  <th className="py-2.5 pr-3 text-right">Net Payable</th>
                  <th className="py-2.5 pr-4 text-right">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCabs.map((cab) => {
                  const isExpanded = expandedCabKey === cab.cabKey;
                  const penAndDed = cab.penaltiesTotal + cab.taxiDeductionsTotal;
                  return (
                    <React.Fragment key={cab.cabKey}>
                      <tr
                        onClick={() =>
                          setExpandedCabKey(isExpanded ? null : cab.cabKey)
                        }
                        className="cursor-pointer hover:bg-slate-50/80 transition-colors"
                      >
                        <td className="py-3 pl-4 pr-2 text-slate-400">
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4 text-slate-700" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-semibold text-slate-900 font-mono">
                            {cab.vehicleRegNo}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {cab.vehicleTypeName} ·{' '}
                            {cab.billingModel === 'MONTHLY_FIXED_PACKAGE'
                              ? 'Monthly Package'
                              : 'Per-Trip Zone'}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-medium text-slate-800">
                            {cab.ownerPartyName}{' '}
                            <span className="text-[11px] text-slate-500 uppercase">
                              · {cab.ownerPartyLevel}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[220px]">
                            {cab.drivers.length > 0
                              ? cab.drivers.join(', ')
                              : 'No driver recorded'}
                          </div>
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-700">
                          {cab.dutyDays} / {cab.daysInMonth}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums font-medium text-slate-900">
                          {cab.totalTrips}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-700">
                          {cab.totalGpsKm.toFixed(1)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-900">
                          {formatInr(cab.tripAmountsExGuardTotal)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-teal-700">
                          {formatInr(cab.guardChargesTotal)}
                          {cab.guardRoutesCount > 0 && (
                            <span className="block text-[10px] text-slate-400">
                              {cab.guardRoutesCount} routes
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-rose-700">
                          {penAndDed > 0 ? `-${formatInr(penAndDed)}` : formatInr(0)}
                          {cab.taxiDeductionsTotal > 0 && (
                            <span className="block text-[10px] text-rose-600">
                              -{formatInr(cab.taxiDeductionsTotal, false)} taxi ded
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums font-bold text-slate-900">
                          {formatInr(cab.netPayable)}
                        </td>
                        <td className="py-3 pr-4 text-right">
                          <button
                            type="button"
                            onClick={(e) => handleDownloadSingleCabPdf(cab, e)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <FileText className="h-3 w-3" />
                            PDF
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={11} className="px-6 py-4 space-y-4">
                            {/* Monthly Fixed Package summary if applicable */}
                            {cab.billingModel === 'MONTHLY_FIXED_PACKAGE' && (
                              <div className="rounded-lg border border-teal-200 bg-white p-3 text-xs">
                                <div className="font-semibold text-slate-900">
                                  Monthly Fixed Package Billing
                                  {isPlatform && cab.rateCardName ? ` · ${cab.rateCardName}` : ''}
                                </div>
                                <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono tabular-nums text-slate-700">
                                  <div>
                                    Package Base: <strong>{formatInr(cab.packageFee)}</strong>
                                  </div>
                                  <div>
                                    Guarantee: {cab.minGuaranteedTrips} trips / {cab.minGuaranteedKm} km
                                  </div>
                                  <div>
                                    Extra Km ({cab.extraKm.toFixed(1)}):{' '}
                                    <strong>{formatInr(cab.extraKmCharge)}</strong>
                                  </div>
                                  <div>
                                    Extra Trips ({cab.extraTrips}):{' '}
                                    <strong>{formatInr(cab.extraTripsCharge)}</strong>
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Trips Grouped by Date */}
                            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                              <div className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                                Trips Operated (Grouped by Date)
                              </div>
                              {cab.tripsByDate.length === 0 ? (
                                <p className="p-4 text-xs text-slate-500">
                                  No billable trips for this cab in {billingMonth}.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="min-w-full divide-y divide-slate-100 text-xs">
                                    <thead>
                                      <tr className="text-left text-[11px] font-semibold text-slate-500">
                                        <th className="py-2 pl-3 pr-2">Date</th>
                                        <th className="py-2 pr-2">Route / Shift / Dir</th>
                                        <th className="py-2 pr-2">Zone</th>
                                        <th className="py-2 pr-2 text-right">Pax</th>
                                        <th className="py-2 pr-2 text-right">Plan / GPS Km</th>
                                        <th className="py-2 pr-2">GPS</th>
                                        {!isVendorSide && (
                                          <>
                                            <th className="py-2 pr-2 text-right">Base</th>
                                            <th className="py-2 pr-2 text-right">Night / Wait / Toll</th>
                                          </>
                                        )}
                                        <th className="py-2 pr-2 text-right">Guard</th>
                                        <th className="py-2 pr-2 text-right">Add / Pen</th>
                                        <th className="py-2 pr-3 text-right">Trip Total</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {cab.tripsByDate.map((grp) =>
                                        grp.trips.map((t, idx) => (
                                          <tr key={t.tripId}>
                                            <td className="py-2 pl-3 pr-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                              {idx === 0 ? grp.date : ''}
                                            </td>
                                            <td className="py-2 pr-2">
                                              <span className="font-mono font-medium text-slate-900">
                                                {t.routeCode}
                                              </span>{' '}
                                              <span className="text-slate-500">
                                                · {t.shiftTime} · {t.direction}
                                              </span>
                                              {t.note && (
                                                <div className="text-[11px] text-amber-700">
                                                  {t.note}
                                                </div>
                                              )}
                                            </td>
                                            <td className="py-2 pr-2 text-slate-700">
                                              {t.zoneName}
                                            </td>
                                            <td className="py-2 pr-2 text-right font-mono tabular-nums">
                                              {t.employeesCarried}
                                            </td>
                                            <td className="py-2 pr-2 text-right font-mono tabular-nums">
                                              {t.plannedKm.toFixed(1)} /{' '}
                                              {t.gpsKm != null ? t.gpsKm.toFixed(1) : '—'}
                                            </td>
                                            <td className="py-2 pr-2 text-[11px]">
                                              <span
                                                className={
                                                  t.gpsVerification === 'GPS Verified'
                                                    ? 'text-emerald-700 font-medium'
                                                    : t.gpsVerification === 'GPS Exception'
                                                    ? 'text-amber-700 font-medium'
                                                    : 'text-slate-500'
                                                }
                                              >
                                                {t.gpsVerification}
                                              </span>
                                            </td>
                                            {!isVendorSide && (
                                              <>
                                                <td className="py-2 pr-2 text-right font-mono tabular-nums">
                                                  {formatInr(t.rateApplied)}
                                                </td>
                                                <td className="py-2 pr-2 text-right font-mono tabular-nums text-slate-700">
                                                  {formatInr(
                                                    t.nightCharge + t.waitingCharge + t.tollParkingCharge + t.deadKmCharge
                                                  )}
                                                </td>
                                              </>
                                            )}
                                            <td className="py-2 pr-2 text-right font-mono tabular-nums text-teal-700">
                                              {formatInr(t.guardRouteCharge)}
                                            </td>
                                            <td className="py-2 pr-2 text-right font-mono tabular-nums">
                                              {t.otherAddOns > 0 && (
                                                <span className="text-emerald-700">
                                                  +{formatInr(t.otherAddOns, false)}
                                                </span>
                                              )}
                                              {t.penaltyAmount > 0 && (
                                                <span className="ml-1 text-rose-700">
                                                  -{formatInr(t.penaltyAmount, false)}
                                                </span>
                                              )}
                                              {t.otherAddOns === 0 && t.penaltyAmount === 0 && '—'}
                                            </td>
                                            <td className="py-2 pr-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                                              {formatInr(t.totalTripAmount)}
                                            </td>
                                          </tr>
                                        ))
                                      )}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>

                            {/* Guard Route Charge Subtotal */}
                            <div className="flex items-center justify-between rounded-lg border border-teal-100 bg-teal-50/40 px-4 py-2 text-xs">
                              <span className="flex items-center gap-2 font-medium text-teal-900">
                                <ShieldCheck className="h-4 w-4 text-teal-700" />
                                Separate Guard Route Charge Line ({cab.guardRoutesCount} chargeable
                                &amp; boarded guard routes)
                              </span>
                              <span className="font-mono tabular-nums font-bold text-teal-900">
                                {formatInr(cab.guardChargesTotal)}
                              </span>
                            </div>

                            {/* Approved Taxi Deductions */}
                            {cab.deductionLines.length > 0 && (
                              <div className="rounded-lg border border-rose-200 bg-white overflow-hidden">
                                <div className="border-b border-rose-100 bg-rose-50/60 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-rose-800">
                                  Replacement Taxi Deductions (Phase 9D · Deducted from Cab Payout)
                                </div>
                                <table className="min-w-full divide-y divide-rose-100 text-xs">
                                  <thead>
                                    <tr className="text-left text-[11px] font-semibold text-slate-500">
                                      <th className="py-2 pl-3 pr-2">Date</th>
                                      <th className="py-2 pr-2">Routes</th>
                                      <th className="py-2 pr-2">Taxi Reg</th>
                                      <th className="py-2 pr-2">Reason &amp; Remarks</th>
                                      <th className="py-2 pr-2">Status</th>
                                      <th className="py-2 pr-3 text-right">Amount</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-rose-50">
                                    {cab.deductionLines.map((d) => (
                                      <tr key={d.deductionId}>
                                        <td className="py-2 pl-3 pr-2 font-mono tabular-nums">
                                          {d.date}
                                        </td>
                                        <td className="py-2 pr-2 font-mono">
                                          {d.routeCodes.join(', ') || '—'}
                                        </td>
                                        <td className="py-2 pr-2 font-mono font-medium">
                                          {d.taxiRegNo}
                                        </td>
                                        <td className="py-2 pr-2 text-slate-700">
                                          <strong>{d.reason}</strong>
                                          {d.remarks && (
                                            <span className="text-slate-500"> · {d.remarks}</span>
                                          )}
                                        </td>
                                        <td className="py-2 pr-2 text-slate-600">{d.status}</td>
                                        <td className="py-2 pr-3 text-right font-mono tabular-nums font-semibold text-rose-700">
                                          -{formatInr(d.amount)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}

                            {/* Exact Cab Formula Footer */}
                            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-900 px-4 py-2.5 text-xs text-white font-mono tabular-nums">
                              <span>
                                Ex-Guard {formatInr(cab.tripAmountsExGuardTotal)} + Guard{' '}
                                {formatInr(cab.guardChargesTotal)} + Add-ons{' '}
                                {formatInr(cab.otherAddOnsTotal)} − Penalties{' '}
                                {formatInr(cab.penaltiesTotal)} − Taxi Deductions{' '}
                                {formatInr(cab.taxiDeductionsTotal)}
                              </span>
                              <span className="text-sm font-bold">
                                Net Payable = {formatInr(cab.netPayable)}
                              </span>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Vendor & Sub-Vendor Roll-Up Summary */}
      {(portfolio.vendorRollups.length > 0 || portfolio.subVendorRollups.length > 0) && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Vendor &amp; Sub-Vendor Monthly Roll-Up
              {isPlatform ? ' (Party-Specific Rate Cards)' : ''}
            </h2>
            <p className="text-xs text-slate-500">
              Cab statements rolled up into parent Vendor and Sub-vendor totals with separate guard route charges and taxi deductions.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 text-left font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pl-4 pr-3">Party Name</th>
                  <th className="py-2.5 pr-3">Level</th>
                  <th className="py-2.5 pr-3 text-right">Cabs</th>
                  <th className="py-2.5 pr-3 text-right">Trips</th>
                  <th className="py-2.5 pr-3 text-right">GPS Km</th>
                  <th className="py-2.5 pr-3 text-right">Trips Ex-Guard</th>
                  <th className="py-2.5 pr-3 text-right">Guard Charges</th>
                  <th className="py-2.5 pr-3 text-right">Pen / Taxi Ded</th>
                  <th className="py-2.5 pr-4 text-right">Net Payable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...portfolio.vendorRollups, ...portfolio.subVendorRollups].map((r) => (
                  <tr key={`${r.partyLevel}_${r.partyId}`}>
                    <td className="py-2.5 pl-4 pr-3 font-medium text-slate-900">
                      {r.partyName}
                    </td>
                    <td className="py-2.5 pr-3 uppercase text-[11px] text-slate-500">
                      {r.partyLevel}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {r.cabCount}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {r.tripCount}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {r.totalKm.toFixed(1)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {formatInr(r.tripsExGuardTotal)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-teal-700">
                      {formatInr(r.guardChargesTotal)} ({r.guardRoutesCount})
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-rose-700">
                      -{formatInr(r.penaltiesTotal + r.taxiDeductionsTotal)}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums font-bold text-slate-900">
                      {formatInr(r.netPayable)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
