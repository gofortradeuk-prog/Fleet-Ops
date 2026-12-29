import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Download } from 'lucide-react';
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
import type { ExpiryBucket, FleetAnalyticsResult } from '../../lib/fleetAnalyticsEngine';

interface ComplianceExpiryTabProps {
  data: FleetAnalyticsResult;
  onExportExpiry: () => void;
}

export const ComplianceExpiryTab: React.FC<ComplianceExpiryTabProps> = ({
  data,
  onExportExpiry,
}) => {
  const [bucketFilter, setBucketFilter] = useState<'ALL' | 'ALERT' | ExpiryBucket>('ALERT');
  const [entityFilter, setEntityFilter] = useState<'ALL' | 'vehicle' | 'driver' | 'vendor' | 'subvendor'>('ALL');

  const filteredDocs = useMemo(() => {
    return data.expiryDocs.filter((d) => {
      if (entityFilter !== 'ALL' && d.entityType !== entityFilter) return false;
      if (bucketFilter === 'ALL') return true;
      if (bucketFilter === 'ALERT') return d.bucket === 'Expired' || d.bucket === '0-7d' || d.bucket === '8-30d';
      return d.bucket === bucketFilter;
    });
  }, [data.expiryDocs, bucketFilter, entityFilter]);

  const { kpis } = data;

  return (
    <div className="space-y-6">
      {/* Bucket Strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <button
          type="button"
          onClick={() => setBucketFilter('Expired')}
          className={`text-left rounded-xl border p-4 transition-colors ${
            bucketFilter === 'Expired' ? 'border-rose-300 bg-rose-50/70' : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">Expired</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-rose-700">{kpis.expiredDocs}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">Immediate renewal</div>
        </button>
        <button
          type="button"
          onClick={() => setBucketFilter('0-7d')}
          className={`text-left rounded-xl border p-4 transition-colors ${
            bucketFilter === '0-7d' ? 'border-amber-300 bg-amber-50/70' : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">Expiring 0–7d</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-amber-700">{kpis.expiring7Docs}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">Critical week</div>
        </button>
        <button
          type="button"
          onClick={() => setBucketFilter('8-30d')}
          className={`text-left rounded-xl border p-4 transition-colors ${
            bucketFilter === '8-30d' ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">Expiring 8–30d</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-amber-600">{kpis.expiring30Docs}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">Action soon</div>
        </button>
        <button
          type="button"
          onClick={() => setBucketFilter('31-60d')}
          className={`text-left rounded-xl border p-4 transition-colors ${
            bucketFilter === '31-60d' ? 'border-teal-200 bg-teal-50/50' : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">Expiring 31–60d</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-800">{kpis.expiring60Docs}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">Upcoming watch</div>
        </button>
        <button
          type="button"
          onClick={() => setBucketFilter('Valid')}
          className={`text-left rounded-xl border p-4 transition-colors ${
            bucketFilter === 'Valid' ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">Valid (&gt;60d)</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-700">{kpis.validDocs}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">Compliant docs</div>
        </button>
      </div>

      {/* Document Type Stacked Bar + Vendor Summary */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Expiry Status by Document Type
              </h3>
              <p className="text-xs text-slate-500">
                Insurance, Fitness, PUC, Permit, Driving Licence, Police Verification &amp; more
              </p>
            </div>
            <Link
              to="/compliance"
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-800"
            >
              Open Compliance <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {data.expiryByDocType.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
              No compliance documents recorded.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.expiryByDocType.slice(0, 10)}
                  margin={{ top: 8, right: 8, left: 0, bottom: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="docType"
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    interval={0}
                    angle={-20}
                    textAnchor="end"
                    height={52}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="expired" name="Expired" stackId="e" fill="#e11d48" />
                  <Bar dataKey="expiring7" name="0–7d" stackId="e" fill="#d97706" />
                  <Bar dataKey="expiring30" name="8–30d" stackId="e" fill="#f59e0b" />
                  <Bar dataKey="valid" name="Valid" stackId="e" fill="#059669" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden lg:col-span-5">
          <div className="border-b border-slate-200 px-5 py-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Vendor Compliance Risk Summary
            </h3>
            <p className="text-xs text-slate-500">
              Vendors ordered by expired and expiring documents
            </p>
          </div>
          {data.expiryByVendor.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No vendor document records.</div>
          ) : (
            <div className="overflow-x-auto max-h-[290px]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2">Vendor</th>
                    <th className="px-2 py-2 text-right">Expired</th>
                    <th className="px-2 py-2 text-right">≤30d</th>
                    <th className="px-2 py-2 text-right">Valid</th>
                    <th className="px-4 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.expiryByVendor.map((v) => (
                    <tr key={v.vendorId} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2 font-medium text-slate-800 truncate max-w-[160px]">{v.vendorName}</td>
                      <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-rose-700">{v.expired}</td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums text-amber-700">{v.expiring30}</td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums text-emerald-700">{v.valid}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600">{v.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Filterable Expiry Checklist */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bucketFilter}
              onChange={(e) => setBucketFilter(e.target.value as typeof bucketFilter)}
              aria-label="Filter expiry bucket"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALERT">Alerts (Expired + ≤30d)</option>
              <option value="ALL">All documents</option>
              <option value="Expired">Expired only</option>
              <option value="0-7d">Expiring 0–7d</option>
              <option value="8-30d">Expiring 8–30d</option>
              <option value="31-60d">Expiring 31–60d</option>
              <option value="Valid">Valid (&gt;60d)</option>
              <option value="No Expiry">No expiry date</option>
            </select>
            <select
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value as typeof entityFilter)}
              aria-label="Filter entity type"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">All entities</option>
              <option value="vehicle">Vehicles</option>
              <option value="driver">Drivers</option>
              <option value="vendor">Vendors</option>
              <option value="subvendor">Sub-vendors</option>
            </select>
          </div>
          <button
            type="button"
            onClick={onExportExpiry}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Export Expiry Report
          </button>
        </div>

        {filteredDocs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No documents match this expiry filter.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[380px]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Entity</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Document</th>
                  <th className="px-3 py-2.5">Number</th>
                  <th className="px-3 py-2.5">Vendor</th>
                  <th className="px-3 py-2.5">Expiry Date</th>
                  <th className="px-4 py-2.5 text-right">Days Left</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDocs.slice(0, 200).map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-medium text-slate-900 whitespace-nowrap">{d.entityLabel}</td>
                    <td className="px-3 py-2 capitalize text-slate-600">{d.entityType}</td>
                    <td className="px-3 py-2 text-slate-800 whitespace-nowrap">{d.docType}</td>
                    <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">{d.docNumber}</td>
                    <td className="px-3 py-2 text-slate-600 truncate max-w-[160px]">{d.vendorName}</td>
                    <td className="px-3 py-2 font-mono text-slate-800 whitespace-nowrap">{d.expiryDate ?? '—'}</td>
                    <td
                      className={`px-4 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                        d.bucket === 'Expired'
                          ? 'text-rose-700'
                          : d.bucket === '0-7d' || d.bucket === '8-30d'
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {d.daysRemaining === null
                        ? d.bucket
                        : d.daysRemaining < 0
                        ? `${Math.abs(d.daysRemaining)}d overdue`
                        : `${d.daysRemaining}d`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
