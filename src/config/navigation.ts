import type { AppModule } from '../types/auth';

export interface NavItem {
  module: AppModule;
  label: string;
  path: string;
  group: 'Operations' | 'Network & Fleet' | 'Finance & Analytics' | 'Administration';
  phase: 1 | 2;
  adminOnly?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { module: 'dashboard', label: 'Dashboard', path: '/', group: 'Operations', phase: 1 },
  { module: 'roster', label: 'Roster & Clubbing', path: '/roster', group: 'Operations', phase: 2 },
  { module: 'trips', label: 'Trips & Tracking', path: '/trips', group: 'Operations', phase: 2 },
  { module: 'trips', label: 'Live Tracking', path: '/tracking', group: 'Operations', phase: 2 },
  { module: 'controlDesk', label: 'Control Desk', path: '/control-desk', group: 'Operations', phase: 2 },
  { module: 'controlDesk', label: 'Duty & GPS Punches', path: '/duty-attendance', group: 'Operations', phase: 2 },
  { module: 'taxi', label: 'Taxi & Deductions', path: '/taxi', group: 'Operations', phase: 2 },
  { module: 'messaging', label: 'Messaging Centre', path: '/messaging', group: 'Operations', phase: 2 },
  { module: 'employees', label: 'Employees', path: '/employees', group: 'Operations', phase: 2 },

  { module: 'clients', label: 'Clients', path: '/clients', group: 'Network & Fleet', phase: 2 },
  { module: 'sitesZones', label: 'Sites & Zones', path: '/sites-zones', group: 'Network & Fleet', phase: 2 },
  { module: 'vendors', label: 'Vendors', path: '/vendors', group: 'Network & Fleet', phase: 2 },
  { module: 'subVendors', label: 'Sub-vendors', path: '/sub-vendors', group: 'Network & Fleet', phase: 2 },
  { module: 'vehicles', label: 'Vehicles', path: '/vehicles', group: 'Network & Fleet', phase: 2 },
  { module: 'vehicles', label: 'Attach Cabs', path: '/attach-cabs', group: 'Network & Fleet', phase: 2 },
  { module: 'drivers', label: 'Drivers', path: '/drivers', group: 'Network & Fleet', phase: 2 },
  { module: 'guards', label: 'Guards', path: '/guards', group: 'Network & Fleet', phase: 2 },
  { module: 'compliance', label: 'Compliance', path: '/compliance', group: 'Network & Fleet', phase: 2 },

  { module: 'rateCards', label: 'Rate Cards', path: '/rate-cards', group: 'Finance & Analytics', phase: 2 },
  { module: 'billing', label: 'Billing & Statements', path: '/billing', group: 'Finance & Analytics', phase: 2 },
  { module: 'billing', label: 'Cab Statements', path: '/billing/cab-statements', group: 'Finance & Analytics', phase: 2 },
  { module: 'reports', label: 'Reports', path: '/reports', group: 'Finance & Analytics', phase: 2 },
  { module: 'reports', label: 'Fleet Analytics', path: '/analytics', group: 'Finance & Analytics', phase: 2 },

  { module: 'users', label: 'Users & Access', path: '/users', group: 'Administration', phase: 1 },
  { module: 'settings', label: 'Audit Logs', path: '/audit-logs', group: 'Administration', phase: 2, adminOnly: true },
  { module: 'settings', label: 'Settings', path: '/settings', group: 'Administration', phase: 2 },
];
