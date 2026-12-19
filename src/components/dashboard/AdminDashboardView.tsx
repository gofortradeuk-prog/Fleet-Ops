import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Car,
  CheckCircle2,
  Clock,
  IndianRupee,
  Route,
  ShieldAlert,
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
import { Can } from '../auth/Can';
import type { AdminDashboardMetrics } from '../../types/reports';

interface AdminDashboardViewProps {
  metrics: AdminDashboardMetrics;
}

function formatInrCompact(val: number): string {
  const num = Number(val || 0);
  if (Math.abs(num) >= 10000000) return `₹${(num / 10000000).toFixed(2)} Cr`;
  if (Math.abs(num) >= 100000) return `₹${(num / 100000).toFixed(2)} L`;
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({ metrics }) => {
  const cabGap = metrics.cabsRequiredToday - metrics.cabsAvailableCount;
  const noCabDemand =
    metrics.cabsRequiredToday === 0 && metrics.cabsAvailableCount === 0;
  const hasOnTimeData = metrics.ratedOnTimeTripsCount > 0;
  const hasSevenDayTrips = metrics.sevenDayTrend.some((d) => d.trips > 0);

  return (
    <div className="space-y-6">
      {/* Primary Operational & Margin KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Link
          to="/trips"
          className="group card-interactive rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Today&apos;s Trips</span>
            <Route className="h-4 w-4 text-teal-600/80 group-hover:text-teal-700 transition-colors" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {metrics.todayTripsTotal}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.todayCompleted} completed · {metrics.todayActive} live
          </div>
        </Link>

        <Link
          to="/roster"
          className="group card-interactive rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Unallocated Trips</span>
            <AlertTriangle
              className={`h-4 w-4 ${
                metrics.unallocatedTripsCount > 0 ? 'text-amber-600' : 'text-teal-600/80'
              }`}
            />
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              metrics.unallocatedTripsCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {metrics.unallocatedTripsCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {metrics.unallocatedTripsCount > 0 ? 'Needs cab / driver assignment' : 'All trips assigned'}
          </div>
        </Link>

        <Link
          to="/control-desk"
          className="group card-interactive rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Cabs required / free now</span>
            <Car className="h-4 w-4 text-teal-600/80 group-hover:text-teal-700 transition-colors" />
          </div>
          {noCabDemand ? (
            <>
              <div className="mt-2 font-display text-xl font-bold text-slate-400">
                No demand
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {metrics.cabsOnDutyCount} on duty · No active requests
              </div>
            </>
          ) : (
            <>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {metrics.cabsRequiredToday}{' '}
                <span className="text-sm font-normal text-slate-400">/</span>{' '}
                <span className="text-teal-700">{metrics.cabsAvailableCount}</span>
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {metrics.cabsOnDutyCount} on duty ·{' '}
                {cabGap > 0 ? `${cabGap} more needed` : 'Supply covers demand'}
              </div>
            </>
          )}
        </Link>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>On-Time SLA (MTD)</span>
            <Clock className="h-4 w-4 text-slate-400" />
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              !hasOnTimeData
                ? 'text-slate-400'
                : metrics.onTimePct >= 92
                ? 'text-emerald-700'
                : metrics.onTimePct >= 80
                ? 'text-amber-700'
                : 'text-rose-700'
            }`}
          >
            {hasOnTimeData ? `${metrics.onTimePct.toFixed(1)}%` : '–'}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {hasOnTimeData
              ? `${metrics.todayCancelledOrNoShow} cancel / no-show today`
              : 'No trips recorded yet'}
          </div>
        </div>

        <Link
          to="/compliance"
          className="group rounded-xl border border-slate-200 bg-white p-4 hover:border-slate-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Compliance Alerts</span>
            <ShieldAlert
              className={`h-4 w-4 ${
                metrics.complianceAlertCount > 0 ? 'text-rose-600' : 'text-emerald-600'
              }`}
            />
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              metrics.expiredDocsCount > 0
                ? 'text-rose-700'
                : metrics.complianceAlertCount > 0
                ? 'text-amber-700'
                : 'text-emerald-700'
            }`}
          >
            {metrics.complianceAlertCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.expiredDocsCount} expired · {metrics.expiringSoonDocsCount} expiring ≤30d
          </div>
        </Link>

        <Link
          to="/billing"
          className="group rounded-xl border border-slate-200 bg-white p-4 hover:border-slate-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Revenue & Margin MTD</span>
            <IndianRupee className="h-4 w-4 text-slate-400 group-hover:text-slate-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {formatInrCompact(metrics.revenueMtd)}
          </div>
          <div className="mt-1 text-xs text-emerald-700 font-mono font-medium tabular-nums">
            Margin {formatInrCompact(metrics.marginMtd)} ({metrics.marginPct.toFixed(1)}%)
          </div>
        </Link>
      </div>

      {/* Charts Row: 7-Day Trend + Today's Trips by Status */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                7-Day Trip Volume &amp; Gross Margin Trend
              </h2>
              <p className="text-xs text-slate-500">
                Daily executed trips alongside client revenue vs margin (₹)
              </p>
            </div>
            <Link
              to="/reports?report=MARGIN_REPORT"
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-800"
            >
              Margin Report <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {!hasSevenDayTrips ? (
            <div className="flex h-64 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              <span>No trips in the last 7 days</span>
              <span className="text-xs text-slate-400">
                Revenue, margin, and trip volume will appear here once trips are operated.
              </span>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={metrics.sevenDayTrend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0d9488" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#0d9488" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="marginGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#059669" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #e2e8f0',
                      fontSize: '12px',
                    }}
                    formatter={(value, name) => {
                      const label = String(name ?? '');
                      if (label === 'Trips') return [String(value ?? 0), label];
                      return [`₹${Number(value ?? 0).toLocaleString('en-IN')}`, label];
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey="revenue"
                    name="Revenue"
                    stroke="#0d9488"
                    strokeWidth={2}
                    fill="url(#revGrad)"
                  />
                  <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey="margin"
                    name="Margin"
                    stroke="#059669"
                    strokeWidth={2}
                    fill="url(#marginGrad)"
                  />
                  <Area
                    yAxisId="right"
                    type="monotone"
                    dataKey="trips"
                    name="Trips"
                    stroke="#0f172a"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    fill="transparent"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Today&apos;s Trips by Status
              </h2>
              <p className="text-xs text-slate-500">
                Live operational distribution across {metrics.todayTripsTotal} scheduled trips
              </p>
            </div>
            <Link
              to="/tracking"
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-800"
            >
              Live Map <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {metrics.statusBreakdown.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No trips scheduled for today yet.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metrics.statusBreakdown}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="status"
                    width={96}
                    tick={{ fontSize: 11, fill: '#334155' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #e2e8f0',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Trips" radius={[0, 4, 4, 0]} barSize={20}>
                    {metrics.statusBreakdown.map((entry) => (
                      <Cell key={entry.status} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Top Vendors Table + Active Ops Alerts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Top Vendors (MTD Performance)
              </h2>
              <p className="text-xs text-slate-500">
                Ranked by executed trip volume, on-time SLA, and billed revenue
              </p>
            </div>
            <Link
              to="/reports?report=VENDOR_PERFORMANCE_REPORT"
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-800"
            >
              Vendor Scorecard <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {metrics.topVendors.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No vendor trips logged in the current billing month yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Vendor</th>
                    <th className="px-4 py-2.5 text-right">Trips</th>
                    <th className="px-4 py-2.5 text-right">Completed</th>
                    <th className="px-4 py-2.5 text-right">On-Time</th>
                    <th className="px-4 py-2.5">Compliance</th>
                    <th className="px-4 py-2.5 text-right">Client Rev</th>
                    <th className="px-4 py-2.5 text-right">Margin %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics.topVendors.map((v) => (
                    <tr key={v.vendorId} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-slate-900">{v.vendorName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        {v.trips}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        {v.completedPct.toFixed(0)}%
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${
                          v.onTimePct >= 90
                            ? 'text-emerald-700'
                            : v.onTimePct >= 75
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {v.onTimePct.toFixed(1)}%
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-xs font-medium border ${
                            v.complianceStatus === 'Compliant'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : v.complianceStatus === 'Expiring'
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-rose-200 bg-rose-50 text-rose-700'
                          }`}
                        >
                          {v.complianceStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        ₹{v.revenue.toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-emerald-700">
                        {v.marginPct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Active Operational &amp; SLA Alerts
              </h2>
              <p className="text-xs text-slate-500">
                {metrics.openAlertsCount} unresolved alert(s) across tracking, SOS, and delays
              </p>
            </div>
            <Can module="controlDesk" action="view">
              <Link
                to="/control-desk"
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-800"
              >
                Control Desk <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Can>
          </div>
          {metrics.recentAlerts.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500">
              <CheckCircle2 className="h-6 w-6 text-emerald-600" />
              <span>No active critical operational alerts right now.</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {metrics.recentAlerts.map((alert) => (
                <div key={alert.id} className="px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide border ${
                          alert.severity === 'CRITICAL'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : 'border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {alert.category}
                      </span>
                      <span className="text-xs text-slate-500">{alert.status}</span>
                    </div>
                    <p className="mt-1 text-xs font-medium text-slate-800 line-clamp-2">
                      {alert.message}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
