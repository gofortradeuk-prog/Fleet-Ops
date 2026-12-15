import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { computeTripGuardAmounts } from '../../lib/rateResolver';
import { mergeGuardRules } from '../../lib/rosterEngine';
import { listScopedShiftsForEmployees } from '../../services/employees.service';
import { getPlusDaysIso, getTodayIso } from '../../services/fleet.service';
import { listScopedRateCards } from '../../services/rateCards.service';
import { listScopedRosterConfigs, listScopedTrips } from '../../services/trips.service';
import {
  listScopedClientsSitesZones,
  listScopedVendors,
} from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { ShiftRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';

function formatInr(value: number): string {
  return `₹${Number(value || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

export const ReportsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const canExport = usePermission('reports', 'export');

  const todayIso = getTodayIso();
  const [fromDate, setFromDate] = useState(() => getPlusDaysIso(-30));
  const [toDate, setToDate] = useState(() => getPlusDaysIso(14));
  const [clientFilter, setClientFilter] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [boardedFilter, setBoardedFilter] = useState<'ALL' | 'YES' | 'NO'>('ALL');
  const [chargeableFilter, setChargeableFilter] = useState<'ALL' | 'YES' | 'NO'>('ALL');

  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [rateCards, setRateCards] = useState<RateCardRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());
  const [loading, setLoading] = useState(true);

  const loadReportData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [tripRows, vendorRows, cardRows] = await Promise.all([
        listScopedTrips(userProfile),
        listScopedVendors(userProfile),
        listScopedRateCards(userProfile),
      ]);

      const scopedMasters = await listScopedClientsSitesZones(userProfile, vendorRows);
      const scopedClientIds = scopedMasters.clients.map((c) => c.id);
      const clientIds = Array.from(new Set([...tripRows.map((t) => t.clientId), ...scopedClientIds]));
      const [shiftRows, cfgMap] = await Promise.all([
        listScopedShiftsForEmployees(userProfile, clientIds),
        listScopedRosterConfigs(userProfile, clientIds),
      ]);

      setTrips(tripRows);
      setClients(scopedMasters.clients);
      setVendors(vendorRows);
      setShifts(shiftRows);
      setRateCards(cardRows);
      setConfigsMap(cfgMap);
    } catch (err) {
      showToast({
        title: 'Failed to load Guard Report',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, showToast]);

  useEffect(() => {
    void loadReportData();
  }, [loadReportData]);

  const orgType = userProfile?.orgType ?? 'platform';
  const showClientAmt = orgType === 'platform' || orgType === 'client';
  const showVendorAmt = orgType === 'platform' || orgType === 'vendor';
  const showSubVendorAmt =
    orgType === 'platform' || orgType === 'vendor' || orgType === 'subvendor';

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);

  const guardReportRows = useMemo(() => {
    return trips
      .filter((t) => Boolean(t.guard?.required || t.escortNeeded))
      .filter((t) => {
        if (fromDate && t.date < fromDate) return false;
        if (toDate && t.date > toDate) return false;
        if (clientFilter !== 'ALL' && t.clientId !== clientFilter) return false;
        if (vendorFilter !== 'ALL' && t.vendorId !== vendorFilter && t.subVendorId !== vendorFilter) {
          return false;
        }
        const boarded = Boolean(t.guard ? t.guard.boarded : t.escortVerified);
        if (boardedFilter === 'YES' && !boarded) return false;
        if (boardedFilter === 'NO' && boarded) return false;

        const chargeable = t.guard ? t.guard.chargeable !== false : true;
        if (chargeableFilter === 'YES' && !chargeable) return false;
        if (chargeableFilter === 'NO' && chargeable) return false;
        return true;
      })
      .map((trip) => {
        const primaryZoneId = trip.originalZoneIds?.[0] ?? trip.stops[0]?.zoneId ?? '';
        const cfg = configsMap.get(trip.clientId);
        const guardRules = mergeGuardRules(cfg);
        const shift = shiftMap.get(trip.shiftId) ?? null;

        const billing = computeTripGuardAmounts({
          tripDate: trip.date,
          clientId: trip.clientId,
          siteId: trip.siteId,
          zoneId: primaryZoneId,
          vehicleTypeId: trip.vehicleTypeId,
          tripType: trip.direction,
          shift,
          nightShift: trip.nightShift,
          vendorId: trip.vendorId,
          subVendorId: trip.subVendorId,
          guard: trip.guard,
          escortNeeded: trip.escortNeeded,
          escortVerified: trip.escortVerified,
          rateCards,
          guardRules,
          assumeBoardedForEstimate: false,
        });

        const boarded = Boolean(trip.guard ? trip.guard.boarded : trip.escortVerified);
        const chargeable = trip.guard ? trip.guard.chargeable !== false : true;
        const guardDisplay =
          trip.guard?.guardName ||
          (trip.guard?.assignmentMode === 'VENDOR_TO_ASSIGN'
            ? 'Guard on board – vendor to assign'
            : 'Unassigned');

        return {
          trip,
          clientName: clientMap.get(trip.clientId)?.name ?? trip.clientId,
          vendorName: trip.vendorId
            ? vendorMap.get(trip.vendorId)?.legalName ?? trip.vendorId
            : '—',
          guardDisplay,
          guardPhone: trip.guard?.guardPhone ?? '—',
          pickupPoint: trip.guard?.pickupPoint || trip.stops[0]?.address || '—',
          pickupTime: trip.guard?.pickupTime || trip.stops[0]?.plannedTime || '—',
          boarded,
          chargeable,
          billing,
        };
      });
  }, [
    trips,
    fromDate,
    toDate,
    clientFilter,
    vendorFilter,
    boardedFilter,
    chargeableFilter,
    configsMap,
    shiftMap,
    rateCards,
    clientMap,
    vendorMap,
  ]);

  const totals = useMemo(() => {
    let boardedCount = 0;
    let notBoardedCount = 0;
    let overrideCount = 0;
    let billableCount = 0;
    let clientTotal = 0;
    let vendorTotal = 0;
    let subVendorTotal = 0;

    for (const r of guardReportRows) {
      if (r.boarded) boardedCount++;
      else notBoardedCount++;
      if (r.trip.guard?.supervisorOverride) overrideCount++;
      if (r.billing.eligibleForBilling) billableCount++;
      clientTotal += r.billing.clientGuardAmount;
      vendorTotal += r.billing.vendorGuardAmount;
      subVendorTotal += r.billing.subVendorGuardAmount;
    }

    return {
      totalRoutes: guardReportRows.length,
      boardedCount,
      notBoardedCount,
      overrideCount,
      billableCount,
      clientTotal: Number(clientTotal.toFixed(2)),
      vendorTotal: Number(vendorTotal.toFixed(2)),
      subVendorTotal: Number(subVendorTotal.toFixed(2)),
    };
  }, [guardReportRows]);

  const handleExportExcel = () => {
    if (guardReportRows.length === 0) {
      showToast({
        title: 'Nothing to export',
        description: 'No Guard route rows match your filters.',
        variant: 'warning',
      });
      return;
    }

    const rows = guardReportRows.map((r) => {
      const base: Record<string, string | number> = {
        Date: r.trip.date,
        Client: r.clientName,
        Route: r.trip.routeCode ?? r.trip.routeId,
        Direction: r.trip.direction,
        Vendor: r.vendorName,
        Cab: r.trip.vehicleRegNo ?? '—',
        Driver: r.trip.driverName ?? '—',
        Guard: r.guardDisplay,
        'Guard Phone': r.guardPhone,
        'Guard Pickup Point': r.pickupPoint,
        'Guard Pickup Time': r.pickupTime,
        Boarded: r.boarded ? 'Yes' : 'No',
        'Supervisor Override': r.trip.guard?.supervisorOverride ? 'Yes' : 'No',
        'Override / Not Boarded Reason':
          r.trip.guard?.supervisorOverrideReason || r.trip.guard?.notBoardedReason || '',
        Chargeable: r.chargeable ? 'Yes' : 'No',
        'Billing Eligibility': r.billing.reason,
      };
      if (showClientAmt) base['Client Guard ₹'] = r.billing.clientGuardAmount;
      if (showVendorAmt) base['Vendor Guard ₹'] = r.billing.vendorGuardAmount;
      if (showSubVendorAmt) base['Sub-vendor Guard ₹'] = r.billing.subVendorGuardAmount;
      return base;
    });

    const totalsRow: Record<string, string | number> = {
      Date: 'TOTAL',
      Client: `${totals.totalRoutes} route(s)`,
      Route: `Boarded: ${totals.boardedCount}`,
      Direction: '',
      Vendor: `Billable: ${totals.billableCount}`,
      Cab: '',
      Driver: '',
      Guard: '',
      'Guard Phone': '',
      'Guard Pickup Point': '',
      'Guard Pickup Time': '',
      Boarded: `${totals.boardedCount} Yes / ${totals.notBoardedCount} No`,
      'Supervisor Override': `${totals.overrideCount}`,
      'Override / Not Boarded Reason': '',
      Chargeable: '',
      'Billing Eligibility': '',
    };
    if (showClientAmt) totalsRow['Client Guard ₹'] = totals.clientTotal;
    if (showVendorAmt) totalsRow['Vendor Guard ₹'] = totals.vendorTotal;
    if (showSubVendorAmt) totalsRow['Sub-vendor Guard ₹'] = totals.subVendorTotal;
    rows.push(totalsRow);

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Guard Route Report');
    XLSX.writeFile(wb, `guard_route_report_${todayIso}.xlsx`);
    showToast({ title: 'Excel exported', variant: 'success' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Guard Route Report</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Track Guard allocation, boarding status, supervisor overrides, and Guard route billing without double billing.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadReportData()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canExport && (
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
            >
              <Download className="w-4 h-4" />
              Export Excel
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Guard Routes</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{totals.totalRoutes}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Guard Boarded</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{totals.boardedCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Not Boarded / Overrides</div>
          <div className="text-2xl font-bold text-rose-700 mt-1">
            {totals.notBoardedCount}{' '}
            <span className="text-xs font-medium text-amber-700">({totals.overrideCount} ovr)</span>
          </div>
        </div>
        {showClientAmt && (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-medium text-slate-500">Client Guard Total</div>
            <div className="text-xl font-bold text-indigo-700 mt-1">
              {formatInr(totals.clientTotal)}
            </div>
          </div>
        )}
        {showVendorAmt && (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-medium text-slate-500">Vendor Guard Total</div>
            <div className="text-xl font-bold text-slate-900 mt-1">
              {formatInr(totals.vendorTotal)}
            </div>
          </div>
        )}
        {showSubVendorAmt && (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-medium text-slate-500">Sub-vendor Guard Total</div>
            <div className="text-xl font-bold text-slate-900 mt-1">
              {formatInr(totals.subVendorTotal)}
            </div>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span>From</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-2 border border-slate-200 rounded-lg text-sm"
          />
          <span>To</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-2 border border-slate-200 rounded-lg text-sm"
          />
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="text-xs text-slate-500 hover:text-slate-900 underline"
            >
              All Dates
            </button>
          )}
        </div>

        <select
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
          className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
        >
          <option value="ALL">All Clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={vendorFilter}
          onChange={(e) => setVendorFilter(e.target.value)}
          className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
        >
          <option value="ALL">All Vendors</option>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.legalName}
            </option>
          ))}
        </select>

        <select
          value={boardedFilter}
          onChange={(e) => setBoardedFilter(e.target.value as 'ALL' | 'YES' | 'NO')}
          className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
        >
          <option value="ALL">Boarded: All</option>
          <option value="YES">Boarded: Yes</option>
          <option value="NO">Boarded: No</option>
        </select>

        <select
          value={chargeableFilter}
          onChange={(e) => setChargeableFilter(e.target.value as 'ALL' | 'YES' | 'NO')}
          className="px-3 py-2 border border-slate-200 rounded-lg text-sm"
        >
          <option value="ALL">Chargeable: All</option>
          <option value="YES">Chargeable: Yes</option>
          <option value="NO">Chargeable: No</option>
        </select>
      </div>

      {/* Report Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading Guard Route Report...</div>
        ) : guardReportRows.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No Guard-required routes found for the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Date & Route</th>
                  <th className="px-4 py-3">Client / Vendor</th>
                  <th className="px-4 py-3">Cab & Driver</th>
                  <th className="px-4 py-3">Guard & GUARD STOP</th>
                  <th className="px-4 py-3">Boarded / Chargeable</th>
                  {showClientAmt && <th className="px-4 py-3 text-right">Client Guard ₹</th>}
                  {showVendorAmt && <th className="px-4 py-3 text-right">Vendor Guard ₹</th>}
                  {showSubVendorAmt && <th className="px-4 py-3 text-right">Sub-vendor Guard ₹</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {guardReportRows.map((row) => (
                  <tr key={row.trip.id} className="hover:bg-slate-50/60 align-top">
                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-slate-900">
                        {row.trip.routeCode ?? row.trip.routeId}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {row.trip.date} · {row.trip.direction}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-slate-900">{row.clientName}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{row.vendorName}</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-slate-900">
                        {row.trip.vehicleRegNo || 'Unassigned'}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {row.trip.driverName || 'No Driver'}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-slate-900 flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        {row.guardDisplay}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">{row.guardPhone}</div>
                      <div className="text-[11px] text-indigo-700 mt-0.5">
                        GUARD STOP: {row.pickupPoint} ({row.pickupTime})
                      </div>
                    </td>
                    <td className="px-4 py-3.5 space-y-1">
                      <div className="flex flex-wrap gap-1.5">
                        {row.boarded ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Boarded: Yes
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Boarded: No
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-medium ${
                            row.chargeable
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {row.chargeable ? 'Chargeable' : 'Non-Chargeable'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">{row.billing.reason}</div>
                      {row.trip.guard?.supervisorOverride && (
                        <div className="text-[11px] text-amber-800">
                          Override: {row.trip.guard.supervisorOverrideReason}
                        </div>
                      )}
                    </td>
                    {showClientAmt && (
                      <td className="px-4 py-3.5 text-right font-semibold text-slate-900">
                        {formatInr(row.billing.clientGuardAmount)}
                      </td>
                    )}
                    {showVendorAmt && (
                      <td className="px-4 py-3.5 text-right font-semibold text-slate-900">
                        {formatInr(row.billing.vendorGuardAmount)}
                      </td>
                    )}
                    {showSubVendorAmt && (
                      <td className="px-4 py-3.5 text-right font-semibold text-slate-900">
                        {formatInr(row.billing.subVendorGuardAmount)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-900">
                <tr>
                  <td colSpan={4} className="px-4 py-3 text-right text-xs uppercase text-slate-600">
                    Totals ({totals.totalRoutes} routes · {totals.billableCount} billable)
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {totals.boardedCount} Boarded / {totals.notBoardedCount} Not Boarded
                  </td>
                  {showClientAmt && (
                    <td className="px-4 py-3 text-right text-indigo-700">
                      {formatInr(totals.clientTotal)}
                    </td>
                  )}
                  {showVendorAmt && (
                    <td className="px-4 py-3 text-right">{formatInr(totals.vendorTotal)}</td>
                  )}
                  {showSubVendorAmt && (
                    <td className="px-4 py-3 text-right">{formatInr(totals.subVendorTotal)}</td>
                  )}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
