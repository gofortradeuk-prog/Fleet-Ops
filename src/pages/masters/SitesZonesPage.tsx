import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Building,
  Car,
  Clock,
  Compass,
  Database,
  Download,
  Edit3,
  MapPin,
  Plus,
  Power,
  Search,
  Upload,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { ShiftFormModal } from '../../components/masters/ShiftFormModal';
import { SiteFormModal } from '../../components/masters/SiteFormModal';
import { VehicleTypeFormModal } from '../../components/masters/VehicleTypeFormModal';
import { ZoneFormModal } from '../../components/masters/ZoneFormModal';
import { ExcelUploadModal } from '../../components/ui/ExcelUploadModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { exportToExcel } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  bulkImportPincodeZoneMapping,
  bulkImportShifts,
  bulkImportSites,
  bulkImportVehicleTypes,
  bulkImportZones,
  listClients,
  listShifts,
  listSites,
  listVehicleTypes,
  listZones,
  resolveAddressToZone,
  seedSampleMasters,
  toggleShiftStatus,
  toggleSiteStatus,
  toggleVehicleTypeStatus,
  toggleZoneStatus,
} from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';
import type {
  ShiftRecord,
  SiteRecord,
  VehicleTypeRecord,
  ZoneRecord,
} from '../../types/masters';

type TabKey = 'sites' | 'zones' | 'shifts' | 'vehicle-types';

export const SitesZonesPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab = (searchParams.get('tab') as TabKey) || 'sites';
  const setTab = (t: TabKey) => {
    setSearchParams({ tab: t });
    setPage(1);
  };

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'active' | 'inactive'>('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  // Modals
  const [siteModal, setSiteModal] = useState<{ open: boolean; mode: 'create' | 'edit'; item: SiteRecord | null }>({ open: false, mode: 'create', item: null });
  const [zoneModal, setZoneModal] = useState<{ open: boolean; mode: 'create' | 'edit'; item: ZoneRecord | null }>({ open: false, mode: 'create', item: null });
  const [shiftModal, setShiftModal] = useState<{ open: boolean; mode: 'create' | 'edit'; item: ShiftRecord | null }>({ open: false, mode: 'create', item: null });
  const [vtModal, setVtModal] = useState<{ open: boolean; mode: 'create' | 'edit'; item: VehicleTypeRecord | null }>({ open: false, mode: 'create', item: null });

  const [bulkUploadTab, setBulkUploadTab] = useState<TabKey | 'zone-mapping' | null>(null);
  const [pendingToggle, setPendingToggle] = useState<{
    kind: 'site' | 'zone' | 'shift' | 'vt';
    label: string;
    isActive: boolean;
    onExecute: () => Promise<void>;
  } | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);

  // Interactive Zone Lookup Tester state
  const [lookupClientId, setLookupClientId] = useState('');
  const [lookupPincode, setLookupPincode] = useState('');
  const [lookupArea, setLookupArea] = useState('');

  const loadAll = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const [cList, sList, zList, shList, vtList] = await Promise.all([
        listClients(userProfile),
        listSites(userProfile),
        listZones(userProfile),
        listShifts(userProfile),
        listVehicleTypes(),
      ]);
      setClients(cList);
      setSites(sList);
      setZones(zList);
      setShifts(shList);
      setVehicleTypes(vtList);
      if (!lookupClientId && cList[0]) {
        setLookupClientId(cList[0].id);
      }
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile, lookupClientId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const clientNameMap = useMemo(
    () => Object.fromEntries(clients.map((c) => [c.id, `${c.name} (${c.code})`])),
    [clients]
  );
  const zoneNameMap = useMemo(
    () => Object.fromEntries(zones.map((z) => [z.id, `${z.name} (${z.code})`])),
    [zones]
  );

  const isAdminUser =
    userProfile?.role === 'SUPER_ADMIN' || userProfile?.role === 'ADMIN';

  const handleSeedDemo = async () => {
    if (!userProfile?.uid) return;
    setSeeding(true);
    try {
      const res = await seedSampleMasters(userProfile.uid, clients);
      showToast({
        variant: 'success',
        title: 'Sample masters seeded',
        description: `Created ${res.createdCounts}.`,
      });
      await loadAll();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Seed failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSeeding(false);
    }
  };

  // Filtered datasets
  const filteredSites = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sites.filter((s) => {
      if (clientFilter !== 'ALL' && s.clientId !== clientFilter) return false;
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (q && !`${s.name} ${s.address}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [sites, search, clientFilter, statusFilter]);

  const filteredZones = useMemo(() => {
    const q = search.trim().toLowerCase();
    return zones.filter((z) => {
      if (clientFilter !== 'ALL' && z.clientId !== clientFilter) return false;
      if (statusFilter !== 'ALL' && z.status !== statusFilter) return false;
      if (
        q &&
        !`${z.name} ${z.code} ${z.city || ''} ${(z.pincodes || []).join(' ')} ${(z.areas || []).join(' ')}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [zones, search, clientFilter, statusFilter]);

  const filteredShifts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shifts.filter((s) => {
      if (clientFilter !== 'ALL' && s.clientId !== clientFilter) return false;
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (q && !`${s.name} ${s.loginTime} ${s.logoutTime}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [shifts, search, clientFilter, statusFilter]);

  const filteredVehicleTypes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicleTypes.filter((vt) => {
      if (statusFilter !== 'ALL' && vt.status !== statusFilter) return false;
      if (q && !`${vt.name} ${vt.code} ${vt.fuelType}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [vehicleTypes, search, statusFilter]);

  const activeListCount =
    activeTab === 'sites'
      ? filteredSites.length
      : activeTab === 'zones'
      ? filteredZones.length
      : activeTab === 'shifts'
      ? filteredShifts.length
      : filteredVehicleTypes.length;

  const totalPages = Math.max(1, Math.ceil(activeListCount / pageSize));
  const sliceRange = [(page - 1) * pageSize, page * pageSize] as const;

  const lookupResult = useMemo(() => {
    if (!lookupClientId || (!lookupPincode.trim() && !lookupArea.trim())) return null;
    return resolveAddressToZone(zones, lookupClientId, {
      pincode: lookupPincode,
      area: lookupArea,
    });
  }, [zones, lookupClientId, lookupPincode, lookupArea]);

  const handleExportCurrentTab = () => {
    if (activeTab === 'sites') {
      exportToExcel(
        filteredSites.map((s) => ({
          Client: clientNameMap[s.clientId] || s.clientId,
          Name: s.name,
          Address: s.address,
          Latitude: s.lat,
          Longitude: s.lng,
          Zone: zoneNameMap[s.zoneId] || '',
          Status: s.status,
        })),
        'Sites',
        'fleetops_sites'
      );
    } else if (activeTab === 'zones') {
      exportToExcel(
        filteredZones.map((z) => ({
          Client: clientNameMap[z.clientId] || z.clientId,
          City: z.city || '',
          Name: z.name,
          Code: z.code,
          'Min Km': z.distanceBand?.minKm ?? 0,
          'Max Km': z.distanceBand?.maxKm ?? 0,
          'Pricing Model': z.pricingModel || 'SITE_TO_ZONE',
          'Guard Mandatory': z.guardMandatory ? 'Yes' : 'No',
          Pincodes: (z.pincodes || []).join(', '),
          Areas: (z.areas || []).join(', '),
          Status: z.status,
        })),
        'Zones',
        'fleetops_zones'
      );
    } else if (activeTab === 'shifts') {
      exportToExcel(
        filteredShifts.map((s) => ({
          Client: clientNameMap[s.clientId] || s.clientId,
          Name: s.name,
          'Login Time': s.loginTime,
          'Logout Time': s.logoutTime,
          'Trip Type': s.tripType,
          'Night Flag': s.nightFlag ? 'Yes' : 'No',
          Days: (s.days || []).join(', '),
          'Buffer (mins)': s.bufferMinutes ?? 30,
          Status: s.status,
        })),
        'Shifts',
        'fleetops_shifts'
      );
    } else {
      exportToExcel(
        filteredVehicleTypes.map((vt) => ({
          Name: vt.name,
          Code: vt.code,
          'Total Seats': vt.totalSeats,
          'Usable Seats': vt.usableSeats,
          'Fuel Type': vt.fuelType,
          AC: vt.ac ? 'Yes' : 'No',
          Status: vt.status,
        })),
        'VehicleTypes',
        'fleetops_vehicle_types'
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Sites, Zones, Shifts & Vehicle Types
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Configure client campuses, pincode-mapped pricing zones, shift timings, and cab categories.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdminUser && (
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedDemo}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
            >
              <Database className="h-3.5 w-3.5" />
              {seeding ? 'Seeding…' : 'Seed Sample Masters'}
            </button>
          )}
          <Can module="sitesZones" action="export">
            <button
              type="button"
              onClick={handleExportCurrentTab}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export
            </button>
          </Can>
          <Can module="sitesZones" action="create">
            <button
              type="button"
              onClick={() => setBulkUploadTab(activeTab)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" />
              Bulk Upload
            </button>
            <button
              type="button"
              onClick={() => {
                if (activeTab === 'sites') setSiteModal({ open: true, mode: 'create', item: null });
                else if (activeTab === 'zones') setZoneModal({ open: true, mode: 'create', item: null });
                else if (activeTab === 'shifts') setShiftModal({ open: true, mode: 'create', item: null });
                else setVtModal({ open: true, mode: 'create', item: null });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              {activeTab === 'sites'
                ? 'Add Site'
                : activeTab === 'zones'
                ? 'Add Zone'
                : activeTab === 'shifts'
                ? 'Add Shift'
                : 'Add Vehicle Type'}
            </button>
          </Can>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 w-fit">
        {[
          { key: 'sites' as const, label: 'Sites / Offices', icon: Building, count: sites.length },
          { key: 'zones' as const, label: 'Zones & Mapping', icon: MapPin, count: zones.length },
          { key: 'shifts' as const, label: 'Shifts', icon: Clock, count: shifts.length },
          { key: 'vehicle-types' as const, label: 'Vehicle Types', icon: Car, count: vehicleTypes.length },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setTab(tab.key)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              <span className={`tabular-nums ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Zone Mapping & Lookup Bar (Visible on Zones tab) */}
      {activeTab === 'zones' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-col justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Pincode → Zone Mapping Tool
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Upload a mapping Excel sheet (<span className="font-mono">Client Code, Zone Code, Pincode, Area</span>) to automatically attach pincodes and localities to existing zones.
              </p>
            </div>
            <div>
              <Can module="sitesZones" action="create">
                <button
                  type="button"
                  onClick={() => setBulkUploadTab('zone-mapping')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload Pincode → Zone Mapping
                </button>
              </Can>
            </div>
          </div>

          <div className="border-t pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5 border-slate-200 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Compass className="h-4 w-4 text-blue-600" />
              Test Address / Pincode Resolution
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                value={lookupClientId}
                onChange={(e) => setLookupClientId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Select client…</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={lookupPincode}
                onChange={(e) => setLookupPincode(e.target.value)}
                placeholder="Pincode (e.g. 560103)"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                value={lookupArea}
                onChange={(e) => setLookupArea(e.target.value)}
                placeholder="or Area (e.g. Whitefield)"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="text-xs text-slate-600">
              {lookupPincode.trim() || lookupArea.trim() ? (
                lookupResult ? (
                  <span className="font-medium text-emerald-700">
                    Matched: {lookupResult.name} ({lookupResult.code}) ·{' '}
                    {lookupResult.distanceBand.minKm}–{lookupResult.distanceBand.maxKm} km ·{' '}
                    {lookupResult.pricingModel === 'ZONE_TO_ZONE'
                      ? 'Zone-to-Zone pricing'
                      : 'Site-to-Zone pricing'}
                  </span>
                ) : (
                  <span className="text-amber-700">
                    No active zone matched that pincode or area for the selected client.
                  </span>
                )
              ) : (
                <span className="text-slate-400">
                  Enter a pincode or area name to preview zone mapping.
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Search & Filters */}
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
            placeholder="Search…"
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeTab !== 'vehicle-types' && (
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
          )}

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['ALL', 'active', 'inactive'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(st);
                  setPage(1);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {st === 'ALL' ? 'All' : st === 'active' ? 'Active' : 'Inactive'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Data Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-10 rounded bg-slate-100" />
            ))}
          </div>
        ) : activeListCount === 0 ? (
          <div className="py-14 px-6 text-center">
            <p className="text-sm font-semibold text-slate-900">No records found</p>
            <p className="mt-1 text-xs text-slate-500">
              Add a record manually, upload via Excel, or click &ldquo;Seed Sample Masters&rdquo; if you are an admin.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              {activeTab === 'sites' && (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <th className="py-3 pl-5 pr-3">Site</th>
                      <th className="px-3 py-3">Client</th>
                      <th className="px-3 py-3">Zone</th>
                      <th className="px-3 py-3">Coordinates</th>
                      <th className="px-3 py-3">Security Rules</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredSites.slice(sliceRange[0], sliceRange[1]).map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="py-3 pl-5 pr-3">
                          <div className="font-medium text-slate-900">{s.name}</div>
                          <div className="text-xs text-slate-500 max-w-[260px] truncate">
                            {s.address}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-700">
                          {clientNameMap[s.clientId] || s.clientId}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-700">
                          {zoneNameMap[s.zoneId] || 'Unassigned'}
                        </td>
                        <td className="px-3 py-3 text-xs font-mono tabular-nums text-slate-600">
                          {s.lat.toFixed(4)}, {s.lng.toFixed(4)}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600">
                          {s.rules?.escortMandatoryNight ? 'Night Guard · ' : ''}
                          {s.rules?.otpBoardingRequired ? 'OTP · ' : ''}
                          <span className="tabular-nums">
                            {s.rules?.geofenceRadiusMeters ?? 250}m
                          </span>
                        </td>
                        <td className="px-3 py-3 text-xs font-medium">
                          <span
                            className={
                              s.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                            }
                          >
                            {s.status === 'active' ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Can module="sitesZones" action="edit">
                              <button
                                type="button"
                                onClick={() =>
                                  setSiteModal({ open: true, mode: 'edit', item: s })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                Edit
                              </button>
                            </Can>
                            <Can module="sitesZones" action="delete">
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingToggle({
                                    kind: 'site',
                                    label: s.name,
                                    isActive: s.status === 'active',
                                    onExecute: async () => {
                                      if (!userProfile?.uid) return;
                                      await toggleSiteStatus(
                                        userProfile.uid,
                                        s,
                                        s.status === 'active' ? 'inactive' : 'active'
                                      );
                                      await loadAll();
                                    },
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Power className="h-3.5 w-3.5" />
                                {s.status === 'active' ? 'Deactivate' : 'Activate'}
                              </button>
                            </Can>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'zones' && (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <th className="py-3 pl-5 pr-3">Zone</th>
                      <th className="px-3 py-3">Client / City</th>
                      <th className="px-3 py-3">Distance Band</th>
                      <th className="px-3 py-3">Pricing Model</th>
                      <th className="px-3 py-3">Mapped Pincodes & Areas</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredZones.slice(sliceRange[0], sliceRange[1]).map((z) => (
                      <tr key={z.id} className="hover:bg-slate-50/70">
                        <td className="py-3 pl-5 pr-3">
                          <div className="font-medium text-slate-900">{z.name}</div>
                          <div className="text-xs font-mono text-slate-500">{z.code}</div>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-700">
                          <div>{clientNameMap[z.clientId] || z.clientId}</div>
                          <div className="text-slate-400">{z.city || '—'}</div>
                        </td>
                        <td className="px-3 py-3 text-xs tabular-nums text-slate-700">
                          {z.distanceBand?.minKm ?? 0}–{z.distanceBand?.maxKm ?? 0} km
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600">
                          <div>{z.pricingModel === 'ZONE_TO_ZONE' ? 'Zone-to-Zone' : 'Site-to-Zone'}</div>
                          {z.guardMandatory && (
                            <span className="mt-1 inline-block rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Guard Mandatory
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600 max-w-[260px]">
                          <div className="font-mono truncate">
                            {(z.pincodes || []).join(', ') || 'No pincodes'}
                          </div>
                          <div className="text-slate-400 truncate">
                            {(z.areas || []).join(', ') || 'No areas'}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs font-medium">
                          <span
                            className={
                              z.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                            }
                          >
                            {z.status === 'active' ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Can module="sitesZones" action="edit">
                              <button
                                type="button"
                                onClick={() =>
                                  setZoneModal({ open: true, mode: 'edit', item: z })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                Edit
                              </button>
                            </Can>
                            <Can module="sitesZones" action="delete">
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingToggle({
                                    kind: 'zone',
                                    label: z.name,
                                    isActive: z.status === 'active',
                                    onExecute: async () => {
                                      if (!userProfile?.uid) return;
                                      await toggleZoneStatus(
                                        userProfile.uid,
                                        z,
                                        z.status === 'active' ? 'inactive' : 'active'
                                      );
                                      await loadAll();
                                    },
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Power className="h-3.5 w-3.5" />
                                {z.status === 'active' ? 'Deactivate' : 'Activate'}
                              </button>
                            </Can>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'shifts' && (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <th className="py-3 pl-5 pr-3">Shift</th>
                      <th className="px-3 py-3">Client</th>
                      <th className="px-3 py-3">Timings</th>
                      <th className="px-3 py-3">Trip Type</th>
                      <th className="px-3 py-3">Days & Buffer</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredShifts.slice(sliceRange[0], sliceRange[1]).map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="py-3 pl-5 pr-3">
                          <div className="font-medium text-slate-900">{s.name}</div>
                          {s.nightFlag && (
                            <div className="text-[11px] font-medium text-amber-700">
                              Night Shift Window
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-700">
                          {clientNameMap[s.clientId] || s.clientId}
                        </td>
                        <td className="px-3 py-3 text-xs font-mono tabular-nums text-slate-800">
                          {s.loginTime} – {s.logoutTime}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-700">{s.tripType}</td>
                        <td className="px-3 py-3 text-xs text-slate-600">
                          <div>{(s.days || []).join(', ')}</div>
                          <div className="text-slate-400 tabular-nums">
                            Buffer: {s.bufferMinutes ?? 30} min
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs font-medium">
                          <span
                            className={
                              s.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                            }
                          >
                            {s.status === 'active' ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Can module="sitesZones" action="edit">
                              <button
                                type="button"
                                onClick={() =>
                                  setShiftModal({ open: true, mode: 'edit', item: s })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                Edit
                              </button>
                            </Can>
                            <Can module="sitesZones" action="delete">
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingToggle({
                                    kind: 'shift',
                                    label: s.name,
                                    isActive: s.status === 'active',
                                    onExecute: async () => {
                                      if (!userProfile?.uid) return;
                                      await toggleShiftStatus(
                                        userProfile.uid,
                                        s,
                                        s.status === 'active' ? 'inactive' : 'active'
                                      );
                                      await loadAll();
                                    },
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Power className="h-3.5 w-3.5" />
                                {s.status === 'active' ? 'Deactivate' : 'Activate'}
                              </button>
                            </Can>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'vehicle-types' && (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <th className="py-3 pl-5 pr-3">Vehicle Type</th>
                      <th className="px-3 py-3">Code</th>
                      <th className="px-3 py-3">Seats (Total / Usable)</th>
                      <th className="px-3 py-3">Fuel</th>
                      <th className="px-3 py-3">AC</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredVehicleTypes.slice(sliceRange[0], sliceRange[1]).map((vt) => (
                      <tr key={vt.id} className="hover:bg-slate-50/70">
                        <td className="py-3 pl-5 pr-3 font-medium text-slate-900">
                          {vt.name}
                        </td>
                        <td className="px-3 py-3 text-xs font-mono text-slate-600">{vt.code}</td>
                        <td className="px-3 py-3 text-xs tabular-nums text-slate-700">
                          {vt.totalSeats} total ·{' '}
                          <span className="font-semibold text-slate-900">
                            {vt.usableSeats} usable
                          </span>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-700">{vt.fuelType}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">
                          {vt.ac ? 'AC' : 'Non-AC'}
                        </td>
                        <td className="px-3 py-3 text-xs font-medium">
                          <span
                            className={
                              vt.status === 'active' ? 'text-emerald-700' : 'text-slate-500'
                            }
                          >
                            {vt.status === 'active' ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Can module="sitesZones" action="edit">
                              <button
                                type="button"
                                onClick={() =>
                                  setVtModal({ open: true, mode: 'edit', item: vt })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                Edit
                              </button>
                            </Can>
                            <Can module="sitesZones" action="delete">
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingToggle({
                                    kind: 'vt',
                                    label: vt.name,
                                    isActive: vt.status === 'active',
                                    onExecute: async () => {
                                      if (!userProfile?.uid) return;
                                      await toggleVehicleTypeStatus(
                                        userProfile.uid,
                                        vt,
                                        vt.status === 'active' ? 'inactive' : 'active'
                                      );
                                      await loadAll();
                                    },
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Power className="h-3.5 w-3.5" />
                                {vt.status === 'active' ? 'Deactivate' : 'Activate'}
                              </button>
                            </Can>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-5 py-3 text-xs text-slate-600">
              <span className="tabular-nums">
                Showing {sliceRange[0] + 1}–{Math.min(sliceRange[1], activeListCount)} of{' '}
                {activeListCount}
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

      {/* Add/Edit Modals */}
      {userProfile?.uid && (
        <>
          <SiteFormModal
            isOpen={siteModal.open}
            mode={siteModal.mode}
            actorUid={userProfile.uid}
            editingSite={siteModal.item}
            clients={clients}
            zones={zones}
            shifts={shifts}
            onSaved={loadAll}
            onClose={() => setSiteModal({ open: false, mode: 'create', item: null })}
          />
          <ZoneFormModal
            isOpen={zoneModal.open}
            mode={zoneModal.mode}
            actorUid={userProfile.uid}
            editingZone={zoneModal.item}
            clients={clients}
            onSaved={loadAll}
            onClose={() => setZoneModal({ open: false, mode: 'create', item: null })}
          />
          <ShiftFormModal
            isOpen={shiftModal.open}
            mode={shiftModal.mode}
            actorUid={userProfile.uid}
            editingShift={shiftModal.item}
            clients={clients}
            onSaved={loadAll}
            onClose={() => setShiftModal({ open: false, mode: 'create', item: null })}
          />
          <VehicleTypeFormModal
            isOpen={vtModal.open}
            mode={vtModal.mode}
            actorUid={userProfile.uid}
            editingType={vtModal.item}
            onSaved={loadAll}
            onClose={() => setVtModal({ open: false, mode: 'create', item: null })}
          />

          {/* Dynamic Excel Upload Modals */}
          <ExcelUploadModal
            isOpen={bulkUploadTab === 'sites'}
            title="Bulk Import Sites"
            description="Upload client office sites using exact Client Code and Zone Code."
            templateHeaders={[
              'Client Code',
              'Site Name',
              'Address',
              'Latitude',
              'Longitude',
              'Zone Code',
              'Guard Night',
              'Geofence Meters',
            ]}
            templateSampleRows={[
              {
                'Client Code': clients[0]?.code || 'TECH01',
                'Site Name': 'Whitefield SEZ',
                Address: 'ITPL Main Rd, Whitefield, Bengaluru 560066',
                Latitude: 12.9855,
                Longitude: 77.7366,
                'Zone Code': zones[0]?.code || 'ZONE_B',
                'Guard Night': 'true',
                'Geofence Meters': 250,
              },
            ]}
            templateFilename="fleetops_sites_template"
            onImport={async (rows) => {
              const res = await bulkImportSites(userProfile.uid!, rows, clients, zones);
              showToast({
                variant: 'success',
                title: `Imported ${res.imported} sites`,
                description: res.skipped ? `${res.skipped} rows skipped.` : undefined,
              });
              await loadAll();
              return { summary: `${res.imported} imported` };
            }}
            onClose={() => setBulkUploadTab(null)}
          />

          <ExcelUploadModal
            isOpen={bulkUploadTab === 'zones'}
            title="Bulk Import Zones"
            description="Upload zones per client with comma-separated pincodes and areas."
            templateHeaders={[
              'Client Code',
              'City',
              'Zone Name',
              'Zone Code',
              'Min Km',
              'Max Km',
              'Pricing Model',
              'Guard Mandatory',
              'Pincodes',
              'Areas',
              'Description',
            ]}
            templateSampleRows={[
              {
                'Client Code': clients[0]?.code || 'TECH01',
                City: 'Bengaluru',
                'Zone Name': 'Zone D - South',
                'Zone Code': 'ZONE_D',
                'Min Km': 10,
                'Max Km': 20,
                'Pricing Model': 'SITE_TO_ZONE',
                'Guard Mandatory': 'false',
                Pincodes: '560076, 560078',
                Areas: 'JP Nagar, Bannerghatta Road',
                Description: 'South Bengaluru residential belt',
              },
            ]}
            templateFilename="fleetops_zones_template"
            onImport={async (rows) => {
              const res = await bulkImportZones(userProfile.uid!, rows, clients);
              showToast({
                variant: 'success',
                title: `Imported ${res.imported} zones`,
                description: res.skipped ? `${res.skipped} rows skipped.` : undefined,
              });
              await loadAll();
              return { summary: `${res.imported} imported` };
            }}
            onClose={() => setBulkUploadTab(null)}
          />

          <ExcelUploadModal
            isOpen={bulkUploadTab === 'zone-mapping'}
            title="Upload Pincode → Zone Mapping"
            description="Map pincodes and area names to existing zones for automated employee zone assignment."
            templateHeaders={['Client Code', 'Zone Code', 'Pincode', 'Area']}
            templateSampleRows={[
              {
                'Client Code': clients[0]?.code || 'TECH01',
                'Zone Code': zones[0]?.code || 'ZONE_A',
                Pincode: '560104',
                Area: 'Sarjapur Road',
              },
            ]}
            templateFilename="fleetops_pincode_zone_mapping_template"
            onImport={async (rows) => {
              const res = await bulkImportPincodeZoneMapping(
                userProfile.uid!,
                rows,
                clients,
                zones
              );
              showToast({
                variant: 'success',
                title: `Mapped ${res.mapped} entries across ${res.zonesUpdated} zone(s)`,
                description: res.skipped ? `${res.skipped} unmatched rows skipped.` : undefined,
              });
              await loadAll();
              return { summary: `${res.mapped} mapped` };
            }}
            onClose={() => setBulkUploadTab(null)}
          />

          <ExcelUploadModal
            isOpen={bulkUploadTab === 'shifts'}
            title="Bulk Import Shifts"
            description="Upload client login/logout shifts."
            templateHeaders={[
              'Client Code',
              'Shift Name',
              'Login Time',
              'Logout Time',
              'Trip Type',
              'Night Shift',
              'Days',
              'Buffer Minutes',
            ]}
            templateSampleRows={[
              {
                'Client Code': clients[0]?.code || 'TECH01',
                'Shift Name': 'APAC Early',
                'Login Time': '07:00',
                'Logout Time': '16:00',
                'Trip Type': 'BOTH',
                'Night Shift': 'false',
                Days: 'Mon,Tue,Wed,Thu,Fri',
                'Buffer Minutes': 30,
              },
            ]}
            templateFilename="fleetops_shifts_template"
            onImport={async (rows) => {
              const res = await bulkImportShifts(userProfile.uid!, rows, clients);
              showToast({
                variant: 'success',
                title: `Imported ${res.imported} shifts`,
                description: res.skipped ? `${res.skipped} rows skipped.` : undefined,
              });
              await loadAll();
              return { summary: `${res.imported} imported` };
            }}
            onClose={() => setBulkUploadTab(null)}
          />

          <ExcelUploadModal
            isOpen={bulkUploadTab === 'vehicle-types'}
            title="Bulk Import Vehicle Types"
            description="Upload cab categories with total and usable seat capacities."
            templateHeaders={['Name', 'Code', 'Total Seats', 'Usable Seats', 'Fuel Type', 'AC']}
            templateSampleRows={[
              {
                Name: 'EV SUV (Atto 3)',
                Code: 'EV_SUV',
                'Total Seats': 5,
                'Usable Seats': 4,
                'Fuel Type': 'EV',
                AC: 'true',
              },
            ]}
            templateFilename="fleetops_vehicle_types_template"
            onImport={async (rows) => {
              const res = await bulkImportVehicleTypes(userProfile.uid!, rows);
              showToast({
                variant: 'success',
                title: `Imported ${res.imported} vehicle types`,
                description: res.skipped ? `${res.skipped} rows skipped.` : undefined,
              });
              await loadAll();
              return { summary: `${res.imported} imported` };
            }}
            onClose={() => setBulkUploadTab(null)}
          />
        </>
      )}

      <ConfirmDialog
        open={Boolean(pendingToggle)}
        title={
          pendingToggle?.isActive
            ? `Deactivate ${pendingToggle?.label}?`
            : `Activate ${pendingToggle?.label}?`
        }
        description={
          pendingToggle?.isActive
            ? 'Deactivated records are excluded from new roster generation and rate mapping.'
            : 'Re-enables this record across active routing and scheduling.'
        }
        confirmLabel={pendingToggle?.isActive ? 'Deactivate' : 'Activate'}
        variant={pendingToggle?.isActive ? 'danger' : 'primary'}
        loading={togglingStatus}
        onCancel={() => setPendingToggle(null)}
        onConfirm={async () => {
          if (!pendingToggle) return;
          setTogglingStatus(true);
          try {
            await pendingToggle.onExecute();
            setPendingToggle(null);
          } catch (err) {
            showToast({
              variant: 'error',
              title: 'Status update failed',
              description: extractFriendlyErrorMessage(err),
            });
          } finally {
            setTogglingStatus(false);
          }
        }}
      />
    </div>
  );
};
