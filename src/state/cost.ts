import { create } from 'zustand';

import type { CostAnswer, CostDetail, SearchQuery } from '../door/client.js';
import { costHost } from '../native/cost.js';
import type { Load } from './book.js';
import { currentDoor, forgetLink, useLink } from './link.js';
import { dollars, lostWords } from './words.js';

// What the day and the month have cost, and the runaway stop's 「今日は続ける」 (docs/
// connection.md, 「費用と暴走止め」). The PC counts; the press is the host's (src/native/cost.ts).

type CostState = {
  detail: CostDetail | null;
  load: Load;
  // The search queries of the last 7 days; the section shows only when ready.
  searches: SearchQuery[] | null;
  searchLoad: Load;
  entries: Record<string, CostEntry>;
};

// ready: can be pressed (says: why the last press did not work). working: asked. done: the
// line was raised (says: the new line). closed: it is not stopped any more.
export type CostPhase = 'ready' | 'working' | 'done' | 'closed';
export type CostEntry = {
  // Made for a press and kept for every try of it, until the PC answered it.
  requestId: string | null;
  phase: CostPhase;
  says: string | null;
};

const START: CostState = {
  detail: null,
  load: 'idle',
  searches: null,
  searchLoad: 'idle',
  entries: {},
};
export const useCost = create<CostState>(() => START);
const set = useCost.setState;

// The cost screen's own button (a notice's is keyed by the notice's id).
export const SCREEN = 'screen';

let reading = 0;

export async function loadCost() {
  const door = currentDoor();
  if (!door) return;
  const me = ++reading;
  set((s) => ({ load: s.load === 'ready' ? 'ready' : 'loading' }));
  const answer = await door.costDetail();
  if (me !== reading || door !== currentDoor()) return;
  if (answer === 'removed') return forgetLink(door);
  if (typeof answer === 'string') {
    set({ load: answer === 'none' ? 'none' : 'failed' });
    return;
  }
  set({ detail: answer, load: 'ready' });
}

let readingSearches = 0;

// The queries ride along the cost screen, never in the detail. A PC without the route
// ('none') or one that fails gives no section: the numbers stand alone.
export async function loadSearches() {
  const door = currentDoor();
  if (!door) return;
  const me = ++readingSearches;
  set((s) => ({ searchLoad: s.searchLoad === 'ready' ? 'ready' : 'loading' }));
  const answer = await door.searches();
  if (me !== readingSearches || door !== currentDoor()) return;
  if (answer === 'removed') return forgetLink(door);
  if (typeof answer === 'string') {
    set((s) => ({
      searchLoad: answer === 'none' ? 'none' : s.searches ? 'ready' : 'failed',
    }));
    return;
  }
  set({ searches: answer, searchLoad: 'ready' });
}

// A v4 UUID (PrimJS has no crypto; the PC only needs it to be new for each press).
export function newRequestId(): string {
  const hex = (n: number) =>
    Array.from({ length: n }, () =>
      Math.floor(Math.random() * 16).toString(16),
    ).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[Math.floor(Math.random() * 4)]}${hex(3)}-${hex(12)}`;
}

const REMOVED = 'この端末の登録が PC にありません（HTTP 401 unauthorized）';
export const UNSUPPORTED = 'このホストは「今日は続ける」に対応していません';
export const NO_COST = 'PC 側で費用の機能が無効です（HTTP 404 no_route）';
export const STARTING = 'PC が起動処理中です（HTTP 503 starting）';

type Result = Pick<CostEntry, 'phase' | 'says'> & { keep: boolean };

// What a press came to, as the entry's own state: one message for one cause. keep: the same
// press can be made again with the same requestId (nothing was raised, or it is not known).
export function resultOf(a: CostAnswer | 'unsupported' | 'invalid'): Result {
  if (a === 'unsupported')
    return { phase: 'ready', says: UNSUPPORTED, keep: false };
  if (a === 'invalid')
    return {
      phase: 'ready',
      says: '押しの ID が正しくありません',
      keep: false,
    };
  switch (a.kind) {
    case 'raised':
      return {
        phase: 'done',
        says: `今日の線を ${dollars(a.runaway.line)} にしました`,
        keep: false,
      };
    case 'not_stopped':
      return {
        phase: 'closed',
        says: `もう止まっていません（HTTP ${a.code} not_stopped）`,
        keep: false,
      };
    case 'failed':
      return {
        phase: 'ready',
        says: `PC が台帳に書けませんでした（HTTP ${a.code} failed）`,
        keep: true,
      };
    case 'refused':
      return {
        phase: 'ready',
        says: `HTTP ${a.code} ${a.error}`,
        keep: false,
      };
    case 'none':
      return { phase: 'ready', says: NO_COST, keep: false };
    case 'starting':
      return { phase: 'ready', says: STARTING, keep: true };
    case 'removed':
      return { phase: 'ready', says: REMOVED, keep: false };
    case 'lost':
      // It may have arrived: the same press again is the same to the PC.
      return { phase: 'ready', says: lostWords(), keep: true };
  }
}

// Presses 「今日は続ける」: the host asks the PC with the confirm mark. A press that did not
// work is made again with its requestId (the PC raises the line once for it); the cost
// screen's button, after one that worked, is a new press.
export async function pressCost(key: string) {
  const entry = useCost.getState().entries[key];
  if (entry?.phase === 'working') return;
  if (
    entry &&
    (entry.phase === 'done' || entry.phase === 'closed') &&
    key !== SCREEN
  )
    return;
  const requestId =
    entry?.phase === 'ready' && entry.requestId
      ? entry.requestId
      : newRequestId();
  const nth = useLink.getState().nth;
  patch(key, { requestId, phase: 'working', says: null });
  const answer = await costHost.press(requestId);
  // Another link came meanwhile: this one is not its.
  if (nth !== useLink.getState().nth) return;
  if (typeof answer === 'object' && answer.kind === 'removed')
    forgetLink(currentDoor());
  const { keep, ...result } = resultOf(answer);
  patch(key, { ...result, requestId: keep ? requestId : null });
  // The line is what the PC says now: a 409 and a 200 both carry it.
  if (typeof answer === 'object') {
    const runaway =
      answer.kind === 'raised' || answer.kind === 'not_stopped'
        ? answer.runaway
        : null;
    if (runaway)
      set((s) => (s.detail ? { detail: { ...s.detail, runaway } } : s));
  }
}

function patch(key: string, p: Partial<CostEntry>) {
  set((s) => {
    const was: CostEntry = s.entries[key] ?? {
      requestId: null,
      phase: 'ready',
      says: null,
    };
    return { entries: { ...s.entries, [key]: { ...was, ...p } } };
  });
}

// A new link: what the one before had is not this one's.
useLink.subscribe((now, before) => {
  if (now.nth !== before.nth) resetCost();
});

export function resetCost() {
  reading++;
  readingSearches++;
  set(START, true);
}
