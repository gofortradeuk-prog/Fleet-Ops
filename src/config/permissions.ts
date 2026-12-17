import type {
  AppModule,
  ModulePermissions,
  OrgType,
  PermissionAction,
  PermissionsMatrix,
  UserRole,
} from '../types/auth';

export const APP_MODULES: { key: AppModule; label: string; description: string }[] = [
  { key: 'dashboard', label: 'Dashboard', description: 'Operations overview and KPIs' },
  { key: 'clients', label: 'Clients', description: 'Corporate client accounts' },
  { key: 'sitesZones', label: 'Sites & Zones', description: 'Campuses, shifts, and geo-zones' },
  { key: 'vendors', label: 'Vendors', description: 'Primary cab operators' },
  { key: 'subVendors', label: 'Sub-vendors', description: 'Sub-contracted fleet suppliers' },
  { key: 'rateCards', label: 'Rate Cards', description: 'Client, vendor, and sub-vendor slabs' },
  { key: 'vehicles', label: 'Vehicles', description: 'Cab fleet inventory' },
  { key: 'drivers', label: 'Drivers', description: 'Driver profiles and onboarding' },
  { key: 'guards', label: 'Guards', description: 'Security guards, compliance, and night escort roster' },
  { key: 'compliance', label: 'Compliance', description: 'RC, insurance, permits, DL, and guard checks' },
  { key: 'employees', label: 'Employees', description: 'Client employee master & Excel upload' },
  { key: 'roster', label: 'Roster', description: 'Shift rostering and route clubbing' },
  { key: 'trips', label: 'Trips', description: 'Live dispatch, tracking, and playback' },
  { key: 'controlDesk', label: 'Control Desk', description: 'Supervisor live cab tracker, Cab Free alerts, and roster allocation' },
  { key: 'taxi', label: 'Taxi & Deductions', description: 'Deploy replacement taxis, approve cab deductions, and resolve disputes' },
  { key: 'messaging', label: 'Messaging Centre', description: 'Zero-cost WhatsApp, SMS, Email, and in-app driver/employee messaging' },
  { key: 'billing', label: 'Billing & Statements', description: 'Monthly invoices and cab-wise statements' },
  { key: 'reports', label: 'Reports', description: 'Operational, SLA, and billing exports' },
  { key: 'users', label: 'Users', description: 'User invites and permission overrides' },
  { key: 'settings', label: 'Settings', description: 'System configuration and audit logs' },
];

export const PERMISSION_ACTIONS: { key: PermissionAction; label: string }[] = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'delete', label: 'Delete' },
  { key: 'approve', label: 'Approve' },
  { key: 'export', label: 'Export' },
];

export const ROLE_META: Record<
  UserRole,
  { label: string; orgType: OrgType; description: string }
> = {
  SUPER_ADMIN: {
    label: 'Super Admin',
    orgType: 'platform',
    description: 'Full platform ownership and security control',
  },
  ADMIN: {
    label: 'Admin / Transport Manager',
    orgType: 'platform',
    description: 'Day-to-day multi-client transport operations',
  },
  SUPERVISOR_DISPATCHER: {
    label: 'Supervisor / Dispatcher',
    orgType: 'platform',
    description: 'Real-time Control Desk monitoring, Cab Free alerts, and instant dispatch',
  },
  ROSTER_PLANNER: {
    label: 'Roster Planner',
    orgType: 'platform',
    description: 'Employee master, route clubbing, and trip allocation',
  },
  BILLING_MANAGER: {
    label: 'Billing Manager',
    orgType: 'platform',
    description: 'Rate cards, GPS verification, and monthly invoicing',
  },
  COMPLIANCE_MANAGER: {
    label: 'Compliance Manager',
    orgType: 'platform',
    description: 'Vehicle/driver onboarding and document verification',
  },
  CLIENT_VIEWER: {
    label: 'Client Viewer',
    orgType: 'client',
    description: 'Corporate client HR/Admin scoped visibility',
  },
  VENDOR_ADMIN: {
    label: 'Vendor Admin',
    orgType: 'vendor',
    description: 'Manages own vendor fleet, sub-vendors, and staff',
  },
  VENDOR_STAFF: {
    label: 'Vendor Staff',
    orgType: 'vendor',
    description: 'Operational staff for a primary vendor',
  },
  SUB_VENDOR_ADMIN: {
    label: 'Sub-vendor Admin',
    orgType: 'subvendor',
    description: 'Manages own sub-vendor cabs, drivers, and staff',
  },
  SUB_VENDOR_STAFF: {
    label: 'Sub-vendor Staff',
    orgType: 'subvendor',
    description: 'Operational staff for a sub-vendor',
  },
};

export function createEmptyModulePermissions(): ModulePermissions {
  return {
    view: false,
    create: false,
    edit: false,
    delete: false,
    approve: false,
    export: false,
  };
}

export function createFullModulePermissions(): ModulePermissions {
  return {
    view: true,
    create: true,
    edit: true,
    delete: true,
    approve: true,
    export: true,
  };
}

export function createEmptyPermissions(): PermissionsMatrix {
  return APP_MODULES.reduce((acc, mod) => {
    acc[mod.key] = createEmptyModulePermissions();
    return acc;
  }, {} as PermissionsMatrix);
}

export function createFullPermissions(): PermissionsMatrix {
  return APP_MODULES.reduce((acc, mod) => {
    acc[mod.key] = createFullModulePermissions();
    return acc;
  }, {} as PermissionsMatrix);
}

function buildMatrix(
  overrides: Partial<Record<AppModule, Partial<ModulePermissions>>>
): PermissionsMatrix {
  const base = createEmptyPermissions();
  for (const mod of APP_MODULES) {
    if (overrides[mod.key]) {
      base[mod.key] = { ...base[mod.key], ...overrides[mod.key] };
    }
  }
  return base;
}

const VIEW_ONLY: Partial<ModulePermissions> = { view: true };
const VIEW_EXPORT: Partial<ModulePermissions> = { view: true, export: true };
const FULL: Partial<ModulePermissions> = {
  view: true,
  create: true,
  edit: true,
  delete: true,
  approve: true,
  export: true,
};
const CRUD_NO_APPROVE: Partial<ModulePermissions> = {
  view: true,
  create: true,
  edit: true,
  delete: true,
  export: true,
};
const VIEW_CREATE_EDIT: Partial<ModulePermissions> = {
  view: true,
  create: true,
  edit: true,
};

export function getDefaultPermissionsForRole(role: UserRole): PermissionsMatrix {
  switch (role) {
    case 'SUPER_ADMIN':
      return createFullPermissions();

    case 'ADMIN':
      return buildMatrix({
        dashboard: VIEW_EXPORT,
        clients: FULL,
        sitesZones: FULL,
        vendors: FULL,
        subVendors: FULL,
        rateCards: { view: true, create: true, edit: true, approve: true, export: true },
        vehicles: FULL,
        drivers: FULL,
        guards: FULL,
        compliance: FULL,
        employees: FULL,
        roster: FULL,
        trips: FULL,
        controlDesk: FULL,
        taxi: FULL,
        messaging: FULL,
        billing: { view: true, create: true, edit: true, approve: true, export: true },
        reports: VIEW_EXPORT,
        users: CRUD_NO_APPROVE,
        settings: { view: true, edit: true },
      });

    case 'SUPERVISOR_DISPATCHER':
      return buildMatrix({
        dashboard: VIEW_EXPORT,
        clients: VIEW_ONLY,
        sitesZones: VIEW_ONLY,
        vendors: VIEW_ONLY,
        subVendors: VIEW_ONLY,
        vehicles: VIEW_ONLY,
        drivers: VIEW_ONLY,
        guards: VIEW_ONLY,
        roster: { view: true, edit: true, export: true },
        trips: FULL,
        controlDesk: FULL,
        taxi: { view: true, create: true, edit: true, export: true },
        messaging: { view: true, create: true, edit: true, export: true },
        reports: VIEW_EXPORT,
      });

    case 'ROSTER_PLANNER':
      return buildMatrix({
        dashboard: VIEW_ONLY,
        clients: VIEW_ONLY,
        sitesZones: VIEW_CREATE_EDIT,
        vendors: VIEW_ONLY,
        subVendors: VIEW_ONLY,
        vehicles: VIEW_ONLY,
        drivers: VIEW_ONLY,
        guards: VIEW_ONLY,
        employees: CRUD_NO_APPROVE,
        roster: FULL,
        trips: { view: true, create: true, edit: true, export: true },
        controlDesk: { view: true, edit: true },
        messaging: { view: true, create: true, export: true },
        reports: VIEW_EXPORT,
      });

    case 'BILLING_MANAGER':
      return buildMatrix({
        dashboard: VIEW_EXPORT,
        clients: VIEW_ONLY,
        sitesZones: VIEW_ONLY,
        vendors: VIEW_ONLY,
        subVendors: VIEW_ONLY,
        rateCards: FULL,
        trips: { view: true, approve: true, export: true },
        taxi: { view: true, approve: true, export: true },
        billing: FULL,
        reports: VIEW_EXPORT,
      });

    case 'COMPLIANCE_MANAGER':
      return buildMatrix({
        dashboard: VIEW_ONLY,
        vendors: VIEW_ONLY,
        subVendors: VIEW_ONLY,
        vehicles: { view: true, edit: true, approve: true, export: true },
        drivers: { view: true, edit: true, approve: true, export: true },
        guards: { view: true, edit: true, approve: true, export: true },
        compliance: FULL,
        reports: VIEW_EXPORT,
      });

    case 'CLIENT_VIEWER':
      return buildMatrix({
        dashboard: VIEW_ONLY,
        sitesZones: VIEW_ONLY,
        guards: VIEW_ONLY,
        employees: { view: true, create: true, edit: true, export: true },
        roster: { view: true, approve: true, export: true },
        trips: VIEW_EXPORT,
        controlDesk: VIEW_ONLY,
        messaging: { view: true, create: true, export: true },
        billing: VIEW_EXPORT,
        reports: VIEW_EXPORT,
      });

    case 'VENDOR_ADMIN':
      return buildMatrix({
        dashboard: VIEW_ONLY,
        subVendors: CRUD_NO_APPROVE,
        rateCards: VIEW_ONLY,
        vehicles: CRUD_NO_APPROVE,
        drivers: CRUD_NO_APPROVE,
        guards: CRUD_NO_APPROVE,
        compliance: { view: true, create: true, edit: true, export: true },
        roster: { view: true, approve: true },
        trips: { view: true, edit: true, export: true },
        controlDesk: { view: true, edit: true },
        taxi: VIEW_EXPORT,
        messaging: { view: true, create: true },
        billing: VIEW_EXPORT,
        reports: VIEW_EXPORT,
        users: { view: true, create: true, edit: true, delete: true },
      });

    case 'VENDOR_STAFF':
      return buildMatrix({
        dashboard: VIEW_ONLY,
        subVendors: VIEW_ONLY,
        vehicles: VIEW_CREATE_EDIT,
        drivers: VIEW_CREATE_EDIT,
        guards: VIEW_CREATE_EDIT,
        compliance: { view: true, create: true, edit: true },
        roster: VIEW_ONLY,
        trips: { view: true, edit: true },
        taxi: VIEW_ONLY,
        messaging: { view: true, create: true },
        reports: VIEW_ONLY,
      });

    case 'SUB_VENDOR_ADMIN':
      return buildMatrix({
        dashboard: VIEW_ONLY,
        rateCards: VIEW_ONLY,
        vehicles: CRUD_NO_APPROVE,
        drivers: CRUD_NO_APPROVE,
        guards: CRUD_NO_APPROVE,
        compliance: { view: true, create: true, edit: true },
        roster: VIEW_ONLY,
        trips: { view: true, edit: true },
        taxi: VIEW_EXPORT,
        messaging: { view: true, create: true },
        billing: VIEW_EXPORT,
        reports: VIEW_ONLY,
        users: { view: true, create: true, edit: true, delete: true },
      });

    case 'SUB_VENDOR_STAFF':
      return buildMatrix({
        dashboard: VIEW_ONLY,
        vehicles: VIEW_ONLY,
        drivers: VIEW_ONLY,
        guards: VIEW_ONLY,
        compliance: { view: true, create: true },
        roster: VIEW_ONLY,
        trips: VIEW_ONLY,
        taxi: VIEW_ONLY,
        messaging: VIEW_ONLY,
      });
  }
}

export function normalizePermissions(
  raw?: Partial<Record<AppModule, Partial<ModulePermissions>>> | null
): PermissionsMatrix {
  const empty = createEmptyPermissions();
  if (!raw) return empty;
  for (const mod of APP_MODULES) {
    const incomingMod = raw[mod.key];
    if (incomingMod) {
      empty[mod.key] = {
        view: Boolean(incomingMod.view),
        create: Boolean(incomingMod.create),
        edit: Boolean(incomingMod.edit),
        delete: Boolean(incomingMod.delete),
        approve: Boolean(incomingMod.approve),
        export: Boolean(incomingMod.export),
      };
    }
  }
  return empty;
}
