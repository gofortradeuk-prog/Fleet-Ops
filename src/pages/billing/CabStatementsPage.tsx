import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  Receipt,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { isTripGuardEligibleForCharge } from '../../lib/billingMath';
import { exportToExcel } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { getTodayIso } from '../../services/fleet.service';
import { listScopedRateCards } from '../../services/rateCards.service';
import {
  applyDeductionsToMonthStatement,
  buildMonthlyCabStatements,
  listScopedCabDeductions,
} from '../../services/taxi.service';
import { listScopedRosterConfigs, listScopedTrips } from '../../services/trips.service';
import { listScopedClientsSitesZones, listScopedVendors } from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { RateCardRecord } from '../../types/rateCard';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';
import type { CabDeductionRecord, CabStatementSummary } from '../../types/taxi';

export const CabStatementsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const isVendorSide =
    userProfile?.orgType === 'vendor' || userProfile?.orgType === 'subvendor';
  const canApproveBilling = usePermission('billing', 'approve');
  const canApproveTaxi = usePermission('taxi', 'approve');
  const canLockStatement = Boolean(
    userProfile?.role === 'SUPER_ADMIN' ||
      userProfile?.role === 'ADMIN' ||
      canApproveBilling ||
      canApproveTaxi
  );

  const todayIso = useMemo(() => getTodayIso(), []);
  const [billingMonth, setBillingMonth] = useState<string>(() => todayIso.slice(0, 7));
  const [partyFilter, setPartyFilter] = useState<string>('ALL');
  const [cabFilter, setCabFilter] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [lockingPartyId, setLockingPartyId] = useState<string | null>(null);
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [deductions, setDeductions] = useState<CabDeductionRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [rateCards, setRateCards] = useState<RateCardRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());

  const loadStatements = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [tripRows, dedRows, vendorRows, rcRows] = await Promise.all([
        listScopedTrips(userProfile),
        listScopedCabDeductions(userProfile),
        listScopedVendors(userProfile),
        listScopedRateCards(userProfile).catch(() => [] as RateCardRecord[]),
      ]);
      const masters = await listScopedClientsSitesZones(userProfile, vendorRows);
      const clientIds = Array.from(
        new Set([...tripRows.map((t) => t.clientId), ...masters.clients.map((c) => c.id)])
      );
      const cfgMap = await listScopedRosterConfigs(userProfile, clientIds);

      setTrips(tripRows);
      setDeductions(dedRows);
      setVendors(vendorRows);
      setClients(masters.clients);
      setRateCards(rcRows);
      setConfigsMap(cfgMap);
    } catch (err) {
      showToast({
        title: 'Failed to load statements',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, showToast]);

  useEffect(() => {
    void loadStatements();
  }, [loadStatements]);

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const tripMap = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);

  const rateCardMap = useMemo(() => new Map(rateCards.map((rc) => [rc.id, rc])), [rateCards]);

  const getEligibleGuardCharge = useCallback(
    (tripId: string, partyLevel: 'platform' | 'vendor' | 'subvendor'): number => {
      if (partyLevel === 'platform') return 0;
      const trip = tripMap.get(tripId);
      if (!trip) return 0;
      const snap = trip.rateSnapshot;
      if (!snap) return 0;
      const partyCardId =
        partyLevel === 'subvendor' ? snap.subVendorRateCardId : snap.vendorRateCardId;
      const partyCard = partyCardId ? rateCardMap.get(partyCardId) : undefined;
      const clientGuardRules = configsMap.get(trip.clientId)?.guardRules;
      const isManualGuardMode = (clientGuardRules?.guardMode ?? 'MANUAL') !== 'AUTO';
      const isManualTickTrip =
        trip.guard?.source === 'MANUAL_TICK' ||
        trip.guard?.assignmentMode === 'TICKED' ||
        trip.guard?.autoRequiredReason === 'Manual';
      const effectiveChargeOnlyIfBoarded =
        isManualGuardMode && isManualTickTrip
          ? Boolean(clientGuardRules?.chargeOnlyIfBoarded)
          : partyCard?.clubbingRule?.guardChargeOnlyIfBoarded ??
            (partyLevel === 'subvendor'
              ? snap.subVendorGuardChargeOnlyIfBoarded
              : snap.vendorGuardChargeOnlyIfBoarded) ??
            clientGuardRules?.chargeOnlyIfBoarded ??
            false;
      if (!isTripGuardEligibleForCharge(trip, effectiveChargeOnlyIfBoarded)) return 0;
      const amount =
        partyLevel === 'subvendor'
          ? snap.subVendorGuardAmount ?? 0
          : snap.vendorGuardAmount ?? 0;
      return Math.max(0, Number(amount) || 0);
    },
    [tripMap, rateCardMap, configsMap]
  );

  const statements = useMemo(() => {
    const raw = buildMonthlyCabStatements({
      billingMonth,
      trips,
      deductions,
      vendors,
      rateCards,
      configsMap,
      partyFilter,
    });
    const cabQ = cabFilter.trim().toUpperCase();
    if (!cabQ) return raw;
    return raw
      .map((st) => ({
        ...st,
        tripLines: st.tripLines.filter((l) => l.vehicleRegNo.toUpperCase().includes(cabQ)),
        deductionLines: st.deductionLines.filter((d) =>
          d.vehicleRegNo.toUpperCase().includes(cabQ)
        ),
      }))
      .filter((st) => st.tripLines.length > 0 || st.deductionLines.length > 0);
  }, [billingMonth, trips, deductions, vendors, rateCards, configsMap, partyFilter, cabFilter]);

  const totals = useMemo(() => {
    return statements.reduce(
      (acc, st) => {
        acc.gross += st.grossTripPayable;
        acc.deductions += st.approvedDeductionsTotal;
        acc.gst += st.gstAmount;
        acc.tds += st.tdsAmount;
        acc.net += st.netPayable;
        return acc;
      },
      { gross: 0, deductions: 0, gst: 0, tds: 0, net: 0 }
    );
  }, [statements]);

  const handleLockStatementDeductions = async (st: CabStatementSummary) => {
    if (!userProfile) return;
    const eligibleDeductions = deductions.filter((d) => {
      if (d.billingMonth !== billingMonth || d.status !== 'Approved') return false;
      if (d.ownerPartyId === st.partyId) return true;
      const cfg = configsMap.get(d.clientId);
      return Boolean(
        cfg?.deductTaxiFromParentVendorToo &&
          d.ownerPartyLevel === 'subvendor' &&
          d.parentVendorId === st.partyId
      );
    });

    setLockingPartyId(st.partyId);
    try {
      const res = await applyDeductionsToMonthStatement({
        currentUser: userProfile,
        billingMonth,
        partyId: st.partyId,
        deductions: eligibleDeductions,
      });
      showToast({
        title: 'Deductions Applied to Statement',
        description: `${res.count} approved deduction(s) locked on ${res.invoiceId}.`,
        variant: 'success',
      });
      await loadStatements();
    } catch (err) {
      showToast({
        title: 'Statement Lock Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLockingPartyId(null);
    }
  };

  const handleExportStatement = (st?: CabStatementSummary) => {
    const targetList = st ? [st] : statements;
    const rows = targetList.flatMap((summary) => [
      ...summary.tripLines.map((t) => {
        const guardCharge = getEligibleGuardCharge(t.tripId, summary.partyLevel);
        const row: Record<string, string | number> = {
          Statement: summary.partyName,
          Month: summary.billingMonth,
          Section: 'TRIP',
          Date: t.date,
          Route: t.routeCode,
        };
        if (!isVendorSide) {
          row.Client = clientMap.get(t.clientId)?.name ?? t.clientId;
        }
        row['Cab Reg'] = t.vehicleRegNo;
        row['Taxi / Driver'] = t.driverName;
        row.Note = t.payableNote;
        row.Status = t.status;
        row['Guard Charge (INR)'] = guardCharge;
        row['Amount (INR)'] = t.grossAmount;
        return row;
      }),
      ...summary.deductionLines.map((d) => {
        const row: Record<string, string | number> = {
          Statement: summary.partyName,
          Month: summary.billingMonth,
          Section: 'TAXI_DEDUCTION',
          Date: d.date,
          Route: d.routeCodes.join(', '),
        };
        if (!isVendorSide) {
          row.Client = '';
        }
        row['Cab Reg'] = d.vehicleRegNo;
        row['Taxi / Driver'] = `Taxi ${d.taxiRegNo}`;
        row.Note = `${d.reasonLabel} — ${d.remarks}`;
        row.Status = d.status;
        row['Guard Charge (INR)'] = 0;
        row['Amount (INR)'] = -d.amount;
        return row;
      }),
    ]);
    exportToExcel(
      rows,
      `Cab_Statement_${billingMonth}`,
      `fleetops_cab_statement_${billingMonth}${st ? `_${st.partyId}` : ''}`
    );
    showToast({ title: 'Statement Excel exported', variant: 'success' });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Receipt className="w-6 h-6 text-teal-600" />
            Month-End Cab Billing &amp; Deduction Statements
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Review payable trip earnings, taxi-replaced zero-payable lines, approved cab
            deductions (Before/After GST), and lock deductions onto month-end invoices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={billingMonth}
            onChange={(e) => setBillingMonth(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold font-mono text-slate-800"
          />
          <button
            type="button"
            onClick={() => handleExportStatement()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export All
          </button>
          <button
            type="button"
            onClick={() => void loadStatements()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Portfolio Totals */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Gross Trip Payable</div>
          <div className="text-xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            ₹{totals.gross.toLocaleString()}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Approved Deductions</div>
          <div className="text-xl font-bold text-rose-700 mt-1 font-mono tabular-nums">
            -₹{totals.deductions.toLocaleString()}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">GST</div>
          <div className="text-xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            +₹{totals.gst.toLocaleString()}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">TDS</div>
          <div className="text-xl font-bold text-amber-700 mt-1 font-mono tabular-nums">
            -₹{totals.tds.toLocaleString()}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Net Payable</div>
          <div className="text-xl font-bold text-emerald-700 mt-1 font-mono tabular-nums">
            ₹{totals.net.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
        {vendors.length > 0 && (
          <select
            value={partyFilter}
            onChange={(e) => setPartyFilter(e.target.value)}
            className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-medium text-slate-700"
          >
            <option value="ALL">All Vendors &amp; Sub-vendors</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.tradeName || v.legalName} ({v.level})
              </option>
            ))}
          </select>
        )}

        <input
          type="text"
          value={cabFilter}
          onChange={(e) => setCabFilter(e.target.value)}
          placeholder="Filter by Cab Reg No (e.g. DL01AB1234)..."
          className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs min-w-[240px]"
        />
      </div>

      {/* Statements List */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Building cab statements for {billingMonth}...
        </div>
      ) : statements.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          No completed trips or cab deductions found for {billingMonth}.
        </div>
      ) : (
        <div className="space-y-6">
          {statements.map((st) => {
            const hasPendingToLock = st.deductionLines.some((d) => d.status === 'Approved');
            const partyGuardStats = st.tripLines.reduce(
              (acc, line) => {
                const g = getEligibleGuardCharge(line.tripId, st.partyLevel);
                if (g > 0) {
                  acc.total += g;
                  acc.count += 1;
                }
                return acc;
              },
              { total: 0, count: 0 }
            );
            return (
              <div
                key={st.partyId}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                {/* Statement Card Header */}
                <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-slate-900">{st.partyName}</h2>
                      <span className="px-2 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-semibold uppercase text-slate-600">
                        {st.partyLevel}
                      </span>
                      <span className="px-2 py-0.5 rounded border border-teal-200 bg-teal-50 text-[11px] font-semibold text-teal-800">
                        {st.deductBeforeGst ? 'Deduct Before GST' : 'Deduct After GST'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                      Month {st.billingMonth} · {st.tripLines.length} trip(s) ·{' '}
                      {st.taxiReplacedTripsCount} replaced by taxi · {st.notPayableTripsCount} not
                      payable · GST {st.gstPct}% · TDS {st.tdsPct}%
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportStatement(st)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Export Party
                    </button>

                    {canLockStatement && hasPendingToLock && (
                      <button
                        type="button"
                        disabled={lockingPartyId === st.partyId}
                        onClick={() => void handleLockStatementDeductions(st)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        {lockingPartyId === st.partyId
                          ? 'Applying...'
                          : 'Apply to Month-End Statement'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Party Summary Bar */}
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 px-5 py-3 border-b border-slate-100 bg-white text-xs font-mono tabular-nums">
                  <div>
                    <div className="font-sans text-slate-500">Gross Trips</div>
                    <div className="text-sm font-bold text-slate-900">
                      ₹{st.grossTripPayable.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-slate-500">
                      Guard Route ({partyGuardStats.count} · incl.)
                    </div>
                    <div className="text-sm font-bold text-teal-700">
                      ₹{partyGuardStats.total.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-slate-500">Taxi Deductions</div>
                    <div className="text-sm font-bold text-rose-700">
                      -₹{st.approvedDeductionsTotal.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-slate-500">GST ({st.gstPct}%)</div>
                    <div className="text-sm font-bold text-slate-900">
                      +₹{st.gstAmount.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-slate-500">TDS ({st.tdsPct}%)</div>
                    <div className="text-sm font-bold text-amber-700">
                      -₹{st.tdsAmount.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-slate-500">Net Payable</div>
                    <div className="text-sm font-bold text-emerald-700">
                      ₹{st.netPayable.toLocaleString()}
                    </div>
                  </div>
                </div>

                {/* Trip Lines */}
                <div className="p-5 space-y-5">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                      Trip Earnings Breakdown ({st.tripLines.length})
                    </h3>
                    {st.tripLines.length === 0 ? (
                      <div className="text-xs text-slate-400">No trips recorded.</div>
                    ) : (
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                            <tr>
                              <th className="px-3 py-2">Date</th>
                              <th className="px-3 py-2">Route</th>
                              <th className="px-3 py-2">Original Cab</th>
                              <th className="px-3 py-2">Status &amp; Payability</th>
                              <th className="px-3 py-2 text-right">Guard Route</th>
                              <th className="px-3 py-2 text-right">Gross (INR)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {st.tripLines.map((line) => {
                              const guardCharge = getEligibleGuardCharge(line.tripId, st.partyLevel);
                              return (
                                <tr key={line.tripId}>
                                  <td className="px-3 py-2 font-mono">{line.date}</td>
                                  <td className="px-3 py-2 font-semibold text-slate-900">
                                    {line.routeCode}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-slate-700">
                                    {line.vehicleRegNo} · {line.driverName}
                                  </td>
                                  <td className="px-3 py-2">
                                    <span
                                      className={`inline-flex px-2 py-0.5 rounded border text-[11px] font-semibold ${
                                        line.payableMode === 'NOT_PAYABLE'
                                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                                          : line.servedByTaxi
                                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      }`}
                                    >
                                      {line.payableNote}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-teal-700">
                                    {guardCharge > 0 ? `₹${guardCharge.toLocaleString()}` : '₹0'}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                                    ₹{line.grossAmount.toLocaleString()}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Deduction Lines */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-rose-700 mb-2">
                      Taxi Replacement Deductions ({st.deductionLines.length})
                    </h3>
                    {st.deductionLines.length === 0 ? (
                      <div className="text-xs text-slate-400">
                        No taxi replacement deductions this month.
                      </div>
                    ) : (
                      <div className="overflow-x-auto border border-rose-200 rounded-lg">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-rose-50/70 border-b border-rose-200 text-rose-900">
                            <tr>
                              <th className="px-3 py-2">Date</th>
                              <th className="px-3 py-2">Route(s)</th>
                              <th className="px-3 py-2">Cab Reg</th>
                              <th className="px-3 py-2">Taxi Reg</th>
                              <th className="px-3 py-2">Reason &amp; Remarks</th>
                              <th className="px-3 py-2">Status</th>
                              <th className="px-3 py-2 text-right">Deduction (INR)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-rose-100">
                            {st.deductionLines.map((d) => (
                              <tr key={d.deductionId}>
                                <td className="px-3 py-2 font-mono">{d.date}</td>
                                <td className="px-3 py-2 font-semibold text-slate-900">
                                  {d.routeCodes.join(', ')}
                                </td>
                                <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                                  {d.vehicleRegNo}
                                </td>
                                <td className="px-3 py-2 font-mono text-slate-700">
                                  {d.taxiRegNo}
                                </td>
                                <td className="px-3 py-2 text-slate-700 max-w-[260px]">
                                  <strong>{d.reasonLabel}</strong> — {d.remarks}
                                </td>
                                <td className="px-3 py-2">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 font-semibold text-slate-700">
                                    {d.status === 'Applied' && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                                    {d.status}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-rose-700">
                                  -₹{d.amount.toLocaleString()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
