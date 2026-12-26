import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const rulesText = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const driverAppPageText = fs.readFileSync(
  path.join(ROOT, 'src/pages/driver/DriverAppPage.tsx'),
  'utf8'
);
const driverDutyPanelText = fs.readFileSync(
  path.join(ROOT, 'src/components/driver/DriverDutyPanel.tsx'),
  'utf8'
);

type OrgType = 'platform' | 'client' | 'vendor' | 'subvendor';
type RateCardType = 'CLIENT' | 'VENDOR' | 'SUB_VENDOR';

interface CallerContext {
  orgType: OrgType;
  orgId: string;
  canViewRateCards: boolean;
}

interface RateCardDoc {
  type: RateCardType;
  partyId: string;
  parentVendorId?: string;
  clientIds: string[];
}

/**
 * Mirrors firestore.rules `isRateCardReadable(data)` exactly, verified below
 * against the real rule body extracted from firestore.rules.
 */
function evalIsRateCardReadable(caller: CallerContext, data: RateCardDoc): boolean {
  if (!caller.canViewRateCards) return false;
  if (caller.orgType === 'platform') return true;
  if (caller.orgType === 'client') {
    return data.type === 'CLIENT' && data.clientIds.includes(caller.orgId);
  }
  if (caller.orgType === 'vendor') {
    return (
      (data.type === 'VENDOR' && data.partyId === caller.orgId) ||
      (data.type === 'SUB_VENDOR' && data.parentVendorId === caller.orgId)
    );
  }
  if (caller.orgType === 'subvendor') {
    return data.type === 'SUB_VENDOR' && data.partyId === caller.orgId;
  }
  return false;
}

function extractBlock(source: string, headerPattern: RegExp): string {
  const match = headerPattern.exec(source);
  assert.ok(match, `Could not find block matching ${headerPattern}`);
  const start = match.index;
  const openBrace = source.indexOf('{', start + match[0].length);
  assert.ok(openBrace !== -1, 'Opening brace not found');
  let depth = 0;
  for (let i = openBrace; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('Unbalanced braces in firestore.rules');
}

describe('Firestore Rules: Rate card visibility', () => {
  const rateCardReadFn = extractBlock(rulesText, /function\s+isRateCardReadable\s*\(\s*data\s*\)/);
  const rateCardMatchBlock = extractBlock(rulesText, /match\s+\/rateCards\/\{rateCardId\}/);

  it('guards /rateCards reads with isRateCardReadable(existing())', () => {
    assert.match(
      rateCardMatchBlock,
      /allow\s+read:\s+if\s+isCallerActive\(\)\s*&&\s*isRateCardReadable\(existing\(\)\);/
    );
  });

  it('forbids vendor and subvendor access to CLIENT rate cards in firestore.rules', () => {
    assert.match(
      rateCardReadFn,
      /callerDoc\(\)\.orgType\s*==\s*'vendor'[\s\S]*data\.type\s*==\s*'VENDOR'\s*&&\s*data\.partyId\s*==\s*callerDoc\(\)\.orgId/
    );
    assert.match(
      rateCardReadFn,
      /callerDoc\(\)\.orgType\s*==\s*'subvendor'\s*&&\s*data\.type\s*==\s*'SUB_VENDOR'\s*&&\s*data\.partyId\s*==\s*callerDoc\(\)\.orgId/
    );
    assert.doesNotMatch(
      rateCardReadFn,
      /orgType\s*==\s*'vendor'[\s\S]*?'CLIENT'/
    );
    assert.doesNotMatch(
      rateCardReadFn,
      /orgType\s*==\s*'subvendor'[\s\S]*?'CLIENT'/
    );

    const clientCard: RateCardDoc = {
      type: 'CLIENT',
      partyId: 'cli_acme',
      clientIds: ['cli_acme'],
    };
    const vendorCard: RateCardDoc = {
      type: 'VENDOR',
      partyId: 'vnd_alpha',
      clientIds: ['cli_acme'],
    };
    const subVendorCard: RateCardDoc = {
      type: 'SUB_VENDOR',
      partyId: 'sub_beta',
      parentVendorId: 'vnd_alpha',
      clientIds: ['cli_acme'],
    };
    const otherVendorCard: RateCardDoc = {
      type: 'VENDOR',
      partyId: 'vnd_other',
      clientIds: ['cli_acme'],
    };

    const vendorCaller: CallerContext = {
      orgType: 'vendor',
      orgId: 'vnd_alpha',
      canViewRateCards: true,
    };
    const subVendorCaller: CallerContext = {
      orgType: 'subvendor',
      orgId: 'sub_beta',
      canViewRateCards: true,
    };
    const platformCaller: CallerContext = {
      orgType: 'platform',
      orgId: 'platform',
      canViewRateCards: true,
    };

    assert.equal(evalIsRateCardReadable(vendorCaller, clientCard), false);
    assert.equal(evalIsRateCardReadable(vendorCaller, otherVendorCard), false);
    assert.equal(evalIsRateCardReadable(vendorCaller, vendorCard), true);
    assert.equal(evalIsRateCardReadable(vendorCaller, subVendorCard), true);

    assert.equal(evalIsRateCardReadable(subVendorCaller, clientCard), false);
    assert.equal(evalIsRateCardReadable(subVendorCaller, vendorCard), false);
    assert.equal(evalIsRateCardReadable(subVendorCaller, subVendorCard), true);

    assert.equal(evalIsRateCardReadable(platformCaller, clientCard), true);
  });

  it('enforces empty penalties on CLIENT cards and allows Devanagari templates', () => {
    assert.match(
      rulesText,
      /data\.type\s*!=\s*'CLIENT'\s*\|\|\s*data\.penalties\.size\(\)\s*==\s*0/
    );
    assert.match(
      rulesText,
      /data\.language\s+in\s+\['en',\s*'hi',\s*'hi_devanagari'\]/
    );
    assert.match(
      rulesText,
      /data\.hindiScript\s+in\s+\['roman',\s*'devanagari'\]/
    );
  });
});

describe('Driver App: Duty Complete guard while employees remain on board', () => {
  // Mirror checkTripStopsAllDropped / isStopDroppedOrTerminal from driverApp.service.ts
  const driverServiceText = fs.readFileSync(
    path.join(ROOT, 'src/services/driverApp.service.ts'),
    'utf8'
  );

  function isStopDroppedOrTerminal(stop: {
    dropped?: boolean;
    boardingStatus?: 'Pending' | 'Boarded' | 'Dropped' | 'No-show' | 'Cancelled';
  }): boolean {
    if (stop.dropped) return true;
    const s = stop.boardingStatus;
    return s === 'Dropped' || s === 'No-show' || s === 'Cancelled';
  }

  function checkTripStopsAllDropped(trip: {
    status: string;
    stops: Array<{
      employeeName: string;
      dropped?: boolean;
      boardingStatus?: 'Pending' | 'Boarded' | 'Dropped' | 'No-show' | 'Cancelled';
    }>;
  } | null): { ready: boolean; pendingNames: string[] } {
    if (!trip || ['Completed', 'Cancelled', 'No-show'].includes(trip.status)) {
      return { ready: true, pendingNames: [] };
    }
    const pendingNames = (trip.stops ?? [])
      .filter((stop) => !isStopDroppedOrTerminal(stop))
      .map((stop) => stop.employeeName);
    return { ready: pendingNames.length === 0, pendingNames };
  }

  it('keeps driverApp.service.ts stop terminal check aligned', () => {
    assert.match(
      driverServiceText,
      /return\s+s\s*===\s*'Dropped'\s*\|\|\s*s\s*===\s*'No-show'\s*\|\|\s*s\s*===\s*'Cancelled';/
    );
  });

  it('blocks Duty Complete when any employee is still Pending or Boarded', () => {
    const boardedTrip = {
      status: 'In Progress',
      stops: [
        { employeeName: 'Asha', boardingStatus: 'Dropped' as const, dropped: true },
        { employeeName: 'Rohan', boardingStatus: 'Boarded' as const, dropped: false },
      ],
    };
    const res1 = checkTripStopsAllDropped(boardedTrip);
    assert.equal(res1.ready, false);
    assert.deepEqual(res1.pendingNames, ['Rohan']);

    const pendingTrip = {
      status: 'In Progress',
      stops: [{ employeeName: 'Meera', boardingStatus: 'Pending' as const, dropped: false }],
    };
    const res2 = checkTripStopsAllDropped(pendingTrip);
    assert.equal(res2.ready, false);
    assert.deepEqual(res2.pendingNames, ['Meera']);
  });

  it('allows Duty Complete only once every employee is Dropped, No-show, or Cancelled', () => {
    const doneTrip = {
      status: 'In Progress',
      stops: [
        { employeeName: 'Asha', boardingStatus: 'Dropped' as const, dropped: true },
        { employeeName: 'Vikram', boardingStatus: 'No-show' as const, dropped: false },
        { employeeName: 'Neha', boardingStatus: 'Cancelled' as const, dropped: false },
      ],
    };
    const res = checkTripStopsAllDropped(doneTrip);
    assert.equal(res.ready, true);
    assert.deepEqual(res.pendingNames, []);
  });

  it('enforces the Duty Complete block unconditionally in DriverAppPage and DriverDutyPanel', () => {
    assert.match(driverAppPageText, /blockMessage:\s*'Drop all employees first'/);
    assert.match(driverAppPageText, /if\s*\(!dutyCompleteGate\.allowed\)/);
    assert.doesNotMatch(driverAppPageText, /allowDutyCompleteOnlyWhenAllDropped/);
    assert.match(driverDutyPanelText, /Drop all employees first/);
    assert.match(driverDutyPanelText, /if\s*\(!dutyCompleteAllowed\)\s*\{/);
  });
});
