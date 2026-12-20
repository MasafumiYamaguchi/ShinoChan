import { create } from 'zustand';

import type { Notice } from '../door/client.js';
import { jobHost } from '../native/job.js';
import { notify } from '../native/notify.js';
import type { Message } from './chat.js';
import { offerHolds } from './hold.js';
import { loadJobs } from './jobs.js';
import { currentDoor, forgetLink, isShown, useLink } from './link.js';
import { offerUndos } from './undo.js';

// What the PC kept for this phone while it was not looking (docs/connection.md, 「通知」):
// the reply to a turn it did not see, a reminder, a word from her. Shown in the
// conversation among the messages, by time. Seen once the conversation is on the screen.

type NoticesState = {
  // Oldest first.
  list: Notice[];
  // A notification was tapped: the conversation goes to this one.
  open: string | null;
};

export const useNotices = create<NoticesState>(() => ({
  list: [],
  open: null,
}));

// So many are asked for: the newest. Older ones are in the PC for a week, and seen.
const PAGE = 50;

// The reading in charge: one at a time, the newest wins.
let reading = 0;
// The conversation's screen is up.
let looking = false;

export async function loadNotices() {
  const door = currentDoor();
  if (!door) return;
  const me = ++reading;
  const page = await door.notices({ limit: PAGE });
  if (me !== reading || door !== currentDoor()) return;
  if (page === 'removed') return forgetLink(door);
  // A PC without notices: a tapped one cannot be shown.
  if (page === 'none') useNotices.setState({ open: null });
  // None for now: nothing changes.
  if (typeof page === 'string') return;
  const list = [...page.notices].sort((a, b) => a.at - b.at);
  offerUndos(page.notices.flatMap((n) => n.undo));
  offerHolds(page.notices.flatMap((n) => n.holds));
  // The jobs a result or an interruption is about: 「続ける」 where the PC offers it.
  if (jobHost.available) void loadJobs();
  const { open } = useNotices.getState();
  // A tapped one that is no longer there (withdrawn, forgotten): nothing to go to.
  useNotices.setState({
    list,
    open: open && list.some((n) => n.id === open) ? open : null,
  });
  // The phone's own notifications of what was seen elsewhere, or withdrawn, go.
  notify.clearExcept(unseen().map((n) => n.id));
  seeIfLooking();
}

const unseen = () => useNotices.getState().list.filter((n) => !n.seen);

// The conversation's screen came up, or went.
export function setLooking(on: boolean) {
  looking = on;
  seeIfLooking();
}

// What is on the screen is seen: the PC is told, and the phone's notifications go.
export function seeIfLooking() {
  if (!looking || !isShown()) return;
  const ids = unseen().map((n) => n.id);
  const door = currentDoor();
  if (!ids.length || !door) return;
  useNotices.setState((s) => ({
    list: s.list.map((n) => (ids.includes(n.id) ? { ...n, seen: true } : n)),
  }));
  notify.clearExcept([]);
  // Not told: it stays unseen on the PC, and is seen again next time.
  void door.seen(ids).then((left) => {
    if (left !== null && door === currentDoor())
      useLink.setState({ notices: left });
  });
}

// A notification was tapped: the conversation shows that notice (src/screens/talk/Thread.tsx),
// once the list from the PC has it.
export function openNotice(id: string) {
  useNotices.setState({ open: id });
  void loadNotices();
}

export const openDone = () => useNotices.setState({ open: null });

// It was forgotten (src/state/book.ts).
export const dropNotice = (id: string) =>
  useNotices.setState((s) => ({ list: s.list.filter((n) => n.id !== id) }));

// How a notice is written in the conversation. A failed reply has no words of its own.
export const FAILED_REPLY = '応答の生成に失敗しました';
export const noticeText = (n: Notice) => n.text ?? FAILED_REPLY;

// Its tag over the bubble; a reply has none, as it is one of her replies.
export const NOTICE_TAG: Record<Notice['kind'], string | null> = {
  reply: null,
  reminder: 'リマインダー',
  talk: 'しのから',
  test: 'テスト通知',
  app: '道具',
  send: '送る前の確認',
};

const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
// The PC dates a reply's line in the history by the end of her answer, as its notice.
const NEAR_MS = 5 * 60_000;

// The notices to show among these messages. A reply the screen has already (received
// as it came, or read from the history) is not shown twice.
export function noticesAmong(messages: Message[], list: Notice[]): Notice[] {
  return list.filter((n) => {
    if (n.kind !== 'reply') return true;
    if (
      messages.some(
        (m) =>
          m.role !== 'gone' &&
          n.turnId !== null &&
          m.turnId === n.turnId &&
          // Her reply to it; or, for one that failed, my words marked so already.
          (m.role === 'shino' || (n.text === null && m.note === 'failed')),
      )
    )
      return false;
    // The history names the turn otherwise: the same words at about the same time.
    return !(
      n.text !== null &&
      messages.some(
        (m) =>
          m.role === 'shino' &&
          Math.abs(m.at - n.at) < NEAR_MS &&
          plain(m.text) === plain(n.text ?? ''),
      )
    );
  });
}

// Messages and notices in the order of time; a notice goes after what has the same time.
export function withNotices<T extends { at: number }>(
  messages: T[],
  notices: Notice[],
): (T | Notice)[] {
  const out: (T | Notice)[] = [];
  let i = 0;
  for (const m of messages) {
    while (i < notices.length && (notices[i]?.at ?? 0) < m.at)
      out.push(notices[i++] as Notice);
    out.push(m);
  }
  while (i < notices.length) out.push(notices[i++] as Notice);
  return out;
}

// A new link (or none): the notices of the one before are not this one's. And the PC says
// there are some not seen.
useLink.subscribe((now, before) => {
  if (now.nth !== before.nth) {
    reading++;
    // What a tapped notification opens stays: at a cold start the link comes after it.
    useNotices.setState({ list: [] });
    if (now.status === 'linked') void loadNotices();
  } else if (now.notices > 0 && now.notices !== before.notices)
    void loadNotices();
});

export function resetNotices() {
  reading++;
  looking = false;
  useNotices.setState({ list: [], open: null }, true);
}
