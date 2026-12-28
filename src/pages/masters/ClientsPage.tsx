import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Building2,
  Download,
  Edit3,
  Plus,
  Power,
  Search,
  Upload,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { ClientFormModal } from '../../components/masters/ClientFormModal';
import { ExcelUploadModal } from '../../components/ui/ExcelUploadModal';
import { useAuth } from '../../context/AuthContext';
import { useDefaultLocation } from '../../context/LocationContext';
import { useToast } from '../../context/ToastContext';
import { exportToExcel } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  bulkImportClients,
  listClients,
  toggleClientStatus,
} from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';

type SortField = 'name' | 'code' | 'paymentTermsDays' | 'status';

export const ClientsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { location: defaultLocation } = useDefaultLocation();
  const { showToast } = useToast();

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'active' | 'inactive'>('ALL');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pendingStatusClient, setPendingStatusClient] = useState<ClientRecord | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const loadClients = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const data = await listClients(userProfile);
      setClients(data);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients
      .filter((c) => {
        if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
        if (q) {
          const hay = `${c.name} ${c.code} ${c.gst || ''} ${c.address || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const av = a[sortField] ?? '';
        const bv = b[sortField] ?? '';
        const cmp =
          typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : String(av).localeCompare(String(bv));
        return sortDir === 'asc' ? cmp : -cmp;
      });
  }, [clients, search, statusFilter, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const handleExport = () => {
    exportToExcel(
      filtered.map((c) => ({
        Name: c.name,
        Code: c.code,
        GST: c.gst || '',
        PAN: c.pan || '',
        'Billing Cycle': c.billingCycle || 'Monthly',
        'Payment Terms (Days)': c.paymentTermsDays ?? 30,
        'Invoice Prefix': c.invoicePrefix || '',
        Address: c.address || '',
        Status: c.status,
      })),
      'Clients',
      'fleetops_clients'
    );
  };

  const handleToggleStatus = async (c: ClientRecord) => {
    if (!userProfile?.uid) return;
    const next = c.status === 'active' ? 'inactive' : 'active';
    try {
      await toggleClientStatus(userProfile.uid, c, next);
      showToast({
        variant: 'success',
        title: `${c.name} marked ${next}`,
      });
      await loadClients();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Status update failed',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Clients Master
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Corporate clients, GST/PAN billing profiles, payment terms, and invoice prefixes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Can module="clients" action="export">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export Excel
            </button>
          </Can>
          <Can module="clients" action="create">
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" />
              Bulk Upload
            </button>
            <button
              type="button"
              onClick={() => {
                setModalMode('create');
                setEditingClient(null);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              Add Client
            </button>
          </Can>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search client name, code, GST, or address…"
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(['ALL', 'active', 'inactive'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {st === 'ALL' ? 'All' : st === 'active' ? 'Active' : 'Inactive'}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-10 rounded bg-slate-100" />
            ))}
          </div>
        ) : paginated.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 px-6 text-center">
            <Building2 className="h-8 w-8 text-slate-400" />
            <h3 className="mt-3 text-sm font-semibold text-slate-900">No clients found</h3>
            <p className="mt-1 text-xs text-slate-500">
              Add a corporate client manually or upload an Excel roster of client accounts.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-3 pl-5 pr-3">
                      <button
                        type="button"
                        onClick={() => handleSort('name')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Client <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => handleSort('code')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Code / Prefix <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">GST / PAN</th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => handleSort('paymentTermsDays')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Billing <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">Contacts</th>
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
                  {paginated.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-5 pr-3">
                        <div className="flex items-center gap-3">
                          {c.logoUrl ? (
                            <img
                              src={c.logoUrl}
                              alt={c.name}
                              referrerPolicy="no-referrer"
                              className="h-8 w-8 rounded-md border border-slate-200 object-contain bg-white"
                            />
                          ) : (
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-slate-100 text-xs font-semibold text-slate-700">
                              {c.code.slice(0, 2)}
                            </div>
                          )}
                          <div>
                            <div className="font-medium text-slate-900">{c.name}</div>
                            <div className="text-xs text-slate-500 max-w-[240px] truncate">
                              {c.address || 'No address'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-xs font-mono">
                        <div className="font-medium text-slate-900">{c.code}</div>
                        <div className="text-slate-400">INV: {c.invoicePrefix || c.code}</div>
                      </td>
                      <td className="px-3 py-3 text-xs font-mono text-slate-600">
                        <div>{c.gst || '—'}</div>
                        <div className="text-slate-400">{c.pan || '—'}</div>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-700 tabular-nums">
                        <div>{c.billingCycle || 'Monthly'}</div>
                        <div className="text-slate-500">{c.paymentTermsDays ?? 30} days</div>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600 tabular-nums">
                        {c.contactPersons && c.contactPersons.length > 0 ? (
                          <div>
                            <div className="font-medium text-slate-800">
                              {c.contactPersons[0].name}
                            </div>
                            <div className="text-slate-400">
                              {c.contactPersons.length} contact(s)
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs">
                        <span
                          className={`font-medium ${
                            c.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {c.status === 'active' ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Can module="clients" action="edit">
                            <button
                              type="button"
                              onClick={() => {
                                setModalMode('edit');
                                setEditingClient(c);
                                setModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                          </Can>
                          <Can module="clients" action="delete">
                            <button
                              type="button"
                              onClick={() => setPendingStatusClient(c)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Power className="h-3.5 w-3.5" />
                              {c.status === 'active' ? 'Deactivate' : 'Activate'}
                            </button>
                          </Can>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-5 py-3 text-xs text-slate-600">
              <span className="tabular-nums">
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)}{' '}
                of {filtered.length}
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
          </>
        )}
      </div>

      {userProfile?.uid && (
        <>
          <ClientFormModal
            isOpen={modalOpen}
            mode={modalMode}
            actorUid={userProfile.uid}
            editingClient={editingClient}
            onSaved={loadClients}
            onClose={() => setModalOpen(false)}
          />
          <ExcelUploadModal
            isOpen={uploadOpen}
            title="Bulk Import Clients"
            description="Upload an Excel sheet of corporate client accounts."
            templateHeaders={[
              'Client Name',
              'Code',
              'GST',
              'PAN',
              'Billing Address',
              'Billing Cycle',
              'Payment Terms Days',
              'Invoice Prefix',
              'Contact Name',
              'Contact Email',
              'Contact Phone',
            ]}
            templateSampleRows={[
              {
                'Client Name': 'Global FinServ Ltd',
                Code: 'GLOFIN',
                GST: `${defaultLocation.gstStateCode}AABCG1234E1Z2`,
                PAN: 'AABCG1234E',
                'Billing Address': `${defaultLocation.sampleLocalities[0]}, ${defaultLocation.label} ${defaultLocation.samplePincodes[0]} (SAMPLE ONLY)`,
                'Billing Cycle': 'Monthly',
                'Payment Terms Days': 30,
                'Invoice Prefix': 'GFS',
                'Contact Name': 'Priya Nair',
                'Contact Email': 'admin@globalfin.example.com',
                'Contact Phone': '+91 98110 99887',
              },
            ]}
            templateFilename="fleetops_clients_template"
            onImport={async (rows) => {
              const res = await bulkImportClients(userProfile.uid!, rows);
              showToast({
                variant: 'success',
                title: `Imported ${res.imported} clients`,
                description:
                  res.skipped > 0 ? `${res.skipped} invalid rows skipped.` : undefined,
              });
              await loadClients();
              return { summary: `${res.imported} imported` };
            }}
            onClose={() => setUploadOpen(false)}
          />
        </>
      )}

      <ConfirmDialog
        open={Boolean(pendingStatusClient)}
        title={
          pendingStatusClient?.status === 'active'
            ? `Deactivate client ${pendingStatusClient?.name}?`
            : `Activate client ${pendingStatusClient?.name}?`
        }
        description={
          pendingStatusClient?.status === 'active'
            ? 'Deactivated clients are hidden from new roster generation and trip allocation.'
            : 'Re-enables this client for active rostering and billing.'
        }
        confirmLabel={pendingStatusClient?.status === 'active' ? 'Deactivate' : 'Activate'}
        variant={pendingStatusClient?.status === 'active' ? 'danger' : 'primary'}
        loading={togglingStatus}
        onCancel={() => setPendingStatusClient(null)}
        onConfirm={async () => {
          if (!pendingStatusClient) return;
          const target = pendingStatusClient;
          setTogglingStatus(true);
          try {
            await handleToggleStatus(target);
            setPendingStatusClient(null);
          } finally {
            setTogglingStatus(false);
          }
        }}
      />
    </div>
  );
};
