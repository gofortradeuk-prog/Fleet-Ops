import React from 'react';
import { RotateCcw } from 'lucide-react';
import {
  APP_MODULES,
  PERMISSION_ACTIONS,
  getDefaultPermissionsForRole,
} from '../../config/permissions';
import type {
  AppModule,
  PermissionAction,
  PermissionsMatrix,
  UserRole,
} from '../../types/auth';

interface PermissionMatrixGridProps {
  value: PermissionsMatrix;
  role: UserRole;
  onChange: (next: PermissionsMatrix) => void;
  maxAllowed?: PermissionsMatrix | null;
  disabled?: boolean;
}

export const PermissionMatrixGrid: React.FC<PermissionMatrixGridProps> = ({
  value,
  role,
  onChange,
  maxAllowed,
  disabled = false,
}) => {
  const isActionDisabled = (mod: AppModule, action: PermissionAction): boolean => {
    if (disabled) return true;
    if (maxAllowed && !maxAllowed[mod]?.[action]) return true;
    return false;
  };

  const toggleCell = (mod: AppModule, action: PermissionAction) => {
    if (isActionDisabled(mod, action)) return;
    const current = Boolean(value[mod]?.[action]);
    const nextMod = { ...value[mod], [action]: !current };
    // Convenience: enabling any write/export action auto-enables view unless restricted
    if (!current && action !== 'view' && !isActionDisabled(mod, 'view')) {
      nextMod.view = true;
    }
    // Convenience: disabling view disables dependent actions
    if (current && action === 'view') {
      for (const act of PERMISSION_ACTIONS) {
        nextMod[act.key] = false;
      }
    }
    onChange({
      ...value,
      [mod]: nextMod,
    });
  };

  const toggleRow = (mod: AppModule) => {
    if (disabled) return;
    const enabledActions = PERMISSION_ACTIONS.filter(
      (a) => !isActionDisabled(mod, a.key)
    );
    if (enabledActions.length === 0) return;
    const allChecked = enabledActions.every((a) => value[mod]?.[a.key]);
    const nextMod = { ...value[mod] };
    for (const act of enabledActions) {
      nextMod[act.key] = !allChecked;
    }
    onChange({ ...value, [mod]: nextMod });
  };

  const toggleColumn = (action: PermissionAction) => {
    if (disabled) return;
    const editableModules = APP_MODULES.filter(
      (m) => !isActionDisabled(m.key, action)
    );
    if (editableModules.length === 0) return;
    const allChecked = editableModules.every((m) => value[m.key]?.[action]);
    const next: PermissionsMatrix = { ...value };
    for (const m of editableModules) {
      const nextMod = { ...next[m.key], [action]: !allChecked };
      if (!allChecked && action !== 'view' && !isActionDisabled(m.key, 'view')) {
        nextMod.view = true;
      }
      next[m.key] = nextMod;
    }
    onChange(next);
  };

  const handleResetDefaults = () => {
    if (disabled) return;
    const defaults = getDefaultPermissionsForRole(role);
    if (!maxAllowed) {
      onChange(defaults);
      return;
    }
    const clamped: PermissionsMatrix = { ...defaults };
    for (const mod of APP_MODULES) {
      for (const act of PERMISSION_ACTIONS) {
        clamped[mod.key] = {
          ...clamped[mod.key],
          [act.key]: Boolean(defaults[mod.key][act.key] && maxAllowed[mod.key]?.[act.key]),
        };
      }
    }
    onChange(clamped);
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 bg-slate-50/70">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">
            Module Permission Matrix
          </h4>
          <p className="text-xs text-slate-500">
            Override default role rights per module and action.
          </p>
        </div>
        {!disabled && (
          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Role Defaults
          </button>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
              <th className="py-2.5 pl-4 pr-3 min-w-[180px]">Module</th>
              {PERMISSION_ACTIONS.map((act) => (
                <th key={act.key} className="px-2.5 py-2.5 text-center w-20">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleColumn(act.key)}
                    className="inline-flex items-center justify-center rounded px-1.5 py-0.5 hover:bg-slate-200/70 disabled:hover:bg-transparent transition-colors"
                    title={`Toggle all ${act.label}`}
                  >
                    {act.label}
                  </button>
                </th>
              ))}
              <th className="py-2.5 pl-2 pr-4 text-right w-16">All</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {APP_MODULES.map((mod) => {
              const rowAll = PERMISSION_ACTIONS.every(
                (a) => value[mod.key]?.[a.key] || isActionDisabled(mod.key, a.key)
              );
              return (
                <tr key={mod.key} className="hover:bg-slate-50/60">
                  <td className="py-2 pl-4 pr-3">
                    <div className="font-medium text-slate-800">{mod.label}</div>
                    <div className="text-[11px] text-slate-400">{mod.description}</div>
                  </td>
                  {PERMISSION_ACTIONS.map((act) => {
                    const checked = Boolean(value[mod.key]?.[act.key]);
                    const cellDisabled = isActionDisabled(mod.key, act.key);
                    return (
                      <td key={act.key} className="px-2.5 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={cellDisabled}
                          onChange={() => toggleCell(mod.key, act.key)}
                          aria-label={`${mod.label} ${act.label}`}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                        />
                      </td>
                    );
                  })}
                  <td className="py-2 pl-2 pr-4 text-right">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => toggleRow(mod.key)}
                      className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"
                    >
                      {rowAll ? 'Clear' : 'All'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
