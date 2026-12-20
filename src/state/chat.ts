import { create } from 'zustand';

import type { Action } from '../a2ui/model.js';
import {
  type AppSend,
  type Door,
  type Line,
  oneLine,
  PHONE_APP_DATA_MAX,
  PHONE_APP_SEND_TEXT_MAX,
  type TurnEvent,
} from '../door/client.js';
import type { AppSendAsk, SendResult } from '../native/apps.js';
import { jobHost } from '../native/job.js';
import type { PickedImage } from '../native/pick.js';
import { watchJob } from './apps.js';
import { offerHolds } from './hold.js';
import {
  AWAY_MS,
  currentDoor,
  forgetLink,
  isShown,
  missed,
  pause,
  reached,
  restFor,
  setOwnTurn,
  useLink,
} from './link.js';
import {
  addCard,
  addHoldCard,
  addUndoCard,
  applyUi,
  dropSurfaces,
  resetSurfaces,
  useSurfaces,
} from './surfaces.js';
import { tellMe } from './ui.js';
import { offerUndos } from './undo.js';

// The conversation on this phone's screen. Her replies come from the PC, sentence by
// sentence. When the app opens, what was said lately (here or at the PC) is asked for;
// the rest is in the history (src/state/book.ts).

// A picture shown to her. The PC keeps only that there was one: what comes back from the
// history has no data.
export type Photo = { data: string | null; width: number; height: number };

export type Mine = {
  id: string;
  role: 'me';
  text: string;
  photo: Photo | null;
  at: number;
  turnId: string | null;
  // The PC has taken it (✓ 既読). Nothing is shown until then.
  read: boolean;
  // What became of it, when that is not simply a reply.
  note: 'silent' | 'failed' | 'stopped' | null;
  // Why it failed: too big to send ('too-big'), the PC's 400 ('refused') or 413
  // ('too-large'), the turn ended failed ('turn'), the PC lost it ('gone'), it ended
  // without its done event ('no-done'), or something inside the PC is down ('unwell': the
  // band above the message box says it, not a line under the message).
  cause?: FailCause;
  // A button of a surface was pressed: text is what it says.
  action?: Action;
  // A mini-app sent it: text is 「<name>から: <its words>」, as the PC keeps it.
  app?: AppFrom;
};
// What a mini-app sent: its words (one line) as they are posted, and the app.
export type AppFrom = AppSend & { name: string; text: string };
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
  // The PC is busy and the turn waits its place (J1): 1 is the next. null: it has begun.
  queued: number | null;
};

// Lynx's engine has no Array.at.
function lastOf<T>(list: T[]): T | undefined {
  return list[list.length - 1];
}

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
  // The picture that goes with it.
  photo: Photo | null;
  // Something inside the PC is down (done's cause 'unwell'): the PC's one line of the cause,
  // until the next message is sent or a turn ends well.
  unwell: string | null;
  // The PC holds a call until it is confirmed here (its trust screen, /confirm/approve/{id}):
  // until it is answered, or its two minutes are over.
  approving: { id: string; turnId: string } | null;
  type: (text: string) => void;
  send: () => void;
  stop: () => void;
  resend: (id: string) => void;
};

// The contract's limits.
export type FailCause =
  | 'too-big'
  | 'refused'
  | 'too-large'
  | 'turn'
  | 'gone'
  | 'no-done'
  | 'unwell';

// What a failed message says (src/screens/talk/Messages.tsx), and the toast for a turn that
// failed with no message of this phone's.
export const FAILED_WORDS: Record<FailCause, string> = {
  'too-big':
    'ボタン操作のデータがサイズ上限（4,000 文字）を超えたため未送信です',
  refused: '送信内容を拒否されました（HTTP 400）',
  'too-large': '送信サイズの上限を超えました（HTTP 413）',
  turn: '応答の生成に失敗しました（done: failed）',
  gone: 'PC 側で会話のターンが失われました（HTTP 404/410。PC の再起動など）',
  'no-done': '応答が完了通知なしで終了しました（done イベントなし）',
  unwell: '体調が悪いそうです',
};
// The band's words while something inside the PC is down.
export const UNWELL_TITLE = '体調が悪いそうです';
// How long the PC holds a call for its confirmation (S1-PHONE-AGENT §4.4).
export const APPROVE_MS = 2 * 60_000;
let approveTimer: ReturnType<typeof setTimeout> | null = null;
// The held call is over here: answered, gone, or its time is up.
export function approvalOver(id?: string) {
  const now = useChat.getState().approving;
  if (!now || (id !== undefined && now.id !== id)) return;
  if (approveTimer) clearTimeout(approveTimer);
  approveTimer = null;
  useChat.setState({ approving: null });
}

export const MAX_TEXT = 2000;
export const MAX_ACTION = 4000;

// Her sentences arrive whole and are typed out; faster when many wait.
export const TICK_MS = 45;
const CHARS_PER_TICK = 2;
const CATCH_UP_TICKS = 24;

let seq = 0;
const nextId = () => `m:${Date.now().toString(36)}${(seq++).toString(36)}`;
// Made here, not a line of the PC's.
const OURS = /^m:/;
// One per message sent, kept across resends: the PC takes each only once.
const newClientTurnId = () =>
  `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${(seq++).toString(36)}`;

// The exchange in charge; a newer one (or resetChat) makes an older loop stop.
let exchange = 0;
let typist: ReturnType<typeof setTimeout> | null = null;
// Set once her reply has ended and only the typing out is left.
let ending: (TurnEvent & { type: 'done' }) | null = null;
// A failed ending the app made itself: the PC lost the turn ('gone'), or said it was over
// without its done event ('no-done').
let endedBy: 'gone' | 'no-done' | null = null;

export const useChat = create<ChatState>((set, get) => ({
  messages: [],
  streaming: null,
  phase: 'idle',
  stopping: false,
  draft: '',
  draftRev: 0,
  photo: null,
  unwell: null,
  approving: null,

  type: (draft) => set({ draft }),

  send: () => {
    const { draft, photo } = get();
    if (!canSend(get(), useLink.getState())) return;
    write('');
    set({ photo: null });
    say(draft.trim(), photo);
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
    if (
      message?.role !== 'me' ||
      !canResend(message) ||
      !canTalk(get(), useLink.getState())
    )
      return;
    set((s) => ({ messages: s.messages.filter((m) => m.id !== id) }));
    say(message.text, message.photo, message.action, message.app);
  },
}));

// A mini-app's words for her (the host has checked the touch and its limits): a turn of its
// own, shown as 「<name>から: …」. Whether it can go now is answered at once.
export function sendFromApp(ask: AppSendAsk): SendResult {
  const link = useLink.getState();
  if (link.status !== 'linked') return 'lost';
  if (link.presence.state === 'sleeping') return 'sleeping';
  if (!canTalk(useChat.getState(), link)) return 'busy';
  const text = oneLine(ask.text, PHONE_APP_SEND_TEXT_MAX);
  const name = oneLine(ask.name, 40);
  const version = Math.floor(ask.version);
  if (
    !text ||
    !name ||
    !(version >= 1) ||
    JSON.stringify(ask.data ?? null).length > PHONE_APP_DATA_MAX
  )
    return 'invalid';
  const app: AppFrom = {
    id: ask.appId,
    version,
    ...(ask.data === undefined ? {} : { data: ask.data }),
    name,
    text,
  };
  say(appLine(app), null, undefined, app);
  return 'ok';
}
export const appLine = (app: { name: string; text: string }) =>
  `${app.name}から: ${app.text}`;

// A surface's button: a turn of its own, sent as a typed one is. text is what the chat
// shows as mine (and the PC keeps).
export function act(text: string, action: Action) {
  if (!canTalk(useChat.getState(), useLink.getState())) return;
  // Never only spaces: the PC takes no empty words.
  const words = text.trim() || action.name.trim() || 'press';
  say([...words].slice(0, MAX_TEXT).join(''), null, action);
}

// An action too big for the contract fails the same way each time: no "send again".
const fits = (action: Action) => JSON.stringify(action).length <= MAX_ACTION;
export const canResend = (m: Mine) => !m.action || fits(m.action);

// How far back the conversation's screen goes by itself.
const LATELY_MS = 12 * 60 * 60_000;
const LATELY_LINES = 60;

// What is on the screen may be gone on the PC: read again once nothing is going on.
let stale = false;
// The reading in charge: one at a time.
let reading = 0;

// Puts what was said lately on the screen: when the app opens, and again (anew) after
// something was forgotten. Asks until the PC has answered, or something else goes on.
export async function resume(anew = false) {
  if (anew) stale = true;
  const can = () => {
    const { phase, messages } = useChat.getState();
    return phase === 'idle' && (stale || messages.length === 0);
  };
  const mine = exchange;
  const me = ++reading;
  const door = currentDoor();
  const off = () => !can() || mine !== exchange || me !== reading;
  let answer: Lately | undefined;
  while (typeof answer !== 'object') {
    if (off()) return;
    answer = await door?.history({ limit: LATELY_LINES });
    if (answer === 'removed') return forgetLink(door);
    if (answer === undefined || answer === 'none' || off()) return;
    // Whether the PC is there at all is the watch's to say: it may be only this it cannot
    // answer.
    if (typeof answer === 'string') await restFor(AWAY_MS);
  }
  stale = false;
  const since = Date.now() - LATELY_MS;
  const lines = answer.lines.filter((l) => l.at >= since).map(fromLine);
  // What only this screen knows: the places of what was forgotten, and which words did not
  // get through. The PC may have those words all the same: it keeps a turn only once her
  // answer is whole, so then they did get through, and they are its line, unmarked.
  // The newest first: the same words typed again and answered are the later line, so they
  // take it, and the older ones, never answered, keep their mark.
  const now = useChat.getState().messages;
  const taken = new Set<string>();
  const kept = new Set<string>();
  for (const m of [...now].sort((a, b) => b.at - a.at)) {
    if (m.role !== 'me' || m.note !== 'failed') continue;
    const line = theLine(lines, m, taken);
    if (line) taken.add(line.id);
    else if (OURS.test(m.id)) kept.add(m.id);
    // One that was the PC's, and is not any more, was forgotten.
  }
  const ours = now.filter((m) => m.role === 'gone' || kept.has(m.id));
  const next = [...lines.reverse(), ...ours].sort((a, b) => a.at - b.at);
  moveSurfaces(now, next);
  useChat.setState({ messages: next });
}

// The screen is read anew: each surface goes under the same words as before. The history
// names an exchange otherwise than the turn, so the words are the only key: the same words
// nearest in time. Words it does not find (kept otherwise by the PC) leave the surface where
// it was, by its own turn; it goes only when that is forgotten (the event, the sweep, or
// the history's forget of its very line).
function moveSurfaces(before: Message[], after: Message[]) {
  const taken = new Set<string>();
  // One line for each message, whatever number of surfaces are under it.
  const found = new Map<string, Mine | Hers | null>();
  const lineOf = (old: Mine | Hers) => {
    const known = found.get(old.id);
    if (known !== undefined) return known;
    let best = after.find((m): m is Mine | Hers => m.id === old.id) ?? null;
    if (!best)
      for (const m of after) {
        if (
          m.role !== old.role ||
          taken.has(m.id) ||
          plain(m.text) !== plain(old.text)
        )
          continue;
        const far = Math.abs(m.at - old.at);
        if (far < SAME_MS && (!best || far < Math.abs(best.at - old.at)))
          best = m;
      }
    found.set(old.id, best);
    if (best) taken.add(best.id);
    return best;
  };
  const place = <T extends { anchor: string; turnId: string }>(x: T): T => {
    const old =
      before.find((m) => m.id === x.anchor) ??
      lastOf(before.filter((m) => m.role !== 'gone' && m.turnId === x.turnId));
    if (!old || old.role === 'gone') return x;
    const line = lineOf(old);
    return line
      ? { ...x, anchor: line.id, turnId: line.turnId ?? x.turnId }
      : x;
  };
  useSurfaces.setState((s) => ({
    surfaces: s.surfaces.map(place),
    cards: s.cards.map(place),
  }));
}

// The PC's line for words this screen marked as not got through: its own, or (sent from here
// and lost on the way back) the same words, dated by the end of her answer, so not before
// they were said (but for the two clocks), and the nearest of those. The same words sent
// again and answered are a later line, and stay unmarked as they are.
function theLine(lines: (Mine | Hers)[], m: Mine, taken: Set<string>) {
  let best: Mine | undefined;
  for (const l of lines) {
    if (l.role !== 'me' || taken.has(l.id)) continue;
    if (l.id === m.id) return l;
    if (
      !OURS.test(m.id) ||
      l.at < m.at - CLOCKS_MS ||
      l.at - m.at >= SAME_MS ||
      !l.photo !== !m.photo ||
      plain(l.text) !== plain(m.text)
    )
      continue;
    if (!best || l.at < best.at) best = l;
  }
  return best;
}
// The longest a written turn takes to its end: thinking gives up at 120 s (phone.deep), and
// a second try and the answer itself come on top. Not CLOCKS_MS, which is only the two
// clocks' difference.
const SAME_MS = 5 * 60_000;

type Lately = Awaited<ReturnType<Door['history']>>;

// A line the PC kept, as a message.
export function fromLine(l: Line): Mine | Hers {
  const { id, at, turn: turnId } = l;
  if (l.from === 'shino')
    return { id, role: 'shino', text: l.text, at, turnId, stopped: false };
  const [first = '', ...more] = l.text.split('\n');
  const photo = first === PHOTO_MARK;
  return {
    id,
    role: 'me',
    text: photo ? more.join('\n') : l.text,
    photo: photo ? { data: null, width: 0, height: 0 } : null,
    at,
    turnId,
    read: true,
    note: null,
  };
}
// What the PC writes for a picture.
const PHOTO_MARK = '（写真を1枚見せた）';

type Talk = Pick<ChatState, 'phase'>;
type LinkNow = ReturnType<typeof useLink.getState>;
export const canTalk = (
  chat: Talk,
  link: Pick<LinkNow, 'status' | 'presence'>,
) =>
  chat.phase === 'idle' &&
  link.status === 'linked' &&
  (link.presence.state === 'ready' ||
    // The PC takes a turn while it is busy and lets it wait (J1): only where this phone has
    // said so (can.jobs).
    (link.presence.state === 'busy' && jobHost.available));
export const canSend = (
  chat: Talk & Pick<ChatState, 'draft' | 'photo'>,
  link: Pick<LinkNow, 'status' | 'presence' | 'pictures'>,
) => canTalk(chat, link) && (chat.photo ? link.pictures : !!chat.draft.trim());

// Puts a picture by the message box, in place of the one before. Nothing is sent yet.
export const showPhoto = (image: PickedImage | null) =>
  useChat.setState({
    photo: image && {
      data: image.base64,
      width: image.width,
      height: image.height,
    },
  });

// Puts a text file's words into the message box, under its name. false: too long.
export function attach(name: string, text: string): boolean {
  const { draft } = useChat.getState();
  const words = `${draft.trim() ? `${draft.trimEnd()}\n\n` : ''}「${name}」\n${text.trim()}\n`;
  if ([...words].length > MAX_TEXT) return false;
  write(words);
  return true;
}

// Writes the message box from here (not from the keyboard).
export function write(draft: string) {
  useChat.setState((s) => ({ draft, draftRev: s.draftRev + 1 }));
}

const patchMine = (id: string, patch: Partial<Mine>) =>
  useChat.setState((s) => ({
    messages: s.messages.map((m) =>
      m.id === id && m.role === 'me' ? { ...m, ...patch } : m,
    ),
  }));

function say(
  text: string,
  photo: Photo | null,
  action?: Action,
  app?: AppFrom,
) {
  const id = nextId();
  // A new turn: the PC drops a call it held (the owner's next turn), and says anew how it is.
  approvalOver();
  useChat.setState({ unwell: null });
  // Too big for the contract: it would be refused, so it is not sent.
  const tooBig = !!action && !fits(action);
  useChat.setState((s) => ({
    messages: [
      ...s.messages,
      {
        id,
        role: 'me',
        text,
        photo,
        at: Date.now(),
        turnId: null,
        read: false,
        note: tooBig ? 'failed' : null,
        ...(tooBig ? { cause: 'too-big' as const } : {}),
        ...(action ? { action } : {}),
        ...(app ? { app } : {}),
      },
    ],
    ...(tooBig ? {} : { phase: 'sending' as const, stopping: false }),
  }));
  if (tooBig) return;
  setOwnTurn(true);
  void run(++exchange, currentDoor(), id, text, photo, action, app);
}

async function run(
  mine: number,
  door: Door | null,
  id: string,
  text: string,
  photo: Photo | null,
  action?: Action,
  app?: AppFrom,
) {
  const clientTurnId = newClientTurnId();
  const saidAt = Date.now();
  // The same words said just before are in the history too: this one is one more.
  // (The PC dates both by the end of her answer.)
  const { messages } = useChat.getState();
  const endOf = (m: Mine) =>
    messages.find((h) => h.role === 'shino' && h.turnId === m.turnId)?.at ??
    m.at;
  const same = messages.filter(
    (m) =>
      m.role === 'me' &&
      m.id !== id &&
      m.read &&
      m.note !== 'failed' &&
      endOf(m) > saidAt - CLOCKS_MS &&
      !m.photo === !photo &&
      plain(m.text) === plain(text),
  ).length;
  let turnId = '';
  while (!turnId) {
    const answer = await door?.post(
      clientTurnId,
      app ? app.text : text,
      photo?.data ?? undefined,
      action,
      app && {
        id: app.id,
        version: app.version,
        ...(app.data === undefined ? {} : { data: app.data }),
      },
    );
    if (mine !== exchange) return;
    if (answer === undefined || answer === 'removed') {
      takeBack(id, answer === 'removed' ? 'HTTP 401 unauthorized' : '未接続');
      return forgetLink(door);
    }
    if (answer === 'lost') {
      // Nobody knows whether it arrived: the same id again, until somebody does.
      await pause(missed());
      if (mine !== exchange) return;
    } else if (answer === 'invalid' || answer === 'too-large') {
      reached();
      patchMine(id, {
        note: 'failed',
        cause: answer === 'invalid' ? 'refused' : 'too-large',
      });
      return rest();
    } else if (answer === 'no-pictures') {
      reached();
      takeBack(id, 'HTTP 415 no_pictures');
      useLink.setState({ pictures: false });
      tellMe('PC 側で画像入力が無効です（HTTP 415 no_pictures）');
      return free();
    } else if (typeof answer === 'string') {
      // She cannot talk now: the words go back to the message box.
      takeBack(id, TAKEN_BACK[answer]);
      reached({ state: answer });
      return free();
    } else turnId = answer.turnId;
  }
  reached();
  patchMine(id, { read: true, turnId });
  await listenTo(mine, door, turnId, async () => {
    // The PC lost the turn, but she may have answered and kept it: then both are there.
    // Until it can say, nobody knows.
    for (let broken = 0; broken < BROKEN; ) {
      const book = await door?.history({ limit: LATELY_LINES });
      if (mine !== exchange) return false;
      if (book === 'lost') {
        // No signal, or a PC that is there and cannot read its history.
        const there = await door?.state();
        if (mine !== exchange) return false;
        if (typeof there === 'object') broken++;
        await pause(typeof there === 'object' ? AWAY_MS : missed());
      } else if (book === 'starting') {
        reached({ state: 'starting' });
        await pause(AWAY_MS);
      } else if (typeof book !== 'object') return false;
      else {
        const kept = book.lines
          .filter((l) => l.at > saidAt - CLOCKS_MS)
          .map(fromLine)
          .filter(
            (m) =>
              m.role === 'me' &&
              !m.photo === !photo &&
              plain(m.text) === plain(text),
          );
        return kept.length > same;
      }
      if (mine !== exchange) return false;
    }
    return false;
  });
}
// So many times the PC may be there and not read its history, before that is the answer.
const BROKEN = 3;
// The PC keeps the words without tabs and the like.
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
// The phone's clock and the PC's may differ by this much.
const CLOCKS_MS = 60_000;

// A turn of a phone's that this app did not begin, or began before it was closed: her
// answer is shown as it comes; what was asked comes from the history at its end.
export function follow(turnId: string) {
  if (useChat.getState().phase !== 'idle' || turnId === heard) return;
  setOwnTurn(true);
  // She is busy with this phone, not with the PC.
  reached({ state: 'ready' });
  stale = true;
  const mine = ++exchange;
  void listenTo(mine, currentDoor(), turnId, async () => true);
}

// The last turn heard to its end: the PC may name it once more.
let heard = '';

// Her answer to a turn, from its start to its end. kept: whether the history has it, asked
// when the PC does not know the turn any more.
async function listenTo(
  mine: number,
  door: Door | null,
  turnId: string,
  kept: () => Promise<boolean>,
) {
  ending = null;
  useChat.setState({
    phase: 'answering',
    stopping: false,
    streaming: {
      id: nextId(),
      turnId,
      full: '',
      text: '',
      thinking: false,
      queued: null,
    },
  });

  let after = 0;
  for (;;) {
    const asked = Date.now();
    // Read while the app is out of sight, the reply is not seen: the PC may keep it as a
    // notice for the phone.
    const answer = await door?.events(turnId, after, isShown());
    if (mine !== exchange) return;
    if (answer === undefined || answer === 'removed') {
      ending = { n: 0, type: 'done', reason: 'stop' };
      finish();
      return forgetLink(door);
    }
    if (answer === 'lost') {
      await pause(missed());
      if (mine !== exchange) return;
      continue;
    }
    reached();
    if (answer === 'gone') {
      // The PC's app started anew, or the turn is long over.
      const all = await kept();
      if (mine !== exchange) return;
      if (!all) {
        endedBy = 'gone';
        return end({ n: 0, type: 'done', reason: 'failed' });
      }
      stale = true;
      return rest();
    }
    for (const event of answer.events) {
      // Asked again after a lost answer, the same event can come twice.
      if (event.n <= after) continue;
      if (event.type === 'done') return end(event);
      take(event, turnId);
    }
    after = Math.max(after, answer.next);
    if (answer.done) {
      endedBy = 'no-done';
      return end({ n: 0, type: 'done', reason: 'failed' });
    }
    // An empty answer should have taken the server's whole wait: never ask in a tight loop.
    if (!answer.events.length && Date.now() - asked < 500) await pause(500);
    if (mine !== exchange) return;
  }
}

const TAKEN_BACK = {
  busy: 'HTTP 409 busy',
  sleeping: 'HTTP 423 sleeping',
  starting: 'HTTP 503 starting',
} as const;

// The message was not taken: it goes back to where it was typed. why: the cause, said for
// what cannot go back to the box.
function takeBack(id: string, why: string) {
  const { draft, photo, messages } = useChat.getState();
  const back = messages.find((m) => m.id === id);
  if (back?.role !== 'me') return;
  // A button's words are not typed ones, nor an app's: nothing goes to the message box.
  if (back.action || back.app) {
    useChat.setState({
      messages: messages.filter((m) => m !== back),
      phase: 'idle',
    });
    tellMe(
      back.app
        ? `「${back.app.name}」からの送信に失敗しました（${why}）`
        : `ボタン操作の送信に失敗しました（${why}）`,
    );
    return;
  }
  // Its own picture goes with it; there is room for one.
  if (back.photo && photo)
    tellMe('未送信の写真を戻しました。後から選択した写真は破棄されました');
  useChat.setState({
    messages: messages.filter((m) => m !== back),
    phase: 'idle',
    photo: back.photo ?? photo,
  });
  write([back.text, draft].filter((t) => t.trim()).join('\n'));
}

const patchStreaming = (patch: Partial<Streaming>) =>
  useChat.setState((s) =>
    s.streaming ? { streaming: { ...s.streaming, ...patch } } : s,
  );

function take(event: Exclude<TurnEvent, { type: 'done' }>, turnId: string) {
  const { streaming, messages } = useChat.getState();
  if (!streaming) return;
  if (event.type === 'queued') patchStreaming({ queued: event.position });
  else if (event.type === 'started') patchStreaming({ queued: null });
  else if (event.type === 'thinking') patchStreaming({ thinking: true });
  else if (event.type === 'text') {
    patchStreaming({ full: streaming.full + event.text, thinking: false });
    typeOut();
  } else if (event.type === 'silent') {
    patchStreaming({ thinking: false });
    const asked = messages.find((m) => m.role === 'me' && m.turnId === turnId);
    if (asked) patchMine(asked.id, { note: 'silent' });
  } else if (event.type === 'ui') {
    // Shown under her reply to this turn, once it is whole.
    applyUi(event.messages, { turnId, anchor: streaming.id });
  } else if (event.type === 'approve') {
    // A call the PC holds until it is confirmed here: its trust screen opens (src/Host.tsx).
    if (approveTimer) clearTimeout(approveTimer);
    const id = event.id;
    useChat.setState({ approving: { id, turnId } });
    approveTimer = setTimeout(() => approvalOver(id), APPROVE_MS);
  } else if (event.type === 'undo') {
    // Something she just did can be taken back: its control, under her reply.
    const { n: _n, type: _type, ...offer } = event;
    offerUndos([offer]);
    addUndoCard({
      id: `undo-${event.id}`,
      turnId,
      anchor: streaming.id,
      undoId: event.id,
    });
  } else if (event.type === 'hold') {
    // Something that needs her yes waits in 承認待ち: its card, under her reply.
    const { n: _n, type: _type, ...offer } = event;
    offerHolds([offer]);
    addHoldCard({
      id: `hold-${event.id}`,
      turnId,
      anchor: streaming.id,
      holdId: event.id,
    });
  } else if (event.type === 'app') {
    // An app she was asked for: its card, under her reply.
    addCard({
      id: `app-${turnId}-${event.n}`,
      turnId,
      anchor: streaming.id,
      op: event.op,
      name: event.name,
      appId: event.id,
      job: event.job,
    });
    if (event.job) watchJob(event.job);
  } else if (event.type === 'forgotten') {
    // The named turn goes, and so does the request to forget it.
    const named = event.turnId;
    const isNamed = (m: Message) =>
      m.role !== 'gone' && named !== null && m.turnId === named;
    const left = messages.filter(
      (m) => m.role === 'gone' || (m.turnId !== turnId && !isNamed(m)),
    );
    useChat.setState({ messages: left });
    dropSurfaces({
      ids: new Set(messages.filter((m) => !left.includes(m)).map((m) => m.id)),
      turns: new Set(named === null ? [turnId] : [turnId, named]),
    });
    if (messages.some(isNamed)) markGone();
    // A line that came from the history goes by another name there.
    void sweep(exchange, currentDoor());
  }
}

const markGone = () =>
  useChat.setState((s) =>
    lastOf(s.messages)?.role === 'gone'
      ? s
      : {
          messages: [
            ...s.messages,
            { id: nextId(), role: 'gone', at: Date.now() },
          ],
        },
  );

// Takes off the screen what came from the history and is not in it any more.
async function sweep(mine: number, door: Door | null) {
  const book = await door?.history({ limit: LATELY_LINES });
  if (mine !== exchange) return;
  if (typeof book !== 'object') {
    // Not known: everything is read again, now or once this turn is over.
    stale = true;
    return void resume(true);
  }
  const there = new Set(book.lines.map((l) => l.id));
  const since = book.before === null ? 0 : (lastOf(book.lines)?.at ?? 0);
  const left = (m: Message) =>
    m.role === 'gone' || OURS.test(m.id) || m.at < since || there.has(m.id);
  const { messages } = useChat.getState();
  if (messages.every(left)) return;
  useChat.setState({ messages: messages.filter(left) });
  dropSurfaces({
    ids: new Set(messages.filter((m) => !left(m)).map((m) => m.id)),
  });
  markGone();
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
  patchStreaming({ thinking: false, queued: null });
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
    heard = turnId;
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
    const unwell =
      reason === 'failed' && ending?.cause === 'unwell' && !endedBy;
    const cause = unwell ? 'unwell' : (endedBy ?? 'turn');
    endedBy = null;
    // One message for one cause: the band says it (with the PC's line), nothing else does;
    // a turn that ends well takes it away.
    if (unwell) useChat.setState({ unwell: ending?.detail ?? '' });
    else if (reason === 'stop') useChat.setState({ unwell: null });
    if (reason === 'failed' && !asked && !unwell) tellMe(FAILED_WORDS[cause]);
    if (asked && reason === 'failed')
      patchMine(asked.id, { note: 'failed', cause });
    else if (asked && !full && !asked.note)
      patchMine(asked.id, {
        note: reason === 'cancelled' ? 'stopped' : 'silent',
      });
  }
  rest();
}

// Nothing is going on any more, and nothing came of it: a reading it had stopped goes on.
function free() {
  setOwnTurn(false);
  void resume();
}

function rest() {
  if (typist) clearTimeout(typist);
  typist = null;
  ending = null;
  useChat.setState({ streaming: null, phase: 'idle', stopping: false });
  setOwnTurn(false);
  if (stale) void resume(true);
}

// Another link: what the one before said is not this one's. What is typed stays.
useLink.subscribe((now, before) => {
  if (now.nth <= before.nth) return;
  const { messages, phase } = useChat.getState();
  const last = lastOf(messages);
  if (phase === 'sending' && last) takeBack(last.id, '接続先が変更されました');
  const { draft, draftRev, photo } = useChat.getState();
  resetChat();
  useChat.setState({ draft, draftRev, photo });
});

// For the tests and the dev scenes: an empty conversation, nothing going on.
export function resetChat() {
  exchange++;
  if (approveTimer) clearTimeout(approveTimer);
  approveTimer = null;
  if (typist) clearTimeout(typist);
  typist = null;
  ending = null;
  stale = false;
  heard = '';
  useChat.setState(useChat.getInitialState(), true);
  resetSurfaces();
}
