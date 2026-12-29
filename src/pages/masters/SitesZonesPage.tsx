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
import { PincodeZoneUploadModal } from '../../components/masters/PincodeZoneUploadModal';
import { ShiftFormModal } from '../../components/masters/ShiftFormModal';
import { SiteFormModal } from '../../components/masters/SiteFormModal';
import { VehicleTypeFormModal } from '../../components/masters/VehicleTypeFormModal';
import { ZoneFormModal } from '../../components/masters/ZoneFormModal';
import { ExcelUploadModal } from '../../components/ui/ExcelUploadModal';
import { useAuth } from '../../context/AuthContext';
import { useDefaultLocation } from '../../context/LocationContext';
import { useToast } from '../../context/ToastContext';
import {
  downloadExcelTemplate,
  exportToExcel,
  SHIFT_HEADER_FIELDS,
  SITE_HEADER_FIELDS,
  VEHICLE_TYPE_HEADER_FIELDS,
  ZONE_HEADER_FIELDS,
} from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { NCR_STANDARD_ZONES_DISPLAY } from '../../lib/locationDefaults';
import {
  bulkImportShifts,
  bulkImportSites,
  bulkImportVehicleTypes,
  bulkImportZones,
  DELHI_NCR_PINCODE_ZONE_TEMPLATE_HEADERS,
  DELHI_NCR_PINCODE_ZONE_TEMPLATE_ROWS,
  ensureStandardNcrZones,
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
  const { location: defaultLocation } = useDefaultLocation();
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
  const [addingNcrZones, setAddingNcrZones] = useState(false);
  const [viewingZone, setViewingZone] = useState<ZoneRecord | null>(null);
  const [viewingZoneSearch, setViewingZoneSearch] = useState('');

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

  const targetNcrClient = useMemo(() => {
    if (clientFilter !== 'ALL') {
      return clients.find((c) => c.id === clientFilter) ?? null;
    }
    if (lookupClientId) {
      return clients.find((c) => c.id === lookupClientId) ?? null;
    }
    return clients[0] ?? null;
  }, [clients, clientFilter, lookupClientId]);

  const missingNcrCodes = useMemo(() => {
    if (!targetNcrClient) return NCR_STANDARD_ZONES_DISPLAY.map((s) => s.code);
    const existingCodes = new Set(
      zones
        .filter((z) => !z.isDeleted && z.clientId === targetNcrClient.id)
        .map((z) => z.code.trim().toUpperCase())
    );
    return NCR_STANDARD_ZONES_DISPLAY.filter((s) => !existingCodes.has(s.code)).map((s) => s.code);
  }, [targetNcrClient, zones]);

  const handleAddStandardNcrZones = async () => {
    if (!userProfile?.uid || !targetNcrClient) {
      showToast({
        variant: 'warning',
        title: 'Select a client first',
        description: 'Add or select a client before creating standard NCR zones.',
      });
      return;
    }
    setAddingNcrZones(true);
    try {
      const res = await ensureStandardNcrZones(userProfile.uid, targetNcrClient, zones);
      showToast({
        variant: 'success',
        title:
          res.created.length > 0
            ? `Added ${res.created.join(', ')} for ${targetNcrClient.code}`
            : `All standard NCR zones already exist for ${targetNcrClient.code}`,
        description:
          res.skipped.length > 0 && res.created.length > 0
            ? `Skipped existing: ${res.skipped.join(', ')}.`
            : undefined,
      });
      await loadAll();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not create NCR zones',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setAddingNcrZones(false);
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-100 disabled:opacity-50"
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
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Standard NCR Zones
                </h2>
                {targetNcrClient && (
                  <span className="text-xs text-slate-500">
                    for {targetNcrClient.name} ({targetNcrClient.code})
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {NCR_STANDARD_ZONES_DISPLAY.map((spec) => {
                  const match = targetNcrClient
                    ? zones.find(
                        (z) =>
                          !z.isDeleted &&
                          z.clientId === targetNcrClient.id &&
                          z.code.trim().toUpperCase() === spec.code
                      )
                    : undefined;
                  return (
                    <span
                      key={spec.code}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
                        match
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      <span className="font-mono font-semibold">{spec.code}</span>
                      <span>{spec.name}</span>
                      {match && (
                        <span className="text-[11px] tabular-nums text-emerald-700">
                          · {(match.pincodes || []).length} pin · {(match.areas || []).length} areas
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>
            <Can module="sitesZones" action="create">
              <button
                type="button"
                disabled={addingNcrZones || !targetNcrClient || missingNcrCodes.length === 0}
                onClick={() => void handleAddStandardNcrZones()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {addingNcrZones
                  ? 'Adding…'
                  : missingNcrCodes.length === 0
                  ? 'All 5 NCR Zones Added'
                  : `Add Missing NCR Zones (${missingNcrCodes.join(', ')})`}
              </button>
            </Can>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-col justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Pincode → Zone Mapping Tool
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Upload a full Delhi (DEL), Gurugram/Gurgaon (GGN), Faridabad (FBD), Noida (NOD), or Greater Noida (GNOD) pincode sheet (.xlsx, .xls, .csv, .tsv) to map existing zones, auto-create zones, or mix both. Up to 3,000 pincodes and 3,000 areas per zone.
                </p>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Both zone codes (DEL, GGN, FBD, NOD, GNOD) and city names (Delhi, Gurgaon, Gurugram, Faridabad, Noida, Greater Noida) are matched automatically.
                </p>
              </div>
            <div className="flex flex-wrap items-center gap-2">
              <Can module="sitesZones" action="create">
                <button
                  type="button"
                  onClick={() => setBulkUploadTab('zone-mapping')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-700"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload Pincode → Zone Mapping
                </button>
              </Can>
              <button
                type="button"
                onClick={() =>
                  downloadExcelTemplate(
                    DELHI_NCR_PINCODE_ZONE_TEMPLATE_HEADERS,
                    DELHI_NCR_PINCODE_ZONE_TEMPLATE_ROWS,
                    'NCR_Pincode_Zone',
                    'delhi_ncr_pincode_zone_template'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Delhi NCR Template
              </button>
            </div>
          </div>

          <div className="border-t pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5 border-slate-200 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Compass className="h-4 w-4 text-teal-600" />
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
                placeholder={`Pincode (e.g. ${defaultLocation.samplePincodes[0]})`}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                value={lookupArea}
                onChange={(e) => setLookupArea(e.target.value)}
                placeholder={`or Area (e.g. ${defaultLocation.sampleLocalities[0]})`}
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
                        <td className="px-3 py-3 text-xs text-slate-600 max-w-[280px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800 tabular-nums">
                              {(z.pincodes || []).length} pin · {(z.areas || []).length} areas
                            </span>
                            {((z.pincodes || []).length > 0 || (z.areas || []).length > 0) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setViewingZone(z);
                                  setViewingZoneSearch('');
                                }}
                                className="text-[11px] font-medium text-teal-700 hover:underline whitespace-nowrap"
                              >
                                View all
                              </button>
                            )}
                          </div>
                          <div className="font-mono truncate text-[11px] text-slate-500">
                            {(z.pincodes || []).join(', ') || 'No pincodes'}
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
            description="Upload client office sites. Latitude/Longitude and Zone Code are optional; Guard columns are saved as informational notes only."
            templateHeaders={[
              'Client Code',
              'Site Name',
              'Address',
              'Latitude',
              'Longitude',
              'Zone Code',
              'Guard Night',
              'Guard Mandatory',
              'Geofence Meters',
            ]}
            templateSampleRows={[
              {
                'Client Code': clients[0]?.code || 'TECH01',
                'Site Name': `${defaultLocation.label} Tech Campus`,
                Address: `${defaultLocation.sampleLocalities[0]}, ${defaultLocation.label}, ${defaultLocation.state} ${defaultLocation.samplePincodes[0]} (SAMPLE ONLY)`,
                Latitude: defaultLocation.center.lat,
                Longitude: defaultLocation.center.lng,
                'Zone Code': zones[0]?.code || 'ZONE_B',
                'Guard Night': 'No',
                'Guard Mandatory': 'No',
                'Geofence Meters': 250,
              },
            ]}
            templateFilename="fleetops_sites_template"
            mappingFields={SITE_HEADER_FIELDS}
            clients={clients}
            showFallbackClient
            extraNotice="If Latitude/Longitude are blank or 0, the default city center is used with an approximate-location warning. Guard Night / Guard Mandatory columns are stored as informational notes and do NOT auto-enable escort rules."
            onImportWithOptions={async (rows, ctx) => {
              const res = await bulkImportSites(userProfile.uid!, rows, clients, zones, {
                fallbackClientId: ctx.fallbackClientId || undefined,
                columnMap: ctx.columnMap,
                existingSites: sites,
                onProgress: ctx.onProgress,
              });
              showToast({
                variant: res.warnings.length > 0 || res.skipped > 0 ? 'warning' : 'success',
                title: `Sites import: ${res.created} created, ${res.updated} updated`,
                description:
                  res.skipped > 0 ? `${res.skipped} row(s) skipped — download error report for details.` : undefined,
              });
              await loadAll();
              return res;
            }}
            onClose={() => setBulkUploadTab(null)}
          />

          <ExcelUploadModal
            isOpen={bulkUploadTab === 'zones'}
            title="Bulk Import Zones"
            description="Upload zones per client with comma-separated pincodes and areas (max 3,000 each per zone)."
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
                City: defaultLocation.label,
                'Zone Name': 'Zone D - Extended Belt',
                'Zone Code': 'ZONE_D',
                'Min Km': 10,
                'Max Km': 20,
                'Pricing Model': 'SITE_TO_ZONE',
                'Guard Mandatory': 'false',
                Pincodes: defaultLocation.samplePincodes.slice(0, 2).join(', '),
                Areas: defaultLocation.sampleLocalities.slice(0, 2).join(', '),
                Description: `${defaultLocation.label} residential belt (SAMPLE ONLY)`,
              },
            ]}
            templateFilename="fleetops_zones_template"
            mappingFields={ZONE_HEADER_FIELDS}
            clients={clients}
            showFallbackClient
            extraNotice="Accepts multi-row pincode sheets and recognizes DEL (Delhi), GGN (Gurugram/Gurgaon), FBD (Faridabad), NOD (Noida), and GNOD (Greater Noida) automatically."
            onImportWithOptions={async (rows, ctx) => {
              const res = await bulkImportZones(userProfile.uid!, rows, clients, {
                fallbackClientId: ctx.fallbackClientId || undefined,
                columnMap: ctx.columnMap,
                existingZones: zones,
                onProgress: ctx.onProgress,
              });
              showToast({
                variant: res.limitWarnings.length > 0 || res.outsideNcrCount > 0 ? 'warning' : 'success',
                title: `Zones import: ${res.created} created, ${res.updated} updated`,
                description: res.skipped > 0 ? `${res.skipped} row(s) skipped.` : undefined,
              });
              await loadAll();
              return res;
            }}
            onClose={() => setBulkUploadTab(null)}
          />

          <PincodeZoneUploadModal
            isOpen={bulkUploadTab === 'zone-mapping'}
            actorUid={userProfile.uid!}
            clients={clients}
            existingZones={zones}
            onImported={loadAll}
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
            mappingFields={SHIFT_HEADER_FIELDS}
            clients={clients}
            showFallbackClient
            onImportWithOptions={async (rows, ctx) => {
              const res = await bulkImportShifts(userProfile.uid!, rows, clients, {
                fallbackClientId: ctx.fallbackClientId || undefined,
                columnMap: ctx.columnMap,
                existingShifts: shifts,
                onProgress: ctx.onProgress,
              });
              showToast({
                variant: res.skipped > 0 ? 'warning' : 'success',
                title: `Shifts import: ${res.created} created, ${res.updated} updated`,
                description: res.skipped > 0 ? `${res.skipped} row(s) skipped.` : undefined,
              });
              await loadAll();
              return res;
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
            mappingFields={VEHICLE_TYPE_HEADER_FIELDS}
            onImportWithOptions={async (rows, ctx) => {
              const res = await bulkImportVehicleTypes(userProfile.uid!, rows, {
                columnMap: ctx.columnMap,
                existingVehicleTypes: vehicleTypes,
                onProgress: ctx.onProgress,
              });
              showToast({
                variant: res.skipped > 0 ? 'warning' : 'success',
                title: `Vehicle types: ${res.created} created, ${res.updated} updated`,
                description: res.skipped > 0 ? `${res.skipped} row(s) skipped.` : undefined,
              });
              await loadAll();
              return res;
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
      {viewingZone && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {viewingZone.name} (<span className="font-mono">{viewingZone.code}</span>)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {(viewingZone.pincodes || []).length} unique pincodes ·{' '}
                  {(viewingZone.areas || []).length} unique areas / post offices
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingZone(null)}
                className="rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Close
              </button>
            </div>
            <div className="border-b border-slate-100 px-6 py-3">
              <input
                type="text"
                value={viewingZoneSearch}
                onChange={(e) => setViewingZoneSearch(e.target.value)}
                placeholder="Search pincode or area…"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
              <div>
                <h3 className="mb-2 text-xs font-semibold text-slate-800">Pincodes</h3>
                <div className="flex flex-wrap gap-1.5">
                  {(viewingZone.pincodes || [])
                    .filter(
                      (p) =>
                        !viewingZoneSearch.trim() ||
                        p.toLowerCase().includes(viewingZoneSearch.trim().toLowerCase())
                    )
                    .map((p) => (
                      <span
                        key={p}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-800"
                      >
                        {p}
                      </span>
                    ))}
                </div>
              </div>
              <div>
                <h3 className="mb-2 text-xs font-semibold text-slate-800">Areas / Post Offices</h3>
                <div className="flex flex-wrap gap-1.5">
                  {(viewingZone.areas || [])
                    .filter(
                      (a) =>
                        !viewingZoneSearch.trim() ||
                        a.toLowerCase().includes(viewingZoneSearch.trim().toLowerCase())
                    )
                    .map((a) => (
                      <span
                        key={a}
                        className="rounded border border-teal-100 bg-teal-50/70 px-2 py-0.5 text-[11px] text-teal-900"
                      >
                        {a}
                      </span>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
