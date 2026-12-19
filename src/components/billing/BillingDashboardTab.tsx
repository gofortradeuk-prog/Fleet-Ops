import React, { useMemo } from 'react';
import { Download } from 'lucide-react';
import { computeAgeingBucket, formatInr } from '../../lib/billingMath';
import { exportToExcel } from '../../lib/excel';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { ZoneRecord } from '../../types/masters';
import type { AgeingBucket, InvoiceRecord } from '../../types/billing';
import type { TripRecord } from '../../types/roster';

interface BillingDashboardTabProps {
  currentUser: UserRecord;
  billingMonth: string; // YYYY-MM or ALL
  invoices: InvoiceRecord[];
  trips: TripRecord[];
  clients: ClientRecord[];
  vendors: VendorRecord[];
  zones: ZoneRecord[];
  onOpenInvoice: (inv: InvoiceRecord) => void;
}

export const BillingDashboardTab: React.FC<BillingDashboardTabProps> = ({
  currentUser,
  billingMonth,
  invoices,
  trips,
  clients,
  vendors,
  zones,
  onOpenInvoice,
}) => {
  const isPlatform = currentUser.orgType === 'platform';
  const isClient = currentUser.orgType === 'client';

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const zoneMap = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);

  const scopedInvoices = useMemo(
    () =>
      invoices.filter(
        (inv) =>
          inv.status !== 'Cancelled' &&
          (billingMonth === 'ALL' || inv.billingMonth === billingMonth)
      ),
    [invoices, billingMonth]
  );

  const scopedTrips = useMemo(
    () =>
      trips.filter(
        (t) =>
          !t.isDeleted &&
          (billingMonth === 'ALL' || t.date.startsWith(billingMonth)) &&
          (t.status === 'Completed' || t.status === 'Taxi Deployed')
      ),
    [trips, billingMonth]
  );

  const kpis = useMemo(() => {
    const clientInvs = scopedInvoices.filter((i) => i.invoiceType === 'CLIENT_INVOICE');
    const vendorInvs = scopedInvoices.filter((i) => i.invoiceType === 'VENDOR_STATEMENT');
    const subVendorInvs = scopedInvoices.filter((i) => i.invoiceType === 'SUB_VENDOR_STATEMENT');

    const totalBilled = clientInvs.reduce((s, i) => s + Number(i.netPayableAmount || 0), 0);
    const totalCollected = clientInvs.reduce((s, i) => s + Number(i.paidAmount || 0), 0);
    const totalClientOutstanding = clientInvs.reduce(
      (s, i) => s + Number(i.outstandingAmount || 0),
      0
    );

    const totalVendorPayable = vendorInvs.reduce(
      (s, i) => s + Number(i.netPayableAmount || 0),
      0
    );
    const totalVendorPaid = vendorInvs.reduce((s, i) => s + Number(i.paidAmount || 0), 0);
    const totalVendorPending = vendorInvs.reduce(
      (s, i) => s + Number(i.outstandingAmount || 0),
      0
    );
    const totalSubVendorPayable = subVendorInvs.reduce(
      (s, i) => s + Number(i.netPayableAmount || 0),
      0
    );

    // Trip-level gross margin computed strictly for Platform Admin only
    let ratedClientRev = 0;
    let ratedVendorCost = 0;
    let ratedSubVendorCost = 0;
    let ratedTripCount = 0;
    let missingRateCount = 0;

    for (const t of scopedTrips) {
      if (isPlatform && t.billingStatus === 'Rate Missing') missingRateCount += 1;
      if (t.rateSnapshot) {
        ratedTripCount += 1;
        if (isPlatform) {
          ratedClientRev += Number(t.rateSnapshot.clientTotalBillable || 0);
          ratedVendorCost += Number(t.rateSnapshot.vendorTotalPayable || 0);
          ratedSubVendorCost += Number(t.rateSnapshot.subVendorTotalPayable || 0);
        }
      }
    }

    const grossMargin = isPlatform ? ratedClientRev - ratedVendorCost : 0;
    const grossMarginPct =
      isPlatform && ratedClientRev > 0 ? (grossMargin / ratedClientRev) * 100 : 0;

    // Ageing buckets
    const ageingTarget = isClient
      ? clientInvs
      : !isPlatform
      ? [...vendorInvs, ...subVendorInvs]
      : clientInvs;
    const ageing: Record<AgeingBucket, number> = {
      Current: 0,
      '0-30': 0,
      '31-60': 0,
      '61-90': 0,
      '90+': 0,
    };
    let overdueAmount = 0;
    for (const inv of ageingTarget) {
      const out = Number(inv.outstandingAmount || 0);
      if (out <= 0) continue;
      const { bucket, overdueDays } = computeAgeingBucket(inv.dueDate, inv.status);
      ageing[bucket] += out;
      if (overdueDays > 0) overdueAmount += out;
    }

    return {
      totalBilled,
      totalCollected,
      totalClientOutstanding,
      totalVendorPayable,
      totalVendorPaid,
      totalVendorPending,
      totalSubVendorPayable,
      ratedTripCount,
      missingRateCount,
      ratedClientRev,
      ratedVendorCost,
      ratedSubVendorCost,
      grossMargin,
      grossMarginPct,
      ageing,
      overdueAmount,
    };
  }, [scopedInvoices, scopedTrips, isClient, isPlatform]);

  // Margin breakdown by Client
  const clientMarginRows = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; trips: number; clientAmt: number; vendorAmt: number }
    >();
    for (const t of scopedTrips) {
      if (!t.rateSnapshot) continue;
      const cli = clientMap.get(t.clientId);
      const cur = map.get(t.clientId) ?? {
        id: t.clientId,
        name: cli?.name || t.clientId,
        trips: 0,
        clientAmt: 0,
        vendorAmt: 0,
      };
      cur.trips += 1;
      cur.clientAmt += Number(t.rateSnapshot.clientTotalBillable || 0);
      cur.vendorAmt += Number(t.rateSnapshot.vendorTotalPayable || 0);
      map.set(t.clientId, cur);
    }
    return Array.from(map.values())
      .map((r) => ({
        ...r,
        margin: r.clientAmt - r.vendorAmt,
        marginPct: r.clientAmt > 0 ? ((r.clientAmt - r.vendorAmt) / r.clientAmt) * 100 : 0,
      }))
      .sort((a, b) => b.clientAmt - a.clientAmt);
  }, [scopedTrips, clientMap]);

  // Margin breakdown by Vendor
  const vendorMarginRows = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        trips: number;
        clientAmt: number;
        vendorAmt: number;
        subVendorAmt: number;
      }
    >();
    for (const t of scopedTrips) {
      if (!t.rateSnapshot || !t.vendorId) continue;
      const vnd = vendorMap.get(t.vendorId);
      const cur = map.get(t.vendorId) ?? {
        id: t.vendorId,
        name: vnd?.tradeName || vnd?.legalName || t.vendorId,
        trips: 0,
        clientAmt: 0,
        vendorAmt: 0,
        subVendorAmt: 0,
      };
      cur.trips += 1;
      cur.clientAmt += Number(t.rateSnapshot.clientTotalBillable || 0);
      cur.vendorAmt += Number(t.rateSnapshot.vendorTotalPayable || 0);
      cur.subVendorAmt += Number(t.rateSnapshot.subVendorTotalPayable || 0);
      map.set(t.vendorId, cur);
    }
    return Array.from(map.values())
      .map((r) => ({
        ...r,
        margin: r.clientAmt - r.vendorAmt,
        subVendorSpread: r.subVendorAmt > 0 ? r.vendorAmt - r.subVendorAmt : 0,
      }))
      .sort((a, b) => b.vendorAmt - a.vendorAmt);
  }, [scopedTrips, vendorMap]);

  // Margin breakdown by Zone
  const zoneMarginRows = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; trips: number; clientAmt: number; vendorAmt: number }
    >();
    for (const t of scopedTrips) {
      if (!t.rateSnapshot) continue;
      const zId = t.rateSnapshot.zoneId || t.originalZoneIds?.[0] || t.stops[0]?.zoneId || 'general';
      const zObj = zoneMap.get(zId);
      const cur = map.get(zId) ?? {
        id: zId,
        name: zObj ? `${zObj.name} (${zObj.code})` : zId,
        trips: 0,
        clientAmt: 0,
        vendorAmt: 0,
      };
      cur.trips += 1;
      cur.clientAmt += Number(t.rateSnapshot.clientTotalBillable || 0);
      cur.vendorAmt += Number(t.rateSnapshot.vendorTotalPayable || 0);
      map.set(zId, cur);
    }
    return Array.from(map.values())
      .map((r) => ({
        ...r,
        margin: r.clientAmt - r.vendorAmt,
        marginPct: r.clientAmt > 0 ? ((r.clientAmt - r.vendorAmt) / r.clientAmt) * 100 : 0,
      }))
      .sort((a, b) => b.trips - a.trips);
  }, [scopedTrips, zoneMap]);

  const handleExportSummary = () => {
    const rows = [
      ...clientMarginRows.map((r) => ({
        Dimension: 'Client',
        Name: r.name,
        Trips: r.trips,
        ClientRevenue: r.clientAmt,
        VendorPayable: r.vendorAmt,
        GrossMargin: r.margin,
        MarginPct: `${r.marginPct.toFixed(1)}%`,
      })),
      ...vendorMarginRows.map((r) => ({
        Dimension: 'Vendor',
        Name: r.name,
        Trips: r.trips,
        ClientRevenue: r.clientAmt,
        VendorPayable: r.vendorAmt,
        GrossMargin: r.margin,
        MarginPct: r.clientAmt > 0 ? `${((r.margin / r.clientAmt) * 100).toFixed(1)}%` : '0%',
      })),
      ...zoneMarginRows.map((r) => ({
        Dimension: 'Zone',
        Name: r.name,
        Trips: r.trips,
        ClientRevenue: r.clientAmt,
        VendorPayable: r.vendorAmt,
        GrossMargin: r.margin,
        MarginPct: `${r.marginPct.toFixed(1)}%`,
      })),
    ];
    exportToExcel(
      rows.length ? rows : [{ Info: 'No rated trips in selected period' }],
      'Billing Margin Summary',
      `Billing_Dashboard_${billingMonth}`
    );
  };

  return (
    <div className="space-y-6">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {!isClient && !isPlatform ? (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Total Payable Billed</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                {formatInr(
                  currentUser.orgType === 'subvendor'
                    ? kpis.totalSubVendorPayable
                    : kpis.totalVendorPayable,
                  false
                )}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {scopedInvoices.length} statement{scopedInvoices.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Settled / Paid</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight text-emerald-700 font-mono tabular-nums">
                {formatInr(
                  scopedInvoices.reduce((s, i) => s + Number(i.paidAmount || 0), 0),
                  false
                )}
              </p>
              <p className="mt-1 text-xs text-slate-500">Verified payouts & TDS</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Balance Pending</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight text-amber-700 font-mono tabular-nums">
                {formatInr(
                  scopedInvoices.reduce((s, i) => s + Number(i.outstandingAmount || 0), 0),
                  false
                )}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Overdue: {formatInr(kpis.overdueAmount, false)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Completed Trips</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                {scopedTrips.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">Period {billingMonth}</p>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Total Client Billed (AR)</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                {formatInr(kpis.totalBilled, false)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Collected: <span className="font-mono">{formatInr(kpis.totalCollected, false)}</span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">AR Outstanding & Overdue</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight text-amber-700 font-mono tabular-nums">
                {formatInr(kpis.totalClientOutstanding, false)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Overdue: <span className="font-mono text-rose-700">{formatInr(kpis.overdueAmount, false)}</span>
              </p>
            </div>
            {isPlatform && (
              <>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-500">Vendor + Sub-Vendor Payable (AP)</p>
                  <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                    {formatInr(kpis.totalVendorPayable + kpis.totalSubVendorPayable, false)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Pending payout: <span className="font-mono">{formatInr(kpis.totalVendorPending, false)}</span>
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-500">Rated Trip Gross Margin</p>
                  <p
                    className={`mt-1.5 text-2xl font-bold tracking-tight font-mono tabular-nums ${
                      kpis.grossMargin >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {formatInr(kpis.grossMargin, false)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {kpis.grossMarginPct.toFixed(1)}% across {kpis.ratedTripCount} rated trips
                    {kpis.missingRateCount > 0 ? ` · ${kpis.missingRateCount} rate missing` : ''}
                  </p>
                </div>
              </>
            )}
            {isClient && (
              <>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-500">Total Collected / Settled</p>
                  <p className="mt-1.5 text-2xl font-bold tracking-tight text-emerald-700 font-mono tabular-nums">
                    {formatInr(kpis.totalCollected, false)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Verified invoice receipts</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-500">Billed / Rated Trips</p>
                  <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                    {kpis.ratedTripCount}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Period {billingMonth}</p>
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* Receivables / Payables Ageing Strip */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Outstanding Ageing Breakdown
            </h3>
            <p className="text-xs text-slate-500">
              Buckets computed from invoice due date on unpaid & partially paid documents
            </p>
          </div>
          {isPlatform && (
            <button
              type="button"
              onClick={handleExportSummary}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export Margin Workbook
            </button>
          )}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {(['Current', '0-30', '31-60', '61-90', '90+'] as AgeingBucket[]).map((bucket) => (
            <div
              key={bucket}
              className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2.5"
            >
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {bucket === 'Current' ? 'Not Due' : `${bucket} Days`}
              </p>
              <p
                className={`mt-1 text-base font-bold font-mono tabular-nums ${
                  bucket === '61-90' || bucket === '90+'
                    ? kpis.ageing[bucket] > 0
                      ? 'text-rose-700'
                      : 'text-slate-900'
                    : 'text-slate-900'
                }`}
              >
                {formatInr(kpis.ageing[bucket], false)}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Margin Tables by Client, Vendor, Zone (Platform view) */}
      {isPlatform && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          {/* By Client */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">Margin by Client</h3>
              <p className="text-xs text-slate-500">Client billable vs vendor payable</p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Client</th>
                    <th className="px-3 py-2 text-right font-semibold">Trips</th>
                    <th className="px-3 py-2 text-right font-semibold">Billed</th>
                    <th className="px-3 py-2 text-right font-semibold">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {clientMarginRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                        No rated trips in period
                      </td>
                    </tr>
                  ) : (
                    clientMarginRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-900">{row.name}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{row.trips}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatInr(row.clientAmt, false)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-semibold font-mono tabular-nums ${
                            row.margin >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatInr(row.margin, false)} ({row.marginPct.toFixed(0)}%)
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* By Vendor */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">Margin by Vendor</h3>
              <p className="text-xs text-slate-500">Primary vendor & sub-vendor spread</p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Vendor</th>
                    <th className="px-3 py-2 text-right font-semibold">Trips</th>
                    <th className="px-3 py-2 text-right font-semibold">Payable</th>
                    <th className="px-3 py-2 text-right font-semibold">Net Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vendorMarginRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                        No rated trips in period
                      </td>
                    </tr>
                  ) : (
                    vendorMarginRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-900">{row.name}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{row.trips}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatInr(row.vendorAmt, false)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-semibold font-mono tabular-nums ${
                            row.margin >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatInr(row.margin, false)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* By Zone */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">Margin by Zone</h3>
              <p className="text-xs text-slate-500">Zone profitability & volume</p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Zone</th>
                    <th className="px-3 py-2 text-right font-semibold">Trips</th>
                    <th className="px-3 py-2 text-right font-semibold">Billed</th>
                    <th className="px-3 py-2 text-right font-semibold">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {zoneMarginRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                        No rated trips in period
                      </td>
                    </tr>
                  ) : (
                    zoneMarginRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-900">{row.name}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{row.trips}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatInr(row.clientAmt, false)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-semibold font-mono tabular-nums ${
                            row.margin >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatInr(row.margin, false)} ({row.marginPct.toFixed(0)}%)
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Recent Open / Overdue Invoices quick action table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Recent Invoices & Statements</h3>
            <p className="text-xs text-slate-500">Click any row to inspect grouped lines, tax breakup, and cab annexure</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Invoice No</th>
                <th className="px-4 py-2.5 text-left font-semibold">Party</th>
                <th className="px-4 py-2.5 text-left font-semibold">Type / Month</th>
                <th className="px-4 py-2.5 text-right font-semibold">Net Payable</th>
                <th className="px-4 py-2.5 text-right font-semibold">Outstanding</th>
                <th className="px-4 py-2.5 text-left font-semibold">Status & Ageing</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {scopedInvoices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    No invoices or payable statements generated for this period yet. Use the Monthly Billing Run wizard to generate them.
                  </td>
                </tr>
              ) : (
                scopedInvoices.slice(0, 12).map((inv) => {
                  const age = computeAgeingBucket(inv.dueDate, inv.status);
                  return (
                    <tr
                      key={inv.id}
                      onClick={() => onOpenInvoice(inv)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                        {inv.invoiceNumber}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-800">{inv.partyName}</td>
                      <td className="px-4 py-2.5 text-slate-500">
                        {inv.invoiceType === 'CLIENT_INVOICE'
                          ? 'Client Invoice'
                          : inv.invoiceType === 'VENDOR_STATEMENT'
                          ? 'Vendor Statement'
                          : 'Sub-Vendor Statement'}{' '}
                        · {inv.billingMonth}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatInr(inv.netPayableAmount)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                        {formatInr(inv.outstandingAmount)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        <span className="font-medium">{inv.status}</span>
                        {age.overdueDays > 0 && (
                          <span className="text-rose-600"> · {age.overdueDays}d overdue</span>
                        )}
                        {inv.hasOpenDispute && (
                          <span className="text-amber-700"> · Dispute Open</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
