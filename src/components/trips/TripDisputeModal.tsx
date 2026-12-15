import React, { useState } from 'react';
import { Flag, MessageSquare, Send, X } from 'lucide-react';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { flagOrUpdateDispute } from '../../services/trips.service';
import type { UserRecord } from '../../types/auth';
import type { TripDisputeStatus, TripRecord } from '../../types/roster';

interface TripDisputeModalProps {
  trip: TripRecord;
  currentUser: UserRecord;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void> | void;
}

export const TripDisputeModal: React.FC<TripDisputeModalProps> = ({
  trip,
  currentUser,
  onClose,
  onSaved,
}) => {
  const [disputeStatus, setDisputeStatus] = useState<TripDisputeStatus>(
    trip.disputeStatus && trip.disputeStatus !== 'None' ? trip.disputeStatus : 'Open'
  );
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await flagOrUpdateDispute({
        currentUser,
        trip,
        disputeStatus,
        comment,
      });
      await onSaved(`Dispute updated (${disputeStatus}).`);
      onClose();
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Flag className="w-4 h-4 text-rose-600" />
              Trip Dispute — {trip.routeCode ?? trip.routeId}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {trip.date} · Current Status: {trip.disputeStatus ?? 'None'}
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

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="space-y-2 max-h-60 overflow-y-auto border border-slate-200 rounded-lg p-3 bg-slate-50">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5" />
              Dispute Thread ({trip.disputeComments?.length ?? 0})
            </div>
            {!trip.disputeComments || trip.disputeComments.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No comments posted yet. Add a note below to raise a dispute across client, vendor,
                and sub-vendor.
              </p>
            ) : (
              trip.disputeComments.map((c) => (
                <div
                  key={c.id}
                  className="bg-white border border-slate-200 rounded-lg p-2.5 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {c.authorName}{' '}
                      <span className="text-[11px] font-normal uppercase text-slate-500">
                        ({c.orgType})
                      </span>
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                      {c.createdAt.replace('T', ' ').slice(0, 16)}
                    </span>
                  </div>
                  <p className="text-slate-700">{c.message}</p>
                </div>
              ))
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Dispute Status
            </label>
            <select
              value={disputeStatus}
              onChange={(e) => setDisputeStatus(e.target.value as TripDisputeStatus)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="Open">Open</option>
              <option value="Under Review">Under Review</option>
              <option value="Resolved">Resolved</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Comment / Explanation *
            </label>
            <textarea
              rows={3}
              required
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Describe billing discrepancy, missed pickup, toll dispute, or resolution..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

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
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {saving ? 'Posting...' : 'Post Comment & Update'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
