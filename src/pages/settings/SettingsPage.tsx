import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Bell,
  Building2,
  CheckCircle2,
  Database,
  FileCheck2,
  KeyRound,
  MapPin,
  Navigation,
  Plus,
  Save,
  Settings2,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { CompanyBillingSettingsCard } from '../../components/billing/CompanyBillingSettingsCard';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { ComplianceDocTypesManager } from '../../components/compliance/ComplianceDocTypesManager';
import { DataResetCentrePanel } from '../../components/settings/DataResetCentrePanel';
import { DefaultLocationSettingsCard } from '../../components/settings/DefaultLocationSettingsCard';
import { DemoDataPanel } from '../../components/settings/DemoDataPanel';
import { NotificationsSettingsTab } from '../../components/settings/NotificationsSettingsTab';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { DETOUR_BILLING_ORIGIN } from '../../lib/detourDistance';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { buildDefaultRosterConfig } from '../../lib/rosterEngine';
import { listComplianceDocTypes } from '../../services/compliance.service';
import {
  getEnvMapsApiKey,
  getIntegrationSettings,
  saveIntegrationSettings,
} from '../../services/mapsConfig.service';
import { listClients, listShifts, listSites, listZones } from '../../services/masters.service';
import { getRosterConfig, saveRosterConfig } from '../../services/roster.service';
import { purgeExpiredTrackPoints } from '../../services/tracking.service';
import { listScopedVendors } from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { ComplianceDocTypeRecord } from '../../types/compliance';
import {
  DEFAULT_GUARD_RULES,
  type GuardBillingMode,
  type GuardMode,
  type GuardRulesConfig,
} from '../../types/guard';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../../types/masters';
import {
  DEFAULT_CAB_BILLING_RULES,
  type CabBillingRulesConfig,
  type RosterConfigInput,
  type VendorAllocationRule,
} from '../../types/roster';

type SettingsTabKey = 'company' | 'doctypes' | 'roster' | 'maps' | 'notifications' | 'demo' | 'reset';
const ENV_MAPS_KEY = getEnvMapsApiKey();

export const SettingsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const canEditSettings = usePermission('settings', 'edit');
  const canEditRoster = usePermission('roster', 'edit');
  const canManageCompliance = usePermission('compliance', 'edit');
  const canSave = canEditSettings || canEditRoster;
  const isPlatformAdmin =
    userProfile?.orgType === 'platform' &&
    (userProfile?.role === 'SUPER_ADMIN' || userProfile?.role === 'ADMIN' || canEditSettings);

  const isSuperAdmin =
    userProfile?.orgType === 'platform' && userProfile?.role === 'SUPER_ADMIN';

  const rawTab = (searchParams.get('tab') || 'roster') as SettingsTabKey;
  const allowedTabs: SettingsTabKey[] = isSuperAdmin
    ? ['company', 'doctypes', 'roster', 'maps', 'notifications', 'demo', 'reset']
    : ['company', 'doctypes', 'roster', 'maps', 'notifications'];
  const activeTab: SettingsTabKey = allowedTabs.includes(rawTab)
    ? rawTab
    : 'roster';

  const setActiveTab = (tab: SettingsTabKey) => {
    setSearchParams({ tab }, { replace: true });
  };

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [purgingTracks, setPurgingTracks] = useState(false);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [docTypes, setDocTypes] = useState<ComplianceDocTypeRecord[]>([]);

  const [customMapsKey, setCustomMapsKey] = useState('');
  const [retentionAutoPurge, setRetentionAutoPurge] = useState(true);
  const [savingMapsConfig, setSavingMapsConfig] = useState(false);

  const [selectedClientId, setSelectedClientId] = useState('');
  const [form, setForm] = useState<RosterConfigInput>(() => ({
    ...buildDefaultRosterConfig('default'),
    clientId: '',
  }));

  const refreshDocTypes = useCallback(async () => {
    try {
      const list = await listComplianceDocTypes();
      setDocTypes(list);
    } catch {
      // Optional load
    }
  }, []);

  useEffect(() => {
    if (!userProfile) return;
    let active = true;

    async function load() {
      setLoading(true);
      try {
        const [cliList, siteList, zoneList, shiftList, vndList, dtList, intCfg] = await Promise.all([
          listClients(userProfile!),
          listSites(userProfile!),
          listZones(userProfile!),
          listShifts(userProfile!),
          listScopedVendors(userProfile!).catch(() => [] as VendorRecord[]),
          listComplianceDocTypes().catch(() => [] as ComplianceDocTypeRecord[]),
          getIntegrationSettings(),
        ]);
        if (!active) return;

        const activeClients = cliList.filter((c) => !c.isDeleted && c.status === 'active');
        setClients(activeClients);
        setSites(siteList.filter((s) => !s.isDeleted && s.status === 'active'));
        setZones(zoneList.filter((z) => !z.isDeleted && z.status === 'active'));
        setShifts(shiftList.filter((sh) => !sh.isDeleted && sh.status === 'active'));
        setDocTypes(dtList);
        setCustomMapsKey(intCfg.googleMapsApiKey ?? '');
        setRetentionAutoPurge(intCfg.retentionAutoPurgeEnabled !== false);
        setVendors(
          vndList.filter(
            (v) =>
              !v.isDeleted &&
              v.level === 'vendor' &&
              (v.status === 'Active' || v.status === 'active')
          )
        );

        const defaultClient =
          userProfile!.orgType === 'client'
            ? userProfile!.orgId
            : activeClients[0]?.id ?? '';
        setSelectedClientId(defaultClient);
      } catch (err) {
        console.error(err);
        showToast({
          title: 'Failed to load settings data',
          description: err instanceof Error ? err.message : 'Please try again.',
          variant: 'error',
        });
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [userProfile, showToast]);

  useEffect(() => {
    if (!selectedClientId) return;
    let active = true;

    async function loadConfig() {
      try {
        const cfg = await getRosterConfig(selectedClientId);
        if (!active) return;
        setForm({
          clientId: cfg.clientId,
          maxSeatsPerVehicle: cfg.maxSeatsPerVehicle,
          maxRouteDurationMin: cfg.maxRouteDurationMin,
          maxDetourMin: cfg.maxDetourMin,
          maxDetourKm: cfg.maxDetourKm,
          maxEmployeesPerRoute: cfg.maxEmployeesPerRoute,
          pickupWindowMinBeforeShift: cfg.pickupWindowMinBeforeShift,
          maxWaitMinAtPickup: cfg.maxWaitMinAtPickup,
          avgCitySpeedKmph: cfg.avgCitySpeedKmph,
          femaleNotFirstPickupNight: cfg.femaleNotFirstPickupNight,
          femaleNotLastDropNight: cfg.femaleNotLastDropNight,
          escortMandatoryNight: cfg.escortMandatoryNight,
          allowSingleFemaleNight: cfg.allowSingleFemaleNight,
          clubbingMaxShiftGapMin: cfg.clubbingMaxShiftGapMin,
          timeBandWidthMin: cfg.timeBandWidthMin ?? cfg.clubbingMaxShiftGapMin ?? 30,
          adjacentZoneMaxKm: cfg.adjacentZoneMaxKm,
          useGoogleDistanceMatrix: cfg.useGoogleDistanceMatrix,
          allowVehicleUpsizing: cfg.allowVehicleUpsizing,
          requireTripClosureApproval: cfg.requireTripClosureApproval !== false,
          enableTripOtp: Boolean(cfg.enableTripOtp),
          driverAcceptTimeoutMin: Number(cfg.driverAcceptTimeoutMin) || 30,
          enableDriverPhoneOtp: Boolean(cfg.enableDriverPhoneOtp),
          emergencyContactPhones: Array.isArray(cfg.emergencyContactPhones)
            ? cfg.emergencyContactPhones
            : [],
          trackingLeadMinBeforeStart:
            cfg.trackingLeadMinBeforeStart !== undefined
              ? Number(cfg.trackingLeadMinBeforeStart)
              : 15,
          gpsUpdateIntervalSec: Number(cfg.gpsUpdateIntervalSec) || 12,
          gpsUpdateDistanceM: Number(cfg.gpsUpdateDistanceM) || 50,
          geofenceRadiusM: Number(cfg.geofenceRadiusM) || 100,
          trackRetentionDays: Number(cfg.trackRetentionDays) || 90,
          lateStartAlertMin: Number(cfg.lateStartAlertMin) || 15,
          noSignalAlertMin: Number(cfg.noSignalAlertMin) || 5,
          routeDeviationMaxM: Number(cfg.routeDeviationMaxM) || 1000,
          overspeedLimitKmph: Number(cfg.overspeedLimitKmph) || 80,
          longStopAlertMin: Number(cfg.longStopAlertMin) || 10,
          etaBufferAlertMin: Number(cfg.etaBufferAlertMin) || 10,
          kmVarianceThresholdPct:
            cfg.kmVarianceThresholdPct !== undefined
              ? Number(cfg.kmVarianceThresholdPct)
              : 10,
          alertRepeatIntervalSec: Number(cfg.alertRepeatIntervalSec) || 25,
          escalationMin: Number(cfg.escalationMin) || 3,
          idleThresholdMin: Number(cfg.idleThresholdMin) || 30,
          maxDutyHours: Number(cfg.maxDutyHours) || 12,
          snoozeDurationMin: Number(cfg.snoozeDurationMin) || 5,
          defaultSoundVolumePct:
            cfg.defaultSoundVolumePct !== undefined ? Number(cfg.defaultSoundVolumePct) : 80,
          allowDutyCompleteOnlyWhenAllDropped: cfg.allowDutyCompleteOnlyWhenAllDropped !== false,
          billDeadKmPerRateCard: Boolean(cfg.billDeadKmPerRateCard),
          taxiAutoApproveLimit:
            cfg.taxiAutoApproveLimit !== undefined ? Number(cfg.taxiAutoApproveLimit) : 2000,
          deductTaxiBeforeGst: Boolean(cfg.deductTaxiBeforeGst),
          deductTaxiFromParentVendorToo: Boolean(cfg.deductTaxiFromParentVendorToo),
          billClientUsingTaxiVehicleType: Boolean(cfg.billClientUsingTaxiVehicleType),
          taxiDisputeWindowDays: Number(cfg.taxiDisputeWindowDays) || 7,
          repeatDenialDelayAlertCount: Number(cfg.repeatDenialDelayAlertCount) || 3,
          notifyEmployeesOnTaxiDeploy: cfg.notifyEmployeesOnTaxiDeploy !== false,
          messagingCountryCode: cfg.messagingCountryCode || '+91',
          hindiScript: cfg.hindiScript === 'devanagari' ? 'devanagari' : 'roman',
          includeDriverPhoneInEmpMsg: cfg.includeDriverPhoneInEmpMsg !== false,
          includeEmpPhoneInDriverMsg: Boolean(cfg.includeEmpPhoneInDriverMsg),
          arrivalAlertMin: Number(cfg.arrivalAlertMin) || 10,
          arrivalAlertDistanceM: Number(cfg.arrivalAlertDistanceM) || 1500,
          delayBufferMin: Number(cfg.delayBufferMin) || 10,
          pickupReminderLeadMin: Number(cfg.pickupReminderLeadMin) || 45,
          autoPrepareOnPublish: cfg.autoPrepareOnPublish !== false,
          autoPrepareOnDriverChange: cfg.autoPrepareOnDriverChange !== false,
          autoPrepareOnTaxiDeploy: cfg.autoPrepareOnTaxiDeploy !== false,
          autoPrepareOnCancel: cfg.autoPrepareOnCancel !== false,
          quietHoursEnabled: Boolean(cfg.quietHoursEnabled),
          quietHoursStart: cfg.quietHoursStart || '22:00',
          quietHoursEnd: cfg.quietHoursEnd || '06:00',
          guardRules: { ...DEFAULT_GUARD_RULES, ...(cfg.guardRules ?? {}) },
          cabBillingRules: {
            ...DEFAULT_CAB_BILLING_RULES,
            ...(cfg.cabBillingRules ?? {}),
          },
          vendorAllocations: cfg.vendorAllocations ?? [],
        });
      } catch (err) {
        console.error(err);
      }
    }

    loadConfig();
    return () => {
      active = false;
    };
  }, [selectedClientId]);

  const clientSites = useMemo(
    () => sites.filter((s) => s.clientId === selectedClientId),
    [sites, selectedClientId]
  );

  const clientZones = useMemo(
    () => zones.filter((z) => z.clientId === selectedClientId),
    [zones, selectedClientId]
  );

  const clientShifts = useMemo(
    () => shifts.filter((sh) => sh.clientId === selectedClientId),
    [shifts, selectedClientId]
  );

  const guardRules: GuardRulesConfig = form.guardRules ?? DEFAULT_GUARD_RULES;
  const updateGuardRules = (patch: Partial<GuardRulesConfig>) => {
    setForm((prev) => ({
      ...prev,
      guardRules: {
        ...DEFAULT_GUARD_RULES,
        ...(prev.guardRules ?? {}),
        ...patch,
      },
    }));
  };

  const cabBillingRules: CabBillingRulesConfig =
    form.cabBillingRules ?? DEFAULT_CAB_BILLING_RULES;
  const updateCabBillingRules = (patch: Partial<CabBillingRulesConfig>) => {
    setForm((prev) => ({
      ...prev,
      cabBillingRules: {
        ...DEFAULT_CAB_BILLING_RULES,
        ...(prev.cabBillingRules ?? {}),
        ...patch,
      },
    }));
  };

  const clientVendors = useMemo(
    () =>
      vendors.filter(
        (v) =>
          !v.clientIds || v.clientIds.length === 0 || v.clientIds.includes(selectedClientId)
      ),
    [vendors, selectedClientId]
  );

  const totalVendorShare = useMemo(
    () => form.vendorAllocations.reduce((s, r) => s + (Number(r.sharePct) || 0), 0),
    [form.vendorAllocations]
  );

  const handleAddVendorRule = () => {
    const firstVendor = clientVendors[0]?.id ?? '';
    const nextRule: VendorAllocationRule = {
      vendorId: firstVendor,
      zoneIds: [],
      siteIds: [],
      sharePct: Math.max(0, 100 - totalVendorShare),
      priority: form.vendorAllocations.length + 1,
    };
    setForm((prev) => ({
      ...prev,
      vendorAllocations: [...prev.vendorAllocations, nextRule],
    }));
  };

  const handleUpdateVendorRule = (idx: number, patch: Partial<VendorAllocationRule>) => {
    setForm((prev) => ({
      ...prev,
      vendorAllocations: prev.vendorAllocations.map((r, i) =>
        i === idx ? { ...r, ...patch } : r
      ),
    }));
  };

  const handleRemoveVendorRule = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      vendorAllocations: prev.vendorAllocations.filter((_, i) => i !== idx),
    }));
  };

  const handleSave = async () => {
    if (!userProfile?.uid || !selectedClientId) return;
    setSaving(true);
    try {
      await saveRosterConfig(userProfile.uid, selectedClientId, {
        ...form,
        clientId: selectedClientId,
      });
      showToast({
        title: 'Client roster settings saved',
        description: 'Routing constraints, safety rules, and vendor share rules are active.',
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save settings.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const mapsKeyConfigured = Boolean(ENV_MAPS_KEY || customMapsKey.trim());

  const handleSaveMapsIntegration = async () => {
    if (!userProfile?.uid || !isPlatformAdmin) return;
    setSavingMapsConfig(true);
    try {
      await saveIntegrationSettings(userProfile.uid, {
        googleMapsApiKey: customMapsKey,
        retentionAutoPurgeEnabled: retentionAutoPurge,
      });
      showToast({
        variant: 'success',
        title: 'Maps & integration settings saved',
        description: customMapsKey.trim()
          ? 'Reload browser tab if updating the active Google Maps browser key.'
          : 'Cleared custom runtime key; using VITE_GOOGLE_MAPS_API_KEY if present.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save integration settings',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSavingMapsConfig(false);
    }
  };

  const handlePurgeExpiredTracks = async () => {
    if (!userProfile?.uid) return;
    setPurgingTracks(true);
    try {
      const { deletedChunks } = await purgeExpiredTrackPoints({
        actorUid: userProfile.uid,
        retentionDays: form.trackRetentionDays ?? 90,
      });
      showToast({
        title: 'Track retention cleanup complete',
        description:
          deletedChunks > 0
            ? `Deleted ${deletedChunks} expired raw GPS track chunks. Trip summaries remain intact.`
            : 'No raw GPS track chunks exceeded retention window.',
        variant: 'success',
      });
      setConfirmPurgeOpen(false);
    } catch (err) {
      showToast({
        title: 'Cleanup failed',
        description: err instanceof Error ? err.message : 'Unable to purge raw track chunks.',
        variant: 'error',
      });
    } finally {
      setPurgingTracks(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
        Loading configuration...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-teal-600">
            <Settings2 className="h-4 w-4" />
            <span>Platform &amp; Client Configuration</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">
            Settings &amp; Administration
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Company tax/bank profile, document types, roster &amp; safety constraints, Maps API &amp; GPS retention, and notifications.
          </p>
        </div>

        {(activeTab === 'roster' || activeTab === 'maps') && (
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              disabled={userProfile?.orgType === 'client'}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 focus:border-teal-500 focus:outline-none"
            >
              {clients.length === 0 && <option value="">No active clients</option>}
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>

            {canSave && selectedClientId && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Saving...' : 'Save Client Settings'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Domain Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { key: 'company' as const, label: 'Company & Billing', icon: Building2 },
          { key: 'doctypes' as const, label: 'Document Types', icon: FileCheck2 },
          { key: 'roster' as const, label: 'Roster, Safety & Vendors', icon: Settings2 },
          { key: 'maps' as const, label: 'Maps & GPS Retention', icon: Navigation },
          { key: 'notifications' as const, label: 'Notifications & Templates', icon: Bell },
          ...(isSuperAdmin
            ? [
                { key: 'demo' as const, label: 'Demo Data', icon: Database },
                { key: 'reset' as const, label: 'Data Reset Centre', icon: Trash2 },
              ]
            : []),
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'company' && (
        <div className="space-y-4">
          <DefaultLocationSettingsCard canEdit={isPlatformAdmin} />
          {userProfile?.orgType === 'platform' ? (
            <CompanyBillingSettingsCard
              currentUser={userProfile}
              canEdit={canEditSettings}
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-600">
              Company legal profile, GSTIN, invoice series prefixes, and corporate bank details are managed by Platform Super Admin / Admin users.
            </div>
          )}
        </div>
      )}

      {activeTab === 'doctypes' && (
        <ComplianceDocTypesManager
          docTypes={docTypes}
          clients={clients}
          canManage={canManageCompliance || isPlatformAdmin}
          onRefresh={refreshDocTypes}
        />
      )}

      {activeTab === 'notifications' && (
        <NotificationsSettingsTab canEditAdminTemplates={isPlatformAdmin} />
      )}

      {activeTab === 'demo' && isSuperAdmin && <DemoDataPanel />}

      {activeTab === 'reset' && isSuperAdmin && <DataResetCentrePanel />}

      {activeTab === 'maps' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-teal-600" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Google Maps Browser API Key &amp; Retention Schedule
                  </h2>
                  <p className="text-xs text-slate-500">
                    Optional runtime browser key fallback (restrict key by HTTP referrer in Google Cloud Console). Environment key <code className="font-mono">VITE_GOOGLE_MAPS_API_KEY</code> takes precedence when set.
                  </p>
                </div>
              </div>
              {isPlatformAdmin && (
                <button
                  type="button"
                  disabled={savingMapsConfig}
                  onClick={() => void handleSaveMapsIntegration()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingMapsConfig ? 'Saving…' : 'Save Maps Key'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Google Maps Browser API Key
                </label>
                <input
                  type="text"
                  disabled={!isPlatformAdmin}
                  value={customMapsKey}
                  onChange={(e) => setCustomMapsKey(e.target.value)}
                  placeholder={ENV_MAPS_KEY ? 'Configured via VITE_GOOGLE_MAPS_API_KEY' : 'AIza...'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                />
                <span className="mt-1 block text-[11px] text-slate-400">
                  {ENV_MAPS_KEY
                    ? 'Active environment key detected; runtime key acts as fallback only.'
                    : mapsKeyConfigured
                    ? 'Using saved browser-restricted Google Maps API key.'
                    : 'No Maps API key configured yet; falling back to Haversine calculations and table view.'}
                </span>
              </div>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  disabled={!isPlatformAdmin}
                  checked={retentionAutoPurge}
                  onChange={(e) => setRetentionAutoPurge(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300"
                />
                <span>
                  <strong className="block text-slate-800">
                    Scheduled Raw Track Auto-Purge
                  </strong>
                  <span className="text-[11px] text-slate-500">
                    Automatically prune expired raw <code className="font-mono">/trackPoints</code> chunks beyond client retention days while preserving trip summary km &amp; billing records.
                  </span>
                </span>
              </label>
            </div>
          </div>
        </div>
      )}

      {(activeTab === 'roster' || activeTab === 'maps') && !selectedClientId ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Create an active Client in Masters first to configure roster constraints.
        </div>
      ) : (activeTab === 'roster' || activeTab === 'maps') ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Route Optimization Constraints */}
          <div className={`${activeTab === 'roster' ? '' : 'hidden'} rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Settings2 className="h-4 w-4 text-teal-600" />
              <h2 className="text-base font-semibold text-slate-900">
                Route Generation & Clubbing Limits
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block text-xs font-medium text-slate-700">
                Max Seats per Vehicle
                <input
                  type="number"
                  min={1}
                  max={80}
                  value={form.maxSeatsPerVehicle}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, maxSeatsPerVehicle: Number(e.target.value) || 1 }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Max Employees per Route
                <input
                  type="number"
                  min={1}
                  max={80}
                  value={form.maxEmployeesPerRoute}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, maxEmployeesPerRoute: Number(e.target.value) || 1 }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Max Route Duration (min)
                <input
                  type="number"
                  min={15}
                  max={360}
                  value={form.maxRouteDurationMin}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, maxRouteDurationMin: Number(e.target.value) || 90 }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Pickup Window Before Shift (min)
                <input
                  type="number"
                  min={10}
                  max={240}
                  value={form.pickupWindowMinBeforeShift}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      pickupWindowMinBeforeShift: Number(e.target.value) || 75,
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Max Detour per Employee (min)
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={form.maxDetourMin}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, maxDetourMin: Number(e.target.value) || 15 }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Max Detour per Employee (km)
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={form.maxDetourKm}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, maxDetourKm: Number(e.target.value) || 8 }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Max Wait Time at Pickup (min)
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={form.maxWaitMinAtPickup}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, maxWaitMinAtPickup: Number(e.target.value) || 0 }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Clubbing Max Shift/Pickup Gap (min)
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={form.clubbingMaxShiftGapMin}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      clubbingMaxShiftGapMin: Number(e.target.value) || 30,
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Time Band Width (min)
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={form.timeBandWidthMin ?? 30}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      timeBandWidthMin: Math.max(0, Math.min(180, Number(e.target.value) || 0)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Adjacent Zone Radius (km)
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={form.adjacentZoneMaxKm}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, adjacentZoneMaxKm: Number(e.target.value) || 10 }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Avg City Speed Fallback (km/h)
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={form.avgCitySpeedKmph}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, avgCitySpeedKmph: Number(e.target.value) || 24 }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>
            </div>
          </div>

          {/* Safety Rules & Distance Engine */}
          <div className={`${activeTab === 'roster' ? '' : 'hidden'} space-y-6 lg:col-span-1`}>
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  Night Shift & Women Safety Rules
                </h2>
              </div>

              <div className="space-y-3 text-sm">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.femaleNotFirstPickupNight}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, femaleNotFirstPickupNight: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>
                    <strong className="block text-slate-800">
                      Female employee must NOT be first pickup (Night Shift)
                    </strong>
                    <span className="text-xs text-slate-500">
                      Automatically re-sequences a male colleague as first pickup when present.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.femaleNotLastDropNight}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, femaleNotLastDropNight: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>
                    <strong className="block text-slate-800">
                      Female employee must NOT be last drop (Night Shift)
                    </strong>
                    <span className="text-xs text-slate-500">
                      Ensures female employees are dropped prior to the last stop when possible.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.escortMandatoryNight}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setForm((p) => ({
                        ...p,
                        escortMandatoryNight: checked,
                        guardRules: {
                          ...DEFAULT_GUARD_RULES,
                          ...(p.guardRules ?? {}),
                          femaleNightWindowEnabled: checked,
                        },
                      }));
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>
                    <strong className="block text-slate-800">
                      Security guard mandatory for night routes with women
                    </strong>
                    <span className="text-xs text-slate-500">
                      Marks routes with Guard Required on trip sheets and security desk PDFs.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.allowSingleFemaleNight}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, allowSingleFemaleNight: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>
                    <strong className="block text-slate-800">
                      Allow single female passenger alone at night
                    </strong>
                    <span className="text-xs text-slate-500">
                      When unchecked, flags any 1-woman night route as a safety warning.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer pt-2 border-t border-slate-100">
                  <input
                    type="checkbox"
                    checked={form.allowVehicleUpsizing}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, allowVehicleUpsizing: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>
                    <strong className="block text-slate-800">
                      Allow vehicle upsizing during Route Clubbing
                    </strong>
                    <span className="text-xs text-slate-500">
                      E.g., merge two Sedans into an available 6-seater Ertiga / Tempo Traveller.
                    </span>
                  </span>
                </label>
              </div>
            </div>
          </div>

          <div className={`${activeTab === 'maps' ? '' : 'hidden'} lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-3`}>
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-teal-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  Distance & Travel Time Engine
                </h2>
              </div>
              {mapsKeyConfigured ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Maps API Ready
                </span>
              ) : (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                  Haversine Mode
                </span>
              )}
            </div>

            <label className="flex items-start gap-3 cursor-pointer text-sm">
              <input
                type="checkbox"
                disabled={!mapsKeyConfigured}
                checked={mapsKeyConfigured && form.useGoogleDistanceMatrix}
                onChange={(e) =>
                  setForm((p) => ({ ...p, useGoogleDistanceMatrix: e.target.checked }))
                }
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 disabled:opacity-50"
              />
              <span>
                <strong className="block text-slate-800">
                  Use Google Maps Route Matrix for driving distances
                </strong>
                <span className="text-xs text-slate-500">
                  {mapsKeyConfigured
                    ? 'When enabled, route generation uses real road travel times via Google Maps Routes API, falling back to Haversine if unavailable.'
                    : 'Google Maps key not configured; fast Haversine proximity routing will be used.'}
                </span>
              </span>
            </label>

            <div className="rounded-lg border border-teal-100 bg-teal-50/60 px-3.5 py-2.5 text-xs text-slate-700">
              <p className="font-semibold text-teal-900">
                Designated DETOUR Billing Location (Pickup &amp; Drop Official Basis)
              </p>
              <p className="mt-0.5 text-slate-700">{DETOUR_BILLING_ORIGIN.address}</p>
              <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                Lat {DETOUR_BILLING_ORIGIN.lat}, Lng {DETOUR_BILLING_ORIGIN.lng} · Same methodology applied symmetrically to both pickup (stop → Academy) and drop-off (Academy → stop) distances.
              </p>
            </div>
          </div>

          {/* Guard Route Allocation Rules */}
          <div className={`${activeTab === 'roster' ? '' : 'hidden'} lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-amber-600" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Guard Route Allocation &amp; Billing Rules
                  </h2>
                  <p className="text-xs text-slate-500">
                    Choose manual tick or automatic guard rules, cab seat occupancy, trip start blocks, and billing basis.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                    (guardRules.guardMode ?? 'MANUAL') === 'MANUAL'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-sky-50 border-sky-200 text-sky-800'
                  }`}
                >
                  Mode: {(guardRules.guardMode ?? 'MANUAL') === 'MANUAL' ? 'Manual (Planner ticks)' : 'Automatic'}
                </span>
                <span className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-medium text-amber-800">
                  Billing: {guardRules.guardBillingMode === 'PER_GUARD' ? 'Per Guard' : 'Per Guard Route'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              <label className="block text-xs font-medium text-slate-700">
                Guard Allocation Mode
                <select
                  value={guardRules.guardMode ?? 'MANUAL'}
                  onChange={(e) =>
                    updateGuardRules({ guardMode: e.target.value as GuardMode })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="MANUAL">Manual (tick Guard during cab allocation)</option>
                  <option value="AUTO">Automatic (use night/female/zone rules)</option>
                </select>
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Night Window Start
                <input
                  type="time"
                  value={guardRules.nightStartTime}
                  onChange={(e) => updateGuardRules({ nightStartTime: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Night Window End
                <input
                  type="time"
                  value={guardRules.nightEndTime}
                  onChange={(e) => updateGuardRules({ nightEndTime: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Guard Billing Mode
                <select
                  value={guardRules.guardBillingMode}
                  onChange={(e) =>
                    updateGuardRules({ guardBillingMode: e.target.value as GuardBillingMode })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="PER_ROUTE">Per Route (flat Guard Route Charge)</option>
                  <option value="PER_GUARD">Per Guard (no double-charge on clubbed routes)</option>
                </select>
              </label>
            </div>

            {(guardRules.guardMode ?? 'MANUAL') === 'MANUAL' && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                In <strong>Manual</strong> mode, nothing sets a guard automatically. The rules below are kept for reference and only display an optional advisory hint on routes without ticking the Guard checkbox.
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-sm">
              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={guardRules.femaleNightWindowEnabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setForm((prev) => ({
                      ...prev,
                      escortMandatoryNight: checked,
                      guardRules: {
                        ...DEFAULT_GUARD_RULES,
                        ...(prev.guardRules ?? {}),
                        femaleNightWindowEnabled: checked,
                      },
                    }));
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Auto-mark Guard Required for female employees in night window
                  </strong>
                  <span className="text-xs text-slate-500">
                    Triggers when shift is flagged night or pickup/drop falls between {guardRules.nightStartTime} and {guardRules.nightEndTime}.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={guardRules.mandateAllRoutesOnNightShift}
                  onChange={(e) =>
                    updateGuardRules({ mandateAllRoutesOnNightShift: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Mandate Guard on ALL night-shift routes
                  </strong>
                  <span className="text-xs text-slate-500">
                    Requires a guard on every cab during night shifts regardless of passenger gender.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={guardRules.guardOccupiesSeat}
                  onChange={(e) => updateGuardRules({ guardOccupiesSeat: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Guard occupies 1 cab seat (reduces employee capacity by 1)
                  </strong>
                  <span className="text-xs text-slate-500">
                    E.g., a 4-seater Sedan with 3 usable seats carries up to 2 employees + 1 guard.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={guardRules.blockTripStartWithoutGuard}
                  onChange={(e) =>
                    updateGuardRules({ blockTripStartWithoutGuard: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Block Trip Start without Guard unless Supervisor overrides
                  </strong>
                  <span className="text-xs text-slate-500">
                    When disabled, trip can start after logging a missing-guard reason &amp; supervisor alert.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={guardRules.chargeableByDefault}
                  onChange={(e) => updateGuardRules({ chargeableByDefault: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Mark Guard Route Chargeable by default
                  </strong>
                  <span className="text-xs text-slate-500">
                    Planners can still untick Chargeable per route in the roster workspace.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={guardRules.showGuardAdvisory !== false}
                  onChange={(e) => updateGuardRules({ showGuardAdvisory: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Show guard advisory on routes (Manual mode)
                  </strong>
                  <span className="text-xs text-slate-500">
                    Displays a yellow reminder when a route matches night, female, or zone rules. Never ticks Guard automatically.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={Boolean(guardRules.chargeOnlyIfBoarded)}
                  onChange={(e) => updateGuardRules({ chargeOnlyIfBoarded: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Require driver confirmation for guard billing
                  </strong>
                  <span className="text-xs text-slate-500">
                    Off by default: every ticked chargeable route is billed even without driver confirmation. Turn on to bill only when the driver confirms the guard boarded.
                  </span>
                </span>
              </label>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-slate-800">
                Mandated Shifts (Always require Guard)
              </p>
              {clientShifts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No active shifts configured for this client yet.
                </p>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {clientShifts.map((sh) => {
                    const checked = guardRules.mandateShiftIds.includes(sh.id);
                    return (
                      <label
                        key={sh.id}
                        className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const nextIds = checked
                              ? guardRules.mandateShiftIds.filter((id) => id !== sh.id)
                              : [...guardRules.mandateShiftIds, sh.id];
                            updateGuardRules({ mandateShiftIds: nextIds });
                          }}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                        />
                        <span>
                          {sh.name} ({sh.loginTime}–{sh.logoutTime})
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Trip Execution, Closure Approval & OTP */}
          <div className={`${activeTab === 'roster' ? '' : 'hidden'} lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Trip Execution &amp; Closure Controls
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Configure billing rate-lock approval workflow and employee boarding OTP verification on trips.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-sm">
              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={form.requireTripClosureApproval !== false}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, requireTripClosureApproval: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Require Admin / Client approval before locking trip closure &amp; marking Billable
                  </strong>
                  <span className="text-xs text-slate-500">
                    When disabled, submitting closure metrics immediately approves and freezes rate snapshots on the trip.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={Boolean(form.enableTripOtp)}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, enableTripOtp: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                  <span>
                    <strong className="block text-slate-800">
                      Enable 4-digit employee boarding OTP on Trip Sheets
                    </strong>
                    <span className="text-xs text-slate-500">
                      Generates per-stop OTPs on published trips for verification on the Trip Sheet and Driver App.
                    </span>
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 md:grid-cols-3 text-sm">
                <label className="block text-xs font-medium text-slate-700">
                  Driver Trip Accept Timeout (min)
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={form.driverAcceptTimeoutMin ?? 30}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        driverAcceptTimeoutMin: Math.max(5, Math.min(240, Number(e.target.value) || 30)),
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                  <span className="mt-1 block text-[11px] font-normal text-slate-500">
                    Unaccepted trips after this SLA raise an alert for dispatcher re-allocation.
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                  <input
                    type="checkbox"
                    checked={Boolean(form.enableDriverPhoneOtp)}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, enableDriverPhoneOtp: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>
                    <strong className="block text-slate-800">
                      Enable Phone OTP Login on Driver App
                    </strong>
                    <span className="text-xs text-slate-500">
                      Allows drivers without a Gmail account to sign in via SMS OTP at /driver.
                    </span>
                  </span>
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Control Room / SOS Phones
                  <input
                    type="text"
                    value={(form.emergencyContactPhones ?? []).join(', ')}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        emergencyContactPhones: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean)
                          .slice(0, 5),
                      }))
                    }
                    placeholder="e.g. +91 9876543210, 112"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                  <span className="mt-1 block text-[11px] font-normal text-slate-500">
                    Shown on the Driver App SOS screen for one-tap emergency calling.
                  </span>
                </label>
              </div>
            </div>

          {/* Live Vehicle Tracking, Geofencing & GPS Alerts */}
          <div className={`${activeTab === 'maps' ? '' : 'hidden'} lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Navigation className="h-4 w-4 text-emerald-600" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Live GPS Tracking, Geofencing &amp; Alert Thresholds
                  </h2>
                  <p className="text-xs text-slate-500">
                    Configure driver GPS capture cadence, stop/site geofences, real-time alert SLAs, distance audit tolerance, and raw track retention.
                  </p>
                </div>
              </div>
              {canSave && (
                <button
                  type="button"
                  onClick={() => setConfirmPurgeOpen(true)}
                  disabled={purgingTracks}
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  {purgingTracks
                    ? 'Purging...'
                    : `Purge Tracks > ${form.trackRetentionDays ?? 90}d`}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4 text-sm">
              <label className="block text-xs font-medium text-slate-700">
                Pre-Start Tracking Window (min)
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={form.trackingLeadMinBeforeStart ?? 15}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      trackingLeadMinBeforeStart: Math.max(0, Math.min(60, Number(e.target.value) || 0)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                GPS Update Interval (sec)
                <input
                  type="number"
                  min={5}
                  max={60}
                  value={form.gpsUpdateIntervalSec ?? 12}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      gpsUpdateIntervalSec: Math.max(5, Math.min(60, Number(e.target.value) || 12)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                GPS Distance Trigger (m)
                <input
                  type="number"
                  min={10}
                  max={500}
                  value={form.gpsUpdateDistanceM ?? 50}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      gpsUpdateDistanceM: Math.max(10, Math.min(500, Number(e.target.value) || 50)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Stop / Site Geofence Radius (m)
                <input
                  type="number"
                  min={25}
                  max={1000}
                  value={form.geofenceRadiusM ?? 100}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      geofenceRadiusM: Math.max(25, Math.min(1000, Number(e.target.value) || 100)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Late Start Alert After (min)
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={form.lateStartAlertMin ?? 15}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      lateStartAlertMin: Math.max(1, Math.min(120, Number(e.target.value) || 15)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                No GPS Signal Alert (min)
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={form.noSignalAlertMin ?? 5}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      noSignalAlertMin: Math.max(1, Math.min(60, Number(e.target.value) || 5)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Max Route Deviation (m)
                <input
                  type="number"
                  min={100}
                  max={10000}
                  value={form.routeDeviationMaxM ?? 1000}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      routeDeviationMaxM: Math.max(100, Math.min(10000, Number(e.target.value) || 1000)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Overspeed Limit (km/h)
                <input
                  type="number"
                  min={30}
                  max={160}
                  value={form.overspeedLimitKmph ?? 80}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      overspeedLimitKmph: Math.max(30, Math.min(160, Number(e.target.value) || 80)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Long Unplanned Stop (min)
                <input
                  type="number"
                  min={2}
                  max={120}
                  value={form.longStopAlertMin ?? 10}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      longStopAlertMin: Math.max(2, Math.min(120, Number(e.target.value) || 10)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Late ETA Buffer Alert (min)
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={form.etaBufferAlertMin ?? 10}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      etaBufferAlertMin: Math.max(1, Math.min(60, Number(e.target.value) || 10)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                GPS vs Odo Variance Flag (%)
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={form.kmVarianceThresholdPct ?? 10}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      kmVarianceThresholdPct: Math.max(1, Math.min(100, Number(e.target.value) || 10)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Raw Track Retention (days)
                <input
                  type="number"
                  min={7}
                  max={730}
                  value={form.trackRetentionDays ?? 90}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      trackRetentionDays: Math.max(7, Math.min(730, Number(e.target.value) || 90)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>
            </div>
          </div>

          {/* Supervisor Control Desk, Cab Free Alert & Dead Km Settings */}
          <div className={`${activeTab === 'roster' ? '' : 'hidden'} lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Supervisor Control Desk &amp; Cab Free Alert Controls
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Configure Driver &apos;Duty Complete&apos; safety checks, popup siren cadence, admin escalation SLA, idle threshold, and dead km billing.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 text-sm">
              <label className="block text-xs font-medium text-slate-700">
                Alert Repeat (sec)
                <input
                  type="number"
                  min={10}
                  max={120}
                  value={form.alertRepeatIntervalSec ?? 25}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      alertRepeatIntervalSec: Math.max(10, Math.min(120, Number(e.target.value) || 25)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Escalate to Admin (min)
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={form.escalationMin ?? 3}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      escalationMin: Math.max(1, Math.min(30, Number(e.target.value) || 3)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Idle Alert Threshold (min)
                <input
                  type="number"
                  min={5}
                  max={180}
                  value={form.idleThresholdMin ?? 30}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      idleThresholdMin: Math.max(5, Math.min(180, Number(e.target.value) || 30)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Max Driver Duty (hrs)
                <input
                  type="number"
                  min={6}
                  max={18}
                  value={form.maxDutyHours ?? 12}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      maxDutyHours: Math.max(6, Math.min(18, Number(e.target.value) || 12)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Snooze Duration (min)
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={form.snoozeDurationMin ?? 5}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      snoozeDurationMin: Math.max(1, Math.min(30, Number(e.target.value) || 5)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Default Sound Volume (%)
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.defaultSoundVolumePct ?? 80}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      defaultSoundVolumePct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-sm pt-2">
              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={form.allowDutyCompleteOnlyWhenAllDropped !== false}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, allowDutyCompleteOnlyWhenAllDropped: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Require all employees Dropped / No-show before Duty Complete
                  </strong>
                  <span className="text-xs text-slate-500">
                    Blocks driver &apos;DUTY COMPLETE&apos; button until every passenger on the active trip is resolved.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={Boolean(form.billDeadKmPerRateCard)}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, billDeadKmPerRateCard: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Bill Dead Km (repositioning km) per Rate Card extra-km rate
                  </strong>
                  <span className="text-xs text-slate-500">
                    Off by default: dead km is tracked for SLA &amp; efficiency reporting without adding charges unless enabled here.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Replacement Taxi & Cab Deduction Rules (Phase 9D) */}
          <div className={`${activeTab === 'roster' ? '' : 'hidden'} lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Replacement Taxi &amp; Cab Deduction Rules
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Configure deduction auto-approval limits, GST ordering, parent vendor liability,
                client billing vehicle type, vendor dispute window, and repeat-offender alerts.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 text-sm">
              <label className="block text-xs font-medium text-slate-700">
                Auto-Approve Deduction Up To (₹)
                <input
                  type="number"
                  min={0}
                  max={50000}
                  value={form.taxiAutoApproveLimit ?? 2000}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      taxiAutoApproveLimit: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
                <span className="mt-1 block text-[11px] text-slate-400">
                  Deductions above this require Admin approval (0 = always require approval).
                </span>
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Vendor Dispute Window (Days)
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={form.taxiDisputeWindowDays ?? 7}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      taxiDisputeWindowDays: Math.max(1, Math.min(60, Number(e.target.value) || 7)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
                <span className="mt-1 block text-[11px] text-slate-400">
                  Days after trip date during which a vendor can contest a cab deduction.
                </span>
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Repeat Offender Alert Threshold (per month)
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={form.repeatDenialDelayAlertCount ?? 3}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      repeatDenialDelayAlertCount: Math.max(
                        1,
                        Math.min(30, Number(e.target.value) || 3)
                      ),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
                <span className="mt-1 block text-[11px] text-slate-400">
                  Alerts Admin when a cab or driver reaches this many denials/delays in a month.
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-sm pt-2">
              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={Boolean(form.deductTaxiBeforeGst)}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, deductTaxiBeforeGst: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">Deduct Taxi Amount Before GST</strong>
                  <span className="text-xs text-slate-500">
                    When checked, approved cab deductions reduce the taxable subtotal before GST &amp;
                    TDS; unchecked deducts after GST (credit note style).
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={Boolean(form.deductTaxiFromParentVendorToo)}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, deductTaxiFromParentVendorToo: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Also Mirror Sub-vendor Deductions on Parent Vendor Statement
                  </strong>
                  <span className="text-xs text-slate-500">
                    Includes sub-vendor cab deductions in the parent primary vendor&apos;s billing
                    statement when we pay through the parent vendor.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={Boolean(form.billClientUsingTaxiVehicleType)}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, billClientUsingTaxiVehicleType: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Bill Client Using Replacement Taxi Vehicle Type (When Higher)
                  </strong>
                  <span className="text-xs text-slate-500">
                    Off by default: client is billed at original planned vehicle rate unless
                    upgraded taxi rate billing is agreed.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={form.notifyEmployeesOnTaxiDeploy !== false}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, notifyEmployeesOnTaxiDeploy: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Prepare Employee &apos;Updated Cab Details&apos; Notifications
                  </strong>
                  <span className="text-xs text-slate-500">
                    Generates copyable / WhatsApp / SMS messages with replacement taxi details for
                    every employee on the trip.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Messaging Centre Rules (Phase 9E) */}
          <div className={`${activeTab === 'roster' ? '' : 'hidden'} lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Messaging Centre Rules (Zero-Cost WhatsApp / SMS / Email)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Configure country code, phone privacy rules, arrival/delay reminder thresholds,
                auto-prepare triggers, and quiet hours.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 text-sm">
              <label className="block text-xs font-medium text-slate-700">
                Default Country Code
                <input
                  type="text"
                  maxLength={8}
                  value={form.messagingCountryCode ?? '+91'}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, messagingCountryCode: e.target.value || '+91' }))
                  }
                  placeholder="+91"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Hindi Template Script
                <select
                  value={form.hindiScript ?? 'roman'}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      hindiScript: e.target.value === 'devanagari' ? 'devanagari' : 'roman',
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                >
                  <option value="roman">Roman (Hinglish)</option>
                  <option value="devanagari">Devanagari (हिन्दी)</option>
                </select>
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Pickup Reminder Lead (min)
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={form.pickupReminderLeadMin ?? 45}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      pickupReminderLeadMin: Math.max(5, Math.min(240, Number(e.target.value) || 45)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Cab Arriving Alert (min)
                <input
                  type="number"
                  min={2}
                  max={45}
                  value={form.arrivalAlertMin ?? 10}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      arrivalAlertMin: Math.max(2, Math.min(45, Number(e.target.value) || 10)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Arrival Proximity (meters)
                <input
                  type="number"
                  min={200}
                  max={10000}
                  value={form.arrivalAlertDistanceM ?? 1500}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      arrivalAlertDistanceM: Math.max(
                        200,
                        Math.min(10000, Number(e.target.value) || 1500)
                      ),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Delay Alert Buffer (min)
                <input
                  type="number"
                  min={2}
                  max={60}
                  value={form.delayBufferMin ?? 10}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      delayBufferMin: Math.max(2, Math.min(60, Number(e.target.value) || 10)),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-sm">
              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={form.includeDriverPhoneInEmpMsg !== false}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, includeDriverPhoneInEmpMsg: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Include Driver Phone in Employee Messages
                  </strong>
                  <span className="text-xs text-slate-500">
                    On by default: lets employees coordinate with their assigned driver/taxi.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={Boolean(form.includeEmpPhoneInDriverMsg)}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, includeEmpPhoneInDriverMsg: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">
                    Include Employee Phones in Driver Messages
                  </strong>
                  <span className="text-xs text-slate-500">
                    Off by default for employee privacy: drivers view masked contact or call inside Driver App.
                  </span>
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              <label className="flex items-center gap-2 rounded-lg border border-slate-200 p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.autoPrepareOnPublish !== false}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, autoPrepareOnPublish: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span className="font-medium text-slate-700">Auto-prepare on Roster Publish</span>
              </label>
              <label className="flex items-center gap-2 rounded-lg border border-slate-200 p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.autoPrepareOnDriverChange !== false}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, autoPrepareOnDriverChange: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span className="font-medium text-slate-700">Auto-prepare on Cab/Driver Change</span>
              </label>
              <label className="flex items-center gap-2 rounded-lg border border-slate-200 p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.autoPrepareOnTaxiDeploy !== false}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, autoPrepareOnTaxiDeploy: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span className="font-medium text-slate-700">Auto-prepare on Taxi Deploy</span>
              </label>
              <label className="flex items-center gap-2 rounded-lg border border-slate-200 p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.autoPrepareOnCancel !== false}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, autoPrepareOnCancel: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span className="font-medium text-slate-700">Auto-prepare on Cancellation</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
              <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={Boolean(form.quietHoursEnabled)}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, quietHoursEnabled: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                Enable Quiet Hours (suppress Due Now urgent alerts overnight)
              </label>
              <div className="flex items-center gap-2">
                <span className="text-slate-600">From</span>
                <input
                  type="time"
                  value={form.quietHoursStart ?? '22:00'}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, quietHoursStart: e.target.value || '22:00' }))
                  }
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                />
                <span className="text-slate-600">To</span>
                <input
                  type="time"
                  value={form.quietHoursEnd ?? '06:00'}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, quietHoursEnd: e.target.value || '06:00' }))
                  }
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Cab-Wise Monthly Billing & Eligibility Rules (Phase 10A) */}
          <div className={`${activeTab === 'roster' ? '' : 'hidden'} lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Cab-Wise Monthly Billing &amp; Eligibility Rules
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Control GPS exception billing policy, driver/employee no-show billing treatment, post-dispatch cancellation charges, and roster/driver-event gating.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 text-sm">
              <label className="block text-xs font-medium text-slate-700">
                GPS Exception Billing Policy
                <select
                  value={cabBillingRules.gpsExceptionBillingPolicy}
                  onChange={(e) =>
                    updateCabBillingRules({
                      gpsExceptionBillingPolicy: e.target.value as CabBillingRulesConfig['gpsExceptionBillingPolicy'],
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="BLOCK_UNTIL_APPROVED">Block until manually approved</option>
                  <option value="BILL_BUT_FLAG">Bill automatically &amp; flag exception</option>
                </select>
                <span className="mt-1 block text-[11px] text-slate-400">
                  Manual GPS approvals require an audit reason in Cab Reconciliation.
                </span>
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Driver No-Show / Vehicle Not Provided
                <select
                  value={cabBillingRules.driverNoShowRule}
                  onChange={(e) =>
                    updateCabBillingRules({
                      driverNoShowRule: e.target.value as CabBillingRulesConfig['driverNoShowRule'],
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="NO_BILL">No Bill (₹0 payable)</option>
                  <option value="PENALTY">No Bill + Apply Penalty</option>
                </select>
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Driver No-Show Penalty (₹)
                <input
                  type="number"
                  min={0}
                  max={25000}
                  disabled={cabBillingRules.driverNoShowRule !== 'PENALTY'}
                  value={cabBillingRules.driverNoShowPenaltyAmount}
                  onChange={(e) =>
                    updateCabBillingRules({
                      driverNoShowPenaltyAmount: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums disabled:bg-slate-50 disabled:text-slate-400"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                Cancelled After Dispatch Charge (₹)
                <input
                  type="number"
                  min={0}
                  max={25000}
                  value={cabBillingRules.cancelledAfterDispatchCharge}
                  onChange={(e) =>
                    updateCabBillingRules({
                      cancelledAfterDispatchCharge: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
                <span className="mt-1 block text-[11px] text-slate-400">
                  Minimum cancellation payout when cab is cancelled after dispatch.
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-sm pt-1">
              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={cabBillingRules.employeeNoShowBillable !== false}
                  onChange={(e) =>
                    updateCabBillingRules({ employeeNoShowBillable: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">Employee No-Show is Billable</strong>
                  <span className="text-xs text-slate-500">
                    When checked, cab is still paid if driver arrived and employees did not board.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={cabBillingRules.requirePublishedRosterForBilling !== false}
                  onChange={(e) =>
                    updateCabBillingRules({ requirePublishedRosterForBilling: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">Require Published Roster</strong>
                  <span className="text-xs text-slate-500">
                    Unallocated / ad-hoc trips require explicit Admin approval before cab payout.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={cabBillingRules.requireDriverEventsForBilling !== false}
                  onChange={(e) =>
                    updateCabBillingRules({ requireDriverEventsForBilling: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-slate-800">Require Driver App Events</strong>
                  <span className="text-xs text-slate-500">
                    Blocks cab billing if no Driver App trip events or completion logs are present.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Vendor Allocation Share % & Priority Rules */}
          <div className={`${activeTab === 'roster' ? '' : 'hidden'} lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4`}>
            <div className="flex flex-col gap-3 border-b border-slate-100 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-teal-600" />
                  <h2 className="text-base font-semibold text-slate-900">
                    Vendor Allocation Rules (Zone/Site Share % & Priority)
                  </h2>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Assign compliant primary vendors to zones or sites with target trip share % (e.g., Vendor A 60%, Vendor B 40%).
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span
                  className={`text-xs font-semibold px-2.5 py-1 rounded-md ${
                    totalVendorShare === 100 || form.vendorAllocations.length === 0
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  Total Share: {totalVendorShare}%
                </span>
                {canSave && (
                  <button
                    type="button"
                    onClick={handleAddVendorRule}
                    disabled={clientVendors.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Vendor Rule
                  </button>
                )}
              </div>
            </div>

            {form.vendorAllocations.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No vendor share rules configured yet. Auto-allocation will pick from all active compliant cabs assigned to this client.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Priority</th>
                      <th className="py-2 pr-3">Primary Vendor</th>
                      <th className="py-2 pr-3">Zones (empty = All)</th>
                      <th className="py-2 pr-3">Sites (empty = All)</th>
                      <th className="py-2 pr-3">Share %</th>
                      <th className="py-2 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {form.vendorAllocations.map((rule, idx) => (
                      <tr key={`${rule.vendorId}_${idx}`}>
                        <td className="py-2.5 pr-3 w-20">
                          <input
                            type="number"
                            min={1}
                            max={99}
                            value={rule.priority}
                            onChange={(e) =>
                              handleUpdateVendorRule(idx, {
                                priority: Number(e.target.value) || 1,
                              })
                            }
                            className="w-16 rounded border border-slate-300 px-2 py-1 text-sm"
                          />
                        </td>
                        <td className="py-2.5 pr-3 min-w-[200px]">
                          <select
                            value={rule.vendorId}
                            onChange={(e) =>
                              handleUpdateVendorRule(idx, { vendorId: e.target.value })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                          >
                            {clientVendors.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.tradeName || v.legalName} ({v.code})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 pr-3 min-w-[180px]">
                          <select
                            multiple
                            value={rule.zoneIds}
                            onChange={(e) => {
                              const selected = Array.from(e.target.selectedOptions).map(
                                (o) => o.value
                              );
                              handleUpdateVendorRule(idx, { zoneIds: selected });
                            }}
                            className="h-20 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            {clientZones.map((z) => (
                              <option key={z.id} value={z.id}>
                                {z.name} ({z.code})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 pr-3 min-w-[160px]">
                          <select
                            multiple
                            value={rule.siteIds}
                            onChange={(e) => {
                              const selected = Array.from(e.target.selectedOptions).map(
                                (o) => o.value
                              );
                              handleUpdateVendorRule(idx, { siteIds: selected });
                            }}
                            className="h-20 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            {clientSites.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 pr-3 w-28">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={rule.sharePct}
                            onChange={(e) =>
                              handleUpdateVendorRule(idx, {
                                sharePct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                              })
                            }
                            className="w-20 rounded border border-slate-300 px-2 py-1 text-sm"
                          />
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleRemoveVendorRule(idx)}
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            aria-label="Remove vendor rule"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          </div>
      ) : null}

      <ConfirmDialog
        open={confirmPurgeOpen}
        title={`Purge raw GPS tracks older than ${form.trackRetentionDays ?? 90} days?`}
        description="This permanently deletes expired raw trackPoints breadcrumb chunks. Trip GPS km totals and approved invoices remain intact."
        confirmLabel="Purge Expired Tracks"
        variant="danger"
        busy={purgingTracks}
        onConfirm={handlePurgeExpiredTracks}
        onCancel={() => setConfirmPurgeOpen(false)}
      />
    </div>
  );
};
