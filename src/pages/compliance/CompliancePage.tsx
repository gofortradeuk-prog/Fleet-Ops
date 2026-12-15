import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  LayoutDashboard,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { ComplianceDashboardPanel } from '../../components/compliance/ComplianceDashboardPanel';
import { ComplianceDocTypesManager } from '../../components/compliance/ComplianceDocTypesManager';
import { ComplianceReviewQueue } from '../../components/compliance/ComplianceReviewQueue';
import { ComplianceUploadModal } from '../../components/compliance/ComplianceUploadModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  buildAllEntityComplianceReports,
  getTodayIso,
  loadComplianceWorkspace,
  runDailyComplianceCheck,
  type ComplianceWorkspaceData,
} from '../../services/compliance.service';
import type {
  ComplianceAssetEntityType,
  ComplianceStatusLabel,
  DailyComplianceCheckSummary,
} from '../../types/compliance';

type ComplianceTab = 'dashboard' | 'review' | 'entities' | 'docTypes';

export const CompliancePage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [data, setData] = useState<ComplianceWorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ComplianceTab>('dashboard');

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadPreset, setUploadPreset] = useState<{
    entityType?: ComplianceAssetEntityType;
    entityId?: string;
    docType?: string;
  }>({});
  const [preselectedDocId, setPreselectedDocId] = useState<string | null>(null);

  const [runningDailyCheck, setRunningDailyCheck] = useState(false);
  const [lastCheckSummary, setLastCheckSummary] = useState<DailyComplianceCheckSummary | null>(
    null
  );

  // Entity Compliance Matrix Filters
  const [entitySearch, setEntitySearch] = useState('');
  const [entityTypeFilter, setEntityTypeFilter] = useState<'ALL' | ComplianceAssetEntityType>(
    'ALL'
  );
  const [entityStatusFilter, setEntityStatusFilter] = useState<'ALL' | ComplianceStatusLabel>(
    'ALL'
  );

  const todayIso = getTodayIso();

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const workspace = await loadComplianceWorkspace(userProfile);
      setData(workspace);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const { reports, vendorBreakdowns, latestDocs } = useMemo(() => {
    if (!data) {
      return { reports: [], vendorBreakdowns: [], latestDocs: [] };
    }
    return buildAllEntityComplianceReports(data, todayIso);
  }, [data, todayIso]);

  const filteredEntityReports = useMemo(() => {
    const q = entitySearch.trim().toLowerCase();
    return reports.filter((r) => {
      if (entityTypeFilter !== 'ALL' && r.entityType !== entityTypeFilter) return false;
      if (entityStatusFilter !== 'ALL' && r.computedStatus !== entityStatusFilter) return false;
      if (!q) return true;
      return (
        r.entityLabel.toLowerCase().includes(q) ||
        (r.subLabel || '').toLowerCase().includes(q) ||
        r.ownerVendorName.toLowerCase().includes(q)
      );
    });
  }, [reports, entitySearch, entityTypeFilter, entityStatusFilter]);

  const pendingQueueCount = useMemo(
    () =>
      latestDocs.filter(
        (d) =>
          d.status === 'Uploaded' ||
          d.status === 'Under Review' ||
          d.status === 'Pending'
      ).length,
    [latestDocs]
  );

  const hasPermission = useCallback(
    (module: 'compliance' | 'settings', action: 'view' | 'create' | 'edit' | 'approve' | 'export') => {
      if (!userProfile) return false;
      if (userProfile.role === 'SUPER_ADMIN') return true;
      return Boolean(userProfile.permissions?.[module]?.[action]);
    },
    [userProfile]
  );

  const canApprove =
    userProfile?.orgType === 'platform' &&
    (hasPermission('compliance', 'approve') || hasPermission('compliance', 'edit'));
  const canConfigureDocTypes =
    userProfile?.orgType === 'platform' &&
    (hasPermission('compliance', 'edit') ||
      hasPermission('compliance', 'create') ||
      hasPermission('settings', 'edit'));
  const canUpload = hasPermission('compliance', 'create') || hasPermission('compliance', 'edit');
  const canExport = hasPermission('compliance', 'export');

  const handleRunDailyCheck = async () => {
    if (!userProfile || !data) return;
    setRunningDailyCheck(true);
    try {
      const summary = await runDailyComplianceCheck(userProfile, {
        forceNotifications: true,
        preloaded: data,
      });
      setLastCheckSummary(summary);
      await loadData();
      showToast({
        variant: 'success',
        title: 'Daily compliance check completed',
        description: `${summary.expiredCount} expired, ${summary.expiring30Count} expiring ≤30d, ${summary.notificationsCreated} alert notification(s) sent.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Daily check failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setRunningDailyCheck(false);
    }
  };

  const openQuickUpload = (
    entityType?: ComplianceAssetEntityType,
    entityId?: string,
    docType?: string
  ) => {
    setUploadPreset({ entityType, entityId, docType });
    setUploadOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-6 w-6 text-blue-600" />
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              Compliance Engine
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Configurable vehicle, driver, and vendor compliance rules, verification queue, expiry alerts, and automated blocking.
          </p>
        </div>

        <Can module="compliance" action="create">
          <button
            type="button"
            onClick={() => openQuickUpload()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-xs hover:bg-blue-700"
          >
            <Upload className="h-4 w-4" />
            Upload Document
          </button>
        </Can>
      </div>

      {/* Module Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('dashboard')}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            activeTab === 'dashboard'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 hover:bg-slate-100'
          }`}
        >
          <LayoutDashboard className="h-4 w-4" />
          Compliance Dashboard
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('review')}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            activeTab === 'review'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 hover:bg-slate-100'
          }`}
        >
          <ClipboardCheck className="h-4 w-4" />
          Review Queue &amp; Viewer
          {pendingQueueCount > 0 && (
            <span
              className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${
                activeTab === 'review'
                  ? 'bg-white/20 text-white'
                  : 'bg-indigo-100 text-indigo-700'
              }`}
            >
              {pendingQueueCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('entities')}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            activeTab === 'entities'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 hover:bg-slate-100'
          }`}
        >
          <FileCheck2 className="h-4 w-4" />
          Entity Compliance Status ({reports.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('docTypes')}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            activeTab === 'docTypes'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Settings2 className="h-4 w-4" />
          Document Types Master
        </button>
      </div>

      {/* Loading / Error / Content */}
      {loading && !data ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
          Loading compliance workspace, document types, and asset status...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
          {error}
        </div>
      ) : data ? (
        <>
          {activeTab === 'dashboard' && (
            <ComplianceDashboardPanel
              data={data}
              reports={reports}
              vendorBreakdowns={vendorBreakdowns}
              latestDocs={latestDocs}
              canExport={canExport}
              canRunDailyCheck={userProfile?.orgType === 'platform' && canConfigureDocTypes}
              runningDailyCheck={runningDailyCheck}
              lastCheckSummary={lastCheckSummary}
              onRunDailyCheck={handleRunDailyCheck}
              onJumpToReviewQueue={() => setActiveTab('review')}
              onQuickUploadForEntity={(t, id, dt) => openQuickUpload(t, id, dt)}
            />
          )}

          {activeTab === 'review' && (
            <ComplianceReviewQueue
              data={data}
              canApprove={canApprove}
              onRefresh={loadData}
              preselectedDocId={preselectedDocId}
            />
          )}

          {activeTab === 'entities' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={entitySearch}
                    onChange={(e) => setEntitySearch(e.target.value)}
                    placeholder="Search reg no, driver, or vendor..."
                    className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={entityTypeFilter}
                    onChange={(e) =>
                      setEntityTypeFilter(
                        e.target.value as 'ALL' | ComplianceAssetEntityType
                      )
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                  >
                    <option value="ALL">All Types ({reports.length})</option>
                    <option value="vehicle">Vehicles</option>
                    <option value="driver">Drivers</option>
                    <option value="guard">Guards</option>
                    <option value="vendor">Vendors</option>
                    <option value="subvendor">Sub-vendors</option>
                  </select>
                  <select
                    value={entityStatusFilter}
                    onChange={(e) =>
                      setEntityStatusFilter(
                        e.target.value as 'ALL' | ComplianceStatusLabel
                      )
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                  >
                    <option value="ALL">All Computed Statuses</option>
                    <option value="Compliant">Compliant</option>
                    <option value="Expiring Soon">Expiring Soon</option>
                    <option value="Non-Compliant">Non-Compliant</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-xs font-medium text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 text-left">Entity</th>
                      <th className="px-4 py-2.5 text-left">Vendor</th>
                      <th className="px-4 py-2.5 text-left">Computed Compliance</th>
                      <th className="px-4 py-2.5 text-left">Mandatory Docs</th>
                      <th className="px-4 py-2.5 text-left">Blockers / Expiry Alerts</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredEntityReports.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                          No vehicles, drivers, or vendors match your filter.
                        </td>
                      </tr>
                    ) : (
                      filteredEntityReports.map((r) => {
                        const firstDoc = Object.values(r.latestDocsByKey)[0];
                        return (
                          <tr key={`${r.entityType}:${r.entityId}`} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5">
                              <div className="font-medium text-slate-900">{r.entityLabel}</div>
                              <div className="text-xs text-slate-500">
                                <span className="capitalize">{r.entityType}</span>
                                {r.subLabel ? ` • ${r.subLabel}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-xs text-slate-700">
                              {r.ownerVendorName}
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${
                                  r.computedStatus === 'Compliant'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : r.computedStatus === 'Expiring Soon'
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-red-50 text-red-700'
                                }`}
                              >
                                {r.computedStatus === 'Compliant' ? (
                                  <CheckCircle2 className="h-3 w-3" />
                                ) : (
                                  <ShieldAlert className="h-3 w-3" />
                                )}
                                {r.computedStatus}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-xs text-slate-700">
                              {r.mandatoryApproved} / {r.mandatoryTotal} Approved
                            </td>
                            <td className="px-4 py-2.5 text-xs">
                              {r.expiredDocs.length > 0 && (
                                <p className="text-red-600">
                                  Expired: {r.expiredDocs.map((d) => d.docType).join(', ')}
                                </p>
                              )}
                              {r.rejectedDocs.length > 0 && (
                                <p className="text-rose-600">
                                  Rejected: {r.rejectedDocs.map((d) => d.docType).join(', ')}
                                </p>
                              )}
                              {r.missingMandatory.length > 0 && (
                                <p className="text-slate-600">
                                  Missing: {r.missingMandatory.slice(0, 3).join(', ')}
                                  {r.missingMandatory.length > 3
                                    ? ` +${r.missingMandatory.length - 3} more`
                                    : ''}
                                </p>
                              )}
                              {r.unapprovedMandatory.length > 0 && (
                                <p className="text-indigo-600">
                                  Pending approval: {r.unapprovedMandatory.join(', ')}
                                </p>
                              )}
                              {r.expiringIn30.length > 0 && (
                                <p className="text-amber-600">
                                  Expiring ≤30d:{' '}
                                  {r.expiringIn30
                                    .map((d) => `${d.docType} (${d.expiryDate})`)
                                    .join(', ')}
                                </p>
                              )}
                              {r.computedStatus === 'Compliant' &&
                                r.expiringIn30.length === 0 && (
                                  <span className="text-emerald-600">All mandatory checks passed</span>
                                )}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {firstDoc && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPreselectedDocId(firstDoc.id);
                                      setActiveTab('review');
                                    }}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                  >
                                    Inspect Docs
                                  </button>
                                )}
                                {canUpload && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openQuickUpload(
                                        r.entityType,
                                        r.entityId,
                                        r.missingMandatory[0] || r.expiredDocs[0]?.docType
                                      )
                                    }
                                    className="rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
                                  >
                                    Upload
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'docTypes' && (
            <ComplianceDocTypesManager
              docTypes={data.docTypes}
              clients={data.clients}
              canManage={canConfigureDocTypes}
              onRefresh={loadData}
            />
          )}

          <ComplianceUploadModal
            open={uploadOpen}
            data={data}
            initialEntityType={uploadPreset.entityType}
            initialEntityId={uploadPreset.entityId}
            initialDocType={uploadPreset.docType}
            onClose={() => setUploadOpen(false)}
            onUploaded={loadData}
          />
        </>
      ) : null}
    </div>
  );
};
