import React, { useState } from 'react';
import { AlertOctagon, PhoneCall, Radio, X } from 'lucide-react';

interface DriverSosModalProps {
  isOpen: boolean;
  emergencyPhones: string[];
  sosActive: boolean;
  busy: boolean;
  onTriggerSos: (note: string) => Promise<void>;
  onClose: () => void;
}

export const DriverSosModal: React.FC<DriverSosModalProps> = ({
  isOpen,
  emergencyPhones,
  sosActive,
  busy,
  onTriggerSos,
  onClose,
}) => {
  const [note, setNote] = useState('');

  if (!isOpen) return null;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    await onTriggerSos(note.trim());
    setNote('');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-end sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-rose-200 w-full max-w-md p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-rose-700 font-bold text-base">
            <AlertOctagon className="w-5 h-5" />
            Emergency SOS
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {sosActive ? (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 space-y-2 text-xs text-rose-900">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Radio className="w-4 h-4 text-rose-600 animate-pulse" />
              SOS Alert Sent — Live GPS Streaming
            </div>
            <p>
              Control room has received your high-priority emergency alert with your live GPS
              location.
            </p>
          </div>
        ) : (
          <form onSubmit={(e) => void handleConfirm(e)} className="space-y-3">
            <p className="text-xs text-slate-700">
              Pressing Send SOS triggers a <strong>CRITICAL</strong> alert on the Control Desk and
              streams your live GPS coordinates.
            </p>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional emergency note (e.g. accident, breakdown)..."
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[54px] rounded-xl bg-rose-600 text-white text-base font-bold tracking-wide hover:bg-rose-700 disabled:opacity-50"
            >
              {busy ? 'Sending SOS...' : 'CONFIRM & SEND SOS NOW'}
            </button>
          </form>
        )}

        <div className="space-y-2 pt-2 border-t border-slate-100">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Emergency Control Room Numbers
          </div>
          {emergencyPhones.length === 0 ? (
            <a
              href="tel:112"
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-slate-50 px-4 flex items-center justify-between text-sm font-bold text-slate-900"
            >
              <span>National Emergency Helpline</span>
              <span className="inline-flex items-center gap-1.5 font-mono text-rose-700">
                <PhoneCall className="w-4 h-4" />
                112
              </span>
            </a>
          ) : (
            emergencyPhones.map((phone) => (
              <a
                key={phone}
                href={`tel:${phone}`}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-slate-50 px-4 flex items-center justify-between text-sm font-bold text-slate-900"
              >
                <span>Control Room</span>
                <span className="inline-flex items-center gap-1.5 font-mono text-rose-700">
                  <PhoneCall className="w-4 h-4" />
                  {phone}
                </span>
              </a>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
