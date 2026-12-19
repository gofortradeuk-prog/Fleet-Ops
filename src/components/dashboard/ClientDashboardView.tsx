import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  IndianRupee,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ClientDashboardMetrics } from '../../types/reports';

interface ClientDashboardViewProps {
  metrics: ClientDashboardMetrics;
}

export const ClientDashboardView: React.FC<ClientDashboardViewProps> = ({ metrics }) => {
  const hasOnTimeData = metrics.ratedOnTimeTripsCount > 0;
  const hasSevenDayTrips = metrics.sevenDayTrend.some(
    (d) => d.trips > 0 || d.employees > 0
  );

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          to="/employees"
          className="card-interactive rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Employees Transported</span>
            <Users className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {metrics.employeesTransportedToday}{' '}
            <span className="text-xs font-normal text-slate-500">today</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.employeesTransportedMtd} seats MTD · {metrics.tripsMtd} trips MTD
          </div>
        </Link>

        <div className="card-interactive rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>On-Time SLA %</span>
            <Clock className="h-4 w-4 text-teal-600" />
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
              ? `${metrics.noShowCountMtd} employee no-show / cancel stops MTD`
              : 'No trips recorded yet'}
          </div>
        </div>

        <Link
          to="/billing"
          className="card-interactive rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Transport Cost MTD</span>
            <IndianRupee className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
            ₹{metrics.costMtd.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Across {metrics.tripsMtd} executed trips
          </div>
        </Link>

        <div className="card-interactive rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Complaints &amp; SLA Alerts</span>
            <AlertTriangle
              className={`h-4 w-4 ${
                metrics.openComplaintsCount > 0 ? 'text-rose-600' : 'text-emerald-600'
              }`}
            />
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              metrics.openComplaintsCount > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {metrics.openComplaintsCount} open
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.resolvedComplaintsCount} resolved in tracking window
          </div>
        </div>
      </div>

      {/* Charts Row: 7-Day Employees Trend + Zone Spend Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                7-Day Commuting Employees
              </h2>
              <p className="text-xs text-slate-500">
                Daily employee seats carried and scheduled trip volume
              </p>
            </div>
            <Link
              to="/reports?report=EMPLOYEE_TRIP_REPORT"
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-800"
            >
              Employee Log <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {!hasSevenDayTrips ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No trips in the last 7 days
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metrics.sevenDayTrend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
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
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Bar dataKey="employees" name="Employees" fill="#0d9488" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="trips" name="Trips" fill="#14b8a6" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Zone-Wise Spend Breakdown (MTD)
              </h2>
              <p className="text-xs text-slate-500">
                Top commuting zones ranked by MTD billing cost
              </p>
            </div>
            <Link
              to="/reports?report=ZONE_REVENUE_REPORT"
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-800"
            >
              Zone Report <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {metrics.zoneSpendBreakdown.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No zone spend recorded for this month yet.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metrics.zoneSpendBreakdown}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                  />
                  <YAxis
                    type="category"
                    dataKey="zoneName"
                    width={110}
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
                    formatter={(val) => [`₹${Number(val ?? 0).toLocaleString('en-IN')}`, 'Cost']}
                  />
                  <Bar dataKey="cost" name="Spend ₹" fill="#0d9488" radius={[0, 4, 4, 0]} barSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Recent Complaints & Service Incidents */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Recent Service Alerts &amp; Complaints
            </h2>
            <p className="text-xs text-slate-500">
              Delays, SOS incidents, and route exceptions logged for your organisation
            </p>
          </div>
          <Link
            to="/reports?report=DELAY_OTP_REPORT"
            className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-800"
          >
            Delay &amp; SLA Report <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        {metrics.recentAlerts.length === 0 ? (
          <div className="flex items-center justify-center gap-2 p-8 text-sm text-slate-500">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <span>No service alerts or complaints logged.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {metrics.recentAlerts.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-4 px-5 py-3">
                <div>
                  <span className="inline-block rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 mr-2">
                    {a.category}
                  </span>
                  <span className="text-sm text-slate-800">{a.message}</span>
                </div>
                <span className="text-xs font-medium text-slate-500 shrink-0">{a.status}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
