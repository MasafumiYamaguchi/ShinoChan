import { create } from 'zustand';

import type {
  Door,
  NoBook,
  SelfInfo,
  Thread,
  ThreadDetail,
  ThreadPress,
} from '../door/client.js';
import type { Load } from './book.js';
import { currentDoor, forgetLink, useLink } from './link.js';
import { clockOf, dateLabel, dollars, lostWords } from './words.js';

// Her own errands (docs/connection.md, 「用事」): the PC keeps and runs them; the app lists
// them, shows one, and says 止める / 再開 / 削除 or a reply to it.

type Draft = { text: string; rev: number };
type SelfState = {
  self: SelfInfo | null;
  list: Thread[];
  load: Load;
  // Why the switch did not move.
  switchSays: string | null;
  switching: boolean;
  // The errand on the screen. 'gone': the PC no longer has it.
  id: string | null;
  open: ThreadDetail | null;
  openLoad: Load | 'gone';
  // By errand: what is being typed to it, the press on its way, why the last did not work.
  drafts: Record<string, Draft>;
  busy: Record<string, ThreadPress['action'] | undefined>;
  says: Record<string, string | undefined>;
};
const START: SelfState = {
  self: null,
  list: [],
  load: 'idle',
  switchSays: null,
  switching: false,
  id: null,
  open: null,
  openLoad: 'idle',
  drafts: {},
  busy: {},
  says: {},
};
export const useSelf = create<SelfState>(() => START);
const set = useSelf.setState;

export const NO_SELF = 'PC 側で用事の機能が無効です（HTTP 404 no_route）';
export const GONE = '用事が見つかりません（HTTP 404 unknown）';
const REMOVED = 'この端末の登録が PC にありません（HTTP 401 unauthorized）';

function failureLine(a: NoBook | 'unknown' | 'state'): string {
  switch (a) {
    case 'none':
      return NO_SELF;
    case 'unknown':
      return GONE;
    case 'state':
      return 'この状態では操作できません（HTTP 409 state）';
    case 'starting':
      return 'PC が起動処理中です（HTTP 503 starting）';
    case 'removed':
      return REMOVED;
    case 'lost':
      return lostWords();
  }
}

// --- Reading ---------------------------------------------------------------------------

// The reading in charge of each: the newest wins.
let listing = 0;
let opening = 0;

export async function loadThreads() {
  const door = currentDoor();
  if (!door) return;
  const me = ++listing;
  set((s) => ({ load: s.load === 'ready' ? 'ready' : 'loading' }));
  const answer = await door.threads();
  if (me !== listing || door !== currentDoor()) return;
  if (answer === 'removed') return forgetLink(door);
  if (typeof answer === 'string') {
    set({ load: answer === 'none' ? 'none' : 'failed' });
    return;
  }
  set({ self: answer.self, list: answer.threads, load: 'ready' });
}

export async function openThread(id: string) {
  const door = currentDoor();
  if (!door) return;
  const me = ++opening;
  set((s) =>
    s.id === id && s.open
      ? { openLoad: 'ready' }
      : { id, open: null, openLoad: 'loading' },
  );
  const answer = await door.thread(id);
  if (me !== opening || door !== currentDoor()) return;
  if (answer === 'removed') return forgetLink(door);
  if (typeof answer === 'string') {
    if (answer === 'unknown') set({ open: null, openLoad: 'gone' });
    // What is on the screen stays when it could not be read again.
    else if (!useSelf.getState().open)
      set({ openLoad: answer === 'none' ? 'none' : 'failed' });
    return;
  }
  set((s) => ({
    open: answer,
    openLoad: 'ready',
    // Opened is read.
    list: s.list.map((t) => (t.id === id ? { ...t, unread: false } : t)),
  }));
}

// --- Pressing --------------------------------------------------------------------------

// The errand's row as the PC answered it: in the list, and on its page.
function put(row: Thread) {
  const { results: _, ...head } = row;
  set((s) => ({
    list: s.list.map((t) => (t.id === row.id ? row : t)),
    open: s.open?.id === row.id ? { ...s.open, ...head } : s.open,
  }));
}

async function ask(
  door: Door,
  id: string,
  press: ThreadPress,
): Promise<boolean> {
  set((s) => ({
    busy: { ...s.busy, [id]: press.action },
    says: { ...s.says, [id]: undefined },
  }));
  const answer = await door.pressThread(id, press);
  // Another link came meanwhile: this one is not its.
  if (door !== currentDoor()) return false;
  set((s) => ({ busy: { ...s.busy, [id]: undefined } }));
  if (answer === 'removed') {
    forgetLink(door);
    return false;
  }
  if (typeof answer === 'string') {
    set((s) => ({ says: { ...s.says, [id]: failureLine(answer) } }));
    // What this app knew of it is not what the PC has.
    if (answer === 'state' || answer === 'unknown') void openThread(id);
    return false;
  }
  put(answer);
  return true;
}

export async function pressThread(
  id: string,
  what: 'stop' | 'resume' | 'drop',
) {
  const door = currentDoor();
  if (!door || useSelf.getState().busy[id]) return false;
  const done = await ask(door, id, { action: what });
  if (done) {
    if (what !== 'drop') void openThread(id);
    void loadThreads();
  }
  return done;
}

export function typeReply(id: string, text: string) {
  set((s) => ({
    drafts: { ...s.drafts, [id]: { rev: s.drafts[id]?.rev ?? 0, text } },
  }));
}

// Cleared when the PC has it; kept when it could not be sent.
export async function sendReply(id: string) {
  const door = currentDoor();
  const text = useSelf.getState().drafts[id]?.text.trim();
  if (!door || !text || useSelf.getState().busy[id]) return;
  if (!(await ask(door, id, { action: 'reply', text }))) return;
  set((s) => {
    const now = s.drafts[id];
    // More was typed meanwhile: that stays.
    if (now?.text.trim() !== text) return s;
    return {
      drafts: { ...s.drafts, [id]: { text: '', rev: now.rev + 1 } },
    };
  });
  void openThread(id);
  void loadThreads();
}

export async function setSelfEnabled(enabled: boolean) {
  const door = currentDoor();
  if (!door || useSelf.getState().switching) return;
  set({ switching: true, switchSays: null });
  const answer = await door.setSelf(enabled);
  if (door !== currentDoor()) return;
  if (answer === 'removed') return forgetLink(door);
  if (typeof answer === 'string') {
    set({ switching: false, switchSays: failureLine(answer) });
    return;
  }
  set((s) => ({
    switching: false,
    self: s.self && { ...s.self, enabled: answer.enabled },
  }));
  void loadThreads();
}

// --- Words -----------------------------------------------------------------------------

export function pausedLine(self: SelfInfo): string | null {
  if (self.paused === 'day') return '今日の上限に達しました';
  return self.paused === 'month'
    ? `今月の上限（${dollars(self.limitUsd)}）に達しました`
    : null;
}

export function sinceWords(at: number, now = Date.now()): string {
  const min = Math.max(1, Math.floor((now - at) / 60_000));
  if (min < 60) return `${min} 分前から`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} 時間前から`;
  return `${Math.floor(min / (24 * 60))} 日前から`;
}

// When it ended: "今日 21:34", "昨日 23:10", and only the day before that.
export function endedWords(at: number, now = Date.now()): string {
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(at) === day(now)) return `今日 ${clockOf(at)}`;
  if (day(at) === day(now - 86_400_000)) return `昨日 ${clockOf(at)}`;
  const d = new Date(at);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

const waitingWords = (t: { state: string; waitFor: string }) =>
  t.waitFor || (t.state === 'waiting' ? '返事待ち' : '');

export type Section = 'doing' | 'next' | 'stopped' | 'done';
export const SECTIONS: [Section, string][] = [
  ['doing', '進行中'],
  ['next', 'これから'],
  ['stopped', '停止中'],
  ['done', '終わったもの'],
];
// null: not shown (dropped).
export function sectionOf(
  t: Pick<Thread, 'state' | 'doing' | 'stopped'>,
): Section | null {
  if (t.state === 'dropped') return null;
  if (t.doing) return 'doing';
  if (t.state === 'done') return 'done';
  return t.stopped ? 'stopped' : 'next';
}

// The second line of a row. since: from GET /v1/state, for the one she is on.
export function rowSub(t: Thread, since: number, now = Date.now()): string {
  switch (sectionOf(t)) {
    case 'doing':
      return sinceWords(since, now);
    case 'done': {
      const when = endedWords(t.updatedAt, now);
      return t.results > 0 ? `${when}・成果 ${t.results}` : when;
    }
    case 'stopped':
      return waitingWords(t) || '手動で停止';
    default:
      return (
        waitingWords(t) ||
        (t.nextAt === null
          ? endedWords(t.updatedAt, now)
          : `次は ${dateLabel(t.nextAt, now)}`)
      );
  }
}

// The line under the title on its own page.
export function headLine(
  t: ThreadDetail,
  since: number,
  now = Date.now(),
): string {
  const join = (a: string, b: string) => (b ? `${a}・${b}` : a);
  switch (sectionOf(t)) {
    case 'doing':
      return join('進行中', sinceWords(since, now));
    case 'done':
      return join('完了', endedWords(t.updatedAt, now));
    case 'stopped':
      return join('停止中', waitingWords(t));
    case 'next':
      return (
        waitingWords(t) ||
        (t.nextAt === null ? 'これから' : `次は ${dateLabel(t.nextAt, now)}`)
      );
    default:
      return '';
  }
}

// One line of the log: "検索: …"; a failure says so after it, with the cause the PC put in
// brackets at the end of the summary: "検索: 天気 週間 — 失敗（タイムアウト）".
export function logLine(l: ThreadDetail['log'][number]): string {
  const word =
    l.outcome === 'error' ? '失敗' : l.outcome === 'denied' ? '拒否' : '';
  const cause = word ? /^(.*?)(（[^（）]*）)$/.exec(l.summary) : null;
  const summary = cause?.[1] ?? l.summary;
  const said = summary ? `${l.label}: ${summary}` : l.label;
  return word ? `${said} — ${word}${cause?.[2] ?? ''}` : said;
}

// Newest first, whichever way the PC listed them.
export function newestFirst(log: ThreadDetail['log']): ThreadDetail['log'] {
  const first = log[0];
  const last = log[log.length - 1];
  const list = first && last && first.at < last.at ? [...log].reverse() : log;
  return [...list].sort((a, b) => b.at - a.at);
}

// A new link: what the one before had is not this one's.
useLink.subscribe((now, before) => {
  if (now.nth !== before.nth) resetSelf();
});

export function resetSelf() {
  listing++;
  opening++;
  set(START, true);
}
