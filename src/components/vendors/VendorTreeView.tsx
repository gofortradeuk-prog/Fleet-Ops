import React, { useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Truck,
  UserPlus,
} from 'lucide-react';
import { Can } from '../auth/Can';
import { computeVendorCompliance, normalizeVendorStatus } from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { VendorDocumentRecord, VendorScorecard } from '../../types/vendor';

interface VendorTreeViewProps {
  clients: ClientRecord[];
  vendors: VendorRecord[];
  documents: VendorDocumentRecord[];
  scorecards: Record<string, VendorScorecard>;
  onSelectVendor: (vendor: VendorRecord) => void;
  onAddSubVendor: (parentVendor: VendorRecord) => void;
  onCreatePortalUser: (vendor: VendorRecord) => void;
}

export const VendorTreeView: React.FC<VendorTreeViewProps> = ({
  clients,
  vendors,
  documents,
  scorecards,
  onSelectVendor,
  onAddSubVendor,
  onCreatePortalUser,
}) => {
  const [collapsedClients, setCollapsedClients] = useState<Record<string, boolean>>({});
  const [collapsedVendors, setCollapsedVendors] = useState<Record<string, boolean>>({});

  const primaryVendors = vendors.filter((v) => v.level === 'vendor' && !v.isDeleted);
  const subVendors = vendors.filter((v) => v.level === 'subvendor' && !v.isDeleted);
  const unassignedVendors = primaryVendors.filter(
    (v) => !v.clientIds || v.clientIds.length === 0
  );

  const toggleClient = (id: string) =>
    setCollapsedClients((prev) => ({ ...prev, [id]: !prev[id] }));

  const toggleVendor = (key: string) =>
    setCollapsedVendors((prev) => ({ ...prev, [key]: !prev[key] }));

  const renderVendorBranch = (vendor: VendorRecord, branchKey: string, clientId?: string) => {
    const children = subVendors.filter((sub) => {
      if (sub.parentVendorId !== vendor.id) return false;
      if (clientId && sub.clientIds && sub.clientIds.length > 0) {
        return sub.clientIds.includes(clientId);
      }
      return true;
    });
    const isCollapsed = Boolean(collapsedVendors[branchKey]);
    const compliance = computeVendorCompliance(vendor.id, documents);
    const sc = scorecards[vendor.id];
    const childFleetTotal = children.reduce(
      (sum, sub) => sum + (scorecards[sub.id]?.fleetCount ?? 0),
      0
    );
    const totalFleet = (sc?.fleetCount ?? 0) + childFleetTotal;

    return (
      <div key={branchKey} className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => toggleVendor(branchKey)}
              className="rounded p-1 text-slate-500 hover:bg-slate-100"
              aria-label="Toggle sub-vendors"
            >
              {isCollapsed ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>
            <Truck className="h-4 w-4 text-blue-600" />
            <div>
              <button
                type="button"
                onClick={() => onSelectVendor(vendor)}
                className="text-left text-sm font-semibold text-slate-900 hover:text-blue-700"
              >
                {vendor.legalName}
              </button>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                <span className="font-mono">{vendor.code}</span>
                <span>{normalizeVendorStatus(vendor.status)}</span>
                <span className="tabular-nums">{totalFleet} fleet</span>
                <span className="tabular-nums">{sc?.driverCount ?? 0} drivers</span>
                <span className="tabular-nums">{children.length} sub-vendor(s)</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 text-xs font-medium tabular-nums ${
                compliance.compliancePct === 100
                  ? 'text-emerald-700'
                  : compliance.expiredCount > 0
                  ? 'text-red-700'
                  : 'text-amber-700'
              }`}
            >
              {compliance.compliancePct === 100 ? (
                <ShieldCheck className="h-3.5 w-3.5" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" />
              )}
              {compliance.label} ({compliance.verifiedDocsCount}/{compliance.requiredDocsCount})
            </span>

            <Can module="subVendors" action="create">
              <button
                type="button"
                onClick={() => onAddSubVendor(vendor)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3 w-3" />
                Sub-vendor
              </button>
            </Can>
            <Can module="users" action="create">
              <button
                type="button"
                onClick={() => onCreatePortalUser(vendor)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <UserPlus className="h-3 w-3" />
                Portal User
              </button>
            </Can>
          </div>
        </div>

        {!isCollapsed && (
          <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 pl-11 space-y-2">
            {children.length === 0 ? (
              <div className="text-xs text-slate-400">No sub-vendors linked under this vendor.</div>
            ) : (
              children.map((sub) => {
                const subComp = computeVendorCompliance(sub.id, documents);
                const subSc = scorecards[sub.id];
                return (
                  <div
                    key={sub.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <GitBranch className="h-3.5 w-3.5 text-slate-400" />
                      <div>
                        <button
                          type="button"
                          onClick={() => onSelectVendor(sub)}
                          className="text-xs font-semibold text-slate-900 hover:text-blue-700"
                        >
                          {sub.legalName}
                        </button>
                        <div className="flex items-center gap-2.5 text-[11px] text-slate-500">
                          <span className="font-mono">{sub.code}</span>
                          <span>{normalizeVendorStatus(sub.status)}</span>
                          <span className="tabular-nums">{subSc?.fleetCount ?? 0} fleet</span>
                          <span className="tabular-nums">{subSc?.driverCount ?? 0} drivers</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[11px] font-medium tabular-nums ${
                          subComp.compliancePct === 100
                            ? 'text-emerald-700'
                            : subComp.expiredCount > 0
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {subComp.label} ({subComp.verifiedDocsCount}/{subComp.requiredDocsCount})
                      </span>
                      <Can module="users" action="create">
                        <button
                          type="button"
                          onClick={() => onCreatePortalUser(sub)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <UserPlus className="h-3 w-3" />
                          Portal User
                        </button>
                      </Can>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    );
  };

  if (clients.length === 0 && primaryVendors.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <GitBranch className="mx-auto h-8 w-8 text-slate-400" />
        <h3 className="mt-3 text-sm font-semibold text-slate-900">No hierarchy records yet</h3>
        <p className="mt-1 text-xs text-slate-500">
          Onboard a vendor and assign them to clients to inspect the Client → Vendor → Sub-vendor
          tree.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {clients.map((client) => {
        const clientVendors = primaryVendors.filter((v) => v.clientIds?.includes(client.id));
        const isCollapsed = Boolean(collapsedClients[client.id]);
        return (
          <div key={client.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => toggleClient(client.id)}
              className="flex w-full items-center justify-between bg-slate-50 px-5 py-3.5 text-left hover:bg-slate-100/70"
            >
              <div className="flex items-center gap-2.5">
                {isCollapsed ? (
                  <ChevronRight className="h-4 w-4 text-slate-500" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-500" />
                )}
                <Building2 className="h-4 w-4 text-slate-700" />
                <span className="font-display text-sm font-semibold text-slate-900">
                  {client.name}
                </span>
                <span className="text-xs font-mono text-slate-500">{client.code}</span>
              </div>
              <span className="text-xs font-medium text-slate-600 tabular-nums">
                {clientVendors.length} vendor(s)
              </span>
            </button>

            {!isCollapsed && (
              <div className="p-4 space-y-3 bg-slate-50/30">
                {clientVendors.length === 0 ? (
                  <div className="text-xs text-slate-400 px-2">
                    No vendors assigned to {client.name} yet.
                  </div>
                ) : (
                  clientVendors.map((v) => renderVendorBranch(v, `${client.id}_${v.id}`, client.id))
                )}
              </div>
            )}
          </div>
        );
      })}

      {unassignedVendors.length > 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white overflow-hidden">
          <div className="bg-slate-50 px-5 py-3 text-xs font-semibold uppercase tracking-wider text-slate-600">
            Unassigned Operators (No Client Linked Yet · {unassignedVendors.length})
          </div>
          <div className="p-4 space-y-3">
            {unassignedVendors.map((v) => renderVendorBranch(v, `unassigned_${v.id}`))}
          </div>
        </div>
      )}
    </div>
  );
};
