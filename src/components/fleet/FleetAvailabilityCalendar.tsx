import React, { useEffect, useMemo, useState } from 'react';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { CalendarOff, ChevronLeft, ChevronRight, Plus, Trash2, X } from 'lucide-react';
import { Can } from '../auth/Can';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  cancelAvailabilityBlock,
  createAvailabilityBlock,
  getTodayIso,
} from '../../services/fleet.service';
import type { UserRecord } from '../../types/auth';
import type {
  AvailabilityReason,
  DriverRecord,
  FleetAvailabilityRecord,
  VehicleRecord,
} from '../../types/fleet';

interface FleetAvailabilityCalendarProps {
  assetType: 'vehicle' | 'driver';
  currentUser: UserRecord;
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
  availability: FleetAvailabilityRecord[];
  preselectedAssetId?: string | null;
  onClearPreselect?: () => void;
  onRefresh: () => Promise<void>;
}

const REASON_OPTIONS: AvailabilityReason[] = [
  'Maintenance',
  'Leave',
  'Breakdown',
  'Compliance Hold',
  'Training',
  'Other',
];

export const FleetAvailabilityCalendar: React.FC<FleetAvailabilityCalendarProps> = ({
  assetType,
  currentUser,
  vehicles,
  drivers,
  availability,
  preselectedAssetId,
  onClearPreselect,
  onRefresh,
}) => {
  const { showToast } = useToast();
  const [currentMonth, setCurrentMonth] = useState<Date>(() => new Date());
  const [selectedDateIso, setSelectedDateIso] = useState<string>(getTodayIso());
  const [modalOpen, setModalOpen] = useState(false);

  // Modal form state
  const [assetId, setAssetId] = useState('');
  const [startDate, setStartDate] = useState(getTodayIso());
  const [endDate, setEndDate] = useState(getTodayIso());
  const [reason, setReason] = useState<AvailabilityReason>(
    assetType === 'vehicle' ? 'Maintenance' : 'Leave'
  );
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (preselectedAssetId) {
      setAssetId(preselectedAssetId);
      setReason(assetType === 'vehicle' ? 'Maintenance' : 'Leave');
      setStartDate(getTodayIso());
      setEndDate(getTodayIso());
      setModalOpen(true);
      onClearPreselect?.();
    }
  }, [preselectedAssetId, assetType, onClearPreselect]);

  const activeAssets = useMemo(() => {
    if (assetType === 'vehicle') {
      return vehicles
        .filter((v) => !v.isDeleted)
        .map((v) => ({
          id: v.id,
          label: `${v.regNo}${v.make ? ` (${v.make} ${v.model || ''})` : ''}`,
          ownerVendorId: v.ownerVendorId,
          parentVendorId: v.parentVendorId ?? null,
        }));
    }
    return drivers
      .filter((d) => !d.isDeleted)
      .map((d) => ({
        id: d.id,
        label: `${d.name} (${d.phone})`,
        ownerVendorId: d.ownerVendorId,
        parentVendorId: d.parentVendorId ?? null,
      }));
  }, [assetType, vehicles, drivers]);

  const activeBlocks = useMemo(
    () =>
      availability
        .filter((b) => !b.isDeleted && b.status === 'Active' && b.assetType === assetType)
        .sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [availability, assetType]
  );

  const calendarDays = useMemo(() => {
    const start = startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 1 });
    const end = endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 1 });
    return eachDayOfInterval({ start, end });
  }, [currentMonth]);

  const blocksByDay = useMemo(() => {
    const map = new Map<string, FleetAvailabilityRecord[]>();
    for (const day of calendarDays) {
      const iso = format(day, 'yyyy-MM-dd');
      const matching = activeBlocks.filter(
        (b) => b.startDate <= iso && b.endDate >= iso
      );
      if (matching.length > 0) map.set(iso, matching);
    }
    return map;
  }, [calendarDays, activeBlocks]);

  const selectedDayBlocks = useMemo(
    () => activeBlocks.filter((b) => b.startDate <= selectedDateIso && b.endDate >= selectedDateIso),
    [activeBlocks, selectedDateIso]
  );

  const openNewBlock = (dateIso?: string) => {
    setAssetId(activeAssets[0]?.id ?? '');
    const d = dateIso ?? selectedDateIso ?? getTodayIso();
    setStartDate(d);
    setEndDate(d);
    setReason(assetType === 'vehicle' ? 'Maintenance' : 'Leave');
    setNotes('');
    setModalOpen(true);
  };

  const handleSaveBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser.uid) return;
    const asset = activeAssets.find((a) => a.id === assetId);
    if (!asset) {
      showToast({ variant: 'warning', title: `Select a ${assetType}` });
      return;
    }
    setSaving(true);
    try {
      await createAvailabilityBlock(currentUser.uid, {
        assetType,
        assetId: asset.id,
        assetLabel: asset.label,
        ownerVendorId: asset.ownerVendorId,
        parentVendorId: asset.parentVendorId,
        startDate,
        endDate,
        reason,
        notes,
      });
      showToast({
        variant: 'success',
        title: `Marked ${asset.label} unavailable (${startDate} → ${endDate})`,
      });
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to save unavailability block',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCancelBlock = async (blk: FleetAvailabilityRecord) => {
    if (!currentUser.uid) return;
    try {
      await cancelAvailabilityBlock(currentUser.uid, blk);
      showToast({ variant: 'success', title: `Released ${blk.assetLabel}` });
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not cancel block',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  const moduleKey = assetType === 'vehicle' ? 'vehicles' : 'drivers';

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Month Grid */}
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentMonth((m) => subMonths(m, 1))}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <h3 className="font-display text-sm font-semibold text-slate-900 min-w-[140px] text-center">
                {format(currentMonth, 'MMMM yyyy')}
              </h3>
              <button
                type="button"
                onClick={() => setCurrentMonth((m) => addMonths(m, 1))}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <Can module={moduleKey} action="edit">
              <button
                type="button"
                onClick={() => openNewBlock(selectedDateIso)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Mark Unavailable
              </button>
            </Can>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-500 mb-1.5">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {calendarDays.map((day) => {
              const iso = format(day, 'yyyy-MM-dd');
              const inMonth = isSameMonth(day, currentMonth);
              const isSelected = iso === selectedDateIso;
              const dayBlocks = blocksByDay.get(iso) ?? [];

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => setSelectedDateIso(iso)}
                  className={`min-h-[74px] rounded-lg border p-1.5 text-left flex flex-col justify-between transition-colors ${
                    isSelected
                      ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
                      : inMonth
                      ? 'border-slate-200 bg-white hover:bg-slate-50'
                      : 'border-slate-100 bg-slate-50/40 text-slate-400'
                  }`}
                >
                  <span className="text-[11px] font-semibold tabular-nums">
                    {format(day, 'd')}
                  </span>

                  <div className="space-y-0.5 w-full overflow-hidden">
                    {dayBlocks.slice(0, 2).map((b) => (
                      <div
                        key={b.id}
                        className={`truncate rounded px-1 py-0.5 text-[10px] font-medium ${
                          b.reason === 'Maintenance' || b.reason === 'Breakdown'
                            ? 'bg-amber-100 text-amber-900'
                            : b.reason === 'Leave'
                            ? 'bg-blue-100 text-blue-900'
                            : 'bg-rose-100 text-rose-900'
                        }`}
                      >
                        {b.assetLabel.split('(')[0].trim()}
                      </div>
                    ))}
                    {dayBlocks.length > 2 && (
                      <div className="text-[10px] font-medium text-slate-500 px-1">
                        +{dayBlocks.length - 2} more
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Date + Upcoming Blocks */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900 tabular-nums">
                {selectedDateIso}
              </h4>
              <p className="text-xs text-slate-500">
                {selectedDayBlocks.length} unavailable {assetType}(s)
              </p>
            </div>
            <Can module={moduleKey} action="edit">
              <button
                type="button"
                onClick={() => openNewBlock(selectedDateIso)}
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                + Block Date
              </button>
            </Can>
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto">
            {selectedDayBlocks.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">
                Full fleet availability on {selectedDateIso}.
              </p>
            ) : (
              selectedDayBlocks.map((blk) => (
                <div
                  key={blk.id}
                  className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 flex items-start justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">{blk.assetLabel}</p>
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      {blk.reason} • {blk.startDate} → {blk.endDate}
                    </p>
                    {blk.notes && <p className="text-[11px] text-slate-600 mt-0.5">{blk.notes}</p>}
                  </div>
                  <Can module={moduleKey} action="edit">
                    <button
                      type="button"
                      onClick={() => void handleCancelBlock(blk)}
                      title="Cancel unavailability block"
                      className="rounded p-1 text-slate-500 hover:bg-white hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </Can>
                </div>
              ))
            )}
          </div>

          <div className="border-t border-slate-100 pt-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              All Active Blocks ({activeBlocks.length})
            </h4>
            <div className="space-y-1.5 max-h-52 overflow-y-auto">
              {activeBlocks.length === 0 ? (
                <p className="text-xs text-slate-400">No active maintenance or leave blocks.</p>
              ) : (
                activeBlocks.map((blk) => (
                  <div
                    key={blk.id}
                    className="rounded-lg border border-slate-200 px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 truncate">{blk.assetLabel}</p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {blk.reason} • {blk.startDate} → {blk.endDate}
                      </p>
                    </div>
                    <Can module={moduleKey} action="edit">
                      <button
                        type="button"
                        onClick={() => void handleCancelBlock(blk)}
                        className="text-[11px] font-medium text-rose-600 hover:underline shrink-0"
                      >
                        Release
                      </button>
                    </Can>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Mark Unavailable Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                <CalendarOff className="h-4 w-4 text-amber-600" />
                Mark {assetType === 'vehicle' ? 'Vehicle' : 'Driver'} Unavailable
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveBlock} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Select {assetType === 'vehicle' ? 'Cab / Vehicle' : 'Driver'}
                </label>
                <select
                  required
                  value={assetId}
                  onChange={(e) => setAssetId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Choose…</option>
                  {activeAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">End Date</label>
                  <input
                    type="date"
                    required
                    value={endDate}
                    min={startDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value as AvailabilityReason)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {REASON_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional workshop, service, or leave note"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save Block'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
