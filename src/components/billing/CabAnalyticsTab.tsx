import React, { useMemo, useState } from 'react';
import { BarChart3, Download, Search, TrendingUp, Users } from 'lucide-react';
import { formatInr } from '../../lib/billingMath';
import type { UserRecord } from '../../types/auth';
import type { CabBillingPortfolioResult } from '../../types/billing';

interface CabAnalyticsTabProps {
  currentUser: UserRecord;
  billingMonth: string;
  portfolio: CabBillingPortfolioResult;
}

type SortKey =
  | 'MARGIN_DESC'
  | 'MARGIN_ASC'
  | 'UTILIZATION_DESC'
  | 'UTILIZATION_ASC'
  | 'TRIPS_DESC'
  | 'KM_DESC';

export const CabAnalyticsTab: React.FC<CabAnalyticsTabProps> = ({
  currentUser,
  billingMonth,
  portfolio,
}) => {
  const isPlatform = currentUser.orgType === 'platform';
  const [viewMode, setViewMode] = useState<'PROFITABILITY' | 'UTILISATION'>(
    isPlatform ? 'PROFITABILITY' : 'UTILISATION'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>(
    isPlatform ? 'MARGIN_DESC' : 'UTILIZATION_DESC'
  );

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = portfolio.cabStatements.filter((c) => {
      if (!q) return true;
      return (
        c.vehicleRegNo.toLowerCase().includes(q) ||
        c.vehicleTypeName.toLowerCase().includes(q) ||
        c.ownerPartyName.toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'MARGIN_DESC') return b.marginAmount - a.marginAmount;
      if (sortBy === 'MARGIN_ASC') return a.marginAmount - b.marginAmount;
      if (sortBy === 'UTILIZATION_DESC') return b.seatUtilizationPct - a.seatUtilizationPct;
      if (sortBy === 'UTILIZATION_ASC') return a.seatUtilizationPct - b.seatUtilizationPct;
      if (sortBy === 'TRIPS_DESC') return b.totalTrips - a.totalTrips;
      return b.totalGpsKm - a.totalGpsKm;
    });
  }, [portfolio.cabStatements, searchQuery, sortBy]);

  const kpis = useMemo(() => {
    const totalClientRev = rows.reduce((s, r) => s + r.clientRevenueTotal, 0);
    const totalOwnerCost = rows.reduce((s, r) => s + r.netPayable, 0);
    const totalMargin = totalClientRev - totalOwnerCost;
    const marginPct = totalClientRev > 0 ? (totalMargin / totalClientRev) * 100 : 0;

    const totalDutyDays = rows.reduce((s, r) => s + r.dutyDays, 0);
    const totalIdleDays = rows.reduce((s, r) => s + r.idleDays, 0);
    const avgTripsPerDay =
      rows.length > 0
        ? rows.reduce((s, r) => s + r.tripsPerDay, 0) / rows.length
        : 0;
    const avgKmPerDay =
      rows.length > 0
        ? rows.reduce((s, r) => s + r.kmPerDay, 0) / rows.length
        : 0;
    const avgSeatUtil =
      rows.length > 0
        ? rows.reduce((s, r) => s + r.seatUtilizationPct, 0) / rows.length
        : 0;

    return {
      totalClientRev,
      totalOwnerCost,
      totalMargin,
      marginPct,
      totalDutyDays,
      totalIdleDays,
      avgTripsPerDay,
      avgKmPerDay,
      avgSeatUtil,
    };
  }, [rows]);

  const handleExportAnalytics = async () => {
    const XLSX = await import('xlsx');
    const sheetRows = rows.map((r) => {
      const base: Record<string, string | number> = {
        'Cab Reg No': r.vehicleRegNo,
        'Vehicle Type': r.vehicleTypeName,
        'Seating Capacity': r.seatingCapacity,
        'Owner Party': r.ownerPartyName,
        'Duty Days': r.dutyDays,
        'Days In Month': r.daysInMonth,
        'Idle Days': r.idleDays,
        'Billable Trips': r.totalTrips,
        'Trips / Duty Day': r.tripsPerDay,
        'Total GPS Km': r.totalGpsKm,
        'Km / Duty Day': r.kmPerDay,
        'Seat Utilisation %': r.seatUtilizationPct,
      };
      if (isPlatform) {
        base['Client Revenue Attributed (INR)'] = r.clientRevenueTotal;
        base['Cab Owner Net Cost (INR)'] = r.netPayable;
        base['Gross Margin (INR)'] = r.marginAmount;
        base['Margin %'] = r.marginPct;
      }
      return base;
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(sheetRows.length ? sheetRows : [{ Notice: 'No cab data' }]),
      'Cab Analytics'
    );
    XLSX.writeFile(wb, `Cab_Analytics_${billingMonth}.xlsx`);
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {isPlatform && viewMode === 'PROFITABILITY' ? (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Client Revenue Attributed
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                {formatInr(kpis.totalClientRev)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Cab Owner Net Cost
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                {formatInr(kpis.totalOwnerCost)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Portfolio Margin
              </p>
              <p
                className={`mt-1 text-xl font-bold font-mono tabular-nums ${
                  kpis.totalMargin >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {formatInr(kpis.totalMargin)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Avg Gross Margin %
              </p>
              <p
                className={`mt-1 text-xl font-bold font-mono tabular-nums ${
                  kpis.marginPct >= 15
                    ? 'text-emerald-700'
                    : kpis.marginPct >= 0
                    ? 'text-amber-700'
                    : 'text-rose-700'
                }`}
              >
                {kpis.marginPct.toFixed(1)}%
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Total Duty / Idle Days
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                {kpis.totalDutyDays}{' '}
                <span className="text-sm font-normal text-slate-500">
                  / {kpis.totalIdleDays} idle
                </span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Avg Trips / Duty Day
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                {kpis.avgTripsPerDay.toFixed(2)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Avg Km / Duty Day
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                {kpis.avgKmPerDay.toFixed(1)} km
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Avg Seat Utilisation
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-teal-700">
                {kpis.avgSeatUtil.toFixed(1)}%
              </p>
            </div>
          </>
        )}
      </div>

      {/* Controls */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {isPlatform && (
            <div className="flex rounded-lg bg-slate-100 p-1 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('PROFITABILITY')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium whitespace-nowrap ${
                  viewMode === 'PROFITABILITY'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <TrendingUp className="h-3.5 w-3.5" />
                Cab Profitability
              </button>
              <button
                type="button"
                onClick={() => setViewMode('UTILISATION')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium whitespace-nowrap ${
                  viewMode === 'UTILISATION'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Cab Utilisation
              </button>
            </div>
          )}

          {!isPlatform && (
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <BarChart3 className="h-4 w-4 text-teal-600" />
              Cab Fleet Utilisation ({billingMonth})
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter cab or owner…"
              className="w-52 rounded-lg border border-slate-300 pl-8 pr-3 py-1 text-xs"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
          >
            {isPlatform && (
              <>
                <option value="MARGIN_DESC">Highest Margin</option>
                <option value="MARGIN_ASC">Lowest Margin</option>
              </>
            )}
            <option value="UTILIZATION_DESC">Highest Seat Utilisation</option>
            <option value="UTILIZATION_ASC">Lowest Seat Utilisation</option>
            <option value="TRIPS_DESC">Most Trips</option>
            <option value="KM_DESC">Highest GPS Km</option>
          </select>

          <button
            type="button"
            disabled={rows.length === 0}
            onClick={handleExportAnalytics}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export Excel
          </button>
        </div>
      </div>

      {/* Data Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No cab performance data for {billingMonth}.
          </div>
        ) : isPlatform && viewMode === 'PROFITABILITY' ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 text-left font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pl-4 pr-3">Cab &amp; Type</th>
                  <th className="py-2.5 pr-3">Owner Party</th>
                  <th className="py-2.5 pr-3 text-right">Trips</th>
                  <th className="py-2.5 pr-3 text-right">GPS Km</th>
                  <th className="py-2.5 pr-3 text-right">Client Revenue</th>
                  <th className="py-2.5 pr-3 text-right">Owner Net Payout</th>
                  <th className="py-2.5 pr-3 text-right">Deductions</th>
                  <th className="py-2.5 pr-3 text-right">Margin (₹)</th>
                  <th className="py-2.5 pr-4 text-right">Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.cabKey} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pl-4 pr-3">
                      <div className="font-mono font-semibold text-slate-900">
                        {r.vehicleRegNo}
                      </div>
                      <div className="text-[11px] text-slate-500">{r.vehicleTypeName}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">
                      {r.ownerPartyName}{' '}
                      <span className="text-[11px] uppercase text-slate-400">
                        · {r.ownerPartyLevel}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {r.totalTrips}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {r.totalGpsKm.toFixed(1)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-medium text-slate-900">
                      {formatInr(r.clientRevenueTotal)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700">
                      {formatInr(r.netPayable)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-rose-700">
                      {r.taxiDeductionsTotal > 0 ? formatInr(r.taxiDeductionsTotal) : '—'}
                    </td>
                    <td
                      className={`py-2.5 pr-3 text-right font-mono tabular-nums font-semibold ${
                        r.marginAmount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatInr(r.marginAmount)}
                    </td>
                    <td
                      className={`py-2.5 pr-4 text-right font-mono tabular-nums font-semibold ${
                        r.marginPct >= 15
                          ? 'text-emerald-700'
                          : r.marginPct >= 0
                          ? 'text-amber-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {r.marginPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead>
                <tr className="bg-slate-50 text-left font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pl-4 pr-3">Cab &amp; Type</th>
                  <th className="py-2.5 pr-3">Owner Party</th>
                  <th className="py-2.5 pr-3 text-right">Duty Days</th>
                  <th className="py-2.5 pr-3 text-right">Idle Days</th>
                  <th className="py-2.5 pr-3 text-right">Trips / Day</th>
                  <th className="py-2.5 pr-3 text-right">Km / Day</th>
                  <th className="py-2.5 pr-3 text-right">Capacity</th>
                  <th className="py-2.5 pr-3 text-right">Seat Util %</th>
                  <th className="py-2.5 pr-4 text-right">Efficiency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const health =
                    r.seatUtilizationPct >= 60
                      ? { label: 'Optimal', cls: 'text-emerald-700' }
                      : r.seatUtilizationPct >= 35
                      ? { label: 'Moderate', cls: 'text-amber-700' }
                      : { label: 'Under-Utilised', cls: 'text-rose-700' };
                  return (
                    <tr key={r.cabKey} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pl-4 pr-3">
                        <div className="font-mono font-semibold text-slate-900">
                          {r.vehicleRegNo}
                        </div>
                        <div className="text-[11px] text-slate-500">{r.vehicleTypeName}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700">{r.ownerPartyName}</td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-medium text-slate-900">
                        {r.dutyDays} / {r.daysInMonth}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600">
                        {r.idleDays}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {r.tripsPerDay.toFixed(2)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {r.kmPerDay.toFixed(1)} km
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {r.seatingCapacity} seats
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {r.seatUtilizationPct.toFixed(1)}%
                      </td>
                      <td className={`py-2.5 pr-4 text-right font-medium ${health.cls}`}>
                        {health.label}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
