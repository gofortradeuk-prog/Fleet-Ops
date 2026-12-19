import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { createShift, updateShift } from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';
import type { ShiftRecord } from '../../types/masters';

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const shiftSchema = z.object({
  clientId: z.string().trim().min(1, 'Select a client'),
  name: z.string().trim().min(2, 'Shift name required').max(80),
  loginTime: z.string().trim().min(4, 'Login time required').max(10),
  logoutTime: z.string().trim().min(4, 'Logout time required').max(10),
  tripType: z.enum(['PICKUP', 'DROP', 'BOTH']),
  nightFlag: z.boolean().default(false),
  days: z.array(z.string()).min(1, 'Select at least one day'),
  bufferMinutes: z.coerce.number().min(0).max(240).default(30),
  status: z.enum(['active', 'inactive']),
});

type ShiftFormValues = z.infer<typeof shiftSchema>;

function isNightWindow(login: string, logout: string): boolean {
  const toHour = (hhmm: string) => Number(hhmm.split(':')[0] ?? 0);
  const inH = toHour(login);
  const outH = toHour(logout);
  return inH >= 20 || inH < 6 || outH >= 22 || outH <= 6;
}

interface ShiftFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  actorUid: string;
  editingShift: ShiftRecord | null;
  clients: ClientRecord[];
  onSaved: () => Promise<void>;
  onClose: () => void;
}

export const ShiftFormModal: React.FC<ShiftFormModalProps> = ({
  isOpen,
  mode,
  actorUid,
  editingShift,
  clients,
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
  } = useForm<ShiftFormValues>({
    resolver: zodResolver(shiftSchema) as never,
    defaultValues: {
      clientId: clients[0]?.id || '',
      name: '',
      loginTime: '09:00',
      logoutTime: '18:00',
      tripType: 'BOTH',
      nightFlag: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      bufferMinutes: 30,
      status: 'active',
    },
  });

  const selectedDays = watch('days');
  const loginTime = watch('loginTime');
  const logoutTime = watch('logoutTime');

  useEffect(() => {
    if (!isOpen) return;
    if (mode === 'edit' && editingShift) {
      reset({
        clientId: editingShift.clientId,
        name: editingShift.name,
        loginTime: editingShift.loginTime,
        logoutTime: editingShift.logoutTime,
        tripType: editingShift.tripType,
        nightFlag: editingShift.nightFlag,
        days: editingShift.days || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        bufferMinutes: editingShift.bufferMinutes ?? 30,
        status: editingShift.status,
      });
    } else {
      reset({
        clientId: clients[0]?.id || '',
        name: '',
        loginTime: '09:00',
        logoutTime: '18:00',
        tripType: 'BOTH',
        nightFlag: false,
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        bufferMinutes: 30,
        status: 'active',
      });
    }
  }, [isOpen, mode, editingShift, clients, reset]);

  useEffect(() => {
    if (mode === 'create') {
      setValue('nightFlag', isNightWindow(loginTime, logoutTime));
    }
  }, [loginTime, logoutTime, mode, setValue]);

  const toggleDay = (day: string) => {
    const exists = selectedDays.includes(day);
    setValue('days', exists ? selectedDays.filter((d) => d !== day) : [...selectedDays, day], {
      shouldValidate: true,
    });
  };

  const onSubmit = async (values: ShiftFormValues) => {
    setSubmitting(true);
    try {
      if (mode === 'create') {
        await createShift(actorUid, values);
        showToast({ variant: 'success', title: 'Shift created' });
      } else if (editingShift) {
        await updateShift(actorUid, editingShift.id, values);
        showToast({ variant: 'success', title: 'Shift updated' });
      }
      await onSaved();
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save shift',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 p-4 overflow-y-auto backdrop-blur-[1px]">
      <div className="my-8 w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            {mode === 'create' ? 'Add Shift' : `Edit Shift · ${editingShift?.name}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-4">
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
              <label className="block text-xs font-medium text-slate-700">Shift Name *</label>
              <input
                type="text"
                {...register('name')}
                placeholder="e.g. Morning General"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Login Time *</label>
              <input
                type="time"
                {...register('loginTime')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Logout Time *</label>
              <input
                type="time"
                {...register('logoutTime')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Trip Type *</label>
              <select
                {...register('tripType')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="PICKUP">Pickup Only</option>
                <option value="DROP">Drop Only</option>
                <option value="BOTH">Both (Pickup & Drop)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Buffer Before Shift (mins)
              </label>
              <input
                type="number"
                {...register('bufferMinutes')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">
              Days of Week *
            </label>
            <div className="flex flex-wrap gap-2">
              {WEEK_DAYS.map((day) => {
                const active = selectedDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleDay(day)}
                    className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-teal-600 bg-teal-50 text-teal-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
            {errors.days && <p className="mt-1 text-xs text-red-600">{errors.days.message}</p>}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-center pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
              <input type="checkbox" {...register('nightFlag')} />
              Night-shift flag (10 PM – 6 AM / Escort rules apply)
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-700">Status</label>
              <select
                {...register('status')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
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
              {submitting ? 'Saving…' : mode === 'create' ? 'Create Shift' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
