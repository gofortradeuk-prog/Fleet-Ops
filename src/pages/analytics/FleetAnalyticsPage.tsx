import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ComplianceExpiryTab } from '../../components/analytics/ComplianceExpiryTab';
import { RosterAnalyticsTab } from '../../components/analytics/RosterAnalyticsTab';
import { TripsAnalyticsTab } from '../../components/analytics/TripsAnalyticsTab';
import { UtilizationHeatmap } from '../../components/analytics/UtilizationHeatmap';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  computeFleetAnalytics,
  type FleetAnalyticsFilters,
} from '../../lib/fleetAnalyticsEngine';
import {
  exportDateWiseUtilizationExcel,
  exportExpiryAlertsExcel,
  exportIdleCabsExcel,
  exportTripCountSummaryExcel,
  exportUtilizationSummaryExcel,
} from '../../lib/fleetAnalyticsExport';
import type { ReportsSourceBundle } from '../../lib/phase11AnalyticsEngine';
import { getPlusDaysIso, getTodayIso } from '../../services/fleet.service';
import { loadPhase11Workspace } from '../../services/reports.service';
import type { RosterDirection } from '../../types/roster';

type AnalyticsTab = 'OVERVIEW' | 'UTILIZATION' | 'TRIPS' | 'ROSTER' | 'EXPIRY';

function createInitialFilters(todayIso: string): FleetAnalyticsFilters {
  return {
    fromDate: getPlusDaysIso(-29),
    toDate: todayIso,
    clientId: 'ALL',
    siteId: 'ALL',
    vendorId: 'ALL',
    vehicleTypeId: 'ALL',
    shiftId: 'ALL',
    direction: 'ALL',
    searchQuery: '',
  };
}

export const FleetAnalyticsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const todayIso = getTodayIso();

  const [tab, setTab] = useState<AnalyticsTab>('OVERVIEW');
  const [filters, setFilters] = useState<FleetAnalyticsFilters>(() => createInitialFilters(todayIso));
  const [bundle, setBundle] = useState<ReportsSourceBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  const monthRef = useMemo(
    () => (filters.toDate || filters.fromDate || todayIso).slice(0, 7),
    [filters.toDate, filters.fromDate, todayIso]
  );

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const data = await loadPhase11Workspace(userProfile, monthRef);
      setBundle(data);
    } catch (err) {
      showToast({
        title: 'Failed to load fleet analytics',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, monthRef, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const analytics = useMemo(() => {
    if (!bundle) return null;
    return computeFleetAnalytics(bundle, filters, todayIso);
  }, [bundle, filters, todayIso]);

  const applyPreset = (preset: 'TODAY' | '7D' | '14D' | '30D' | 'MONTH') => {
    if (preset === 'TODAY') {
      setFilters((p) => ({ ...p, fromDate: todayIso, toDate: todayIso }));
    } else if (preset === '7D') {
      setFilters((p) => ({ ...p, fromDate: getPlusDaysIso(-6), toDate: todayIso }));
    } else if (preset === '14D') {
      setFilters((p) => ({ ...p, fromDate: getPlusDaysIso(-13), toDate: todayIso }));
    } else if (preset === '30D') {
      setFilters((p) => ({ ...p, fromDate: getPlusDaysIso(-29), toDate: todayIso }));
    } else {
      setFilters((p) => ({ ...p, fromDate: `${todayIso.slice(0, 7)}-01`, toDate: todayIso }));
    }
  };

  const runExport = (kind: 'UTIL_SUMMARY' | 'DATE_WISE' | 'IDLE' | 'TRIPS' | 'EXPIRY') => {
    setExportMenuOpen(false);
    if (!analytics) return;
    if (kind === 'UTIL_SUMMARY') {
      exportUtilizationSummaryExcel(analytics, filters);
      showToast({ title: 'Utilization Summary Excel downloaded', variant: 'success' });
    } else if (kind === 'DATE_WISE') {
      exportDateWiseUtilizationExcel(analytics, filters);
      showToast({ title: 'Date-Wise Utilization Matrix downloaded', variant: 'success' });
    } else if (kind === 'IDLE') {
      exportIdleCabsExcel(analytics, filters);
      showToast({ title: 'Not Utilized Cabs Excel downloaded', variant: 'success' });
    } else if (kind === 'TRIPS') {
      exportTripCountSummaryExcel(analytics, filters);
      showToast({ title: 'Trip Analytics Summary Excel downloaded', variant: 'success' });
    } else {
      exportExpiryAlertsExcel(analytics, filters);
      showToast({ title: 'Expiry Alerts Excel downloaded', variant: 'success' });
    }
  };

  if (!userProfile) return null;

  const kpis = analytics?.kpis;
  const hasDailyTrips = Boolean(analytics?.dailyTrips.some((d) => d.total > 0));
  const hasDailyRosters = Boolean(analytics?.dailyRosters.length);
  const topActiveCabs = analytics ? analytics.cabUtilization.slice(0, 8) : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Fleet Utilization &amp; Trip Analytics
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Cab utilization, date-wise matrix, idle cab tracking, trip counts, roster graphs, and document expiry alerts.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <div className="relative" ref={exportRef}>
            <button
              type="button"
              onClick={() => setExportMenuOpen((o) => !o)}
              disabled={!analytics}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export Excel
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            {exportMenuOpen && (
              <div className="absolute right-0 z-30 mt-2 w-64 rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg">
                <button
                  type="button"
                  onClick={() => runExport('UTIL_SUMMARY')}
                  className="flex w-full flex-col px-4 py-2 text-left hover:bg-teal-50/70"
                >
                  <span className="text-xs font-semibold text-slate-900">Utilization Summary</span>
                  <span className="text-[11px] text-slate-500">Active cabs, trips, KM, idle days &amp; totals</span>
                </button>
                <button
                  type="button"
                  onClick={() => runExport('DATE_WISE')}
                  className="flex w-full flex-col px-4 py-2 text-left hover:bg-teal-50/70"
                >
                  <span className="text-xs font-semibold text-slate-900">Date-Wise Utilization Matrix</span>
                  <span className="text-[11px] text-slate-500">Daily trip count grid per active cab</span>
                </button>
                <button
                  type="button"
                  onClick={() => runExport('IDLE')}
                  className="flex w-full flex-col px-4 py-2 text-left hover:bg-teal-50/70"
                >
                  <span className="text-xs font-semibold text-slate-900">Not Utilized (Idle) Cabs</span>
                  <span className="text-[11px] text-slate-500">Zero-trip active cabs, longest idle first</span>
                </button>
                <button
                  type="button"
                  onClick={() => runExport('TRIPS')}
                  className="flex w-full flex-col px-4 py-2 text-left hover:bg-teal-50/70"
                >
                  <span className="text-xs font-semibold text-slate-900">Trip Count &amp; Analytics</span>
                  <span className="text-[11px] text-slate-500">Daily counts, detailed trips &amp; driver totals</span>
                </button>
                <button
                  type="button"
                  onClick={() => runExport('EXPIRY')}
                  className="flex w-full flex-col px-4 py-2 text-left hover:bg-teal-50/70"
                >
                  <span className="text-xs font-semibold text-slate-900">Expiry Alerts Report</span>
                  <span className="text-[11px] text-slate-500">Expired &amp; expiring vehicle/driver documents</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Filters & Quick Range Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                ['TODAY', 'Today'],
                ['7D', '7 Days'],
                ['14D', '14 Days'],
                ['30D', '30 Days'],
                ['MONTH', 'This Month'],
              ] as const
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyPreset(preset)}
                className="rounded-md px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-slate-900 hover:shadow-sm transition-colors whitespace-nowrap shrink-0"
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setFilters(createInitialFilters(todayIso))}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset filters
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-7">
          <input
            type="date"
            value={filters.fromDate}
            onChange={(e) => setFilters((p) => ({ ...p, fromDate: e.target.value }))}
            aria-label="From date"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          />
          <input
            type="date"
            value={filters.toDate}
            onChange={(e) => setFilters((p) => ({ ...p, toDate: e.target.value }))}
            aria-label="To date"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          />
          <select
            value={filters.vendorId}
            onChange={(e) => setFilters((p) => ({ ...p, vendorId: e.target.value }))}
            aria-label="Filter by vendor"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="ALL">All Vendors</option>
            {(bundle?.vendors ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.tradeName || v.legalName}
              </option>
            ))}
          </select>
          <select
            value={filters.vehicleTypeId}
            onChange={(e) => setFilters((p) => ({ ...p, vehicleTypeId: e.target.value }))}
            aria-label="Filter by vehicle type"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="ALL">All Vehicle Types</option>
            {(bundle?.vehicleTypes ?? []).map((vt) => (
              <option key={vt.id} value={vt.id}>
                {vt.name}
              </option>
            ))}
          </select>
          <select
            value={filters.direction}
            onChange={(e) =>
              setFilters((p) => ({ ...p, direction: e.target.value as 'ALL' | RosterDirection }))
            }
            aria-label="Filter by direction"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="ALL">Pickup &amp; Drop</option>
            <option value="PICKUP">Pickup (Login)</option>
            <option value="DROP">Drop (Logout)</option>
          </select>
          <select
            value={filters.clientId}
            onChange={(e) => setFilters((p) => ({ ...p, clientId: e.target.value }))}
            aria-label="Filter by client"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
          >
            <option value="ALL">All Clients</option>
            {(bundle?.clients ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={filters.searchQuery}
              onChange={(e) => setFilters((p) => ({ ...p, searchQuery: e.target.value }))}
              placeholder="Cab, driver, route…"
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-800 placeholder:text-slate-400"
            />
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200">
        {(
          [
            ['OVERVIEW', 'Overview'],
            ['UTILIZATION', 'Cab Utilization'],
            ['TRIPS', 'Trips Analytics'],
            ['ROSTER', 'Cab Roster Graphs'],
            ['EXPIRY', `Expiry Alerts${kpis ? ` (${kpis.expiredDocs + kpis.expiring7Docs + kpis.expiring30Docs})` : ''}`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
              tab === id
                ? 'border-teal-600 text-teal-700'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Loading Skeleton */}
      {loading && !analytics ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 rounded-xl border border-slate-200 bg-white p-5">
              <div className="h-3 w-24 rounded skeleton-shimmer" />
              <div className="mt-4 h-7 w-20 rounded skeleton-shimmer" />
              <div className="mt-3 h-3 w-36 rounded skeleton-shimmer" />
            </div>
          ))}
        </div>
      ) : !analytics || !kpis ? null : tab === 'OVERVIEW' ? (
        <div className="space-y-6">
          {/* Executive KPI Strip */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Cab Utilization</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-teal-700">
                {kpis.fleetUtilizationPct.toFixed(1)}%
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {kpis.utilizedCabs} of {kpis.activeCabsEvaluated} active cabs
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Total Trip Count</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {kpis.totalTrips}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {kpis.pickupTrips} pickup · {kpis.dropTrips} drop
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Idle Cabs / Days</div>
              <div className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${kpis.idleCabs > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {kpis.idleCabs}{' '}
                <span className="text-sm font-normal text-slate-400">/</span> {kpis.idleCabDays}d
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                Of {kpis.totalCabDays} cab-days
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">No-show &amp; Unassigned</div>
              <div className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${kpis.noShowTrips + kpis.unassignedTrips > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                {kpis.noShowTrips}{' '}
                <span className="text-sm font-normal text-slate-400">/</span> {kpis.unassignedTrips}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {kpis.cancelledTrips} cancelled trips
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Total Trip KM</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {Math.round(kpis.totalTripKm).toLocaleString('en-IN')}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                Avg {kpis.avgKmPerTrip.toFixed(1)} km/trip
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Roster Occupancy</div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {kpis.rosterOccupancyPct.toFixed(1)}%
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {kpis.totalRoutes} routes · {kpis.expiredDocs} doc expired
              </div>
            </div>
          </div>

          {/* Primary Charts Row */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8">
              <div className="mb-4">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Daily Trip Count &amp; Fleet Utilization %
                </h2>
                <p className="text-xs text-slate-500">
                  Operated trip volume compared against % of active cabs utilized each day
                </p>
              </div>
              {!hasDailyTrips ? (
                <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
                  No trips recorded between {filters.fromDate} and {filters.toDate}.
                </div>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={analytics.dailyTrips} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <YAxis yAxisId="right" orientation="right" domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Area
                        yAxisId="left"
                        type="monotone"
                        dataKey="total"
                        name="Trip Count"
                        stroke="#0d9488"
                        fill="#0d9488"
                        fillOpacity={0.16}
                        strokeWidth={2}
                      />
                      <Area
                        yAxisId="right"
                        type="monotone"
                        dataKey="utilizationPct"
                        name="Utilization %"
                        stroke="#0f172a"
                        fill="transparent"
                        strokeWidth={1.75}
                        strokeDasharray="4 3"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4">
              <div className="mb-4">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Pickup vs Drop Split
                </h2>
                <p className="text-xs text-slate-500">
                  Trip count, seats carried, and distance comparison
                </p>
              </div>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.directionSplit} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                    <Bar dataKey="trips" name="Trips" radius={[4, 4, 0, 0]} barSize={44}>
                      <Cell fill="#0d9488" />
                      <Cell fill="#1e293b" />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 divide-y divide-slate-100 text-xs">
                {analytics.directionSplit.map((d) => (
                  <div key={d.name} className="flex items-center justify-between py-1.5">
                    <span className="font-medium text-slate-700">{d.name}</span>
                    <span className="font-mono tabular-nums text-slate-600">
                      {d.trips} trips · {d.seats} seats · {d.km.toLocaleString('en-IN')} km
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Secondary Row: Top Utilized Cabs + Daily Roster Routes */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Top Active Cabs by Trip Count
                  </h2>
                  <p className="text-xs text-slate-500">
                    Highest-performing vehicles in the selected window
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('UTILIZATION')}
                  className="text-xs font-medium text-teal-600 hover:text-teal-800 whitespace-nowrap"
                >
                  View all cabs
                </button>
              </div>
              {topActiveCabs.length === 0 ? (
                <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
                  No active cabs found.
                </div>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topActiveCabs}
                      layout="vertical"
                      margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="regNo" width={98} tick={{ fontSize: 11, fill: '#334155', fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                      <Bar dataKey="totalTrips" name="Trips" fill="#0d9488" radius={[0, 4, 4, 0]} barSize={16} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Cab Roster Allocation Snapshot
                  </h2>
                  <p className="text-xs text-slate-500">
                    Allocated vs unallocated planned roster routes by date
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('ROSTER')}
                  className="text-xs font-medium text-teal-600 hover:text-teal-800 whitespace-nowrap"
                >
                  Open roster graphs
                </button>
              </div>
              {!hasDailyRosters ? (
                <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
                  No rosters generated in this date range.
                </div>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={analytics.dailyRosters} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Bar dataKey="allocated" name="Allocated" stackId="r" fill="#0d9488" />
                      <Bar dataKey="unallocated" name="Unallocated" stackId="r" fill="#d97706" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : tab === 'UTILIZATION' ? (
        <UtilizationHeatmap
          dateList={analytics.dateList}
          matrix={analytics.dateWiseMatrix}
          utilizationRows={analytics.cabUtilization}
          idleCabs={analytics.idleCabs}
          onExportSummary={() => runExport('UTIL_SUMMARY')}
          onExportDateWise={() => runExport('DATE_WISE')}
          onExportIdle={() => runExport('IDLE')}
        />
      ) : tab === 'TRIPS' ? (
        <TripsAnalyticsTab
          data={analytics}
          onExportTripSummary={() => runExport('TRIPS')}
        />
      ) : tab === 'ROSTER' ? (
        <RosterAnalyticsTab data={analytics} />
      ) : (
        <ComplianceExpiryTab
          data={analytics}
          onExportExpiry={() => runExport('EXPIRY')}
        />
      )}
    </div>
  );
};
