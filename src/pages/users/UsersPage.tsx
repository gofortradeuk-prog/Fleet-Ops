import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Edit3,
  Plus,
  Search,
  UserCheck,
  UserMinus,
  Users as UsersIcon,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { UserFormModal } from '../../components/users/UserFormModal';
import { ROLE_META } from '../../config/permissions';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  listScopedOrganisations,
  listScopedUsers,
  toggleUserStatus,
} from '../../services/users.service';
import type { ClientRecord, UserRecord, UserRole, VendorRecord } from '../../types/auth';

type SortField = 'name' | 'role' | 'orgName' | 'status';

export const UsersPage: React.FC = () => {
  const { userProfile, refreshProfile } = useAuth();
  const { showToast } = useToast();

  const [users, setUsers] = useState<UserRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'active' | 'inactive'>('ALL');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [editingUser, setEditingUser] = useState<UserRecord | null>(null);
  const [togglingEmail, setTogglingEmail] = useState<string | null>(null);
  const [pendingStatusTarget, setPendingStatusTarget] = useState<UserRecord | null>(null);

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const [userList, orgs] = await Promise.all([
        listScopedUsers(userProfile),
        listScopedOrganisations(userProfile),
      ]);
      setUsers(userList);
      setClients(orgs.clients);
      setVendors(orgs.vendors);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const reloadOrgsOnly = useCallback(async () => {
    if (!userProfile) return;
    const orgs = await listScopedOrganisations(userProfile);
    setClients(orgs.clients);
    setVendors(orgs.vendors);
  }, [userProfile]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const filteredUsers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return users
      .filter((u) => {
        if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
        if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
        if (q) {
          const hay = `${u.name} ${u.email} ${u.phone} ${u.orgName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const av = String(a[sortField] ?? '').toLowerCase();
        const bv = String(b[sortField] ?? '').toLowerCase();
        const cmp = av.localeCompare(bv);
        return sortDir === 'asc' ? cmp : -cmp;
      });
  }, [users, searchTerm, roleFilter, statusFilter, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const paginatedUsers = filteredUsers.slice((page - 1) * pageSize, page * pageSize);

  useEffect(() => {
    setPage(1);
  }, [searchTerm, roleFilter, statusFilter]);

  const openCreateModal = () => {
    setModalMode('create');
    setEditingUser(null);
    setModalOpen(true);
  };

  const openEditModal = (user: UserRecord) => {
    setModalMode('edit');
    setEditingUser(user);
    setModalOpen(true);
  };

  const handleToggleStatus = async (target: UserRecord) => {
    if (!userProfile?.uid) return;
    if (target.email === userProfile.email) {
      showToast({
        variant: 'warning',
        title: 'Cannot deactivate your own account',
      });
      return;
    }
    const nextStatus = target.status === 'active' ? 'inactive' : 'active';
    setTogglingEmail(target.email);
    try {
      await toggleUserStatus(userProfile.uid, target, nextStatus);
      showToast({
        variant: 'success',
        title:
          nextStatus === 'active'
            ? `${target.name} reactivated`
            : `${target.name} deactivated`,
      });
      await loadData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Status update failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setTogglingEmail(null);
    }
  };

  const canModifyRow = (target: UserRecord): boolean => {
    if (!userProfile) return false;
    if (userProfile.role === 'SUPER_ADMIN') return true;
    if (target.role === 'SUPER_ADMIN') return false;
    if (userProfile.role === 'VENDOR_ADMIN') {
      return (
        target.role === 'VENDOR_STAFF' ||
        target.role === 'SUB_VENDOR_ADMIN' ||
        target.role === 'SUB_VENDOR_STAFF'
      );
    }
    if (userProfile.role === 'SUB_VENDOR_ADMIN') {
      return target.role === 'SUB_VENDOR_STAFF';
    }
    return userProfile.orgType === 'platform';
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Users & Access Control
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Invite Google accounts, link them to clients or vendors, and customize module permissions.
          </p>
        </div>

        <Can module="users" action="create">
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Invite User
          </button>
        </Can>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by name, Gmail, phone, or organisation…"
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-500 focus:outline-none"
            aria-label="Filter by role"
          >
            <option value="ALL">All Roles</option>
            {(Object.keys(ROLE_META) as UserRole[]).map((roleKey) => (
              <option key={roleKey} value={roleKey}>
                {ROLE_META[roleKey].label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['ALL', 'active', 'inactive'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === status
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {status === 'ALL' ? 'All' : status === 'active' ? 'Active' : 'Inactive'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Error state */}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p className="font-medium">{error}</p>
        </div>
      )}

      {/* Table Card */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="divide-y divide-slate-100 p-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between py-3.5 animate-pulse">
                <div className="space-y-2">
                  <div className="h-4 w-44 rounded bg-slate-200" />
                  <div className="h-3 w-64 rounded bg-slate-100" />
                </div>
                <div className="h-6 w-24 rounded bg-slate-100" />
              </div>
            ))}
          </div>
        ) : paginatedUsers.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
              <UsersIcon className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-slate-900">
              No users match your filters
            </h3>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              Invite a team member, client viewer, vendor admin, or sub-vendor staff member using their Google email.
            </p>
            <Can module="users" action="create">
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Invite First User
              </button>
            </Can>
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
                        User
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => handleSort('role')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Role
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => handleSort('orgName')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Organisation
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">Auth Link</th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => handleSort('status')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Status
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {paginatedUsers.map((u) => {
                    const editable = canModifyRow(u);
                    return (
                      <tr key={u.email} className="hover:bg-slate-50/70">
                        <td className="py-3 pl-5 pr-3">
                          <div className="font-medium text-slate-900">{u.name}</div>
                          <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                            <span className="font-mono">{u.email}</span>
                            {u.phone && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">{u.phone}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs font-medium text-slate-700">
                          {ROLE_META[u.role]?.label ?? u.role}
                        </td>
                        <td className="px-3 py-3">
                          <div className="text-xs font-medium text-slate-800">{u.orgName}</div>
                          <div className="text-[11px] text-slate-400 capitalize">{u.orgType}</div>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          {u.uid ? (
                            <span className="text-emerald-700 font-medium">
                              Verified UID
                            </span>
                          ) : (
                            <span className="text-amber-700 font-medium">
                              Pending first login
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs">
                          {u.status === 'active' ? (
                            <span className="font-medium text-emerald-700">Active</span>
                          ) : (
                            <span className="font-medium text-slate-500">Inactive</span>
                          )}
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {editable && (
                              <Can module="users" action="edit">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(u)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                  Edit
                                </button>
                              </Can>
                            )}
                            {editable && u.email !== userProfile?.email && (
                              <Can module="users" action="delete">
                                <button
                                  type="button"
                                  disabled={togglingEmail === u.email}
                                  onClick={() => setPendingStatusTarget(u)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  {u.status === 'active' ? (
                                    <>
                                      <UserMinus className="h-3.5 w-3.5 text-red-600" />
                                      Deactivate
                                    </>
                                  ) : (
                                    <>
                                      <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                                      Activate
                                    </>
                                  )}
                                </button>
                              </Can>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-5 py-3 text-xs text-slate-600">
              <span className="tabular-nums">
                Showing {(page - 1) * pageSize + 1}–
                {Math.min(page * pageSize, filteredUsers.length)} of {filteredUsers.length} users
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="tabular-nums font-medium">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {userProfile && (
        <UserFormModal
          isOpen={modalOpen}
          mode={modalMode}
          currentUser={userProfile}
          editingUser={editingUser}
          clients={clients}
          vendors={vendors}
          onOrgCreated={reloadOrgsOnly}
          onSaved={async () => {
            await loadData();
            if (editingUser?.email === userProfile.email) {
              await refreshProfile();
            }
          }}
          onClose={() => setModalOpen(false)}
        />
      )}

      <ConfirmDialog
        open={Boolean(pendingStatusTarget)}
        title={
          pendingStatusTarget?.status === 'active'
            ? `Deactivate ${pendingStatusTarget?.name}?`
            : `Activate ${pendingStatusTarget?.name}?`
        }
        description={
          pendingStatusTarget?.status === 'active'
            ? 'The user will immediately lose portal access until reactivated.'
            : 'The user will regain portal access with their assigned role permissions.'
        }
        confirmLabel={pendingStatusTarget?.status === 'active' ? 'Deactivate' : 'Activate'}
        variant={pendingStatusTarget?.status === 'active' ? 'danger' : 'primary'}
        loading={Boolean(togglingEmail)}
        onCancel={() => setPendingStatusTarget(null)}
        onConfirm={async () => {
          if (!pendingStatusTarget) return;
          const target = pendingStatusTarget;
          setPendingStatusTarget(null);
          await handleToggleStatus(target);
        }}
      />
    </div>
  );
};
