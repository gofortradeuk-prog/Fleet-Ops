import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Clock,
  Download,
  Edit3,
  Lock,
  MapPin,
  Plus,
  Power,
  Search,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { EmployeeBulkImportModal } from '../../components/employees/EmployeeBulkImportModal';
import { EmployeeFormModal } from '../../components/employees/EmployeeFormModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { exportToExcel } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  bulkChangeEmployeeShift,
  bulkDeactivateEmployees,
  isPhoneMaskedForUser,
  listAssignedTripEmployeeIdsForVendor,
  listScopedEmployees,
  listScopedShiftsForEmployees,
  maskPhoneNumber,
  toggleEmployeeStatus,
  upsertEmployee,
} from '../../services/employees.service';
import { listClients, listSites, listZones } from '../../services/masters.service';
import { listScopedClientsSitesZones, listScopedVendors } from '../../services/vendors.service';
import type { ClientRecord } from '../../types/auth';
import type { EmployeeGender, EmployeeInput, EmployeeRecord, EmployeeStatus } from '../../types/employee';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../../types/masters';

type SortField = 'name' | 'employeeId' | 'status';

export const EmployeesPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const canEdit = usePermission('employees', 'edit');
  const canDelete = usePermission('employees', 'delete');

  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [assignedTripEmployeeIds, setAssignedTripEmployeeIds] = useState<Set<string> | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [zoneFilter, setZoneFilter] = useState('ALL');
  const [shiftFilter, setShiftFilter] = useState('ALL');
  const [genderFilter, setGenderFilter] = useState<'ALL' | EmployeeGender>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | EmployeeStatus>('ALL');

  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  // Selection & Modals
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create');
  const [editingEmployee, setEditingEmployee] = useState<EmployeeRecord | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [pendingStatusEmployee, setPendingStatusEmployee] = useState<EmployeeRecord | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const [bulkShiftOpen, setBulkShiftOpen] = useState(false);
  const [bulkShiftTargetId, setBulkShiftTargetId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmDeactivateOpen, setConfirmDeactivateOpen] = useState(false);

  const isVendorScoped =
    userProfile?.orgType === 'vendor' || userProfile?.orgType === 'subvendor';
  const lockedClientId =
    userProfile?.orgType === 'client' ? userProfile.orgId : undefined;

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      let loadedClients: ClientRecord[] = [];
      let loadedSites: SiteRecord[] = [];
      let loadedZones: ZoneRecord[] = [];
      let vendorClientIds: string[] | undefined;

      if (userProfile.orgType === 'vendor' || userProfile.orgType === 'subvendor') {
        const vendors = await listScopedVendors(userProfile);
        const scoped = await listScopedClientsSitesZones(userProfile, vendors);
        loadedClients = scoped.clients;
        loadedSites = scoped.sites;
        loadedZones = scoped.zones;
        vendorClientIds = loadedClients.map((c) => c.id);
      } else {
        const [c, s, z] = await Promise.all([
          listClients(userProfile),
          listSites(userProfile),
          listZones(userProfile),
        ]);
        loadedClients = c;
        loadedSites = s;
        loadedZones = z;
      }

      const [loadedShifts, loadedEmployees, tripEmpSet] = await Promise.all([
        listScopedShiftsForEmployees(userProfile, vendorClientIds),
        listScopedEmployees(userProfile, vendorClientIds),
        listAssignedTripEmployeeIdsForVendor(userProfile),
      ]);

      setClients(loadedClients);
      setSites(loadedSites);
      setZones(loadedZones);
      setShifts(loadedShifts);
      setEmployees(loadedEmployees);
      setAssignedTripEmployeeIds(tripEmpSet);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Lookup maps
  const clientsById = useMemo(() => {
    const dict: Record<string, ClientRecord> = {};
    for (const c of clients) dict[c.id] = c;
    return dict;
  }, [clients]);

  const sitesById = useMemo(() => {
    const dict: Record<string, SiteRecord> = {};
    for (const s of sites) dict[s.id] = s;
    return dict;
  }, [sites]);

  const zonesById = useMemo(() => {
    const dict: Record<string, ZoneRecord> = {};
    for (const z of zones) dict[z.id] = z;
    return dict;
  }, [zones]);

  const shiftsById = useMemo(() => {
    const dict: Record<string, ShiftRecord> = {};
    for (const sh of shifts) dict[sh.id] = sh;
    return dict;
  }, [shifts]);

  const availableSites = useMemo(
    () => (clientFilter === 'ALL' ? sites : sites.filter((s) => s.clientId === clientFilter)),
    [sites, clientFilter]
  );

  const availableZones = useMemo(
    () => (clientFilter === 'ALL' ? zones : zones.filter((z) => z.clientId === clientFilter)),
    [zones, clientFilter]
  );

  const availableShifts = useMemo(
    () => (clientFilter === 'ALL' ? shifts : shifts.filter((sh) => sh.clientId === clientFilter)),
    [shifts, clientFilter]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees
      .filter((emp) => {
        if (clientFilter !== 'ALL' && emp.clientId !== clientFilter) return false;
        if (siteFilter !== 'ALL' && emp.siteId !== siteFilter) return false;
        if (zoneFilter === 'ZONE_MISSING') {
          if (emp.zoneId) return false;
        } else if (zoneFilter !== 'ALL' && emp.zoneId !== zoneFilter) {
          return false;
        }
        if (shiftFilter !== 'ALL' && emp.defaultShiftId !== shiftFilter) return false;
        if (genderFilter !== 'ALL' && emp.gender !== genderFilter) return false;
        if (statusFilter !== 'ALL' && emp.status !== statusFilter) return false;
        if (q) {
          const masked =
            userProfile &&
            isPhoneMaskedForUser(userProfile, emp, assignedTripEmployeeIds);
          const phoneSearch = masked ? '' : emp.phone;
          const hay = `${emp.employeeId} ${emp.name} ${phoneSearch} ${emp.email || ''} ${
            emp.department || ''
          } ${emp.homeAddress} ${emp.pickupPoint || ''} ${emp.pincode || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const av = a[sortField] ?? '';
        const bv = b[sortField] ?? '';
        const cmp = String(av).localeCompare(String(bv));
        return sortDir === 'asc' ? cmp : -cmp;
      });
  }, [
    employees,
    clientFilter,
    siteFilter,
    zoneFilter,
    shiftFilter,
    genderFilter,
    statusFilter,
    search,
    sortField,
    sortDir,
    userProfile,
    assignedTripEmployeeIds,
  ]);

  useEffect(() => {
    setPage(1);
  }, [clientFilter, siteFilter, zoneFilter, shiftFilter, genderFilter, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  // KPI metrics
  const kpis = useMemo(() => {
    const active = employees.filter((e) => e.status === 'Active').length;
    const escort = employees.filter((e) => e.status === 'Active' && e.escortRequired).length;
    const zoneMissing = employees.filter((e) => !e.zoneId).length;
    const missingPin = employees.filter((e) => e.lat === null || e.lng === null || e.lat === undefined).length;
    return {
      total: employees.length,
      active,
      escort,
      needsAttention: zoneMissing + missingPin,
      zoneMissing,
    };
  }, [employees]);

  const selectedEmployees = useMemo(
    () => employees.filter((e) => selectedIds.includes(e.id)),
    [employees, selectedIds]
  );

  const selectedClientIds = useMemo(
    () => Array.from(new Set(selectedEmployees.map((e) => e.clientId))),
    [selectedEmployees]
  );

  const bulkShiftOptions = useMemo(() => {
    if (selectedClientIds.length !== 1) return [];
    return shifts.filter((sh) => sh.clientId === selectedClientIds[0] && sh.status === 'active');
  }, [selectedClientIds, shifts]);

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const toggleSelectAllOnPage = () => {
    const pageIds = paginated.map((e) => e.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const toggleRowSelection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSaveEmployee = async (input: EmployeeInput, existingDocId?: string) => {
    if (!userProfile?.uid) return;
    await upsertEmployee(userProfile.uid, input, existingDocId);
    showToast({
      title: existingDocId
        ? `Updated ${input.name} (${input.employeeId}).`
        : `Saved ${input.name} (${input.employeeId}).`,
      variant: 'success',
    });
    await loadData();
  };

  const handleToggleStatus = async (emp: EmployeeRecord) => {
    if (!userProfile?.uid) return;
    const next: EmployeeStatus = emp.status === 'Active' ? 'Inactive' : 'Active';
    try {
      await toggleEmployeeStatus(userProfile.uid, emp, next);
      showToast({ title: `${emp.name} marked ${next}.`, variant: 'success' });
      await loadData();
    } catch (err) {
      showToast({ title: extractFriendlyErrorMessage(err), variant: 'error' });
    }
  };

  const handleBulkDeactivate = async () => {
    if (!userProfile?.uid || selectedEmployees.length === 0) return;
    setBulkBusy(true);
    try {
      const count = await bulkDeactivateEmployees(userProfile.uid, selectedEmployees);
      showToast({ title: `Deactivated ${count} employee(s).`, variant: 'success' });
      setSelectedIds([]);
      setConfirmDeactivateOpen(false);
      await loadData();
    } catch (err) {
      showToast({ title: extractFriendlyErrorMessage(err), variant: 'error' });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkShiftChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile?.uid || selectedEmployees.length === 0 || !bulkShiftTargetId) return;
    const targetShift = shiftsById[bulkShiftTargetId];
    if (!targetShift) return;
    setBulkBusy(true);
    try {
      const count = await bulkChangeEmployeeShift(
        userProfile.uid,
        selectedEmployees,
        targetShift,
        sitesById
      );
      showToast({
        title: `Updated shift to ${targetShift.name} for ${count} employee(s).`,
        variant: 'success',
      });
      setSelectedIds([]);
      setBulkShiftOpen(false);
      setBulkShiftTargetId('');
      await loadData();
    } catch (err) {
      showToast({ title: extractFriendlyErrorMessage(err), variant: 'error' });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleExport = () => {
    if (!userProfile) return;
    exportToExcel(
      filtered.map((emp) => {
        const masked = isPhoneMaskedForUser(userProfile, emp, assignedTripEmployeeIds);
        return {
          'Employee ID': emp.employeeId,
          Name: emp.name,
          Gender: emp.gender,
          Phone: masked ? maskPhoneNumber(emp.phone) : emp.phone,
          Email: emp.email ?? '',
          Client: clientsById[emp.clientId]?.name ?? emp.clientId,
          Department: emp.department ?? '',
          Site: sitesById[emp.siteId]?.name ?? emp.siteId,
          'Home Address': emp.homeAddress,
          Pincode: emp.pincode ?? '',
          Latitude: emp.lat ?? '',
          Longitude: emp.lng ?? '',
          Zone: emp.zoneId ? zonesById[emp.zoneId]?.name ?? emp.zoneId : 'Zone missing',
          'Default Shift': shiftsById[emp.defaultShiftId]?.name ?? emp.defaultShiftId,
          'Pickup Point': emp.pickupPoint ?? '',
          'Preferred Drop Point': emp.preferredDropPoint ?? '',
          'Special Needs': emp.specialNeeds ? 'Yes' : 'No',
          'Guard Required': emp.escortRequired ? 'Yes' : 'No',
          Status: emp.status,
        };
      }),
      'Employees',
      'fleetops_employees'
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Employees Master
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage employee shifts, home zones, geocoded pickup pins, and night-shift guard rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Can module="employees" action="export">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export Excel
            </button>
          </Can>
          <Can module="employees" action="create">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" />
              Bulk Upload Excel
            </button>
            <button
              type="button"
              onClick={() => {
                setFormMode('create');
                setEditingEmployee(null);
                setFormOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              Add Employee
            </button>
          </Can>
        </div>
      </div>

      {/* Vendor Data Privacy Notice */}
      {isVendorScoped && (
        <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
          <Lock className="h-4 w-4 text-slate-500 shrink-0" />
          <span>
            Employee phone numbers remain masked for vendor users until the employee is assigned to
            one of your trips.
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Rostered</span>
            <Users className="h-4 w-4 text-slate-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{kpis.total}</p>
          <p className="mt-0.5 text-xs text-slate-500">{kpis.active} active</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Guard Needed</span>
            <ShieldCheck className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{kpis.escort}</p>
          <p className="mt-0.5 text-xs text-slate-500">Night-shift safety compliance</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Zone Missing</span>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-amber-700">{kpis.zoneMissing}</p>
          <button
            type="button"
            onClick={() => setZoneFilter('ZONE_MISSING')}
            className="mt-0.5 text-xs font-medium text-teal-700 hover:underline"
          >
            Filter unmapped rows
          </button>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pending Coordinates</span>
            <MapPin className="h-4 w-4 text-slate-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {employees.filter((e) => e.lat === null || e.lng === null || e.lat === undefined).length}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Missing lat/lng map pin</p>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, name, address, landmark, pincode…"
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <select
            value={clientFilter}
            disabled={Boolean(lockedClientId)}
            onChange={(e) => {
              setClientFilter(e.target.value);
              setSiteFilter('ALL');
              setZoneFilter('ALL');
              setShiftFilter('ALL');
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 disabled:bg-slate-100"
          >
            <option value="ALL">All Clients</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={siteFilter}
            onChange={(e) => setSiteFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
          >
            <option value="ALL">All Sites</option>
            {availableSites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <select
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
          >
            <option value="ALL">All Zones</option>
            <option value="ZONE_MISSING">Zone missing only</option>
            {availableZones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name} ({z.code})
              </option>
            ))}
          </select>

          <select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
          >
            <option value="ALL">All Shifts</option>
            {availableShifts.map((sh) => (
              <option key={sh.id} value={sh.id}>
                {sh.name}
              </option>
            ))}
          </select>

          <select
            value={genderFilter}
            onChange={(e) => setGenderFilter(e.target.value as 'ALL' | EmployeeGender)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
          >
            <option value="ALL">All Genders</option>
            <option value="Female">Female</option>
            <option value="Male">Male</option>
            <option value="Other">Other</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | EmployeeStatus)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
          >
            <option value="ALL">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (canEdit || canDelete) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-900 bg-slate-900 px-4 py-3 text-white">
          <div className="text-xs font-medium">
            {selectedIds.length} employee{selectedIds.length === 1 ? '' : 's'} selected
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  if (selectedClientIds.length !== 1) {
                    showToast({
                      title:
                        'Filter or select employees from a single client to perform bulk shift change.',
                      variant: 'info',
                    });
                    return;
                  }
                  setBulkShiftTargetId(bulkShiftOptions[0]?.id ?? '');
                  setBulkShiftOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/25"
              >
                <Clock className="h-3.5 w-3.5" />
                Bulk Change Shift
              </button>
            )}
            {(canEdit || canDelete) && (
              <button
                type="button"
                onClick={() => setConfirmDeactivateOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500"
              >
                <Power className="h-3.5 w-3.5" />
                Bulk Deactivate
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="rounded-lg px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                {(canEdit || canDelete) && (
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={
                        paginated.length > 0 &&
                        paginated.every((e) => selectedIds.includes(e.id))
                      }
                      onChange={toggleSelectAllOnPage}
                      aria-label="Select all on page"
                      className="h-4 w-4 rounded border-slate-300"
                    />
                  </th>
                )}
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort('name')}
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    Employee
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3">Phone & Email</th>
                <th className="px-4 py-3">Client & Site</th>
                <th className="px-4 py-3">Zone & Pickup Pin</th>
                <th className="px-4 py-3">Shift & Safety</th>
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort('status')}
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    Status
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500">
                    Loading employees…
                  </td>
                </tr>
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500">
                    No employees match the selected filters.
                  </td>
                </tr>
              ) : (
                paginated.map((emp) => {
                  const client = clientsById[emp.clientId];
                  const site = sitesById[emp.siteId];
                  const zone = emp.zoneId ? zonesById[emp.zoneId] : undefined;
                  const shift = shiftsById[emp.defaultShiftId];
                  const phoneMasked =
                    userProfile &&
                    isPhoneMaskedForUser(userProfile, emp, assignedTripEmployeeIds);

                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/70">
                      {(canEdit || canDelete) && (
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(emp.id)}
                            onChange={() => toggleRowSelection(emp.id)}
                            aria-label={`Select ${emp.name}`}
                            className="h-4 w-4 rounded border-slate-300"
                          />
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{emp.name}</p>
                        <p className="text-xs text-slate-500">
                          <span className="font-mono">{emp.employeeId}</span> · {emp.gender}
                          {emp.department ? ` · ${emp.department}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 font-mono text-xs text-slate-800">
                          {!emp.phone ? (
                            <span className="inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-amber-800">
                              No phone
                            </span>
                          ) : (
                            <>
                              {phoneMasked && <Lock className="h-3 w-3 text-slate-400" />}
                              <span>
                                {phoneMasked ? maskPhoneNumber(emp.phone) : emp.phone}
                              </span>
                            </>
                          )}
                        </div>
                        {emp.email && (
                          <p className="mt-0.5 text-xs text-slate-500 truncate max-w-[180px]">
                            {emp.email}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-xs font-medium text-slate-800">
                          {client?.name ?? emp.clientId}
                        </p>
                        <p className="text-xs text-slate-500">
                          {site?.name ?? emp.siteId}
                        </p>
                      </td>
                      <td className="px-4 py-3 max-w-[230px]">
                        <div className="flex items-center gap-1.5">
                          {zone ? (
                            <span className="text-xs font-medium text-slate-800">
                              {zone.name} ({zone.code})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                              Zone missing
                            </span>
                          )}
                        </div>
                        {emp.pickupPoint || emp.homeAddress ? (
                          <p className="mt-0.5 truncate text-xs text-slate-500" title={emp.homeAddress}>
                            {emp.pickupPoint || emp.homeAddress}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                            Address missing
                          </p>
                        )}
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {emp.lat != null && emp.lng != null
                            ? `Pin: ${emp.lat.toFixed(4)}, ${emp.lng.toFixed(4)}`
                            : 'No map pin'}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-xs font-medium text-slate-800">
                          {shift
                            ? `${shift.name} (${shift.loginTime})`
                            : emp.defaultShiftId || (
                                <span className="text-slate-400 font-normal">No shift</span>
                              )}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {shift?.nightFlag && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              Night
                            </span>
                          )}
                          {emp.escortRequired && (
                            <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Guard Req
                            </span>
                          )}
                          {emp.specialNeeds && (
                            <span className="rounded bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                              Special Needs
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded px-2 py-0.5 text-xs font-semibold ${
                            emp.status === 'Active'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {emp.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Can module="employees" action="edit">
                            <button
                              type="button"
                              onClick={() => {
                                setFormMode('edit');
                                setEditingEmployee(emp);
                                setFormOpen(true);
                              }}
                              title="Edit employee"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                          </Can>
                          <Can module="employees" action="delete">
                            <button
                              type="button"
                              onClick={() => setPendingStatusEmployee(emp)}
                              title={emp.status === 'Active' ? 'Deactivate' : 'Activate'}
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Power className="h-4 w-4" />
                            </button>
                          </Can>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {filtered.length > pageSize && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)} of{' '}
              {filtered.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40"
              >
                Previous
              </button>
              <span>
                Page {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      <EmployeeFormModal
        isOpen={formOpen}
        mode={formMode}
        initialEmployee={editingEmployee}
        clients={clients}
        sites={sites}
        zones={zones}
        shifts={shifts}
        lockedClientId={lockedClientId}
        onSubmit={handleSaveEmployee}
        onClose={() => setFormOpen(false)}
      />

      {/* Bulk Upload Wizard */}
      {userProfile?.uid && (
        <EmployeeBulkImportModal
          isOpen={importOpen}
          actorUid={userProfile.uid}
          clients={clients}
          sites={sites}
          zones={zones}
          shifts={shifts}
          existingEmployees={employees}
          lockedClientId={lockedClientId}
          onImported={async (summary) => {
            showToast({
              title: `Import complete: ${summary.created} created, ${summary.updated} updated.`,
              variant: 'success',
            });
            await loadData();
          }}
          onClose={() => setImportOpen(false)}
        />
      )}

      {/* Bulk Shift Change Modal */}
      {bulkShiftOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Bulk Shift Change ({selectedEmployees.length} selected)
              </h3>
              <button
                type="button"
                onClick={() => setBulkShiftOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleBulkShiftChange} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Shift *
                </label>
                <select
                  required
                  value={bulkShiftTargetId}
                  onChange={(e) => setBulkShiftTargetId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="">Select shift…</option>
                  {bulkShiftOptions.map((sh) => (
                    <option key={sh.id} value={sh.id}>
                      {sh.name} ({sh.loginTime}–{sh.logoutTime}){sh.nightFlag ? ' · Night' : ''}
                    </option>
                  ))}
                </select>
                <p className="mt-2 text-xs text-slate-500">
                  Female employees moved to a night shift will automatically have Guard Required
                  enabled per site security rules.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkShiftOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!bulkShiftTargetId || bulkBusy}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {bulkBusy ? 'Updating…' : 'Apply Shift'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Deactivate Confirm Modal */}
      {confirmDeactivateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Confirm Bulk Deactivation
            </h3>
            <p className="text-sm text-slate-600">
              Deactivate {selectedEmployees.length} selected employee(s)? They will be excluded from
              future trip rosters until reactivated.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeactivateOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleBulkDeactivate}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-50"
              >
                {bulkBusy ? 'Deactivating…' : 'Deactivate All'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingStatusEmployee)}
        title={
          pendingStatusEmployee?.status === 'Active'
            ? `Deactivate ${pendingStatusEmployee?.name}?`
            : `Activate ${pendingStatusEmployee?.name}?`
        }
        description={
          pendingStatusEmployee?.status === 'Active'
            ? 'The employee will be excluded from upcoming trip rosters until reactivated.'
            : 'The employee will be eligible for upcoming shift rosters.'
        }
        confirmLabel={pendingStatusEmployee?.status === 'Active' ? 'Deactivate' : 'Activate'}
        variant={pendingStatusEmployee?.status === 'Active' ? 'danger' : 'primary'}
        loading={togglingStatus}
        onCancel={() => setPendingStatusEmployee(null)}
        onConfirm={async () => {
          if (!pendingStatusEmployee) return;
          setTogglingStatus(true);
          try {
            await handleToggleStatus(pendingStatusEmployee);
            setPendingStatusEmployee(null);
          } finally {
            setTogglingStatus(false);
          }
        }}
      />
    </div>
  );
};
