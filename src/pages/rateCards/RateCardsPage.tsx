import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowUpDown,
  Calculator,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  GitBranch,
  Plus,
  Search,
  Shield,
  TrendingUp,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { CopyRateCardModal } from '../../components/rateCards/CopyRateCardModal';
import { MarginPreviewPanel } from '../../components/rateCards/MarginPreviewPanel';
import {
  RateCardFormModal,
  type InitialCopiedRateCardData,
} from '../../components/rateCards/RateCardFormModal';
import { RateResolverTesterPanel } from '../../components/rateCards/RateResolverTesterPanel';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { downloadExcelTemplate, exportToExcel } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  activateDraftRateCard,
  createNewVersionDraft,
  listRateCardMasters,
  listScopedRateCards,
} from '../../services/rateCards.service';
import { listScopedVehicles } from '../../services/fleet.service';
import { listScopedVendors } from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { VehicleRecord } from '../../types/fleet';
import type { SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { RateCardRecord, RateCardStatus, RateCardType } from '../../types/rateCard';

type PageViewTab = 'cards' | 'margin' | 'resolver';
type SortField = 'name' | 'type' | 'effectiveFrom' | 'version' | 'status';

export const RateCardsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [rateCards, setRateCards] = useState<RateCardRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewTab, setViewTab] = useState<PageViewTab>('cards');
  const [typeFilter, setTypeFilter] = useState<'ALL' | RateCardType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | RateCardStatus>('ALL');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('effectiveFrom');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [editingCard, setEditingCard] = useState<RateCardRecord | null>(null);
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [initialCopyData, setInitialCopyData] = useState<InitialCopiedRateCardData | null>(null);
  const [presetType, setPresetType] = useState<RateCardType | undefined>(undefined);
  const [presetPartyId, setPresetPartyId] = useState<string | undefined>(undefined);

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const [cards, vList, vehList] = await Promise.all([
        listScopedRateCards(userProfile),
        listScopedVendors(userProfile),
        listScopedVehicles(userProfile).catch(() => [] as VehicleRecord[]),
      ]);
      const masters = await listRateCardMasters(userProfile, vList);
      setRateCards(cards);
      setVendors(vList);
      setVehicles(vehList);
      setClients(masters.clients);
      setZones(masters.zones);
      setSites(masters.sites);
      setVehicleTypes(masters.vehicleTypes);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const qpType = searchParams.get('type') as RateCardType | null;
    const qpPartyId = searchParams.get('partyId');
    const qpNew = searchParams.get('new');
    if (qpType && ['CLIENT', 'VENDOR', 'SUB_VENDOR', 'ATTACH_CAB'].includes(qpType)) {
      setTypeFilter(qpType);
    }
    if (qpNew === '1' && !loading) {
      setPresetType(qpType || 'ATTACH_CAB');
      setPresetPartyId(qpPartyId || undefined);
      setInitialCopyData(null);
      setEditingCard(null);
      setModalMode('create');
      setModalOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, loading]);

  const partyNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    clients.forEach((c) => {
      map[c.id] = `${c.name} (${c.code})`;
    });
    vendors.forEach((v) => {
      map[v.id] = `${v.legalName} (${v.code})`;
    });
    vehicles.forEach((veh) => {
      map[veh.id] = `${veh.regNo}${veh.attachedOwnerName ? ` — ${veh.attachedOwnerName}` : ''}`;
    });
    return map;
  }, [clients, vendors, vehicles]);

  const allowedCardTypeTabs = useMemo<Array<'ALL' | RateCardType>>(() => {
    if (!userProfile) return ['ALL'];
    if (userProfile.orgType === 'platform') return ['ALL', 'CLIENT', 'VENDOR', 'SUB_VENDOR', 'ATTACH_CAB'];
    if (userProfile.orgType === 'vendor') return ['ALL', 'VENDOR', 'SUB_VENDOR', 'ATTACH_CAB'];
    if (userProfile.orgType === 'subvendor') return ['SUB_VENDOR'];
    if (userProfile.orgType === 'client') return ['CLIENT'];
    return ['ALL'];
  }, [userProfile]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rateCards
      .filter((rc) => {
        if (typeFilter !== 'ALL' && rc.type !== typeFilter) return false;
        if (statusFilter !== 'ALL' && rc.status !== statusFilter) return false;
        if (q) {
          const pName = partyNameMap[rc.partyId] || rc.partyId;
          const hay = `${rc.name} ${rc.type} ${pName} ${rc.remarks || ''}`.toLowerCase();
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
  }, [rateCards, typeFilter, statusFilter, search, sortField, sortDir, partyNameMap]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortField(field);
      setSortDir(field === 'effectiveFrom' || field === 'version' ? 'desc' : 'asc');
    }
  };

  const handleActivateDraft = async (card: RateCardRecord) => {
    if (!userProfile?.uid) return;
    try {
      await activateDraftRateCard(userProfile.uid, card, rateCards);
      showToast({
        variant: 'success',
        title: `${card.name} v${card.version} activated`,
        description: 'Previous active version auto-expired the day before effective date.',
      });
      await loadData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Activation failed',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  const handleCloneVersion = async (card: RateCardRecord) => {
    if (!userProfile?.uid) return;
    try {
      const nextDraft = await createNewVersionDraft(userProfile.uid, card, rateCards);
      showToast({
        variant: 'success',
        title: `Draft v${nextDraft.version} created`,
        description: 'Opening new draft version for editing.',
      });
      await loadData();
      setModalMode('edit');
      setEditingCard(nextDraft);
      setModalOpen(true);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to create version',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  const handleExportList = () => {
    exportToExcel(
      filtered.map((rc) => ({
        Name: rc.name,
        Type: rc.type,
        Party: partyNameMap[rc.partyId] || rc.partyId,
        Version: rc.version,
        Status: rc.status,
        'Effective From': rc.effectiveFrom,
        'Effective To': rc.effectiveTo || '',
        'Pricing Mode': rc.pricingMode || 'ZONE_FIXED',
        'Clubbing Rule': rc.clubbingRule?.mode || 'HIGHEST_ZONE_ONCE',
        'Slab Count': rc.slabs?.length ?? 0,
        Remarks: rc.remarks || '',
      })),
      'RateCards',
      'fleetops_rate_cards'
    );
    showToast({ variant: 'success', title: 'Rate cards exported to Excel' });
  };

  const canCreateCard =
    userProfile?.orgType === 'platform' || userProfile?.orgType === 'vendor';
  const showMarginTab =
    userProfile?.orgType === 'platform' || userProfile?.orgType === 'vendor';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Rate Cards &amp; Pricing Engine
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Independent Client, Vendor, Sub-vendor, and Attach Cab zone-wise / distance-slab trip rates,
            version history, and margin analysis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const sampleZone = zones[0];
              const sampleVt = vehicleTypes[0];
              downloadExcelTemplate(
                [
                  'Zone Code',
                  'Site Name',
                  'Vehicle Type Code',
                  'Trip Type',
                  'Shift Type',
                  'Fixed Rate',
                  'Guard Route Charge',
                  'Night Charge',
                  'Free Waiting Min',
                  'Waiting / 15m',
                  'Toll Mode',
                  'Toll Cap',
                  'Min Trips Guarantee',
                ],
                [
                  {
                    'Zone Code': sampleZone?.code ?? 'ZONE_A',
                    'Site Name': '',
                    'Vehicle Type Code': sampleVt?.code ?? 'SEDAN',
                    'Trip Type': 'BOTH',
                    'Shift Type': 'ALL',
                    'Fixed Rate': 950,
                    'Guard Route Charge': 250,
                    'Night Charge': 150,
                    'Free Waiting Min': 15,
                    'Waiting / 15m': 50,
                    'Toll Mode': 'ACTUAL',
                    'Toll Cap': 0,
                    'Min Trips Guarantee': 0,
                  },
                ],
                'RateSlabs',
                'fleetops_rate_slabs_template'
              );
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Download template
          </button>
          <Can module="rateCards" action="export">
            <button
              type="button"
              onClick={handleExportList}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export Excel
            </button>
          </Can>
          {canCreateCard && rateCards.length > 0 && (
            <Can module="rateCards" action="create">
              <button
                type="button"
                onClick={() => setCopyModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Copy className="h-4 w-4" />
                Copy from another rate card
              </button>
            </Can>
          )}
          {canCreateCard && (
            <Can module="rateCards" action="create">
              <button
                type="button"
                onClick={() => {
                  setInitialCopyData(null);
                  setModalMode('create');
                  setEditingCard(null);
                  setModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" />
                New Rate Card
              </button>
            </Can>
          )}
        </div>
      </div>

      {/* Isolation Notice for Vendor / Sub-vendor */}
      {userProfile && (userProfile.orgType === 'vendor' || userProfile.orgType === 'subvendor') && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <Shield className="h-4 w-4 shrink-0" />
          <span>
            <span className="font-semibold">Rate Card Isolation Active:</span>{' '}
            {userProfile.orgType === 'vendor'
              ? 'You can only view your own Vendor rate cards and your Sub-vendors’ rate cards. Client rate cards are restricted.'
              : 'You can only view your own Sub-vendor rate cards. Client and parent Vendor rate cards are restricted.'}
          </span>
        </div>
      )}

      {/* Main Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setViewTab('cards')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            viewTab === 'cards'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <FileSpreadsheet className="h-4 w-4" />
          Rate Cards ({rateCards.length})
        </button>

        {showMarginTab && (
          <button
            type="button"
            onClick={() => setViewTab('margin')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
              viewTab === 'margin'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <TrendingUp className="h-4 w-4" />
            Margin Preview
          </button>
        )}

        <button
          type="button"
          onClick={() => setViewTab('resolver')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
            viewTab === 'resolver'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Calculator className="h-4 w-4" />
          Rate Resolver &amp; Unit Tests
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3 animate-pulse">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-11 rounded bg-slate-100" />
          ))}
        </div>
      ) : viewTab === 'margin' && userProfile ? (
        <MarginPreviewPanel
          currentUser={userProfile}
          rateCards={rateCards}
          clients={clients}
          vendors={vendors}
          zones={zones}
          vehicleTypes={vehicleTypes}
        />
      ) : viewTab === 'resolver' && userProfile ? (
        <RateResolverTesterPanel
          currentUser={userProfile}
          rateCards={rateCards}
          clients={clients}
          vendors={vendors}
          vehicles={vehicles}
          zones={zones}
          sites={sites}
          vehicleTypes={vehicleTypes}
        />
      ) : (
        <>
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
                placeholder="Search rate card name, party, remarks…"
                className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {allowedCardTypeTabs.length > 1 && (
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  {allowedCardTypeTabs.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setTypeFilter(t);
                        setPage(1);
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        typeFilter === t
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {t === 'ALL' ? 'All Types' : t}
                    </button>
                  ))}
                </div>
              )}

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'ALL' | RateCardStatus);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                <option value="ALL">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Draft">Draft</option>
                <option value="Expired">Expired</option>
              </select>
            </div>
          </div>

          {/* Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {paginated.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <FileSpreadsheet className="mx-auto h-8 w-8 text-slate-400" />
                <h3 className="mt-3 text-sm font-semibold text-slate-900">
                  No rate cards configured yet
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Create an independent Client, Vendor, or Sub-vendor rate card with zone slabs and
                  clubbing rules.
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
                            Rate Card <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() => handleSort('type')}
                            className="inline-flex items-center gap-1 hover:text-slate-900"
                          >
                            Type / Party <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() => handleSort('version')}
                            className="inline-flex items-center gap-1 hover:text-slate-900"
                          >
                            Ver <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() => handleSort('effectiveFrom')}
                            className="inline-flex items-center gap-1 hover:text-slate-900"
                          >
                            Validity Window <ArrowUpDown className="h-3 w-3" />
                          </button>
                        </th>
                        <th className="px-3 py-3">Mode / Clubbing</th>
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
                      {paginated.map((rc) => (
                        <tr key={rc.id} className="hover:bg-slate-50/70">
                          <td className="py-3 pl-5 pr-3">
                            <button
                              type="button"
                              onClick={() => {
                                setModalMode('edit');
                                setEditingCard(rc);
                                setModalOpen(true);
                              }}
                              className="text-left font-medium text-slate-900 hover:text-teal-700"
                            >
                              {rc.name}
                            </button>
                            <div className="text-xs text-slate-500 tabular-nums">
                              {rc.slabs?.length ?? 0} slab(s)
                              {rc.remarks ? ` · ${rc.remarks}` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs">
                            <div className="font-mono font-semibold text-slate-800">{rc.type}</div>
                            <div className="text-slate-500">
                              {partyNameMap[rc.partyId] || rc.partyId}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs font-mono text-slate-700 tabular-nums">
                            v{rc.version}
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-700 tabular-nums">
                            <div>From: {rc.effectiveFrom}</div>
                            <div className="text-slate-400">
                              To: {rc.effectiveTo ? rc.effectiveTo : 'Open-ended'}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600">
                            <div>
                              {rc.billingModel === 'MONTHLY_FIXED_PACKAGE'
                                ? 'Monthly Package'
                                : rc.pricingMode === 'DISTANCE_SLAB'
                                ? 'Distance Slab'
                                : 'Zone Fixed'}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {rc.clubbingRule?.mode === 'EACH_EMPLOYEE_ZONE'
                                ? 'Per Employee'
                                : rc.clubbingRule?.mode === 'FLAT_CLUBBED_ROUTE'
                                ? `Flat ₹${rc.clubbingRule.flatClubbedRate ?? 0}`
                                : 'Highest Zone Once'}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Guard:{' '}
                              {rc.guardBillingBasis === 'PER_GUARD' ? 'Per guard' : 'Flat/route'} ·{' '}
                              {rc.clubbingRule?.guardChargeOnlyIfBoarded === false
                                ? 'Always charge'
                                : 'Boarded only'}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs font-semibold">
                            <span
                              className={
                                rc.status === 'Active'
                                  ? 'text-emerald-700'
                                  : rc.status === 'Draft'
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                              }
                            >
                              {rc.status}
                            </span>
                          </td>
                          <td className="py-3 pl-3 pr-5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setModalMode('edit');
                                  setEditingCard(rc);
                                  setModalOpen(true);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                {rc.status === 'Draft' ? (
                                  <>
                                    <Edit3 className="h-3.5 w-3.5" />
                                    Edit Draft
                                  </>
                                ) : (
                                  <>
                                    <Eye className="h-3.5 w-3.5" />
                                    View
                                  </>
                                )}
                              </button>

                              {rc.status === 'Draft' && canCreateCard && (
                                <Can module="rateCards" action="approve">
                                  <button
                                    type="button"
                                    onClick={() => handleActivateDraft(rc)}
                                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Activate
                                  </button>
                                </Can>
                              )}

                              {rc.status !== 'Draft' && canCreateCard && (
                                <Can module="rateCards" action="create">
                                  <button
                                    type="button"
                                    onClick={() => handleCloneVersion(rc)}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                  >
                                    <GitBranch className="h-3.5 w-3.5" />
                                    New Ver
                                  </button>
                                </Can>
                              )}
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
        </>
      )}

      {userProfile && (
        <RateCardFormModal
          isOpen={modalOpen}
          mode={modalMode}
          currentUser={userProfile}
          editingCard={editingCard}
          initialCopyData={initialCopyData}
          initialType={presetType}
          initialPartyId={presetPartyId}
          allCards={rateCards}
          clients={clients}
          vendors={vendors}
          vehicles={vehicles}
          zones={zones}
          sites={sites}
          vehicleTypes={vehicleTypes}
          onSaved={loadData}
          onSwitchToCard={(nextCard) => {
            setInitialCopyData(null);
            setModalMode('edit');
            setEditingCard(nextCard);
          }}
          onClose={() => {
            setInitialCopyData(null);
            setPresetType(undefined);
            setPresetPartyId(undefined);
            setModalOpen(false);
          }}
        />
      )}

      <CopyRateCardModal
        isOpen={copyModalOpen}
        sourceCards={rateCards}
        partyLabelMap={partyNameMap}
        onApplyCopy={(copied) => {
          setInitialCopyData(copied);
          setEditingCard(null);
          setModalMode('create');
          setModalOpen(true);
        }}
        onClose={() => setCopyModalOpen(false)}
      />
    </div>
  );
};
