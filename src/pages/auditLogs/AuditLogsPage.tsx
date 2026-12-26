import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  History,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { listAuditLogsForAdmin, type AuditLogViewRow } from '../../services/auditLogs.service';

const ACTION_HIGHLIGHTS: Record<string, string> = {
  USER_LOGIN: 'bg-teal-50 text-teal-700 border-teal-200',
  USER_INVITED: 'bg-teal-50 text-teal-700 border-teal-200',
  USER_UPDATED: 'bg-teal-50 text-teal-700 border-teal-200',
  USER_DEACTIVATED: 'bg-rose-50 text-rose-700 border-rose-200',
  INVOICE_STATUS_APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  TRIP_REALLOCATED: 'bg-amber-50 text-amber-800 border-amber-200',
  RATE_CARD_ACTIVATED: 'bg-teal-50 text-teal-700 border-teal-200',
  ROSTER_EDITED_AFTER_PUBLISH: 'bg-orange-50 text-orange-800 border-orange-200',
};

function formatDateTime(ms: number): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const AuditLogsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const isAdmin =
    userProfile?.role === 'SUPER_ADMIN' || userProfile?.role === 'ADMIN';

  const [rows, setRows] = useState<AuditLogViewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 14);
    return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [entityFilter, setEntityFilter] = useState('ALL');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [actorSearch, setActorSearch] = useState('');
  const [entityIdSearch, setEntityIdSearch] = useState('');

  const loadLogs = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const data = await listAuditLogsForAdmin({
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        entity: entityFilter !== 'ALL' ? entityFilter : undefined,
        action: actionFilter !== 'ALL' ? actionFilter : undefined,
        actorSearch: actorSearch || undefined,
        entityId: entityIdSearch || undefined,
        limitCount: 500,
      });
      setRows(data);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to load audit logs',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setLoading(false);
    }
  }, [actionFilter, actorSearch, dateFrom, dateTo, entityFilter, entityIdSearch, isAdmin, showToast]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const distinctEntities = useMemo(
    () =>
      Array.from(
        new Set([
          'users',
          'rateCards',
          'rosters',
          'trips',
          'invoices',
          'billingMonthLocks',
          'settings',
          'complianceDocTypes',
          'documents',
          'employees',
          'vehicles',
          'drivers',
          'guards',
          'trackPoints',
          ...rows.map((r) => r.entity).filter(Boolean),
        ])
      ).sort(),
    [rows]
  );

  const distinctActions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.action).filter(Boolean))).sort(),
    [rows]
  );

  const kpis = useMemo(() => {
    const logins = rows.filter((r) => r.action === 'USER_LOGIN' || r.action === 'USER_UID_LINKED').length;
    const securityChanges = rows.filter(
      (r) =>
        r.entity === 'users' &&
        (r.action.includes('INVITED') || r.action.includes('UPDATED') || r.action.includes('ACTIVATED'))
    ).length;
    const operationalEdits = rows.filter(
      (r) =>
        r.entity === 'rateCards' ||
        r.action === 'ROSTER_EDITED_AFTER_PUBLISH' ||
        r.action === 'TRIP_REALLOCATED' ||
        r.action === 'INVOICE_STATUS_APPROVED'
    ).length;
    return { total: rows.length, logins, securityChanges, operationalEdits };
  }, [rows]);

  const handleExport = async (format: 'csv' | 'xlsx') => {
    if (rows.length === 0) {
      showToast({ variant: 'info', title: 'No audit rows to export' });
      return;
    }
    const XLSX = await import('xlsx');
    const exportRows = rows.map((r) => ({
      Timestamp: r.timestampIso,
      ActorName: r.actorName,
      ActorEmail: r.actorEmail || r.userId,
      ActorRole: r.actorRole || '-',
      Action: r.action,
      Entity: r.entity,
      EntityId: r.entityId,
      Before: r.before ? JSON.stringify(r.before) : '',
      After: r.after ? JSON.stringify(r.after) : '',
    }));
    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'AuditLogs');
    XLSX.writeFile(wb, `fleetops_audit_logs_${dateFrom || 'all'}_${dateTo || 'now'}.${format}`);
  };

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-rose-200 bg-white p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-rose-500" />
        <h2 className="mt-3 text-lg font-semibold text-slate-900">Admin Access Only</h2>
        <p className="mt-1 text-sm text-slate-500">
          Security and operational audit logs can only be viewed by Super Admin or Admin roles.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 flex items-center gap-2">
            <History className="h-6 w-6 text-teal-600" />
            Security & Audit Log
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Immutable chronological trail of logins, user permissions, rate cards, post-publish roster edits, reallocations, and invoice approvals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Export Excel
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Matched Events</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{kpis.total}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Session Logins</p>
          <p className="mt-1 text-2xl font-bold text-teal-700 tabular-nums">{kpis.logins}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">User & Role Changes</p>
          <p className="mt-1 text-2xl font-bold text-teal-700 tabular-nums">{kpis.securityChanges}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Rate / Roster / Approvals</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">{kpis.operationalEdits}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Collection / Entity</label>
            <select
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white"
            >
              <option value="ALL">All Entities</option>
              {distinctEntities.map((ent) => (
                <option key={ent} value={ent}>
                  {ent}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Action</label>
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white"
            >
              <option value="ALL">All Actions</option>
              {distinctActions.map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Actor / Email</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={actorSearch}
                onChange={(e) => setActorSearch(e.target.value)}
                placeholder="Name, email, UID..."
                className="w-full rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Record ID</label>
            <input
              type="text"
              value={entityIdSearch}
              onChange={(e) => setEntityIdSearch(e.target.value)}
              placeholder="e.g. trip_..., rc_..."
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
        </div>
      </div>

      {/* Log Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="px-4 py-3 w-8" />
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Record ID</th>
                <th className="px-4 py-3">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Loading audit trail...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No audit log entries match your current filter.
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const isExpanded = expandedId === r.id;
                  const badgeStyle =
                    ACTION_HIGHLIGHTS[r.action] || 'bg-slate-100 text-slate-700 border-slate-200';
                  const hasDiff = Boolean(r.before || r.after);
                  return (
                    <React.Fragment key={r.id}>
                      <tr
                        onClick={() => hasDiff && setExpandedId(isExpanded ? null : r.id)}
                        className={`${
                          hasDiff ? 'cursor-pointer hover:bg-slate-50' : ''
                        } transition-colors`}
                      >
                        <td className="px-4 py-3 text-slate-400">
                          {hasDiff &&
                            (isExpanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            ))}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap font-mono text-slate-700">
                          {formatDateTime(r.timestampMs)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{r.actorName}</div>
                          {r.actorEmail && (
                            <div className="text-[11px] text-slate-500">{r.actorEmail}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${badgeStyle}`}
                          >
                            {r.action}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700">{r.entity}</td>
                        <td className="px-4 py-3 font-mono text-slate-600 max-w-[200px] truncate">
                          {r.entityId}
                        </td>
                        <td className="px-4 py-3 text-slate-600 max-w-[260px] truncate">
                          {r.after
                            ? Object.entries(r.after)
                                .slice(0, 3)
                                .map(([k, v]) => `${k}: ${String(v)}`)
                                .join(' · ')
                            : '—'}
                        </td>
                      </tr>
                      {isExpanded && hasDiff && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={7} className="px-6 py-4">
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                              <div>
                                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                  Before
                                </p>
                                <pre className="rounded-lg border border-slate-200 bg-white p-3 text-[11px] text-slate-700 overflow-x-auto">
                                  {r.before ? JSON.stringify(r.before, null, 2) : '(none)'}
                                </pre>
                              </div>
                              <div>
                                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                  After
                                </p>
                                <pre className="rounded-lg border border-slate-200 bg-white p-3 text-[11px] text-slate-700 overflow-x-auto">
                                  {r.after ? JSON.stringify(r.after, null, 2) : '(none)'}
                                </pre>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
