import React, { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, X } from 'lucide-react';
import {
  APP_MODULES,
  PERMISSION_ACTIONS,
  ROLE_META,
  getDefaultPermissionsForRole,
} from '../../config/permissions';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  createInvitedUser,
  quickCreateClient,
  quickCreateVendor,
  updateUserAccount,
} from '../../services/users.service';
import type {
  ClientRecord,
  OrgType,
  PermissionsMatrix,
  UserRecord,
  UserRole,
  VendorRecord,
} from '../../types/auth';
import { PermissionMatrixGrid } from './PermissionMatrixGrid';

const userFormSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required (min 2 chars)').max(100),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Enter a valid Google / Gmail email address')
    .max(160),
  phone: z.string().trim().max(24).optional().default(''),
  role: z.enum([
    'SUPER_ADMIN',
    'ADMIN',
    'SUPERVISOR_DISPATCHER',
    'ROSTER_PLANNER',
    'BILLING_MANAGER',
    'COMPLIANCE_MANAGER',
    'CLIENT_VIEWER',
    'VENDOR_ADMIN',
    'VENDOR_STAFF',
    'SUB_VENDOR_ADMIN',
    'SUB_VENDOR_STAFF',
  ]),
  orgId: z.string().trim().min(1, 'Select or create an organisation'),
  status: z.enum(['active', 'inactive']),
});

type UserFormValues = z.infer<typeof userFormSchema>;

export interface UserPortalPresetTarget {
  role: UserRole;
  orgType: OrgType;
  orgId: string;
  orgName: string;
  parentVendorId: string | null;
}

interface UserFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  currentUser: UserRecord;
  editingUser: UserRecord | null;
  clients: ClientRecord[];
  vendors: VendorRecord[];
  presetTarget?: UserPortalPresetTarget | null;
  onOrgCreated: () => Promise<void>;
  onSaved: () => Promise<void>;
  onClose: () => void;
}

export const UserFormModal: React.FC<UserFormModalProps> = ({
  isOpen,
  mode,
  currentUser,
  editingUser,
  clients,
  vendors,
  presetTarget = null,
  onOrgCreated,
  onSaved,
  onClose,
}) => {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [permissions, setPermissions] = useState<PermissionsMatrix>(() =>
    getDefaultPermissionsForRole('VENDOR_STAFF')
  );

  // Quick-add organisation inline drawer state
  const [showQuickOrg, setShowQuickOrg] = useState(false);
  const [quickOrgName, setQuickOrgName] = useState('');
  const [quickOrgCode, setQuickOrgCode] = useState('');
  const [quickParentVendorId, setQuickParentVendorId] = useState('');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [assignedClientIds, setAssignedClientIds] = useState<string[]>([]);
  const [assignedVendorIds, setAssignedVendorIds] = useState<string[]>([]);

  const allowedRoles: UserRole[] = useMemo(() => {
    let base: UserRole[] = [];
    if (currentUser.role === 'SUPER_ADMIN') {
      base = Object.keys(ROLE_META) as UserRole[];
    } else if (currentUser.orgType === 'platform') {
      base = (Object.keys(ROLE_META) as UserRole[]).filter((r) => r !== 'SUPER_ADMIN');
    } else if (currentUser.role === 'VENDOR_ADMIN') {
      base = ['VENDOR_STAFF', 'SUB_VENDOR_ADMIN', 'SUB_VENDOR_STAFF'];
    } else if (currentUser.role === 'SUB_VENDOR_ADMIN') {
      base = ['SUB_VENDOR_STAFF'];
    }

    if (mode === 'create' && presetTarget) {
      const scoped = base.filter((r) => ROLE_META[r].orgType === presetTarget.orgType);
      if (scoped.length > 0) return scoped;
    }
    return base;
  }, [currentUser.orgType, currentUser.role, mode, presetTarget]);

  const defaultRole: UserRole = allowedRoles[0] ?? 'VENDOR_STAFF';

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<UserFormValues>({
    resolver: zodResolver(userFormSchema) as never,
    defaultValues: {
      name: '',
      email: '',
      phone: '',
      role: defaultRole,
      orgId: currentUser.orgType === 'platform' ? 'platform' : currentUser.orgId,
      status: 'active',
    },
  });

  const selectedRole = watch('role');
  const selectedOrgId = watch('orgId');
  const targetOrgType: OrgType = ROLE_META[selectedRole]?.orgType ?? 'platform';

  const maxAllowedMatrix = useMemo<PermissionsMatrix | null>(() => {
    if (currentUser.role === 'SUPER_ADMIN') return null;
    if (currentUser.orgType === 'platform') return null;
    return currentUser.permissions;
  }, [currentUser]);

  const clampToMaxAllowed = (matrix: PermissionsMatrix): PermissionsMatrix => {
    if (!maxAllowedMatrix) return matrix;
    const next: PermissionsMatrix = { ...matrix };
    for (const mod of APP_MODULES) {
      next[mod.key] = { ...next[mod.key] };
      for (const act of PERMISSION_ACTIONS) {
        next[mod.key][act.key] = Boolean(
          matrix[mod.key]?.[act.key] && maxAllowedMatrix[mod.key]?.[act.key]
        );
      }
    }
    return next;
  };

  useEffect(() => {
    if (!isOpen) return;
    setShowQuickOrg(false);
    setQuickOrgName('');
    setQuickOrgCode('');

    if (mode === 'edit' && editingUser) {
      reset({
        name: editingUser.name,
        email: editingUser.email,
        phone: editingUser.phone || '',
        role: editingUser.role,
        orgId: editingUser.orgId,
        status: editingUser.status,
      });
      setPermissions(editingUser.permissions);
      setAssignedClientIds(editingUser.assignedClientIds ?? []);
      setAssignedVendorIds(editingUser.assignedVendorIds ?? []);
    } else {
      setAssignedClientIds([]);
      setAssignedVendorIds([]);
      if (presetTarget) {
        const initialRole = allowedRoles.includes(presetTarget.role)
          ? presetTarget.role
          : allowedRoles[0] ?? presetTarget.role;
        reset({
          name: '',
          email: '',
          phone: '',
          role: initialRole,
          orgId: presetTarget.orgId,
          status: 'active',
        });
        setPermissions(clampToMaxAllowed(getDefaultPermissionsForRole(initialRole)));
      } else {
        const initialRole = allowedRoles.includes('VENDOR_ADMIN')
          ? 'VENDOR_ADMIN'
          : allowedRoles[0] ?? 'VENDOR_STAFF';
        const initialOrgType = ROLE_META[initialRole].orgType;
        let initialOrgId = '';
        if (initialOrgType === 'platform') {
          initialOrgId = 'platform';
        } else if (
          currentUser.role === 'VENDOR_ADMIN' &&
          initialRole === 'VENDOR_STAFF'
        ) {
          initialOrgId = currentUser.orgId;
        } else if (currentUser.role === 'SUB_VENDOR_ADMIN') {
          initialOrgId = currentUser.orgId;
        }

        reset({
          name: '',
          email: '',
          phone: '',
          role: initialRole,
          orgId: initialOrgId,
          status: 'active',
        });
        setPermissions(clampToMaxAllowed(getDefaultPermissionsForRole(initialRole)));
      }
    }
  }, [isOpen, mode, editingUser, presetTarget, reset]);

  const primaryVendors = useMemo(
    () => vendors.filter((v) => v.level === 'vendor' && !v.isDeleted),
    [vendors]
  );

  const subVendors = useMemo(() => {
    return vendors.filter((v) => {
      if (v.level !== 'subvendor' || v.isDeleted) return false;
      if (currentUser.role === 'VENDOR_ADMIN') {
        return v.parentVendorId === currentUser.orgId;
      }
      if (currentUser.role === 'SUB_VENDOR_ADMIN') {
        return v.id === currentUser.orgId;
      }
      return true;
    });
  }, [vendors, currentUser.orgId, currentUser.role]);

  const handleRoleChange = (nextRole: UserRole) => {
    setValue('role', nextRole, { shouldValidate: true });
    setShowQuickOrg(false);
    const nextOrgType = ROLE_META[nextRole].orgType;

    if (nextOrgType === 'platform') {
      setValue('orgId', 'platform', { shouldValidate: true });
    } else if (nextOrgType === 'vendor') {
      if (currentUser.orgType === 'vendor') {
        setValue('orgId', currentUser.orgId, { shouldValidate: true });
      } else {
        setValue('orgId', primaryVendors[0]?.id ?? '', { shouldValidate: true });
      }
    } else if (nextOrgType === 'subvendor') {
      if (currentUser.orgType === 'subvendor') {
        setValue('orgId', currentUser.orgId, { shouldValidate: true });
      } else {
        setValue('orgId', subVendors[0]?.id ?? '', { shouldValidate: true });
      }
    } else if (nextOrgType === 'client') {
      setValue('orgId', clients[0]?.id ?? '', { shouldValidate: true });
    }

    if (mode === 'create') {
      setPermissions(clampToMaxAllowed(getDefaultPermissionsForRole(nextRole)));
    }
  };

  const resolveOrgMetadata = (orgId: string, orgType: OrgType) => {
    if (presetTarget && orgId === presetTarget.orgId && orgType === presetTarget.orgType) {
      return {
        orgId: presetTarget.orgId,
        orgName: presetTarget.orgName,
        parentVendorId: presetTarget.parentVendorId,
      };
    }
    if (orgType === 'platform') {
      return { orgId: 'platform', orgName: 'FleetOps Platform', parentVendorId: null };
    }
    if (orgType === 'client') {
      const found = clients.find((c) => c.id === orgId);
      return {
        orgId,
        orgName: found ? `${found.name} (${found.code})` : orgId,
        parentVendorId: null,
      };
    }
    if (orgType === 'vendor') {
      const found = vendors.find((v) => v.id === orgId);
      return {
        orgId,
        orgName: found ? `${found.legalName} (${found.code})` : orgId,
        parentVendorId: null,
      };
    }
    const foundSub = vendors.find((v) => v.id === orgId);
    return {
      orgId,
      orgName: foundSub ? `${foundSub.legalName} (${foundSub.code})` : orgId,
      parentVendorId:
        foundSub?.parentVendorId ??
        (currentUser.role === 'VENDOR_ADMIN' ? currentUser.orgId : null),
    };
  };

  const handleQuickCreateOrg = async () => {
    if (!currentUser.uid) return;
    if (quickOrgName.trim().length < 2 || quickOrgCode.trim().length < 2) {
      showToast({
        variant: 'warning',
        title: 'Enter organisation name and short code',
      });
      return;
    }
    setCreatingOrg(true);
    try {
      let createdId = '';
      if (targetOrgType === 'client') {
        const cli = await quickCreateClient(currentUser.uid, quickOrgName, quickOrgCode);
        createdId = cli.id;
      } else if (targetOrgType === 'vendor') {
        const vnd = await quickCreateVendor(currentUser.uid, {
          legalName: quickOrgName,
          code: quickOrgCode,
          level: 'vendor',
          parentVendorId: null,
        });
        createdId = vnd.id;
      } else if (targetOrgType === 'subvendor') {
        const parentId =
          currentUser.role === 'VENDOR_ADMIN'
            ? currentUser.orgId
            : quickParentVendorId || primaryVendors[0]?.id || null;
        if (!parentId) {
          showToast({
            variant: 'warning',
            title: 'Parent vendor required',
            description: 'Create a primary vendor before adding a sub-vendor.',
          });
          setCreatingOrg(false);
          return;
        }
        const sub = await quickCreateVendor(currentUser.uid, {
          legalName: quickOrgName,
          code: quickOrgCode,
          level: 'subvendor',
          parentVendorId: parentId,
        });
        createdId = sub.id;
      }
      await onOrgCreated();
      setValue('orgId', createdId, { shouldValidate: true });
      setShowQuickOrg(false);
      setQuickOrgName('');
      setQuickOrgCode('');
      showToast({
        variant: 'success',
        title: 'Organisation created',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to create organisation',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setCreatingOrg(false);
    }
  };

  const onSubmit = async (values: UserFormValues) => {
    if (!currentUser.uid) return;
    const meta = resolveOrgMetadata(values.orgId, targetOrgType);
    if (targetOrgType === 'subvendor' && !meta.parentVendorId) {
      showToast({
        variant: 'error',
        title: 'Invalid sub-vendor link',
        description: 'Selected sub-vendor is missing a parent vendor.',
      });
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'create') {
        await createInvitedUser(currentUser.uid, {
          name: values.name,
          email: values.email,
          phone: values.phone || '',
          role: values.role,
          orgType: targetOrgType,
          orgId: meta.orgId,
          orgName: meta.orgName,
          parentVendorId: meta.parentVendorId,
          assignedClientIds: values.role === 'SUPERVISOR_DISPATCHER' ? assignedClientIds : [],
          assignedVendorIds: values.role === 'SUPERVISOR_DISPATCHER' ? assignedVendorIds : [],
          permissions,
          status: values.status,
        });
        showToast({
          variant: 'success',
          title: 'User invited',
          description: `${values.email} can now sign in with Google.`,
        });
      } else if (editingUser) {
        await updateUserAccount(
          currentUser.uid,
          editingUser.email,
          {
            name: values.name,
            phone: values.phone || '',
            role: values.role,
            orgType: targetOrgType,
            orgId: meta.orgId,
            orgName: meta.orgName,
            parentVendorId: meta.parentVendorId,
            assignedClientIds: values.role === 'SUPERVISOR_DISPATCHER' ? assignedClientIds : [],
            assignedVendorIds: values.role === 'SUPERVISOR_DISPATCHER' ? assignedVendorIds : [],
            permissions,
            status: values.status,
          },
          editingUser
        );
        showToast({
          variant: 'success',
          title: 'User updated',
          description: `Permissions and details saved for ${editingUser.email}.`,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: mode === 'create' ? 'Could not invite user' : 'Could not update user',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const canQuickCreateOrg =
    !presetTarget &&
    targetOrgType !== 'platform' &&
    (currentUser.orgType === 'platform' ||
      (currentUser.role === 'VENDOR_ADMIN' && targetOrgType === 'subvendor'));

  const isOrgLocked =
    Boolean(presetTarget) ||
    targetOrgType === 'platform' ||
    (currentUser.role === 'VENDOR_ADMIN' && targetOrgType === 'vendor') ||
    currentUser.role === 'SUB_VENDOR_ADMIN';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 p-4 overflow-y-auto backdrop-blur-[1px]">
      <div className="my-8 w-full max-w-4xl rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {mode === 'create'
                ? presetTarget
                  ? `Create Portal User · ${presetTarget.orgName}`
                  : 'Invite User'
                : `Edit User · ${editingUser?.name}`}
            </h2>
            <p className="text-xs text-slate-500">
              Pre-authorize a Google account and configure module-level rights.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          {/* Basic details grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Full Name *
              </label>
              <input
                type="text"
                {...register('name')}
                placeholder="e.g. Rajesh Kumar"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
              {errors.name && (
                <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Google Email (Gmail) *
              </label>
              <input
                type="email"
                {...register('email')}
                disabled={mode === 'edit'}
                placeholder="user@gmail.com"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500 disabled:bg-slate-100 disabled:text-slate-500"
              />
              {errors.email && (
                <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Phone Number
              </label>
              <input
                type="tel"
                {...register('phone')}
                placeholder="+91 98765 43210"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
              {errors.phone && (
                <p className="mt-1 text-xs text-red-600">{errors.phone.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Role *</label>
              <select
                value={selectedRole}
                onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              >
                {allowedRoles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_META[r].label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-700">
                  Linked Organisation ({targetOrgType}) *
                </label>
                {canQuickCreateOrg && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowQuickOrg((s) => !s);
                      if (!quickParentVendorId && primaryVendors[0]) {
                        setQuickParentVendorId(primaryVendors[0].id);
                      }
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-700"
                  >
                    <Plus className="h-3 w-3" />
                    Quick add
                  </button>
                )}
              </div>

              {targetOrgType === 'platform' ? (
                <input
                  type="text"
                  value="FleetOps Platform"
                  disabled
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-600"
                />
              ) : (
                <select
                  value={selectedOrgId}
                  disabled={isOrgLocked}
                  onChange={(e) =>
                    setValue('orgId', e.target.value, { shouldValidate: true })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500 disabled:bg-slate-100 disabled:text-slate-600"
                >
                  <option value="">Select {targetOrgType}…</option>
                  {targetOrgType === 'client' &&
                    clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  {targetOrgType === 'vendor' &&
                    primaryVendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.legalName} ({v.code})
                      </option>
                    ))}
                  {targetOrgType === 'subvendor' &&
                    subVendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.legalName} ({v.code})
                      </option>
                    ))}
                </select>
              )}
              {errors.orgId && (
                <p className="mt-1 text-xs text-red-600">{errors.orgId.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Status *</label>
              <select
                {...register('status')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          {/* Inline Quick-Add Organisation Box */}
          {showQuickOrg && canQuickCreateOrg && (
            <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-900">
                  Create new {targetOrgType} record
                </p>
                <button
                  type="button"
                  onClick={() => setShowQuickOrg(false)}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  value={quickOrgName}
                  onChange={(e) => setQuickOrgName(e.target.value)}
                  placeholder={
                    targetOrgType === 'client' ? 'Client company name' : 'Legal operator name'
                  }
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
                <input
                  type="text"
                  value={quickOrgCode}
                  onChange={(e) => setQuickOrgCode(e.target.value)}
                  placeholder="Code (e.g. ACME01)"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm uppercase"
                />
                {targetOrgType === 'subvendor' && currentUser.orgType === 'platform' && (
                  <select
                    value={quickParentVendorId}
                    onChange={(e) => setQuickParentVendorId(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  >
                    <option value="">Parent Vendor…</option>
                    {primaryVendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.legalName} ({v.code})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={creatingOrg}
                  onClick={handleQuickCreateOrg}
                  className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-60"
                >
                  {creatingOrg ? 'Creating…' : `Save ${targetOrgType}`}
                </button>
              </div>
            </div>
          )}

          {(targetOrgType === 'vendor' || targetOrgType === 'subvendor') && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              <span className="font-semibold">Rate Card Isolation Enforced:</span>{' '}
              {targetOrgType === 'vendor'
                ? 'Vendor portal users can only access their own Vendor rate cards and their Sub-vendors’ rate cards. Client rate cards are hidden at both UI and Firestore rule level.'
                : 'Sub-vendor portal users can only access their own Sub-vendor rate cards. Both Client and parent Vendor rate cards are blocked at UI and Firestore rule level.'}
            </div>
          )}

          {selectedRole === 'SUPERVISOR_DISPATCHER' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Supervisor Alert & Control Desk Scope (Optional)
                </p>
                <p className="text-[11px] text-slate-500">
                  Leave empty to receive Cab Free & SOS alerts across all clients and vendors, or restrict to specific accounts.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-[11px] font-medium text-slate-700 mb-1.5">
                    Assigned Clients ({assignedClientIds.length === 0 ? 'All' : assignedClientIds.length})
                  </p>
                  <div className="max-h-28 overflow-y-auto rounded-md border border-slate-200 bg-white p-2 space-y-1">
                    {clients.filter((c) => !c.isDeleted).map((c) => {
                      const checked = assignedClientIds.includes(c.id);
                      return (
                        <label key={c.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setAssignedClientIds((prev) =>
                                e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                              )
                            }
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                          />
                          <span className="truncate">{c.name} ({c.code})</span>
                        </label>
                      );
                    })}
                    {clients.length === 0 && (
                      <p className="text-[11px] text-slate-400">No clients configured</p>
                    )}
                  </div>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-slate-700 mb-1.5">
                    Assigned Vendors ({assignedVendorIds.length === 0 ? 'All' : assignedVendorIds.length})
                  </p>
                  <div className="max-h-28 overflow-y-auto rounded-md border border-slate-200 bg-white p-2 space-y-1">
                    {primaryVendors.map((v) => {
                      const checked = assignedVendorIds.includes(v.id);
                      return (
                        <label key={v.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setAssignedVendorIds((prev) =>
                                e.target.checked ? [...prev, v.id] : prev.filter((id) => id !== v.id)
                              )
                            }
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                          />
                          <span className="truncate">{v.legalName} ({v.code})</span>
                        </label>
                      );
                    })}
                    {primaryVendors.length === 0 && (
                      <p className="text-[11px] text-slate-400">No vendors configured</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Granular Permission Matrix */}
          <PermissionMatrixGrid
            value={permissions}
            role={selectedRole}
            onChange={setPermissions}
            maxAllowed={maxAllowedMatrix}
          />

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {submitting
                ? 'Saving…'
                : mode === 'create'
                ? 'Send Invite & Save Rights'
                : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
