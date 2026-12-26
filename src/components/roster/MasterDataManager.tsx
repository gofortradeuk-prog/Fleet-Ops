import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  Edit3,
  FileSpreadsheet,
  GitMerge,
  Loader2,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { detectNearDuplicateZones } from '../../services/masterData.service';
import {
  deleteUnusedZoneSafe,
  detectOutOfAreaZones,
  exportDataQualityIssuesExcel,
  exportMasterEmployeesExcel,
  mergeZonesSafe,
  renameZoneSafe,
  updateEmployeeInline,
} from '../../services/masterDataManager.service';
import { createZone } from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type {
  EmployeeDutyRecord,
  MasterImportRecord,
  SafeDeleteScope,
} from '../../types/masterData';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../../types/masters';

type ManagerSubTab = 'employees' | 'duties' | 'zones' | 'quality';

interface MasterDataManagerProps {
  actorUid: string;
  imports: MasterImportRecord[];
  duties: EmployeeDutyRecord[];
  clients: ClientRecord[];
  sites: SiteRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  employees: EmployeeRecord[];
  loadingDuties: boolean;
  onRefresh: () => Promise<void>;
  onOpenUpload: (clientId?: string, siteId?: string) => void;
  onRequestDelete: (scope: SafeDeleteScope, title: string, subtitle?: string, afterUpload?: { clientId?: string; siteId?: string }) => void;
}

export const MasterDataManager: React.FC<MasterDataManagerProps> = ({
  actorUid,
  imports,
  duties,
  clients,
  sites,
  zones,
  shifts,
  employees,
  loadingDuties,
  onRefresh,
  onOpenUpload,
  onRequestDelete,
}) => {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<ManagerSubTab>('employees');

  // Shared lookup maps
  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const siteById = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const zoneById = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);

  // Dates covered per batch from loaded duties
  const dateRangeByBatch = useMemo(() => {
    const map = new Map<string, { min: string; max: string }>();
    for (const d of duties) {
      if (!d.importBatchId || !d.date) continue;
      const cur = map.get(d.importBatchId);
      if (!cur) {
        map.set(d.importBatchId, { min: d.date, max: d.date });
      } else {
        if (d.date < cur.min) cur.min = d.date;
        if (d.date > cur.max) cur.max = d.date;
      }
    }
    return map;
  }, [duties]);

  const activeDummyBatch = useMemo(
    () => imports.find((b) => b.status === 'ACTIVE' && b.isDummy) ?? null,
    [imports]
  );

  // Employee filters & inline edit state
  const [empSearch, setEmpSearch] = useState('');
  const [empZoneFilter, setEmpZoneFilter] = useState('');
  const [empQualityFilter, setEmpQualityFilter] = useState<'' | 'missing_phone' | 'missing_address' | 'missing_zone' | 'auto_zone'>('');
  const [editingEmpId, setEditingEmpId] = useState<string | null>(null);
  const [empDraft, setEmpDraft] = useState({ name: '', phone: '', homeAddress: '', zoneId: '' });
  const [savingEmpId, setSavingEmpId] = useState<string | null>(null);

  // Duty schedule filters
  const [dutyDateFilter, setDutyDateFilter] = useState('');
  const [dutyDirFilter, setDutyDirFilter] = useState<'' | 'PICKUP' | 'DROP'>('');
  const [dutyZoneFilter, setDutyZoneFilter] = useState('');

  // Zones tab state
  const [zoneClientFilter, setZoneClientFilter] = useState('');
  const [renamingZoneId, setRenamingZoneId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [mergingZone, setMergingZone] = useState<ZoneRecord | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [zoneBusyId, setZoneBusyId] = useState<string | null>(null);
  const [showCreateZone, setShowCreateZone] = useState(false);
  const [newZoneForm, setNewZoneForm] = useState({ clientId: '', name: '', code: '', city: '' });

  // Data quality tab filter
  const [qualityTabFilter, setQualityTabFilter] = useState<'all' | 'address' | 'phone' | 'zone'>('all');

  const activeZones = useMemo(() => zones.filter((z) => !z.isDeleted), [zones]);
  const activeEmployees = useMemo(() => employees.filter((e) => !e.isDeleted), [employees]);

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return activeEmployees.filter((e) => {
      if (q && !e.employeeId.toLowerCase().includes(q) && !e.name.toLowerCase().includes(q)) {
        return false;
      }
      if (empZoneFilter && e.zoneId !== empZoneFilter) return false;
      if (empQualityFilter === 'missing_phone' && e.phone) return false;
      if (empQualityFilter === 'missing_address' && e.homeAddress) return false;
      if (empQualityFilter === 'missing_zone' && e.zoneId) return false;
      if (empQualityFilter === 'auto_zone' && !e.dataQuality?.zoneAutoCreated) return false;
      return true;
    });
  }, [activeEmployees, empSearch, empZoneFilter, empQualityFilter]);

  const filteredDuties = useMemo(() => {
    return duties.filter((d) => {
      if (dutyDateFilter && d.date !== dutyDateFilter) return false;
      if (dutyDirFilter && d.direction !== dutyDirFilter) return false;
      if (dutyZoneFilter && d.zoneId !== dutyZoneFilter) return false;
      return true;
    });
  }, [duties, dutyDateFilter, dutyDirFilter, dutyZoneFilter]);

  const uniqueDutyDates = useMemo(
    () => Array.from(new Set(duties.map((d) => d.date).filter(Boolean))).sort().reverse(),
    [duties]
  );

  // Zone stats, near-duplicates, out-of-area
  const scopedZones = useMemo(
    () => activeZones.filter((z) => !zoneClientFilter || z.clientId === zoneClientFilter),
    [activeZones, zoneClientFilter]
  );

  const empCountByZone = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of activeEmployees) {
      if (!e.zoneId) continue;
      map.set(e.zoneId, (map.get(e.zoneId) ?? 0) + 1);
    }
    return map;
  }, [activeEmployees]);

  const duplicateZonePairs = useMemo(() => {
    const byClient = new Map<string, ZoneRecord[]>();
    for (const z of scopedZones) {
      const list = byClient.get(z.clientId) ?? [];
      list.push(z);
      byClient.set(z.clientId, list);
    }
    const pairs: Array<{ clientId: string; zoneA: string; zoneB: string; similarityPct: number }> = [];
    for (const [cid, list] of byClient.entries()) {
      const found = detectNearDuplicateZones(list, []);
      for (const p of found) {
        pairs.push({ clientId: cid, zoneA: p.zoneA, zoneB: p.zoneB, similarityPct: p.similarityPct });
      }
    }
    return pairs;
  }, [scopedZones]);

  const outOfAreaFlags = useMemo(
    () => detectOutOfAreaZones(scopedZones, sites, activeEmployees),
    [scopedZones, sites, activeEmployees]
  );

  // Data quality rows
  const qualityEmployees = useMemo(() => {
    return activeEmployees.filter((e) => {
      const missAddr = !e.homeAddress;
      const missPhone = !e.phone;
      const missZone = !e.zoneId;
      if (!missAddr && !missPhone && !missZone) return false;
      if (qualityTabFilter === 'address') return missAddr;
      if (qualityTabFilter === 'phone') return missPhone;
      if (qualityTabFilter === 'zone') return missZone;
      return true;
    });
  }, [activeEmployees, qualityTabFilter]);

  const qualityCounts = useMemo(() => {
    let address = 0;
    let phone = 0;
    let zone = 0;
    for (const e of activeEmployees) {
      if (!e.homeAddress) address++;
      if (!e.phone) phone++;
      if (!e.zoneId) zone++;
    }
    return { address, phone, zone, total: activeEmployees.filter((e) => !e.homeAddress || !e.phone || !e.zoneId).length };
  }, [activeEmployees]);

  // Inline edit handlers
  const startEditEmployee = (emp: EmployeeRecord) => {
    setEditingEmpId(emp.id);
    setEmpDraft({
      name: emp.name,
      phone: emp.phone || '',
      homeAddress: emp.homeAddress || '',
      zoneId: emp.zoneId || '',
    });
  };

  const saveEditEmployee = async (emp: EmployeeRecord) => {
    setSavingEmpId(emp.id);
    try {
      await updateEmployeeInline(actorUid, emp, empDraft, activeZones);
      setEditingEmpId(null);
      showToast({ variant: 'success', title: `Updated ${emp.employeeId}` });
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Could not update employee.',
      });
    } finally {
      setSavingEmpId(null);
    }
  };

  const handleRenameZone = async (zone: ZoneRecord) => {
    setZoneBusyId(zone.id);
    try {
      const { updatedDuties } = await renameZoneSafe(actorUid, zone, renameDraft, activeZones);
      setRenamingZoneId(null);
      showToast({
        variant: 'success',
        title: `Renamed zone to "${renameDraft.trim()}"`,
        description: `${updatedDuties} duty row(s) updated`,
      });
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Rename failed',
        description: err instanceof Error ? err.message : 'Could not rename zone.',
      });
    } finally {
      setZoneBusyId(null);
    }
  };

  const handleConfirmMergeZone = async () => {
    if (!mergingZone || !mergeTargetId) return;
    const target = activeZones.find((z) => z.id === mergeTargetId);
    if (!target) return;
    setZoneBusyId(mergingZone.id);
    try {
      const res = await mergeZonesSafe(actorUid, mergingZone, target);
      setMergingZone(null);
      setMergeTargetId('');
      showToast({
        variant: 'success',
        title: `Merged "${mergingZone.name}" → "${target.name}"`,
        description: `${res.movedEmployees} employee(s) & ${res.movedDuties} duty row(s) moved`,
      });
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Merge failed',
        description: err instanceof Error ? err.message : 'Could not merge zones.',
      });
    } finally {
      setZoneBusyId(null);
    }
  };

  const handleDeleteUnusedZone = async (zone: ZoneRecord) => {
    setZoneBusyId(zone.id);
    try {
      await deleteUnusedZoneSafe(actorUid, zone);
      showToast({ variant: 'success', title: `Removed unused zone "${zone.name}"` });
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Zone cannot be deleted',
        description: err instanceof Error ? err.message : 'Zone is still referenced.',
      });
    } finally {
      setZoneBusyId(null);
    }
  };

  const handleCreateZoneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cid = newZoneForm.clientId || clients[0]?.id || '';
    if (!cid || newZoneForm.name.trim().length < 2) {
      showToast({ variant: 'error', title: 'Client and zone name (2+ chars) are required' });
      return;
    }
    const cleanCode =
      newZoneForm.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') ||
      newZoneForm.name
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .slice(0, 12);
    setZoneBusyId('__create__');
    try {
      await createZone(actorUid, {
        clientId: cid,
        name: newZoneForm.name.trim(),
        code: cleanCode,
        city: newZoneForm.city.trim(),
        pincodes: [],
        areas: [],
        distanceBand: { minKm: 0, maxKm: 0 },
        pricingModel: 'SITE_TO_ZONE',
        guardMandatory: false,
        status: 'active',
      });
      setNewZoneForm({ clientId: '', name: '', code: '', city: '' });
      setShowCreateZone(false);
      showToast({ variant: 'success', title: 'Zone created' });
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not create zone',
        description: err instanceof Error ? err.message : 'Failed to create zone.',
      });
    } finally {
      setZoneBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Dummy Data Action Banner */}
      {activeDummyBatch && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3.5">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="text-sm font-bold text-amber-950">
                Active test / dummy data detected ({activeDummyBatch.fileName})
              </p>
              <p className="text-xs text-amber-800">
                Safely remove this dummy batch (keeping real history and master setups intact) and immediately open the fresh master upload wizard.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onRequestDelete(
                { kind: 'BATCH', batchId: activeDummyBatch.id },
                'Remove Dummy Data & Upload Fresh Master',
                `Safely deletes batch "${activeDummyBatch.fileName}" and opens the Upload Wizard when done.`,
                { clientId: activeDummyBatch.clientId, siteId: activeDummyBatch.siteId }
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Remove dummy data and upload fresh master
          </button>
        </div>
      )}

      {/* Import Batches Banner */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900">Import Batches</h2>
            <p className="text-[11px] text-slate-500">
              {imports.length} active master import batch(es)
            </p>
          </div>
          {imports.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onRequestDelete(
                  { kind: 'ALL_MASTER' },
                  'Delete ALL Master Data',
                  'Removes all imported master batches, unreferenced MASTER_UPLOAD employees, duty rows, draft rosters, and unused auto-created zones/shifts. Published rosters, trips, and invoices are preserved.'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete ALL master data
            </button>
          )}
        </div>

        {imports.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-3">
            <p className="font-display text-base font-bold text-slate-800">
              Master is empty. Upload your fresh master sheet.
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Use the Upload Wizard to import employee master data, auto-map zones and shifts, and populate deterministic duty rows.
            </p>
            <button
              type="button"
              onClick={() => onOpenUpload()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload master
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {imports.map((b) => {
              const clientName = clientById.get(b.clientId)?.name ?? b.clientId;
              const siteName = siteById.get(b.siteId)?.name ?? b.siteId;
              const dates = dateRangeByBatch.get(b.id);
              return (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileSpreadsheet className="h-4 w-4 text-teal-700 shrink-0" />
                      <span className="font-semibold text-xs text-slate-900 truncate">
                        {b.fileName}
                      </span>
                      {b.isDummy && (
                        <span className="rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                          DUMMY DATA
                        </span>
                      )}
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        {b.mode}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      <strong>{clientName}</strong> · {siteName} · Imported{' '}
                      {new Date(b.importedAt).toLocaleString()}
                      {dates
                        ? ` · Dates: ${dates.min === dates.max ? dates.min : `${dates.min} → ${dates.max}`}`
                        : ''}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {b.counts.employees} employees · {b.counts.dutyRows} duty rows ·{' '}
                      {b.counts.zonesCreated} zones created · {b.counts.shiftsCreated} shifts created
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onRequestDelete(
                        { kind: 'BATCH', batchId: b.id },
                        'Delete This Import Batch',
                        `File: ${b.fileName} (${clientName} / ${siteName})`
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete this import
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs">
        {(
          [
            { id: 'employees', label: `Employees (${activeEmployees.length})` },
            { id: 'duties', label: `Duty schedule (${duties.length})` },
            { id: 'zones', label: `Zones (${activeZones.length})` },
            { id: 'quality', label: `Data quality (${qualityCounts.total})` },
          ] as Array<{ id: ManagerSubTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              subTab === t.id
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: EMPLOYEES */}
      {subTab === 'employees' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => setEmpSearch(e.target.value)}
                  placeholder="Search EmpId or name…"
                  className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-teal-500 focus:outline-none"
                />
              </div>
              <select
                value={empZoneFilter}
                onChange={(e) => setEmpZoneFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-500 focus:outline-none"
              >
                <option value="">All zones</option>
                {activeZones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
              <select
                value={empQualityFilter}
                onChange={(e) => setEmpQualityFilter(e.target.value as typeof empQualityFilter)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-500 focus:outline-none"
              >
                <option value="">All quality states</option>
                <option value="missing_phone">Phone missing</option>
                <option value="missing_address">Address missing</option>
                <option value="missing_zone">Zone missing</option>
                <option value="auto_zone">Auto-created zone</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() =>
                void exportMasterEmployeesExcel(filteredEmployees, activeZones, shifts, clients, sites)
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export Excel
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5">EmpId</th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Phone</th>
                  <th className="px-3 py-2.5">Address</th>
                  <th className="px-3 py-2.5">Zone</th>
                  <th className="px-3 py-2.5">Status / Flags</th>
                  <th className="px-3 py-2.5 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEmployees.slice(0, 200).map((emp) => {
                  const isEditing = editingEmpId === emp.id;
                  const zoneName = zoneById.get(emp.zoneId)?.name ?? '';
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                        {emp.employeeId}
                      </td>
                      <td className="px-3 py-2">
                        {isEditing ? (
                          <input
                            type="text"
                            value={empDraft.name}
                            onChange={(e) => setEmpDraft((p) => ({ ...p, name: e.target.value }))}
                            className="w-40 rounded border border-teal-400 px-2 py-1 text-xs"
                          />
                        ) : (
                          <span className="text-slate-900 font-medium">{emp.name}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {isEditing ? (
                          <input
                            type="text"
                            value={empDraft.phone}
                            onChange={(e) => setEmpDraft((p) => ({ ...p, phone: e.target.value }))}
                            placeholder="Phone"
                            className="w-32 rounded border border-teal-400 px-2 py-1 text-xs"
                          />
                        ) : emp.phone ? (
                          <span className="tabular-nums text-slate-700">{emp.phone}</span>
                        ) : (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            No phone
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 max-w-[240px]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={empDraft.homeAddress}
                            onChange={(e) =>
                              setEmpDraft((p) => ({ ...p, homeAddress: e.target.value }))
                            }
                            placeholder="Home address"
                            className="w-56 rounded border border-teal-400 px-2 py-1 text-xs"
                          />
                        ) : emp.homeAddress ? (
                          <p className="truncate text-slate-700" title={emp.homeAddress}>
                            {emp.homeAddress}
                          </p>
                        ) : (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Address missing
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {isEditing ? (
                          <select
                            value={empDraft.zoneId}
                            onChange={(e) => setEmpDraft((p) => ({ ...p, zoneId: e.target.value }))}
                            className="rounded border border-teal-400 px-2 py-1 text-xs max-w-[160px]"
                          >
                            <option value="">No zone</option>
                            {activeZones
                              .filter((z) => z.clientId === emp.clientId)
                              .map((z) => (
                                <option key={z.id} value={z.id}>
                                  {z.name}
                                </option>
                              ))}
                          </select>
                        ) : zoneName ? (
                          <span className="text-slate-800">{zoneName}</span>
                        ) : (
                          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                            Zone missing
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {emp.archived ? (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              Archived
                            </span>
                          ) : (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                emp.status === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {emp.status}
                            </span>
                          )}
                          {emp.dataQuality?.zoneAutoCreated && (
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                              Auto zone
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={savingEmpId === emp.id}
                              onClick={() => void saveEditEmployee(emp)}
                              className="rounded bg-teal-700 p-1 text-white hover:bg-teal-800 disabled:opacity-50"
                              title="Save"
                            >
                              {savingEmpId === emp.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Check className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingEmpId(null)}
                              className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-50"
                              title="Cancel"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startEditEmployee(emp)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3 w-3" />
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredEmployees.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No employees match the current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {filteredEmployees.length > 200 && (
            <div className="border-t border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-500">
              Showing first 200 of {filteredEmployees.length} employees. Narrow filters or Export Excel for the full list.
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DUTY SCHEDULE */}
      {subTab === 'duties' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
            <select
              value={dutyDateFilter}
              onChange={(e) => setDutyDateFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-500 focus:outline-none"
            >
              <option value="">All dates ({uniqueDutyDates.length})</option>
              {uniqueDutyDates.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              value={dutyDirFilter}
              onChange={(e) => setDutyDirFilter(e.target.value as typeof dutyDirFilter)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-500 focus:outline-none"
            >
              <option value="">All directions</option>
              <option value="PICKUP">Login (Pickup)</option>
              <option value="DROP">Logout (Drop)</option>
            </select>
            <select
              value={dutyZoneFilter}
              onChange={(e) => setDutyZoneFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-500 focus:outline-none"
            >
              <option value="">All zones</option>
              {activeZones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
            <span className="ml-auto text-[11px] text-slate-500 tabular-nums">
              {filteredDuties.length} row(s)
            </span>
          </div>

          {loadingDuties ? (
            <div className="flex items-center justify-center py-12 gap-2 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
              Loading duty schedule…
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">EmpId</th>
                    <th className="px-3 py-2.5">Direction</th>
                    <th className="px-3 py-2.5">Shift Time</th>
                    <th className="px-3 py-2.5">Zone</th>
                    <th className="px-3 py-2.5">Address</th>
                    <th className="px-3 py-2.5">Guard</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDuties.slice(0, 200).map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 tabular-nums text-slate-800">{d.date}</td>
                      <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                        {d.employeeId}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            d.direction === 'PICKUP'
                              ? 'bg-sky-50 text-sky-700'
                              : 'bg-indigo-50 text-indigo-700'
                          }`}
                        >
                          {d.direction === 'PICKUP' ? 'Login' : 'Logout'}
                        </span>
                      </td>
                      <td className="px-3 py-2 tabular-nums text-slate-700">
                        {d.shiftTime || '—'}
                      </td>
                      <td className="px-3 py-2 text-slate-800">
                        {zoneById.get(d.zoneId)?.name ?? d.zoneName ?? '—'}
                      </td>
                      <td className="px-3 py-2 max-w-[260px] truncate text-slate-600" title={d.address}>
                        {d.address || (
                          <span className="text-amber-700 font-medium">Address missing</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {d.guardRequired ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Guard
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredDuties.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        No duty schedule rows found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: ZONES REVIEW */}
      {subTab === 'zones' && (
        <div className="space-y-4">
          {duplicateZonePairs.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2">
              <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-amber-700" />
                Possible duplicate zone pairs detected ({duplicateZonePairs.length})
              </p>
              <div className="flex flex-wrap gap-2">
                {duplicateZonePairs.slice(0, 12).map((p, idx) => (
                  <span
                    key={`${p.zoneA}_${p.zoneB}_${idx}`}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900"
                  >
                    <strong>{p.zoneA}</strong> ↔ <strong>{p.zoneB}</strong> ({p.similarityPct}%)
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <select
                value={zoneClientFilter}
                onChange={(e) => setZoneClientFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-500 focus:outline-none"
              >
                <option value="">All clients</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowCreateZone((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Create zone
              </button>
            </div>

            {showCreateZone && (
              <form
                onSubmit={(e) => void handleCreateZoneSubmit(e)}
                className="flex flex-wrap items-end gap-2.5 border-b border-slate-200 bg-teal-50/50 px-4 py-3"
              >
                <label className="text-[11px] font-medium text-slate-700">
                  Client
                  <select
                    value={newZoneForm.clientId || clients[0]?.id || ''}
                    onChange={(e) => setNewZoneForm((p) => ({ ...p, clientId: e.target.value }))}
                    className="mt-1 block rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[11px] font-medium text-slate-700">
                  Zone Name
                  <input
                    type="text"
                    required
                    value={newZoneForm.name}
                    onChange={(e) => setNewZoneForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Sector 62 Noida"
                    className="mt-1 block rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="text-[11px] font-medium text-slate-700">
                  Code (optional)
                  <input
                    type="text"
                    value={newZoneForm.code}
                    onChange={(e) => setNewZoneForm((p) => ({ ...p, code: e.target.value }))}
                    placeholder="SEC62"
                    className="mt-1 block w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                  />
                </label>
                <label className="text-[11px] font-medium text-slate-700">
                  City (optional)
                  <input
                    type="text"
                    value={newZoneForm.city}
                    onChange={(e) => setNewZoneForm((p) => ({ ...p, city: e.target.value }))}
                    placeholder="Noida"
                    className="mt-1 block w-32 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <button
                  type="submit"
                  disabled={zoneBusyId === '__create__'}
                  className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Save zone
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateZone(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">Zone Name</th>
                    <th className="px-3 py-2.5">Client</th>
                    <th className="px-3 py-2.5">Employees</th>
                    <th className="px-3 py-2.5">Flags</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scopedZones.map((z) => {
                    const empCount = empCountByZone.get(z.id) ?? 0;
                    const ooa = outOfAreaFlags.get(z.id);
                    const isRenaming = renamingZoneId === z.id;
                    const isBusy = zoneBusyId === z.id;
                    return (
                      <tr
                        key={z.id}
                        className={ooa ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'hover:bg-slate-50/70'}
                      >
                        <td className="px-3 py-2">
                          {isRenaming ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                className="rounded border border-teal-400 px-2 py-1 text-xs"
                              />
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRenameZone(z)}
                                className="rounded bg-teal-700 p-1 text-white"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingZoneId(null)}
                                className="rounded border border-slate-300 bg-white p-1 text-slate-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="font-semibold text-slate-900">{z.name}</span>
                          )}
                          <span className="ml-2 font-mono text-[10px] text-slate-400">{z.code}</span>
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {clientById.get(z.clientId)?.name ?? z.clientId}
                        </td>
                        <td className="px-3 py-2 tabular-nums font-semibold text-slate-800">
                          {empCount}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            {z.autoCreated && (
                              <span className="rounded bg-sky-50 border border-sky-200 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                                Auto-created
                              </span>
                            )}
                            {ooa && (
                              <span
                                title={ooa.reason}
                                className="inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
                              >
                                <MapPin className="h-2.5 w-2.5" />
                                Out of area
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setRenamingZoneId(z.id);
                                setRenameDraft(z.name);
                              }}
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setMergingZone(z);
                                setMergeTargetId('');
                              }}
                              className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100"
                            >
                              <GitMerge className="h-3 w-3" />
                              Merge
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || empCount > 0}
                              title={empCount > 0 ? 'Move or merge employees before deleting' : 'Delete unused zone'}
                              onClick={() => void handleDeleteUnusedZone(z)}
                              className="rounded border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {scopedZones.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        No zones found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Merge zone modal */}
          {mergingZone && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
              <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
                <h3 className="font-display text-base font-bold text-slate-900">
                  Merge "{mergingZone.name}" into another zone
                </h3>
                <p className="text-xs text-slate-600">
                  All employees and duty rows in <strong>{mergingZone.name}</strong> will be moved to the selected target zone, and the empty source zone will be removed.
                </p>
                <select
                  value={mergeTargetId}
                  onChange={(e) => setMergeTargetId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="">Select target zone…</option>
                  {activeZones
                    .filter((z) => z.clientId === mergingZone.clientId && z.id !== mergingZone.id)
                    .map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} ({empCountByZone.get(z.id) ?? 0} employees)
                      </option>
                    ))}
                </select>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setMergingZone(null)}
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!mergeTargetId || zoneBusyId === mergingZone.id}
                    onClick={() => void handleConfirmMergeZone()}
                    className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {zoneBusyId === mergingZone.id ? 'Merging…' : 'Merge Zones'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: DATA QUALITY */}
      {subTab === 'quality' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All issues (${qualityCounts.total})` },
                  { id: 'address', label: `Address missing (${qualityCounts.address})` },
                  { id: 'phone', label: `Phone missing (${qualityCounts.phone})` },
                  { id: 'zone', label: `Zone missing (${qualityCounts.zone})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setQualityTabFilter(f.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                    qualityTabFilter === f.id
                      ? 'bg-amber-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void exportDataQualityIssuesExcel(activeEmployees, activeZones, clients)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              <Download className="h-3.5 w-3.5" />
              Download issues
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5">EmpId</th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Phone</th>
                  <th className="px-3 py-2.5">Address</th>
                  <th className="px-3 py-2.5">Zone</th>
                  <th className="px-3 py-2.5 text-right">Fix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {qualityEmployees.slice(0, 200).map((emp) => {
                  const isEditing = editingEmpId === emp.id;
                  return (
                    <tr key={emp.id} className="hover:bg-amber-50/30">
                      <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                        {emp.employeeId}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">{emp.name}</td>
                      <td className="px-3 py-2">
                        {isEditing ? (
                          <input
                            type="text"
                            value={empDraft.phone}
                            onChange={(e) => setEmpDraft((p) => ({ ...p, phone: e.target.value }))}
                            placeholder="Phone"
                            className="w-32 rounded border border-teal-400 px-2 py-1 text-xs"
                          />
                        ) : emp.phone ? (
                          <span className="tabular-nums text-slate-700">{emp.phone}</span>
                        ) : (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Phone missing
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 max-w-[260px]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={empDraft.homeAddress}
                            onChange={(e) =>
                              setEmpDraft((p) => ({ ...p, homeAddress: e.target.value }))
                            }
                            placeholder="Home address"
                            className="w-56 rounded border border-teal-400 px-2 py-1 text-xs"
                          />
                        ) : emp.homeAddress ? (
                          <p className="truncate text-slate-700" title={emp.homeAddress}>
                            {emp.homeAddress}
                          </p>
                        ) : (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Address missing
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {isEditing ? (
                          <select
                            value={empDraft.zoneId}
                            onChange={(e) => setEmpDraft((p) => ({ ...p, zoneId: e.target.value }))}
                            className="rounded border border-teal-400 px-2 py-1 text-xs"
                          >
                            <option value="">No zone</option>
                            {activeZones
                              .filter((z) => z.clientId === emp.clientId)
                              .map((z) => (
                                <option key={z.id} value={z.id}>
                                  {z.name}
                                </option>
                              ))}
                          </select>
                        ) : emp.zoneId ? (
                          <span>{zoneById.get(emp.zoneId)?.name ?? emp.zoneId}</span>
                        ) : (
                          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                            Zone missing
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={savingEmpId === emp.id}
                              onClick={() => void saveEditEmployee(emp)}
                              className="rounded bg-teal-700 p-1 text-white"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingEmpId(null)}
                              className="rounded border border-slate-300 bg-white p-1 text-slate-600"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startEditEmployee(emp)}
                            className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                          >
                            <Edit3 className="h-3 w-3" />
                            Fix inline
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {qualityEmployees.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-emerald-700 font-medium">
                      No data quality issues found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
