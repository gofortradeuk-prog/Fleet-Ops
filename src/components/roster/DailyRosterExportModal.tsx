import React, { useMemo, useState } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, X } from 'lucide-react';
import { writeAuditLog } from '../../lib/auditFields';
import {
  downloadDailyRosterExcel,
  filterRoutesForScope,
  formatDateDDMMYYYY,
  isRouteAssigned,
  snapshotFromRosterRecord,
  type RosterExportUserScope,
} from '../../lib/rosterExport';
import type { ClientRecord, UserRecord } from '../../types/auth';
import type { ShiftRecord, SiteRecord } from '../../types/masters';
import type { RosterRecord } from '../../types/roster';

interface DailyRosterExportModalProps {
  open: boolean;
  onClose: () => void;
  rosters: RosterRecord[];
  clients: ClientRecord[];
  sites: SiteRecord[];
  shifts: ShiftRecord[];
  vendorNamesById: Record<string, string>;
  userProfile: UserRecord;
  defaultDate: string;
  defaultClientId?: string;
  onExported?: (info: { filename: string; routeCount: number; employeeCount: number }) => void;
  onError?: (message: string) => void;
}

export const DailyRosterExportModal: React.FC<DailyRosterExportModalProps> = ({
  open,
  onClose,
  rosters,
  clients,
  sites,
  shifts,
  vendorNamesById,
  userProfile,
  defaultDate,
  defaultClientId = '',
  onExported,
  onError,
}) => {
  const isVendorPortal =
    userProfile.orgType === 'vendor' || userProfile.orgType === 'subvendor';
  const isClientPortal = userProfile.orgType === 'client';

  const [date, setDate] = useState(defaultDate || new Date().toISOString().slice(0, 10));
  const [clientId, setClientId] = useState(
    isClientPortal ? userProfile.orgId : defaultClientId
  );
  const [siteId, setSiteId] = useState('');
  const [onlyAssignedRoutes, setOnlyAssignedRoutes] = useState(false);
  const [exporting, setExporting] = useState(false);

  const exportScope: RosterExportUserScope = useMemo(
    () => ({
      uid: userProfile.uid ?? '',
      name: userProfile.name || userProfile.email || userProfile.uid || 'User',
      orgType: userProfile.orgType,
      orgId: userProfile.orgId,
      maskEmployeePhones: isVendorPortal,
    }),
    [userProfile, isVendorPortal]
  );

  const availableSites = useMemo(() => {
    return sites.filter((s) => !s.isDeleted && (!clientId || s.clientId === clientId));
  }, [sites, clientId]);

  const matchingData = useMemo(() => {
    const filtered = rosters.filter((r) => {
      if (r.isDeleted || r.date !== date) return false;
      if (isClientPortal && r.clientId !== userProfile.orgId) return false;
      if (clientId && r.clientId !== clientId) return false;
      if (siteId && r.siteId !== siteId) return false;
      return true;
    });

    const loginRosters = filtered.filter((r) => r.direction === 'PICKUP');
    const logoutRosters = filtered.filter((r) => r.direction === 'DROP');

    const countStats = (list: RosterRecord[]) => {
      let total = 0;
      let assigned = 0;
      let employees = 0;
      for (const r of list) {
        const scopedRoutes = filterRoutesForScope(r.routes ?? [], exportScope);
        for (const rt of scopedRoutes) {
          total++;
          const ok = isRouteAssigned(rt);
          if (ok) assigned++;
          if (!onlyAssignedRoutes || ok) {
            employees += rt.stops?.length ?? 0;
          }
        }
      }
      return { total, assigned, unassigned: total - assigned, employees };
    };

    const loginStats = countStats(loginRosters);
    const logoutStats = countStats(logoutRosters);

    return {
      loginRosters,
      logoutRosters,
      loginStats,
      logoutStats,
      totalRoutes: loginStats.total + logoutStats.total,
      assignedRoutes: loginStats.assigned + logoutStats.assigned,
      unassignedRoutes: loginStats.unassigned + logoutStats.unassigned,
      totalEmployees: loginStats.employees + logoutStats.employees,
    };
  }, [rosters, date, clientId, siteId, isClientPortal, userProfile.orgId, exportScope, onlyAssignedRoutes]);

  if (!open) return null;

  const canDownload =
    Boolean(date) &&
    (onlyAssignedRoutes ? matchingData.assignedRoutes > 0 : matchingData.totalRoutes > 0) &&
    !exporting;

  const handleDownload = async () => {
    if (!canDownload) return;
    setExporting(true);
    try {
      const selectedClient = clients.find((c) => c.id === clientId);
      const uniqueClientIds = Array.from(
        new Set([
          ...matchingData.loginRosters.map((r) => r.clientId),
          ...matchingData.logoutRosters.map((r) => r.clientId),
        ])
      );
      const clientLabel = selectedClient
        ? selectedClient.name
        : uniqueClientIds.length === 1
        ? clients.find((c) => c.id === uniqueClientIds[0])?.name || uniqueClientIds[0]
        : 'All_Clients';

      const toSnap = (r: RosterRecord) => {
        const cli = clients.find((c) => c.id === r.clientId);
        const site = sites.find((s) => s.id === r.siteId);
        const shift = shifts.find((s) => s.id === r.shiftId);
        const shiftLabel =
          r.shiftMode === 'MULTI' || r.shiftId === 'MULTI'
            ? ''
            : r.direction === 'PICKUP'
            ? shift?.loginTime
            : shift?.logoutTime;
        return snapshotFromRosterRecord({
          roster: r,
          clientName: cli?.name || r.clientId,
          siteName: site?.name || r.siteId,
          shiftLabel,
          vendorNamesById,
        });
      };

      const { filename, stats } = await downloadDailyRosterExcel({
        date,
        clientLabel,
        loginSnapshots: matchingData.loginRosters.map(toSnap),
        logoutSnapshots: matchingData.logoutRosters.map(toSnap),
        scope: exportScope,
        onlyAssignedRoutes,
      });

      await writeAuditLog({
        userId: userProfile.uid ?? '',
        action: 'ROSTER_DAILY_EXCEL_EXPORT',
        entity: 'rosters',
        entityId: `${date}_${clientId || 'ALL'}_${siteId || 'ALL'}`,
        after: {
          filename,
          date,
          clientId: clientId || 'ALL',
          siteId: siteId || 'ALL',
          loginRosterIds: matchingData.loginRosters.map((r) => r.id),
          logoutRosterIds: matchingData.logoutRosters.map((r) => r.id),
          routeCount: stats.routeCount,
          assignedRouteCount: stats.assignedRouteCount,
          unassignedRouteCount: stats.unassignedRouteCount,
          employeeCount: stats.employeeCount,
          onlyAssignedRoutes,
          maskedEmployeePhones: exportScope.maskEmployeePhones,
          orgType: userProfile.orgType,
        },
      });

      onExported?.({
        filename,
        routeCount: stats.routeCount,
        employeeCount: stats.employeeCount,
      });
      onClose();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Failed to generate daily Excel export.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Daily Roster Export</h2>
              <p className="text-xs text-slate-500">
                Single workbook with Login Roster, Login Routes, Logout Roster, Logout Routes &amp; Client Format.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Date <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            {!isClientPortal && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Client (optional)
                </label>
                <select
                  value={clientId}
                  onChange={(e) => {
                    setClientId(e.target.value);
                    setSiteId('');
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none"
                >
                  <option value="">All Clients</option>
                  {clients
                    .filter((c) => !c.isDeleted)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className={isClientPortal ? 'sm:col-span-2' : ''}>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Site (optional)
              </label>
              <select
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                <option value="">All Sites</option>
                {availableSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={onlyAssignedRoutes}
              onChange={(e) => setOnlyAssignedRoutes(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
            />
            <span>Only assigned routes (exclude routes without cab &amp; driver)</span>
          </label>

          {/* Match Summary */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Summary for {formatDateDDMMYYYY(date)}</span>
              <span className="text-slate-500">
                {matchingData.totalEmployees} employees
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2">
                <div className="font-bold text-sky-900">LOGIN</div>
                <div className="text-sky-700">
                  {matchingData.loginRosters.length} roster(s) · {matchingData.loginStats.total}{' '}
                  route(s) ({matchingData.loginStats.assigned} assigned)
                </div>
              </div>
              <div className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2">
                <div className="font-bold text-indigo-900">LOGOUT</div>
                <div className="text-indigo-700">
                  {matchingData.logoutRosters.length} roster(s) · {matchingData.logoutStats.total}{' '}
                  route(s) ({matchingData.logoutStats.assigned} assigned)
                </div>
              </div>
            </div>

            {matchingData.totalRoutes === 0 && (
              <p className="text-xs font-medium text-slate-500">
                No {isVendorPortal ? 'assigned ' : ''}routes found for the selected date and filter.
              </p>
            )}

            {matchingData.unassignedRoutes > 0 && !onlyAssignedRoutes && (
              <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  {matchingData.unassignedRoutes} routes not assigned — cab and driver cells will show
                  &ldquo;Not assigned&rdquo;.
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canDownload}
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            {exporting ? 'Generating…' : 'Download Daily Excel'}
          </button>
        </div>
      </div>
    </div>
  );
};
