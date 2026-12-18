import React, { useEffect, useState } from 'react';
import { Bell, Eye, Mail, Save, Smartphone } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  createDefaultUserNotificationPreferences,
  DEFAULT_NOTIFICATION_TEMPLATES,
  getNotificationTemplatesConfig,
  getUserNotificationPreferences,
  renderNotificationTemplate,
  saveNotificationTemplatesConfig,
  saveUserNotificationPreferences,
} from '../../services/notifications.service';
import {
  registerUserPushToken,
  revokeUserPushToken,
} from '../../services/pushNotifications.service';
import {
  NOTIFICATION_EVENT_META,
  type NotificationEmailTemplate,
  type NotificationEventType,
  type UserNotificationPreferences,
} from '../../types/notifications';

const ALL_EVENTS = Object.keys(NOTIFICATION_EVENT_META) as NotificationEventType[];

const SAMPLE_PREVIEW_VARS: Record<string, string> = {
  recipientName: 'Priya Sharma',
  rosterCode: 'ROS-2026-0912-M',
  date: '2026-09-12',
  shiftName: 'Morning 09:00',
  siteName: 'Bengaluru Manyata Campus',
  tripCount: '14',
  tripCode: 'TRP-R04',
  cabRegNo: 'KA01AB4321',
  previousCabRegNo: 'KA05CD8877',
  driverName: 'Ramesh Kumar',
  reason: 'Original cab mechanical breakdown',
  entityLabel: 'KA01AB4321',
  docType: 'Vehicle Insurance',
  expiryDate: '2026-09-25',
  daysLeft: '7',
  rejectReason: 'Policy number illegible on uploaded scan',
  invoiceNumber: 'INV/2026-27/0014',
  partyName: 'Acme FinTech India Pvt Ltd',
  billingMonth: '2026-08',
  amount: '₹2,48,500',
  outstandingAmount: '₹48,500',
  actionUrl: '/dashboard',
};

interface NotificationsSettingsTabProps {
  canEditAdminTemplates: boolean;
}

export const NotificationsSettingsTab: React.FC<NotificationsSettingsTabProps> = ({
  canEditAdminTemplates,
}) => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [savingTemplates, setSavingTemplates] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  const [prefs, setPrefs] = useState<UserNotificationPreferences>(() =>
    createDefaultUserNotificationPreferences(userProfile?.uid || 'anon')
  );
  const [templates, setTemplates] = useState<
    Record<NotificationEventType, NotificationEmailTemplate>
  >(() => ({ ...DEFAULT_NOTIFICATION_TEMPLATES }));
  const [selectedEvent, setSelectedEvent] = useState<NotificationEventType>('ROSTER_PUBLISHED');
  const [pushNotice, setPushNotice] = useState<string>('');

  useEffect(() => {
    const uid = userProfile?.uid;
    if (!uid) return;
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [p, tCfg] = await Promise.all([
          getUserNotificationPreferences(uid!),
          getNotificationTemplatesConfig(),
        ]);
        if (!active) return;
        setPrefs(p);
        setTemplates(tCfg.templates);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [userProfile?.uid]);

  const handleToggleEventChannel = (
    evt: NotificationEventType,
    channel: 'inApp' | 'email',
    checked: boolean
  ) => {
    setPrefs((prev) => ({
      ...prev,
      events: {
        ...prev.events,
        [evt]: {
          ...(prev.events[evt] ?? { inApp: true, email: true }),
          [channel]: checked,
        },
      },
    }));
  };

  const handleSavePreferences = async () => {
    if (!userProfile?.uid) return;
    setSavingPrefs(true);
    try {
      const saved = await saveUserNotificationPreferences(userProfile.uid, {
        digestMode: prefs.digestMode,
        soundEnabled: prefs.soundEnabled,
        pushEnabled: prefs.pushEnabled,
        events: prefs.events,
      });
      setPrefs(saved);
      showToast({ variant: 'success', title: 'Notification preferences saved' });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save preferences',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleTogglePush = async (enable: boolean) => {
    if (!userProfile?.uid) return;
    setPushBusy(true);
    setPushNotice('');
    try {
      if (enable) {
        const res = await registerUserPushToken({
          uid: userProfile.uid,
          userType: 'portal',
          requestPermission: true,
        });
        if (res.permission === 'granted') {
          setPrefs((p) => ({ ...p, pushEnabled: true }));
          if (res.reason) setPushNotice(res.reason);
          showToast({
            variant: 'success',
            title: res.token ? 'Web Push enabled for this browser' : 'Browser permission granted',
            description: res.reason,
          });
        } else {
          setPrefs((p) => ({ ...p, pushEnabled: false }));
          setPushNotice(res.reason || 'Push permission not granted.');
        }
      } else {
        await revokeUserPushToken({ uid: userProfile.uid, userType: 'portal' });
        setPrefs((p) => ({ ...p, pushEnabled: false }));
        showToast({ variant: 'info', title: 'Browser push token deactivated' });
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleSaveTemplates = async () => {
    if (!userProfile?.uid || !canEditAdminTemplates) return;
    setSavingTemplates(true);
    try {
      const saved = await saveNotificationTemplatesConfig(userProfile.uid, templates);
      setTemplates(saved.templates);
      showToast({ variant: 'success', title: 'Email-ready notification templates saved' });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save notification templates',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSavingTemplates(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        Loading notification preferences & templates…
      </div>
    );
  }

  const activeTemplate =
    templates[selectedEvent] ?? DEFAULT_NOTIFICATION_TEMPLATES[selectedEvent];
  const activeMeta = NOTIFICATION_EVENT_META[selectedEvent];
  const previewSubject = renderNotificationTemplate(
    activeTemplate.subjectTemplate,
    SAMPLE_PREVIEW_VARS
  );
  const previewBody = renderNotificationTemplate(
    activeTemplate.bodyTemplate,
    SAMPLE_PREVIEW_VARS
  );

  return (
    <div className="space-y-6">
      {/* Personal Notification Preferences */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-blue-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                My Notification Preferences
              </h2>
              <p className="text-xs text-slate-500">
                Choose which operational, compliance, and billing alerts appear in your in-app bell feed or email digests.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingPrefs}
            onClick={() => void handleSavePreferences()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {savingPrefs ? 'Saving…' : 'Save My Preferences'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
          <div className="rounded-lg border border-slate-200 p-3">
            <label className="block font-semibold text-slate-800 mb-1">Email Digest Mode</label>
            <select
              value={prefs.digestMode}
              onChange={(e) =>
                setPrefs((p) => ({
                  ...p,
                  digestMode:
                    e.target.value === 'DAILY_DIGEST' ? 'DAILY_DIGEST' : 'IMMEDIATE',
                }))
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="IMMEDIATE">Immediate (per event)</option>
              <option value="DAILY_DIGEST">Daily Summary Digest</option>
            </select>
          </div>

          <label className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.soundEnabled}
              onChange={(e) =>
                setPrefs((p) => ({ ...p, soundEnabled: e.target.checked }))
              }
              className="h-4 w-4 rounded border-slate-300"
            />
            <span>
              <strong className="block text-slate-800">Notification Sound</strong>
              <span className="text-[11px] text-slate-500">
                Play gentle ping for urgent unread alerts.
              </span>
            </span>
          </label>

          <div className="rounded-lg border border-slate-200 p-3 flex items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-slate-800 flex items-center gap-1">
                <Smartphone className="h-3.5 w-3.5 text-slate-500" />
                Browser Push (FCM)
              </p>
              <p className="text-[11px] text-slate-500">
                {prefs.pushEnabled ? 'Enabled for this browser' : 'Inactive'}
              </p>
            </div>
            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void handleTogglePush(!prefs.pushEnabled)}
              className={`rounded-lg px-2.5 py-1.5 font-medium border ${
                prefs.pushEnabled
                  ? 'border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100'
                  : 'border-slate-300 text-slate-700 bg-white hover:bg-slate-50'
              }`}
            >
              {pushBusy ? 'Wait…' : prefs.pushEnabled ? 'Disable' : 'Enable'}
            </button>
          </div>
        </div>

        {pushNotice && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {pushNotice}
          </p>
        )}

        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
              <tr>
                <th className="px-4 py-2.5 text-left">Event</th>
                <th className="px-4 py-2.5 text-left">Category</th>
                <th className="px-4 py-2.5 text-center">In-App Bell</th>
                <th className="px-4 py-2.5 text-center">Email-Ready Digest</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ALL_EVENTS.map((evt) => {
                const meta = NOTIFICATION_EVENT_META[evt];
                const row = prefs.events[evt] ?? { inApp: true, email: true };
                return (
                  <tr key={evt} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{meta.label}</div>
                      <div className="text-[11px] text-slate-500">{meta.description}</div>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">
                      {meta.category}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={row.inApp}
                        onChange={(e) =>
                          handleToggleEventChannel(evt, 'inApp', e.target.checked)
                        }
                        className="h-4 w-4 rounded border-slate-300"
                      />
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={row.email}
                        onChange={(e) =>
                          handleToggleEventChannel(evt, 'email', e.target.checked)
                        }
                        className="h-4 w-4 rounded border-slate-300"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Email-Ready Notification Templates (Admin Editable) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-indigo-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Email-Ready Notification Templates
              </h2>
              <p className="text-xs text-slate-500">
                Customize subject and message placeholders used for in-app alerts and future SMTP/email webhook integration (no paid email provider required).
              </p>
            </div>
          </div>
          {canEditAdminTemplates && (
            <button
              type="button"
              disabled={savingTemplates}
              onClick={() => void handleSaveTemplates()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {savingTemplates ? 'Saving…' : 'Save Templates'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 text-xs">
          {/* Event selector */}
          <div className="space-y-1.5">
            {ALL_EVENTS.map((evt) => {
              const meta = NOTIFICATION_EVENT_META[evt];
              const tpl = templates[evt];
              return (
                <button
                  key={evt}
                  type="button"
                  onClick={() => setSelectedEvent(evt)}
                  className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors ${
                    selectedEvent === evt
                      ? 'border-blue-600 bg-blue-50/70 text-blue-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="font-medium truncate">{meta.label}</span>
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                      tpl?.enabled !== false
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {tpl?.enabled !== false ? 'ON' : 'OFF'}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Template Editor & Preview */}
          <div className="lg:col-span-2 space-y-4">
            <div className="rounded-lg border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">{activeMeta.label}</span>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canEditAdminTemplates}
                    checked={activeTemplate.enabled !== false}
                    onChange={(e) =>
                      setTemplates((prev) => ({
                        ...prev,
                        [selectedEvent]: {
                          ...activeTemplate,
                          enabled: e.target.checked,
                        },
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span className="text-slate-700 font-medium">Event Enabled</span>
                </label>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Subject / Notification Title Template
                </label>
                <input
                  type="text"
                  disabled={!canEditAdminTemplates}
                  value={activeTemplate.subjectTemplate}
                  onChange={(e) =>
                    setTemplates((prev) => ({
                      ...prev,
                      [selectedEvent]: {
                        ...activeTemplate,
                        subjectTemplate: e.target.value,
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Body Template
                </label>
                <textarea
                  rows={4}
                  disabled={!canEditAdminTemplates}
                  value={activeTemplate.bodyTemplate}
                  onChange={(e) =>
                    setTemplates((prev) => ({
                      ...prev,
                      [selectedEvent]: {
                        ...activeTemplate,
                        bodyTemplate: e.target.value,
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">
                  Placeholders:
                </span>
                {activeMeta.placeholders.map((ph) => (
                  <code
                    key={ph}
                    className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700"
                  >
                    {`{{${ph}}}`}
                  </code>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-900">
                <Eye className="h-3.5 w-3.5" />
                Live Rendered Preview
              </div>
              <p className="font-semibold text-slate-900">Subject: {previewSubject}</p>
              <pre className="whitespace-pre-wrap font-sans text-xs text-slate-700 leading-relaxed">
                {previewBody}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
