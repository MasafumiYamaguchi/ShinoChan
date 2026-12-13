import { create } from 'zustand';

import type { Line, TurnEvent } from '../door/client.js';
import {
  currentDoor,
  forgetLink,
  missed,
  pause,
  reached,
  setOwnTurn,
  useLink,
} from './link.js';

// The conversation on this phone's screen. Her replies come from the PC, sentence by
// sentence. When the app opens, what was said lately (here or at the PC) is asked for;
// the rest is in the history (src/state/book.ts).

export type Mine = {
  id: string;
  role: 'me';
  text: string;
  at: number;
  turnId: string | null;
  // The PC has taken it (✓ 既読). Nothing is shown until then.
  read: boolean;
  // What became of it, when that is not simply a reply.
  note: 'silent' | 'failed' | 'stopped' | null;
};
export type Hers = {
  id: string;
  role: 'shino';
  text: string;
  at: number;
  turnId: string;
  // The reply was stopped here.
  stopped: boolean;
};
// Where something she was asked to forget used to be.
export type Gone = { id: string; role: 'gone'; at: number };
export type Message = Mine | Hers | Gone;

// The reply that is arriving: all of it so far, how much is on screen, and whether she is
// thinking (the dots: before the first words, or again after them).
export type Streaming = {
  id: string;
  turnId: string;
  full: string;
  text: string;
  thinking: boolean;
};

type ChatState = {
  messages: Message[];
  streaming: Streaming | null;
  // 'sending' until the PC has taken the message, then 'answering' until her reply is
  // whole on screen.
  phase: 'idle' | 'sending' | 'answering';
  // The stop button was pressed and the end has not come yet.
  stopping: boolean;
  // What is typed and not sent. draftRev changes when the app (not the keyboard) wrote it.
  draft: string;
  draftRev: number;
  type: (text: string) => void;
  send: () => void;
  stop: () => void;
  resend: (id: string) => void;
};

// The contract's limit.
export const MAX_TEXT = 2000;

// Her sentences arrive whole and are typed out; faster when many wait.
export const TICK_MS = 45;
const CHARS_PER_TICK = 2;
const CATCH_UP_TICKS = 24;

let seq = 0;
const nextId = () => `m${Date.now().toString(36)}${(seq++).toString(36)}`;
// One per message sent, kept across resends: the PC takes each only once.
const newClientTurnId = () =>
  `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${(seq++).toString(36)}`;

// The exchange in charge; a newer one (or resetChat) makes an older loop stop.
let exchange = 0;
let typist: ReturnType<typeof setTimeout> | null = null;
// Set once her reply has ended and only the typing out is left.
let ending: (TurnEvent & { type: 'done' }) | null = null;

export const useChat = create<ChatState>((set, get) => ({
  messages: [],
  streaming: null,
  phase: 'idle',
  stopping: false,
  draft: '',
  draftRev: 0,

  type: (draft) => set({ draft }),

  send: () => {
    const text = get().draft.trim();
    if (!canSend(get(), useLink.getState())) return;
    write('');
    say(text);
  },

  stop: () => {
    const { streaming, phase, stopping } = get();
    const door = currentDoor();
    if (phase !== 'answering' || stopping || !streaming || !door) return;
    // All of it is here already: just show it.
    if (ending) return finish();
    const mine = exchange;
    set({ stopping: true });
    void door.cancel(streaming.turnId).then((ok) => {
      // Not heard: let it be pressed again.
      if (!ok && mine === exchange) set({ stopping: false });
    });
  },

  resend: (id) => {
    const message = get().messages.find((m) => m.id === id);
    if (message?.role !== 'me' || !canTalk(get(), useLink.getState())) return;
    set((s) => ({ messages: s.messages.filter((m) => m.id !== id) }));
    say(message.text);
  },
}));

// How far back the conversation's screen goes by itself.
const LATELY_MS = 12 * 60 * 60_000;
const LATELY_LINES = 60;

// Puts what was said lately on the screen: when the app opens, and again (anew) after
// something was forgotten.
export async function resume(anew = false) {
  const can = () => {
    const { phase, messages } = useChat.getState();
    return phase === 'idle' && (anew || messages.length === 0);
  };
  if (!can()) return;
  const mine = exchange;
  const answer = await currentDoor()?.history({ limit: LATELY_LINES });
  if (answer === 'removed') return forgetLink();
  if (!answer || typeof answer === 'string' || !can() || mine !== exchange)
    return;
  const since = Date.now() - LATELY_MS;
  useChat.setState({
    messages: answer.lines
      .filter((l) => l.at >= since)
      .reverse()
      .map(fromLine),
  });
}

// A line the PC kept, as a message.
export function fromLine(l: Line): Mine | Hers {
  const { id, text, at, turn: turnId } = l;
  return l.from === 'me'
    ? { id, role: 'me', text, at, turnId, read: true, note: null }
    : { id, role: 'shino', text, at, turnId, stopped: false };
}

type Talk = Pick<ChatState, 'phase'>;
type Link = Pick<ReturnType<typeof useLink.getState>, 'status' | 'presence'>;
export const canTalk = (chat: Talk, link: Link) =>
  chat.phase === 'idle' &&
  link.status === 'linked' &&
  link.presence.state === 'ready';
export const canSend = (chat: Talk & Pick<ChatState, 'draft'>, link: Link) =>
  canTalk(chat, link) && chat.draft.trim().length > 0;

// Says it without the message box (by voice). false: it cannot be said now.
export function sayAloud(text: string): boolean {
  if (!text.trim() || !canTalk(useChat.getState(), useLink.getState()))
    return false;
  say([...text.trim()].slice(0, MAX_TEXT).join(''));
  return true;
}

// Puts a text file's words into the message box, under its name. false: too long.
export function attach(name: string, text: string): boolean {
  const { draft } = useChat.getState();
  const words = `${draft.trim() ? `${draft.trimEnd()}\n\n` : ''}「${name}」\n${text.trim()}\n`;
  if ([...words].length > MAX_TEXT) return false;
  write(words);
  return true;
}

// Writes the message box from here (not from the keyboard).
function write(draft: string) {
  useChat.setState((s) => ({ draft, draftRev: s.draftRev + 1 }));
}

const patchMine = (id: string, patch: Partial<Mine>) =>
  useChat.setState((s) => ({
    messages: s.messages.map((m) =>
      m.id === id && m.role === 'me' ? { ...m, ...patch } : m,
    ),
  }));

function say(text: string) {
  const id = nextId();
  useChat.setState((s) => ({
    messages: [
      ...s.messages,
      {
        id,
        role: 'me',
        text,
        at: Date.now(),
        turnId: null,
        read: false,
        note: null,
      },
    ],
    phase: 'sending',
    stopping: false,
  }));
  setOwnTurn(true);
  void run(++exchange, id, text);
}

async function run(mine: number, id: string, text: string) {
  const clientTurnId = newClientTurnId();
  let turnId = '';
  while (!turnId) {
    const answer = await currentDoor()?.post(clientTurnId, text);
    if (mine !== exchange) return;
    if (answer === undefined || answer === 'removed') {
      takeBack(id, text);
      return forgetLink();
    }
    if (answer === 'lost') {
      // Nobody knows whether it arrived: the same id again, until somebody does.
      await pause(missed());
      if (mine !== exchange) return;
    } else if (answer === 'invalid') {
      reached();
      patchMine(id, { note: 'failed' });
      return rest();
    } else if (typeof answer === 'string') {
      // She cannot talk now: the words go back to the message box.
      takeBack(id, text);
      reached({ state: answer });
      return setOwnTurn(false);
    } else turnId = answer.turnId;
  }
  reached();
  patchMine(id, { read: true, turnId });
  ending = null;
  useChat.setState({
    phase: 'answering',
    streaming: { id: nextId(), turnId, full: '', text: '', thinking: false },
  });

  let after = 0;
  for (;;) {
    const asked = Date.now();
    const answer = await currentDoor()?.events(turnId, after);
    if (mine !== exchange) return;
    if (answer === undefined || answer === 'removed') {
      ending = { n: 0, type: 'done', reason: 'stop' };
      finish();
      return forgetLink();
    }
    if (answer === 'lost') {
      await pause(missed());
      if (mine !== exchange) return;
      continue;
    }
    reached();
    if (answer === 'gone') {
      // The PC's app started anew, or the turn is long over: what came is all there is.
      return end({ n: 0, type: 'done', reason: 'failed' });
    }
    for (const event of answer.events) {
      // Asked again after a lost answer, the same event can come twice.
      if (event.n <= after) continue;
      if (event.type === 'done') return end(event);
      take(event, turnId);
    }
    after = Math.max(after, answer.next);
    if (answer.done) return end({ n: 0, type: 'done', reason: 'failed' });
    // An empty answer should have taken the server's whole wait: never ask in a tight loop.
    if (!answer.events.length && Date.now() - asked < 500) await pause(500);
    if (mine !== exchange) return;
  }
}

// The message was not taken: it goes back to where it was typed.
function takeBack(id: string, text: string) {
  const { draft } = useChat.getState();
  useChat.setState((s) => ({
    messages: s.messages.filter((m) => m.id !== id),
    phase: 'idle',
  }));
  write(draft.trim() ? `${text}\n${draft}` : text);
}

const patchStreaming = (patch: Partial<Streaming>) =>
  useChat.setState((s) =>
    s.streaming ? { streaming: { ...s.streaming, ...patch } } : s,
  );

function take(event: Exclude<TurnEvent, { type: 'done' }>, turnId: string) {
  const { streaming, messages } = useChat.getState();
  if (!streaming) return;
  if (event.type === 'thinking') patchStreaming({ thinking: true });
  else if (event.type === 'text') {
    patchStreaming({ full: streaming.full + event.text, thinking: false });
    typeOut();
  } else if (event.type === 'silent') {
    patchStreaming({ thinking: false });
    const asked = messages.find((m) => m.role === 'me' && m.turnId === turnId);
    if (asked) patchMine(asked.id, { note: 'silent' });
  } else if (event.type === 'forgotten') {
    // The named turn goes, and so does the request to forget it.
    const named = event.turnId;
    const isNamed = (m: Message) =>
      m.role !== 'gone' && named !== null && m.turnId === named;
    const left = messages.filter(
      (m) => m.role === 'gone' || (m.turnId !== turnId && !isNamed(m)),
    );
    useChat.setState({
      messages: messages.some(isNamed)
        ? [...left, { id: nextId(), role: 'gone', at: Date.now() }]
        : left,
    });
  }
}

// Types her words out a few characters at a time, then closes the turn if it has ended.
function typeOut() {
  if (typist) return;
  const tick = () => {
    typist = null;
    const s = useChat.getState().streaming;
    if (!s) return;
    const chars = [...s.full];
    const shown = [...s.text].length;
    const waiting = chars.length - shown;
    if (waiting > 0) {
      const step = Math.max(
        CHARS_PER_TICK,
        Math.ceil(waiting / CATCH_UP_TICKS),
      );
      patchStreaming({ text: chars.slice(0, shown + step).join('') });
      typist = setTimeout(tick, TICK_MS);
    } else if (ending) finish();
  };
  typist = setTimeout(tick, TICK_MS);
}

function end(event: TurnEvent & { type: 'done' }) {
  ending = event;
  // She is free again, though her last words may still be being typed out.
  setOwnTurn(false);
  patchStreaming({ thinking: false });
  const s = useChat.getState().streaming;
  if (!s || event.reason === 'cancelled' || s.full === s.text) finish();
  else typeOut();
}

// Her reply becomes a message like the others, and what became of mine is noted on it.
function finish() {
  const reason = ending?.reason ?? 'failed';
  const { streaming, messages } = useChat.getState();
  if (streaming) {
    const { turnId, full } = streaming;
    const asked = messages.find(
      (m): m is Mine => m.role === 'me' && m.turnId === turnId,
    );
    if (full)
      useChat.setState((s) => ({
        messages: [
          ...s.messages,
          {
            id: streaming.id,
            role: 'shino',
            text: full,
            at: Date.now(),
            turnId,
            stopped: reason === 'cancelled',
          },
        ],
      }));
    if (asked && reason === 'failed') patchMine(asked.id, { note: 'failed' });
    else if (asked && !full && !asked.note)
      patchMine(asked.id, {
        note: reason === 'cancelled' ? 'stopped' : 'silent',
      });
  }
  rest();
}

function rest() {
  if (typist) clearTimeout(typist);
  typist = null;
  ending = null;
  useChat.setState({ streaming: null, phase: 'idle', stopping: false });
  setOwnTurn(false);
}

// For the tests and the dev scenes: an empty conversation, nothing going on.
export function resetChat() {
  exchange++;
  if (typist) clearTimeout(typist);
  typist = null;
  ending = null;
  useChat.setState(useChat.getInitialState(), true);
}
