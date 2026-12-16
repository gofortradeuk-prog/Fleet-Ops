import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Car,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Flag,
  Lock,
  MessageCircle,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { CompleteTaxiTripModal } from '../../components/taxi/CompleteTaxiTripModal';
import { DeployTaxiModal } from '../../components/taxi/DeployTaxiModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { exportToExcel } from '../../lib/excel';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { getTodayIso } from '../../services/fleet.service';
import { listVehicleTypes } from '../../services/masters.service';
import {
  approveCabDeduction,
  buildTaxiDriverSmsUrl,
  buildTaxiDriverWhatsAppUrl,
  computeRepeatOffenceStats,
  createTaxiSupplier,
  listScopedCabDeductions,
  listScopedTaxiDeployments,
  listTaxiSuppliers,
  raiseCabDeductionDispute,
  resolveCabDeductionDispute,
} from '../../services/taxi.service';
import { listScopedRosterConfigs, listScopedTrips } from '../../services/trips.service';
import { listScopedClientsSitesZones, listScopedVendors } from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { SiteRecord, VehicleTypeRecord } from '../../types/masters';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';
import type {
  CabDeductionRecord,
  CabDeductionStatus,
  TaxiDeploymentRecord,
  TaxiSupplierRecord,
} from '../../types/taxi';

type TaxiTab = 'deployments' | 'deductions' | 'offenders' | 'suppliers';

function deductionBadgeClass(status: CabDeductionStatus): string {
  switch (status) {
    case 'Approved':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Applied':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'Disputed':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    case 'Waived':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    default:
      return 'bg-amber-50 text-amber-800 border-amber-200';
  }
}

export const TaxiDeductionsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const canCreateTaxi = usePermission('taxi', 'create');
  const canApproveTaxi = usePermission('taxi', 'approve');
  const canManageTrips = usePermission('trips', 'edit') || usePermission('trips', 'approve');

  const isAdminOrApprover = Boolean(
    userProfile?.role === 'SUPER_ADMIN' || userProfile?.role === 'ADMIN' || canApproveTaxi
  );
  const canDeployTaxi = Boolean(
    userProfile?.role === 'SUPER_ADMIN' || userProfile?.role === 'ADMIN' || canCreateTaxi
  );
  const isVendorPortal =
    userProfile?.orgType === 'vendor' || userProfile?.orgType === 'subvendor';

  const todayIso = useMemo(() => getTodayIso(), []);
  const [billingMonth, setBillingMonth] = useState<string>(() => todayIso.slice(0, 7));
  const [activeTab, setActiveTab] = useState<TaxiTab>('deployments');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | CabDeductionStatus>('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');

  const [loading, setLoading] = useState(true);
  const [deployments, setDeployments] = useState<TaxiDeploymentRecord[]>([]);
  const [deductions, setDeductions] = useState<CabDeductionRecord[]>([]);
  const [suppliers, setSuppliers] = useState<TaxiSupplierRecord[]>([]);
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());

  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Modals
  const [deployModalOpen, setDeployModalOpen] = useState(false);
  const [completeTripTarget, setCompleteTripTarget] = useState<TripRecord | null>(null);
  const [disputeTarget, setDisputeTarget] = useState<CabDeductionRecord | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [resolveTarget, setResolveTarget] = useState<CabDeductionRecord | null>(null);
  const [resolveDecision, setResolveDecision] = useState<'UPHOLD' | 'REDUCE' | 'WAIVE'>('UPHOLD');
  const [resolveAmount, setResolveAmount] = useState('');
  const [resolveRemark, setResolveRemark] = useState('');

  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supRate, setSupRate] = useState('');
  const [supNotes, setSupNotes] = useState('');

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [depRows, dedRows, supRows, tripRows, vendorRows, vtRows] = await Promise.all([
        listScopedTaxiDeployments(userProfile),
        listScopedCabDeductions(userProfile),
        listTaxiSuppliers().catch(() => [] as TaxiSupplierRecord[]),
        listScopedTrips(userProfile).catch(() => [] as TripRecord[]),
        listScopedVendors(userProfile),
        listVehicleTypes().catch(() => [] as VehicleTypeRecord[]),
      ]);
      const masters = await listScopedClientsSitesZones(userProfile, vendorRows);
      const clientIds = Array.from(
        new Set([...tripRows.map((t) => t.clientId), ...masters.clients.map((c) => c.id)])
      );
      const cfgMap = await listScopedRosterConfigs(userProfile, clientIds);

      setDeployments(depRows);
      setDeductions(dedRows);
      setSuppliers(supRows);
      setTrips(tripRows);
      setVendors(vendorRows);
      setClients(masters.clients);
      setSites(masters.sites);
      setVehicleTypes(vtRows.filter((v) => !v.isDeleted && v.status === 'active'));
      setConfigsMap(cfgMap);
    } catch (err) {
      showToast({
        title: 'Failed to load taxi records',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const tripMap = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);

  const monthDeployments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deployments.filter((d) => {
      if (billingMonth && d.billingMonth !== billingMonth) return false;
      if (
        vendorFilter !== 'ALL' &&
        d.originalVendorId !== vendorFilter &&
        d.originalSubVendorId !== vendorFilter
      ) {
        return false;
      }
      if (!q) return true;
      const hay = [
        d.taxiRegNo,
        d.taxiDriverName,
        d.originalVehicleRegNo ?? '',
        d.originalDriverName ?? '',
        d.supplierName,
        d.reasonLabel,
        d.routeCodes.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [deployments, billingMonth, vendorFilter, search]);

  const monthDeductions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deductions.filter((d) => {
      if (billingMonth && d.billingMonth !== billingMonth) return false;
      if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
      if (
        vendorFilter !== 'ALL' &&
        d.vendorId !== vendorFilter &&
        d.subVendorId !== vendorFilter
      ) {
        return false;
      }
      if (!q) return true;
      const hay = [
        d.vehicleRegNo ?? '',
        d.driverName ?? '',
        d.taxiRegNo,
        d.supplierName,
        d.reasonLabel,
        d.routeCodes.join(' '),
        d.remarks,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [deductions, billingMonth, statusFilter, vendorFilter, search]);

  const repeatThreshold = useMemo(() => {
    let minThreshold = 3;
    configsMap.forEach((cfg) => {
      if (
        typeof cfg.repeatDenialDelayAlertCount === 'number' &&
        cfg.repeatDenialDelayAlertCount > 0 &&
        cfg.repeatDenialDelayAlertCount < minThreshold
      ) {
        minThreshold = cfg.repeatDenialDelayAlertCount;
      }
    });
    return minThreshold;
  }, [configsMap]);

  const repeatStats = useMemo(
    () =>
      computeRepeatOffenceStats({
        deployments,
        billingMonth,
        threshold: repeatThreshold,
      }),
    [deployments, billingMonth, repeatThreshold]
  );

  const kpis = useMemo(() => {
    const taxiCostPaid = monthDeployments.reduce((sum, d) => sum + Number(d.taxiAmount || 0), 0);
    const recoveredAmount = monthDeductions
      .filter((d) => d.status === 'Approved' || d.status === 'Applied')
      .reduce((sum, d) => sum + Number(d.amount || 0), 0);
    const pendingCount = monthDeductions.filter((d) => d.status === 'Pending Approval').length;
    const disputedCount = monthDeductions.filter((d) => d.status === 'Disputed').length;
    const flaggedCount =
      repeatStats.flaggedVehicleIds.size + repeatStats.flaggedDriverIds.size;

    return {
      deploymentsCount: monthDeployments.length,
      taxiCostPaid,
      recoveredAmount,
      netCostToUs: taxiCostPaid - recoveredAmount,
      pendingCount,
      disputedCount,
      flaggedCount,
    };
  }, [monthDeployments, monthDeductions, repeatStats]);

  const handleApproveDeduction = async (ded: CabDeductionRecord) => {
    if (!userProfile) return;
    setBusyId(ded.id);
    try {
      await approveCabDeduction(userProfile, ded);
      showToast({
        title: 'Deduction Approved',
        description: `₹${ded.amount.toLocaleString()} deduction approved for ${ded.vehicleRegNo || ded.routeCodes.join(', ')}.`,
        variant: 'success',
      });
      await loadData();
    } catch (err) {
      showToast({
        title: 'Approval Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || !disputeTarget) return;
    const cfg = configsMap.get(disputeTarget.clientId);
    const windowDays = cfg?.taxiDisputeWindowDays ?? 7;

    setBusyId(disputeTarget.id);
    try {
      await raiseCabDeductionDispute({
        currentUser: userProfile,
        deduction: disputeTarget,
        reason: disputeReason,
        disputeWindowDays: windowDays,
      });
      showToast({
        title: 'Dispute Raised',
        description: 'Deduction marked as Disputed for Admin review.',
        variant: 'success',
      });
      setDisputeTarget(null);
      setDisputeReason('');
      await loadData();
    } catch (err) {
      showToast({
        title: 'Dispute Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitResolveDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || !resolveTarget) return;
    setBusyId(resolveTarget.id);
    try {
      await resolveCabDeductionDispute({
        currentUser: userProfile,
        deduction: resolveTarget,
        decision: resolveDecision,
        reducedAmount: resolveDecision === 'REDUCE' ? Number(resolveAmount) : undefined,
        resolutionRemark: resolveRemark,
      });
      showToast({
        title: 'Dispute Resolved',
        description: `Resolution (${resolveDecision}) saved and audit-logged.`,
        variant: 'success',
      });
      setResolveTarget(null);
      setResolveRemark('');
      await loadData();
    } catch (err) {
      showToast({
        title: 'Resolution Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile) return;
    const actorUid = userProfile.uid ?? userProfile.email;
    setBusyId('NEW_SUPPLIER');
    try {
      await createTaxiSupplier(actorUid, {
        name: supName,
        contactPerson: supContact,
        phone: supPhone,
        email: supEmail || undefined,
        defaultBaseRate: supRate ? Number(supRate) : null,
        notes: supNotes || undefined,
      });
      showToast({ title: 'Taxi Supplier Saved', variant: 'success' });
      setSupplierModalOpen(false);
      setSupName('');
      setSupContact('');
      setSupPhone('');
      setSupEmail('');
      setSupRate('');
      setSupNotes('');
      await loadData();
    } catch (err) {
      showToast({
        title: 'Supplier Save Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = () => {
    exportToExcel(
      monthDeductions.map((d) => ({
        Date: d.date,
        'Billing Month': d.billingMonth,
        Routes: d.routeCodes.join(', '),
        'Original Cab': d.vehicleRegNo || 'Unassigned',
        'Original Driver': d.driverName || '—',
        Vendor: vendorMap.get(d.vendorId ?? '')?.tradeName ?? d.vendorId ?? '—',
        'Sub-vendor': d.subVendorId
          ? vendorMap.get(d.subVendorId)?.tradeName ?? d.subVendorId
          : '',
        'Replacement Taxi': d.taxiRegNo,
        Supplier: d.supplierName,
        Reason: d.reasonLabel,
        'Taxi Cost (INR)': d.taxiCost,
        'Deduction Amount (INR)': d.amount,
        'Diff Remark': d.deductionDiffRemark || '',
        Status: d.status,
        'Invoice ID': d.appliedInvoiceId || '',
        Remarks: d.remarks,
      })),
      `Taxi_Deductions_${billingMonth}`,
      `fleetops_taxi_deductions_${billingMonth}`
    );
    showToast({ title: 'Excel exported', variant: 'success' });
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Car className="w-6 h-6 text-amber-600" />
            Taxi Replacement &amp; Cab Deductions
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Track external taxi replacements against cab numbers, approve or dispute deductions,
            flag repeat offenders, and manage ad-hoc taxi suppliers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={billingMonth}
            onChange={(e) => setBillingMonth(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold font-mono text-slate-800"
          />
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          {canDeployTaxi && (
            <button
              type="button"
              onClick={() => setDeployModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700"
            >
              <Plus className="w-3.5 h-3.5" />
              Deploy Replacement Taxi
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Deployments ({billingMonth})</div>
          <div className="text-xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            {kpis.deploymentsCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">External taxi replacements</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Taxi Cost Paid</div>
          <div className="text-xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            ₹{kpis.taxiCostPaid.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Paid to taxi suppliers</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Deducted / Recovered</div>
          <div className="text-xl font-bold text-emerald-700 mt-1 font-mono tabular-nums">
            ₹{kpis.recoveredAmount.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Approved + Applied</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs font-medium text-slate-500">Net Cost to Us</div>
          <div
            className={`text-xl font-bold mt-1 font-mono tabular-nums ${
              kpis.netCostToUs > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            ₹{kpis.netCostToUs.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Taxi Cost − Recovered</div>
        </div>

        <button
          type="button"
          onClick={() => {
            setActiveTab('deductions');
            setStatusFilter(kpis.disputedCount > 0 ? 'Disputed' : 'Pending Approval');
          }}
          className="bg-white border border-slate-200 rounded-xl p-3.5 text-left hover:border-amber-300 transition"
        >
          <div className="text-xs font-medium text-slate-500">Pending / Disputed</div>
          <div className="text-xl font-bold text-amber-700 mt-1 font-mono tabular-nums">
            {kpis.pendingCount} / {kpis.disputedCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Needs approval or review</div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('offenders')}
          className="bg-white border border-slate-200 rounded-xl p-3.5 text-left hover:border-rose-300 transition"
        >
          <div className="text-xs font-medium text-slate-500">Repeat Offenders</div>
          <div className="text-xl font-bold text-rose-700 mt-1 font-mono tabular-nums">
            {kpis.flaggedCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            &ge; {repeatThreshold} denials/delays
          </div>
        </button>
      </div>

      {/* Tabs & Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'deployments', label: `Deployments (${monthDeployments.length})` },
                { id: 'deductions', label: `Cab Deductions Ledger (${monthDeductions.length})` },
                { id: 'offenders', label: `Repeat Offenders (${kpis.flaggedCount})` },
                { id: 'suppliers', label: `Taxi Suppliers (${suppliers.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'suppliers' && canDeployTaxi && (
            <button
              type="button"
              onClick={() => setSupplierModalOpen(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Supplier
            </button>
          )}
        </div>

        {(activeTab === 'deployments' || activeTab === 'deductions') && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search cab reg, taxi reg, driver, supplier, route..."
                className="w-full pl-9 pr-3 py-1.5 border border-slate-200 rounded-lg text-sm"
              />
            </div>

            {!isVendorPortal && vendors.length > 0 && (
              <select
                value={vendorFilter}
                onChange={(e) => setVendorFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
              >
                <option value="ALL">All Vendors / Sub-vendors</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.tradeName || v.legalName} ({v.level})
                  </option>
                ))}
              </select>
            )}

            {activeTab === 'deductions' && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | CabDeductionStatus)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs"
              >
                <option value="ALL">All Deduction Statuses</option>
                <option value="Pending Approval">Pending Approval</option>
                <option value="Approved">Approved</option>
                <option value="Disputed">Disputed</option>
                <option value="Applied">Applied</option>
                <option value="Waived">Waived</option>
              </select>
            )}
          </div>
        )}
      </div>

      {/* Tab Content */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Loading taxi operations &amp; deductions...
        </div>
      ) : activeTab === 'deployments' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {monthDeployments.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No replacement taxi deployments recorded for {billingMonth}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Date &amp; Trip(s)</th>
                    <th className="px-4 py-3">Original Cab / Driver</th>
                    <th className="px-4 py-3">Reason &amp; Remarks</th>
                    <th className="px-4 py-3">Replacement Taxi &amp; Supplier</th>
                    <th className="px-4 py-3 text-right">Taxi / Deduction</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {monthDeployments.map((dep) => {
                    const primaryTrip = tripMap.get(dep.primaryTripId) ?? null;
                    const isTaxiActive = primaryTrip?.status === 'Taxi Deployed';
                    const ownerVendor = dep.ownerPartyId
                      ? vendorMap.get(dep.ownerPartyId)?.tradeName ?? dep.ownerPartyId
                      : '—';
                    const flaggedCab =
                      dep.originalVehicleId &&
                      repeatStats.flaggedVehicleIds.has(dep.originalVehicleId);

                    return (
                      <tr key={dep.id} className="hover:bg-slate-50/70 align-top">
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-900">{dep.date}</div>
                          <div className="font-semibold text-slate-800 mt-0.5">
                            {dep.routeCodes.join(', ')}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {clientMap.get(dep.clientId)?.name ?? dep.clientId} · {dep.employeeCount}{' '}
                            pax
                          </div>
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 font-mono font-bold text-slate-900">
                            <span>{dep.originalVehicleRegNo || 'Unassigned'}</span>
                            {flaggedCab && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-sans font-semibold">
                                Repeat
                              </span>
                            )}
                          </div>
                          <div className="text-slate-600 mt-0.5">
                            {dep.originalDriverName || 'No Driver'}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Owner: {ownerVendor}
                          </div>
                        </td>

                        <td className="px-4 py-3 max-w-[260px]">
                          <span className="inline-flex px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                            {dep.reasonLabel}
                            {dep.delayMinutes ? ` (${dep.delayMinutes}m)` : ''}
                          </span>
                          <p className="text-slate-700 mt-1">{dep.remarks}</p>
                          {dep.evidenceUrl && (
                            <a
                              href={dep.evidenceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline mt-1"
                            >
                              <ExternalLink className="w-3 h-3" />
                              {dep.evidenceFileName || 'Evidence'}
                            </a>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-slate-900">{dep.taxiRegNo}</div>
                          <div className="text-slate-700 mt-0.5">
                            {dep.taxiDriverName} · {dep.taxiDriverPhone}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {dep.supplierName} · {dep.taxiVehicleTypeName}
                          </div>
                        </td>

                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <div className="text-slate-900 font-semibold">
                            Cost: ₹{dep.taxiAmount.toLocaleString()}
                          </div>
                          <div className="text-rose-700 font-bold mt-0.5">
                            Deduct: ₹{dep.deductionAmount.toLocaleString()}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {dep.originalTripPayableMode === 'NOT_PAYABLE'
                              ? 'Cab ₹0'
                              : dep.originalTripPayableMode}
                          </div>
                        </td>

                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5 max-w-[220px]">
                            {isTaxiActive && primaryTrip && canManageTrips && (
                              <button
                                type="button"
                                onClick={() => setCompleteTripTarget(primaryTrip)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                Complete Taxi
                              </button>
                            )}
                            {dep.trackingUrl && (
                              <button
                                type="button"
                                onClick={() => copyText(`trk_${dep.id}`, dep.trackingUrl!)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                              >
                                {copiedKey === `trk_${dep.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                Track Link
                              </button>
                            )}
                            {primaryTrip && (
                              <>
                                <a
                                  href={buildTaxiDriverWhatsAppUrl({
                                    trips: [primaryTrip],
                                    taxiRegNo: dep.taxiRegNo,
                                    taxiDriverName: dep.taxiDriverName,
                                    taxiDriverPhone: dep.taxiDriverPhone,
                                    trackingUrl: dep.trackingUrl,
                                  })}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                >
                                  <MessageCircle className="w-3 h-3" />
                                  WA
                                </a>
                                <a
                                  href={buildTaxiDriverSmsUrl({
                                    trips: [primaryTrip],
                                    taxiRegNo: dep.taxiRegNo,
                                    taxiDriverName: dep.taxiDriverName,
                                    taxiDriverPhone: dep.taxiDriverPhone,
                                    trackingUrl: dep.trackingUrl,
                                  })}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                                >
                                  <MessageSquare className="w-3 h-3" />
                                  SMS
                                </a>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : activeTab === 'deductions' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {monthDeductions.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No cab deductions matching current filters for {billingMonth}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Date &amp; Route(s)</th>
                    <th className="px-4 py-3">Original Cab &amp; Party</th>
                    <th className="px-4 py-3">Taxi &amp; Reason</th>
                    <th className="px-4 py-3 text-right">Amounts (INR)</th>
                    <th className="px-4 py-3">Status &amp; Dispute</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {monthDeductions.map((ded) => {
                    const isLocked = ded.status === 'Applied' || Boolean(ded.appliedInvoiceId);
                    const ownerName =
                      vendorMap.get(ded.ownerPartyId)?.tradeName ?? ded.ownerPartyId;
                    const cfg = configsMap.get(ded.clientId);
                    const windowDays = cfg?.taxiDisputeWindowDays ?? 7;
                    const daysElapsed = Math.floor(
                      (Date.now() - new Date(`${ded.date}T00:00:00Z`).getTime()) / 86400_000
                    );
                    const disputeWindowOpen = daysElapsed <= windowDays;

                    return (
                      <tr key={ded.id} className="hover:bg-slate-50/70 align-top">
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-900">{ded.date}</div>
                          <div className="font-semibold text-slate-800 mt-0.5">
                            {ded.routeCodes.join(', ')}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {clientMap.get(ded.clientId)?.name ?? ded.clientId}
                          </div>
                        </td>

                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-slate-900">
                            {ded.vehicleRegNo || 'Unassigned'}
                          </div>
                          <div className="text-slate-600 mt-0.5">{ded.driverName || '—'}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {ownerName} ({ded.ownerPartyLevel})
                          </div>
                        </td>

                        <td className="px-4 py-3 max-w-[260px]">
                          <div className="font-mono font-semibold text-slate-900">
                            Taxi {ded.taxiRegNo} · {ded.supplierName}
                          </div>
                          <div className="text-amber-800 font-medium mt-0.5">{ded.reasonLabel}</div>
                          <p className="text-slate-600 mt-0.5">{ded.remarks}</p>
                          {ded.deductionDiffRemark && (
                            <p className="text-[11px] text-indigo-700 mt-0.5">
                              Diff note: {ded.deductionDiffRemark}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <div className="text-slate-500">
                            Taxi Cost: ₹{ded.taxiCost.toLocaleString()}
                          </div>
                          <div className="text-sm font-bold text-rose-700 mt-0.5">
                            Deduct: ₹{ded.amount.toLocaleString()}
                          </div>
                          {ded.originalDeductionAmount !== ded.amount && (
                            <div className="text-[11px] text-slate-400">
                              Orig: ₹{ded.originalDeductionAmount.toLocaleString()}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 max-w-[240px]">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${deductionBadgeClass(
                              ded.status
                            )}`}
                          >
                            {isLocked && <Lock className="w-3 h-3" />}
                            {ded.status}
                          </span>
                          {ded.appliedInvoiceId && (
                            <div className="text-[11px] font-mono text-indigo-700 mt-1">
                              Locked: {ded.appliedInvoiceId}
                            </div>
                          )}
                          {ded.dispute && (
                            <div className="mt-1 text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded p-1.5">
                              <strong>Dispute:</strong> {ded.dispute.reason}
                              {ded.dispute.resolution && (
                                <div className="text-emerald-800 mt-0.5">
                                  Resolved ({ded.dispute.resolution}): {ded.dispute.resolutionRemark}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right">
                          {isLocked ? (
                            <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                              <Lock className="w-3 h-3" />
                              Statement Locked
                            </span>
                          ) : (
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              {isAdminOrApprover && ded.status === 'Pending Approval' && (
                                <button
                                  type="button"
                                  disabled={busyId === ded.id}
                                  onClick={() => void handleApproveDeduction(ded)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Approve
                                </button>
                              )}
                              {isAdminOrApprover &&
                                ded.status !== 'Waived' &&
                                (ded.status === 'Disputed' ||
                                  ded.status === 'Pending Approval' ||
                                  ded.status === 'Approved') && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setResolveTarget(ded);
                                      setResolveDecision('UPHOLD');
                                      setResolveAmount(String(ded.amount));
                                      setResolveRemark('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100"
                                  >
                                    {ded.status === 'Disputed' ? 'Resolve Dispute' : 'Adjust / Waive'}
                                  </button>
                                )}
                              {ded.status !== 'Disputed' &&
                                ded.status !== 'Waived' &&
                                disputeWindowOpen && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDisputeTarget(ded);
                                      setDisputeReason('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-200 bg-rose-50 text-rose-700 font-semibold hover:bg-rose-100"
                                  >
                                    <Flag className="w-3 h-3" />
                                    Dispute
                                  </button>
                                )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : activeTab === 'offenders' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Vehicles by Denial / Delay ({billingMonth})
              </span>
              <span className="text-[11px] text-slate-500">
                Alert threshold: &ge; {repeatThreshold}
              </span>
            </div>
            {repeatStats.vehicles.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No vehicle denials or delays in {billingMonth}.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {repeatStats.vehicles.map((entry) => (
                  <div
                    key={entry.entityId}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-mono font-bold text-slate-900 flex items-center gap-2">
                        {entry.label}
                        {entry.flagged && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-sans font-semibold">
                            <ShieldAlert className="w-3 h-3" />
                            Flagged Repeat Offender
                          </span>
                        )}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {entry.vendorId
                          ? vendorMap.get(entry.vendorId)?.tradeName ?? entry.vendorId
                          : 'Platform'}{' '}
                        · {entry.reasons.join(', ')}
                      </div>
                    </div>
                    <span className="font-mono font-bold text-base tabular-nums text-slate-900">
                      {entry.count}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Drivers by Denial / Delay ({billingMonth})
              </span>
              <span className="text-[11px] text-slate-500">
                Alert threshold: &ge; {repeatThreshold}
              </span>
            </div>
            {repeatStats.drivers.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No driver denials or delays in {billingMonth}.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {repeatStats.drivers.map((entry) => (
                  <div
                    key={entry.entityId}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 flex items-center gap-2">
                        {entry.label}
                        {entry.flagged && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            Flagged Repeat Offender
                          </span>
                        )}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {entry.vendorId
                          ? vendorMap.get(entry.vendorId)?.tradeName ?? entry.vendorId
                          : 'Platform'}{' '}
                        · {entry.reasons.join(', ')}
                      </div>
                    </div>
                    <span className="font-mono font-bold text-base tabular-nums text-slate-900">
                      {entry.count}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {suppliers.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No taxi suppliers saved yet. Add a local taxi travel agency or Quick Add from Deploy
              Taxi.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Supplier Name</th>
                    <th className="px-4 py-3">Contact Person &amp; Phone</th>
                    <th className="px-4 py-3 text-right">Default Rate</th>
                    <th className="px-4 py-3">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {suppliers.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-semibold text-slate-900 flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-slate-400" />
                        {s.name}
                      </td>
                      <td className="px-4 py-3 text-slate-700 font-mono">
                        {s.contactPerson} · {s.phone}
                        {s.email ? ` · ${s.email}` : ''}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {s.defaultBaseRate != null ? `₹${s.defaultBaseRate.toLocaleString()}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-slate-500">{s.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Deploy Replacement Taxi Modal */}
      {deployModalOpen && userProfile && (
        <DeployTaxiModal
          isOpen
          currentUser={userProfile}
          eligibleTrips={trips.filter(
            (t) =>
              t.status !== 'Completed' &&
              t.status !== 'Cancelled' &&
              t.status !== 'No-show' &&
              t.status !== 'Taxi Deployed' &&
              !t.rateLocked
          )}
          vendors={vendors}
          vehicleTypes={vehicleTypes}
          sites={sites}
          configsMap={configsMap}
          onClose={() => setDeployModalOpen(false)}
          onDeployed={async (res) => {
            showToast({
              title: 'Replacement Taxi Deployed',
              description: `Taxi ${res.deployment.taxiRegNo} deployed; ₹${res.deduction.amount.toLocaleString()} deduction logged.`,
              variant: 'success',
            });
            await loadData();
          }}
        />
      )}

      {/* Manual Taxi Trip Completion Modal */}
      {completeTripTarget && userProfile && (
        <CompleteTaxiTripModal
          trip={completeTripTarget}
          currentUser={userProfile}
          onClose={() => setCompleteTripTarget(null)}
          onCompleted={async () => {
            showToast({
              title: 'Taxi Trip Completed',
              description: 'Trip marked Completed (GPS Exempt).',
              variant: 'success',
            });
            await loadData();
          }}
        />
      )}

      {/* Dispute Deduction Modal */}
      {disputeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Dispute Cab Deduction — {disputeTarget.vehicleRegNo || disputeTarget.routeCodes.join(', ')}
              </h2>
              <button
                type="button"
                onClick={() => setDisputeTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitDispute} className="p-5 space-y-4">
              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                Deduction: <strong>₹{disputeTarget.amount.toLocaleString()}</strong> ({disputeTarget.date}) ·{' '}
                {disputeTarget.reasonLabel}
              </div>
              <label className="block text-xs font-medium text-slate-700">
                Dispute Reason *
                <textarea
                  rows={3}
                  required
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  placeholder="Explain why the cab deduction is contested (e.g. client delayed shift, GPS proof attached)..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDisputeTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === disputeTarget.id}
                  className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
                >
                  Submit Dispute
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Resolve Dispute / Adjust Modal */}
      {resolveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Resolve / Adjust Deduction
              </h2>
              <button
                type="button"
                onClick={() => setResolveTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitResolveDispute} className="p-5 space-y-4">
              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                Current Deduction: <strong>₹{resolveTarget.amount.toLocaleString()}</strong> ·{' '}
                {resolveTarget.vehicleRegNo || resolveTarget.routeCodes.join(', ')}
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs">
                {(
                  [
                    { id: 'UPHOLD', label: 'Uphold Full' },
                    { id: 'REDUCE', label: 'Reduce Amount' },
                    { id: 'WAIVE', label: 'Waive (₹0)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setResolveDecision(opt.id)}
                    className={`py-2 px-2 rounded-lg border font-semibold ${
                      resolveDecision === opt.id
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {resolveDecision === 'REDUCE' && (
                <label className="block text-xs font-medium text-slate-700">
                  Reduced Deduction Amount (INR) *
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, resolveTarget.amount - 1)}
                    required
                    value={resolveAmount}
                    onChange={(e) => setResolveAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </label>
              )}

              <label className="block text-xs font-medium text-slate-700">
                Resolution Remark (Audit Logged) *
                <textarea
                  rows={2}
                  required
                  value={resolveRemark}
                  onChange={(e) => setResolveRemark(e.target.value)}
                  placeholder="e.g. Approved 50% split after reviewing shift timing log"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResolveTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === resolveTarget.id}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Decision
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Taxi Supplier Modal */}
      {supplierModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Add Taxi Supplier</h2>
              <button
                type="button"
                onClick={() => setSupplierModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateSupplier} className="p-5 space-y-3 text-xs">
              <label className="block font-medium text-slate-700">
                Supplier / Travel Agency Name *
                <input
                  type="text"
                  required
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block font-medium text-slate-700">
                  Contact Person *
                  <input
                    type="text"
                    required
                    value={supContact}
                    onChange={(e) => setSupContact(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block font-medium text-slate-700">
                  Phone *
                  <input
                    type="tel"
                    required
                    value={supPhone}
                    onChange={(e) => setSupPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block font-medium text-slate-700">
                  Email (Optional)
                  <input
                    type="email"
                    value={supEmail}
                    onChange={(e) => setSupEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block font-medium text-slate-700">
                  Default Base Rate (INR)
                  <input
                    type="number"
                    min={0}
                    value={supRate}
                    onChange={(e) => setSupRate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </label>
              </div>
              <label className="block font-medium text-slate-700">
                Notes
                <input
                  type="text"
                  value={supNotes}
                  onChange={(e) => setSupNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSupplierModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'NEW_SUPPLIER'}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Supplier
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
