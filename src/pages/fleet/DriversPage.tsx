import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Calendar,
  CheckSquare,
  Download,
  Edit3,
  Eye,
  Loader2,
  Plus,
  Search,
  Smartphone,
  Square,
  Star,
  Upload,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Can } from '../../components/auth/Can';
import { DriverDetailDrawer } from '../../components/fleet/DriverDetailDrawer';
import { DriverFormModal } from '../../components/fleet/DriverFormModal';
import { FleetAvailabilityCalendar } from '../../components/fleet/FleetAvailabilityCalendar';
import { FleetBulkImportModal } from '../../components/fleet/FleetBulkImportModal';
import { FleetDashboardCards } from '../../components/fleet/FleetDashboardCards';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { exportToExcel } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  bulkSetDriverCompliance,
  evaluateDriverCompliance,
  getTodayIso,
  isAssetAvailableOnDate,
  loadFleetWorkspaceData,
} from '../../services/fleet.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type {
  DriverPerformance,
  DriverRecord,
  DriverStatus,
  DriverVehicleMappingRecord,
  FleetAvailabilityRecord,
  VehicleRecord,
} from '../../types/fleet';
import type { VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { VendorDocumentRecord } from '../../types/vendor';

type ActiveTab = 'directory' | 'calendar';
type SortField = 'name' | 'licenceExpiry' | 'status' | 'complianceStatus';

export const DriversPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [documents, setDocuments] = useState<VendorDocumentRecord[]>([]);
  const [mappings, setMappings] = useState<DriverVehicleMappingRecord[]>([]);
  const [availability, setAvailability] = useState<FleetAvailabilityRecord[]>([]);
  const [performances, setPerformances] = useState<Record<string, DriverPerformance>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('directory');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DriverStatus>('ALL');
  const [allocFilter, setAllocFilter] = useState<'ALL' | 'ALLOCATABLE' | 'BLOCKED'>('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const [formOpen, setFormOpen] = useState(false);
  const [editingDriver, setEditingDriver] = useState<DriverRecord | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [calendarPreselectId, setCalendarPreselectId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [updatingComplianceIds, setUpdatingComplianceIds] = useState<Set<string>>(new Set());
  const [bulkUpdatingCompliance, setBulkUpdatingCompliance] = useState(false);

  const canEditDrv = usePermission('drivers', 'edit');
  const canEditComp = usePermission('compliance', 'edit');
  const canApproveComp = usePermission('compliance', 'approve');
  const canToggleCompliance = canEditDrv || canEditComp || canApproveComp;

  const todayIso = getTodayIso();

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const res = await loadFleetWorkspaceData(userProfile);
      setDrivers(res.drivers);
      setVehicles(res.vehicles);
      setVendors(res.vendors);
      setVehicleTypes(res.vehicleTypes);
      setClients(res.clients);
      setZones(res.zones);
      setDocuments(res.documents);
      setMappings(res.mappings);
      setAvailability(res.availability);
      setPerformances(res.driverPerformances);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const complianceByDriver = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateDriverCompliance>>();
    for (const d of drivers) {
      map.set(d.id, evaluateDriverCompliance(d, documents, todayIso));
    }
    return map;
  }, [drivers, documents, todayIso]);

  const selectedDriver = useMemo(
    () => (selectedDriverId ? drivers.find((d) => d.id === selectedDriverId) ?? null : null),
    [drivers, selectedDriverId]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return drivers
      .filter((d) => !d.isDeleted)
      .filter((d) => {
        if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
        if (vendorFilter !== 'ALL' && d.ownerVendorId !== vendorFilter) return false;
        const evalRes = complianceByDriver.get(d.id);
        if (allocFilter === 'ALLOCATABLE' && !evalRes?.allocatable) return false;
        if (allocFilter === 'BLOCKED' && evalRes?.allocatable) return false;
        if (q) {
          const owner = vendors.find((v) => v.id === d.ownerVendorId);
          const hay = `${d.name} ${d.phone} ${d.licenceNo} ${d.badgeNumber || ''} ${
            owner?.legalName || ''
          }`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        let av = '';
        let bv = '';
        if (sortField === 'complianceStatus') {
          av = complianceByDriver.get(a.id)?.complianceStatus ?? a.complianceStatus;
          bv = complianceByDriver.get(b.id)?.complianceStatus ?? b.complianceStatus;
        } else {
          av = String(a[sortField] ?? '');
          bv = String(b[sortField] ?? '');
        }
        const cmp = av.localeCompare(bv);
        return sortDir === 'asc' ? cmp : -cmp;
      });
  }, [
    drivers,
    search,
    statusFilter,
    vendorFilter,
    allocFilter,
    sortField,
    sortDir,
    complianceByDriver,
    vendors,
  ]);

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
      filtered.map((d) => {
        const evalRes = complianceByDriver.get(d.id);
        const owner = vendors.find((v) => v.id === d.ownerVendorId);
        const defVeh = vehicles.find((v) => v.id === d.defaultVehicleId);
        const perf = performances[d.id] ?? d.performance;
        return {
          Name: d.name,
          Phone: d.phone,
          Email: d.email || '',
          LicenceNo: d.licenceNo,
          LicenceExpiry: d.licenceExpiry,
          AadhaarMasked: d.aadhaarLast4 ? `XXXX-XXXX-${d.aadhaarLast4}` : '',
          PoliceVerification: d.policeVerificationStatus,
          BackgroundCheck: d.backgroundCheckStatus,
          OwnerOperator: owner?.legalName ?? d.ownerVendorId,
          DefaultVehicle: defVeh?.regNo ?? '',
          Status: d.status,
          Compliance: evalRes?.complianceStatus ?? d.complianceStatus,
          Allocatable: evalRes?.allocatable ? 'Yes' : 'No',
          TripsDone: perf?.tripsDone ?? 0,
          OnTimePct: perf?.onTimePct ?? '',
          Rating: perf?.rating ?? '',
        };
      }),
      'Drivers',
      'FleetOps_Drivers.xlsx'
    );
  };

  const allPageSelected =
    paginated.length > 0 && paginated.every((d) => selectedIds.has(d.id));

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        for (const d of paginated) next.delete(d.id);
      } else {
        for (const d of paginated) next.add(d.id);
      }
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds(new Set(filtered.map((d) => d.id)));
  };

  const handleToggleSingleCompliance = async (driver: DriverRecord, nextCompliant: boolean) => {
    if (!userProfile?.uid || !canToggleCompliance) return;
    setUpdatingComplianceIds((prev) => new Set(prev).add(driver.id));
    try {
      await bulkSetDriverCompliance(userProfile.uid, [driver], nextCompliant);
      setDrivers((prev) =>
        prev.map((item) => {
          if (item.id !== driver.id) return item;
          if (nextCompliant) {
            const nextStatus: DriverStatus =
              item.status === 'Pending Compliance' ? 'Active' : item.status;
            return {
              ...item,
              manualCompliant: true,
              complianceStatus: 'Compliant',
              status: nextStatus,
              isActive: nextStatus === 'Active',
              allocatable: nextStatus === 'Active',
            };
          }
          return {
            ...item,
            manualCompliant: false,
            complianceStatus: 'Non-Compliant',
            allocatable: false,
          };
        })
      );
      showToast({
        variant: 'success',
        title: `${driver.name}: ${nextCompliant ? 'Compliance Completed' : 'Marked Non-Compliant'}`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not update driver compliance',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setUpdatingComplianceIds((prev) => {
        const next = new Set(prev);
        next.delete(driver.id);
        return next;
      });
    }
  };

  const handleBulkCompliance = async (nextCompliant: boolean) => {
    if (!userProfile?.uid || !canToggleCompliance || selectedIds.size === 0) return;
    const targets = drivers.filter((d) => !d.isDeleted && selectedIds.has(d.id));
    if (targets.length === 0) return;
    setBulkUpdatingCompliance(true);
    try {
      const count = await bulkSetDriverCompliance(userProfile.uid, targets, nextCompliant);
      const targetSet = new Set(targets.map((t) => t.id));
      setDrivers((prev) =>
        prev.map((item) => {
          if (!targetSet.has(item.id)) return item;
          if (nextCompliant) {
            const nextStatus: DriverStatus =
              item.status === 'Pending Compliance' ? 'Active' : item.status;
            return {
              ...item,
              manualCompliant: true,
              complianceStatus: 'Compliant',
              status: nextStatus,
              isActive: nextStatus === 'Active',
              allocatable: nextStatus === 'Active',
            };
          }
          return {
            ...item,
            manualCompliant: false,
            complianceStatus: 'Non-Compliant',
            allocatable: false,
          };
        })
      );
      setSelectedIds(new Set());
      showToast({
        variant: 'success',
        title: `${count} driver(s) marked ${nextCompliant ? 'Compliant' : 'Non-Compliant'}`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Bulk compliance update failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setBulkUpdatingCompliance(false);
    }
  };

  if (!userProfile) return null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Drivers & Chauffeur Directory
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage driver KYC, driving licences, masked Aadhaar, performance, and leave blocks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Can module="drivers" action="export">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export Excel
            </button>
          </Can>

          <Can module="drivers" action="create">
            <button
              type="button"
              onClick={() => setBulkOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" />
              Bulk Upload
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingDriver(null);
                setFormOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              Onboard Driver
            </button>
          </Can>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 gap-6">
        <button
          type="button"
          onClick={() => setActiveTab('directory')}
          className={`pb-3 text-sm font-semibold border-b-2 flex items-center gap-2 transition-colors ${
            activeTab === 'directory'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <Users className="h-4 w-4" />
          Driver Directory ({drivers.filter((d) => !d.isDeleted).length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('calendar')}
          className={`pb-3 text-sm font-semibold border-b-2 flex items-center gap-2 transition-colors ${
            activeTab === 'calendar'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <Calendar className="h-4 w-4" />
          Leave & Availability Calendar
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {activeTab === 'directory' && (
        <div className="space-y-5">
          <FleetDashboardCards
            mode="drivers"
            vehicles={vehicles}
            drivers={drivers}
            vendors={vendors}
            vehicleTypes={vehicleTypes}
            documents={documents}
          />

          {/* Filters */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search driver name, phone, licence no, badge, or vendor…"
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
              />
            </div>

            <select
              value={vendorFilter}
              onChange={(e) => {
                setVendorFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="ALL">All Vendors / Sub-vendors</option>
              {vendors
                .filter((v) => !v.isDeleted)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.legalName} ({v.code})
                  </option>
                ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as typeof statusFilter);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="ALL">All Statuses</option>
              <option value="Active">Active</option>
              <option value="Pending Compliance">Pending Compliance</option>
              <option value="Inactive">Inactive</option>
              <option value="Blocked">Blocked</option>
            </select>

            <select
              value={allocFilter}
              onChange={(e) => {
                setAllocFilter(e.target.value as typeof allocFilter);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="ALL">All Allocation States</option>
              <option value="ALLOCATABLE">Allocatable Only</option>
              <option value="BLOCKED">Not Allocatable Only</option>
            </select>
          </div>

          {/* Bulk Compliance Action Bar */}
          {canToggleCompliance && selectedIds.size > 0 && (
            <div className="rounded-xl border border-slate-300 bg-slate-900 px-4 py-3 text-white flex flex-wrap items-center justify-between gap-3 shadow-xs">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="font-semibold tabular-nums">
                  {selectedIds.size} driver{selectedIds.size === 1 ? '' : 's'} selected
                </span>
                {selectedIds.size < filtered.length && (
                  <button
                    type="button"
                    onClick={selectAllFiltered}
                    className="underline text-teal-300 hover:text-teal-200 font-medium"
                  >
                    Select all {filtered.length} filtered
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={bulkUpdatingCompliance}
                  onClick={() => void handleBulkCompliance(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {bulkUpdatingCompliance ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckSquare className="h-3.5 w-3.5" />
                  )}
                  Mark Compliant (Check)
                </button>
                <button
                  type="button"
                  disabled={bulkUpdatingCompliance}
                  onClick={() => void handleBulkCompliance(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  <Square className="h-3.5 w-3.5" />
                  Mark Non-Compliant (Uncheck)
                </button>
                <button
                  type="button"
                  disabled={bulkUpdatingCompliance}
                  onClick={() => setSelectedIds(new Set())}
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Table */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    {canToggleCompliance && (
                      <th className="w-10 px-3 py-3 text-center">
                        <input
                          type="checkbox"
                          checked={allPageSelected}
                          onChange={toggleSelectPage}
                          aria-label="Select all drivers on this page"
                          className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => handleSort('name')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Driver
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => handleSort('licenceExpiry')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Licence & KYC
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 font-semibold">Owner & Cab</th>
                    <th className="px-4 py-3 font-semibold">Performance</th>
                    <th className="px-4 py-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => handleSort('status')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Status
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => handleSort('complianceStatus')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Compliance & Allocation
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={canToggleCompliance ? 8 : 7} className="px-4 py-10 text-center text-slate-400">
                        Loading drivers…
                      </td>
                    </tr>
                  ) : paginated.length === 0 ? (
                    <tr>
                      <td colSpan={canToggleCompliance ? 8 : 7} className="px-4 py-10 text-center text-slate-400">
                        No drivers match your filters.
                      </td>
                    </tr>
                  ) : (
                    paginated.map((d) => {
                      const owner = vendors.find((v) => v.id === d.ownerVendorId);
                      const defVeh = vehicles.find((v) => v.id === d.defaultVehicleId);
                      const dutyVeh = vehicles.find((v) => v.id === d.currentDutyVehicleId);
                      const evalRes = complianceByDriver.get(d.id);
                      const isCompliantChecked = evalRes?.complianceStatus === 'Compliant';
                      const isRowUpdating = updatingComplianceIds.has(d.id) || bulkUpdatingCompliance;
                      const perf = performances[d.id] ?? d.performance;
                      const unavailableToday = isAssetAvailableOnDate(
                        availability,
                        'driver',
                        d.id,
                        todayIso
                      );
                      const licenceExpired = Boolean(d.licenceExpiry && d.licenceExpiry < todayIso);

                      return (
                        <tr key={d.id} className={selectedIds.has(d.id) ? 'bg-slate-50' : 'hover:bg-slate-50/70'}>
                          {canToggleCompliance && (
                            <td className="w-10 px-3 py-3 text-center">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(d.id)}
                                onChange={() => toggleSelectRow(d.id)}
                                aria-label={`Select driver ${d.name}`}
                                className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                              />
                            </td>
                          )}
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              {d.photoUrl ? (
                                <img
                                  src={d.photoUrl}
                                  alt={d.name}
                                  className="h-8 w-8 rounded-full object-cover border border-slate-200"
                                />
                              ) : (
                                <div className="h-8 w-8 rounded-full bg-slate-900 text-white flex items-center justify-center text-[10px] font-bold">
                                  {d.name.slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <div>
                                <button
                                  type="button"
                                  onClick={() => setSelectedDriverId(d.id)}
                                  className="font-semibold text-slate-900 hover:text-teal-600"
                                >
                                  {d.name}
                                </button>
                                <p className="text-[11px] text-slate-500 tabular-nums">{d.phone}</p>
                              </div>
                            </div>
                          </td>

                          <td className="px-4 py-3">
                            <p className="font-mono font-semibold text-slate-800">{d.licenceNo}</p>
                            <p
                              className={`text-[11px] tabular-nums ${
                                licenceExpired ? 'text-rose-600 font-semibold' : 'text-slate-500'
                              }`}
                            >
                              Exp {d.licenceExpiry}
                              {d.aadhaarLast4 ? ` • Aadhaar ****${d.aadhaarLast4}` : ''}
                            </p>
                          </td>

                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-800">
                              {owner?.legalName ?? d.ownerVendorId}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {dutyVeh
                                ? `Duty: ${dutyVeh.regNo}`
                                : defVeh
                                ? `Default: ${defVeh.regNo}`
                                : 'No cab linked'}
                            </p>
                          </td>

                          <td className="px-4 py-3 tabular-nums">
                            <div className="flex items-center gap-1 font-semibold text-slate-900">
                              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                              {(perf?.rating ?? 4.5).toFixed(1)}
                            </div>
                            <p className="text-[11px] text-slate-500">
                              {perf?.tripsDone ?? 0} trips
                              {perf?.onTimePct !== null && perf?.onTimePct !== undefined
                                ? ` • ${perf.onTimePct}% OTP`
                                : ''}
                            </p>
                          </td>

                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded px-2 py-0.5 text-[11px] font-semibold ${
                                d.status === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : d.status === 'Pending Compliance'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {d.status}
                            </span>
                            {unavailableToday && (
                              <p className="mt-1 text-[10px] font-medium text-amber-700">
                                {unavailableToday.reason} today
                              </p>
                            )}
                          </td>

                          <td className="px-4 py-3">
                            <label
                              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                isCompliantChecked
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              } ${canToggleCompliance && !isRowUpdating ? 'cursor-pointer' : 'opacity-70'}`}
                              title={
                                canToggleCompliance
                                  ? 'Tick to mark compliance completed, untick to mark non-compliant'
                                  : 'Insufficient permission to change compliance'
                              }
                            >
                              {isRowUpdating ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={isCompliantChecked}
                                  disabled={!canToggleCompliance || isRowUpdating}
                                  onChange={(e) =>
                                    void handleToggleSingleCompliance(d, e.target.checked)
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer disabled:cursor-not-allowed"
                                />
                              )}
                              <span>
                                {isCompliantChecked ? 'Compliant' : 'Non-Compliant'}
                                {evalRes?.allocatable ? ' • Allocatable' : ''}
                              </span>
                            </label>
                            <p className="mt-1 text-[10px] text-slate-500">
                              {typeof d.manualCompliant === 'boolean' ? 'Manual • ' : ''}
                              PV: {d.policeVerificationStatus} • BGV: {d.backgroundCheckStatus}
                            </p>
                          </td>

                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Link
                                to={`/driver?simulateDriverId=${d.id}`}
                                title="Simulate Driver App PWA"
                                className="rounded-lg border border-teal-200 bg-teal-50 p-1.5 text-teal-700 hover:bg-teal-100"
                              >
                                <Smartphone className="h-3.5 w-3.5" />
                              </Link>
                              <button
                                type="button"
                                onClick={() => setSelectedDriverId(d.id)}
                                title="Inspect driver, KYC & performance"
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                              <Can module="drivers" action="edit">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingDriver(d);
                                    setFormOpen(true);
                                  }}
                                  title="Edit driver"
                                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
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

            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
                <span className="tabular-nums">
                  Page {page} of {totalPages} ({filtered.length} drivers)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page === 1}
                    onClick={() => setPage((p) => p - 1)}
                    className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={page === totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'calendar' && (
        <FleetAvailabilityCalendar
          assetType="driver"
          currentUser={userProfile}
          vehicles={vehicles}
          drivers={drivers}
          availability={availability}
          preselectedAssetId={calendarPreselectId}
          onClearPreselect={() => setCalendarPreselectId(null)}
          onRefresh={loadData}
        />
      )}

      {/* Modals & Drawers */}
      <DriverFormModal
        isOpen={formOpen}
        editingDriver={editingDriver}
        currentUser={userProfile}
        vendors={vendors}
        vehicles={vehicles}
        documents={documents}
        existingDrivers={drivers}
        existingMappings={mappings}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          showToast({
            variant: 'success',
            title: `Driver ${saved.name} saved`,
            description: saved.allocatable
              ? 'Marked Allocatable for roster.'
              : 'Marked Not Allocatable due to status/compliance.',
          });
          await loadData();
        }}
      />

      <DriverDetailDrawer
        driver={selectedDriver}
        currentUser={userProfile}
        vendors={vendors}
        vehicles={vehicles}
        documents={documents}
        mappings={mappings}
        availability={availability}
        performance={selectedDriver ? performances[selectedDriver.id] : undefined}
        onClose={() => setSelectedDriverId(null)}
        onEdit={(drv) => {
          setSelectedDriverId(null);
          setEditingDriver(drv);
          setFormOpen(true);
        }}
        onBlockDates={(drv) => {
          setSelectedDriverId(null);
          setCalendarPreselectId(drv.id);
          setActiveTab('calendar');
        }}
        onRefresh={loadData}
      />

      <FleetBulkImportModal
        isOpen={bulkOpen}
        mode="driver"
        currentUser={userProfile}
        vendors={vendors}
        vehicleTypes={vehicleTypes}
        clients={clients}
        zones={zones}
        existingVehicles={vehicles}
        existingDrivers={drivers}
        onClose={() => setBulkOpen(false)}
        onImported={async (count) => {
          showToast({
            variant: 'success',
            title: `Imported ${count} driver(s)`,
          });
          await loadData();
        }}
      />
    </div>
  );
};
