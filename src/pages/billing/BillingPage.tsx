import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  Calculator,
  Car,
  CheckSquare,
  FileText,
  LayoutDashboard,
  Play,
  Receipt,
  RefreshCw,
} from 'lucide-react';
import { BillingDashboardTab } from '../../components/billing/BillingDashboardTab';
import { BillingRunWizardModal } from '../../components/billing/BillingRunWizardModal';
import { CabAnalyticsTab } from '../../components/billing/CabAnalyticsTab';
import { CabReconciliationTab } from '../../components/billing/CabReconciliationTab';
import { CabWiseBillingTab } from '../../components/billing/CabWiseBillingTab';
import { CompanyBillingSettingsCard } from '../../components/billing/CompanyBillingSettingsCard';
import { CreditDebitNotesTab } from '../../components/billing/CreditDebitNotesTab';
import { InvoiceDetailDrawer } from '../../components/billing/InvoiceDetailDrawer';
import { InvoicesListTab } from '../../components/billing/InvoicesListTab';
import { RatingExceptionsTab } from '../../components/billing/RatingExceptionsTab';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { DEFAULT_COMPANY_BILLING_SETTINGS } from '../../lib/billingMath';
import { buildCabWiseBillingPortfolio } from '../../lib/cabBillingEngine';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  getCompanyBillingSettings,
  listScopedCreditDebitNotes,
  listScopedInvoices,
} from '../../services/billing.service';
import {
  listScopedBillingMonthLocks,
  listScopedDriverDutyLogsForMonth,
  listScopedRostersForBilling,
} from '../../services/cabBilling.service';
import {
  getTodayIso,
  listScopedDrivers,
  listScopedVehicles,
} from '../../services/fleet.service';
import { listShifts, listVehicleTypes } from '../../services/masters.service';
import { listScopedRateCards } from '../../services/rateCards.service';
import { listScopedCabDeductions } from '../../services/taxi.service';
import { listScopedRosterConfigs, listScopedTrips } from '../../services/trips.service';
import { listScopedClientsSitesZones, listScopedVendors } from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type {
  BillingMonthLockRecord,
  CompanyBillingSettings,
  CreditDebitNoteRecord,
  InvoiceRecord,
} from '../../types/billing';
import type { DriverDutyLogRecord, DriverRecord, VehicleRecord } from '../../types/fleet';
import type { ShiftRecord, SiteRecord, VehicleTypeRecord, ZoneRecord } from '../../types/masters';
import type { RateCardRecord } from '../../types/rateCard';
import type { RosterConfigRecord, RosterRecord, TripRecord } from '../../types/roster';
import type { CabDeductionRecord } from '../../types/taxi';
import { CabStatementsPage } from './CabStatementsPage';

type BillingWorkspaceTab =
  | 'DASHBOARD'
  | 'INVOICES'
  | 'CAB_BILLING'
  | 'CAB_RECONCILIATION'
  | 'CAB_ANALYTICS'
  | 'RATING'
  | 'NOTES'
  | 'CAB_DEDUCTIONS'
  | 'COMPANY_PROFILE';

export const BillingPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const canCreateBilling = usePermission('billing', 'create');
  const canEditBilling = usePermission('billing', 'edit');
  const canApproveBilling = usePermission('billing', 'approve');
  const canEditSettings = usePermission('settings', 'edit');

  const isPlatform = userProfile?.orgType === 'platform';
  const todayIso = useMemo(() => getTodayIso(), []);
  const [billingMonth, setBillingMonth] = useState<string>(() => todayIso.slice(0, 7));
  const [activeTab, setActiveTab] = useState<BillingWorkspaceTab>('DASHBOARD');
  const [loading, setLoading] = useState(true);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);

  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [notes, setNotes] = useState<CreditDebitNoteRecord[]>([]);
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [deductions, setDeductions] = useState<CabDeductionRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleTypeRecord[]>([]);
  const [rateCards, setRateCards] = useState<RateCardRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [rosters, setRosters] = useState<RosterRecord[]>([]);
  const [dutyLogs, setDutyLogs] = useState<DriverDutyLogRecord[]>([]);
  const [monthLocks, setMonthLocks] = useState<BillingMonthLockRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());
  const [companySettings, setCompanySettings] = useState<CompanyBillingSettings>(() => ({
    ...DEFAULT_COMPANY_BILLING_SETTINGS,
    isActive: true,
    isDeleted: false,
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: null,
    updatedAt: null,
  }));

  const effectiveCabMonth = useMemo(
    () => (billingMonth === 'ALL' ? todayIso.slice(0, 7) : billingMonth),
    [billingMonth, todayIso]
  );

  const loadBillingData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [
        invRows,
        noteRows,
        tripRows,
        dedRows,
        vendorRows,
        rcRows,
        vtRows,
        shiftRows,
        compSettings,
        vehRows,
        drvRows,
        rosterRows,
        dutyRows,
        lockRows,
      ] = await Promise.all([
        listScopedInvoices(userProfile),
        listScopedCreditDebitNotes(userProfile).catch(() => [] as CreditDebitNoteRecord[]),
        listScopedTrips(userProfile),
        listScopedCabDeductions(userProfile).catch(() => [] as CabDeductionRecord[]),
        listScopedVendors(userProfile).catch(() => [] as VendorRecord[]),
        listScopedRateCards(userProfile).catch(() => [] as RateCardRecord[]),
        listVehicleTypes().catch(() => [] as VehicleTypeRecord[]),
        listShifts(userProfile).catch(() => [] as ShiftRecord[]),
        getCompanyBillingSettings(),
        userProfile.orgType === 'client'
          ? Promise.resolve([] as VehicleRecord[])
          : listScopedVehicles(userProfile).catch(() => [] as VehicleRecord[]),
        userProfile.orgType === 'client'
          ? Promise.resolve([] as DriverRecord[])
          : listScopedDrivers(userProfile).catch(() => [] as DriverRecord[]),
        userProfile.orgType === 'client'
          ? Promise.resolve([] as RosterRecord[])
          : listScopedRostersForBilling(userProfile),
        userProfile.orgType === 'client'
          ? Promise.resolve([] as DriverDutyLogRecord[])
          : listScopedDriverDutyLogsForMonth(userProfile, effectiveCabMonth),
        userProfile.orgType === 'client'
          ? Promise.resolve([] as BillingMonthLockRecord[])
          : listScopedBillingMonthLocks(userProfile).catch(() => [] as BillingMonthLockRecord[]),
      ]);

      const masters = await listScopedClientsSitesZones(userProfile, vendorRows);
      const clientIds = Array.from(
        new Set([...tripRows.map((t) => t.clientId), ...masters.clients.map((c) => c.id)])
      );
      const cfgMap = await listScopedRosterConfigs(userProfile, clientIds);

      setInvoices(invRows);
      setNotes(noteRows);
      setTrips(tripRows);
      setDeductions(dedRows);
      setVendors(vendorRows);
      setClients(masters.clients);
      setSites(masters.sites);
      setZones(masters.zones);
      setShifts(shiftRows);
      setVehicleTypes(vtRows);
      setRateCards(rcRows);
      setVehicles(vehRows);
      setDrivers(drvRows);
      setRosters(rosterRows);
      setDutyLogs(dutyRows);
      setMonthLocks(lockRows);
      setConfigsMap(cfgMap);
      setCompanySettings(compSettings);
    } catch (err) {
      showToast({
        title: 'Failed to load billing workspace',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, effectiveCabMonth, showToast]);

  useEffect(() => {
    void loadBillingData();
  }, [loadBillingData]);

  const selectedInvoice = useMemo(
    () => invoices.find((i) => i.id === selectedInvoiceId) ?? null,
    [invoices, selectedInvoiceId]
  );

  const sitesMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);

  const cabPortfolio = useMemo(() => {
    if (!userProfile || userProfile.orgType === 'client') {
      return {
        billingMonth: effectiveCabMonth,
        cabStatements: [],
        vendorRollups: [],
        subVendorRollups: [],
        reconciliationRows: [],
      };
    }
    return buildCabWiseBillingPortfolio({
      billingMonth: effectiveCabMonth,
      trips,
      rosters,
      vehicles,
      drivers,
      dutyLogs,
      deductions,
      rateCards,
      zones,
      vehicleTypes,
      shifts,
      vendors,
      clients,
      configsMap,
      scopeFilter: {
        orgType: userProfile.orgType,
        orgId: userProfile.orgId,
      },
    });
  }, [
    userProfile,
    effectiveCabMonth,
    trips,
    rosters,
    vehicles,
    drivers,
    dutyLogs,
    deductions,
    rateCards,
    zones,
    vehicleTypes,
    shifts,
    vendors,
    clients,
    configsMap,
  ]);

  const activeMonthLock = useMemo(
    () =>
      monthLocks.find(
        (l) => l.billingMonth === effectiveCabMonth && l.scopeKey === 'ALL' && l.locked
      ) ?? null,
    [monthLocks, effectiveCabMonth]
  );

  const cabAnomaliesCount = useMemo(
    () => cabPortfolio.reconciliationRows.reduce((sum, r) => sum + r.anomalyCount, 0),
    [cabPortfolio.reconciliationRows]
  );

  const missingRateCount = useMemo(
    () =>
      trips.filter(
        (t) =>
          !t.isDeleted &&
          t.billingStatus === 'Rate Missing' &&
          (billingMonth === 'ALL' || t.date.startsWith(billingMonth))
      ).length,
    [trips, billingMonth]
  );

  const openDisputesCount = useMemo(
    () => invoices.filter((i) => i.hasOpenDispute).length,
    [invoices]
  );

  if (!userProfile) return null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Billing, Rating & Tax Invoicing
          </h1>
          <p className="text-xs text-slate-500">
            {isPlatform
              ? '3-way trip rating · Indian GST & TDS · Monthly Billing Run · Cab-Grouped Annexure · Portal Disputes'
              : userProfile.orgType === 'client'
              ? 'Invoices, GST Summary & Disputes'
              : 'My Statements, Approved Taxi Deductions & Disputes'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
            <span className="text-slate-500">Period</span>
            <input
              type="month"
              value={billingMonth === 'ALL' ? '' : billingMonth}
              onChange={(e) => setBillingMonth(e.target.value || 'ALL')}
              className="font-mono font-medium text-slate-900 focus:outline-none"
            />
            {billingMonth !== 'ALL' && (
              <button
                type="button"
                onClick={() => setBillingMonth('ALL')}
                className="text-[11px] text-teal-700 hover:underline"
              >
                All
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => void loadBillingData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {isPlatform && (canCreateBilling || canApproveBilling) && (
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Play className="h-3.5 w-3.5" />
              Monthly Billing Run
            </button>
          )}
        </div>
      </div>

      {/* Exception / Dispute Alert Strip */}
      {(missingRateCount > 0 || openDisputesCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              {missingRateCount > 0 && (
                <>
                  <strong>{missingRateCount}</strong> trip{missingRateCount === 1 ? '' : 's'} marked{' '}
                  <strong>Rate Missing</strong>
                </>
              )}
              {missingRateCount > 0 && openDisputesCount > 0 && ' · '}
              {openDisputesCount > 0 && (
                <>
                  <strong>{openDisputesCount}</strong> invoice{openDisputesCount === 1 ? '' : 's'} with open disputes
                </>
              )}
            </span>
          </div>
          <div className="flex gap-3">
            {missingRateCount > 0 && isPlatform && (
              <button
                type="button"
                onClick={() => setActiveTab('RATING')}
                className="font-semibold text-amber-900 underline"
              >
                Review Rate Exceptions
              </button>
            )}
            {openDisputesCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('INVOICES')}
                className="font-semibold text-amber-900 underline"
              >
                View Open Disputes
              </button>
            )}
          </div>
        </div>
      )}

      {/* Workspace Navigation Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 text-xs">
        {[
          { id: 'DASHBOARD' as const, label: 'Billing Dashboard', icon: LayoutDashboard, show: true },
          {
            id: 'INVOICES' as const,
            label: isPlatform
              ? `Invoices & Payable Statements (${invoices.length})`
              : `My ${userProfile.orgType === 'client' ? 'Invoices' : 'Statements'} (${invoices.length})`,
            icon: FileText,
            show: true,
          },
          {
            id: 'CAB_BILLING' as const,
            label: `Cab-Wise Billing (${cabPortfolio.cabStatements.length})`,
            icon: Car,
            show: isPlatform || userProfile.orgType === 'vendor' || userProfile.orgType === 'subvendor',
          },
          {
            id: 'CAB_RECONCILIATION' as const,
            label: `Cab Reconciliation${cabAnomaliesCount ? ` (${cabAnomaliesCount})` : ''}`,
            icon: CheckSquare,
            show: isPlatform || userProfile.orgType === 'vendor' || userProfile.orgType === 'subvendor',
          },
          {
            id: 'CAB_ANALYTICS' as const,
            label: 'Cab Analytics',
            icon: BarChart3,
            show: isPlatform,
          },
          {
            id: 'RATING' as const,
            label: `Trip Rating & Exceptions${missingRateCount ? ` (${missingRateCount})` : ''}`,
            icon: Calculator,
            show: isPlatform,
          },
          {
            id: 'NOTES' as const,
            label: `Credit / Debit Notes (${notes.length})`,
            icon: Receipt,
            show: true,
          },
          {
            id: 'CAB_DEDUCTIONS' as const,
            label: 'Cab Deduction Statements',
            icon: Receipt,
            show: isPlatform || userProfile.orgType === 'vendor' || userProfile.orgType === 'subvendor',
          },
          {
            id: 'COMPANY_PROFILE' as const,
            label: 'Company GST & Bank Profile',
            icon: Building2,
            show: isPlatform,
          },
        ]
          .filter((t) => t.show)
          .map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 font-medium transition ${
                  activeTab === t.id
                    ? 'border-slate-900 text-slate-900 font-semibold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
      </div>

      {/* Active Tab View */}
      {activeTab === 'DASHBOARD' && (
        <BillingDashboardTab
          currentUser={userProfile}
          billingMonth={billingMonth}
          invoices={invoices}
          trips={trips}
          clients={clients}
          vendors={vendors}
          zones={zones}
          onOpenInvoice={(inv) => setSelectedInvoiceId(inv.id)}
        />
      )}

      {activeTab === 'INVOICES' && (
        <InvoicesListTab
          currentUser={userProfile}
          billingMonth={billingMonth}
          invoices={invoices}
          notes={notes}
          onOpenInvoice={(inv) => setSelectedInvoiceId(inv.id)}
        />
      )}

      {activeTab === 'CAB_BILLING' && userProfile.orgType !== 'client' && (
        <CabWiseBillingTab
          currentUser={userProfile}
          billingMonth={effectiveCabMonth}
          portfolio={cabPortfolio}
          companySettings={companySettings}
          monthLock={activeMonthLock}
          loading={loading}
        />
      )}

      {activeTab === 'CAB_RECONCILIATION' && userProfile.orgType !== 'client' && (
        <CabReconciliationTab
          currentUser={userProfile}
          billingMonth={effectiveCabMonth}
          portfolio={cabPortfolio}
          trips={trips}
          deductions={deductions}
          sitesMap={sitesMap}
          configsMap={configsMap}
          monthLock={activeMonthLock}
          canApproveBilling={canApproveBilling}
          onRefresh={loadBillingData}
        />
      )}

      {activeTab === 'CAB_ANALYTICS' && isPlatform && (
        <CabAnalyticsTab
          currentUser={userProfile}
          billingMonth={effectiveCabMonth}
          portfolio={cabPortfolio}
        />
      )}

      {activeTab === 'RATING' && isPlatform && (
        <RatingExceptionsTab
          currentUser={userProfile}
          canEditBilling={canEditBilling || canApproveBilling}
          billingMonth={billingMonth}
          trips={trips}
          rateCards={rateCards}
          shifts={shifts}
          zones={zones}
          clients={clients}
          vendors={vendors}
          configsMap={configsMap}
          onReload={loadBillingData}
        />
      )}

      {activeTab === 'NOTES' && (
        <CreditDebitNotesTab
          currentUser={userProfile}
          canApproveBilling={canApproveBilling}
          billingMonth={billingMonth}
          invoices={invoices}
          notes={notes}
          onReload={loadBillingData}
          onOpenInvoice={(inv) => setSelectedInvoiceId(inv.id)}
        />
      )}

      {activeTab === 'CAB_DEDUCTIONS' && <CabStatementsPage />}

      {activeTab === 'COMPANY_PROFILE' && isPlatform && (
        <CompanyBillingSettingsCard
          currentUser={userProfile}
          canEdit={canEditSettings || canEditBilling || canApproveBilling}
          onSaved={(saved) => setCompanySettings(saved)}
        />
      )}

      {/* Monthly Billing Run Wizard */}
      <BillingRunWizardModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        currentUser={userProfile}
        defaultBillingMonth={billingMonth === 'ALL' ? todayIso.slice(0, 7) : billingMonth}
        trips={trips}
        deductions={deductions}
        clients={clients}
        vendors={vendors}
        rateCards={rateCards}
        zones={zones}
        vehicleTypes={vehicleTypes}
        configsMap={configsMap}
        companySettings={companySettings}
        existingInvoices={invoices}
        onNavigateTab={(tab) => setActiveTab(tab)}
        onGenerated={async (created) => {
          await loadBillingData();
          if (created.length === 1) {
            setSelectedInvoiceId(created[0].id);
          } else if (created.length > 1) {
            setActiveTab('INVOICES');
          }
        }}
      />

      {/* Invoice Detail Drawer */}
      <InvoiceDetailDrawer
        invoice={selectedInvoice}
        onClose={() => setSelectedInvoiceId(null)}
        currentUser={userProfile}
        canApproveBilling={canApproveBilling}
        canEditBilling={canEditBilling}
        notes={notes}
        onReload={loadBillingData}
      />
    </div>
  );
};
