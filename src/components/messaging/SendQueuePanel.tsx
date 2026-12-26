import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Edit3,
  Mail,
  MessageCircle,
  MessageSquare,
  Pause,
  Play,
  Share2,
  SkipForward,
  UserX,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import {
  buildWhatsAppUrls,
  formatPhoneForUi,
  recordRosterMessagingAudit,
  sendMessage,
  updateMessageRecordStatus,
  validatePhoneForMessaging,
  buildRosterCoverageReports,
} from '../../services/messaging.service';
import type { UserRecord } from '../../types/auth';
import type {
  MessageChannel,
  MessageRecord,
  MessageStatus,
} from '../../types/messaging';
import type { TripRecord } from '../../types/roster';

interface SendQueuePanelProps {
  messages: MessageRecord[];
  currentUser: UserRecord;
  tripsForCoverage?: TripRecord[];
  countryCode?: string;
  onMessagesChange?: (updater: (prev: MessageRecord[]) => MessageRecord[]) => void;
  title?: string;
  compact?: boolean;
}

export const SendQueuePanel: React.FC<SendQueuePanelProps> = ({
  messages,
  currentUser,
  tripsForCoverage = [],
  countryCode = '+91',
  onMessagesChange,
  title = 'Fast Send Queue',
  compact = false,
}) => {
  const { showToast } = useToast();
  const isVendorScoped = currentUser.orgType === 'vendor' || currentUser.orgType === 'subvendor';

  const [roleFilter, setRoleFilter] = useState<'ALL' | 'DRIVER' | 'EMPLOYEE'>(
    isVendorScoped ? 'DRIVER' : 'ALL'
  );
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'SENT' | 'INVALID'>('ALL');
  const [preferredChannel, setPreferredChannel] = useState<MessageChannel>('whatsapp');
  const [autoMarkSentOnNext, setAutoMarkSentOnNext] = useState(true);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [queuePos, setQueuePos] = useState(0);
  const [queuePaused, setQueuePaused] = useState(false);

  const [editingPhoneId, setEditingPhoneId] = useState<string | null>(null);
  const [editingPhoneVal, setEditingPhoneVal] = useState('');
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [editingTextVal, setEditingTextVal] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const visibleMessages = useMemo(() => {
    return messages.filter((m) => {
      if (isVendorScoped && m.recipientType !== 'DRIVER') return false;
      if (roleFilter !== 'ALL' && m.recipientType !== roleFilter) return false;
      if (statusFilter === 'PENDING' && m.status !== 'Prepared' && m.status !== 'Opened') return false;
      if (statusFilter === 'SENT' && m.status !== 'Sent') return false;
      if (statusFilter === 'INVALID' && m.phoneValid) return false;
      return true;
    });
  }, [messages, isVendorScoped, roleFilter, statusFilter]);

  const selectableIds = useMemo(
    () =>
      visibleMessages
        .filter((m) => m.status !== 'Skipped')
        .map((m) => m.id),
    [visibleMessages]
  );

  const selectedList = useMemo(
    () => visibleMessages.filter((m) => selectedIds.has(m.id)),
    [visibleMessages, selectedIds]
  );

  const activeQueueMessage = useMemo(() => {
    if (queueIds.length === 0 || queuePos >= queueIds.length) return null;
    return messages.find((m) => m.id === queueIds[queuePos]) ?? null;
  }, [queueIds, queuePos, messages]);

  const patchLocalMessage = (id: string, patch: Partial<MessageRecord>) => {
    onMessagesChange?.((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    const validIds = visibleMessages
      .filter((m) => m.status !== 'Skipped' && (preferredChannel === 'email' ? Boolean(m.email) : m.phoneValid))
      .map((m) => m.id);
    if (validIds.every((id) => selectedIds.has(id)) && validIds.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(validIds));
    }
  };

  const launchChannelForRecord = async (
    msg: MessageRecord,
    channel: MessageChannel,
    markStatus: 'Opened' | 'Sent' = 'Opened'
  ): Promise<boolean> => {
    const result = await sendMessage(channel, msg.phone, msg.finalText, {
      countryCode,
      email: msg.email,
      subject: `FleetOps Cab Details (${msg.date} ${msg.routeCode || ''})`.trim(),
      title: `Trip ${msg.routeCode || msg.tripId}`,
    });

    if (!result.ok) {
      showToast({
        title: `Could not open ${channel}`,
        description: result.error || 'Check recipient contact details.',
        variant: 'error',
      });
      return false;
    }

    if (result.truncated) {
      showToast({
        title: 'Long WhatsApp message split into 2 parts',
        description: 'Part 1 opened; use Part 2 button if any stops were split.',
        variant: 'info',
      });
    }

    const nextStatus: MessageStatus =
      channel === 'copy' ? msg.status : markStatus;
    const nowIso = new Date().toISOString();
    patchLocalMessage(msg.id, {
      status: nextStatus,
      channel,
      ...(nextStatus === 'Opened' ? { openedAt: nowIso } : {}),
      ...(nextStatus === 'Sent'
        ? {
            sentAt: nowIso,
            sentBy: currentUser.uid ?? currentUser.email,
            sentByName: currentUser.name || currentUser.email,
          }
        : {}),
    });

    if (nextStatus !== msg.status || channel !== msg.channel) {
      void updateMessageRecordStatus({
        currentUser,
        messageId: msg.id,
        status: nextStatus,
        channel,
      }).catch(() => undefined);
    }

    if (channel === 'copy') {
      showToast({ title: `Copied message for ${msg.recipientName}`, variant: 'success' });
    }
    return true;
  };

  const handleStartSending = async () => {
    const candidates =
      selectedList.length > 0
        ? selectedList.filter((m) => m.status !== 'Skipped')
        : visibleMessages.filter((m) => m.status === 'Prepared' && m.phoneValid);

    if (candidates.length === 0) {
      showToast({
        title: 'No valid recipients selected',
        description: 'Select at least one recipient with a valid phone number or email.',
        variant: 'warning',
      });
      return;
    }

    const ids = candidates.map((c) => c.id);
    setQueueIds(ids);
    setQueuePos(0);
    setQueuePaused(false);
    await launchChannelForRecord(candidates[0], preferredChannel, 'Opened');
  };

  const handleQueueNext = async () => {
    if (!activeQueueMessage) return;

    if (autoMarkSentOnNext && activeQueueMessage.status !== 'Sent') {
      const nowIso = new Date().toISOString();
      patchLocalMessage(activeQueueMessage.id, {
        status: 'Sent',
        sentAt: nowIso,
        sentBy: currentUser.uid ?? currentUser.email,
        sentByName: currentUser.name || currentUser.email,
      });
      await updateMessageRecordStatus({
        currentUser,
        messageId: activeQueueMessage.id,
        status: 'Sent',
        channel: preferredChannel,
      }).catch(() => undefined);
    }

    const nextIdx = queuePos + 1;
    if (nextIdx >= queueIds.length) {
      // Queue finished — log roster audit if applicable
      const rosterIds = Array.from(
        new Set(messages.map((m) => m.rosterId).filter((r): r is string => Boolean(r)))
      );
      if (rosterIds.length > 0 && tripsForCoverage.length > 0) {
        const covList = buildRosterCoverageReports(messages, tripsForCoverage);
        for (const cov of covList) {
          if (rosterIds.includes(cov.rosterId)) {
            void recordRosterMessagingAudit({
              actorUid: currentUser.uid ?? currentUser.email,
              coverage: cov,
            }).catch(() => undefined);
          }
        }
      }
      setQueueIds([]);
      setQueuePos(0);
      showToast({
        title: `Completed send queue (${queueIds.length} recipient${queueIds.length === 1 ? '' : 's'})`,
        variant: 'success',
      });
      return;
    }

    setQueuePos(nextIdx);
    const nextMsg = messages.find((m) => m.id === queueIds[nextIdx]);
    if (nextMsg && !queuePaused) {
      await launchChannelForRecord(nextMsg, preferredChannel, 'Opened');
    }
  };

  const handleQueueSkip = async () => {
    if (!activeQueueMessage) return;
    patchLocalMessage(activeQueueMessage.id, {
      status: 'Skipped',
      skipReason: 'Skipped by supervisor in queue',
    });
    void updateMessageRecordStatus({
      currentUser,
      messageId: activeQueueMessage.id,
      status: 'Skipped',
      skipReason: 'Skipped by supervisor in queue',
    }).catch(() => undefined);

    const nextIdx = queuePos + 1;
    if (nextIdx >= queueIds.length) {
      setQueueIds([]);
      setQueuePos(0);
      return;
    }
    setQueuePos(nextIdx);
    const nextMsg = messages.find((m) => m.id === queueIds[nextIdx]);
    if (nextMsg && !queuePaused) {
      await launchChannelForRecord(nextMsg, preferredChannel, 'Opened');
    }
  };

  const handleSaveFixedPhone = async (msg: MessageRecord) => {
    const check = validatePhoneForMessaging(editingPhoneVal, countryCode);
    patchLocalMessage(msg.id, {
      phone: check.valid ? check.display : editingPhoneVal.trim(),
      phoneValid: check.valid,
      phoneError: check.error,
    });
    await updateMessageRecordStatus({
      currentUser,
      messageId: msg.id,
      status: msg.status,
      phone: editingPhoneVal,
    }).catch(() => undefined);
    setEditingPhoneId(null);
    if (!check.valid) {
      showToast({
        title: 'Number updated, still needs valid 10-digit mobile',
        description: check.error ?? undefined,
        variant: 'warning',
      });
    } else {
      showToast({ title: 'Phone number fixed for sending', variant: 'success' });
    }
  };

  const handleSaveEditedText = async (msg: MessageRecord) => {
    const cleaned = editingTextVal.trim();
    if (!cleaned) return;
    patchLocalMessage(msg.id, { finalText: cleaned });
    await updateMessageRecordStatus({
      currentUser,
      messageId: msg.id,
      status: msg.status,
      finalText: cleaned,
    }).catch(() => undefined);
    setEditingTextId(null);
  };

  const stats = useMemo(() => {
    let sent = 0;
    let opened = 0;
    let pending = 0;
    let invalid = 0;
    let skipped = 0;
    for (const m of visibleMessages) {
      if (m.status === 'Sent') sent++;
      else if (m.status === 'Opened') opened++;
      else if (m.status === 'Skipped') skipped++;
      else pending++;
      if (!m.phoneValid && m.status !== 'Skipped') invalid++;
    }
    return { sent, opened, pending, invalid, skipped, total: visibleMessages.length };
  }, [visibleMessages]);

  const activeWhatsAppSplit = useMemo(() => {
    if (!activeQueueMessage || preferredChannel !== 'whatsapp') return null;
    const check = validatePhoneForMessaging(activeQueueMessage.phone, countryCode);
    if (!check.valid) return null;
    const built = buildWhatsAppUrls(check.waDigits, activeQueueMessage.finalText);
    return built.truncated ? built.parts : null;
  }, [activeQueueMessage, preferredChannel, countryCode]);

  return (
    <div className="space-y-4">
      {/* Toolbar & Batch Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {stats.total} total · {stats.sent} Sent · {stats.opened} Opened · {stats.pending} Prepared
              {stats.invalid > 0 ? ` · ${stats.invalid} Invalid Phone` : ''}
              {stats.skipped > 0 ? ` · ${stats.skipped} Skipped` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              {(['whatsapp', 'sms', 'email'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setPreferredChannel(ch)}
                  className={`px-2.5 py-1 rounded-md font-medium capitalize transition ${
                    preferredChannel === ch
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {ch === 'whatsapp' ? 'WhatsApp' : ch.toUpperCase()}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleSelectAll}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {selectableIds.length > 0 && selectedIds.size >= selectableIds.length
                ? 'Clear Selection'
                : 'Select All Valid'}
            </button>

            <button
              type="button"
              onClick={() => void handleStartSending()}
              disabled={visibleMessages.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              START SENDING ({selectedList.length > 0 ? selectedList.length : stats.pending})
            </button>
          </div>
        </div>

        {/* Filters Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {!isVendorScoped && (
              <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden">
                {(['ALL', 'DRIVER', 'EMPLOYEE'] as const).map((rf) => (
                  <button
                    key={rf}
                    type="button"
                    onClick={() => setRoleFilter(rf)}
                    className={`px-2.5 py-1 font-medium ${
                      roleFilter === rf
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {rf === 'ALL' ? 'All Roles' : rf === 'DRIVER' ? 'Drivers' : 'Employees'}
                  </button>
                ))}
              </div>
            )}

            <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden">
              {(['ALL', 'PENDING', 'SENT', 'INVALID'] as const).map((sf) => (
                <button
                  key={sf}
                  type="button"
                  onClick={() => setStatusFilter(sf)}
                  className={`px-2.5 py-1 font-medium ${
                    statusFilter === sf
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {sf === 'ALL'
                    ? 'All'
                    : sf === 'PENDING'
                    ? 'Pending'
                    : sf === 'SENT'
                    ? 'Sent'
                    : `Invalid (${stats.invalid})`}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center gap-2 cursor-pointer text-slate-600">
            <input
              type="checkbox"
              checked={autoMarkSentOnNext}
              onChange={(e) => setAutoMarkSentOnNext(e.target.checked)}
              className="rounded border-slate-300 text-slate-900"
            />
            Auto-mark Sent when clicking NEXT
          </label>
        </div>
      </div>

      {/* Active Sequential Stepper */}
      {activeQueueMessage && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-emerald-800 tabular-nums">
                Sending Queue · {queuePos + 1} of {queueIds.length}
                {queuePaused ? ' (Paused)' : ''}
              </div>
              <div className="text-base font-bold text-slate-900 mt-0.5">
                {activeQueueMessage.recipientName}{' '}
                <span className="text-xs font-normal text-slate-600 font-mono">
                  · {activeQueueMessage.recipientType} ·{' '}
                  {formatPhoneForUi(activeQueueMessage.phone, currentUser)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setQueuePaused((p) => !p)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {queuePaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {queuePaused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={() => void handleQueueSkip()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <SkipForward className="h-3.5 w-3.5" />
                Skip
              </button>
              <button
                type="button"
                onClick={() => void launchChannelForRecord(activeQueueMessage, preferredChannel, 'Opened')}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Re-open
              </button>
              <button
                type="button"
                onClick={() => void handleQueueNext()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
              >
                {queuePos + 1 >= queueIds.length ? 'FINISH QUEUE' : 'NEXT'}
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="h-2 w-full rounded-full bg-emerald-200 overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all"
              style={{ width: `${Math.round(((queuePos + 1) / queueIds.length) * 100)}%` }}
            />
          </div>

          <div className="rounded-lg border border-emerald-200 bg-white p-3 text-xs text-slate-700 whitespace-pre-wrap">
            {activeQueueMessage.finalText}
          </div>

          {activeWhatsAppSplit && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-amber-800">
                Long message split for WhatsApp URL limit:
              </span>
              {activeWhatsAppSplit.map((url, idx) => (
                <a
                  key={idx}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2.5 py-1 font-medium text-emerald-800 hover:bg-emerald-50"
                >
                  Open Part {idx + 1}
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Recipient Rows */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {visibleMessages.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No prepared messages match the current filters.
          </div>
        ) : (
          <div className={`divide-y divide-slate-100 ${compact ? 'max-h-[420px] overflow-y-auto' : ''}`}>
            {visibleMessages.map((msg) => {
              const isSelected = selectedIds.has(msg.id);
              const isExpanded = expandedIds.has(msg.id);
              const phoneShown = formatPhoneForUi(msg.phone, currentUser);
              const invalidPhone = !msg.phoneValid && msg.status !== 'Skipped';

              return (
                <div
                  key={msg.id}
                  className={`p-3.5 transition ${
                    invalidPhone
                      ? 'bg-rose-50/50'
                      : msg.status === 'Sent'
                      ? 'bg-emerald-50/20'
                      : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        disabled={msg.status === 'Skipped'}
                        checked={isSelected}
                        onChange={() => toggleSelect(msg.id)}
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-slate-900">
                            {msg.recipientName}
                          </span>
                          <span className="text-xs text-slate-500">
                            · {msg.recipientType === 'DRIVER' ? 'Driver' : 'Employee'} ·{' '}
                            {msg.routeCode || msg.tripId}
                            {msg.plannedTime ? ` @ ${msg.plannedTime}` : ''}
                          </span>
                          <span
                            className={`text-xs font-semibold ${
                              msg.status === 'Sent'
                                ? 'text-emerald-700'
                                : msg.status === 'Opened'
                                ? 'text-amber-700'
                                : msg.status === 'Skipped'
                                ? 'text-slate-400'
                                : 'text-slate-600'
                            }`}
                          >
                            · {msg.status}
                          </span>
                          {(msg.language === 'hi' || msg.language === 'hi_devanagari') && (
                            <span className="text-[11px] font-medium text-teal-700">
                              {msg.language === 'hi_devanagari' ? '· हिन्दी' : '· Hindi (Roman)'}
                            </span>
                          )}
                        </div>

                        {/* Phone display or inline fix */}
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                          {editingPhoneId === msg.id ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="tel"
                                value={editingPhoneVal}
                                onChange={(e) => setEditingPhoneVal(e.target.value)}
                                placeholder="10-digit mobile"
                                className="rounded border border-slate-300 px-2 py-1 text-xs font-mono"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveFixedPhone(msg)}
                                className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingPhoneId(null)}
                                className="rounded border border-slate-200 px-2 py-1 text-xs text-slate-600"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              <span
                                className={`font-mono ${
                                  invalidPhone ? 'text-rose-700 font-semibold' : 'text-slate-600'
                                }`}
                              >
                                {phoneShown}
                              </span>
                              {invalidPhone && (
                                <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                                  <AlertCircle className="h-3.5 w-3.5" />
                                  {msg.phoneError || 'Invalid phone'}
                                  {!isVendorScoped || msg.recipientType === 'DRIVER' ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingPhoneId(msg.id);
                                        setEditingPhoneVal(msg.phone || '');
                                      }}
                                      className="underline ml-1 hover:text-rose-900"
                                    >
                                      Fix
                                    </button>
                                  ) : null}
                                </span>
                              )}
                              {msg.status === 'Skipped' && (
                                <span className="inline-flex items-center gap-1 text-slate-500">
                                  <UserX className="h-3.5 w-3.5" />
                                  {msg.skipReason || 'Opted out'}
                                </span>
                              )}
                            </>
                          )}
                        </div>

                        {/* Preview */}
                        {editingTextId === msg.id ? (
                          <div className="mt-2 space-y-2">
                            <textarea
                              rows={3}
                              value={editingTextVal}
                              onChange={(e) => setEditingTextVal(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleSaveEditedText(msg)}
                                className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white"
                              >
                                Save Message
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingTextId(null)}
                                className="rounded border border-slate-200 px-2.5 py-1 text-xs text-slate-600"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-1.5">
                            <p
                              className={`text-xs text-slate-600 ${
                                isExpanded ? 'whitespace-pre-wrap' : 'line-clamp-2'
                              }`}
                            >
                              {msg.finalText}
                            </p>
                            <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-500">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(msg.id)) next.delete(msg.id);
                                    else next.add(msg.id);
                                    return next;
                                  })
                                }
                                className="hover:text-slate-900 underline"
                              >
                                {isExpanded ? 'Collapse' : 'Read full message'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTextId(msg.id);
                                  setEditingTextVal(msg.finalText);
                                }}
                                className="inline-flex items-center gap-1 hover:text-slate-900"
                              >
                                <Edit3 className="h-3 w-3" />
                                Edit text
                              </button>
                              <span className="tabular-nums">{msg.finalText.length} chars</span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Per-row Quick Channels */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={!msg.phoneValid || msg.status === 'Skipped'}
                        onClick={() => void launchChannelForRecord(msg, 'whatsapp', 'Opened')}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
                        title="Open WhatsApp click-to-chat"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        WA
                      </button>
                      <button
                        type="button"
                        disabled={!msg.phoneValid || msg.status === 'Skipped'}
                        onClick={() => void launchChannelForRecord(msg, 'sms', 'Opened')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        title="Open SMS app"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        SMS
                      </button>
                      {msg.email && (
                        <button
                          type="button"
                          disabled={msg.status === 'Skipped'}
                          onClick={() => void launchChannelForRecord(msg, 'email', 'Opened')}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          title={`Email ${msg.email}`}
                        >
                          <Mail className="h-3.5 w-3.5" />
                          Email
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void launchChannelForRecord(msg, 'copy', msg.status === 'Sent' ? 'Sent' : 'Opened')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        title="Copy message"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void launchChannelForRecord(msg, 'share', 'Opened')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        title="Share via installed app"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                      {msg.status !== 'Sent' && msg.status !== 'Skipped' ? (
                        <button
                          type="button"
                          onClick={() => {
                            const nowIso = new Date().toISOString();
                            patchLocalMessage(msg.id, {
                              status: 'Sent',
                              sentAt: nowIso,
                              sentBy: currentUser.uid ?? currentUser.email,
                              sentByName: currentUser.name || currentUser.email,
                            });
                            void updateMessageRecordStatus({
                              currentUser,
                              messageId: msg.id,
                              status: 'Sent',
                            }).catch(() => undefined);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                          title="Mark as Sent"
                        >
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Sent
                        </button>
                      ) : msg.status === 'Sent' ? (
                        <span className="inline-flex items-center gap-1 px-2 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Done
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
