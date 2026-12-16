import React, { useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { completeTaxiTripManual } from '../../services/taxi.service';
import type { UserRecord } from '../../types/auth';
import type { TripRecord } from '../../types/roster';

interface CompleteTaxiTripModalProps {
  trip: TripRecord | null;
  currentUser: UserRecord;
  onClose: () => void;
  onCompleted: () => Promise<void> | void;
}

export const CompleteTaxiTripModal: React.FC<CompleteTaxiTripModalProps> = ({
  trip,
  currentUser,
  onClose,
  onCompleted,
}) => {
  const [actualKm, setActualKm] = useState<string>(() =>
    String(trip?.actualKm ?? trip?.totalKm ?? 15)
  );
  const [actualStartTime, setActualStartTime] = useState<string>(
    trip?.actualStartTime || trip?.shiftTime || '08:00'
  );
  const [actualEndTime, setActualEndTime] = useState<string>(
    trip?.actualEndTime || '09:00'
  );
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!trip) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await completeTaxiTripManual({
        currentUser,
        trip,
        actualKm: Number(actualKm),
        actualStartTime,
        actualEndTime,
        remarks,
      });
      await onCompleted();
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Complete Taxi Trip — {trip.routeCode || trip.routeId}
            </h2>
            <p className="text-xs text-slate-500">
              GPS Exempt · Taxi {trip.taxiDetails?.cabRegNo || trip.vehicleRegNo}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            External taxi trips are exempt from driver GPS tracking. Enter actual km and pickup/drop
            times to close this trip for client billing.
          </div>

          <label className="block text-xs font-medium text-slate-700">
            Actual Distance Covered (km) *
            <input
              type="number"
              min={0.5}
              step="0.1"
              required
              value={actualKm}
              onChange={(e) => setActualKm(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Actual Start Time *
              <input
                type="time"
                required
                value={actualStartTime}
                onChange={(e) => setActualStartTime(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Actual Drop / End Time *
              <input
                type="time"
                required
                value={actualEndTime}
                onChange={(e) => setActualEndTime(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </label>
          </div>

          <label className="block text-xs font-medium text-slate-700">
            Completion Remarks (Optional)
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="All employees dropped safely by replacement taxi"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {saving ? 'Completing...' : 'Mark Completed'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
