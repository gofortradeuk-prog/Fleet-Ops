import React, { useMemo, useState } from 'react';
import { Copy, X } from 'lucide-react';
import { applyPercentageUplift } from '../../services/rateCards.service';
import type { RateCardRecord } from '../../types/rateCard';

interface CopyRateCardModalProps {
  isOpen: boolean;
  sourceCards: RateCardRecord[];
  partyLabelMap: Record<string, string>;
  onApplyCopy: (params: {
    sourceCard: RateCardRecord;
    upliftPct: number;
    slabs: RateCardRecord['slabs'];
    distanceSlabs: NonNullable<RateCardRecord['distanceSlabs']>;
    extraPerKm: number;
  }) => void;
  onClose: () => void;
}

export const CopyRateCardModal: React.FC<CopyRateCardModalProps> = ({
  isOpen,
  sourceCards,
  partyLabelMap,
  onApplyCopy,
  onClose,
}) => {
  const [selectedSourceId, setSelectedSourceId] = useState('');
  const [upliftPct, setUpliftPct] = useState('-20');

  const usableSources = useMemo(
    () => sourceCards.filter((c) => !c.isDeleted),
    [sourceCards]
  );

  const selectedCard = useMemo(
    () => usableSources.find((c) => c.id === selectedSourceId) ?? usableSources[0] ?? null,
    [usableSources, selectedSourceId]
  );

  if (!isOpen) return null;

  const pctNum = Number(upliftPct) || 0;
  const sampleBase = selectedCard?.slabs?.[0]?.rate ?? 1000;
  const sampleAdjusted = Math.max(0, Math.round(sampleBase * (1 + pctNum / 100)));

  const handleConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCard) return;
    const adjusted = applyPercentageUplift(
      selectedCard.slabs || [],
      selectedCard.distanceSlabs || [],
      selectedCard.extraPerKm || 0,
      pctNum
    );
    onApplyCopy({
      sourceCard: selectedCard,
      upliftPct: pctNum,
      ...adjusted,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Copy className="h-4 w-4 text-slate-700" />
            <h3 className="font-display text-base font-semibold text-slate-900">
              Copy Slabs from Another Rate Card
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleConfirm} className="p-5 space-y-4">
          {usableSources.length === 0 ? (
            <p className="text-xs text-slate-500">
              No existing rate cards available to copy from.
            </p>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Source Rate Card *
                </label>
                <select
                  value={selectedCard?.id ?? ''}
                  onChange={(e) => setSelectedSourceId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {usableSources.map((rc) => (
                    <option key={rc.id} value={rc.id}>
                      [{rc.type}] {rc.name} · v{rc.version} ({partyLabelMap[rc.partyId] || rc.partyId}) —{' '}
                      {rc.slabs?.length ?? 0} slabs
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Percentage Adjustment / Uplift (%)
                </label>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Use negative values (e.g. <span className="font-mono">-20</span>) for a 20%
                  discount from a Client card, or positive (e.g.{' '}
                  <span className="font-mono">+15</span>) for a markup.
                </p>
                <input
                  type="number"
                  step="0.5"
                  min={-95}
                  max={500}
                  value={upliftPct}
                  onChange={(e) => setUpliftPct(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </div>

              {selectedCard && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                  <div className="font-medium text-slate-900">
                    Preview ({selectedCard.slabs?.length ?? 0} zone slabs ·{' '}
                    {selectedCard.distanceSlabs?.length ?? 0} distance slabs)
                  </div>
                  <div className="tabular-nums">
                    Sample slab: ₹{sampleBase.toLocaleString()} →{' '}
                    <span className="font-semibold text-slate-900">
                      ₹{sampleAdjusted.toLocaleString()}
                    </span>{' '}
                    ({pctNum >= 0 ? `+${pctNum}%` : `${pctNum}%`})
                  </div>
                </div>
              )}
            </>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedCard}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Apply Copied Slabs
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
