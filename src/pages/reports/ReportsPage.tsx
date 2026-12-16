import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Car,
  Clock,
  Download,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { computeTripGuardAmounts } from '../../lib/rateResolver';
import { mergeGuardRules } from '../../lib/rosterEngine';
import {
  buildCabIdleAndDeadKmReport,
  subscribeScopedFreeCabEvents,
} from '../../services/controlDesk.service';
import { listScopedShiftsForEmployees } from '../../services/employees.service';
import { getPlusDaysIso, getTodayIso } from '../../services/fleet.service';
import { listScopedRateCards } from '../../services/rateCards.service';
import {
  listScopedCabDeductions,
  listScopedTaxiDeployments,
  TAXI_REASONS,
} from '../../services/taxi.service';
import { listScopedRosterConfigs, listScopedTrips } from '../../services/trips.service';
import {
  listScopedClientsSitesZones,
  listScopedVendors,
} from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { FreeCabEventRecord } from '../../types/fleet';
import type { ShiftRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';
import type { CabDeductionRecord, TaxiDeploymentRecord } from '../../types/taxi';

function formatInr(value: number): string {
  return `₹${Number(value || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function formatDurationSec(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

export const ReportsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const canExport = usePermission('reports', 'export');

  const [activeTab, setActiveTab] = useState<'guard' | 'controlDesk' | 'taxi'>('guard');

  const todayIso = getTodayIso();
  const [fromDate, setFromDate] = useState(() => getPlusDaysIso(-30));
  const [toDate, setToDate] = useState(() => getPlusDaysIso(14));
  const [clientFilter, setClientFilter] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [subVendorFilter, setSubVendorFilter] = useState('ALL');
  const [cabFilter, setCabFilter] = useState('');
  const [driverFilter, setDriverFilter] = useState('');
  const [reasonFilter, setReasonFilter] = useState('ALL');
  const [boardedFilter, setBoardedFilter] = useState<'ALL' | 'YES' | 'NO'>('ALL');
  const [chargeableFilter, setChargeableFilter] = useState<'ALL' | 'YES' | 'NO'>('ALL');

  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [taxiDeployments, setTaxiDeployments] = useState<TaxiDeploymentRecord[]>([]);
  const [cabDeductions, setCabDeductions] = useState<CabDeductionRecord[]>([]);
  const [freeCabEvents, setFreeCabEvents] = useState<FreeCabEventRecord[]>([]);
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
      const [tripRows, vendorRows, cardRows, depRows, dedRows] = await Promise.all([
        listScopedTrips(userProfile),
        listScopedVendors(userProfile),
        listScopedRateCards(userProfile),
        listScopedTaxiDeployments(userProfile).catch(() => [] as TaxiDeploymentRecord[]),
        listScopedCabDeductions(userProfile).catch(() => [] as CabDeductionRecord[]),
      ]);

      const scopedMasters = await listScopedClientsSitesZones(userProfile, vendorRows);
      const scopedClientIds = scopedMasters.clients.map((c) => c.id);
      const clientIds = Array.from(new Set([...tripRows.map((t) => t.clientId), ...scopedClientIds]));
      const [shiftRows, cfgMap] = await Promise.all([
        listScopedShiftsForEmployees(userProfile, clientIds),
        listScopedRosterConfigs(userProfile, clientIds),
      ]);

      setTrips(tripRows);
      setTaxiDeployments(depRows);
      setCabDeductions(dedRows);
      setClients(scopedMasters.clients);
      setVendors(vendorRows);
      setShifts(shiftRows);
      setRateCards(cardRows);
      setConfigsMap(cfgMap);
    } catch (err) {
      showToast({
        title: 'Failed to load Report Data',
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

  useEffect(() => {
    if (!userProfile) return;
    const unsub = subscribeScopedFreeCabEvents(
      userProfile,
      (rows) => setFreeCabEvents(rows),
      false,
      (err) => {
        showToast({
          title: 'Failed to load Cab Idle SLA events',
          description: extractFriendlyErrorMessage(err),
          variant: 'warning',
        });
      }
    );
    return () => unsub();
  }, [userProfile, showToast]);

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

  const slaReport = useMemo(() => {
    return buildCabIdleAndDeadKmReport({
      events: freeCabEvents,
      fromDate,
      toDate,
      vendorFilter,
    });
  }, [freeCabEvents, fromDate, toDate, vendorFilter]);

  const deductionByDeploymentId = useMemo(() => {
    const map = new Map<string, CabDeductionRecord>();
    for (const d of cabDeductions) {
      map.set(d.deploymentId, d);
    }
    return map;
  }, [cabDeductions]);

  const taxiReportRows = useMemo(() => {
    const cabQ = cabFilter.trim().toLowerCase();
    const drvQ = driverFilter.trim().toLowerCase();
    return taxiDeployments
      .filter((dep) => {
        if (fromDate && dep.date < fromDate) return false;
        if (toDate && dep.date > toDate) return false;
        if (clientFilter !== 'ALL' && dep.clientId !== clientFilter) return false;
        if (
          vendorFilter !== 'ALL' &&
          dep.originalVendorId !== vendorFilter &&
          dep.originalSubVendorId !== vendorFilter
        ) {
          return false;
        }
        if (subVendorFilter !== 'ALL' && dep.originalSubVendorId !== subVendorFilter) return false;
        if (reasonFilter !== 'ALL' && dep.reason !== reasonFilter) return false;
        if (cabQ && !(dep.originalVehicleRegNo || '').toLowerCase().includes(cabQ)) return false;
        if (drvQ && !(dep.originalDriverName || '').toLowerCase().includes(drvQ)) return false;
        return true;
      })
      .map((dep) => {
        const ded = deductionByDeploymentId.get(dep.id) ?? null;
        const recovered =
          ded && (ded.status === 'Approved' || ded.status === 'Applied') ? ded.amount : 0;
        return {
          deployment: dep,
          deduction: ded,
          recovered,
          netCost: Number(dep.taxiAmount || 0) - recovered,
        };
      });
  }, [
    taxiDeployments,
    fromDate,
    toDate,
    clientFilter,
    vendorFilter,
    subVendorFilter,
    reasonFilter,
    cabFilter,
    driverFilter,
    deductionByDeploymentId,
  ]);

  const taxiSummary = useMemo(() => {
    const totalTaxiCost = taxiReportRows.reduce(
      (s, r) => s + Number(r.deployment.taxiAmount || 0),
      0
    );
    const totalRecovered = taxiReportRows.reduce((s, r) => s + r.recovered, 0);
    const pendingAmount = taxiReportRows.reduce(
      (s, r) =>
        s +
        (r.deduction &&
        (r.deduction.status === 'Pending Approval' || r.deduction.status === 'Disputed')
          ? r.deduction.amount
          : 0),
      0
    );
    return {
      count: taxiReportRows.length,
      totalTaxiCost,
      totalRecovered,
      netCostToUs: totalTaxiCost - totalRecovered,
      pendingAmount,
    };
  }, [taxiReportRows]);

  const handleExportExcel = () => {
    if (activeTab === 'taxi') {
      if (taxiReportRows.length === 0) {
        showToast({
          title: 'Nothing to export',
          description: 'No taxi replacements match your filters.',
          variant: 'warning',
        });
        return;
      }
      const rows = taxiReportRows.map((r) => ({
        Date: r.deployment.date,
        Routes: r.deployment.routeCodes.join(', '),
        Client: clientMap.get(r.deployment.clientId)?.name ?? r.deployment.clientId,
        Vendor:
          vendorMap.get(r.deployment.originalVendorId ?? '')?.legalName ??
          r.deployment.originalVendorId ??
          '—',
        'Sub-vendor':
          vendorMap.get(r.deployment.originalSubVendorId ?? '')?.legalName ??
          r.deployment.originalSubVendorId ??
          '',
        'Original Cab': r.deployment.originalVehicleRegNo ?? 'Unassigned',
        'Original Driver': r.deployment.originalDriverName ?? '—',
        Reason: r.deployment.reasonLabel,
        'Taxi Reg': r.deployment.taxiRegNo,
        Supplier: r.deployment.supplierName,
        'Taxi Cost (INR)': r.deployment.taxiAmount,
        'Deduction (INR)': r.deduction?.amount ?? r.deployment.deductionAmount,
        'Deduction Status': r.deduction?.status ?? 'Pending',
        'Recovered (INR)': r.recovered,
        'Net Cost to Us (INR)': r.netCost,
        Remarks: r.deployment.remarks,
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Taxi & Deductions');
      XLSX.writeFile(wb, `taxi_deductions_report_${todayIso}.xlsx`);
      showToast({ title: 'Taxi & Deductions Excel exported', variant: 'success' });
      return;
    }

    if (activeTab === 'controlDesk') {
      if (slaReport.cycles.length === 0) {
        showToast({
          title: 'Nothing to export',
          description: 'No Free Cab / Dead Km cycles match your filters.',
          variant: 'warning',
        });
        return;
      }

      const cycleRows = slaReport.cycles.map((c) => ({
        Date: c.date,
        'Event ID': c.eventId,
        'Cab Reg No': c.regNo,
        Driver: c.driverName,
        Vendor: vendorMap.get(c.vendorId)?.legalName ?? c.vendorId,
        'Free Location': c.address,
        'Free Since': c.freeAt,
        'Acknowledged At': c.acknowledgedAt ?? '',
        'Allocated At': c.allocatedAt ?? '',
        'Allocated Trip ID': c.allocatedTripId ?? '',
        'Idle Minutes': c.idleMinutes,
        'Dead Km': c.deadKm,
        'Ack Latency (sec)': c.ackLatencySec ?? '',
        'Alloc Latency (sec)': c.allocLatencySec ?? '',
        Supervisor: c.supervisorName,
        Outcome: c.resolutionAction,
      }));

      const supRows = slaReport.bySupervisor.map((s) => ({
        Supervisor: s.supervisorName,
        'Events Handled': s.eventsHandled,
        Allocations: s.allocationsCount,
        'Avg Ack (sec)': s.avgAckSec ?? '',
        'Avg Alloc (sec)': s.avgAllocSec ?? '',
        Escalated: s.escalatedCount,
      }));

      const vendorRows = slaReport.byVendor.map((v) => ({
        Vendor: vendorMap.get(v.vendorId)?.legalName ?? v.vendorId,
        Cycles: v.cycles,
        'Total Idle (min)': v.idleMinutes,
        'Total Dead Km': v.deadKm,
      }));

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cycleRows), 'Free Cab Cycles');
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          supRows.length > 0 ? supRows : [{ Supervisor: 'No supervisor actions yet' }]
        ),
        'Supervisor SLA'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          vendorRows.length > 0 ? vendorRows : [{ Vendor: 'No vendor cycles yet' }]
        ),
        'Vendor Dead Km'
      );
      XLSX.writeFile(wb, `cab_idle_deadkm_sla_report_${todayIso}.xlsx`);
      showToast({ title: 'SLA & Dead Km Excel exported', variant: 'success' });
      return;
    }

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
          <h1 className="text-2xl font-bold text-slate-900">
            {activeTab === 'guard'
              ? 'Guard Route Report'
              : activeTab === 'controlDesk'
              ? 'Cab Idle Time, Dead Km & Supervisor SLA'
              : 'Replacement Taxi & Cab Deductions Report'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {activeTab === 'guard'
              ? 'Track Guard allocation, boarding status, supervisor overrides, and Guard route billing without double billing.'
              : activeTab === 'controlDesk'
              ? 'Monitor cab idle duration after Duty Complete, dead-head kilometers to next pickup, and supervisor acknowledgement/allocation SLA.'
              : 'Audit external taxi costs, cab deductions recovered from vendors, and net cost to us by cab, driver, reason, and date.'}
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

      {/* Report Tab Switcher */}
      <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('guard')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
            activeTab === 'guard'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <Shield className="w-4 h-4" />
          Guard Route Report
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('controlDesk')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
            activeTab === 'controlDesk'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <Activity className="w-4 h-4" />
          Cab Idle Time, Dead Km &amp; Supervisor SLA
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('taxi')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
            activeTab === 'taxi'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <Car className="w-4 h-4" />
          Taxi &amp; Deductions
        </button>
      </div>

      {activeTab === 'guard' ? (
        <>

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
        </>
      ) : (
        <>
          {/* Control Desk SLA KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Total Free Cycles</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">
                {slaReport.cycles.length}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Total Cab Idle Time</div>
              <div className="text-2xl font-bold text-amber-700 mt-1">
                {slaReport.totalIdleMinutes}{' '}
                <span className="text-xs font-semibold text-slate-500">min</span>
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Total Dead Km</div>
              <div className="text-2xl font-bold text-indigo-700 mt-1">
                {slaReport.totalDeadKm.toFixed(1)}{' '}
                <span className="text-xs font-semibold text-slate-500">km</span>
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                Avg Ack SLA
              </div>
              <div className="text-2xl font-bold text-emerald-700 mt-1">
                {formatDurationSec(slaReport.avgAckSec)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500 flex items-center gap-1">
                <TrendingUp className="w-3.5 h-3.5 text-slate-400" />
                Avg Alloc SLA
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1">
                {formatDurationSec(slaReport.avgAllocSec)}
              </div>
            </div>
          </div>

          {/* Date & Vendor Filters */}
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
          </div>

          {/* Vendor & Supervisor Breakdown Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
                <h2 className="text-sm font-bold text-slate-900">Vendor Idle & Dead Km Summary</h2>
              </div>
              {slaReport.byVendor.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  No vendor idle cycles recorded in range.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50/70 border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5">Vendor</th>
                        <th className="px-4 py-2.5 text-right">Cycles</th>
                        <th className="px-4 py-2.5 text-right">Idle (min)</th>
                        <th className="px-4 py-2.5 text-right">Dead Km</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {slaReport.byVendor.map((row) => (
                        <tr key={row.vendorId} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5 font-medium text-slate-900">
                            {vendorMap.get(row.vendorId)?.legalName ?? row.vendorId}
                          </td>
                          <td className="px-4 py-2.5 text-right">{row.cycles}</td>
                          <td className="px-4 py-2.5 text-right font-semibold text-amber-700">
                            {row.idleMinutes}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-indigo-700">
                            {row.deadKm.toFixed(1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
                <h2 className="text-sm font-bold text-slate-900">Supervisor Response Scorecard</h2>
              </div>
              {slaReport.bySupervisor.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  No supervisor responses logged yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50/70 border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5">Supervisor</th>
                        <th className="px-4 py-2.5 text-right">Handled</th>
                        <th className="px-4 py-2.5 text-right">Allocated</th>
                        <th className="px-4 py-2.5 text-right">Avg Ack</th>
                        <th className="px-4 py-2.5 text-right">Avg Alloc</th>
                        <th className="px-4 py-2.5 text-right">Escalated</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {slaReport.bySupervisor.map((row) => (
                        <tr key={row.supervisorName} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5 font-medium text-slate-900">
                            {row.supervisorName}
                          </td>
                          <td className="px-4 py-2.5 text-right">{row.eventsHandled}</td>
                          <td className="px-4 py-2.5 text-right font-semibold text-emerald-700">
                            {row.allocationsCount}
                          </td>
                          <td className="px-4 py-2.5 text-right">{formatDurationSec(row.avgAckSec)}</td>
                          <td className="px-4 py-2.5 text-right">
                            {formatDurationSec(row.avgAllocSec)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {row.escalatedCount > 0 ? (
                              <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-semibold text-xs">
                                {row.escalatedCount}
                              </span>
                            ) : (
                              '0'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Detailed Free-Cab Cycle Ledger */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
              <h2 className="text-sm font-bold text-slate-900">Free-Cab Cycle Ledger</h2>
            </div>
            {slaReport.cycles.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No Cab Free events recorded for the selected date and vendor filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Cab & Driver</th>
                      <th className="px-4 py-3">Vendor</th>
                      <th className="px-4 py-3">Free Since & Location</th>
                      <th className="px-4 py-3 text-right">Idle Min</th>
                      <th className="px-4 py-3 text-right">Dead Km</th>
                      <th className="px-4 py-3">Ack / Alloc SLA</th>
                      <th className="px-4 py-3">Supervisor & Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {slaReport.cycles.map((row) => (
                      <tr key={row.eventId} className="hover:bg-slate-50/60 align-top">
                        <td className="px-4 py-3 font-medium text-slate-700 whitespace-nowrap">
                          {row.date}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{row.regNo}</div>
                          <div className="text-xs text-slate-500">{row.driverName}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          {vendorMap.get(row.vendorId)?.legalName ?? row.vendorId}
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-xs font-semibold text-slate-900">
                            {row.freeAt ? row.freeAt.slice(11, 16) : '—'}
                          </div>
                          <div className="text-xs text-slate-500 line-clamp-2">{row.address}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-amber-700">
                          {row.idleMinutes}m
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-indigo-700">
                          {row.deadKm.toFixed(1)}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                          <div>Ack: {formatDurationSec(row.ackLatencySec)}</div>
                          <div>Alloc: {formatDurationSec(row.allocLatencySec)}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{row.supervisorName}</div>
                          <span className="inline-block mt-0.5 px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold">
                            {row.resolutionAction}
                          </span>
                          {row.allocatedTripId && (
                            <div className="text-[11px] text-indigo-600 mt-0.5">
                              Trip: {row.allocatedTripId}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {activeTab === 'taxi' && (
        <>
          {/* Taxi & Deductions KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Taxi Deployments</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
                {taxiSummary.count}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Total Taxi Cost</div>
              <div className="text-xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
                {formatInr(taxiSummary.totalTaxiCost)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Total Recovered / Deducted</div>
              <div className="text-xl font-bold text-emerald-700 mt-1 font-mono tabular-nums">
                {formatInr(taxiSummary.totalRecovered)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Net Cost to Us</div>
              <div
                className={`text-xl font-bold mt-1 font-mono tabular-nums ${
                  taxiSummary.netCostToUs > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {formatInr(taxiSummary.netCostToUs)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Taxi Cost − Recovered</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Pending / Disputed Recovery</div>
              <div className="text-xl font-bold text-amber-700 mt-1 font-mono tabular-nums">
                {formatInr(taxiSummary.pendingAmount)}
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <span>From</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
              />
              <span>To</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
              />
            </div>

            <select
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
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
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
            >
              <option value="ALL">All Vendors</option>
              {vendors
                .filter((v) => v.level === 'vendor')
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.legalName}
                  </option>
                ))}
            </select>

            <select
              value={subVendorFilter}
              onChange={(e) => setSubVendorFilter(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
            >
              <option value="ALL">All Sub-vendors</option>
              {vendors
                .filter((v) => v.level === 'subvendor')
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.legalName}
                  </option>
                ))}
            </select>

            <select
              value={reasonFilter}
              onChange={(e) => setReasonFilter(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
            >
              <option value="ALL">All Reasons</option>
              {TAXI_REASONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>

            <input
              type="text"
              value={cabFilter}
              onChange={(e) => setCabFilter(e.target.value)}
              placeholder="Cab Reg..."
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs w-32"
            />
            <input
              type="text"
              value={driverFilter}
              onChange={(e) => setDriverFilter(e.target.value)}
              placeholder="Driver..."
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs w-32"
            />
          </div>

          {/* Taxi Ledger Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Loading Taxi &amp; Deductions Report...
              </div>
            ) : taxiReportRows.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500">
                No taxi replacements found for the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Date &amp; Route(s)</th>
                      <th className="px-4 py-3">Vendor / Cab / Driver</th>
                      <th className="px-4 py-3">Reason &amp; Taxi</th>
                      <th className="px-4 py-3 text-right">Taxi Cost</th>
                      <th className="px-4 py-3 text-right">Recovered</th>
                      <th className="px-4 py-3 text-right">Net Cost to Us</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {taxiReportRows.map(({ deployment, deduction, recovered, netCost }) => (
                      <tr key={deployment.id} className="hover:bg-slate-50/60 align-top">
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-900">
                            {deployment.date}
                          </div>
                          <div className="font-semibold text-slate-800 mt-0.5">
                            {deployment.routeCodes.join(', ')}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {clientMap.get(deployment.clientId)?.name ?? deployment.clientId}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-900">
                            {deployment.originalVehicleRegNo || 'Unassigned'}
                          </div>
                          <div className="text-slate-600">{deployment.originalDriverName || '—'}</div>
                          <div className="text-[11px] text-slate-500">
                            {vendorMap.get(deployment.ownerPartyId)?.tradeName ??
                              deployment.ownerPartyId}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-amber-800">
                            {deployment.reasonLabel}
                          </div>
                          <div className="font-mono text-slate-700 mt-0.5">
                            Taxi {deployment.taxiRegNo} · {deployment.supplierName}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatInr(deployment.taxiAmount)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                          {formatInr(recovered)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono tabular-nums font-bold ${
                            netCost > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatInr(netCost)}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                            {deduction?.status ?? 'Pending'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
