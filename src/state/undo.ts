import { create } from 'zustand';

import type { UndoAnswer, UndoOffer, UndoRecord } from '../door/client.js';
import { undoHost } from '../native/undo.js';
import type { Load } from './book.js';
import { currentDoor, forgetLink, useLink } from './link.js';
import { lostWords } from './words.js';

// What she did on her own that can be taken back (docs/connection.md, 「取り消し」): the offers
// that come with a reply or a notice, and the list of the live records. The PC keeps the
// records and does the work; the press itself is the host's (src/native/undo.ts).

// ready: can be pressed (says: why the last press did not work). working: asked.
// done: it worked (says: the PC's line). closed: the PC says it cannot be taken back any more.
export type UndoPhase = 'ready' | 'working' | 'done' | 'closed';
export type UndoEntry = UndoOffer & {
  phase: UndoPhase;
  says: string | null;
};

type UndoState = {
  entries: Record<string, UndoEntry>;
  // The list of live records, newest first.
  list: UndoRecord[];
  load: Load;
  before: string | null;
  more: boolean;
};

const START: UndoState = {
  entries: {},
  list: [],
  load: 'idle',
  before: null,
  more: false,
};
export const useUndo = create<UndoState>(() => START);
const set = useUndo.setState;

// The button's word: the label's own end (the PC's fixed words).
export function verbOf(label: string): '取り消す' | '戻す' | '止める' {
  if (label.endsWith('戻す')) return '戻す';
  if (label.endsWith('止める')) return '止める';
  return '取り消す';
}

export const expired = (e: Pick<UndoOffer, 'expires'>, now = Date.now()) =>
  e.expires !== null && e.expires <= now;

// Takes the offers in (a record already known keeps what became of it).
export function offerUndos(offers: UndoOffer[]) {
  if (!offers.length) return;
  set((s) => {
    const entries = { ...s.entries };
    let changed = false;
    for (const o of offers) {
      if (entries[o.id]) continue;
      entries[o.id] = { ...o, phase: 'ready', says: null };
      changed = true;
    }
    return changed ? { entries } : s;
  });
}

const REMOVED = 'この端末の登録が PC にありません（HTTP 401 unauthorized）';
export const UNSUPPORTED = 'このホストは取り消しに対応していません';
export const NO_UNDOS = 'PC 側で取り消し機能が無効です（HTTP 404 no_route）';
export const STARTING = 'PC が起動処理中です（HTTP 503 starting）';

type Result = Pick<UndoEntry, 'phase' | 'says'>;

// What a press came to, as the entry's own state: one message for one cause, the PC's line
// with the status where there is one.
export function resultOf(a: UndoAnswer | 'unsupported' | 'invalid'): Result {
  if (a === 'unsupported') return { phase: 'ready', says: UNSUPPORTED };
  if (a === 'invalid')
    return { phase: 'closed', says: '取り消しの ID が正しくありません' };
  switch (a.kind) {
    case 'done':
      return { phase: 'done', says: a.line };
    case 'gone':
      return { phase: 'closed', says: `${a.line}（HTTP ${a.code} gone）` };
    case 'failed':
      return { phase: 'ready', says: `${a.line}（HTTP ${a.code} failed）` };
    case 'unknown':
      return {
        phase: 'closed',
        says: `もう取り消せません（HTTP ${a.code} unknown）`,
      };
    case 'refused':
      return { phase: 'ready', says: `HTTP ${a.code} ${a.error}` };
    case 'none':
      return { phase: 'ready', says: NO_UNDOS };
    case 'starting':
      return { phase: 'ready', says: STARTING };
    case 'removed':
      return { phase: 'ready', says: REMOVED };
    case 'lost':
      return { phase: 'ready', says: lostWords() };
  }
}

// Presses it: the host asks the PC with the confirm mark. A record can be pressed again only
// when it did not work (the PC answers the same to a second press of one that did).
export async function pressUndo(id: string) {
  const entry = useUndo.getState().entries[id];
  if (entry?.phase !== 'ready' || expired(entry)) return;
  const nth = useLink.getState().nth;
  patch(id, { phase: 'working', says: null });
  const answer = await undoHost.press(id);
  // Another link came meanwhile: this one is not its.
  if (nth !== useLink.getState().nth) return;
  if (typeof answer === 'object' && answer.kind === 'removed')
    forgetLink(currentDoor());
  patch(id, resultOf(answer));
}

function patch(id: string, p: Partial<UndoEntry>) {
  set((s) => {
    const e = s.entries[id];
    return e ? { entries: { ...s.entries, [id]: { ...e, ...p } } } : s;
  });
}

// --- The list --------------------------------------------------------------------------

const PAGE = 50;
// The reading in charge: one at a time, the newest wins.
let reading = 0;

export async function loadUndos() {
  const door = currentDoor();
  if (!door) return;
  const me = ++reading;
  set((s) => ({ load: s.load === 'ready' ? 'ready' : 'loading', more: false }));
  const page = await door.undos({ limit: PAGE });
  if (me !== reading || door !== currentDoor()) return;
  if (page === 'removed') return forgetLink(door);
  if (typeof page === 'string') {
    set({ load: page === 'none' ? 'none' : 'failed' });
    return;
  }
  offerUndos(page.undos);
  set({ list: page.undos, before: page.before, load: 'ready' });
}

export async function moreUndos() {
  const door = currentDoor();
  const { before, more } = useUndo.getState();
  if (!door || !before || more) return;
  const me = ++reading;
  set({ more: true });
  const page = await door.undos({ limit: PAGE, before });
  if (me !== reading || door !== currentDoor()) return;
  if (page === 'removed') return forgetLink(door);
  if (typeof page === 'string') return set({ more: false });
  offerUndos(page.undos);
  set((s) => ({
    list: [
      ...s.list,
      ...page.undos.filter((u) => !s.list.some((x) => x.id === u.id)),
    ],
    before: page.before,
    more: false,
  }));
}

// A new link: what the one before had is not this one's.
useLink.subscribe((now, before) => {
  if (now.nth !== before.nth) resetUndo();
});

export function resetUndo() {
  reading++;
  set(START, true);
}
