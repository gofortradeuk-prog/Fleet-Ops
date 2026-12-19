import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Award,
  Download,
  Edit3,
  Eye,
  GitBranch,
  Plus,
  Search,
  ShieldCheck,
  Truck,
  UserPlus,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import {
  UserFormModal,
  type UserPortalPresetTarget,
} from '../../components/users/UserFormModal';
import { VendorDetailDrawer } from '../../components/vendors/VendorDetailDrawer';
import { VendorFormModal } from '../../components/vendors/VendorFormModal';
import { VendorTreeView } from '../../components/vendors/VendorTreeView';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { exportToExcel } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  computeVendorCompliance,
  computeVendorScorecards,
  listScopedClientsSitesZones,
  listScopedDocuments,
  listScopedVendors,
  normalizeVendorStatus,
} from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { SiteRecord, ZoneRecord } from '../../types/masters';
import type {
  VendorDocumentRecord,
  VendorLifecycleStatus,
  VendorScorecard,
} from '../../types/vendor';

interface VendorsPageProps {
  mode: 'vendors' | 'subvendors';
}

type ActiveTab = 'directory' | 'tree' | 'scorecard';
type SortField = 'legalName' | 'code' | 'status' | 'compliancePct' | 'overallRating';

export const VendorsPage: React.FC<VendorsPageProps> = ({ mode }) => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [documents, setDocuments] = useState<VendorDocumentRecord[]>([]);
  const [scorecards, setScorecards] = useState<Record<string, VendorScorecard>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('directory');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | VendorLifecycleStatus>('ALL');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [parentFilter, setParentFilter] = useState('ALL');
  const [sortField, setSortField] = useState<SortField>('legalName');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  // Modals & Drawer state
  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create');
  const [formLevel, setFormLevel] = useState<'vendor' | 'subvendor'>(
    mode === 'vendors' ? 'vendor' : 'subvendor'
  );
  const [editingVendor, setEditingVendor] = useState<VendorRecord | null>(null);
  const [defaultParentId, setDefaultParentId] = useState<string | null>(null);

  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null);

  const [portalModalOpen, setPortalModalOpen] = useState(false);
  const [portalPreset, setPortalPreset] = useState<UserPortalPresetTarget | null>(null);

  const moduleKey = mode === 'vendors' ? 'vendors' : 'subVendors';

  useEffect(() => {
    setActiveTab('directory');
    setPage(1);
    setSearch('');
    setStatusFilter('ALL');
    setClientFilter('ALL');
    setParentFilter('ALL');
  }, [mode]);

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const [vList, dList] = await Promise.all([
        listScopedVendors(userProfile),
        listScopedDocuments(userProfile),
      ]);
      const [{ clients: cList, sites: sList, zones: zList }, scMap] = await Promise.all([
        listScopedClientsSitesZones(userProfile, vList),
        computeVendorScorecards(userProfile, vList, dList),
      ]);
      setVendors(vList);
      setDocuments(dList);
      setClients(cList);
      setSites(sList);
      setZones(zList);
      setScorecards(scMap);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const primaryVendors = useMemo(
    () => vendors.filter((v) => v.level === 'vendor' && !v.isDeleted),
    [vendors]
  );

  const scopedRows = useMemo(() => {
    return vendors.filter((v) =>
      mode === 'vendors' ? v.level === 'vendor' : v.level === 'subvendor'
    );
  }, [vendors, mode]);

  const selectedVendor = useMemo(
    () => (selectedVendorId ? vendors.find((v) => v.id === selectedVendorId) ?? null : null),
    [vendors, selectedVendorId]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedRows
      .filter((v) => {
        const normStatus = normalizeVendorStatus(v.status);
        if (statusFilter !== 'ALL' && normStatus !== statusFilter) return false;
        if (clientFilter !== 'ALL' && !(v.clientIds || []).includes(clientFilter)) return false;
        if (mode === 'subvendors' && parentFilter !== 'ALL' && v.parentVendorId !== parentFilter) {
          return false;
        }
        if (q) {
          const hay = `${v.legalName} ${v.tradeName || ''} ${v.code} ${v.gst || ''} ${
            v.pan || ''
          } ${v.contactPerson || ''} ${v.email || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        let av: string | number = '';
        let bv: string | number = '';
        if (sortField === 'compliancePct') {
          av = scorecards[a.id]?.compliancePct ?? 0;
          bv = scorecards[b.id]?.compliancePct ?? 0;
        } else if (sortField === 'overallRating') {
          av = scorecards[a.id]?.overallRating ?? 0;
          bv = scorecards[b.id]?.overallRating ?? 0;
        } else if (sortField === 'status') {
          av = normalizeVendorStatus(a.status);
          bv = normalizeVendorStatus(b.status);
        } else {
          av = a[sortField] ?? '';
          bv = b[sortField] ?? '';
        }
        const cmp =
          typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : String(av).localeCompare(String(bv));
        return sortDir === 'asc' ? cmp : -cmp;
      });
  }, [
    scopedRows,
    search,
    statusFilter,
    clientFilter,
    parentFilter,
    mode,
    sortField,
    sortDir,
    scorecards,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortField(field);
      setSortDir(field === 'compliancePct' || field === 'overallRating' ? 'desc' : 'asc');
    }
  };

  const openCreateForm = (level: 'vendor' | 'subvendor', parentId?: string | null) => {
    setFormMode('create');
    setFormLevel(level);
    setEditingVendor(null);
    setDefaultParentId(parentId ?? null);
    setFormOpen(true);
  };

  const openEditForm = (v: VendorRecord) => {
    setFormMode('edit');
    setFormLevel(v.level);
    setEditingVendor(v);
    setDefaultParentId(v.parentVendorId ?? null);
    setFormOpen(true);
  };

  const openCreatePortalUser = (v: VendorRecord) => {
    if (!userProfile) return;
    let defaultRole: UserPortalPresetTarget['role'] =
      v.level === 'vendor' ? 'VENDOR_ADMIN' : 'SUB_VENDOR_ADMIN';
    if (userProfile.role === 'VENDOR_ADMIN' && v.level === 'vendor') {
      defaultRole = 'VENDOR_STAFF';
    } else if (userProfile.role === 'SUB_VENDOR_ADMIN') {
      defaultRole = 'SUB_VENDOR_STAFF';
    }

    setPortalPreset({
      role: defaultRole,
      orgType: v.level,
      orgId: v.id,
      orgName: `${v.legalName} (${v.code})`,
      parentVendorId: v.level === 'subvendor' ? v.parentVendorId ?? null : null,
    });
    setPortalModalOpen(true);
  };

  const handleExport = () => {
    exportToExcel(
      filtered.map((v) => {
        const sc = scorecards[v.id];
        const parentName = v.parentVendorId
          ? vendors.find((pv) => pv.id === v.parentVendorId)?.legalName ?? v.parentVendorId
          : '';
        return {
          'Legal Name': v.legalName,
          'Trade Name': v.tradeName || '',
          Code: v.code,
          Level: v.level === 'vendor' ? 'Vendor' : 'Sub-vendor',
          ...(mode === 'subvendors' ? { 'Parent Vendor': parentName } : {}),
          'Contact Person': v.contactPerson || '',
          Phone: v.phone || '',
          Email: v.email || '',
          GST: v.gst || '',
          PAN: v.pan || '',
          'TDS %': v.tdsApplicable === false ? 0 : v.tdsPct ?? 1,
          'GST %': v.gstApplicable === false ? 0 : v.gstPct ?? 5,
          'Payment Terms': v.paymentTerms || '30 Days',
          'Assigned Clients': (v.clientIds || [])
            .map((cid) => clients.find((c) => c.id === cid)?.code || cid)
            .join(', '),
          'Compliance %': sc?.compliancePct ?? 0,
          'Trip Count': sc?.tripCount ?? 0,
          'On-Time %': sc?.onTimePct ?? 'N/A',
          'Taxi Denials / Delays': sc?.taxiDenialsDelaysCount ?? 0,
          'Overall Rating': sc?.overallRating ?? 0,
          Status: normalizeVendorStatus(v.status),
        };
      }),
      mode === 'vendors' ? 'Vendors' : 'Sub-vendors',
      mode === 'vendors' ? 'fleetops_vendors' : 'fleetops_sub_vendors'
    );
    showToast({ variant: 'success', title: 'Excel export downloaded' });
  };

  const statusTextClass = (st: VendorLifecycleStatus) => {
    if (st === 'Active') return 'text-emerald-700';
    if (st === 'Pending Compliance') return 'text-amber-700';
    if (st === 'Suspended' || st === 'Blacklisted') return 'text-red-700';
    return 'text-slate-500';
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            {mode === 'vendors' ? 'Vendors & Network Tree' : 'Sub-vendors Network'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {mode === 'vendors'
              ? 'Onboard cab operators, verify statutory docs, assign client zones/sites, inspect hierarchy, and track SLA scorecards.'
              : 'Manage sub-contracted fleet partners linked to a primary vendor, compliance documents, and portal access rights.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Can module={moduleKey} action="export">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export Excel
            </button>
          </Can>
          <Can module={moduleKey} action="create">
            <button
              type="button"
              onClick={() => openCreateForm(mode === 'vendors' ? 'vendor' : 'subvendor')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              {mode === 'vendors' ? 'Onboard Vendor' : 'Add Sub-vendor'}
            </button>
          </Can>
        </div>
      </div>

      {/* View Switcher Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('directory')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            activeTab === 'directory'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Truck className="h-4 w-4" />
          Directory ({filtered.length})
        </button>

        {mode === 'vendors' && (
          <button
            type="button"
            onClick={() => setActiveTab('tree')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
              activeTab === 'tree'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <GitBranch className="h-4 w-4" />
            Client → Vendor → Sub-vendor Tree
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveTab('scorecard')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            activeTab === 'scorecard'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Award className="h-4 w-4" />
          Scorecard
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Filters (shown on Directory and Scorecard tabs) */}
      {activeTab !== 'tree' && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search legal name, trade name, code, GST, PAN, contact…"
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | VendorLifecycleStatus);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Pending Compliance">Pending Compliance</option>
            <option value="Active">Active</option>
            <option value="Suspended">Suspended</option>
            <option value="Blacklisted">Blacklisted</option>
          </select>

          <select
            value={clientFilter}
            onChange={(e) => {
              setClientFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
          >
            <option value="ALL">All Clients</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>

          {mode === 'subvendors' && (
            <select
              value={parentFilter}
              onChange={(e) => {
                setParentFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
            >
              <option value="ALL">All Parent Vendors</option>
              {primaryVendors.map((pv) => (
                <option key={pv.id} value={pv.id}>
                  {pv.legalName} ({pv.code})
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Main Content */}
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3 animate-pulse">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-11 rounded bg-slate-100" />
          ))}
        </div>
      ) : activeTab === 'tree' && mode === 'vendors' ? (
        <VendorTreeView
          clients={clients}
          vendors={vendors}
          documents={documents}
          scorecards={scorecards}
          onSelectVendor={(v) => setSelectedVendorId(v.id)}
          onAddSubVendor={(pv) => openCreateForm('subvendor', pv.id)}
          onCreatePortalUser={openCreatePortalUser}
        />
      ) : paginated.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-14 px-6 text-center">
          <Truck className="mx-auto h-8 w-8 text-slate-400" />
          <h3 className="mt-3 text-sm font-semibold text-slate-900">
            No {mode === 'vendors' ? 'vendors' : 'sub-vendors'} found
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            {mode === 'vendors'
              ? 'Onboard a cab operator with GST/PAN, bank details, compliance docs, and client allocations.'
              : 'Add a sub-vendor linked to an active primary vendor.'}
          </p>
        </div>
      ) : activeTab === 'directory' ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 pl-5 pr-3">
                    <button
                      type="button"
                      onClick={() => handleSort('legalName')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Operator <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => handleSort('code')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Code <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  {mode === 'subvendors' && <th className="px-3 py-3">Parent Vendor</th>}
                  <th className="px-3 py-3">Tax / Terms</th>
                  <th className="px-3 py-3">Clients &amp; Zones</th>
                  <th className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => handleSort('compliancePct')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Docs Compliance <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => handleSort('status')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Status <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {paginated.map((v) => {
                  const normStatus = normalizeVendorStatus(v.status);
                  const comp = computeVendorCompliance(v.id, documents);
                  const parentVendor = v.parentVendorId
                    ? vendors.find((pv) => pv.id === v.parentVendorId)
                    : null;
                  const subCount =
                    v.level === 'vendor'
                      ? vendors.filter((sub) => sub.parentVendorId === v.id && !sub.isDeleted)
                          .length
                      : 0;

                  return (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-5 pr-3">
                        <button
                          type="button"
                          onClick={() => setSelectedVendorId(v.id)}
                          className="text-left font-medium text-slate-900 hover:text-teal-700"
                        >
                          {v.legalName}
                        </button>
                        <div className="text-xs text-slate-500">
                          {v.contactPerson || v.tradeName || 'No contact person'}
                          {v.phone ? ` · ${v.phone}` : ''}
                        </div>
                      </td>

                      <td className="px-3 py-3 text-xs font-mono">
                        <div className="font-medium text-slate-900">{v.code}</div>
                        {mode === 'vendors' && (
                          <div className="font-sans text-slate-400 tabular-nums">
                            {subCount} sub-vendor(s)
                          </div>
                        )}
                      </td>

                      {mode === 'subvendors' && (
                        <td className="px-3 py-3 text-xs text-slate-700">
                          {parentVendor ? (
                            <div>
                              <div className="font-medium">{parentVendor.legalName}</div>
                              <div className="font-mono text-slate-400">{parentVendor.code}</div>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                      )}

                      <td className="px-3 py-3 text-xs text-slate-600">
                        <div className="font-mono">{v.gst || 'No GST'}</div>
                        <div className="text-slate-400">
                          {v.tdsApplicable === false ? 'No TDS' : `TDS ${v.tdsPct ?? 1}%`} ·{' '}
                          {v.paymentTerms || '30 Days'}
                        </div>
                      </td>

                      <td className="px-3 py-3 text-xs text-slate-700 tabular-nums">
                        <div>{(v.clientIds || []).length} client(s)</div>
                        <div className="text-slate-400">
                          {(v.zoneIds || []).length} zone(s) · {(v.siteIds || []).length} site(s)
                        </div>
                      </td>

                      <td className="px-3 py-3 text-xs tabular-nums">
                        <div
                          className={`inline-flex items-center gap-1 font-medium ${
                            comp.compliancePct === 100
                              ? 'text-emerald-700'
                              : comp.expiredCount > 0
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {comp.compliancePct}% ({comp.verifiedDocsCount}/{comp.requiredDocsCount})
                        </div>
                        <div className="text-[11px] text-slate-400">{comp.label}</div>
                      </td>

                      <td className="px-3 py-3 text-xs">
                        <span className={`font-semibold ${statusTextClass(normStatus)}`}>
                          {normStatus}
                        </span>
                      </td>

                      <td className="py-3 pl-3 pr-5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedVendorId(v.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Profile
                          </button>
                          <Can module={moduleKey} action="edit">
                            <button
                              type="button"
                              onClick={() => openEditForm(v)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                          </Can>
                          <Can module="users" action="create">
                            <button
                              type="button"
                              onClick={() => openCreatePortalUser(v)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              title="Create portal login user"
                            >
                              <UserPlus className="h-3.5 w-3.5" />
                              Portal User
                            </button>
                          </Can>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-5 py-3 text-xs text-slate-600">
            <span className="tabular-nums">
              Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)} of{' '}
              {filtered.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium disabled:opacity-40"
              >
                Previous
              </button>
              <span className="tabular-nums">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Scorecard Table View */
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 pl-5 pr-3">Operator</th>
                  <th className="px-3 py-3 text-right">Trips</th>
                  <th className="px-3 py-3 text-right">On-Time %</th>
                  <th className="px-3 py-3 text-right">Cancellations</th>
                  <th className="px-3 py-3 text-right">No-Shows</th>
                  <th className="px-3 py-3 text-right">Complaints</th>
                  <th className="px-3 py-3 text-right">Denials / Delays</th>
                  <th className="px-3 py-3 text-right">Fleet / Drivers</th>
                  <th className="px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('compliancePct')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Compliance % <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-3 pl-3 pr-5 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('overallRating')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Rating <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {paginated.map((v) => {
                  const sc = scorecards[v.id];
                  const denialCount = sc?.taxiDenialsDelaysCount ?? 0;
                  return (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-5 pr-3">
                        <button
                          type="button"
                          onClick={() => setSelectedVendorId(v.id)}
                          className="text-left font-medium text-slate-900 hover:text-teal-700"
                        >
                          {v.legalName}
                        </button>
                        <div className="text-xs font-mono text-slate-400">
                          {v.code} · {normalizeVendorStatus(v.status)}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-800">
                        {sc?.tripCount ?? 0}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-800">
                        {sc?.onTimePct !== null && sc?.onTimePct !== undefined
                          ? `${sc.onTimePct}%`
                          : '—'}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-800">
                        {sc?.cancellations ?? 0}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-800">
                        {sc?.noShows ?? 0}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-800">
                        {sc?.complaints ?? 0}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <span
                          className={
                            denialCount >= 3
                              ? 'inline-flex items-center px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-semibold text-xs'
                              : denialCount > 0
                              ? 'text-amber-700 font-semibold'
                              : 'text-slate-600'
                          }
                        >
                          {denialCount}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-xs text-slate-600">
                        {sc?.fleetCount ?? 0} veh · {sc?.driverCount ?? 0} drv
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums font-medium">
                        <span
                          className={
                            (sc?.compliancePct ?? 0) === 100
                              ? 'text-emerald-700'
                              : (sc?.compliancePct ?? 0) >= 60
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }
                        >
                          {sc?.compliancePct ?? 0}%
                        </span>
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right tabular-nums font-semibold text-slate-900">
                        {sc ? `${sc.overallRating.toFixed(1)} / 5.0` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Vendor / Sub-vendor Form Modal */}
      {userProfile && (
        <VendorFormModal
          isOpen={formOpen}
          mode={formMode}
          level={formLevel}
          currentUser={userProfile}
          editingVendor={editingVendor}
          defaultParentVendorId={defaultParentId}
          primaryVendors={primaryVendors}
          clients={clients}
          zones={zones}
          sites={sites}
          onSaved={async () => {
            await loadData();
          }}
          onClose={() => setFormOpen(false)}
        />
      )}

      {/* Profile, Documents & Scorecard Drawer */}
      {userProfile && (
        <VendorDetailDrawer
          vendor={selectedVendor}
          currentUser={userProfile}
          allVendors={vendors}
          clients={clients}
          zones={zones}
          sites={sites}
          documents={documents}
          scorecard={selectedVendor ? scorecards[selectedVendor.id] : undefined}
          onClose={() => setSelectedVendorId(null)}
          onEdit={(v) => openEditForm(v)}
          onCreatePortalUser={openCreatePortalUser}
          onAddSubVendor={
            userProfile.permissions.subVendors?.create
              ? (pv) => openCreateForm('subvendor', pv.id)
              : undefined
          }
          onRefresh={loadData}
        />
      )}

      {/* Portal User Creation Modal (Phase 1 Permission Matrix pre-linked to Vendor/Sub-vendor) */}
      {userProfile && (
        <UserFormModal
          isOpen={portalModalOpen}
          mode="create"
          currentUser={userProfile}
          editingUser={null}
          clients={clients}
          vendors={vendors}
          presetTarget={portalPreset}
          onOrgCreated={loadData}
          onSaved={loadData}
          onClose={() => {
            setPortalModalOpen(false);
            setPortalPreset(null);
          }}
        />
      )}
    </div>
  );
};
