import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarCheck2,
  Car,
  Clock,
  Download,
  ExternalLink,
  Eye,
  LocateFixed,
  MapPin,
  Navigation,
  Printer,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  aggregateCabWisePunchOverview,
  buildCsvDocument,
  buildGoogleMapsPinUrl,
  computeAttendanceSummaryKpis,
  formatElapsedHm,
  formatRelativeAgeLabel,
  getDriverSlotLabel,
  LOCATION_PUNCH_EVENT_META,
  triggerCsvDownload,
} from '../../lib/cabTrackerMath';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  listScopedDriverDutyLogs,
  subscribeScopedLocationPunches,
} from '../../services/cabTracker.service';
import { subscribeScopedCabStatuses } from '../../services/controlDesk.service';
import { getTodayIso, listScopedDrivers, listScopedVehicles } from '../../services/fleet.service';
import type {
  CabStatusRecord,
  DriverDutyLogRecord,
  DriverRecord,
  LocationPunchEventType,
  LocationPunchRecord,
  VehicleRecord,
} from '../../types/fleet';

type HubTab = 'attendance' | 'punches' | 'fleet';

function currentMonthIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export const DutyTrackingHubPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const todayIso = useMemo(() => getTodayIso(), []);
  const [activeTab, setActiveTab] = useState<HubTab>('attendance');
  const [loading, setLoading] = useState(true);

  const [dutyLogs, setDutyLogs] = useState<DriverDutyLogRecord[]>([]);
  const [punches, setPunches] = useState<LocationPunchRecord[]>([]);
  const [cabStatuses, setCabStatuses] = useState<CabStatusRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);

  // Attendance filters
  const [attDateMode, setAttDateMode] = useState<'TODAY' | 'DATE' | 'ALL'>('TODAY');
  const [attSpecificDate, setAttSpecificDate] = useState(todayIso);
  const [attSlotFilter, setAttSlotFilter] = useState<'ALL' | 'first' | 'second'>('ALL');
  const [attStatusFilter, setAttStatusFilter] = useState<'ALL' | 'ON_DUTY' | 'OFF_DUTY'>('ALL');
  const [attSearch, setAttSearch] = useState('');

  // Location Punch Log filters
  const [punchViewMode, setPunchViewMode] = useState<'overview' | 'audit'>('overview');
  const [punchMonth, setPunchMonth] = useState(currentMonthIso);
  const [punchFromDate, setPunchFromDate] = useState(`${currentMonthIso()}-01`);
  const [punchToDate, setPunchToDate] = useState(todayIso);
  const [punchCabFilter, setPunchCabFilter] = useState('ALL');
  const [punchTypeFilter, setPunchTypeFilter] = useState<'ALL' | LocationPunchEventType>('ALL');
  const [punchSearch, setPunchSearch] = useState('');
  const [inspectPunch, setInspectPunch] = useState<LocationPunchRecord | null>(null);

  // Fleet GPS table filters
  const [fleetSearch, setFleetSearch] = useState('');
  const [fleetOnlyActive, setFleetOnlyActive] = useState(false);
  const [fleetSort, setFleetSort] = useState<'updated' | 'regNo' | 'status'>('updated');

  const loadStaticAndLogs = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    try {
      const [logsRes, vehRes, drvRes] = await Promise.all([
        listScopedDriverDutyLogs(userProfile, 600),
        listScopedVehicles(userProfile).catch(() => [] as VehicleRecord[]),
        listScopedDrivers(userProfile).catch(() => [] as DriverRecord[]),
      ]);
      setDutyLogs(logsRes);
      setVehicles(vehRes.filter((v) => !v.isDeleted));
      setDrivers(drvRes.filter((d) => !d.isDeleted));
    } catch (err) {
      showToast({
        title: 'Duty & GPS Data Failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [showToast, userProfile]);

  useEffect(() => {
    void loadStaticAndLogs();
  }, [loadStaticAndLogs]);

  // Real-time location punches & live cab statuses
  useEffect(() => {
    if (!userProfile) return;
    const u1 = subscribeScopedLocationPunches(userProfile, setPunches, 500);
    const u2 = subscribeScopedCabStatuses(userProfile, setCabStatuses);
    return () => {
      u1();
      u2();
    };
  }, [userProfile]);

  const handleMonthChange = (ym: string) => {
    setPunchMonth(ym);
    if (/^\d{4}-\d{2}$/.test(ym)) {
      const [y, m] = ym.split('-').map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      setPunchFromDate(`${ym}-01`);
      setPunchToDate(`${ym}-${String(lastDay).padStart(2, '0')}`);
    }
  };

  // Filtered Attendance
  const filteredAttendance = useMemo(() => {
    const q = attSearch.trim().toLowerCase();
    return dutyLogs.filter((log) => {
      if (attDateMode === 'TODAY' && log.dutyDate !== todayIso) return false;
      if (attDateMode === 'DATE' && log.dutyDate !== attSpecificDate) return false;
      if (attSlotFilter === 'first' && log.driverSlot === 'second') return false;
      if (attSlotFilter === 'second' && log.driverSlot !== 'second') return false;
      if (attStatusFilter === 'ON_DUTY' && log.status === 'OFF_DUTY') return false;
      if (attStatusFilter === 'OFF_DUTY' && log.status !== 'OFF_DUTY') return false;
      if (q) {
        const hay = `${log.driverName} ${log.driverPhone || ''} ${log.vehicleRegNo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [attDateMode, attSearch, attSlotFilter, attSpecificDate, attStatusFilter, dutyLogs, todayIso]);

  const attendanceKpis = useMemo(
    () => computeAttendanceSummaryKpis(filteredAttendance),
    [filteredAttendance]
  );

  // Filtered Location Punches
  const filteredPunches = useMemo(() => {
    const q = punchSearch.trim().toLowerCase();
    return punches.filter((p) => {
      if (punchFromDate && p.dutyDate < punchFromDate) return false;
      if (punchToDate && p.dutyDate > punchToDate) return false;
      if (punchCabFilter !== 'ALL' && p.vehicleRegNo !== punchCabFilter) return false;
      if (punchTypeFilter !== 'ALL' && p.eventType !== punchTypeFilter) return false;
      if (q) {
        const hay = `${p.vehicleRegNo} ${p.driverName} ${p.locationText} ${p.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [punchCabFilter, punchFromDate, punchSearch, punchToDate, punchTypeFilter, punches]);

  const cabOverviewRows = useMemo(
    () => aggregateCabWisePunchOverview(filteredPunches),
    [filteredPunches]
  );

  const punchKpis = useMemo(() => {
    const uniqueSpots = new Set(filteredPunches.map((p) => p.locationText.trim()).filter(Boolean));
    const activeDays = new Set(filteredPunches.map((p) => p.dutyDate).filter(Boolean));
    return {
      total: filteredPunches.length,
      activeCabs: cabOverviewRows.length,
      uniqueSpots: uniqueSpots.size,
      activeDays: activeDays.size,
    };
  }, [cabOverviewRows.length, filteredPunches]);

  const uniqueCabRegs = useMemo(() => {
    const set = new Set<string>();
    punches.forEach((p) => set.add(p.vehicleRegNo));
    vehicles.forEach((v) => set.add(v.regNo));
    return Array.from(set).sort();
  }, [punches, vehicles]);

  // Fleet Mobile GPS Table Rows
  const fleetRows = useMemo(() => {
    const statusByVehicle = new Map(cabStatuses.map((c) => [c.vehicleId, c]));
    const latestPunchByVehicle = new Map<string, LocationPunchRecord>();
    for (const p of punches) {
      const prev = latestPunchByVehicle.get(p.vehicleId);
      if (!prev || p.timestampMs > prev.timestampMs) {
        latestPunchByVehicle.set(p.vehicleId, p);
      }
    }
    const driverById = new Map(drivers.map((d) => [d.id, d]));

    const q = fleetSearch.trim().toLowerCase();
    const list = vehicles
      .map((v) => {
        const cs = statusByVehicle.get(v.id);
        const punch = latestPunchByVehicle.get(v.id);
        const defaultDrv = v.defaultDriverId ? driverById.get(v.defaultDriverId) : null;
        const activeDrv = v.currentDutyDriverId ? driverById.get(v.currentDutyDriverId) : null;
        const status = cs?.status ?? (v.currentDutyDriverId ? 'FREE' : 'OFF_DUTY');
        const lat = cs?.lat ?? v.lastPhoneLocation?.lat ?? punch?.lat ?? null;
        const lng = cs?.lng ?? v.lastPhoneLocation?.lng ?? punch?.lng ?? null;
        const lastUpdatedMs = Math.max(
          cs?.lastUpdatedMs ?? 0,
          v.lastPhoneLocation?.updatedAt ? new Date(v.lastPhoneLocation.updatedAt).getTime() : 0,
          punch?.timestampMs ?? 0
        );
        const locationText =
          cs?.address || punch?.locationText || (lat != null ? `${lat.toFixed(4)}, ${lng?.toFixed(4)}` : 'Awaiting mobile GPS');
        return {
          vehicle: v,
          status,
          driverName: cs?.driverName || activeDrv?.name || defaultDrv?.name || 'Unassigned',
          driverPhone: cs?.driverPhone || activeDrv?.phone || defaultDrv?.phone || '',
          lat,
          lng,
          locationText,
          lastUpdatedMs: lastUpdatedMs || null,
          accuracyM: punch?.accuracyM ?? null,
          speedKmph: punch?.speedKmph ?? 0,
          lastPunchEvent: punch?.eventType ?? null,
          slotLabel: punch?.driverSlotLabel || (v.currentDutyDriverId ? 'On Duty' : '—'),
        };
      })
      .filter((row) => {
        if (fleetOnlyActive && row.status === 'OFF_DUTY') return false;
        if (q) {
          const hay = `${row.vehicle.regNo} ${row.driverName} ${row.locationText}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    list.sort((a, b) => {
      if (fleetSort === 'regNo') return a.vehicle.regNo.localeCompare(b.vehicle.regNo);
      if (fleetSort === 'status') return a.status.localeCompare(b.status);
      return (b.lastUpdatedMs ?? 0) - (a.lastUpdatedMs ?? 0);
    });
    return list;
  }, [cabStatuses, drivers, fleetOnlyActive, fleetSearch, fleetSort, punches, vehicles]);

  const handleExportAttendanceCsv = () => {
    const csv = buildCsvDocument(
      [
        'Date',
        'Driver Name',
        'Phone',
        'Slot',
        'Cab Reg No',
        'Punch In Time',
        'Punch In Location',
        'Punch Out Time',
        'Punch Out Location',
        'Hours',
        'Status',
        'Concluded Reason',
      ],
      filteredAttendance.map((log) => {
        const endMs = log.checkOutAt ? new Date(log.checkOutAt).getTime() : Date.now();
        const durMs = Math.max(0, endMs - new Date(log.checkInAt).getTime());
        return [
          log.dutyDate,
          log.driverName,
          log.driverPhone || '',
          getDriverSlotLabel(log.driverSlot),
          log.vehicleRegNo,
          new Date(log.checkInAt).toLocaleString(),
          log.checkInLocationText ||
            (log.checkInLat != null ? `${log.checkInLat}, ${log.checkInLng}` : ''),
          log.checkOutAt ? new Date(log.checkOutAt).toLocaleString() : '',
          log.checkOutLocationText || '',
          formatElapsedHm(durMs),
          log.status === 'OFF_DUTY' ? 'Completed' : 'On Duty',
          log.concludedReason || '',
        ];
      })
    );
    triggerCsvDownload(`driver-attendance-${todayIso}.csv`, csv);
  };

  const handleExportPunchesCsv = () => {
    const csv = buildCsvDocument(
      [
        'Timestamp',
        'Date',
        'Cab Reg No',
        'Driver Name',
        'Driver Phone',
        'Slot',
        'Event Type',
        'Standing Location',
        'Latitude',
        'Longitude',
        'Accuracy (m)',
        'Speed (km/h)',
        'Source',
        'Notes',
      ],
      filteredPunches.map((p) => [
        new Date(p.timestamp).toLocaleString(),
        p.dutyDate,
        p.vehicleRegNo,
        p.driverName,
        p.driverPhone || '',
        p.driverSlotLabel || getDriverSlotLabel(p.driverSlot),
        LOCATION_PUNCH_EVENT_META[p.eventType]?.label || p.eventType,
        p.locationText,
        p.lat,
        p.lng,
        p.accuracyM ?? '',
        p.speedKmph ?? 0,
        p.punchSource || 'mobile-gps',
        p.notes || '',
      ])
    );
    triggerCsvDownload(`cab-location-punches-${punchFromDate}-to-${punchToDate}.csv`, csv);
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between print:hidden">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <LocateFixed className="w-6 h-6 text-amber-500" />
            Duty Attendance &amp; Mobile GPS Punches
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            1st/2nd driver shift attendance, 12h+2h policy tracking, verified mobile GPS location punches, and live fleet standing spots.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/tracking"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Navigation className="w-3.5 h-3.5 text-emerald-600" />
            Live GPS Map
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
          <button
            type="button"
            onClick={() => void loadStaticAndLogs()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2 print:hidden">
        {(
          [
            { id: 'attendance' as const, label: 'Driver Attendance', icon: CalendarCheck2, count: attendanceKpis.total },
            { id: 'punches' as const, label: 'Location Punch Logs', icon: MapPin, count: punchKpis.total },
            { id: 'fleet' as const, label: 'Mobile GPS Fleet Table', icon: Car, count: fleetRows.length },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                active
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
              <span
                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                  active ? 'bg-amber-400 text-slate-950' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* ================= TAB 1: DRIVER ATTENDANCE ================= */}
      {activeTab === 'attendance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { label: 'Total Attendance', value: attendanceKpis.total, tone: 'text-slate-900' },
              { label: 'Active On Duty', value: attendanceKpis.activeOnDuty, tone: 'text-emerald-700' },
              { label: 'Duty Ended', value: attendanceKpis.completed, tone: 'text-slate-700' },
              { label: '1st Drivers (Day)', value: attendanceKpis.firstDrivers, tone: 'text-teal-700' },
              { label: '2nd Drivers (Night)', value: attendanceKpis.secondDrivers, tone: 'text-amber-700' },
            ].map((k) => (
              <div key={k.label} className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-medium text-slate-500">{k.label}</div>
                <div className={`text-2xl font-bold font-mono tabular-nums mt-0.5 ${k.tone}`}>
                  {k.value}
                </div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5 print:hidden">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {(['TODAY', 'DATE', 'ALL'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setAttDateMode(mode)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                    attDateMode === mode ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  {mode === 'TODAY' ? 'Today' : mode === 'DATE' ? 'Specific Date' : 'All Records'}
                </button>
              ))}
            </div>
            {attDateMode === 'DATE' && (
              <input
                type="date"
                value={attSpecificDate}
                onChange={(e) => setAttSpecificDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
            )}
            <select
              value={attSlotFilter}
              onChange={(e) => setAttSlotFilter(e.target.value as 'ALL' | 'first' | 'second')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
            >
              <option value="ALL">All Drivers (1st &amp; 2nd)</option>
              <option value="first">1st Driver Only</option>
              <option value="second">2nd Driver Only</option>
            </select>
            <select
              value={attStatusFilter}
              onChange={(e) => setAttStatusFilter(e.target.value as 'ALL' | 'ON_DUTY' | 'OFF_DUTY')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
            >
              <option value="ALL">All Statuses</option>
              <option value="ON_DUTY">Present (On Duty)</option>
              <option value="OFF_DUTY">Completed / Duty Ended</option>
            </select>
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={attSearch}
                onChange={(e) => setAttSearch(e.target.value)}
                placeholder="Search driver or cab..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={handleExportAttendanceCsv}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-3.5 py-2.5">Date</th>
                    <th className="px-3.5 py-2.5">Driver &amp; Phone</th>
                    <th className="px-3.5 py-2.5">Role Slot</th>
                    <th className="px-3.5 py-2.5">Cab</th>
                    <th className="px-3.5 py-2.5">Punch In (Start)</th>
                    <th className="px-3.5 py-2.5">Punch Out (End)</th>
                    <th className="px-3.5 py-2.5">Hours</th>
                    <th className="px-3.5 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-500">
                        Loading attendance records...
                      </td>
                    </tr>
                  ) : filteredAttendance.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-500">
                        No attendance records match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredAttendance.map((log) => {
                      const endMs = log.checkOutAt
                        ? new Date(log.checkOutAt).getTime()
                        : Date.now();
                      const durMs = Math.max(0, endMs - new Date(log.checkInAt).getTime());
                      const auto14h = log.concludedReason === 'shift_limit_exceeded';
                      return (
                        <tr key={log.id} className="hover:bg-slate-50">
                          <td className="px-3.5 py-2.5 font-mono whitespace-nowrap">
                            {log.dutyDate}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-bold text-slate-900">{log.driverName}</div>
                            {log.driverPhone && (
                              <div className="text-[11px] font-mono text-slate-500">
                                {log.driverPhone}
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <span
                              className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                                log.driverSlot === 'second'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-teal-50 text-teal-800 border-teal-200'
                              }`}
                            >
                              {getDriverSlotLabel(log.driverSlot)}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                            {log.vehicleRegNo}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-mono font-semibold">
                              {new Date(log.checkInAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                            <div className="text-[11px] text-slate-500 max-w-[200px] truncate">
                              {log.checkInLocationText ||
                                (log.checkInLat != null && log.checkInLng != null
                                  ? `${log.checkInLat.toFixed(4)}, ${log.checkInLng.toFixed(4)}`
                                  : '—')}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5">
                            {log.checkOutAt ? (
                              <>
                                <div className="font-mono font-semibold">
                                  {new Date(log.checkOutAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </div>
                                <div className="text-[11px] text-slate-500 max-w-[200px] truncate">
                                  {log.checkOutLocationText || '—'}
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-400">Active shift</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono tabular-nums font-semibold whitespace-nowrap">
                            {formatElapsedHm(durMs)}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <span
                              className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                                auto14h
                                  ? 'bg-rose-50 text-rose-800 border-rose-200'
                                  : log.status === 'OFF_DUTY'
                                  ? 'bg-slate-100 text-slate-700 border-slate-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                            >
                              {auto14h
                                ? '14h Auto-Ended'
                                : log.status === 'OFF_DUTY'
                                ? 'Completed'
                                : 'Present'}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: LOCATION PUNCH LOGS ================= */}
      {activeTab === 'punches' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Total Location Punches', value: punchKpis.total, sub: 'Verified GPS check-ins' },
              { label: 'Active Cabs Punched', value: punchKpis.activeCabs, sub: 'Vehicles with logs' },
              { label: 'Unique Hubs / Spots', value: punchKpis.uniqueSpots, sub: 'Standing locations' },
              { label: 'Active Days', value: punchKpis.activeDays, sub: 'Days with punches' },
            ].map((k) => (
              <div key={k.label} className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-medium text-slate-500">{k.label}</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {k.value}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">{k.sub}</div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5 print:hidden">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setPunchViewMode('overview')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold ${
                    punchViewMode === 'overview' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  Cab-Wise Monthly Overview
                </button>
                <button
                  type="button"
                  onClick={() => setPunchViewMode('audit')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold ${
                    punchViewMode === 'audit' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  Chronological Audit Logs
                </button>
              </div>
              <input
                type="month"
                value={punchMonth}
                onChange={(e) => handleMonthChange(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
              <input
                type="date"
                value={punchFromDate}
                onChange={(e) => setPunchFromDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={punchToDate}
                onChange={(e) => setPunchToDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
              <select
                value={punchCabFilter}
                onChange={(e) => setPunchCabFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              >
                <option value="ALL">All Cabs</option>
                {uniqueCabRegs.map((reg) => (
                  <option key={reg} value={reg}>
                    {reg}
                  </option>
                ))}
              </select>
              <select
                value={punchTypeFilter}
                onChange={(e) => setPunchTypeFilter(e.target.value as 'ALL' | LocationPunchEventType)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              >
                <option value="ALL">All Punch Events</option>
                {(Object.keys(LOCATION_PUNCH_EVENT_META) as LocationPunchEventType[]).map((key) => (
                  <option key={key} value={key}>
                    {LOCATION_PUNCH_EVENT_META[key].label}
                  </option>
                ))}
              </select>
              <div className="relative flex-1 min-w-[160px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={punchSearch}
                  onChange={(e) => setPunchSearch(e.target.value)}
                  placeholder="Search hub, cab, or driver..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={handleExportPunchesCsv}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          {punchViewMode === 'overview' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {cabOverviewRows.length === 0 ? (
                <div className="md:col-span-2 bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
                  No cab location punches found for the selected period.
                </div>
              ) : (
                cabOverviewRows.map((row) => (
                  <div
                    key={row.vehicleId || row.vehicleRegNo}
                    className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-extrabold font-mono text-slate-900">
                          {row.vehicleRegNo}
                        </div>
                        <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                          <Users className="w-3 h-3" />
                          {row.driverNames.join(', ') || 'Driver'}
                        </div>
                      </div>
                      <a
                        href={buildGoogleMapsPinUrl(row.lastLat, row.lastLng)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-teal-700 hover:bg-slate-100"
                      >
                        Google Maps <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-lg p-2 border border-slate-100">
                      <div>
                        <div className="text-[10px] text-slate-500">Total Punches</div>
                        <div className="font-mono font-bold text-slate-900">{row.totalPunches}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Unique Spots</div>
                        <div className="font-mono font-bold text-slate-900">{row.uniqueSpots.length}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Active Days</div>
                        <div className="font-mono font-bold text-slate-900">{row.activeDays}</div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Locations Punched During Period
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {row.uniqueSpots.slice(0, 6).map((spot) => (
                          <span
                            key={spot}
                            className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-900 truncate max-w-[220px]"
                          >
                            {spot}
                          </span>
                        ))}
                        {row.uniqueSpots.length > 6 && (
                          <span className="text-[11px] text-slate-500">
                            +{row.uniqueSpots.length - 6} more
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="px-3.5 py-2.5">Date &amp; Time</th>
                      <th className="px-3.5 py-2.5">Cab &amp; Driver</th>
                      <th className="px-3.5 py-2.5">Punch Event</th>
                      <th className="px-3.5 py-2.5">Standing Location</th>
                      <th className="px-3.5 py-2.5">GPS Coords</th>
                      <th className="px-3.5 py-2.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPunches.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-slate-500">
                          No location punches match your filters.
                        </td>
                      </tr>
                    ) : (
                      filteredPunches.map((p) => {
                        const meta = LOCATION_PUNCH_EVENT_META[p.eventType];
                        return (
                          <tr key={p.id} className="hover:bg-slate-50">
                            <td className="px-3.5 py-2.5 font-mono whitespace-nowrap">
                              <div>{p.dutyDate}</div>
                              <div className="text-[11px] text-slate-500">
                                {new Date(p.timestamp).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  second: '2-digit',
                                })}
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <div className="font-mono font-bold text-slate-900">
                                {p.vehicleRegNo}
                              </div>
                              <div className="text-[11px] text-slate-600">
                                {p.driverName} · {p.driverSlotLabel || getDriverSlotLabel(p.driverSlot)}
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5 whitespace-nowrap">
                              <span className={`rounded border px-2 py-0.5 text-[10px] font-bold ${meta.toneClass}`}>
                                {meta.label}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 max-w-[260px]">
                              <div className="font-medium text-slate-900 truncate">
                                {p.locationText}
                              </div>
                              {p.notes && (
                                <div className="text-[11px] text-slate-500 truncate">{p.notes}</div>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-[11px] whitespace-nowrap">
                              {p.lat.toFixed(5)}, {p.lng.toFixed(5)}
                              {p.accuracyM != null && (
                                <div className="text-slate-400">±{p.accuracyM}m</div>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setInspectPunch(p)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                >
                                  <Eye className="w-3 h-3" />
                                  Inspect
                                </button>
                                <a
                                  href={buildGoogleMapsPinUrl(p.lat, p.lng)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-teal-700 hover:underline text-[11px] font-semibold"
                                >
                                  Map
                                </a>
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
          )}
        </div>
      )}

      {/* ================= TAB 3: MOBILE GPS FLEET TABLE ================= */}
      {activeTab === 'fleet' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={fleetSearch}
                onChange={(e) => setFleetSearch(e.target.value)}
                placeholder="Search cab reg no, driver, or standing spot..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => setFleetOnlyActive((v) => !v)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                fleetOnlyActive
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              {fleetOnlyActive ? 'Showing On-Duty Only' : 'Focus On-Duty Only'}
            </button>
            <select
              value={fleetSort}
              onChange={(e) => setFleetSort(e.target.value as 'updated' | 'regNo' | 'status')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
            >
              <option value="updated">Sort: Last Updated</option>
              <option value="regNo">Sort: Cab Reg No</option>
              <option value="status">Sort: Duty Status</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-3.5 py-2.5">Cab</th>
                    <th className="px-3.5 py-2.5">Driver</th>
                    <th className="px-3.5 py-2.5">Status</th>
                    <th className="px-3.5 py-2.5">Standing Location / Hub</th>
                    <th className="px-3.5 py-2.5">Speed / Acc.</th>
                    <th className="px-3.5 py-2.5">Last Mobile GPS</th>
                    <th className="px-3.5 py-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fleetRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500">
                        No vehicles match current filters.
                      </td>
                    </tr>
                  ) : (
                    fleetRows.map((row) => (
                      <tr key={row.vehicle.id} className="hover:bg-slate-50">
                        <td className="px-3.5 py-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {row.vehicle.regNo}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="font-semibold text-slate-900">{row.driverName}</div>
                          {row.driverPhone && (
                            <div className="text-[11px] font-mono text-slate-500">
                              {row.driverPhone}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <span
                            className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                              row.status === 'ON_TRIP'
                                ? 'bg-teal-50 text-teal-800 border-teal-200'
                                : row.status === 'FREE'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : row.status === 'SOS'
                                ? 'bg-rose-50 text-rose-800 border-rose-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {row.status === 'FREE'
                              ? 'Standing Free'
                              : row.status === 'ON_TRIP'
                              ? 'On Duty / Trip'
                              : row.status}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 max-w-[260px] truncate text-slate-700">
                          {row.locationText}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono whitespace-nowrap">
                          {row.speedKmph} km/h
                          {row.accuracyM != null && (
                            <span className="text-slate-400"> · ±{row.accuracyM}m</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-700">
                            <Clock className="w-3 h-3 text-slate-400" />
                            {formatRelativeAgeLabel(row.lastUpdatedMs)}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            {row.lat != null && row.lng != null && (
                              <a
                                href={buildGoogleMapsPinUrl(row.lat, row.lng)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline"
                              >
                                Google Maps <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            <Link
                              to="/tracking"
                              className="text-[11px] font-semibold text-slate-700 hover:underline"
                            >
                              Live Map
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Inspect Location Punch Modal */}
      {inspectPunch && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900">
                Location Punch Audit Details
              </h2>
              <button
                type="button"
                onClick={() => setInspectPunch(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-slate-500">Cab</div>
                  <div className="font-mono font-bold text-slate-900 mt-0.5">
                    {inspectPunch.vehicleRegNo}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-slate-500">Event Type</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {LOCATION_PUNCH_EVENT_META[inspectPunch.eventType]?.label}
                  </div>
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                <div className="text-slate-500">Driver</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {inspectPunch.driverName} · {inspectPunch.driverSlotLabel || getDriverSlotLabel(inspectPunch.driverSlot)}{' '}
                  {inspectPunch.driverPhone ? `(${inspectPunch.driverPhone})` : ''}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                <div className="text-slate-500">Date &amp; Timestamp</div>
                <div className="font-mono text-slate-900 mt-0.5">
                  {new Date(inspectPunch.timestamp).toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5">
                <div className="text-amber-800 font-semibold">Standing Location</div>
                <div className="text-amber-950 mt-0.5">{inspectPunch.locationText}</div>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 font-mono">
                {inspectPunch.lat.toFixed(6)}, {inspectPunch.lng.toFixed(6)}
                {inspectPunch.accuracyM != null && ` · ±${inspectPunch.accuracyM}m`}
                {inspectPunch.speedKmph != null && ` · ${inspectPunch.speedKmph} km/h`}
              </div>
              {inspectPunch.notes && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-slate-500">Audit Notes</div>
                  <div className="text-slate-800 mt-0.5">{inspectPunch.notes}</div>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <a
                href={buildGoogleMapsPinUrl(inspectPunch.lat, inspectPunch.lng)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open in Google Maps
              </a>
              <button
                type="button"
                onClick={() => setInspectPunch(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
