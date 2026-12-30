import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Smartphone, X } from 'lucide-react';
import {
  evaluateVehicleCompliance,
  normalizeRegNo,
  saveVehicle,
} from '../../services/fleet.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type {
  DriverRecord,
  DriverVehicleMappingRecord,
  FleetComplianceStatus,
  VehicleOwnershipType,
  VehicleRecord,
  VehicleStatus,
} from '../../types/fleet';
import type { FuelType, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { VendorDocumentRecord } from '../../types/vendor';

interface VehicleFormModalProps {
  isOpen: boolean;
  editingVehicle: VehicleRecord | null;
  defaultOwnershipType?: VehicleOwnershipType;
  currentUser: UserRecord;
  vendors: VendorRecord[];
  vehicleTypes: VehicleTypeRecord[];
  clients: ClientRecord[];
  zones: ZoneRecord[];
  drivers: DriverRecord[];
  documents: VendorDocumentRecord[];
  existingVehicles: VehicleRecord[];
  existingMappings: DriverVehicleMappingRecord[];
  onClose: () => void;
  onSaved: (vehicle: VehicleRecord) => Promise<void>;
}

const FUEL_OPTIONS: FuelType[] = ['PETROL', 'DIESEL', 'CNG', 'EV', 'HYBRID'];
const STATUS_OPTIONS: VehicleStatus[] = ['Active', 'Under Maintenance', 'Inactive', 'Blocked'];

export const VehicleFormModal: React.FC<VehicleFormModalProps> = ({
  isOpen,
  editingVehicle,
  defaultOwnershipType = 'OWN',
  currentUser,
  vendors,
  vehicleTypes,
  clients,
  zones,
  drivers,
  documents,
  existingVehicles,
  existingMappings,
  onClose,
  onSaved,
}) => {
  const [regNo, setRegNo] = useState('');
  const [vehicleTypeId, setVehicleTypeId] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState<string>('2024');
  const [fuelType, setFuelType] = useState<FuelType>('DIESEL');
  const [seatingCapacity, setSeatingCapacity] = useState<number>(4);
  const [colour, setColour] = useState('');
  const [ownerVendorId, setOwnerVendorId] = useState('');
  const [ownershipType, setOwnershipType] = useState<VehicleOwnershipType>(defaultOwnershipType);
  const [attachedOwnerName, setAttachedOwnerName] = useState('');
  const [attachedOwnerPhone, setAttachedOwnerPhone] = useState('');
  const [attachedOwnerPan, setAttachedOwnerPan] = useState('');
  const [attachedOwnerAddress, setAttachedOwnerAddress] = useState('');
  const [gpsDeviceId, setGpsDeviceId] = useState('');
  const [status, setStatus] = useState<VehicleStatus>('Active');
  const [complianceStatus, setComplianceStatus] = useState<FleetComplianceStatus>('Compliant');
  const [assignedClientIds, setAssignedClientIds] = useState<string[]>([]);
  const [assignedZoneIds, setAssignedZoneIds] = useState<string[]>([]);
  const [defaultDriverId, setDefaultDriverId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeVendors = useMemo(
    () => vendors.filter((v) => !v.isDeleted),
    [vendors]
  );

  const activeVehicleTypes = useMemo(
    () => vehicleTypes.filter((vt) => !vt.isDeleted && vt.status === 'active'),
    [vehicleTypes]
  );

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (editingVehicle) {
      setRegNo(editingVehicle.regNo);
      setVehicleTypeId(editingVehicle.vehicleTypeId);
      setMake(editingVehicle.make ?? '');
      setModel(editingVehicle.model ?? '');
      setYear(editingVehicle.year ? String(editingVehicle.year) : '');
      setFuelType(editingVehicle.fuelType);
      setSeatingCapacity(editingVehicle.seatingCapacity);
      setColour(editingVehicle.colour ?? '');
      setOwnerVendorId(editingVehicle.ownerVendorId);
      setOwnershipType(editingVehicle.ownershipType ?? 'OWN');
      setAttachedOwnerName(editingVehicle.attachedOwnerName ?? '');
      setAttachedOwnerPhone(editingVehicle.attachedOwnerPhone ?? '');
      setAttachedOwnerPan(editingVehicle.attachedOwnerPan ?? '');
      setAttachedOwnerAddress(editingVehicle.attachedOwnerAddress ?? '');
      setGpsDeviceId(editingVehicle.gpsDeviceId ?? '');
      setStatus(editingVehicle.status);
      setComplianceStatus(editingVehicle.complianceStatus);
      setAssignedClientIds(editingVehicle.assignedClientIds ?? []);
      setAssignedZoneIds(editingVehicle.assignedZoneIds ?? []);
      setDefaultDriverId(editingVehicle.defaultDriverId ?? '');
      setNotes(editingVehicle.notes ?? '');
    } else {
      const firstVt = activeVehicleTypes[0];
      const defaultOwner =
        currentUser.orgType === 'subvendor' || currentUser.orgType === 'vendor'
          ? currentUser.orgId
          : activeVendors[0]?.id ?? '';
      setRegNo('');
      setVehicleTypeId(firstVt?.id ?? '');
      setMake('');
      setModel('');
      setYear('2024');
      setFuelType(firstVt?.fuelType ?? 'DIESEL');
      setSeatingCapacity(firstVt?.usableSeats ?? 4);
      setColour('White');
      setOwnerVendorId(defaultOwner);
      setOwnershipType(defaultOwnershipType);
      setAttachedOwnerName('');
      setAttachedOwnerPhone('');
      setAttachedOwnerPan('');
      setAttachedOwnerAddress('');
      setGpsDeviceId('');
      setStatus('Active');
      setComplianceStatus('Compliant');
      setAssignedClientIds([]);
      setAssignedZoneIds([]);
      setDefaultDriverId('');
      setNotes('');
    }
  }, [isOpen, editingVehicle, defaultOwnershipType, activeVehicleTypes, activeVendors, currentUser]);

  const ownerScopedDrivers = useMemo(() => {
    if (!ownerVendorId) return drivers.filter((d) => !d.isDeleted);
    return drivers.filter((d) => !d.isDeleted && d.ownerVendorId === ownerVendorId);
  }, [drivers, ownerVendorId]);

  const visibleZones = useMemo(() => {
    if (assignedClientIds.length === 0) return zones.filter((z) => !z.isDeleted);
    return zones.filter((z) => !z.isDeleted && assignedClientIds.includes(z.clientId));
  }, [zones, assignedClientIds]);

  const previewEval = useMemo(() => {
    return evaluateVehicleCompliance(
      {
        id: editingVehicle?.id ?? 'preview',
        status,
        complianceStatus,
      },
      documents
    );
  }, [editingVehicle, status, complianceStatus, documents]);

  if (!isOpen) return null;

  const handleVehicleTypeChange = (vtId: string) => {
    setVehicleTypeId(vtId);
    const vt = vehicleTypes.find((item) => item.id === vtId);
    if (vt && !editingVehicle) {
      setFuelType(vt.fuelType);
      setSeatingCapacity(vt.usableSeats);
    }
  };

  const toggleId = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser.uid) return;
    setError(null);
    setSaving(true);
    try {
      const saved = await saveVehicle(
        currentUser.uid,
        {
          regNo,
          vehicleTypeId,
          make,
          model,
          year: year ? Number(year) : null,
          fuelType,
          seatingCapacity: Number(seatingCapacity) || 4,
          colour,
          ownerVendorId,
          ownershipType,
          attachedOwnerName: ownershipType === 'ATTACHED' ? attachedOwnerName : '',
          attachedOwnerPhone: ownershipType === 'ATTACHED' ? attachedOwnerPhone : '',
          attachedOwnerPan: ownershipType === 'ATTACHED' ? attachedOwnerPan : '',
          attachedOwnerAddress: ownershipType === 'ATTACHED' ? attachedOwnerAddress : '',
          gpsDeviceId,
          status,
          complianceStatus,
          assignedClientIds,
          assignedZoneIds,
          defaultDriverId: defaultDriverId || null,
          notes,
        },
        {
          editingVehicle,
          vendors: activeVendors,
          drivers,
          documents,
          existingVehicles,
          existingMappings,
        }
      );
      await onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save vehicle.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white shadow-xl flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {editingVehicle
                ? `Edit ${ownershipType === 'ATTACHED' ? 'Attach Cab' : 'Vehicle'} — ${editingVehicle.regNo}`
                : ownershipType === 'ATTACHED'
                ? 'Add Attach Cab'
                : 'Add New Cab / Vehicle'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {ownershipType === 'ATTACHED'
                ? 'Register an attached owner-operated cab, owner contact details, vendor operator, and default driver.'
                : 'Register cab specifications, owner vendor, client/zone coverage, and default driver.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {!previewEval.allocatable && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  Roster Allocation Guard: This cab will be saved as &ldquo;Not Allocatable&rdquo;
                </p>
                <p className="mt-0.5 text-amber-800">{previewEval.blockingReasons.join(' • ')}</p>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {/* Core Identity & Specs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Registration Number <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={regNo}
                onChange={(e) => setRegNo(normalizeRegNo(e.target.value))}
                placeholder="DL01AB1234"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase font-mono focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Vehicle Type <span className="text-rose-500">*</span>
              </label>
              <select
                required
                value={vehicleTypeId}
                onChange={(e) => handleVehicleTypeChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                <option value="">Select vehicle type</option>
                {activeVehicleTypes.map((vt) => (
                  <option key={vt.id} value={vt.id}>
                    {vt.name} ({vt.usableSeats} usable / {vt.totalSeats} total)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {ownershipType === 'ATTACHED' ? 'Attached Under Vendor *' : 'Owner Vendor / Sub-vendor *'}
              </label>
              <select
                required
                value={ownerVendorId}
                onChange={(e) => setOwnerVendorId(e.target.value)}
                disabled={currentUser.orgType === 'subvendor'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
              >
                <option value="">Select owner operator</option>
                {activeVendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.legalName} ({v.code}){v.level === 'subvendor' ? ' — Sub-vendor' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Ownership Type & Attach Cab Owner Details */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-800">Cab Ownership Type</p>
                <p className="text-[11px] text-slate-500">
                  Mark as Attach Cab to configure a cab-specific rate card and generate daily Attach Cab billing sheets.
                </p>
              </div>
              <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5">
                <button
                  type="button"
                  onClick={() => setOwnershipType('OWN')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    ownershipType === 'OWN'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Vendor Fleet
                </button>
                <button
                  type="button"
                  onClick={() => setOwnershipType('ATTACHED')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    ownershipType === 'ATTACHED'
                      ? 'bg-teal-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Attach Cab
                </button>
              </div>
            </div>

            {ownershipType === 'ATTACHED' && (
              <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Cab Owner Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={attachedOwnerName}
                    onChange={(e) => setAttachedOwnerName(e.target.value)}
                    placeholder="e.g. Ramesh Kumar"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Owner Phone <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={attachedOwnerPhone}
                    onChange={(e) => setAttachedOwnerPhone(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Owner PAN (Optional)
                  </label>
                  <input
                    type="text"
                    value={attachedOwnerPan}
                    onChange={(e) => setAttachedOwnerPan(e.target.value.toUpperCase())}
                    placeholder="ABCDE1234F"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono uppercase focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Owner Address (Optional)
                  </label>
                  <input
                    type="text"
                    value={attachedOwnerAddress}
                    onChange={(e) => setAttachedOwnerAddress(e.target.value)}
                    placeholder="City / Locality"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Make</label>
              <input
                type="text"
                value={make}
                onChange={(e) => setMake(e.target.value)}
                placeholder="Maruti"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Model</label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="Dzire"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Year</label>
              <input
                type="number"
                min={1995}
                max={2035}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder="2024"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Fuel Type</label>
              <select
                value={fuelType}
                onChange={(e) => setFuelType(e.target.value as FuelType)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                {FUEL_OPTIONS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Seats</label>
              <input
                type="number"
                min={1}
                max={80}
                required
                value={seatingCapacity}
                onChange={(e) => setSeatingCapacity(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          {/* Status, Compliance, Colour, GPS & Default Driver */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Colour</label>
              <input
                type="text"
                value={colour}
                onChange={(e) => setColour(e.target.value)}
                placeholder="White"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Cab Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as VehicleStatus)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                {STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Compliance Gate
              </label>
              <select
                value={complianceStatus}
                onChange={(e) => setComplianceStatus(e.target.value as FleetComplianceStatus)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                <option value="Compliant">Compliant</option>
                <option value="Pending Compliance">Pending Compliance</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Driver
              </label>
              <select
                value={defaultDriverId}
                onChange={(e) => setDefaultDriverId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                <option value="">Unassigned</option>
                {ownerScopedDrivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.phone})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 grid grid-cols-1 gap-4 sm:grid-cols-2 items-center">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                GPS Device ID (Optional)
              </label>
              <input
                type="text"
                value={gpsDeviceId}
                onChange={(e) => setGpsDeviceId(e.target.value)}
                placeholder="Optional hardware tracker ID"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div className="flex items-start gap-2.5 text-xs text-slate-600">
              <Smartphone className="h-4 w-4 text-teal-600 shrink-0 mt-0.5" />
              <p>
                No dedicated GPS hardware required. Live tracking streams from the assigned
                driver&apos;s phone once they complete daily duty check-in in the Driver App.
              </p>
            </div>
          </div>

          {/* Assigned Clients & Zones */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 p-3.5">
              <p className="text-xs font-semibold text-slate-800 mb-2">
                Assigned Clients ({assignedClientIds.length})
              </p>
              <div className="max-h-36 overflow-y-auto space-y-1.5">
                {clients.length === 0 ? (
                  <p className="text-xs text-slate-400">No clients available in scope.</p>
                ) : (
                  clients.map((c) => (
                    <label
                      key={c.id}
                      className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={assignedClientIds.includes(c.id)}
                        onChange={() =>
                          toggleId(assignedClientIds, c.id, setAssignedClientIds)
                        }
                        className="rounded border-slate-300"
                      />
                      <span className="truncate">
                        {c.name} ({c.code})
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 p-3.5">
              <p className="text-xs font-semibold text-slate-800 mb-2">
                Assigned Zones ({assignedZoneIds.length})
              </p>
              <div className="max-h-36 overflow-y-auto space-y-1.5">
                {visibleZones.length === 0 ? (
                  <p className="text-xs text-slate-400">No matching zones available.</p>
                ) : (
                  visibleZones.map((z) => (
                    <label
                      key={z.id}
                      className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={assignedZoneIds.includes(z.id)}
                        onChange={() => toggleId(assignedZoneIds, z.id, setAssignedZoneIds)}
                        className="rounded border-slate-300"
                      />
                      <span className="truncate">
                        {z.name} ({z.code})
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks / Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional induction notes, permits, or cab condition details"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>
        </form>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={(e) => void handleSubmit(e)}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? 'Saving…' : editingVehicle ? 'Save Changes' : 'Create Vehicle'}
          </button>
        </div>
      </div>
    </div>
  );
};
