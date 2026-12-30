import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpDown,
  CarFront,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Loader2,
  Plus,
  Search,
  Smartphone,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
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
  loadFleetWorkspaceData,
} from '../../services/fleet.service';
import { listScopedRateCards } from '../../services/rateCards.service';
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
import type { RateCardRecord } from '../../types/rateCard';
import type { VendorDocumentRecord } from '../../types/vendor';

type SortField = 'regNo' | 'attachedOwnerName' | 'status' | 'complianceStatus';

export const AttachCabsPage: React.FC = () => {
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
  const [rateCards, setRateCards] = useState<RateCardRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | VehicleStatus>('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [rateFilter, setRateFilter] = useState<'ALL' | 'WITH_RATE' | 'MISSING_RATE'>('ALL');
  const [sortField, setSortField] = useState<SortField>('regNo');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [formOpen, setFormOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<VehicleRecord | null>(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [updatingComplianceIds, setUpdatingComplianceIds] = useState<Set<string>>(new Set());

  const canEditVeh = usePermission('vehicles', 'edit');
  const canEditComp = usePermission('compliance', 'edit');
  const canApproveComp = usePermission('compliance', 'approve');
  const canToggleCompliance = canEditVeh || canEditComp || canApproveComp;

  const todayIso = getTodayIso();

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const [res, cards] = await Promise.all([
        loadFleetWorkspaceData(userProfile),
        listScopedRateCards(userProfile).catch(() => [] as RateCardRecord[]),
      ]);
      setVehicles(res.vehicles);
      setDrivers(res.drivers);
      setVendors(res.vendors);
      setVehicleTypes(res.vehicleTypes);
      setClients(res.clients);
      setZones(res.zones);
      setDocuments(res.documents);
      setMappings(res.mappings);
      setAvailability(res.availability);
      setRateCards(cards);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const attachedCabs = useMemo(
    () => vehicles.filter((v) => !v.isDeleted && isAttachedCab(v)),
    [vehicles]
  );

  const activeRateCardByCabId = useMemo(() => {
    const byParty = new Map<string, RateCardRecord>();
    for (const rc of rateCards) {
      if (rc.isDeleted || rc.type !== 'ATTACH_CAB') continue;
      if (rc.status !== 'Active' && rc.status !== 'active') continue;
      const existing = byParty.get(rc.partyId);
      if (!existing || (rc.version || 0) > (existing.version || 0)) {
        byParty.set(rc.partyId, rc);
      }
    }
    const map = new Map<string, RateCardRecord>();
    for (const v of attachedCabs) {
      const matched =
        byParty.get(v.ownerVendorId) ??
        (v.parentVendorId ? byParty.get(v.parentVendorId) : undefined) ??
        byParty.get(v.id);
      if (matched) map.set(v.id, matched);
    }
    return map;
  }, [rateCards, attachedCabs]);

  const complianceByVehicle = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateVehicleCompliance>>();
    for (const v of attachedCabs) {
      map.set(v.id, evaluateVehicleCompliance(v, documents, todayIso));
    }
    return map;
  }, [attachedCabs, documents, todayIso]);

  const stats = useMemo(() => {
    const total = attachedCabs.length;
    const allocatable = attachedCabs.filter((v) => complianceByVehicle.get(v.id)?.allocatable).length;
    const withDriver = attachedCabs.filter((v) => Boolean(v.defaultDriverId || v.currentDutyDriverId)).length;
    const withRateCard = attachedCabs.filter((v) => activeRateCardByCabId.has(v.id)).length;
    return { total, allocatable, withDriver, withRateCard };
  }, [attachedCabs, complianceByVehicle, activeRateCardByCabId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return attachedCabs
      .filter((v) => {
        if (statusFilter !== 'ALL' && v.status !== statusFilter) return false;
        if (vendorFilter !== 'ALL' && v.ownerVendorId !== vendorFilter) return false;
        if (typeFilter !== 'ALL' && v.vehicleTypeId !== typeFilter) return false;
        const hasRate = activeRateCardByCabId.has(v.id);
        if (rateFilter === 'WITH_RATE' && !hasRate) return false;
        if (rateFilter === 'MISSING_RATE' && hasRate) return false;
        if (q) {
          const owner = vendors.find((vnd) => vnd.id === v.ownerVendorId);
          const defDrv = drivers.find((d) => d.id === v.defaultDriverId);
          const hay = `${v.regNo} ${v.attachedOwnerName || ''} ${v.attachedOwnerPhone || ''} ${
            v.make || ''
          } ${v.model || ''} ${owner?.legalName || ''} ${defDrv?.name || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const av =
          sortField === 'complianceStatus'
            ? complianceByVehicle.get(a.id)?.complianceStatus ?? a.complianceStatus
            : a[sortField] ?? '';
        const bv =
          sortField === 'complianceStatus'
            ? complianceByVehicle.get(b.id)?.complianceStatus ?? b.complianceStatus
            : b[sortField] ?? '';
        const cmp = String(av).localeCompare(String(bv));
        return sortDir === 'asc' ? cmp : -cmp;
      });
  }, [
    attachedCabs,
    search,
    statusFilter,
    vendorFilter,
    typeFilter,
    rateFilter,
    sortField,
    sortDir,
    complianceByVehicle,
    activeRateCardByCabId,
    vendors,
    drivers,
  ]);

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const handleToggleCompliance = async (vehicle: VehicleRecord, nextCompliant: boolean) => {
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
        title: 'Could not update compliance',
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

  const handleExport = () => {
    exportToExcel(
      filtered.map((v) => {
        const vt = vehicleTypes.find((t) => t.id === v.vehicleTypeId);
        const vendor = vendors.find((vnd) => vnd.id === v.ownerVendorId);
        const drv = drivers.find((d) => d.id === v.defaultDriverId);
        const rc = activeRateCardByCabId.get(v.id);
        const evalRes = complianceByVehicle.get(v.id);
        return {
          'Reg No': v.regNo,
          'Owner Name': v.attachedOwnerName || '',
          'Owner Phone': v.attachedOwnerPhone || '',
          'Owner PAN': v.attachedOwnerPan || '',
          'Owner Address': v.attachedOwnerAddress || '',
          'Attached Under Vendor': vendor?.tradeName || vendor?.legalName || v.ownerVendorId,
          'Vehicle Type': vt?.name ?? v.vehicleTypeId,
          'Make / Model': [v.make, v.model, v.year].filter(Boolean).join(' '),
          Fuel: v.fuelType,
          Seats: v.seatingCapacity,
          'Default Driver': drv ? `${drv.name} (${drv.phone})` : 'Unassigned',
          Status: v.status,
          Compliance: evalRes?.complianceStatus ?? v.complianceStatus,
          Allocatable: evalRes?.allocatable ? 'Yes' : 'No',
          'Active Rate Card': rc ? `${rc.name} v${rc.version}` : 'Not configured',
          'Pricing Mode': rc?.pricingMode || '',
        };
      }),
      'AttachCabs',
      'FleetOps_Attach_Cabs.xlsx'
    );
  };

  const selectedVehicle = useMemo(
    () => (selectedVehicleId ? vehicles.find((v) => v.id === selectedVehicleId) ?? null : null),
    [vehicles, selectedVehicleId]
  );

  if (!userProfile) return null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Attach Cabs</h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage individual owner-operated attached cabs, their owner details, vendor/sub-vendor attach cab rate slabs, and daily billing readiness.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/rate-cards?type=ATTACH_CAB"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-teal-600" />
            Attach Cab Rate Cards
          </Link>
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
          <Can module="vehicles" action="create">
            <button
              type="button"
              onClick={() => {
                setEditingVehicle(null);
                setFormOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              Add Attach Cab
            </button>
          </Can>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Total Attach Cabs</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {stats.total}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Active fleet attachments</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Compliant &amp; Allocatable</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-700">
            {stats.allocatable}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Ready for daily rosters</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">With Assigned Driver</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {stats.withDriver}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Default or on-duty driver linked</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Rate Cards Configured</div>
          <div
            className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
              stats.withRateCard < stats.total ? 'text-amber-700' : 'text-teal-700'
            }`}
          >
            {stats.withRateCard} / {stats.total}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {stats.total - stats.withRateCard > 0
              ? `${stats.total - stats.withRateCard} need rate slab`
              : 'All cabs priced for daily billing'}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search reg no, owner name/phone, model, driver…"
            className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
          />
        </div>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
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
          onChange={(e) => setVendorFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        >
          <option value="ALL">All Vendors</option>
          {vendors
            .filter((v) => !v.isDeleted)
            .map((v) => (
              <option key={v.id} value={v.id}>
                {v.tradeName || v.legalName} ({v.code})
              </option>
            ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | VehicleStatus)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        >
          <option value="ALL">All Statuses</option>
          <option value="Active">Active</option>
          <option value="Under Maintenance">Under Maintenance</option>
          <option value="Inactive">Inactive</option>
          <option value="Blocked">Blocked</option>
        </select>

        <select
          value={rateFilter}
          onChange={(e) => setRateFilter(e.target.value as typeof rateFilter)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        >
          <option value="ALL">All Rate States</option>
          <option value="WITH_RATE">Rate Card Active</option>
          <option value="MISSING_RATE">Missing Rate Card</option>
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="px-4 py-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('regNo')}
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    Cab Reg No <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('attachedOwnerName')}
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    Cab Owner <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold">Type &amp; Specs</th>
                <th className="px-4 py-3 font-semibold">Attached Vendor / Driver</th>
                <th className="px-4 py-3 font-semibold">Rate Slab Card</th>
                <th className="px-4 py-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort('complianceStatus')}
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    Status &amp; Compliance <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                    Loading attached cabs…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-14 text-center">
                    <CarFront className="mx-auto h-8 w-8 text-slate-300" />
                    <p className="mt-2 text-sm font-semibold text-slate-800">
                      {attachedCabs.length === 0
                        ? 'No Attach Cabs added yet'
                        : 'No Attach Cabs match your filters'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Add an Attach Cab or mark an existing vehicle as Attach Cab to track owner details, rate slabs, and daily billing.
                    </p>
                  </td>
                </tr>
              ) : (
                filtered.map((v) => {
                  const vt = vehicleTypes.find((t) => t.id === v.vehicleTypeId);
                  const vendor = vendors.find((vnd) => vnd.id === v.ownerVendorId);
                  const defDrv = drivers.find((d) => d.id === v.defaultDriverId);
                  const dutyDrv = drivers.find((d) => d.id === v.currentDutyDriverId);
                  const rc = activeRateCardByCabId.get(v.id);
                  const evalRes = complianceByVehicle.get(v.id);
                  const isCompliant = evalRes?.complianceStatus === 'Compliant';
                  const rowUpdating = updatingComplianceIds.has(v.id);

                  return (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setSelectedVehicleId(v.id)}
                          className="font-mono font-bold text-slate-900 hover:text-teal-700"
                        >
                          {v.regNo}
                        </button>
                        <div className="mt-0.5 text-[11px] text-slate-500 flex items-center gap-1">
                          <Smartphone className="h-3 w-3 text-slate-400" />
                          {v.gpsDeviceId || 'Phone GPS'}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">
                          {v.attachedOwnerName || '—'}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {v.attachedOwnerPhone || 'No phone'}
                          {v.attachedOwnerPan ? ` · PAN: ${v.attachedOwnerPan}` : ''}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">
                          {vt?.name ?? v.vehicleTypeId}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {[v.make, v.model, v.year].filter(Boolean).join(' ') || '—'} ·{' '}
                          {v.fuelType} · {v.seatingCapacity} seats
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800">
                          {vendor?.tradeName || vendor?.legalName || v.ownerVendorId}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {dutyDrv
                            ? `On Duty: ${dutyDrv.name}`
                            : defDrv
                            ? `Driver: ${defDrv.name}`
                            : 'No driver linked'}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        {rc ? (
                          <div>
                            <div className="font-medium text-emerald-700 truncate max-w-[170px]">
                              {rc.name} (v{rc.version})
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {rc.pricingMode === 'DISTANCE_SLAB' ? 'Distance Slab' : 'Zone Fixed'} ·{' '}
                              <Link
                                to={`/rate-cards?type=ATTACH_CAB&partyId=${rc.partyId}`}
                                className="text-teal-700 hover:underline"
                              >
                                View
                              </Link>
                            </div>
                          </div>
                        ) : (
                          <Link
                            to={`/rate-cards?type=ATTACH_CAB&partyId=${v.ownerVendorId}&new=1`}
                            className="inline-flex items-center gap-1 font-semibold text-amber-700 hover:text-amber-900 hover:underline"
                          >
                            <Plus className="h-3 w-3" />
                            Set Rate Card
                          </Link>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`text-[11px] font-semibold ${
                              v.status === 'Active' ? 'text-emerald-700' : 'text-slate-600'
                            }`}
                          >
                            {v.status}
                          </span>
                          <label
                            className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              isCompliant
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            } ${canToggleCompliance && !rowUpdating ? 'cursor-pointer' : 'opacity-70'}`}
                          >
                            {rowUpdating ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <input
                                type="checkbox"
                                checked={isCompliant}
                                disabled={!canToggleCompliance || rowUpdating}
                                onChange={(e) => void handleToggleCompliance(v, e.target.checked)}
                                className="h-3 w-3 rounded border-slate-300 text-emerald-600"
                              />
                            )}
                            <span>{isCompliant ? 'Compliant' : 'Non-Compliant'}</span>
                          </label>
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedVehicleId(v.id)}
                            title="Inspect attach cab, docs & duty check-in"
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
                              title="Edit attach cab"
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
      </div>

      {/* Modals & Drawers */}
      <VehicleFormModal
        isOpen={formOpen}
        editingVehicle={editingVehicle}
        defaultOwnershipType="ATTACHED"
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
            title: `Attach Cab ${saved.regNo} saved`,
            description: saved.allocatable
              ? 'Ready for Roster allocation & rate card mapping.'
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
        onBlockDates={() => {
          setSelectedVehicleId(null);
          showToast({
            variant: 'info',
            title: 'Manage availability blocks inside Vehicles → Availability Calendar',
          });
        }}
        onRefresh={loadData}
      />
    </div>
  );
};
