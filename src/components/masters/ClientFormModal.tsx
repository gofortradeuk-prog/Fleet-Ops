import React, { useEffect, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Trash2, Upload, X } from 'lucide-react';
import { useDefaultLocation } from '../../context/LocationContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  DEFAULT_CITY_OPTIONS,
  LOCATION_DEFAULTS,
  type DefaultCityCode,
} from '../../lib/locationDefaults';
import { createClient, updateClient, uploadClientLogo } from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';

const contactSchema = z.object({
  name: z.string().trim().min(1, 'Name required').max(80),
  email: z.string().trim().email('Valid email').max(120),
  phone: z.string().trim().min(6, 'Phone required').max(24),
  designation: z.string().trim().max(60).optional().default(''),
});

const clientSchema = z.object({
  name: z.string().trim().min(2, 'Client name is required').max(120),
  code: z
    .string()
    .trim()
    .min(2, 'Code min 2 chars')
    .max(24)
    .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, _ and - only'),
  gst: z.string().trim().max(20).optional().default(''),
  pan: z.string().trim().max(16).optional().default(''),
  address: z.string().trim().max(300).optional().default(''),
  billingCycle: z.string().trim().max(32).default('Monthly'),
  paymentTermsDays: z.coerce.number().min(0).max(365).default(30),
  invoicePrefix: z.string().trim().max(16).optional().default(''),
  logoUrl: z.string().trim().max(512).optional().default(''),
  city: z.enum(['', 'DELHI', 'GURUGRAM', 'NOIDA', 'FARIDABAD']).optional().default(''),
  status: z.enum(['active', 'inactive']),
  contactPersons: z.array(contactSchema).max(10).default([]),
});

type ClientFormValues = z.infer<typeof clientSchema>;

interface ClientFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  actorUid: string;
  editingClient: ClientRecord | null;
  onSaved: () => Promise<void>;
  onClose: () => void;
}

export const ClientFormModal: React.FC<ClientFormModalProps> = ({
  isOpen,
  mode,
  actorUid,
  editingClient,
  onSaved,
  onClose,
}) => {
  const { showToast } = useToast();
  const { location: defaultLocation } = useDefaultLocation();
  const [submitting, setSubmitting] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<ClientFormValues>({
    resolver: zodResolver(clientSchema) as never,
    defaultValues: {
      name: '',
      code: '',
      gst: '',
      pan: '',
      address: '',
      billingCycle: 'Monthly',
      paymentTermsDays: 30,
      invoicePrefix: '',
      logoUrl: '',
      city: '',
      status: 'active',
      contactPersons: [],
    },
  });

  const { fields, append, remove } = useFieldArray({
    control,
    name: 'contactPersons',
  });

  const logoUrl = watch('logoUrl');

  useEffect(() => {
    if (!isOpen) return;
    if (mode === 'edit' && editingClient) {
      reset({
        name: editingClient.name,
        code: editingClient.code,
        gst: editingClient.gst || '',
        pan: editingClient.pan || '',
        address: editingClient.address || '',
        billingCycle: editingClient.billingCycle || 'Monthly',
        paymentTermsDays: editingClient.paymentTermsDays ?? 30,
        invoicePrefix: editingClient.invoicePrefix || '',
        logoUrl: editingClient.logoUrl || '',
        city: editingClient.city || '',
        status: editingClient.status,
        contactPersons: editingClient.contactPersons || [],
      });
    } else {
      reset({
        name: '',
        code: '',
        gst: '',
        pan: '',
        address: '',
        billingCycle: 'Monthly',
        paymentTermsDays: 30,
        invoicePrefix: '',
        logoUrl: '',
        city: '',
        status: 'active',
        contactPersons: [{ name: '', email: '', phone: '', designation: 'Transport SPOC' }],
      });
    }
  }, [isOpen, mode, editingClient, reset]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    try {
      const targetId = editingClient?.id || `draft_${Date.now().toString(36)}`;
      const url = await uploadClientLogo(targetId, file);
      setValue('logoUrl', url, { shouldDirty: true });
      showToast({ variant: 'success', title: 'Logo uploaded' });
    } catch (err) {
      showToast({
        variant: 'warning',
        title: 'Storage upload unavailable',
        description: `${extractFriendlyErrorMessage(err)} You can paste a direct logo URL instead.`,
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  const onSubmit = async (values: ClientFormValues) => {
    setSubmitting(true);
    try {
      const payload = {
        ...values,
        city: (values.city || null) as DefaultCityCode | null,
        paymentTerms: `${values.paymentTermsDays} Days`,
      };
      if (mode === 'create') {
        await createClient(actorUid, payload);
        showToast({ variant: 'success', title: 'Client created' });
      } else if (editingClient) {
        await updateClient(actorUid, editingClient.id, payload);
        showToast({ variant: 'success', title: 'Client updated' });
      }
      await onSaved();
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save client',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 p-4 overflow-y-auto backdrop-blur-[1px]">
      <div className="my-8 w-full max-w-3xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {mode === 'create' ? 'Add Client' : `Edit Client · ${editingClient?.name}`}
            </h2>
            <p className="text-xs text-slate-500">
              Corporate billing profile, tax registration, and primary contacts.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">Client Name *</label>
              <input
                type="text"
                {...register('name')}
                placeholder="e.g. Acme Technologies Pvt Ltd"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Client Code *</label>
              <input
                type="text"
                {...register('code')}
                placeholder="ACME01"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase font-mono"
              />
              {errors.code && <p className="mt-1 text-xs text-red-600">{errors.code.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">GST Number</label>
              <input
                type="text"
                {...register('gst')}
                placeholder={`${defaultLocation.gstStateCode}AABCA1234D1Z5`}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">PAN</label>
              <input
                type="text"
                {...register('pan')}
                placeholder="AABCA1234D"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Invoice Prefix</label>
              <input
                type="text"
                {...register('invoicePrefix')}
                placeholder="ACME"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Billing Cycle</label>
              <select
                {...register('billingCycle')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="Monthly">Monthly</option>
                <option value="Fortnightly">Fortnightly</option>
                <option value="Weekly">Weekly</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Payment Terms (Days)</label>
              <input
                type="number"
                {...register('paymentTermsDays')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Status *</label>
              <select
                {...register('status')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                City Override (Optional)
              </label>
              <select
                {...register('city')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Use global default ({defaultLocation.label})</option>
                {DEFAULT_CITY_OPTIONS.map((code) => (
                  <option key={code} value={code}>
                    {LOCATION_DEFAULTS[code].label} ({LOCATION_DEFAULTS[code].state})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700">Billing Address</label>
              <textarea
                rows={2}
                {...register('address')}
                placeholder="Registered billing address with pincode…"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700">Client Logo</label>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                {logoUrl && (
                  <img
                    src={logoUrl}
                    alt="Client logo preview"
                    referrerPolicy="no-referrer"
                    className="h-10 w-10 rounded-lg border border-slate-200 object-contain bg-slate-50"
                  />
                )}
                <input
                  type="url"
                  {...register('logoUrl')}
                  placeholder="https://… or upload image"
                  className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingLogo ? 'Uploading…' : 'Upload Logo'}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Contact Persons */}
          <div className="rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">Contact Persons</h3>
              <button
                type="button"
                onClick={() =>
                  append({ name: '', email: '', phone: '', designation: '' })
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 hover:text-teal-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Contact
              </button>
            </div>
            {fields.length === 0 ? (
              <p className="text-xs text-slate-500">No contact persons added yet.</p>
            ) : (
              <div className="space-y-2.5">
                {fields.map((field, index) => (
                  <div
                    key={field.id}
                    className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-start"
                  >
                    <input
                      {...register(`contactPersons.${index}.name`)}
                      placeholder="Contact Name *"
                      className="sm:col-span-3 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      {...register(`contactPersons.${index}.email`)}
                      placeholder="Email *"
                      className="sm:col-span-4 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      {...register(`contactPersons.${index}.phone`)}
                      placeholder="Phone *"
                      className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      {...register(`contactPersons.${index}.designation`)}
                      placeholder="Designation"
                      className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => remove(index)}
                      className="sm:col-span-1 flex h-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label="Remove contact"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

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
              {submitting ? 'Saving…' : mode === 'create' ? 'Create Client' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
