import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CarFront,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import {
  evaluateDriverCompliance,
  evaluateVehicleCompliance,
  getTodayIso,
} from '../../services/fleet.service';
import type { VendorRecord } from '../../types/auth';
import type { DriverRecord, VehicleRecord } from '../../types/fleet';
import type { VehicleTypeRecord } from '../../types/masters';
import type { VendorDocumentRecord } from '../../types/vendor';

interface FleetDashboardCardsProps {
  mode: 'vehicles' | 'drivers';
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  vendors: VendorRecord[];
  vehicleTypes: VehicleTypeRecord[];
  documents: VendorDocumentRecord[];
}

export const FleetDashboardCards: React.FC<FleetDashboardCardsProps> = ({
  mode,
  vehicles,
  drivers,
  vendors,
  vehicleTypes,
  documents,
}) => {
  const todayIso = getTodayIso();

  const stats = useMemo(() => {
    const activeVeh = vehicles.filter((v) => !v.isDeleted);
    const activeDrv = drivers.filter((d) => !d.isDeleted);

    if (mode === 'vehicles') {
      let activeCount = 0;
      let allocatableCount = 0;
      let nonCompliantCount = 0;
      let expiring30Count = 0;

      const byType = new Map<string, number>();
      const byVendor = new Map<string, number>();

      for (const v of activeVeh) {
        const evalRes = evaluateVehicleCompliance(v, documents, todayIso);
        if (v.status === 'Active') activeCount++;
        if (evalRes.allocatable) allocatableCount++;
        if (!evalRes.allocatable || evalRes.complianceStatus !== 'Compliant') {
          nonCompliantCount++;
        }
        if (evalRes.expiringSoonDocTypes.length > 0) expiring30Count++;

        byType.set(v.vehicleTypeId, (byType.get(v.vehicleTypeId) ?? 0) + 1);
        byVendor.set(v.ownerVendorId, (byVendor.get(v.ownerVendorId) ?? 0) + 1);
      }

      const typeRows = Array.from(byType.entries())
        .map(([vtId, count]) => ({
          id: vtId,
          label: vehicleTypes.find((t) => t.id === vtId)?.name ?? vtId,
          count,
        }))
        .sort((a, b) => b.count - a.count);

      const vendorRows = Array.from(byVendor.entries())
        .map(([vId, count]) => {
          const v = vendors.find((item) => item.id === vId);
          return {
            id: vId,
            label: v ? `${v.legalName} (${v.level === 'subvendor' ? 'Sub' : 'Vendor'})` : vId,
            count,
          };
        })
        .sort((a, b) => b.count - a.count);

      return {
        total: activeVeh.length,
        activeCount,
        allocatableCount,
        nonCompliantCount,
        expiring30Count,
        typeRows,
        vendorRows,
      };
    }

    // Drivers mode
    let activeCount = 0;
    let allocatableCount = 0;
    let nonCompliantCount = 0;
    let expiring30Count = 0;
    const byVendor = new Map<string, number>();

    for (const d of activeDrv) {
      const evalRes = evaluateDriverCompliance(d, documents, todayIso);
      if (d.status === 'Active') activeCount++;
      if (evalRes.allocatable) allocatableCount++;
      if (!evalRes.allocatable || evalRes.complianceStatus !== 'Compliant') {
        nonCompliantCount++;
      }
      if (evalRes.expiringSoonDocTypes.length > 0) expiring30Count++;
      byVendor.set(d.ownerVendorId, (byVendor.get(d.ownerVendorId) ?? 0) + 1);
    }

    const vendorRows = Array.from(byVendor.entries())
      .map(([vId, count]) => {
        const v = vendors.find((item) => item.id === vId);
        return {
          id: vId,
          label: v ? `${v.legalName} (${v.level === 'subvendor' ? 'Sub' : 'Vendor'})` : vId,
          count,
        };
      })
      .sort((a, b) => b.count - a.count);

    return {
      total: activeDrv.length,
      activeCount,
      allocatableCount,
      nonCompliantCount,
      expiring30Count,
      typeRows: [] as Array<{ id: string; label: string; count: number }>,
      vendorRows,
    };
  }, [mode, vehicles, drivers, vendors, vehicleTypes, documents, todayIso]);

  return (
    <div className="space-y-4">
      {/* 4 Primary Fleet KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              {mode === 'vehicles' ? 'Total Vehicles' : 'Total Drivers'}
            </span>
            <CarFront className="h-4 w-4 text-slate-400" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-slate-900 tabular-nums">
            {stats.total}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.allocatableCount} allocatable for roster
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Active</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {stats.activeCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.total > 0 ? Math.round((stats.activeCount / stats.total) * 100) : 0}% of total
            {mode === 'vehicles' ? ' fleet' : ' drivers'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Non-Compliant / Blocked</span>
            <ShieldAlert className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-rose-600 tabular-nums">
            {stats.nonCompliantCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Marked Not Allocatable automatically
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Expiring in 30 Days</span>
            <CalendarClock className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-amber-600 tabular-nums">
            {stats.expiring30Count}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {mode === 'vehicles'
              ? 'RC / Insurance / Fitness / PUC / Permit'
              : 'Licence / Police / Medical docs'}
          </p>
        </div>
      </div>

      {/* Breakdown by Vehicle Type & By Vendor */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          mode === 'vehicles' ? 'lg:grid-cols-2' : 'lg:grid-cols-1'
        }`}
      >
        {mode === 'vehicles' && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Fleet by Vehicle Type
              </h3>
              <span className="text-xs text-slate-400 tabular-nums">
                {stats.typeRows.length} types
              </span>
            </div>
            {stats.typeRows.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">No vehicles registered yet.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {stats.typeRows.map((row) => (
                  <div
                    key={row.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <span className="text-xs font-medium text-slate-700 truncate">
                      {row.label}
                    </span>
                    <span className="font-display text-sm font-bold text-slate-900 tabular-nums">
                      {row.count}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5 text-slate-400" />
              {mode === 'vehicles' ? 'Vehicles by Vendor / Sub-vendor' : 'Drivers by Vendor / Sub-vendor'}
            </h3>
            <span className="text-xs text-slate-400 tabular-nums">
              {stats.vendorRows.length} operators
            </span>
          </div>
          {stats.vendorRows.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">No records in current scope.</p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {stats.vendorRows.slice(0, 6).map((row) => (
                <div
                  key={row.id}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-medium text-slate-700 truncate" title={row.label}>
                    {row.label}
                  </span>
                  <span className="font-display text-sm font-bold text-slate-900 tabular-nums shrink-0">
                    {row.count}
                  </span>
                </div>
              ))}
            </div>
          )}
          {stats.nonCompliantCount > 0 && (
            <div className="mt-3 flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {stats.nonCompliantCount} {mode === 'vehicles' ? 'cab(s)' : 'driver(s)'} blocked from
                roster allocation until compliance issues are cleared.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
