import React from 'react';
import { ExternalLink, MessageSquare, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { UserRecord } from '../../types/auth';
import type { MessageRecord } from '../../types/messaging';
import type { TripRecord } from '../../types/roster';
import { SendQueuePanel } from './SendQueuePanel';

interface SendQueueModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  messages: MessageRecord[];
  currentUser: UserRecord;
  tripsForCoverage?: TripRecord[];
  countryCode?: string;
  loading?: boolean;
  onMessagesChange: (updater: (prev: MessageRecord[]) => MessageRecord[]) => void;
}

export const SendQueueModal: React.FC<SendQueueModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  messages,
  currentUser,
  tripsForCoverage = [],
  countryCode = '+91',
  loading = false,
  onMessagesChange,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-slate-900">
              <MessageSquare className="h-4 w-4 text-emerald-600 shrink-0" />
              <h2 className="text-base font-bold truncate">{title}</h2>
            </div>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500 truncate">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/messaging"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Open Messaging Centre
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Close messaging queue"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto p-5">
          {loading ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              Preparing tracking links &amp; personalized messages...
            </div>
          ) : (
            <SendQueuePanel
              messages={messages}
              currentUser={currentUser}
              tripsForCoverage={tripsForCoverage}
              countryCode={countryCode}
              onMessagesChange={onMessagesChange}
              title="Ready to Send (Zero-Cost Channels)"
            />
          )}
        </div>
      </div>
    </div>
  );
};
