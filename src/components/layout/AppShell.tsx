import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  Building2,
  CalendarClock,
  Car,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  Database,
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
  QrCode,
  Receipt,
  Route as RouteIcon,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Truck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { NAV_ITEMS, type NavItem } from '../../config/navigation';
import { ROLE_META } from '../../config/permissions';
import { useAuth } from '../../context/AuthContext';
import { useDefaultLocation } from '../../context/LocationContext';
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
import { DriverAppQrModal } from '../driver/DriverAppQrModal';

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

const NAV_OPEN_GROUPS_KEY = 'fleetops_sidebar_open_groups';

function loadSavedOpenGroups(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(NAV_OPEN_GROUPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: Record<string, boolean> = {};
    for (const group of GROUPS) {
      clean[group] = parsed[group] === true;
    }
    return clean;
  } catch {
    // Default: all groups collapsed under their headings
    return {};
  }
}

export const AppShell: React.FC = () => {
  const { userProfile, signOutUser } = useAuth();
  const { location: defaultLocation } = useDefaultLocation();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(loadSavedOpenGroups);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all');
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [loadingNotifs, setLoadingNotifs] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [driverQrOpen, setDriverQrOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const cmdInputRef = useRef<HTMLInputElement>(null);

  const isAdminViewer =
    userProfile?.orgType === 'platform' &&
    (userProfile?.role === 'SUPER_ADMIN' || userProfile?.role === 'ADMIN');

  const visibleNavItems = useMemo(
    () =>
      NAV_ITEMS.filter((item) => {
        if (!userProfile) return false;
        if (item.adminOnly) return isAdminViewer;
        if (userProfile.role === 'SUPER_ADMIN') return true;
        return Boolean(userProfile.permissions?.[item.module]?.view);
      }),
    [userProfile, isAdminViewer]
  );

  const activeNav = NAV_ITEMS.find((item) =>
    item.path === '/' ? location.pathname === '/' : location.pathname === item.path
  ) ?? NAV_ITEMS.find((item) =>
    item.path !== '/' && location.pathname.startsWith(item.path)
  );

  const allGroupsExpanded = GROUPS.every((g) => openGroups[g]);

  const toggleGroup = (group: NavItem['group']) => {
    setOpenGroups((prev) => {
      const next = { ...prev, [group]: !prev[group] };
      try {
        localStorage.setItem(NAV_OPEN_GROUPS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const toggleAllGroups = () => {
    const nextVal = !allGroupsExpanded;
    const next: Record<string, boolean> = {};
    for (const g of GROUPS) next[g] = nextVal;
    setOpenGroups(next);
    try {
      localStorage.setItem(NAV_OPEN_GROUPS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (cmdOpen) {
      setCmdQuery('');
      setTimeout(() => cmdInputRef.current?.focus(), 20);
    }
  }, [cmdOpen]);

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

  const commandItems = useMemo(() => {
    const navResults = visibleNavItems.map((item) => ({
      id: item.path,
      label: item.label,
      subtitle: item.group,
      path: item.path,
      icon:
        item.path === '/tracking'
          ? Navigation
          : item.path === '/audit-logs'
          ? History
          : item.path === '/billing/cab-statements'
          ? Receipt
          : MODULE_ICONS[item.module],
    }));
    const quickExtras = [
      {
        id: '/driver',
        label: 'Driver Mobile App (PWA)',
        subtitle: 'Standalone mobile screen',
        path: '/driver',
        icon: Smartphone,
      },
      {
        id: 'driver-qr-install',
        label: 'Driver App QR Code (Scan to Install)',
        subtitle: 'Show QR code for mobile installation',
        path: '#driver-qr',
        icon: QrCode,
      },
      ...(userProfile?.orgType === 'platform' && userProfile?.role === 'SUPER_ADMIN'
        ? [
            {
              id: '/settings?tab=demo',
              label: 'Load Demo Data & Test Guide',
              subtitle: 'Settings · Demo Seeder',
              path: '/settings?tab=demo',
              icon: Database,
            },
          ]
        : []),
    ];
    const all = [...navResults, ...quickExtras];
    const q = cmdQuery.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.subtitle.toLowerCase().includes(q) ||
        i.path.toLowerCase().includes(q)
    );
  }, [visibleNavItems, cmdQuery, userProfile]);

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

  const getItemIcon = (item: NavItem) =>
    item.path === '/tracking'
      ? Navigation
      : item.path === '/audit-logs'
      ? History
      : item.path === '/billing/cab-statements'
      ? Receipt
      : MODULE_ICONS[item.module];

  const renderNavContent = (isMobile = false) => {
    const isNarrow = collapsed && !isMobile;

    return (
      <div className="flex h-full flex-col bg-[#042f2e] text-teal-50">
        {/* Brand header */}
        <div className="flex h-16 items-center justify-between border-b border-teal-900/70 px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-500 text-[#042f2e] font-display font-bold text-sm shadow-sm">
              FO
            </div>
            {!isNarrow && (
              <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap truncate">
                FleetOps
              </span>
            )}
          </div>
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="rounded-md p-1.5 text-teal-200/80 hover:bg-teal-900/70 hover:text-white transition-colors"
              aria-label="Close navigation menu"
            >
              <X className="h-5 w-5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="rounded-md p-1.5 text-teal-200/80 hover:bg-teal-900/70 hover:text-white transition-colors"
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

        {/* Navigation items — ALL collapsed under headings by default */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1.5" aria-label="Primary navigation">
          {!isNarrow && (
            <div className="flex items-center justify-between px-2.5 pb-1.5">
              <span className="text-[11px] font-medium text-teal-300/70">
                Modules
              </span>
              <button
                type="button"
                onClick={toggleAllGroups}
                className="text-[11px] font-medium text-teal-300 hover:text-white transition-colors"
              >
                {allGroupsExpanded ? 'Collapse all' : 'Expand all'}
              </button>
            </div>
          )}

          {GROUPS.map((group) => {
            const items = visibleNavItems.filter((item) => item.group === group);
            if (items.length === 0) return null;

            const isGroupOpen = Boolean(openGroups[group]);
            const hasActiveChild = items.some((item) =>
              item.path === '/'
                ? location.pathname === '/'
                : location.pathname === item.path ||
                  (item.path !== '/billing' && location.pathname.startsWith(item.path))
            );

            if (isNarrow) {
              return (
                <div key={group} className="border-b border-teal-900/50 pb-1.5 mb-1.5 last:border-b-0">
                  <ul className="space-y-0.5">
                    {items.map((item) => {
                      const Icon = getItemIcon(item);
                      return (
                        <li key={item.path}>
                          <NavLink
                            to={item.path}
                            end={item.path === '/'}
                            title={item.label}
                            className={({ isActive }) =>
                              `flex items-center justify-center rounded-lg px-2 py-2 text-sm font-medium transition-colors ${
                                isActive
                                  ? 'bg-teal-600 text-white shadow-sm'
                                  : 'text-teal-100/80 hover:bg-teal-900/60 hover:text-white'
                              }`
                            }
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                          </NavLink>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            }

            return (
              <div
                key={group}
                className="rounded-lg border border-teal-900/50 bg-teal-950/40 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(group)}
                  aria-expanded={isGroupOpen}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-semibold transition-colors ${
                    hasActiveChild && !isGroupOpen
                      ? 'text-teal-200 bg-teal-900/50'
                      : 'text-teal-100/90 hover:bg-teal-900/40 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="truncate">{group}</span>
                    {hasActiveChild && !isGroupOpen && (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-teal-400"
                        aria-label="Contains active page"
                      />
                    )}
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[11px] font-normal text-teal-300/65 tabular-nums">
                      {items.length}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-teal-300/80 transition-transform duration-200 ${
                        isGroupOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                <AnimatePresence initial={false}>
                  {isGroupOpen && (
                    <motion.ul
                      key={`${group}-list`}
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                      className="overflow-hidden border-t border-teal-900/50 px-1.5 py-1.5 space-y-0.5"
                    >
                      {items.map((item) => {
                        const Icon = getItemIcon(item);
                        return (
                          <li key={item.path}>
                            <NavLink
                              to={item.path}
                              end={item.path === '/' || item.path === '/billing'}
                              className={({ isActive }) =>
                                `flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium transition-all duration-150 whitespace-nowrap ${
                                  isActive
                                    ? 'bg-teal-600 text-white shadow-sm'
                                    : 'text-teal-100/80 hover:bg-teal-900/60 hover:text-white hover:translate-x-0.5'
                                }`
                              }
                            >
                              <Icon className="h-4 w-4 shrink-0" />
                              <span className="truncate">{item.label}</span>
                            </NavLink>
                          </li>
                        );
                      })}
                    </motion.ul>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </nav>

        {/* Bottom Driver App launcher + QR install + org & role summary */}
        <div className="border-t border-teal-900/70 p-2.5 space-y-2">
          <div className={`flex gap-1.5 ${isNarrow ? 'flex-col items-center' : 'items-center'}`}>
            <NavLink
              to="/driver"
              title="Open Driver Mobile App"
              className={`flex items-center gap-2.5 rounded-lg border border-teal-800/80 bg-teal-900/40 px-2.5 py-2 text-xs font-medium text-teal-100 hover:bg-teal-800/60 hover:text-white transition-colors whitespace-nowrap ${
                isNarrow ? 'w-full justify-center px-2' : 'flex-1 min-w-0'
              }`}
            >
              <Smartphone className="h-4 w-4 shrink-0 text-teal-300" />
              {!isNarrow && <span className="truncate">Driver Mobile App</span>}
            </NavLink>
            <button
              type="button"
              onClick={() => {
                if (isMobile) setMobileOpen(false);
                setDriverQrOpen(true);
              }}
              title="Scan QR to install Driver App on mobile"
              aria-label="Scan QR to install Driver App on mobile"
              className={`flex shrink-0 items-center justify-center rounded-lg border border-teal-800/80 bg-teal-900/40 py-2 text-teal-200 hover:bg-teal-800/60 hover:text-white transition-colors ${
                isNarrow ? 'w-full px-2' : 'px-2.5'
              }`}
            >
              <QrCode className="h-4 w-4 shrink-0" />
            </button>
          </div>

          {!isNarrow && userProfile && (
            <div className="px-1.5 pt-1 text-xs text-teal-200/75">
              <p className="font-medium text-white truncate">{userProfile.orgName}</p>
              <p className="mt-0.5 truncate text-teal-300/70">
                {ROLE_META[userProfile.role]?.label ?? userProfile.role}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-[#f4f7f7] text-slate-900">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 border-r border-teal-950/20 transition-all duration-200 ${
          collapsed ? 'w-16' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-screen">{renderNavContent(false)}</div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-teal-950/60 backdrop-blur-[1px]"
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-50 w-64 max-w-[80vw] h-full shadow-2xl"
            >
              {renderNavContent(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/95 backdrop-blur-sm px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-teal-50 hover:text-teal-800 lg:hidden transition-colors"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <span className="truncate font-semibold text-slate-900">
                  {activeNav?.label ?? 'FleetOps'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="hidden sm:inline truncate">
                  {userProfile?.orgName || 'FleetOps Platform'}
                </span>
                <span aria-hidden="true" className="hidden md:inline text-slate-300">
                  ·
                </span>
                <span
                  className="hidden md:inline-flex items-center gap-1 rounded bg-teal-50 px-1.5 py-0.5 text-[11px] font-medium text-teal-800 whitespace-nowrap"
                  title={`Default location: ${defaultLocation.label}, ${defaultLocation.state}`}
                >
                  <MapPin className="h-3 w-3 text-teal-600" />
                  {defaultLocation.label}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Quick Jump Command Palette Trigger */}
            {(() => {
              const isMac =
                typeof navigator !== 'undefined' &&
                /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
              const shortcutText = isMac ? '⌘K' : 'Ctrl+K';
              return (
                <button
                  type="button"
                  onClick={() => setCmdOpen(true)}
                  className="hidden md:inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-1.5 text-xs text-slate-600 hover:border-teal-300 hover:bg-teal-50/60 hover:text-teal-900 transition-colors whitespace-nowrap shrink-0"
                  title={`Quick jump to any module (${shortcutText})`}
                >
                  <Search className="h-3.5 w-3.5 text-teal-600" />
                  <span>Quick jump…</span>
                  <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                    {shortcutText}
                  </kbd>
                </button>
              );
            })()}

            {/* Notification Bell */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800 transition-colors"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-teal-600 px-1 text-[10px] font-semibold text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute right-0 mt-2 w-96 max-w-[92vw] rounded-xl border border-slate-200 bg-white shadow-xl z-50 overflow-hidden"
                  >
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
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-50"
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
                          className="rounded p-1 text-slate-400 hover:bg-teal-50 hover:text-teal-700"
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
                            ? 'border-teal-600 text-teal-700'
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
                            ? 'border-teal-600 text-teal-700'
                            : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        Unread ({unreadCount})
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                      {loadingNotifs ? (
                        <div className="p-4 space-y-2.5">
                          {[1, 2, 3].map((k) => (
                            <div key={k} className="h-10 rounded-lg skeleton-shimmer" />
                          ))}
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
                                n.read ? 'bg-white text-slate-600' : 'bg-teal-50/50 text-slate-900'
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
                                  className="shrink-0 rounded p-1 text-teal-700 hover:bg-teal-100"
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
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* User Profile & Logout */}
            <div className="flex items-center gap-2.5 pl-1">
              {userProfile?.photoUrl ? (
                <img
                  src={userProfile.photoUrl}
                  alt={userProfile.name}
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 rounded-full border border-teal-200 object-cover"
                />
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-700 text-xs font-semibold text-white">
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-900 transition-colors whitespace-nowrap shrink-0"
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

        {/* Main Viewport with smooth opacity-only page-entry transition (safe for fixed modals) */}
        <main className="flex-1 p-4 sm:p-6">
          <div key={location.pathname} className="mx-auto w-full max-w-[1600px] animate-page-enter">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Quick Jump Command Palette (Ctrl/Cmd + K) */}
      <AnimatePresence>
        {cmdOpen && (
          <div
            className="fixed inset-0 z-50 flex items-start justify-center bg-teal-950/50 backdrop-blur-[1px] pt-20 px-4"
            onClick={() => setCmdOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: -12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-xl border border-teal-200/80 bg-white shadow-2xl overflow-hidden"
              role="dialog"
              aria-modal="true"
              aria-label="Quick module navigation"
            >
              <div className="flex items-center gap-2.5 border-b border-slate-100 px-4 py-3">
                <Search className="h-4 w-4 text-teal-600 shrink-0" />
                <input
                  ref={cmdInputRef}
                  type="text"
                  value={cmdQuery}
                  onChange={(e) => setCmdQuery(e.target.value)}
                  placeholder="Jump to a module, report, or tool…"
                  className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setCmdOpen(false)}
                  className="rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 hover:bg-slate-50"
                >
                  ESC
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto py-1.5">
                {commandItems.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-slate-500">
                    No matching modules found.
                  </p>
                ) : (
                  commandItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setCmdOpen(false);
                          if (item.path === '#driver-qr') {
                            setDriverQrOpen(true);
                          } else {
                            navigate(item.path);
                          }
                        }}
                        className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-teal-50/80 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-teal-50 text-teal-700">
                            <Icon className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 truncate">
                              {item.label}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">{item.subtitle}</p>
                          </div>
                        </div>
                        <ChevronRight className="h-3.5 w-3.5 text-slate-300 shrink-0" />
                      </button>
                    );
                  })
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Driver Mobile App QR Code Install Modal */}
      <DriverAppQrModal open={driverQrOpen} onClose={() => setDriverQrOpen(false)} />
    </div>
  );
};
