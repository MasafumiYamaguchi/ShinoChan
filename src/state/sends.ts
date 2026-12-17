import { create } from 'zustand';

import type { SendAddress, SendItem, SendState } from '../door/client.js';
import { sends as host, type OpenSend } from '../native/sends.js';
import type { Load } from './book.js';
import { currentDoor, forgetLink, useLink } from './link.js';

// Her mails that wait for 「送る」 on this phone (docs/connection.md, 「送る前の確認」): the
// list only. A tap opens the host's own confirm screen, which reads the mail, checks it and
// sends it; the page never has the mail's body, and never sends.

type SendsState = {
  // Waiting first, then the ones over, newest first.
  list: SendItem[];
  load: Load;
};

const START: SendsState = { list: [], load: 'idle' };
export const useSends = create<SendsState>(() => START);
const set = useSends.setState;

// The reading in charge: the newest wins.
let reading = 0;

export async function loadSends() {
  const door = currentDoor();
  if (!door) return set({ load: 'failed' });
  const me = ++reading;
  set((s) => ({ load: s.load === 'ready' ? 'ready' : 'loading' }));
  const answer = await door.sends();
  if (me !== reading || door !== currentDoor()) return;
  if (answer === 'removed') return forgetLink(door);
  if (answer === 'none') return set({ list: [], load: 'none' });
  if (typeof answer === 'string') return set({ load: 'failed' });
  set({ list: ordered(answer), load: 'ready' });
}

const order = (s: SendState) => (s === 'waiting' || s === 'sending' ? 0 : 1);
export const ordered = (list: SendItem[]): SendItem[] =>
  [...list].sort(
    (a, b) =>
      order(a.state) - order(b.state) ||
      (b.expiresAt ?? 0) - (a.expiresAt ?? 0),
  );

// A mail's confirm screen. Only a waiting one can be sent there; the others show what
// became of them.
export const openSend = (id: string): OpenSend => host.open(id);

// The home's line, when there are some.
export const waitingTitle = (n: number) => `送る前の確認 ${n} 件`;
export const waitingCount = (s: { sends: { waiting: number } | null }) =>
  s.sends?.waiting ?? 0;

// Where it goes, in a line: the names (or the address when there is none); the confirm
// screen shows every address in full.
export function toLine(item: SendItem): string {
  const names = [...item.to, ...item.cc, ...item.bcc].map(nameOf);
  if (names.length === 0) return '宛先なし';
  return names.length > 3
    ? `${names.slice(0, 3).join('、')} ほか ${names.length - 3} 件`
    : names.join('、');
}
const nameOf = (a: SendAddress) => a.name.trim() || a.address;

export const SEND_STATE: Record<SendState, string> = {
  waiting: '送る前',
  sending: '送っています',
  sent: '送りました',
  failed: '送れませんでした',
  unknown: '送れたか分かりません（Gmail の送信済みを見てください）',
  cancelled: 'やめました',
  expired: '期限切れ（送っていません）',
};

// "15:30 まで"; null when it is over, or not said.
export function untilLabel(item: SendItem, now = Date.now()): string | null {
  if (item.state !== 'waiting' || item.expiresAt === null) return null;
  if (item.expiresAt <= now) return '期限切れ';
  const at = new Date(item.expiresAt);
  return `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')} まで`;
}

export const NO_SENDS = 'PC の側で、送る前の確認が使えません';
export const NO_SCREEN =
  'この端末では確かめられません。ShinoChan のアプリで開いてください';

// The count on the home changed (one was sent, cancelled, or came): the list is read again
// while it is shown.
export const watchSends = (): (() => void) =>
  useLink.subscribe((now, before) => {
    if (JSON.stringify(now.sends) !== JSON.stringify(before.sends))
      void loadSends();
  });

export function resetSends() {
  reading++;
  set(START, true);
}
