import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Lock,
  Play,
  Unlock,
} from 'lucide-react';
import type { BandFleetGapRow, GroupedTimeBand } from '../../lib/timeBands';
import type { RosterDirection } from '../../types/roster';

interface TimeBandsPanelProps {
  bands: GroupedTimeBand[];
  bandGaps: BandFleetGapRow[];
  direction: RosterDirection;
  bandWidthMin: number;
  selectedBandId: string;
  canMutate: boolean;
  busyAction: string | null;
  onSelectBand: (bandId: string) => void;
  onGenerateBand: (bandId: string) => void;
  onToggleLockBand: (bandId: string) => void;
}

export const TimeBandsPanel: React.FC<TimeBandsPanelProps> = ({
  bands,
  bandGaps,
  direction,
  bandWidthMin,
  selectedBandId,
  canMutate,
  busyAction,
  onSelectBand,
  onGenerateBand,
  onToggleLockBand,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  if (bands.length === 0) return null;

  const gapById = new Map(bandGaps.map((g) => [g.bandId, g]));
  const totalShortfall = bandGaps.reduce((s, g) => s + g.shortfall, 0);
  const dirLabel = direction === 'PICKUP' ? 'LOGIN' : 'LOGOUT';
  const refLabel = direction === 'PICKUP' ? 'earliest' : 'latest';

  return (
    <div className="rounded-xl border border-teal-200 bg-white overflow-hidden shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-100 bg-teal-50/70 px-4 py-2.5">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 text-left text-xs font-bold text-teal-950"
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4 text-teal-700" />
          ) : (
            <ChevronDown className="h-4 w-4 text-teal-700" />
          )}
          <Clock className="h-4 w-4 text-teal-700" />
          <span>
            {dirLabel} Time Bands ({bands.length})
          </span>
          <span className="font-normal text-teal-800">
            · {bandWidthMin} min width · ref time = {refLabel} shift in band
          </span>
          {totalShortfall > 0 && (
            <span className="rounded bg-rose-100 border border-rose-200 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
              {totalShortfall} cab(s) short
            </span>
          )}
        </button>

        <div className="flex items-center gap-2">
          {selectedBandId && (
            <button
              type="button"
              onClick={() => onSelectBand('')}
              className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-50"
            >
              Show All Bands
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="divide-y divide-slate-100">
          {bands.map((b) => {
            const gap = gapById.get(b.bandId);
            const isSelected = selectedBandId === b.bandId;
            return (
              <div
                key={b.bandId}
                className={`flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 text-xs transition-colors ${
                  isSelected ? 'bg-teal-50/60' : 'hover:bg-slate-50/80'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectBand(isSelected ? '' : b.bandId)}
                    className={`rounded-lg border px-2.5 py-1 font-mono font-bold transition-colors ${
                      isSelected
                        ? 'border-teal-600 bg-teal-700 text-white'
                        : 'border-slate-300 bg-white text-slate-900 hover:border-teal-500'
                    }`}
                    title="Filter routes by this time band"
                  >
                    {b.referenceTime}
                  </button>
                  <span className="text-[11px] text-slate-500">
                    ({b.minTime === b.maxTime ? b.minTime : `${b.minTime}–${b.maxTime}`})
                  </span>
                  {b.nightFlag && (
                    <span className="rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                      Night
                    </span>
                  )}
                  {b.locked && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800">
                      <Lock className="h-2.5 w-2.5" />
                      Locked
                    </span>
                  )}
                  <span className="text-slate-700 font-medium tabular-nums">
                    {b.employeeCount} emp · {gap?.routesCount ?? 0} route(s) ·{' '}
                    {gap?.cabsAllocated ?? 0} cab(s) allocated
                  </span>
                  {gap && gap.shortfall > 0 && (
                    <span className="rounded bg-rose-50 border border-rose-200 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 tabular-nums">
                      -{gap.shortfall} short
                    </span>
                  )}
                </div>

                {canMutate && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction !== null || Boolean(b.locked)}
                      onClick={() => onGenerateBand(b.bandId)}
                      className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-40"
                    >
                      <Play className="h-3 w-3" />
                      Generate band
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => onToggleLockBand(b.bandId)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                        b.locked
                          ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {b.locked ? (
                        <>
                          <Unlock className="h-3 w-3" />
                          Unlock band
                        </>
                      ) : (
                        <>
                          <Lock className="h-3 w-3" />
                          Lock band
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
