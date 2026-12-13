import React from 'react';
import { Layers } from 'lucide-react';
import { APP_MODULES } from '../config/permissions';
import { useModulePermissions } from '../hooks/usePermission';
import type { AppModule } from '../types/auth';

interface PlaceholderModulePageProps {
  module: AppModule;
}

export const PlaceholderModulePage: React.FC<PlaceholderModulePageProps> = ({ module }) => {
  const meta = APP_MODULES.find((m) => m.key === module);
  const perms = useModulePermissions(module);

  const enabledActions = (Object.keys(perms) as (keyof typeof perms)[])
    .filter((k) => perms[k])
    .join(' · ');

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-8">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
          <Layers className="h-5 w-5" />
        </div>
        <div>
          <p className="text-xs font-medium text-blue-600">Access verified</p>
          <h1 className="mt-1 font-display text-xl font-bold text-slate-900">
            {meta?.label ?? module}
          </h1>
          <p className="mt-1 text-sm text-slate-600">{meta?.description}</p>
          <p className="mt-4 text-xs text-slate-500">
            Enabled actions for your account:{' '}
            <span className="font-medium text-slate-800">{enabledActions || 'view'}</span>
          </p>
          <p className="mt-2 text-xs text-slate-400">
            This module&apos;s workflows and tables will be added in the upcoming build phase.
          </p>
        </div>
      </div>
    </div>
  );
};
