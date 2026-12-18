import { create } from 'zustand';

import {
  APPROVE_AGAIN,
  refusedWords,
  saidWords,
  shownNote,
  slotsOf,
  TRUST_ID,
  TRUST_KIND,
  type TrustSlot,
  trustKind,
} from '../a2ui/trust.js';
import { trust as host } from '../native/trust.js';

// The trust screen that is up (docs/connection.md, 「信頼画面」): what the host gave it. Only
// the host's messages (shinoTrust) and the answers to act() write here; nothing of the
// conversation's surfaces does (no data model, path, set, template or function reaches it).

export type TrustPhase = 'idle' | 'opening' | 'shown' | 'refused' | 'fallback';
export type TrustScreen = {
  kind: string;
  id: string;
  phase: TrustPhase;
  ticket: string | null;
  slots: TrustSlot[];
  note: string | null;
  state: string;
  // The host offers the actions (the state is the kind's actionsWhile).
  waiting: boolean;
  // The host's 700 ms are over: the strong action can be pressed.
  armed: boolean;
  // The action asked, until its answer came.
  busy: string | null;
  // The action that got no answer (its label is then 「再送信」 or 「キャンセルを再試行」).
  lost: string | null;
  // What happened, in the state slot's place.
  said: string | null;
  // Nothing more can be done here.
  over: boolean;
  refused: string | null;
};

const START: TrustScreen = {
  kind: '',
  id: '',
  phase: 'idle',
  ticket: null,
  slots: [],
  note: null,
  state: '',
  waiting: false,
  armed: false,
  busy: null,
  lost: null,
  said: null,
  over: false,
  refused: null,
};
export const useTrust = create<TrustScreen>(() => START);
const set = useTrust.setState;

// The page shows /confirm/{kind}/{id}: the host is asked for it. 'unsupported': no host
// screen (the caller falls back to the host's own confirm screen).
export function openTrust(
  kind: string,
  id: string,
): 'opening' | 'invalid' | 'unsupported' {
  set({ ...START, kind, id, phase: 'opening' }, true);
  if (!trustKind(kind) || !TRUST_KIND.test(kind) || !TRUST_ID.test(id)) {
    set({ phase: 'refused', refused: refusedWords('invalid', kind) });
    return 'invalid';
  }
  const r = host.open(kind, id);
  if (r !== 'opening')
    set({ phase: 'refused', refused: refusedWords(r, kind) });
  return r;
}

// The page left the screen: its ticket goes.
export function closeTrust(kind: string, id: string) {
  host.close(kind, id);
  const s = useTrust.getState();
  if (s.kind === kind && s.id === id) set(START, true);
}

const record = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

// One of the host's messages.
export function trustCame(message: unknown) {
  const m = record(message);
  const s = useTrust.getState();
  if (s.phase === 'idle') return;
  const mine =
    (m.kind === undefined || m.kind === s.kind) &&
    (m.id === undefined || m.id === s.id);
  const ticket = typeof m.ticket === 'string' ? m.ticket : null;
  switch (m.t) {
    case 'show': {
      const kind = trustKind(s.kind);
      if (!kind || !mine || m.kind !== s.kind || m.id !== s.id || !ticket)
        return;
      const state = typeof m.state === 'string' ? m.state : '';
      const fresh = ticket !== s.ticket;
      set({
        phase: 'shown',
        ticket,
        slots: slotsOf(kind, m.slots),
        note: shownNote(m.note),
        state,
        waiting: m.waiting === true,
        refused: null,
        ...(fresh
          ? { armed: false, busy: null, lost: null, said: null, over: false }
          : // The PC's state changed: it says what happened now.
            state !== s.state
            ? { said: null }
            : {}),
      });
      return;
    }
    case 'armed':
      if (ticket && ticket === s.ticket) set({ armed: m.on === true });
      return;
    case 'said':
      if (!ticket || ticket !== s.ticket || typeof m.what !== 'string') return;
      set({
        said: saidWords(m.what, false, s.kind),
        // Nothing more to do here: an old screen, a send that went silent, a held call gone.
        ...(m.what === 'stale' ||
        m.what === 'sending_lost' ||
        m.what === 'expired'
          ? { over: true }
          : {}),
      });
      return;
    case 'refused':
      if (!mine || typeof m.why !== 'string') return;
      set({
        phase: 'refused',
        ticket: null,
        slots: [],
        note: null,
        refused: refusedWords(m.why, s.kind),
      });
      return;
    case 'fallback':
      if (mine) set({ phase: 'fallback', ticket: null, slots: [] });
      return;
  }
}

// An action of the table was pressed. The host checks it all again; the page only says which,
// with its ticket. Gives what the host's act() came to (null: not asked, or not this screen's
// any more).
export async function pressTrust(action: string): Promise<string | null> {
  const s = useTrust.getState();
  const ticket = s.ticket;
  if (!ticket || s.busy || s.over || !s.waiting) return null;
  set({ busy: action });
  const result = await host.act(ticket, action);
  if (useTrust.getState().ticket !== ticket) return null;
  set({ busy: null });
  const cancel = action.endsWith('.cancel');
  const kind = s.kind;
  if (result === 'refused:wait' || result === 'refused:busy') return result;
  if (result === 'lost' || result.startsWith('lost:')) {
    set({ said: saidWords(result, cancel, kind), lost: action });
    return result;
  }
  // The PC holds the call still (busy, asleep, starting): the same answer can go again.
  if (
    result === 'refused:app_open' ||
    (kind === 'approve' && APPROVE_AGAIN.has(result))
  ) {
    set({ said: saidWords(result, false, kind) });
    return result;
  }
  set({ said: saidWords(result, false, kind), over: true, armed: false });
  return result;
}

export function resetTrust() {
  set(START, true);
}
