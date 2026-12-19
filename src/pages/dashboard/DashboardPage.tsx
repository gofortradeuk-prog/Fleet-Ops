import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { AdminDashboardView } from '../../components/dashboard/AdminDashboardView';
import { ClientDashboardView } from '../../components/dashboard/ClientDashboardView';
import { VendorDashboardView } from '../../components/dashboard/VendorDashboardView';
import { NAV_ITEMS } from '../../config/navigation';
import { APP_MODULES, PERMISSION_ACTIONS, ROLE_META } from '../../config/permissions';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  buildAdminDashboardMetrics,
  buildClientDashboardMetrics,
  buildVendorDashboardMetrics,
  type ReportsSourceBundle,
} from '../../lib/phase11AnalyticsEngine';
import { getTodayIso } from '../../services/fleet.service';
import { loadPhase11Workspace } from '../../services/reports.service';

export const DashboardPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [bundle, setBundle] = useState<ReportsSourceBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [showPermissions, setShowPermissions] = useState(false);

  const todayIso = getTodayIso();

  const loadDashboard = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const data = await loadPhase11Workspace(userProfile, todayIso.slice(0, 7));
      setBundle(data);
    } catch (err) {
      showToast({
        title: 'Failed to load dashboard metrics',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, todayIso, showToast]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const adminMetrics = useMemo(() => {
    if (!bundle || bundle.user.orgType !== 'platform') return null;
    return buildAdminDashboardMetrics(bundle);
  }, [bundle]);

  const vendorMetrics = useMemo(() => {
    if (
      !bundle ||
      (bundle.user.orgType !== 'vendor' && bundle.user.orgType !== 'subvendor')
    ) {
      return null;
    }
    return buildVendorDashboardMetrics(bundle);
  }, [bundle]);

  const clientMetrics = useMemo(() => {
    if (!bundle || bundle.user.orgType !== 'client') return null;
    return buildClientDashboardMetrics(bundle);
  }, [bundle]);

  if (!userProfile) return null;

  const accessibleModules = APP_MODULES.filter(
    (m) => userProfile.role === 'SUPER_ADMIN' || userProfile.permissions?.[m.key]?.view
  );
  const pathByModule = Object.fromEntries(NAV_ITEMS.map((item) => [item.module, item.path]));

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white px-6 py-5">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {ROLE_META[userProfile.role]?.label ?? userProfile.role}
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span className="font-medium text-slate-700">{userProfile.orgName}</span>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span className="font-mono">{todayIso}</span>
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900">
            {userProfile.orgType === 'platform'
              ? 'Operations & Financial Command Dashboard'
              : userProfile.orgType === 'client'
              ? 'Client Commute & SLA Dashboard'
              : 'Fleet Partner Operations Dashboard'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <Can module="reports" action="view">
            <Link
              to="/reports"
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 transition-colors whitespace-nowrap"
            >
              <BarChart3 className="h-4 w-4" />
              Reports Centre
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Can>

          <Can module="users" action="view">
            <Link
              to="/users"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Users className="h-4 w-4" />
              Users
            </Link>
          </Can>

          {userProfile.orgType === 'platform' &&
            (userProfile.role === 'SUPER_ADMIN' || userProfile.role === 'ADMIN') && (
              <Link
                to="/settings?tab=demo"
                className="inline-flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2 text-sm font-medium text-teal-800 hover:bg-teal-100 transition-colors whitespace-nowrap"
              >
                <Database className="h-4 w-4" />
                Load Demo Data
              </Link>
            )}
        </div>
      </div>

      {/* Role-Specific Dashboard Body */}
      {loading && !bundle ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white p-5"
            >
              <div className="h-3 w-24 rounded bg-slate-200" />
              <div className="mt-4 h-7 w-20 rounded bg-slate-200" />
              <div className="mt-3 h-3 w-36 rounded bg-slate-100" />
            </div>
          ))}
        </div>
      ) : adminMetrics ? (
        <AdminDashboardView metrics={adminMetrics} />
      ) : vendorMetrics &&
        (userProfile.orgType === 'vendor' || userProfile.orgType === 'subvendor') ? (
        <VendorDashboardView metrics={vendorMetrics} orgType={userProfile.orgType} />
      ) : clientMetrics ? (
        <ClientDashboardView metrics={clientMetrics} />
      ) : null}

      {/* Collapsible Role & Permission Matrix Reference */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setShowPermissions((prev) => !prev)}
          className="flex w-full items-center justify-between px-6 py-4 text-left hover:bg-slate-50 transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-4 w-4 text-slate-500" />
            <div>
              <span className="font-display text-sm font-semibold text-slate-900">
                Access &amp; Permission Summary
              </span>
              <span className="ml-2 text-xs text-slate-500 tabular-nums">
                ({accessibleModules.length} of {APP_MODULES.length} modules enabled ·{' '}
                {userProfile.email})
              </span>
            </div>
          </div>
          {showPermissions ? (
            <ChevronUp className="h-4 w-4 text-slate-500" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-500" />
          )}
        </button>

        {showPermissions && (
          <div className="divide-y divide-slate-100 border-t border-slate-200">
            {APP_MODULES.map((mod) => {
              const perms = userProfile.permissions?.[mod.key];
              const hasView = userProfile.role === 'SUPER_ADMIN' || Boolean(perms?.view);
              const activeActions = PERMISSION_ACTIONS.filter(
                (a) => userProfile.role === 'SUPER_ADMIN' || Boolean(perms?.[a.key])
              );
              const routePath = pathByModule[mod.key] ?? '/';

              return (
                <div
                  key={mod.key}
                  className="flex flex-wrap items-center justify-between gap-4 px-6 py-3"
                >
                  <div className="min-w-[200px]">
                    {hasView ? (
                      <Link
                        to={routePath}
                        className="text-sm font-medium text-slate-900 hover:text-teal-600 transition-colors"
                      >
                        {mod.label}
                      </Link>
                    ) : (
                      <span className="text-sm font-medium text-slate-400">{mod.label}</span>
                    )}
                    <p className="text-xs text-slate-500">{mod.description}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    {activeActions.length === 0 ? (
                      <span className="text-slate-400">No access</span>
                    ) : (
                      activeActions.map((act, idx) => (
                        <span
                          key={act.key}
                          className="inline-flex items-center gap-1 text-slate-700"
                        >
                          {idx > 0 && (
                            <span className="text-slate-300 mr-1" aria-hidden="true">
                              ·
                            </span>
                          )}
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          {act.label}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
