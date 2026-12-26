import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import {
  buildComplianceEmailDigest,
  diffDaysFromToday,
  getTodayIso,
  isDocExpiredStatus,
  isDocPendingReviewStatus,
  type ComplianceWorkspaceData,
} from '../../services/compliance.service';
import type {
  DailyComplianceCheckSummary,
  EntityComplianceReport,
  VendorComplianceBreakdown,
} from '../../types/compliance';
import type { VendorDocumentRecord } from '../../types/vendor';

interface ComplianceDashboardPanelProps {
  data: ComplianceWorkspaceData;
  reports: EntityComplianceReport[];
  vendorBreakdowns: VendorComplianceBreakdown[];
  latestDocs: VendorDocumentRecord[];
  canExport: boolean;
  canRunDailyCheck: boolean;
  runningDailyCheck: boolean;
  lastCheckSummary: DailyComplianceCheckSummary | null;
  onRunDailyCheck: () => Promise<void>;
  onJumpToReviewQueue: () => void;
  onQuickUploadForEntity: (
    entityType: 'vehicle' | 'driver' | 'guard' | 'vendor' | 'subvendor',
    entityId: string,
    docType?: string
  ) => void;
}

type BucketFilter = 'ALL_ALERTS' | 'EXPIRED' | 'EXP_7' | 'EXP_15' | 'EXP_30' | 'REJECTED';

export const ComplianceDashboardPanel: React.FC<ComplianceDashboardPanelProps> = ({
  data,
  reports,
  vendorBreakdowns,
  latestDocs,
  canExport,
  canRunDailyCheck,
  runningDailyCheck,
  lastCheckSummary,
  onRunDailyCheck,
  onJumpToReviewQueue,
  onQuickUploadForEntity,
}) => {
  const { showToast } = useToast();
  const todayIso = getTodayIso();

  const [bucketFilter, setBucketFilter] = useState<BucketFilter>('ALL_ALERTS');
  const [vendorSearch, setVendorSearch] = useState('');
  const [entityTypeFilter, setEntityTypeFilter] = useState<
    'ALL' | 'vehicle' | 'driver' | 'guard' | 'vendor' | 'subvendor'
  >('ALL');
  const [digestOpen, setDigestOpen] = useState(false);

  const vendorById = useMemo(
    () => new Map(data.vendors.map((v) => [v.id, v])),
    [data.vendors]
  );

  const metrics = useMemo(() => {
    const expired = latestDocs.filter((d) => isDocExpiredStatus(d, todayIso));
    const exp7 = latestDocs.filter((d) => {
      if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
      const diff = diffDaysFromToday(d.expiryDate, todayIso);
      return diff !== null && diff >= 0 && diff <= 7;
    });
    const exp15 = latestDocs.filter((d) => {
      if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
      const diff = diffDaysFromToday(d.expiryDate, todayIso);
      return diff !== null && diff >= 0 && diff <= 15;
    });
    const exp30 = latestDocs.filter((d) => {
      if (isDocExpiredStatus(d, todayIso) || !d.expiryDate) return false;
      const diff = diffDaysFromToday(d.expiryDate, todayIso);
      return diff !== null && diff >= 0 && diff <= 30;
    });
    const pendingReview = latestDocs.filter(
      (d) => !isDocExpiredStatus(d, todayIso) && isDocPendingReviewStatus(d.status)
    );
    const rejected = latestDocs.filter(
      (d) => !isDocExpiredStatus(d, todayIso) && d.status === 'Rejected'
    );

    const compliantEntities = reports.filter((r) => r.computedStatus === 'Compliant').length;
    const expiringSoonEntities = reports.filter((r) => r.computedStatus === 'Expiring Soon').length;
    const nonCompliantEntities = reports.filter((r) => r.computedStatus === 'Non-Compliant').length;

    return {
      expired,
      exp7,
      exp15,
      exp30,
      pendingReview,
      rejected,
      compliantEntities,
      expiringSoonEntities,
      nonCompliantEntities,
    };
  }, [latestDocs, reports, todayIso]);

  const filteredAlertDocs = useMemo(() => {
    let base: VendorDocumentRecord[];
    switch (bucketFilter) {
      case 'EXPIRED':
        base = metrics.expired;
        break;
      case 'EXP_7':
        base = metrics.exp7;
        break;
      case 'EXP_15':
        base = metrics.exp15;
        break;
      case 'EXP_30':
        base = metrics.exp30;
        break;
      case 'REJECTED':
        base = metrics.rejected;
        break;
      default: {
        const map = new Map<string, VendorDocumentRecord>();
        for (const d of [...metrics.expired, ...metrics.exp30, ...metrics.rejected]) {
          map.set(d.id, d);
        }
        base = Array.from(map.values());
      }
    }

    return base
      .filter((d) => (entityTypeFilter === 'ALL' ? true : d.entityType === entityTypeFilter))
      .sort((a, b) => (a.expiryDate || '9999-12-31').localeCompare(b.expiryDate || '9999-12-31'));
  }, [bucketFilter, entityTypeFilter, metrics]);

  const filteredVendors = useMemo(() => {
    const q = vendorSearch.trim().toLowerCase();
    return vendorBreakdowns
      .filter((v) =>
        !q
          ? true
          : v.vendorName.toLowerCase().includes(q) || v.vendorCode.toLowerCase().includes(q)
      )
      .sort((a, b) => b.nonCompliantCount - a.nonCompliantCount || b.expiredDocsCount - a.expiredDocsCount);
  }, [vendorBreakdowns, vendorSearch]);

  const digest = useMemo(
    () => buildComplianceEmailDigest(data, reports, latestDocs, todayIso),
    [data, latestDocs, reports, todayIso]
  );

  const handleExportExcel = async () => {
    const XLSX = await import('xlsx');
    const entityRows = reports.map((r) => ({
      'Entity Type': r.entityType.toUpperCase(),
      Entity: r.entityLabel,
      Details: r.subLabel || '',
      Vendor: r.ownerVendorName,
      'Compliance Status': r.computedStatus,
      Allocatable: r.allocatable ? 'Yes' : 'No',
      'Mandatory Approved': `${r.mandatoryApproved}/${r.mandatoryTotal}`,
      'Missing Mandatory': r.missingMandatory.join('; '),
      'Expired Docs': r.expiredDocs.map((d) => d.docType).join('; '),
      'Expiring <=30d': r.expiringIn30.map((d) => `${d.docType} (${d.expiryDate})`).join('; '),
      'Rejected Docs': r.rejectedDocs.map((d) => d.docType).join('; '),
    }));

    const docRows = filteredAlertDocs.map((d) => {
      const days = diffDaysFromToday(d.expiryDate, todayIso);
      return {
        'Entity Type': d.entityType.toUpperCase(),
        Entity: d.entityLabel || d.entityId,
        Vendor: vendorById.get(d.ownerVendorId)?.legalName || d.ownerVendorId,
        'Document Type': d.docType,
        'Document No': d.docNumber || '',
        'Expiry Date': d.expiryDate || 'N/A',
        'Days Left': days === null ? '' : days,
        Status: isDocExpiredStatus(d, todayIso) ? 'Expired' : d.status,
        Version: `v${d.version}`,
        'Reject Reason': d.rejectReason || '',
      };
    });

    const vendorRows = vendorBreakdowns.map((v) => ({
      Vendor: v.vendorName,
      Code: v.vendorCode,
      Level: v.level === 'vendor' ? 'Primary Vendor' : 'Sub-vendor',
      'Total Assets & Profiles': v.totalEntities,
      Compliant: v.compliantCount,
      'Expiring Soon': v.expiringSoonCount,
      'Non-Compliant': v.nonCompliantCount,
      'Expired Docs': v.expiredDocsCount,
      'Expiring <=30d': v.expiring30Count,
      'Pending Review': v.pendingReviewCount,
      'Rejected Docs': v.rejectedCount,
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(entityRows), 'Entity Compliance');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(docRows), 'Expiry & Alerts');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(vendorRows), 'Vendor Breakdown');
    XLSX.writeFile(wb, `fleetops_compliance_report_${todayIso}.xlsx`);
    showToast({ variant: 'success', title: 'Compliance Excel report downloaded' });
  };

  const handleCopyDigest = async () => {
    try {
      await navigator.clipboard.writeText(`${digest.subject}\n\n${digest.bodyText}`);
      showToast({ variant: 'success', title: 'Email digest copied to clipboard' });
    } catch {
      showToast({ variant: 'error', title: 'Could not copy to clipboard' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Automation & Digest Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div className="flex items-center gap-3 text-sm">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="font-medium text-slate-900">
              Automated Compliance Gate &amp; Daily Expiry Monitor
            </p>
            <p className="text-xs text-slate-500">
              {lastCheckSummary
                ? `Last checked ${new Date(lastCheckSummary.ranAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })} • ${lastCheckSummary.expiredMarkedCount} doc(s) marked expired • ${lastCheckSummary.entitiesUpdatedCount} fleet asset(s) synced`
                : 'Runs daily on workspace entry to expire overdue documents and block non-compliant vehicles/drivers.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canRunDailyCheck && (
            <button
              type="button"
              onClick={onRunDailyCheck}
              disabled={runningDailyCheck}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runningDailyCheck ? 'animate-spin' : ''}`} />
              {runningDailyCheck ? 'Running Check...' : 'Run Daily Check'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setDigestOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Mail className="h-3.5 w-3.5" />
            Email-Ready Digest
          </button>
          {canExport && (
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
              Export Excel
            </button>
          )}
        </div>
      </div>

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <button
          type="button"
          onClick={() => setBucketFilter('EXPIRED')}
          className={`rounded-xl border p-4 text-left transition-all ${
            bucketFilter === 'EXPIRED'
              ? 'border-red-500 bg-red-50 ring-1 ring-red-500'
              : 'border-slate-200 bg-white hover:border-red-300'
          }`}
        >
          <div className="flex items-center justify-between text-red-600">
            <span className="text-xs font-medium">Already Expired</span>
            <ShieldAlert className="h-4 w-4" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{metrics.expired.length}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Roster blocked</p>
        </button>

        <button
          type="button"
          onClick={() => setBucketFilter('EXP_7')}
          className={`rounded-xl border p-4 text-left transition-all ${
            bucketFilter === 'EXP_7'
              ? 'border-orange-500 bg-orange-50 ring-1 ring-orange-500'
              : 'border-slate-200 bg-white hover:border-orange-300'
          }`}
        >
          <div className="flex items-center justify-between text-orange-600">
            <span className="text-xs font-medium">Expiring ≤ 7 Days</span>
            <AlertTriangle className="h-4 w-4" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{metrics.exp7.length}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Immediate renewal</p>
        </button>

        <button
          type="button"
          onClick={() => setBucketFilter('EXP_15')}
          className={`rounded-xl border p-4 text-left transition-all ${
            bucketFilter === 'EXP_15'
              ? 'border-amber-500 bg-amber-50 ring-1 ring-amber-500'
              : 'border-slate-200 bg-white hover:border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between text-amber-600">
            <span className="text-xs font-medium">Expiring ≤ 15 Days</span>
            <Clock className="h-4 w-4" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{metrics.exp15.length}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Reminder threshold</p>
        </button>

        <button
          type="button"
          onClick={() => setBucketFilter('EXP_30')}
          className={`rounded-xl border p-4 text-left transition-all ${
            bucketFilter === 'EXP_30'
              ? 'border-teal-500 bg-teal-50 ring-1 ring-teal-500'
              : 'border-slate-200 bg-white hover:border-teal-300'
          }`}
        >
          <div className="flex items-center justify-between text-teal-600">
            <span className="text-xs font-medium">Expiring ≤ 30 Days</span>
            <Clock className="h-4 w-4" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{metrics.exp30.length}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">30-day horizon</p>
        </button>

        <button
          type="button"
          onClick={onJumpToReviewQueue}
          className="rounded-xl border border-slate-200 bg-white p-4 text-left transition-all hover:border-teal-400 hover:bg-teal-50/40"
        >
          <div className="flex items-center justify-between text-teal-600">
            <span className="text-xs font-medium">Pending Review</span>
            <ExternalLink className="h-4 w-4" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{metrics.pendingReview.length}</p>
          <p className="mt-0.5 text-[11px] text-teal-600">Open Review Queue →</p>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-emerald-600">
            <span className="text-xs font-medium">Compliant Entities</span>
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {metrics.compliantEntities}
            <span className="text-sm font-normal text-slate-400"> / {reports.length}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {metrics.nonCompliantEntities} non-compliant • {metrics.expiringSoonEntities} soon
          </p>
        </div>
      </div>

      {/* Expiry & Alert Documents Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Expiring, Expired &amp; Rejected Documents
            </h2>
            <p className="text-xs text-slate-500">
              {filteredAlertDocs.length} document(s) requiring attention
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bucketFilter}
              onChange={(e) => setBucketFilter(e.target.value as BucketFilter)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="ALL_ALERTS">All Alerts (Expired + ≤30d + Rejected)</option>
              <option value="EXPIRED">Already Expired ({metrics.expired.length})</option>
              <option value="EXP_7">Expiring ≤ 7 Days ({metrics.exp7.length})</option>
              <option value="EXP_15">Expiring ≤ 15 Days ({metrics.exp15.length})</option>
              <option value="EXP_30">Expiring ≤ 30 Days ({metrics.exp30.length})</option>
              <option value="REJECTED">Rejected ({metrics.rejected.length})</option>
            </select>
            <select
              value={entityTypeFilter}
              onChange={(e) =>
                setEntityTypeFilter(
                  e.target.value as 'ALL' | 'vehicle' | 'driver' | 'guard' | 'vendor' | 'subvendor'
                )
              }
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="ALL">All Entity Types</option>
              <option value="vehicle">Vehicles</option>
              <option value="driver">Drivers</option>
              <option value="guard">Guards</option>
              <option value="vendor">Vendors</option>
              <option value="subvendor">Sub-vendors</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-4 py-2.5 text-left">Entity</th>
                <th className="px-4 py-2.5 text-left">Vendor</th>
                <th className="px-4 py-2.5 text-left">Document</th>
                <th className="px-4 py-2.5 text-left">Expiry</th>
                <th className="px-4 py-2.5 text-left">Status</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredAlertDocs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                    No expiring, expired, or rejected documents in this filter.
                  </td>
                </tr>
              ) : (
                filteredAlertDocs.slice(0, 40).map((d) => {
                  const expired = isDocExpiredStatus(d, todayIso);
                  const daysLeft = diffDaysFromToday(d.expiryDate, todayIso);
                  const vendorName = vendorById.get(d.ownerVendorId)?.legalName || d.ownerVendorId;
                  return (
                    <tr key={d.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">
                          {d.entityLabel || d.entityId}
                        </div>
                        <div className="text-xs capitalize text-slate-500">{d.entityType}</div>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-700">{vendorName}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-800">{d.docType}</div>
                        <div className="text-xs text-slate-500">
                          {d.docNumber || 'No doc #'} • v{d.version}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <div className="font-medium text-slate-800">{d.expiryDate || '—'}</div>
                        {daysLeft !== null && (
                          <div
                            className={`text-[11px] font-medium ${
                              daysLeft < 0
                                ? 'text-red-600'
                                : daysLeft <= 7
                                ? 'text-orange-600'
                                : daysLeft <= 15
                                ? 'text-amber-600'
                                : 'text-teal-600'
                            }`}
                          >
                            {daysLeft < 0
                              ? `${Math.abs(daysLeft)}d overdue`
                              : daysLeft === 0
                              ? 'Expires today'
                              : `${daysLeft}d left`}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${
                            expired
                              ? 'bg-red-50 text-red-700'
                              : d.status === 'Rejected'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {expired ? 'Expired' : d.status}
                        </span>
                        {d.rejectReason && (
                          <p className="mt-0.5 max-w-xs truncate text-[11px] text-rose-600">
                            {d.rejectReason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            onQuickUploadForEntity(d.entityType, d.entityId, d.docType)
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Upload New Version
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Compliance by Vendor Breakdown */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Compliance by Vendor &amp; Sub-vendor</h2>
            <p className="text-xs text-slate-500">
              Aggregated across vendor profiles, vehicles, and drivers
            </p>
          </div>
          <input
            type="text"
            value={vendorSearch}
            onChange={(e) => setVendorSearch(e.target.value)}
            placeholder="Filter vendor name or code..."
            className="w-60 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-teal-500 focus:outline-none"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-4 py-2.5 text-left">Vendor / Sub-vendor</th>
                <th className="px-4 py-2.5 text-right">Total Entities</th>
                <th className="px-4 py-2.5 text-right">Compliant</th>
                <th className="px-4 py-2.5 text-right">Expiring Soon</th>
                <th className="px-4 py-2.5 text-right">Non-Compliant</th>
                <th className="px-4 py-2.5 text-right">Expired Docs</th>
                <th className="px-4 py-2.5 text-right">Pending Review</th>
                <th className="px-4 py-2.5 text-right">Rejected</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredVendors.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-sm text-slate-500">
                    No vendors match your search.
                  </td>
                </tr>
              ) : (
                filteredVendors.map((v) => (
                  <tr key={v.vendorId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{v.vendorName}</div>
                      <div className="text-xs text-slate-500">
                        {v.vendorCode} • {v.level === 'vendor' ? 'Primary Vendor' : 'Sub-vendor'}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-medium text-slate-800">
                      {v.totalEntities}
                    </td>
                    <td className="px-4 py-2.5 text-right font-medium text-emerald-700">
                      {v.compliantCount}
                    </td>
                    <td className="px-4 py-2.5 text-right font-medium text-amber-700">
                      {v.expiringSoonCount}
                    </td>
                    <td className="px-4 py-2.5 text-right font-medium text-red-700">
                      {v.nonCompliantCount}
                    </td>
                    <td className="px-4 py-2.5 text-right text-red-600">{v.expiredDocsCount}</td>
                    <td className="px-4 py-2.5 text-right text-teal-600">
                      {v.pendingReviewCount}
                    </td>
                    <td className="px-4 py-2.5 text-right text-rose-600">{v.rejectedCount}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Email-Ready Digest Modal */}
      {digestOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Email-Ready Daily Compliance Digest
                </h3>
                <p className="text-xs text-slate-500">
                  Copy into an email or launch your default mail client with vendor recipients pre-filled.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDigestOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-5 text-sm">
              <div>
                <label className="text-xs font-medium text-slate-500">Subject</label>
                <p className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-medium text-slate-900">
                  {digest.subject}
                </p>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500">
                  Vendor Recipients ({digest.recipientEmails.length})
                </label>
                <p className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  {digest.recipientEmails.length > 0
                    ? digest.recipientEmails.join(', ')
                    : 'No vendor contact emails recorded yet.'}
                </p>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500">Digest Body</label>
                <textarea
                  readOnly
                  value={digest.bodyText}
                  rows={12}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={handleCopyDigest}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Digest
              </button>
              <a
                href={digest.mailtoHref}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-700"
              >
                <Download className="h-3.5 w-3.5" />
                Open in Mail Client
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
