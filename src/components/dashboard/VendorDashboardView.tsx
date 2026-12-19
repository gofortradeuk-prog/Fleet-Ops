import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Car,
  CheckCircle2,
  IndianRupee,
  ShieldCheck,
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
import type { VendorDashboardMetrics } from '../../types/reports';

interface VendorDashboardViewProps {
  metrics: VendorDashboardMetrics;
  orgType: 'vendor' | 'subvendor';
}

function formatInr(v: number): string {
  return `₹${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export const VendorDashboardView: React.FC<VendorDashboardViewProps> = ({
  metrics,
  orgType,
}) => {
  const compliancePct =
    metrics.totalVehicles + metrics.totalDrivers > 0
      ? Math.round(
          ((metrics.compliantVehicles + metrics.compliantDrivers) /
            (metrics.totalVehicles + metrics.totalDrivers)) *
            100
        )
      : 100;

  const hasOnTimeData = metrics.ratedOnTimeTripsCount > 0;
  const hasSevenDayTrips = metrics.sevenDayTrend.some(
    (d) => d.allocated > 0 || d.completed > 0
  );

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          to="/trips"
          className="card-interactive rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Allocated Trips</span>
            <Car className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {metrics.allocatedTripsToday}{' '}
            <span className="text-xs font-normal text-slate-500">today</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.allocatedTripsMtd} MTD · {metrics.completedTripsMtd} completed ·{' '}
            {hasOnTimeData ? `${metrics.onTimePct.toFixed(1)}% on-time` : '– on-time'}
          </div>
        </Link>

        <Link
          to="/compliance"
          className="card-interactive rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Fleet Compliance</span>
            <ShieldCheck
              className={`h-4 w-4 ${
                metrics.expiredDocsCount > 0 ? 'text-rose-600' : 'text-emerald-600'
              }`}
            />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {compliancePct}%
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Cabs {metrics.compliantVehicles}/{metrics.totalVehicles} · Drivers{' '}
            {metrics.compliantDrivers}/{metrics.totalDrivers} ({metrics.expiredDocsCount} expired)
          </div>
        </Link>

        <div className="card-interactive rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pending Actions</span>
            <AlertCircle
              className={`h-4 w-4 ${
                metrics.pendingActions.length > 0 ? 'text-amber-600' : 'text-emerald-600'
              }`}
            />
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              metrics.pendingActions.length > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {metrics.pendingActions.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.pendingVehicleAssignCount} unassigned · {metrics.pendingAcceptanceCount}{' '}
            awaiting driver
          </div>
        </div>

        <Link
          to="/billing"
          className="card-interactive rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>
              {orgType === 'subvendor' ? 'Sub-Vendor Payable MTD' : 'Vendor Payable MTD'}
            </span>
            <IndianRupee className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {formatInr(metrics.payableMtd)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Deductions {formatInr(metrics.approvedDeductionsMtd)} · Outstanding{' '}
            {formatInr(metrics.outstandingInvoicesAmount)}
          </div>
        </Link>
      </div>

      {/* Main Grid: 7-Day Execution Chart + Pending Actions Queue */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                7-Day Allocated vs Completed Trips
              </h2>
              <p className="text-xs text-slate-500">
                Daily trip fulfilment across your assigned fleet
              </p>
            </div>
            <Link
              to="/reports?report=CAB_STATEMENT_REPORT"
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-800"
            >
              Cab Statements <ArrowRight className="h-3.5 w-3.5" />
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
                  <Bar dataKey="allocated" name="Allocated" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="completed" name="Completed" fill="#0d9488" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden lg:col-span-5">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Action Queue
            </h2>
            <p className="text-xs text-slate-500">
              Operational, compliance, and deduction items needing attention
            </p>
          </div>
          {metrics.pendingActions.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500">
              <CheckCircle2 className="h-6 w-6 text-emerald-600" />
              <span>All fleet compliance, trip assignments, and disputes are clear.</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {metrics.pendingActions.map((act) => (
                <Link
                  key={act.id}
                  to={act.linkTo}
                  className="flex items-start justify-between gap-3 px-5 py-3.5 hover:bg-slate-50 transition-colors"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase border ${
                          act.severity === 'high'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : 'border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {act.severity}
                      </span>
                      <span className="text-sm font-semibold text-slate-900">{act.title}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">{act.detail}</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-slate-400 shrink-0 mt-1" />
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
