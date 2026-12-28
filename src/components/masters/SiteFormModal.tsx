import React, { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { getDefaultLocation, getEffectiveCityForClient } from '../../lib/locationDefaults';
import { createSite, updateSite } from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../../types/masters';

const siteSchema = z.object({
  clientId: z.string().trim().min(1, 'Select a client'),
  name: z.string().trim().min(2, 'Site name is required').max(120),
  address: z.string().trim().min(2, 'Address is required').max(300),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  zoneId: z.string().trim().optional().default(''),
  shiftIds: z.array(z.string()).default([]),
  escortMandatoryNight: z.boolean().default(true),
  femaleLastDropGuard: z.boolean().default(true),
  otpBoardingRequired: z.boolean().default(true),
  geofenceRadiusMeters: z.coerce.number().min(50).max(5000).default(250),
  notes: z.string().trim().max(250).optional().default(''),
  status: z.enum(['active', 'inactive']),
});

type SiteFormValues = z.infer<typeof siteSchema>;

interface SiteFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  actorUid: string;
  editingSite: SiteRecord | null;
  clients: ClientRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  onSaved: () => Promise<void>;
  onClose: () => void;
}

export const SiteFormModal: React.FC<SiteFormModalProps> = ({
  isOpen,
  mode,
  actorUid,
  editingSite,
  clients,
  zones,
  shifts,
  onSaved,
  onClose,
}) => {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<SiteFormValues>({
    resolver: zodResolver(siteSchema) as never,
    defaultValues: {
      clientId: clients[0]?.id || '',
      name: '',
      address: '',
      lat: getDefaultLocation().center.lat,
      lng: getDefaultLocation().center.lng,
      zoneId: '',
      shiftIds: [],
      escortMandatoryNight: true,
      femaleLastDropGuard: true,
      otpBoardingRequired: true,
      geofenceRadiusMeters: 250,
      notes: '',
      status: 'active',
    },
  });

  const selectedClientId = watch('clientId');
  const selectedShiftIds = watch('shiftIds');

  const clientZones = useMemo(
    () => zones.filter((z) => z.clientId === selectedClientId),
    [zones, selectedClientId]
  );
  const clientShifts = useMemo(
    () => shifts.filter((s) => s.clientId === selectedClientId),
    [shifts, selectedClientId]
  );

  useEffect(() => {
    if (!isOpen) return;
    if (mode === 'edit' && editingSite) {
      reset({
        clientId: editingSite.clientId,
        name: editingSite.name,
        address: editingSite.address,
        lat: editingSite.lat,
        lng: editingSite.lng,
        zoneId: editingSite.zoneId || '',
        shiftIds: editingSite.shiftIds || [],
        escortMandatoryNight: editingSite.rules?.escortMandatoryNight ?? true,
        femaleLastDropGuard: editingSite.rules?.femaleLastDropGuard ?? true,
        otpBoardingRequired: editingSite.rules?.otpBoardingRequired ?? true,
        geofenceRadiusMeters: editingSite.rules?.geofenceRadiusMeters ?? 250,
        notes: editingSite.rules?.notes || '',
        status: editingSite.status,
      });
    } else {
      const firstClient = clients[0];
      const cityLoc = getEffectiveCityForClient(firstClient);
      reset({
        clientId: firstClient?.id || '',
        name: '',
        address: '',
        lat: cityLoc.center.lat,
        lng: cityLoc.center.lng,
        zoneId: '',
        shiftIds: [],
        escortMandatoryNight: true,
        femaleLastDropGuard: true,
        otpBoardingRequired: true,
        geofenceRadiusMeters: 250,
        notes: '',
        status: 'active',
      });
    }
  }, [isOpen, mode, editingSite, clients, reset]);

  const toggleShift = (shiftId: string) => {
    const exists = selectedShiftIds.includes(shiftId);
    setValue(
      'shiftIds',
      exists
        ? selectedShiftIds.filter((id) => id !== shiftId)
        : [...selectedShiftIds, shiftId]
    );
  };

  const onSubmit = async (values: SiteFormValues) => {
    setSubmitting(true);
    try {
      const payload = {
        clientId: values.clientId,
        name: values.name,
        address: values.address,
        lat: values.lat,
        lng: values.lng,
        zoneId: values.zoneId || '',
        shiftIds: values.shiftIds,
        rules: {
          escortMandatoryNight: values.escortMandatoryNight,
          femaleLastDropGuard: values.femaleLastDropGuard,
          otpBoardingRequired: values.otpBoardingRequired,
          geofenceRadiusMeters: values.geofenceRadiusMeters,
          notes: values.notes || '',
        },
        status: values.status,
      };
      if (mode === 'create') {
        await createSite(actorUid, payload);
        showToast({ variant: 'success', title: 'Site created' });
      } else if (editingSite) {
        await updateSite(actorUid, editingSite.id, payload);
        showToast({ variant: 'success', title: 'Site updated' });
      }
      await onSaved();
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save site',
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
            {mode === 'create' ? 'Add Site / Office' : `Edit Site · ${editingSite?.name}`}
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
              <label className="block text-xs font-medium text-slate-700">Site Name *</label>
              <input
                type="text"
                {...register('name')}
                placeholder={`e.g. ${getDefaultLocation().label} Campus B`}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">Address *</label>
              <input
                type="text"
                {...register('address')}
                placeholder="Campus street address & pincode"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {errors.address && (
                <p className="mt-1 text-xs text-red-600">{errors.address.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Latitude *</label>
              <input
                type="number"
                step="any"
                {...register('lat')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Longitude *</label>
              <input
                type="number"
                step="any"
                {...register('lng')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Campus Zone</label>
              <select
                {...register('zoneId')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Unassigned</option>
                {clientZones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name} ({z.code})
                  </option>
                ))}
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
          </div>

          {/* Working shifts */}
          <div className="rounded-lg border border-slate-200 p-3.5">
            <p className="text-xs font-semibold text-slate-800">Working Shifts</p>
            {clientShifts.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">
                No shifts configured for this client yet.
              </p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-3">
                {clientShifts.map((s) => (
                  <label key={s.id} className="inline-flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={selectedShiftIds.includes(s.id)}
                      onChange={() => toggleShift(s.id)}
                      className="rounded border-slate-300 text-teal-600"
                    />
                    {s.name} ({s.loginTime}–{s.logoutTime})
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Security & Guard Rules */}
          <div className="rounded-lg border border-slate-200 p-3.5 space-y-3">
            <p className="text-xs font-semibold text-slate-800">Security &amp; Guard Rules</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" {...register('escortMandatoryNight')} />
                Mandatory security guard on night trips
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" {...register('femaleLastDropGuard')} />
                Female passenger never first-pickup / last-drop alone
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" {...register('otpBoardingRequired')} />
                Require passenger OTP / PIN on boarding
              </label>
              <div className="flex items-center gap-2">
                <span>Geofence (m):</span>
                <input
                  type="number"
                  {...register('geofenceRadiusMeters')}
                  className="w-24 rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                />
              </div>
            </div>
            <input
              type="text"
              {...register('notes')}
              placeholder="Additional site security instructions…"
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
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
              {submitting ? 'Saving…' : mode === 'create' ? 'Create Site' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
