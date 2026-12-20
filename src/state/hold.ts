import { create } from 'zustand';
import type {
  HoldAnswer,
  HoldBatchAnswer,
  HoldOffer,
  HoldRecord,
} from '../door/client.js';
import { holdHash } from '../door/sha256.js';
import { type HoldAsk, holdHost } from '../native/hold.js';
import type { Load } from './book.js';
import { currentDoor, forgetLink, useLink } from './link.js';
import { lostWords } from './words.js';

// What waits for her yes (docs/connection.md, 「承認待ち」): the offers that come with a reply
// or a notice, and the list of the live ones. The PC keeps them and runs them (without the
// model) when she says yes; the answers are the host's (src/native/hold.ts). Each answer
// carries the hash this phone computes from the words it shows.

// ready: can be answered (says: why the last answer did not work). working: asked.
// done: it ran (says: the PC's line). declined: she said no (says: the PC's line).
// closed: it cannot be answered any more (says why).
export type HoldPhase = 'ready' | 'working' | 'done' | 'declined' | 'closed';
export type HoldEntry = HoldOffer & {
  phase: HoldPhase;
  says: string | null;
  // The PC said 412: what it holds is not what is shown here. The list is read again.
  stale: boolean;
};

type HoldState = {
  entries: Record<string, HoldEntry>;
  // The list of live ones, newest first.
  list: HoldRecord[];
  load: Load;
  before: string | null;
  more: boolean;
};

const START: HoldState = {
  entries: {},
  list: [],
  load: 'idle',
  before: null,
  more: false,
};
export const useHold = create<HoldState>(() => START);
const set = useHold.setState;

export const expired = (e: Pick<HoldOffer, 'expires'>, now = Date.now()) =>
  e.expires <= now;

// Can be answered now.
export const askable = (e: HoldEntry | undefined, now = Date.now()) =>
  !!e && e.phase === 'ready' && !expired(e, now);

// How many wait for her (known to this phone).
export const pendingCount = (
  entries: Record<string, HoldEntry>,
  now = Date.now(),
) => Object.values(entries).filter((e) => askable(e, now)).length;

// Takes the offers in. One already known keeps what became of it, except one the PC said it
// holds differently (412): that takes the new words. fresh: the list itself, which the PC
// stands behind (a stale one it no longer has stays closed).
export function offerHolds(offers: HoldOffer[]) {
  if (!offers.length) return;
  set((s) => {
    const entries = { ...s.entries };
    let changed = false;
    for (const o of offers) {
      const known = entries[o.id];
      if (known && !known.stale) continue;
      entries[o.id] = { ...o, phase: 'ready', says: null, stale: false };
      changed = true;
    }
    return changed ? { entries } : s;
  });
}

// The same kind together, in the order they came (the first of each kind first).
export function groupHolds(ids: string[], entries: Record<string, HoldEntry>) {
  const groups: { kind: string; ids: string[] }[] = [];
  for (const id of ids) {
    const kind = entries[id]?.kind;
    if (kind === undefined) continue;
    const at = groups.find((g) => g.kind === kind);
    if (at) at.ids.push(id);
    else groups.push({ kind, ids: [id] });
  }
  return groups;
}

const REMOVED = 'この端末の登録が PC にありません（HTTP 401 unauthorized）';
export const UNSUPPORTED = 'このホストは承認待ちに対応していません';
export const NO_HOLDS = 'PC 側で承認待ちが無効です（HTTP 404 no_route）';
export const STARTING = 'PC が起動処理中です（HTTP 503 starting）';

type Result = Pick<HoldEntry, 'phase' | 'says' | 'stale'>;
const result = (
  phase: HoldPhase,
  says: string | null,
  stale = false,
): Result => ({ phase, says, stale });
// The PC's line with the status and its word, as one message.
const withCode = (line: string, code: number, word: string) =>
  `${line}${line ? '（' : ''}HTTP ${code} ${word}${line ? '）' : ''}`;

// What an answer came to, as the entry's own state: one message for one cause, the PC's line
// with the status where there is one.
export function resultOf(a: HoldAnswer | 'unsupported' | 'invalid'): Result {
  if (a === 'unsupported') return result('ready', UNSUPPORTED);
  if (a === 'invalid')
    return result('closed', '承認待ちの ID か hash が正しくありません');
  switch (a.kind) {
    case 'done':
      return result('done', a.line || null);
    case 'declined':
      return result('declined', a.line || null);
    case 'gone':
      // The PC has none (expired, or what it would run is not there any more).
      return result('closed', withCode(a.line, a.code, 'gone'));
    case 'hash':
      // Not what the PC holds: nothing ran. The list says what it holds now.
      return result('closed', withCode(a.line, a.code, 'hash'), true);
    case 'refused':
      return result('ready', withCode(a.line, a.code, 'refused'));
    case 'failed':
      return result('ready', withCode(a.line, a.code, 'failed'));
    case 'bad':
      return result('ready', `HTTP ${a.code} ${a.error}`);
    case 'none':
      return result('ready', NO_HOLDS);
    case 'starting':
      return result('ready', STARTING);
    case 'removed':
      return result('ready', REMOVED);
    case 'lost':
      return result('ready', lostWords());
  }
}

const entryOf = (id: string) => useHold.getState().entries[id];
const itemOf = (e: HoldEntry) => ({ id: e.id, hash: holdHash(e) });

// Answers one: the host asks the PC with the confirm mark. An answer can be made again only
// when it did not work (the PC answers the same to a second answer of one that did).
export async function answerHold(id: string, answer: HoldAsk) {
  const entry = entryOf(id);
  if (!askable(entry) || !entry) return;
  const nth = useLink.getState().nth;
  patch(id, { phase: 'working', says: null });
  const got = await holdHost.answer(itemOf(entry), answer);
  // Another link came meanwhile: this one is not its.
  if (nth !== useLink.getState().nth) return;
  if (typeof got === 'object' && got.kind === 'removed')
    forgetLink(currentDoor());
  const r = resultOf(got);
  patch(id, r);
  if (r.stale) void loadHolds();
}

// 「N 件をすべて承認」 / 「すべてやめる」: these, in one request. Each has its own result.
export async function answerHolds(ids: string[], answer: HoldAsk) {
  const entries = ids.map(entryOf).filter((e) => askable(e)) as HoldEntry[];
  if (!entries.length) return;
  const nth = useLink.getState().nth;
  for (const e of entries) patch(e.id, { phase: 'working', says: null });
  const got = await holdHost.batch(entries.map(itemOf), answer);
  if (nth !== useLink.getState().nth) return;
  if (typeof got === 'object' && got.kind === 'removed')
    forgetLink(currentDoor());
  let stale = false;
  for (const e of entries) {
    const r = resultOf(oneOf(got, e.id));
    patch(e.id, r);
    stale ||= r.stale;
  }
  if (stale) void loadHolds();
}

// One's answer out of a batch's: a result of its own, or the one for all.
function oneOf(
  got: HoldBatchAnswer | 'unsupported' | 'invalid',
  id: string,
): HoldAnswer | 'unsupported' | 'invalid' {
  if (typeof got === 'string') return got;
  if (got.kind !== 'results') return got;
  // The PC named no result for it: not known how it went.
  return got.results.find((r) => r.id === id)?.answer ?? { kind: 'lost' };
}

function patch(id: string, p: Partial<HoldEntry>) {
  set((s) => {
    const e = s.entries[id];
    return e ? { entries: { ...s.entries, [id]: { ...e, ...p } } } : s;
  });
}

// --- The list --------------------------------------------------------------------------

const PAGE = 50;
// The reading in charge: one at a time, the newest wins.
let reading = 0;

export async function loadHolds() {
  const door = currentDoor();
  if (!door) return;
  const me = ++reading;
  set((s) => ({ load: s.load === 'ready' ? 'ready' : 'loading', more: false }));
  const page = await door.holds({ limit: PAGE });
  if (me !== reading || door !== currentDoor()) return;
  if (page === 'removed') return forgetLink(door);
  if (typeof page === 'string') {
    set({ load: page === 'none' ? 'none' : 'failed' });
    return;
  }
  offerHolds(page.holds);
  set({ list: page.holds, before: page.before, load: 'ready' });
}

export async function moreHolds() {
  const door = currentDoor();
  const { before, more } = useHold.getState();
  if (!door || !before || more) return;
  const me = ++reading;
  set({ more: true });
  const page = await door.holds({ limit: PAGE, before });
  if (me !== reading || door !== currentDoor()) return;
  if (page === 'removed') return forgetLink(door);
  if (typeof page === 'string') return set({ more: false });
  offerHolds(page.holds);
  set((s) => ({
    list: [
      ...s.list,
      ...page.holds.filter((u) => !s.list.some((x) => x.id === u.id)),
    ],
    before: page.before,
    more: false,
  }));
}

// A new link: what the one before had is not this one's.
useLink.subscribe((now, before) => {
  if (now.nth !== before.nth) resetHold();
});

export function resetHold() {
  reading++;
  set(START, true);
}
