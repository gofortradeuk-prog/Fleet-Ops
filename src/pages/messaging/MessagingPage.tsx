import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  FlaskConical,
  MessageCircle,
  MessageSquare,
  Moon,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { SendQueuePanel } from '../../components/messaging/SendQueuePanel';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { usePermission } from '../../hooks/usePermission';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { getSoundPrefs, isWebAudioUnlocked, playTripAssignedPing, unlockWebAudio } from '../../lib/soundAlerts';
import { listScopedEmployees, listScopedShiftsForEmployees } from '../../services/employees.service';
import { getTodayIso } from '../../services/fleet.service';
import {
  buildDriverMessageVars,
  buildEmployeeMessageVars,
  buildRosterCoverageReports,
  buildSamplePreviewBundle,
  computeDueMessages,
  DEFAULT_TEMPLATES,
  ensureEmployeeGreetingBody,
  listMessageTemplates,
  listScopedMessages,
  MESSAGE_TYPE_META,
  prepareMessagesForTrips,
  recordRosterMessagingAudit,
  renderTemplateString,
  resolveTemplate,
  saveDirectMessageLog,
  saveMessageTemplate,
  seedDefaultMessageTemplatesForClient,
  sendMessage,
  TEMPLATE_PLACEHOLDERS,
} from '../../services/messaging.service';
import { listScopedRosterConfigs, listScopedTrips } from '../../services/trips.service';
import { subscribeScopedLiveLocations } from '../../services/tracking.service';
import { listScopedClientsSitesZones, listScopedVendors } from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type { ShiftRecord, SiteRecord } from '../../types/masters';
import type {
  DueMessageCandidate,
  MessageChannel,
  MessageLanguage,
  MessageRecord,
  MessageTemplateRecord,
  MessageType,
} from '../../types/messaging';
import type { LiveLocationRecord, RosterConfigRecord, TripRecord } from '../../types/roster';

type MessagingTab = 'queue' | 'due' | 'templates' | 'logs' | 'test';

export const MessagingPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const canEditTemplates = usePermission('messaging', 'edit');
  const canSend = usePermission('messaging', 'create');

  const isVendorScoped =
    userProfile?.orgType === 'vendor' || userProfile?.orgType === 'subvendor';

  const [activeTab, setActiveTab] = useState<MessagingTab>('queue');
  const [loading, setLoading] = useState(true);
  const [preparing, setPreparing] = useState(false);

  const [searchParams, setSearchParams] = useSearchParams();
  const initialDateParam = searchParams.get('date');

  // Filters
  const [dateFilter, setDateFilter] = useState<string>(() =>
    initialDateParam !== null ? initialDateParam : getTodayIso()
  );
  const [clientFilter, setClientFilter] = useState('ALL');
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [shiftFilter, setShiftFilter] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');

  // Data
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [templates, setTemplates] = useState<MessageTemplateRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, RosterConfigRecord>>(new Map());
  const [liveLocations, setLiveLocations] = useState<LiveLocationRecord[]>([]);

  // Due alert chime
  const [dueSoundOn, setDueSoundOn] = useState(true);
  const seenDueIdsRef = useRef<Set<string>>(new Set());
  const seededDefaultsRef = useRef(false);

  // Template editor state
  const [tplClientId, setTplClientId] = useState<string>('ALL');
  const [tplType, setTplType] = useState<MessageType>(
    isVendorScoped ? 'DRIVER_ROSTER' : 'EMP_BOOKING'
  );
  const [tplLang, setTplLang] = useState<MessageLanguage>('en');
  const [tplName, setTplName] = useState('');
  const [tplBody, setTplBody] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  // Sample & Test Send state
  const [testPhone, setTestPhone] = useState(() => userProfile?.phone || '');
  const [testEmail, setTestEmail] = useState(() => userProfile?.email || '');
  const [testType, setTestType] = useState<MessageType>('EMP_BOOKING');
  const [testLang, setTestLang] = useState<MessageLanguage>('en');

  const loadMessagesForFilter = useCallback(
    async (targetDate: string) => {
      if (!userProfile) return [] as MessageRecord[];
      try {
        return await listScopedMessages(userProfile, targetDate || undefined);
      } catch (err) {
        showToast({
          title: 'Could not load queued messages',
          description: extractFriendlyErrorMessage(err),
          variant: 'error',
        });
        return [] as MessageRecord[];
      }
    },
    [userProfile, showToast]
  );

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [tripRows, msgRows, tplRows, vendorRows] = await Promise.all([
        listScopedTrips(userProfile),
        loadMessagesForFilter(dateFilter),
        listMessageTemplates(userProfile).catch(() => [] as MessageTemplateRecord[]),
        listScopedVendors(userProfile).catch(() => [] as VendorRecord[]),
      ]);
      const masters = await listScopedClientsSitesZones(userProfile, vendorRows);
      const clientIds = Array.from(
        new Set([...tripRows.map((t) => t.clientId), ...masters.clients.map((c) => c.id)])
      );
      const [shiftRows, cfgMap, empRows] = await Promise.all([
        listScopedShiftsForEmployees(userProfile, clientIds),
        listScopedRosterConfigs(userProfile, clientIds),
        isVendorScoped
          ? Promise.resolve([] as EmployeeRecord[])
          : listScopedEmployees(userProfile, clientIds).catch(() => [] as EmployeeRecord[]),
      ]);

      let effectiveTemplates = tplRows;
      if (canEditTemplates && !seededDefaultsRef.current && userProfile.uid) {
        seededDefaultsRef.current = true;
        const targetClientIds =
          userProfile.orgType === 'platform'
            ? ['ALL', ...masters.clients.map((c) => c.id)]
            : userProfile.orgType === 'client' && userProfile.orgId
            ? [userProfile.orgId]
            : [];
        let createdCount = 0;
        for (const cid of targetClientIds) {
          createdCount += await seedDefaultMessageTemplatesForClient(
            userProfile.uid,
            cid,
            tplRows
          ).catch(() => 0);
        }
        if (createdCount > 0) {
          effectiveTemplates = await listMessageTemplates(userProfile).catch(() => tplRows);
        }
      }

      setTrips(tripRows);
      setMessages(msgRows);
      setTemplates(effectiveTemplates);
      setClients(masters.clients);
      setSites(masters.sites);
      setShifts(shiftRows);
      setVendors(vendorRows);
      setEmployees(empRows);
      setConfigsMap(cfgMap);
    } catch (err) {
      showToast({
        title: 'Could not load Messaging Centre',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [userProfile, isVendorScoped, canEditTemplates, showToast, loadMessagesForFilter, dateFilter]);

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userProfile, isVendorScoped, canEditTemplates]);

  const initialDateLoadedRef = useRef(true);
  useEffect(() => {
    if (initialDateLoadedRef.current) {
      initialDateLoadedRef.current = false;
      return;
    }
    if (!userProfile) return;
    let cancelled = false;
    void loadMessagesForFilter(dateFilter).then((rows) => {
      if (!cancelled) setMessages(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [dateFilter, userProfile, loadMessagesForFilter]);

  const otherTripDates = useMemo(() => {
    if (!dateFilter) return [] as Array<{ date: string; count: number }>;
    const counts = new Map<string, number>();
    for (const t of trips) {
      if (t.isDeleted || !t.date || t.date === dateFilter) continue;
      if (clientFilter !== 'ALL' && t.clientId !== clientFilter) continue;
      if (siteFilter !== 'ALL' && t.siteId !== siteFilter) continue;
      if (shiftFilter !== 'ALL' && t.shiftId !== shiftFilter) continue;
      if (vendorFilter !== 'ALL' && t.vendorId !== vendorFilter && t.subVendorId !== vendorFilter) continue;
      counts.set(t.date, (counts.get(t.date) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 5);
  }, [trips, dateFilter, clientFilter, siteFilter, shiftFilter, vendorFilter]);

  useEffect(() => {
    if (!userProfile) return;
    return subscribeScopedLiveLocations({
      currentUser: userProfile,
      activeClientTrips: trips,
      onData: setLiveLocations,
    });
  }, [userProfile, trips]);

  const sitesById = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const shiftsById = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);
  const clientsById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const employeesById = useMemo(() => {
    const map = new Map<string, EmployeeRecord>();
    for (const e of employees) {
      map.set(e.id, e);
      map.set(e.employeeId, e);
    }
    return map;
  }, [employees]);

  const liveLocByVehicle = useMemo(
    () => new Map(liveLocations.map((l) => [l.vehicleId, l])),
    [liveLocations]
  );

  const filteredTrips = useMemo(() => {
    return trips.filter((t) => {
      if (t.isDeleted) return false;
      if (dateFilter && t.date !== dateFilter) return false;
      if (clientFilter !== 'ALL' && t.clientId !== clientFilter) return false;
      if (siteFilter !== 'ALL' && t.siteId !== siteFilter) return false;
      if (shiftFilter !== 'ALL' && t.shiftId !== shiftFilter) return false;
      if (vendorFilter !== 'ALL' && t.vendorId !== vendorFilter && t.subVendorId !== vendorFilter) {
        return false;
      }
      return true;
    });
  }, [trips, dateFilter, clientFilter, siteFilter, shiftFilter, vendorFilter]);

  const filteredMessages = useMemo(() => {
    return messages.filter((m) => {
      if (isVendorScoped && m.recipientType !== 'DRIVER') return false;
      if (dateFilter && m.date !== dateFilter) return false;
      if (clientFilter !== 'ALL' && m.clientId !== clientFilter) return false;
      if (siteFilter !== 'ALL' && m.siteId !== siteFilter) return false;
      if (shiftFilter !== 'ALL' && m.shiftId !== shiftFilter) return false;
      if (vendorFilter !== 'ALL' && m.vendorId !== vendorFilter && m.subVendorId !== vendorFilter) {
        return false;
      }
      return true;
    });
  }, [messages, isVendorScoped, dateFilter, clientFilter, siteFilter, shiftFilter, vendorFilter]);

  const dueCandidates = useMemo(() => {
    if (isVendorScoped) return [] as DueMessageCandidate[];
    return computeDueMessages({
      trips: filteredTrips.length > 0 ? filteredTrips : trips,
      liveLocationsByVehicleId: liveLocByVehicle,
      configsByClientId: configsMap,
      sentMessages: messages,
      shiftsById,
    });
  }, [isVendorScoped, filteredTrips, trips, liveLocByVehicle, configsMap, messages, shiftsById]);

  useEffect(() => {
    const urgent = dueCandidates.filter((d) => !d.quietHoursSuppressed);
    let hasNew = false;
    for (const d of urgent) {
      if (!seenDueIdsRef.current.has(d.id)) {
        seenDueIdsRef.current.add(d.id);
        hasNew = true;
      }
    }
    if (hasNew && dueSoundOn && isWebAudioUnlocked()) {
      const prefs = getSoundPrefs();
      playTripAssignedPing(prefs.muted ? 0 : prefs.volumePct);
    }
  }, [dueCandidates, dueSoundOn]);

  const activeCountryCode = useMemo(() => {
    if (clientFilter !== 'ALL') {
      return configsMap.get(clientFilter)?.messagingCountryCode || '+91';
    }
    const first = Array.from(configsMap.values())[0];
    return first?.messagingCountryCode || '+91';
  }, [clientFilter, configsMap]);

  // Hydrate Template Editor whenever client/type/lang changes
  useEffect(() => {
    const resolved = resolveTemplate({
      templates,
      clientId: tplClientId,
      messageType: tplType,
      language: tplLang,
    });
    setTplName(resolved.name);
    setTplBody(resolved.body);
  }, [templates, tplClientId, tplType, tplLang]);

  const handlePrepareFilteredTrips = async () => {
    if (!userProfile || filteredTrips.length === 0) return;
    setPreparing(true);
    try {
      const res = await prepareMessagesForTrips({
        currentUser: userProfile,
        trips: filteredTrips,
        includeDriver: true,
        includeEmployees: !isVendorScoped,
        driverMessageType: 'DRIVER_ROSTER',
        employeeMessageType: 'EMP_BOOKING',
        trigger: 'MANUAL',
        templates,
        sitesById,
        shiftsById,
        employeesById,
        configByClientId: configsMap,
      });

      setMessages((prev) => {
        const map = new Map(prev.map((m) => [m.id, m]));
        for (const m of res.messages) {
          if (!map.has(m.id)) {
            map.set(m.id, m);
          }
        }
        return Array.from(map.values());
      });

      if (res.persistError) {
        showToast({
          title: `Prepared ${res.driverCount} driver & ${res.employeeCount} employee messages (not saved)`,
          description: res.persistError,
          variant: 'warning',
        });
      } else {
        showToast({
          title: `Prepared ${res.driverCount} driver & ${res.employeeCount} employee messages`,
          description:
            res.skippedOptOutCount > 0 || res.invalidPhoneCount > 0
              ? `${res.skippedOptOutCount} opted-out skipped · ${res.invalidPhoneCount} invalid phones highlighted.`
              : 'Ready in Fast Send Queue.',
          variant: 'success',
        });
      }
    } catch (err) {
      showToast({
        title: 'Could not prepare messages',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setPreparing(false);
    }
  };

  const handlePrepareDueItem = async (due: DueMessageCandidate) => {
    if (!userProfile) return;
    const trip = trips.find((t) => t.id === due.tripId);
    if (!trip) return;
    setPreparing(true);
    try {
      const res = await prepareMessagesForTrips({
        currentUser: userProfile,
        trips: [trip],
        includeDriver: false,
        includeEmployees: true,
        employeeMessageType: due.messageType as
          | 'EMP_BOOKING'
          | 'EMP_CAB_CHANGE'
          | 'EMP_ARRIVING'
          | 'EMP_DELAY'
          | 'EMP_CANCELLED',
        trigger: due.kind,
        templates,
        sitesById,
        shiftsById,
        employeesById,
        configByClientId: configsMap,
        onlyEmployeeDocIds: due.employeeDocIds ? new Set(due.employeeDocIds) : undefined,
        etaMinutesOverride: due.etaMin ?? null,
        delayMinutesOverride: due.delayMin ?? null,
      });
      setMessages((prev) => {
        const map = new Map(prev.map((m) => [m.id, m]));
        for (const m of res.messages) map.set(m.id, m);
        return Array.from(map.values());
      });
      setDateFilter(trip.date);
      setActiveTab('queue');
      showToast({
        title: `${res.employeeCount} due message(s) added to Send Queue`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Failed to queue due alert',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setPreparing(false);
    }
  };

  const templateLivePreview = useMemo(() => {
    const sampleTrip = filteredTrips[0] || trips[0];
    if (!sampleTrip) {
      const sample = buildSamplePreviewBundle(templates, tplClientId).find(
        (s) => s.messageType === tplType && s.language === tplLang
      );
      return sample?.text || renderTemplateString(tplBody, {});
    }
    const isDriver = MESSAGE_TYPE_META[tplType].recipientType === 'DRIVER';
    const siteName = sitesById.get(sampleTrip.siteId)?.name || 'Office Campus';
    const shiftRec = shiftsById.get(sampleTrip.shiftId);
    const shiftLabel = shiftRec ? `${shiftRec.name} (${shiftRec.loginTime})` : sampleTrip.shiftTime || '';
    const cfg = configsMap.get(sampleTrip.clientId);

    if (isDriver) {
      const vars = buildDriverMessageVars({
        trip: sampleTrip,
        siteName,
        shiftLabel,
        includeEmployeePhones: Boolean(cfg?.includeEmpPhoneInDriverMsg),
      });
      return renderTemplateString(tplBody, vars);
    }
    const firstStop = sampleTrip.stops?.[0];
    if (!firstStop) return renderTemplateString(tplBody, {});
    const vars = buildEmployeeMessageVars({
      trip: sampleTrip,
      stop: firstStop,
      siteName,
      shiftLabel,
      trackingUrl: `${window.location.origin}/track/${sampleTrip.activeShareToken || 'trk_preview'}`,
      includeDriverPhone: cfg?.includeDriverPhoneInEmpMsg !== false,
      etaMin: 8,
      delayMin: 15,
      language: tplLang,
    });
    return renderTemplateString(ensureEmployeeGreetingBody(tplBody), vars);
  }, [filteredTrips, trips, templates, tplClientId, tplType, tplLang, tplBody, sitesById, shiftsById, configsMap]);

  const handleSaveTemplate = async () => {
    if (!userProfile?.uid || !tplBody.trim()) return;
    setSavingTpl(true);
    try {
      const saved = await saveMessageTemplate({
        actorUid: userProfile.uid,
        clientId: tplClientId,
        messageType: tplType,
        language: tplLang,
        name: tplName,
        body: tplBody,
      });
      setTemplates((prev) => {
        const rest = prev.filter((t) => t.id !== saved.id);
        return [...rest, saved];
      });
      showToast({ title: 'Message template saved', variant: 'success' });
    } catch (err) {
      showToast({
        title: 'Save failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setSavingTpl(false);
    }
  };

  const handleResetDefaultTemplate = () => {
    const def =
      DEFAULT_TEMPLATES.find((d) => d.messageType === tplType && d.language === tplLang) ||
      DEFAULT_TEMPLATES.find((d) => d.messageType === tplType);
    if (def) {
      setTplName(def.name);
      setTplBody(def.body);
    }
  };

  const samplePreviews = useMemo(
    () => buildSamplePreviewBundle(templates, clientFilter === 'ALL' ? 'ALL' : clientFilter),
    [templates, clientFilter]
  );

  const selectedSampleForTest = useMemo(
    () =>
      samplePreviews.find((s) => s.messageType === testType && s.language === testLang) ||
      samplePreviews.find((s) => s.messageType === testType) ||
      samplePreviews[0],
    [samplePreviews, testType, testLang]
  );

  const handleTestSend = async (channel: MessageChannel) => {
    if (!userProfile || !selectedSampleForTest) return;
    const res = await sendMessage(channel, testPhone, selectedSampleForTest.text, {
      countryCode: activeCountryCode,
      email: testEmail,
      subject: `TEST: ${selectedSampleForTest.name}`,
      title: `TEST: ${selectedSampleForTest.name}`,
    });
    if (!res.ok) {
      showToast({
        title: 'Test send failed',
        description: res.error || 'Enter a valid phone number or email.',
        variant: 'error',
      });
      return;
    }
    try {
      const saved = await saveDirectMessageLog({
        currentUser: userProfile,
        recipientType: MESSAGE_TYPE_META[testType].recipientType,
        recipientId: `test_${userProfile.uid ?? userProfile.email}`,
        recipientName: `${userProfile.name} (Test)`,
        phone: testPhone,
        email: testEmail,
        messageType: testType,
        trigger: 'TEST',
        channel,
        templateId: 'sample_test',
        finalText: selectedSampleForTest.text,
        status: 'Sent',
        language: testLang,
      });
      setMessages((prev) => [saved, ...prev]);
    } catch {
      // Test link opened cleanly even if log write fails
    }
    showToast({
      title: `Test ${channel} triggered`,
      description: channel === 'copy' ? 'Copied sample message.' : 'Message opened & logged.',
      variant: 'success',
    });
  };

  const coverageRows = useMemo(
    () => buildRosterCoverageReports(messages, trips),
    [messages, trips]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-700">
            <MessageSquare className="h-4 w-4" />
            <span>Zero-Cost Messaging Centre</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">
            Driver &amp; Employee Messaging
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Send WhatsApp click-to-chat, SMS, Email, and live Driver App alerts at zero messaging cost.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canSend && (
            <button
              type="button"
              onClick={() => void handlePrepareFilteredTrips()}
              disabled={preparing || filteredTrips.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {preparing
                ? 'Preparing...'
                : `Prepare Queue (${filteredTrips.length} Trip${filteredTrips.length === 1 ? '' : 's'})`}
            </button>
          )}
          <Link
            to="/settings"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Settings className="h-3.5 w-3.5" />
            Rules
          </Link>
        </div>
      </div>

      {/* Filters & Tabs */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
          <label className="block font-medium text-slate-700">
            <span className="flex items-center justify-between gap-2">
              <span>Trip Date</span>
              {dateFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    setDateFilter('');
                    const next = new URLSearchParams(searchParams);
                    next.delete('date');
                    setSearchParams(next, { replace: true });
                  }}
                  className="text-[11px] font-medium text-teal-700 hover:underline"
                >
                  All Dates
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const today = getTodayIso();
                    setDateFilter(today);
                    const next = new URLSearchParams(searchParams);
                    next.set('date', today);
                    setSearchParams(next, { replace: true });
                  }}
                  className="text-[11px] font-medium text-teal-700 hover:underline"
                >
                  Today
                </button>
              )}
            </span>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => {
                const val = e.target.value;
                setDateFilter(val);
                const next = new URLSearchParams(searchParams);
                if (val) next.set('date', val);
                else next.delete('date');
                setSearchParams(next, { replace: true });
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono"
            />
          </label>
          <label className="block font-medium text-slate-700">
            Client
            <select
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              <option value="ALL">All Clients</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block font-medium text-slate-700">
            Site
            <select
              value={siteFilter}
              onChange={(e) => setSiteFilter(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              <option value="ALL">All Sites</option>
              {sites
                .filter((s) => clientFilter === 'ALL' || s.clientId === clientFilter)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block font-medium text-slate-700">
            Shift
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              <option value="ALL">All Shifts</option>
              {shifts
                .filter((sh) => clientFilter === 'ALL' || sh.clientId === clientFilter)
                .map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {sh.name} ({sh.loginTime})
                  </option>
                ))}
            </select>
          </label>
          <label className="block font-medium text-slate-700">
            Vendor
            <select
              value={vendorFilter}
              onChange={(e) => setVendorFilter(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              <option value="ALL">All Vendors</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.tradeName || v.legalName}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          {(
            [
              {
                id: 'queue' as const,
                label: `Send Queue (${filteredMessages.filter((m) => m.status !== 'Sent').length})`,
                icon: Send,
              },
              {
                id: 'due' as const,
                label: `Due Now (${dueCandidates.length})`,
                icon: Bell,
                hidden: isVendorScoped,
              },
              { id: 'templates' as const, label: 'Templates', icon: FileText },
              { id: 'logs' as const, label: 'Logs & Coverage', icon: ClipboardCheck },
              { id: 'test' as const, label: 'Sample & Test Send', icon: FlaskConical },
            ] as const
          )
            .filter((t) => !('hidden' in t && t.hidden))
            .map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
        </div>
      </div>

      {/* TAB 1: SEND QUEUE */}
      {activeTab === 'queue' && userProfile && (
        <div className="space-y-3">
          {!loading && filteredMessages.length === 0 && (filteredTrips.length > 0 || otherTripDates.length > 0) && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                {filteredTrips.length > 0 ? (
                  <p className="font-medium">
                    {filteredTrips.length} published trip{filteredTrips.length === 1 ? '' : 's'} found for{' '}
                    <span className="font-mono font-semibold">{dateFilter || 'all dates'}</span>, with no messages queued yet.
                  </p>
                ) : (
                  <p className="font-medium">
                    No messages found for <span className="font-mono font-semibold">{dateFilter}</span>. Published trips exist on other dates:
                  </p>
                )}
                {otherTripDates.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-amber-800">Switch date:</span>
                    {otherTripDates.map((d) => (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => {
                          setDateFilter(d.date);
                          const next = new URLSearchParams(searchParams);
                          next.set('date', d.date);
                          setSearchParams(next, { replace: true });
                        }}
                        className="rounded border border-amber-300 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        {d.date} ({d.count} trip{d.count === 1 ? '' : 's'})
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {canSend && filteredTrips.length > 0 && (
                <button
                  type="button"
                  disabled={preparing}
                  onClick={() => void handlePrepareFilteredTrips()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {preparing ? 'Preparing...' : 'Prepare Queue Now'}
                </button>
              )}
            </div>
          )}
          <SendQueuePanel
            messages={filteredMessages}
            currentUser={userProfile}
            tripsForCoverage={trips}
            countryCode={activeCountryCode}
            onMessagesChange={(updater) =>
              setMessages((prev) => {
                const filteredIds = new Set(filteredMessages.map((m) => m.id));
                const updatedFiltered = updater(filteredMessages);
                const updatedMap = new Map(updatedFiltered.map((m) => [m.id, m]));
                const next = prev.map((m) =>
                  filteredIds.has(m.id) ? updatedMap.get(m.id) ?? m : m
                );
                for (const m of updatedFiltered) {
                  if (!next.some((x) => x.id === m.id)) next.unshift(m);
                }
                return next;
              })
            }
            title={`Send Queue · ${dateFilter || 'All Dates'}`}
          />
        </div>
      )}

      {/* TAB 2: DUE NOW */}
      {activeTab === 'due' && !isVendorScoped && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Due Messages &amp; Live GPS Triggers
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Shift pickup reminders, GPS &quot;Cab arriving soon&quot; alerts, and running-late
                notifications. Quiet hours suppress urgent alert highlights overnight.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                unlockWebAudio();
                setDueSoundOn((s) => !s);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {dueSoundOn ? <Volume2 className="h-3.5 w-3.5 text-emerald-600" /> : <VolumeX className="h-3.5 w-3.5" />}
              {dueSoundOn ? 'Alert Sound On' : 'Alert Sound Muted'}
            </button>
          </div>

          {dueCandidates.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No pickup reminders, approaching cabs, or delays are due right now.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {dueCandidates.map((due) => (
                <div
                  key={due.id}
                  className={`py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    due.quietHoursSuppressed ? 'opacity-70' : ''
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {due.quietHoursSuppressed ? (
                        <Moon className="h-4 w-4 text-teal-600" />
                      ) : due.kind === 'DELAY_ALERT' ? (
                        <AlertTriangle className="h-4 w-4 text-amber-600" />
                      ) : (
                        <Clock className="h-4 w-4 text-emerald-600" />
                      )}
                      <span className="font-semibold text-sm text-slate-900">{due.title}</span>
                      {due.quietHoursSuppressed && (
                        <span className="text-xs font-medium text-teal-700">
                          · Quiet hours (low priority)
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      {due.subtitle} · {due.recipientCount} recipient(s)
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={preparing}
                    onClick={() => void handlePrepareDueItem(due)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Prepare &amp; Open Queue
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: TEMPLATES */}
      {activeTab === 'templates' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">Template Editor</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Customize messages per client, trigger type, and language (English / Hindi).
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <label className="block font-medium text-slate-700">
                Client Scope
                <select
                  value={tplClientId}
                  onChange={(e) => setTplClientId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="ALL">All Clients (Default)</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block font-medium text-slate-700">
                Message Type
                <select
                  value={tplType}
                  onChange={(e) => setTplType(e.target.value as MessageType)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  {(Object.keys(MESSAGE_TYPE_META) as MessageType[])
                    .filter((k) => !isVendorScoped || MESSAGE_TYPE_META[k].recipientType === 'DRIVER')
                    .map((k) => (
                      <option key={k} value={k}>
                        {MESSAGE_TYPE_META[k].label}
                      </option>
                    ))}
                </select>
              </label>

              <label className="block font-medium text-slate-700">
                Language
                <select
                  value={tplLang}
                  onChange={(e) => setTplLang(e.target.value as MessageLanguage)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="en">English (en)</option>
                  <option value="hi">Hindi – Roman / Hinglish (hi)</option>
                  <option value="hi_devanagari">Hindi – Devanagari (हिन्दी)</option>
                </select>
              </label>
            </div>

            <label className="block text-xs font-medium text-slate-700">
              Template Name
              <input
                type="text"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                disabled={!canEditTemplates}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
              />
            </label>

            <div>
              <div className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                <span>Message Body</span>
                <span className="font-mono tabular-nums text-slate-500">
                  {tplBody.length} chars
                </span>
              </div>
              <textarea
                rows={6}
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                disabled={!canEditTemplates}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-600">
                Click a placeholder to insert:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TEMPLATE_PLACEHOLDERS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    disabled={!canEditTemplates}
                    onClick={() => setTplBody((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${p.key}`)}
                    title={p.label}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-mono text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {p.key}
                  </button>
                ))}
              </div>
            </div>

            {canEditTemplates && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={handleResetDefaultTemplate}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Default
                </button>
                <button
                  type="button"
                  disabled={savingTpl}
                  onClick={() => void handleSaveTemplate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingTpl ? 'Saving...' : 'Save Template'}
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Live Preview ({filteredTrips.length > 0 ? 'Real Trip Data' : 'Sample Trip Data'})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                Rendered length: {templateLivePreview.length} chars ·{' '}
                {encodeURIComponent(templateLivePreview).length > 1750
                  ? 'Exceeds single WhatsApp URL (~1850 encoded chars) — Queue auto-splits cleanly'
                  : 'Fits in a single WhatsApp click-to-chat URL'}
              </p>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
              {templateLivePreview}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: LOGS & COVERAGE REPORT */}
      {activeTab === 'logs' && (
        <div className="space-y-6">
          {/* Roster Coverage Report */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Roster Messaging Coverage Report
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Track drivers and employees messaged, pending, or skipped per published roster.
              </p>
            </div>
            {coverageRows.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No published roster trips or message logs yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead>
                    <tr className="text-left font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Date / Roster</th>
                      <th className="py-2 pr-3">Client / Site</th>
                      <th className="py-2 pr-3">Drivers (Sent / Pend / Skip)</th>
                      <th className="py-2 pr-3">Employees (Sent / Pend / Skip)</th>
                      <th className="py-2 pr-3">Sent By</th>
                      <th className="py-2 text-right">Audit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {coverageRows.map((cov) => (
                      <tr key={cov.rosterId}>
                        <td className="py-2.5 pr-3 font-mono">
                          <div className="font-semibold text-slate-900">{cov.date}</div>
                          <div className="text-[11px] text-slate-500">{cov.rosterId}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-800">
                            {clientsById.get(cov.clientId)?.name || cov.clientId}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {sitesById.get(cov.siteId)?.name || cov.siteId}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums">
                          <span className="text-emerald-700 font-semibold">{cov.driversSent}</span> /{' '}
                          <span className="text-amber-700">{cov.driversPending}</span> /{' '}
                          <span className="text-slate-400">{cov.driversSkipped}</span> (of{' '}
                          {cov.driversTotal})
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums">
                          <span className="text-emerald-700 font-semibold">{cov.employeesSent}</span> /{' '}
                          <span className="text-amber-700">{cov.employeesPending}</span> /{' '}
                          <span className="text-slate-400">{cov.employeesSkipped}</span> (of{' '}
                          {cov.employeesTotal})
                        </td>
                        <td className="py-2.5 pr-3">
                          {cov.sentByBreakdown.length === 0
                            ? '—'
                            : cov.sentByBreakdown
                                .map((s) => `${s.userName} (${s.count})`)
                                .join(', ')}
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!userProfile) return;
                              await recordRosterMessagingAudit({
                                actorUid: userProfile.uid ?? userProfile.email,
                                coverage: cov,
                              });
                              showToast({
                                title: 'Coverage snapshot saved to Audit Logs',
                                variant: 'success',
                              });
                            }}
                            className="rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Log Audit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Message History Log */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900">
              Message Log ({filteredMessages.length})
            </h2>
            {filteredMessages.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No message history for the selected filters.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead>
                    <tr className="text-left font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Recipient</th>
                      <th className="py-2 pr-3">Type / Route</th>
                      <th className="py-2 pr-3">Channel</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Sent By / Time</th>
                      <th className="py-2 text-right">Resend</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMessages.slice(0, 100).map((m) => (
                      <tr key={m.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-slate-900">{m.recipientName}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {m.recipientType} · {isVendorScoped ? '••••••' : m.phone}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="text-slate-800">{m.messageType}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {m.routeCode || m.tripId}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 uppercase font-mono">{m.channel}</td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`font-semibold ${
                              m.status === 'Sent'
                                ? 'text-emerald-700'
                                : m.status === 'Opened'
                                ? 'text-amber-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {m.status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600 tabular-nums">
                          {m.sentByName || '—'}
                          {m.sentAt ? ` · ${m.sentAt.slice(11, 16)}` : ''}
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              void sendMessage('whatsapp', m.phone, m.finalText, {
                                countryCode: activeCountryCode,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                          >
                            <MessageCircle className="h-3 w-3" />
                            Resend WA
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
      )}

      {/* TAB 5: SAMPLE DATA & TEST SEND */}
      {activeTab === 'test' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Test Send to Your Own Phone / Email
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Verify WhatsApp, SMS, Email, Copy, and Share links with zero cost before publishing a roster.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <label className="block font-medium text-slate-700">
                Template to Test
                <select
                  value={testType}
                  onChange={(e) => setTestType(e.target.value as MessageType)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  {(Object.keys(MESSAGE_TYPE_META) as MessageType[]).map((k) => (
                    <option key={k} value={k}>
                      {MESSAGE_TYPE_META[k].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block font-medium text-slate-700">
                Language
                <select
                  value={testLang}
                  onChange={(e) => setTestLang(e.target.value as MessageLanguage)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="en">English</option>
                  <option value="hi">Hindi – Roman / Hinglish</option>
                  <option value="hi_devanagari">Hindi – Devanagari (हिन्दी)</option>
                </select>
              </label>
              <label className="block font-medium text-slate-700">
                Your Phone (10 digits or +91…)
                <input
                  type="tel"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="+91 98450 12345"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>
              <label className="block font-medium text-slate-700">
                Your Email (for mailto test)
                <input
                  type="email"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
            </div>

            {selectedSampleForTest && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 whitespace-pre-wrap">
                {selectedSampleForTest.text}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleTestSend('whatsapp')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Test WhatsApp
              </button>
              <button
                type="button"
                onClick={() => void handleTestSend('sms')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Test SMS
              </button>
              <button
                type="button"
                onClick={() => void handleTestSend('email')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Test Email
              </button>
              <button
                type="button"
                onClick={() => void handleTestSend('copy')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Copy Sample
              </button>
              <button
                type="button"
                onClick={() => void handleTestSend('share')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Web Share
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Preview All Templates With Sample Data
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Every driver &amp; employee template rendered with a sample night-shift trip and tracking link.
              </p>
            </div>
            <div className="max-h-[480px] overflow-y-auto space-y-3 pr-1">
              {samplePreviews.map((item) => (
                <div
                  key={item.key}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">{item.name}</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {item.language.toUpperCase()} · {item.text.length}c
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 whitespace-pre-wrap">{item.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
