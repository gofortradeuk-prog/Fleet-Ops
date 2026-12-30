import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Calendar,
  CarFront,
  CheckSquare,
  Download,
  Edit3,
  Eye,
  History,
  Link2,
  Loader2,
  Plus,
  Search,
  Smartphone,
  Square,
  Upload,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { BulkConnectDriversModal } from '../../components/fleet/BulkConnectDriversModal';
import { DutyMappingLogPanel } from '../../components/fleet/DutyMappingLogPanel';
import { FleetAvailabilityCalendar } from '../../components/fleet/FleetAvailabilityCalendar';
import { FleetBulkImportModal } from '../../components/fleet/FleetBulkImportModal';
import { FleetDashboardCards } from '../../components/fleet/FleetDashboardCards';
import { VehicleDetailDrawer } from '../../components/fleet/VehicleDetailDrawer';
import { VehicleFormModal } from '../../components/fleet/VehicleFormModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { exportToExcel } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  bulkSetVehicleCompliance,
  evaluateVehicleCompliance,
  getTodayIso,
  isAssetAvailableOnDate,
  loadFleetWorkspaceData,
} from '../../services/fleet.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import {
  isAttachedCab,
  type DriverRecord,
  type DriverVehicleMappingRecord,
  type FleetAvailabilityRecord,
  type VehicleRecord,
  type VehicleStatus,
} from '../../types/fleet';
import type { VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { VendorDocumentRecord } from '../../types/vendor';

type ActiveTab = 'inventory' | 'mappings' | 'calendar';
type SortField = 'regNo' | 'status' | 'seatingCapacity' | 'complianceStatus';

export const VehiclesPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [documents, setDocuments] = useState<VendorDocumentRecord[]>([]);
  const [mappings, setMappings] = useState<DriverVehicleMappingRecord[]>([]);
  const [availability, setAvailability] = useState<FleetAvailabilityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('inventory');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | VehicleStatus>('ALL');
  const [allocFilter, setAllocFilter] = useState<'ALL' | 'ALLOCATABLE' | 'BLOCKED'>('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [ownershipFilter, setOwnershipFilter] = useState<'ALL' | 'OWN' | 'ATTACHED'>('ALL');
  const [sortField, setSortField] = useState<SortField>('regNo');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const [formOpen, setFormOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<VehicleRecord | null>(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkConnectOpen, setBulkConnectOpen] = useState(false);
  const [calendarPreselectId, setCalendarPreselectId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [updatingComplianceIds, setUpdatingComplianceIds] = useState<Set<string>>(new Set());
  const [bulkUpdatingCompliance, setBulkUpdatingCompliance] = useState(false);

  const canEditVeh = usePermission('vehicles', 'edit');
  const canEditComp = usePermission('compliance', 'edit');
  const canApproveComp = usePermission('compliance', 'approve');
  const canToggleCompliance = canEditVeh || canEditComp || canApproveComp;

  const canBulkConnectDrivers =
    userProfile?.role === 'SUPER_ADMIN' ||
    userProfile?.role === 'ADMIN' ||
    userProfile?.role === 'VENDOR_ADMIN';

  const todayIso = getTodayIso();

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const res = await loadFleetWorkspaceData(userProfile);
      setVehicles(res.vehicles);
      setDrivers(res.drivers);
      setVendors(res.vendors);
      setVehicleTypes(res.vehicleTypes);
      setClients(res.clients);
      setZones(res.zones);
      setDocuments(res.documents);
      setMappings(res.mappings);
      setAvailability(res.availability);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const complianceByVehicle = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateVehicleCompliance>>();
    for (const v of vehicles) {
      map.set(v.id, evaluateVehicleCompliance(v, documents, todayIso));
    }
    return map;
  }, [vehicles, documents, todayIso]);

  const selectedVehicle = useMemo(
    () => (selectedVehicleId ? vehicles.find((v) => v.id === selectedVehicleId) ?? null : null),
    [vehicles, selectedVehicleId]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles
      .filter((v) => !v.isDeleted)
      .filter((v) => {
        if (statusFilter !== 'ALL' && v.status !== statusFilter) return false;
        if (vendorFilter !== 'ALL' && v.ownerVendorId !== vendorFilter) return false;
        if (typeFilter !== 'ALL' && v.vehicleTypeId !== typeFilter) return false;
        if (ownershipFilter === 'ATTACHED' && !isAttachedCab(v)) return false;
        if (ownershipFilter === 'OWN' && isAttachedCab(v)) return false;
        const evalRes = complianceByVehicle.get(v.id);
        if (allocFilter === 'ALLOCATABLE' && !evalRes?.allocatable) return false;
        if (allocFilter === 'BLOCKED' && evalRes?.allocatable) return false;
        if (q) {
          const owner = vendors.find((vnd) => vnd.id === v.ownerVendorId);
          const defDrv = drivers.find((d) => d.id === v.defaultDriverId);
          const hay = `${v.regNo} ${v.make || ''} ${v.model || ''} ${
            v.attachedOwnerName || ''
          } ${v.attachedOwnerPhone || ''} ${
            owner?.legalName || ''
          } ${defDrv?.name || ''} ${v.gpsDeviceId || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        let av: string | number = '';
        let bv: string | number = '';
        if (sortField === 'seatingCapacity') {
          av = a.seatingCapacity;
          bv = b.seatingCapacity;
        } else if (sortField === 'complianceStatus') {
          av = complianceByVehicle.get(a.id)?.complianceStatus ?? a.complianceStatus;
          bv = complianceByVehicle.get(b.id)?.complianceStatus ?? b.complianceStatus;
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
    vehicles,
    search,
    statusFilter,
    vendorFilter,
    typeFilter,
    ownershipFilter,
    allocFilter,
    sortField,
    sortDir,
    complianceByVehicle,
    vendors,
    drivers,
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
      filtered.map((v) => {
        const evalRes = complianceByVehicle.get(v.id);
        const owner = vendors.find((vnd) => vnd.id === v.ownerVendorId);
        const vt = vehicleTypes.find((t) => t.id === v.vehicleTypeId);
        const defDrv = drivers.find((d) => d.id === v.defaultDriverId);
        const dutyDrv = drivers.find((d) => d.id === v.currentDutyDriverId);
        return {
          RegNo: v.regNo,
          VehicleType: vt?.name ?? v.vehicleTypeId,
          Make: v.make || '',
          Model: v.model || '',
          Year: v.year || '',
          FuelType: v.fuelType,
          Seats: v.seatingCapacity,
          OwnerOperator: owner?.legalName ?? v.ownerVendorId,
          Ownership: isAttachedCab(v) ? 'Attach Cab' : 'Vendor Fleet',
          AttachedOwner: v.attachedOwnerName || '',
          AttachedOwnerPhone: v.attachedOwnerPhone || '',
          Status: v.status,
          Compliance: evalRes?.complianceStatus ?? v.complianceStatus,
          Allocatable: evalRes?.allocatable ? 'Yes' : 'No',
          BlockingReasons: evalRes?.blockingReasons.join('; ') ?? '',
          DefaultDriver: defDrv?.name ?? '',
          TodayDutyDriver: dutyDrv ? `${dutyDrv.name} (${v.currentDutyDate || ''})` : '',
          GPSMode: v.gpsDeviceId || 'Driver Phone GPS',
        };
      }),
      'Vehicles',
      'FleetOps_Vehicles.xlsx'
    );
  };

  const allPageSelected =
    paginated.length > 0 && paginated.every((v) => selectedIds.has(v.id));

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
        for (const v of paginated) next.delete(v.id);
      } else {
        for (const v of paginated) next.add(v.id);
      }
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds(new Set(filtered.map((v) => v.id)));
  };

  const handleToggleSingleCompliance = async (vehicle: VehicleRecord, nextCompliant: boolean) => {
    if (!userProfile?.uid || !canToggleCompliance) return;
    setUpdatingComplianceIds((prev) => new Set(prev).add(vehicle.id));
    try {
      await bulkSetVehicleCompliance(userProfile.uid, [vehicle], nextCompliant);
      setVehicles((prev) =>
        prev.map((item) =>
          item.id === vehicle.id
            ? {
                ...item,
                manualCompliant: nextCompliant,
                complianceStatus: nextCompliant ? 'Compliant' : 'Non-Compliant',
                allocatable: nextCompliant ? item.status === 'Active' : false,
              }
            : item
        )
      );
      showToast({
        variant: 'success',
        title: `${vehicle.regNo}: ${nextCompliant ? 'Compliance Completed' : 'Marked Non-Compliant'}`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not update vehicle compliance',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setUpdatingComplianceIds((prev) => {
        const next = new Set(prev);
        next.delete(vehicle.id);
        return next;
      });
    }
  };

  const handleBulkCompliance = async (nextCompliant: boolean) => {
    if (!userProfile?.uid || !canToggleCompliance || selectedIds.size === 0) return;
    const targets = vehicles.filter((v) => !v.isDeleted && selectedIds.has(v.id));
    if (targets.length === 0) return;
    setBulkUpdatingCompliance(true);
    try {
      const count = await bulkSetVehicleCompliance(userProfile.uid, targets, nextCompliant);
      const targetSet = new Set(targets.map((t) => t.id));
      setVehicles((prev) =>
        prev.map((item) =>
          targetSet.has(item.id)
            ? {
                ...item,
                manualCompliant: nextCompliant,
                complianceStatus: nextCompliant ? 'Compliant' : 'Non-Compliant',
                allocatable: nextCompliant ? item.status === 'Active' : false,
              }
            : item
        )
      );
      setSelectedIds(new Set());
      showToast({
        variant: 'success',
        title: `${count} vehicle(s) marked ${nextCompliant ? 'Compliant' : 'Non-Compliant'}`,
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
            Vehicles & Cab Inventory
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage cabs, compliance gates, phone-GPS duty check-ins, and maintenance schedules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Can module="vehicles" action="export">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export Excel
            </button>
          </Can>

          {canBulkConnectDrivers && (
            <button
              type="button"
              onClick={() => setBulkConnectOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Link2 className="h-4 w-4" />
              Bulk Connect Drivers
            </button>
          )}

          <Can module="vehicles" action="create">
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
                setEditingVehicle(null);
                setFormOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              Add Vehicle
            </button>
          </Can>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 gap-6">
        <button
          type="button"
          onClick={() => setActiveTab('inventory')}
          className={`pb-3 text-sm font-semibold border-b-2 flex items-center gap-2 transition-colors ${
            activeTab === 'inventory'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <CarFront className="h-4 w-4" />
          Cab Inventory ({vehicles.filter((v) => !v.isDeleted).length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('mappings')}
          className={`pb-3 text-sm font-semibold border-b-2 flex items-center gap-2 transition-colors ${
            activeTab === 'mappings'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <History className="h-4 w-4" />
          Duty & Mapping History ({mappings.filter((m) => !m.isDeleted).length})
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
          Availability Calendar
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {activeTab === 'inventory' && (
        <div className="space-y-5">
          <FleetDashboardCards
            mode="vehicles"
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
                placeholder="Search reg no, make/model, vendor, or driver…"
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="ALL">All Vehicle Types</option>
              {vehicleTypes.map((vt) => (
                <option key={vt.id} value={vt.id}>
                  {vt.name}
                </option>
              ))}
            </select>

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
              <option value="Under Maintenance">Under Maintenance</option>
              <option value="Inactive">Inactive</option>
              <option value="Blocked">Blocked</option>
            </select>

            <select
              value={ownershipFilter}
              onChange={(e) => {
                setOwnershipFilter(e.target.value as 'ALL' | 'OWN' | 'ATTACHED');
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="ALL">All Ownership</option>
              <option value="OWN">Vendor Fleet</option>
              <option value="ATTACHED">Attach Cabs</option>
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
                  {selectedIds.size} vehicle{selectedIds.size === 1 ? '' : 's'} selected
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
                          aria-label="Select all vehicles on this page"
                          className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => handleSort('regNo')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Reg No
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 font-semibold">Type & Specs</th>
                    <th className="px-4 py-3 font-semibold">Owner Operator</th>
                    <th className="px-4 py-3 font-semibold">Driver / Duty</th>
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
                        Loading fleet inventory…
                      </td>
                    </tr>
                  ) : paginated.length === 0 ? (
                    <tr>
                      <td colSpan={canToggleCompliance ? 8 : 7} className="px-4 py-10 text-center text-slate-400">
                        No vehicles match your current filters.
                      </td>
                    </tr>
                  ) : (
                    paginated.map((v) => {
                      const vt = vehicleTypes.find((t) => t.id === v.vehicleTypeId);
                      const owner = vendors.find((vnd) => vnd.id === v.ownerVendorId);
                      const defDrv = drivers.find((d) => d.id === v.defaultDriverId);
                      const dutyDrv = drivers.find((d) => d.id === v.currentDutyDriverId);
                      const evalRes = complianceByVehicle.get(v.id);
                      const isCompliantChecked = evalRes?.complianceStatus === 'Compliant';
                      const isRowUpdating = updatingComplianceIds.has(v.id) || bulkUpdatingCompliance;
                      const unavailableToday = isAssetAvailableOnDate(
                        availability,
                        'vehicle',
                        v.id,
                        todayIso
                      );

                      return (
                        <tr key={v.id} className={selectedIds.has(v.id) ? 'bg-slate-50' : 'hover:bg-slate-50/70'}>
                          {canToggleCompliance && (
                            <td className="w-10 px-3 py-3 text-center">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(v.id)}
                                onChange={() => toggleSelectRow(v.id)}
                                aria-label={`Select vehicle ${v.regNo}`}
                                className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                              />
                            </td>
                          )}
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => setSelectedVehicleId(v.id)}
                              className="font-mono font-bold text-slate-900 hover:text-teal-600"
                            >
                              {v.regNo}
                            </button>
                            <div className="mt-0.5 text-[11px] text-slate-500 flex items-center gap-1">
                              <Smartphone className="h-3 w-3 text-slate-400" />
                              {v.gpsDeviceId ? v.gpsDeviceId : 'Phone GPS'}
                            </div>
                          </td>

                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-900">
                              {vt?.name ?? v.vehicleTypeId}
                            </p>
                            <p className="text-[11px] text-slate-500 tabular-nums">
                              {[v.make, v.model, v.year].filter(Boolean).join(' ') || '—'} •{' '}
                              {v.fuelType} • {v.seatingCapacity} seats
                            </p>
                          </td>

                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-800">
                              {owner?.legalName ?? v.ownerVendorId}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {isAttachedCab(v) ? (
                                <span className="font-semibold text-teal-700">
                                  Attach Cab{v.attachedOwnerName ? ` · ${v.attachedOwnerName}` : ''}
                                </span>
                              ) : owner?.level === 'subvendor' ? (
                                'Sub-vendor'
                              ) : (
                                'Primary Vendor'
                              )}
                            </p>
                          </td>

                          <td className="px-4 py-3">
                            <p className="text-slate-800 font-medium">
                              {dutyDrv
                                ? `On Duty: ${dutyDrv.name}`
                                : defDrv
                                ? `Default: ${defDrv.name}`
                                : 'Unassigned'}
                            </p>
                            <p className="text-[11px] text-slate-500 tabular-nums">
                              {v.currentDutyDate
                                ? `Duty ${v.currentDutyDate}`
                                : defDrv?.phone ?? ''}
                            </p>
                          </td>

                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded px-2 py-0.5 text-[11px] font-semibold ${
                                v.status === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : v.status === 'Under Maintenance'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {v.status}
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
                                    void handleToggleSingleCompliance(v, e.target.checked)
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
                              {typeof v.manualCompliant === 'boolean' ? 'Manual • ' : ''}
                              {evalRes?.complianceStatus} • Docs {evalRes?.verifiedMandatoryCount}/
                              {evalRes?.requiredMandatoryCount}
                            </p>
                          </td>

                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedVehicleId(v.id)}
                                title="Inspect vehicle, docs & duty check-in"
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                              <Can module="vehicles" action="edit">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingVehicle(v);
                                    setFormOpen(true);
                                  }}
                                  title="Edit vehicle"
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
                  Page {page} of {totalPages} ({filtered.length} vehicles)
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

      {activeTab === 'mappings' && (
        <DutyMappingLogPanel mappings={mappings} vendors={vendors} />
      )}

      {activeTab === 'calendar' && (
        <FleetAvailabilityCalendar
          assetType="vehicle"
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
      <VehicleFormModal
        isOpen={formOpen}
        editingVehicle={editingVehicle}
        currentUser={userProfile}
        vendors={vendors}
        vehicleTypes={vehicleTypes}
        clients={clients}
        zones={zones}
        drivers={drivers}
        documents={documents}
        existingVehicles={vehicles}
        existingMappings={mappings}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          showToast({
            variant: 'success',
            title: `Vehicle ${saved.regNo} saved`,
            description: saved.allocatable
              ? 'Marked Allocatable for roster.'
              : 'Marked Not Allocatable due to status/compliance.',
          });
          await loadData();
        }}
      />

      <VehicleDetailDrawer
        vehicle={selectedVehicle}
        currentUser={userProfile}
        vendors={vendors}
        vehicleTypes={vehicleTypes}
        clients={clients}
        zones={zones}
        drivers={drivers}
        documents={documents}
        mappings={mappings}
        availability={availability}
        onClose={() => setSelectedVehicleId(null)}
        onEdit={(veh) => {
          setSelectedVehicleId(null);
          setEditingVehicle(veh);
          setFormOpen(true);
        }}
        onBlockDates={(veh) => {
          setSelectedVehicleId(null);
          setCalendarPreselectId(veh.id);
          setActiveTab('calendar');
        }}
        onRefresh={loadData}
      />

      <FleetBulkImportModal
        isOpen={bulkOpen}
        mode="vehicle"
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
            title: `Imported ${count} vehicle(s)`,
          });
          await loadData();
        }}
      />

      <BulkConnectDriversModal
        isOpen={bulkConnectOpen}
        currentUser={userProfile}
        vehicles={vehicles}
        drivers={drivers}
        vendors={vendors}
        mappings={mappings}
        documents={documents}
        onClose={() => setBulkConnectOpen(false)}
        onCompleted={async () => {
          showToast({
            variant: 'success',
            title: 'Bulk driver update completed',
            description: 'Cab and driver records have been refreshed.',
          });
          await loadData();
        }}
      />
    </div>
  );
};
