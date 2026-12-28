import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { X } from 'lucide-react';
import { useDefaultLocation } from '../../context/LocationContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { NCR_STANDARD_ZONES_DISPLAY } from '../../lib/locationDefaults';
import { createZone, updateZone } from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';
import type { ZoneRecord } from '../../types/masters';

const zoneSchema = z.object({
  clientId: z.string().trim().min(1, 'Select a client'),
  city: z.string().trim().max(80).optional().default(''),
  name: z.string().trim().min(2, 'Zone name required').max(100),
  code: z
    .string()
    .trim()
    .min(2, 'Code min 2 chars')
    .max(24)
    .regex(/^[A-Za-z0-9_-]+$/, 'Alphanumeric, _ and - only'),
  description: z.string().trim().max(250).optional().default(''),
  pincodesText: z.string().optional().default(''),
  areasText: z.string().optional().default(''),
  minKm: z.coerce.number().min(0).max(500).default(0),
  maxKm: z.coerce.number().min(0).max(500).default(15),
  pricingModel: z.enum(['SITE_TO_ZONE', 'ZONE_TO_ZONE']).default('SITE_TO_ZONE'),
  guardMandatory: z.boolean().default(false),
  status: z.enum(['active', 'inactive']),
});

type ZoneFormValues = z.infer<typeof zoneSchema>;

interface ZoneFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  actorUid: string;
  editingZone: ZoneRecord | null;
  clients: ClientRecord[];
  onSaved: () => Promise<void>;
  onClose: () => void;
}

export const ZoneFormModal: React.FC<ZoneFormModalProps> = ({
  isOpen,
  mode,
  actorUid,
  editingZone,
  clients,
  onSaved,
  onClose,
}) => {
  const { showToast } = useToast();
  const { location: defaultLocation } = useDefaultLocation();
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<ZoneFormValues>({
    resolver: zodResolver(zoneSchema) as never,
    defaultValues: {
      clientId: clients[0]?.id || '',
      city: '',
      name: '',
      code: '',
      description: '',
      pincodesText: '',
      areasText: '',
      minKm: 0,
      maxKm: 12,
      pricingModel: 'SITE_TO_ZONE',
      guardMandatory: false,
      status: 'active',
    },
  });

  useEffect(() => {
    if (!isOpen) return;
    if (mode === 'edit' && editingZone) {
      reset({
        clientId: editingZone.clientId,
        city: editingZone.city || '',
        name: editingZone.name,
        code: editingZone.code,
        description: editingZone.description || '',
        pincodesText: (editingZone.pincodes || []).join(', '),
        areasText: (editingZone.areas || []).join(', '),
        minKm: editingZone.distanceBand?.minKm ?? 0,
        maxKm: editingZone.distanceBand?.maxKm ?? 15,
        pricingModel: editingZone.pricingModel || 'SITE_TO_ZONE',
        guardMandatory: Boolean(editingZone.guardMandatory),
        status: editingZone.status,
      });
    } else {
      reset({
        clientId: clients[0]?.id || '',
        city: '',
        name: '',
        code: '',
        description: '',
        pincodesText: '',
        areasText: '',
        minKm: 0,
        maxKm: 12,
        pricingModel: 'SITE_TO_ZONE',
        guardMandatory: false,
        status: 'active',
      });
    }
  }, [isOpen, mode, editingZone, clients, reset]);

  const onSubmit = async (values: ZoneFormValues) => {
    setSubmitting(true);
    try {
      const pincodes = (values.pincodesText || '')
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const areas = (values.areasText || '')
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const payload = {
        clientId: values.clientId,
        city: values.city,
        name: values.name,
        code: values.code,
        description: values.description,
        pincodes,
        areas,
        distanceBand: { minKm: values.minKm, maxKm: values.maxKm },
        pricingModel: values.pricingModel,
        guardMandatory: Boolean(values.guardMandatory),
        status: values.status,
      };
      if (mode === 'create') {
        await createZone(actorUid, payload);
        showToast({ variant: 'success', title: 'Zone created' });
      } else if (editingZone) {
        await updateZone(actorUid, editingZone.id, payload);
        showToast({ variant: 'success', title: 'Zone updated' });
      }
      await onSaved();
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save zone',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 p-4 overflow-y-auto backdrop-blur-[1px]">
      <div className="my-8 w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            {mode === 'create' ? 'Add Zone' : `Edit Zone · ${editingZone?.name}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {mode === 'create' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <div className="mb-1.5 text-[11px] font-semibold text-slate-600">
                Quick-fill Standard NCR Zone
              </div>
              <div className="flex flex-wrap gap-1.5">
                {NCR_STANDARD_ZONES_DISPLAY.map((spec) => (
                  <button
                    key={spec.code}
                    type="button"
                    onClick={() => {
                      setValue('city', spec.city, { shouldValidate: true });
                      setValue('name', spec.name, { shouldValidate: true });
                      setValue('code', spec.code, { shouldValidate: true });
                      setValue('description', spec.description);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-teal-500 hover:bg-teal-50 hover:text-teal-800"
                  >
                    <span className="font-mono font-semibold">{spec.code}</span> · {spec.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Client *</label>
              <select
                {...register('clientId')}
                disabled={mode === 'edit'}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
              >
                <option value="">Select client…</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
              {errors.clientId && (
                <p className="mt-1 text-xs text-red-600">{errors.clientId.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">City</label>
              <input
                type="text"
                {...register('city')}
                placeholder={`e.g. ${defaultLocation.label}`}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Zone Name *</label>
              <input
                type="text"
                {...register('name')}
                placeholder="e.g. Zone A - Core ORR"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Zone Code *</label>
              <input
                type="text"
                {...register('code')}
                placeholder="ZONE_A"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase font-mono"
              />
              {errors.code && <p className="mt-1 text-xs text-red-600">{errors.code.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Distance Band Min (km)
              </label>
              <input
                type="number"
                step="0.5"
                {...register('minKm')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Distance Band Max (km)
              </label>
              <input
                type="number"
                step="0.5"
                {...register('maxKm')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Pricing Model</label>
              <select
                {...register('pricingModel')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="SITE_TO_ZONE">Site-to-Zone (Home vs Campus)</option>
                <option value="ZONE_TO_ZONE">Zone-to-Zone (Origin Zone to Dest Zone)</option>
              </select>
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

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Pincodes (comma or newline separated)
              </label>
              <textarea
                rows={2}
                {...register('pincodesText')}
                placeholder={defaultLocation.samplePincodes.slice(0, 3).join(', ')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Areas / Localities (comma or newline separated)
              </label>
              <textarea
                rows={2}
                {...register('areasText')}
                placeholder={defaultLocation.sampleLocalities.slice(0, 3).join(', ')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">Description</label>
              <input
                type="text"
                {...register('description')}
                placeholder="Optional zone coverage notes…"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  {...register('guardMandatory')}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  <strong className="block text-xs font-semibold text-slate-900">
                    Mandatory Guard Zone
                  </strong>
                  <span className="text-[11px] text-slate-500">
                    Automatically marks all routes serving this zone as Guard Required.
                  </span>
                </span>
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {submitting ? 'Saving…' : mode === 'create' ? 'Create Zone' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
