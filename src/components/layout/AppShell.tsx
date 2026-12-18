import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  Building2,
  CalendarClock,
  Car,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  FileBarChart2,
  GitBranch,
  History,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  MonitorDot,
  Navigation,
  Route as RouteIcon,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { NAV_ITEMS, type NavItem } from '../../config/navigation';
import { ROLE_META } from '../../config/permissions';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  hasDailyCheckRunToday,
  runDailyComplianceCheck,
} from '../../services/compliance.service';
import {
  markAllNotificationsRead,
  markNotificationRead,
  subscribeUserNotifications,
} from '../../services/notifications.service';
import type { AppModule, NotificationRecord } from '../../types/auth';
import { NOTIFICATION_EVENT_META, type NotificationEventType } from '../../types/notifications';
import { SupervisorAlertHost } from '../controlDesk/SupervisorAlertHost';

const MODULE_ICONS: Record<AppModule, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  clients: Building2,
  sitesZones: MapPin,
  vendors: Truck,
  subVendors: GitBranch,
  rateCards: CreditCard,
  vehicles: Car,
  drivers: UserCheck,
  guards: Shield,
  compliance: ShieldCheck,
  employees: Users,
  roster: CalendarClock,
  trips: RouteIcon,
  controlDesk: MonitorDot,
  taxi: Car,
  messaging: MessageSquare,
  billing: ClipboardCheck,
  reports: FileBarChart2,
  users: Users,
  settings: Settings,
};

const GROUPS: NavItem['group'][] = [
  'Operations',
  'Network & Fleet',
  'Finance & Analytics',
  'Administration',
];

export const AppShell: React.FC = () => {
  const { userProfile, signOutUser } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all');
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [loadingNotifs, setLoadingNotifs] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const isAdminViewer =
    userProfile?.role === 'SUPER_ADMIN' || userProfile?.role === 'ADMIN';

  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (!userProfile) return false;
    if (item.path === '/audit-logs') return isAdminViewer;
    if (userProfile.role === 'SUPER_ADMIN') return true;
    return Boolean(userProfile.permissions?.[item.module]?.view);
  });

  const activeNav = NAV_ITEMS.find((item) =>
    item.path === '/' ? location.pathname === '/' : location.pathname.startsWith(item.path)
  );

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const currentUid = userProfile?.uid;
    if (!currentUid) return;

    const canCheckCompliance =
      userProfile.role === 'SUPER_ADMIN' ||
      Boolean(userProfile.permissions?.compliance?.view);

    if (canCheckCompliance && !hasDailyCheckRunToday(currentUid)) {
      void runDailyComplianceCheck(userProfile).catch(() => undefined);
    }

    setLoadingNotifs(true);
    const unsub = subscribeUserNotifications(
      currentUid,
      (items) => {
        setNotifications(items);
        setLoadingNotifs(false);
      },
      () => {
        setLoadingNotifs(false);
      }
    );

    return () => {
      unsub();
    };
  }, [userProfile]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const unreadNotifications = notifications.filter((n) => !n.read);
  const unreadCount = unreadNotifications.length;
  const displayedNotifications =
    notifFilter === 'unread' ? unreadNotifications : notifications;

  const handleMarkRead = async (notif: NotificationRecord) => {
    if (!userProfile?.uid || notif.read) return;
    try {
      await markNotificationRead(userProfile.uid, notif.id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n))
      );
    } catch {
      showToast({
        variant: 'error',
        title: 'Could not update notification',
      });
    }
  };

  const handleMarkAllRead = async () => {
    if (!userProfile?.uid || unreadNotifications.length === 0) return;
    try {
      const ids = unreadNotifications.map((n) => n.id);
      await markAllNotificationsRead(userProfile.uid, ids);
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch {
      showToast({
        variant: 'error',
        title: 'Could not mark notifications read',
      });
    }
  };

  const handleOpenNotification = async (notif: NotificationRecord) => {
    if (!notif.read) {
      await handleMarkRead(notif);
    }
    setNotifOpen(false);
    if (notif.link && notif.link.startsWith('/')) {
      navigate(notif.link);
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    navigate('/login', { replace: true });
  };

  const initials =
    userProfile?.name
      ?.split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || 'FO';

  const renderNavContent = (isMobile = false) => (
    <div className="flex h-full flex-col bg-slate-950 text-slate-200">
      {/* Brand header */}
      <div className="flex h-16 items-center justify-between border-b border-slate-800/80 px-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white font-display font-bold text-sm">
            FO
          </div>
          {(!collapsed || isMobile) && (
            <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap truncate">
              FleetOps
            </span>
          )}
        </div>
        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        )}
      </div>

      {/* Navigation items grouped by domain */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
        {GROUPS.map((group) => {
          const items = visibleNavItems.filter((item) => item.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group}>
              {(!collapsed || isMobile) && (
                <p className="px-2.5 pb-1.5 text-xs font-medium text-slate-500">
                  {group}
                </p>
              )}
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon =
                    item.path === '/tracking'
                      ? Navigation
                      : item.path === '/audit-logs'
                      ? History
                      : MODULE_ICONS[item.module];
                  return (
                    <li key={item.path}>
                      <NavLink
                        to={item.path}
                        end={item.path === '/'}
                        title={collapsed && !isMobile ? item.label : undefined}
                        className={({ isActive }) =>
                          `flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                            isActive
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                          } ${collapsed && !isMobile ? 'justify-center px-2' : ''}`
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {(!collapsed || isMobile) && (
                          <span className="truncate">{item.label}</span>
                        )}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* Bottom org & role summary */}
      {(!collapsed || isMobile) && userProfile && (
        <div className="border-t border-slate-800/80 px-4 py-3 text-xs text-slate-400">
          <p className="font-medium text-slate-200 truncate">{userProfile.orgName}</p>
          <p className="mt-0.5 truncate text-slate-400">
            {ROLE_META[userProfile.role]?.label ?? userProfile.role}
          </p>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 border-r border-slate-200 transition-all duration-150 ${
          collapsed ? 'w-16' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-screen">{renderNavContent(false)}</div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-50 w-64 max-w-[80vw] h-full shadow-xl">
            {renderNavContent(true)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <span className="truncate font-medium text-slate-900">
                  {activeNav?.label ?? 'FleetOps'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="hidden sm:inline truncate">
                  {userProfile?.orgName || 'FleetOps Platform'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Organisation tag as clean unboxed text on larger viewports */}
            <div className="hidden md:flex items-center gap-2 border-r border-slate-200 pr-3 text-xs text-slate-500">
              <Building2 className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-medium text-slate-700 max-w-[180px] truncate">
                {userProfile?.orgName}
              </span>
            </div>

            {/* Notification Bell */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-semibold text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-96 max-w-[92vw] rounded-xl border border-slate-200 bg-white shadow-xl z-50">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                    <div>
                      <span className="text-sm font-semibold text-slate-900">Notifications</span>
                      <span className="ml-2 text-xs text-slate-500 tabular-nums">
                        {unreadCount} unread
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAllRead()}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-blue-600 hover:bg-blue-50"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          Mark all read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          navigate('/settings?tab=notifications');
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title="Notification preferences"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex border-b border-slate-100 px-4 text-xs">
                    <button
                      type="button"
                      onClick={() => setNotifFilter('all')}
                      className={`border-b-2 px-2 py-2 font-medium transition-colors ${
                        notifFilter === 'all'
                          ? 'border-blue-600 text-blue-600'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      All ({notifications.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setNotifFilter('unread')}
                      className={`ml-3 border-b-2 px-2 py-2 font-medium transition-colors ${
                        notifFilter === 'unread'
                          ? 'border-blue-600 text-blue-600'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Unread ({unreadCount})
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {loadingNotifs ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        Loading notifications…
                      </div>
                    ) : displayedNotifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        {notifFilter === 'unread'
                          ? 'You are all caught up.'
                          : 'No notifications yet.'}
                      </div>
                    ) : (
                      displayedNotifications.map((n) => {
                        const meta =
                          NOTIFICATION_EVENT_META[
                            (n.eventType || n.type) as NotificationEventType
                          ];
                        return (
                          <div
                            key={n.id}
                            className={`flex items-start justify-between gap-2 px-4 py-3 text-xs transition-colors ${
                              n.read ? 'bg-white text-slate-600' : 'bg-blue-50/40 text-slate-900'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => void handleOpenNotification(n)}
                              className="min-w-0 flex-1 text-left hover:opacity-90"
                            >
                              {n.title && (
                                <p className="font-semibold text-slate-900 truncate">{n.title}</p>
                              )}
                              <p className={n.title ? 'mt-0.5 text-slate-700' : 'font-medium'}>
                                {n.message}
                              </p>
                              <p className="mt-1 text-[11px] text-slate-400">
                                {meta?.label || n.type}
                                {n.link ? ' · Click to open' : ''}
                              </p>
                            </button>
                            {!n.read && (
                              <button
                                type="button"
                                onClick={() => void handleMarkRead(n)}
                                className="shrink-0 rounded p-1 text-blue-600 hover:bg-blue-100"
                                title="Mark as read"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile & Logout */}
            <div className="flex items-center gap-2.5 pl-1">
              {userProfile?.photoUrl ? (
                <img
                  src={userProfile.photoUrl}
                  alt={userProfile.name}
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 rounded-full border border-slate-200 object-cover"
                />
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">
                  {initials}
                </div>
              )}
              <div className="hidden sm:block text-left leading-tight">
                <p className="text-sm font-medium text-slate-900 max-w-[140px] truncate">
                  {userProfile?.name}
                </p>
                <p className="text-xs text-slate-500 max-w-[140px] truncate">
                  {userProfile ? ROLE_META[userProfile.role]?.label : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
                title="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          </div>
        </header>

        {/* Global Supervisor Alert & Sound Bar + Instant Cab Free Popup */}
        <SupervisorAlertHost />

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6">
          <div className="mx-auto max-w-[1360px]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
};
