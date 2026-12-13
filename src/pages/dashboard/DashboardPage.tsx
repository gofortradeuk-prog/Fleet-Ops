import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, Check, Lock, ShieldCheck, Users } from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { NAV_ITEMS } from '../../config/navigation';
import { APP_MODULES, PERMISSION_ACTIONS, ROLE_META } from '../../config/permissions';
import { useAuth } from '../../context/AuthContext';

export const DashboardPage: React.FC = () => {
  const { userProfile } = useAuth();
  if (!userProfile) return null;

  const accessibleModules = APP_MODULES.filter(
    (m) => userProfile.role === 'SUPER_ADMIN' || userProfile.permissions?.[m.key]?.view
  );

  const pathByModule = Object.fromEntries(NAV_ITEMS.map((item) => [item.module, item.path]));

  return (
    <div className="space-y-6">
      {/* Welcome & Workspace Scope Summary */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {ROLE_META[userProfile.role]?.label ?? userProfile.role}
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span className="capitalize">{userProfile.orgType} scope</span>
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900">
            Welcome back, {userProfile.name}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
            Signed in as <span className="font-mono text-slate-800">{userProfile.email}</span> under{' '}
            <span className="font-medium text-slate-900">{userProfile.orgName}</span>. Your sidebar and action controls reflect your assigned permission matrix.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Can module="sitesZones" action="view">
            <Link
              to="/sites-zones"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              Sites, Zones & Shifts
            </Link>
          </Can>
          <Can module="users" action="view">
            <Link
              to="/users"
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Users className="h-4 w-4" />
              Manage Users & Rights
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Can>
        </div>
      </div>

      {/* Role & Security Summary Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Building2 className="h-4 w-4 text-slate-400" />
            Linked Organisation
          </div>
          <p className="mt-2 font-display text-lg font-semibold text-slate-900 truncate">
            {userProfile.orgName}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 font-mono">
            {userProfile.orgType} · {userProfile.orgId}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <ShieldCheck className="h-4 w-4 text-slate-400" />
            Accessible Modules
          </div>
          <p className="mt-2 font-display text-lg font-semibold text-slate-900 tabular-nums">
            {accessibleModules.length} of {APP_MODULES.length}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Enforced in UI and Firestore Security Rules
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Lock className="h-4 w-4 text-slate-400" />
            Account Verification
          </div>
          <p className="mt-2 font-display text-lg font-semibold text-emerald-700">
            Active · Google SSO
          </p>
          <p className="mt-0.5 text-xs text-slate-500 font-mono truncate">
            UID: {userProfile.uid ?? 'Pending'}
          </p>
        </div>
      </div>

      {/* Effective Module Access Overview */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Your Effective Module Permissions
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Live breakdown of modules and actions enabled for your account.
          </p>
        </div>
        <div className="divide-y divide-slate-100">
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
                className="flex flex-wrap items-center justify-between gap-4 px-6 py-3.5"
              >
                <div className="min-w-[200px]">
                  {hasView ? (
                    <Link
                      to={routePath}
                      className="text-sm font-medium text-slate-900 hover:text-blue-600 transition-colors"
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
      </div>
    </div>
  );
};
