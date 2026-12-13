import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { createVehicleType, updateVehicleType } from '../../services/masters.service';
import type { VehicleTypeRecord } from '../../types/masters';

const vehicleTypeSchema = z
  .object({
    name: z.string().trim().min(2, 'Name required').max(80),
    code: z
      .string()
      .trim()
      .min(2, 'Code min 2 chars')
      .max(24)
      .regex(/^[A-Za-z0-9_-]+$/, 'Alphanumeric, _ and - only'),
    totalSeats: z.coerce.number().min(1).max(80),
    usableSeats: z.coerce.number().min(1).max(80),
    fuelType: z.enum(['PETROL', 'DIESEL', 'CNG', 'EV', 'HYBRID']),
    ac: z.boolean().default(true),
    status: z.enum(['active', 'inactive']),
  })
  .refine((data) => data.usableSeats <= data.totalSeats, {
    message: 'Usable seats cannot exceed total seats',
    path: ['usableSeats'],
  });

type VehicleTypeFormValues = z.infer<typeof vehicleTypeSchema>;

interface VehicleTypeFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  actorUid: string;
  editingType: VehicleTypeRecord | null;
  onSaved: () => Promise<void>;
  onClose: () => void;
}

export const VehicleTypeFormModal: React.FC<VehicleTypeFormModalProps> = ({
  isOpen,
  mode,
  actorUid,
  editingType,
  onSaved,
  onClose,
}) => {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<VehicleTypeFormValues>({
    resolver: zodResolver(vehicleTypeSchema) as never,
    defaultValues: {
      name: '',
      code: '',
      totalSeats: 4,
      usableSeats: 3,
      fuelType: 'CNG',
      ac: true,
      status: 'active',
    },
  });

  useEffect(() => {
    if (!isOpen) return;
    if (mode === 'edit' && editingType) {
      reset({
        name: editingType.name,
        code: editingType.code,
        totalSeats: editingType.totalSeats,
        usableSeats: editingType.usableSeats,
        fuelType: editingType.fuelType,
        ac: editingType.ac,
        status: editingType.status,
      });
    } else {
      reset({
        name: '',
        code: '',
        totalSeats: 4,
        usableSeats: 3,
        fuelType: 'CNG',
        ac: true,
        status: 'active',
      });
    }
  }, [isOpen, mode, editingType, reset]);

  const onSubmit = async (values: VehicleTypeFormValues) => {
    setSubmitting(true);
    try {
      if (mode === 'create') {
        await createVehicleType(actorUid, values);
        showToast({ variant: 'success', title: 'Vehicle type created' });
      } else if (editingType) {
        await updateVehicleType(actorUid, editingType.id, values);
        showToast({ variant: 'success', title: 'Vehicle type updated' });
      }
      await onSaved();
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save vehicle type',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            {mode === 'create'
              ? 'Add Vehicle Type'
              : `Edit Vehicle Type · ${editingType?.name}`}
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
              <label className="block text-xs font-medium text-slate-700">Name *</label>
              <input
                type="text"
                {...register('name')}
                placeholder="e.g. Sedan (Dzire / Etios)"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Code *</label>
              <input
                type="text"
                {...register('code')}
                placeholder="SEDAN"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase font-mono"
              />
              {errors.code && <p className="mt-1 text-xs text-red-600">{errors.code.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Total Seats *</label>
              <input
                type="number"
                {...register('totalSeats')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Usable Employee Seats *
              </label>
              <input
                type="number"
                {...register('usableSeats')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
              {errors.usableSeats && (
                <p className="mt-1 text-xs text-red-600">{errors.usableSeats.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Fuel Type *</label>
              <select
                {...register('fuelType')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="PETROL">Petrol</option>
                <option value="DIESEL">Diesel</option>
                <option value="CNG">CNG</option>
                <option value="EV">Electric (EV)</option>
                <option value="HYBRID">Hybrid</option>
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

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
            <input type="checkbox" {...register('ac')} />
            Air-Conditioned (AC) vehicle
          </label>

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
              {submitting ? 'Saving…' : mode === 'create' ? 'Create Type' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
