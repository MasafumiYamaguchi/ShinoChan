import { List, type ListRef } from '@lynx-js/lynx-ui';
import { useEffect, useRef } from '@lynx-js/react';

import type { CostStop, Notice } from '../../door/client.js';
import type { Pressed } from '../../overlays/ForgetSheet.js';
import { type Message, useChat } from '../../state/chat.js';
import { useJobs } from '../../state/jobs.js';
import {
  NOTICE_TAG,
  noticesAmong,
  noticeText,
  openDone,
  useNotices,
  withNotices,
} from '../../state/notices.js';
import { surfaceTyping, useSurfaces } from '../../state/surfaces.js';
import { dateLabel } from '../../state/words.js';
import { AppCardView } from './AppCard.js';
import { CostCardView } from './CostCard.js';
import { HoldCardsView } from './HoldCard.js';
import { JobCardsView } from './JobCard.js';
import {
  DateChip,
  GoneChip,
  MyMessage,
  ShinoMessage,
  StreamingMessage,
} from './Messages.js';
import { SurfaceView } from './Surface.js';
import styles from './Thread.module.css';
import { UndoCardView } from './UndoCard.js';

export type Item =
  | Message
  | { id: string; role: 'streaming' }
  | { id: string; role: 'date'; at: number }
  | { id: string; role: 'surface'; surfaceId: string }
  | { id: string; role: 'app'; cardId: string }
  | { id: string; role: 'undo'; undoId: string }
  | { id: string; role: 'hold'; holdIds: string[] }
  | { id: string; role: 'jobs'; ids: string[] }
  | { id: string; role: 'cost'; noticeId: string; stop: CostStop }
  | { id: string; role: 'notice'; at: number; notice: Notice };

// Where a surface (or an app's card) is shown: its id, her reply's id, and its turn's.
type Placed = {
  id: string;
  anchor: string;
  turnId: string;
  // 'card': an app's. 'undo' / 'hold': id is the record's.
  kind?: 'card' | 'undo' | 'hold';
};

// A new time is shown after a pause this long.
const NEW_TIME_MS = 60 * 60_000;

export function itemsOf(
  messages: Message[],
  notices: Notice[],
  streamingId: string | null,
  surfaces: Placed[],
  answering: string | null,
  // The stopped jobs the PC offers 「続ける」 for: under the newest reply notice.
  gone: string[] = [],
): Item[] {
  // A surface goes under her reply; with no reply (she said nothing), under my words of
  // that turn. Not while the reply is still arriving.
  const under = new Map<string, Placed[]>();
  for (const s of surfaces) {
    if (s.anchor === answering) continue;
    const reply = messages.find((m) => m.id === s.anchor);
    let at = reply?.id;
    if (!at)
      for (const m of messages)
        if (m.role !== 'gone' && m.turnId === s.turnId) at = m.id;
    if (at) under.set(at, [...(under.get(at) ?? []), s]);
  }
  const items: Item[] = [];
  const shown = new Set<string>();
  const shownHolds = new Set<string>();
  let last = Number.NEGATIVE_INFINITY;
  for (const one of withNotices(messages, noticesAmong(messages, notices))) {
    const m: Message | Item =
      'role' in one
        ? one
        : { id: noticeKey(one.id), role: 'notice', at: one.at, notice: one };
    if (m.at - last >= NEW_TIME_MS)
      items.push({ id: `at-${m.id}`, role: 'date', at: m.at });
    last = m.at;
    items.push(m);
    // A record is shown once, wherever it came with.
    const undo = (id: string) => {
      if (shown.has(id)) return;
      shown.add(id);
      items.push({ id: `undo-${id}`, role: 'undo', undoId: id });
    };
    // Her 承認待ち, once each, the same kind together (HoldCardsView).
    const held: string[] = [];
    const hold = (id: string) => {
      if (shownHolds.has(id)) return;
      shownHolds.add(id);
      held.push(id);
    };
    for (const s of under.get(m.id) ?? [])
      if (s.kind === 'undo') undo(s.id);
      else if (s.kind === 'hold') hold(s.id);
      else
        items.push(
          s.kind === 'card'
            ? { id: s.id, role: 'app', cardId: s.id }
            : { id: `ui-${s.id}`, role: 'surface', surfaceId: s.id },
        );
    // What an unattended turn did, under its notice.
    if (m.role === 'notice') for (const o of m.notice.undo) undo(o.id);
    if (m.role === 'notice') for (const o of m.notice.holds) hold(o.id);
    if (held.length)
      items.push({ id: `hold-${held[0]}`, role: 'hold', holdIds: held });
    // The day's runaway stop: its 「今日は続ける」, under its notice.
    if (m.role === 'notice' && m.notice.costStop)
      items.push({
        id: `cost-${m.notice.id}`,
        role: 'cost',
        noticeId: m.notice.id,
        stop: m.notice.costStop,
      });
  }
  if (gone.length) {
    let at = -1;
    items.forEach((m, i) => {
      if (m.role === 'notice' && m.notice.kind === 'reply') at = i;
    });
    if (at >= 0)
      items.splice(at + 1, 0, {
        id: `jobs-${gone[0]}`,
        role: 'jobs',
        ids: gone,
      });
  }
  if (streamingId) items.push({ id: streamingId, role: 'streaming' });
  return items;
}

const noticeKey = (id: string) => `n-${id}`;

// Where the tapped notice is in the list: its own row, or the reply it was not shown
// twice for (same turn, or the same words). -1: not here (yet).
function openAt(items: Item[], notices: Notice[], open: string): number {
  const own = items.findIndex((m) => m.id === noticeKey(open));
  if (own >= 0) return own;
  const n = notices.find((x) => x.id === open);
  if (!n) return -1;
  for (let i = items.length - 1; i >= 0; i--) {
    const m = items[i];
    if (m?.role !== 'shino' && m?.role !== 'me') continue;
    if (n.turnId !== null && m.turnId === n.turnId) return i;
    if (
      m.role === 'shino' &&
      n.text !== null &&
      m.text.trim() === n.text.trim()
    )
      return i;
  }
  return -1;
}

const placed = (key: string): Placed[] =>
  key
    ? key.split('\n').map((line) => {
        const [id = '', anchor = '', turnId = '', kind = ''] = line.split('\t');
        return {
          id,
          anchor,
          turnId,
          ...(kind === 'card' || kind === 'undo' || kind === 'hold'
            ? { kind }
            : {}),
        };
      })
    : [];

// What the conversation is made of now, here and over her room's screen.
export function useItems() {
  const messages = useChat((s) => s.messages);
  const notices = useNotices((s) => s.list);
  // Her cell appears with the dots or the first words, not when the turn is taken.
  const streamingId = useChat((s) =>
    s.streaming &&
    (s.streaming.thinking || s.streaming.text || s.streaming.queued !== null)
      ? s.streaming.id
      : null,
  );
  const answering = useChat((s) => s.streaming?.id ?? null);
  // Only where they are: what is in them is each surface's own to draw.
  const surfaceKey = useSurfaces((s) =>
    [
      ...s.surfaces.map((x) => `${x.id}\t${x.anchor}\t${x.turnId}`),
      ...s.cards.map((x) => `${x.id}\t${x.anchor}\t${x.turnId}\tcard`),
      ...s.undos.map((x) => `${x.undoId}\t${x.anchor}\t${x.turnId}\tundo`),
      ...s.holds.map((x) => `${x.holdId}\t${x.anchor}\t${x.turnId}\thold`),
    ].join('\n'),
  );

  // Read where the PC takes jobs; only the ones it offers 「続ける」 for.
  const goneKey = useJobs((s) =>
    s.list
      .filter((j) => j.canContinue)
      .map((j) => j.id)
      .join(','),
  );
  const gone = goneKey ? goneKey.split(',') : [];
  const items = itemsOf(
    messages,
    notices,
    streamingId,
    placed(surfaceKey),
    answering,
    gone,
  );
  return { items, messages, notices, surfaceKey };
}

// onNotice: a notice was pressed (to forget it). onApps: to the tool box (an app's notice
// or card). onSends: to the mails before they go (a mail's notice).
export function Thread({
  onNotice,
  onApps,
  onSends,
}: {
  onNotice?: (pressed: Pressed) => void;
  onApps?: () => void;
  onSends?: () => void;
} = {}) {
  const { items, messages, notices, surfaceKey } = useItems();
  const open = useNotices((s) => s.open);
  const list = useRef<ListRef>(null);
  const count = items.length;
  // Probe names for the layout probe (dev builds): me0, ai0, me1, ai1… by kind.
  const seen = { me: 0, shino: 0 };
  const probeNames = items.map((m) =>
    m.role === 'me'
      ? `me${seen.me++}`
      : m.role === 'shino'
        ? `ai${seen.shino++}`
        : undefined,
  );

  // Keep the newest line in view: on a new item, and when a message changes (the reply is
  // committed and the count stays the same, a note appears under it). While text arrives,
  // FollowStream does it, so this screen does not re-render per chunk.
  // The first render opens at the bottom (initialScrollIndex) without scrolling.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    list.current?.scrollTo(true, 'bottom', count - 1, 0);
  }, [count, messages, surfaceKey]);

  // A notification was tapped: its notice is shown, once it is here. A reply the
  // conversation has already is shown where it is.
  const at = open ? openAt(items, notices, open) : -1;
  useEffect(() => {
    if (at < 0) return;
    const timer = setTimeout(() => {
      list.current?.scrollTo(true, 'middle', at, 0);
      openDone();
    }, 100);
    return () => clearTimeout(timer);
  }, [at]);

  // And when the keyboard, a notice or a longer draft takes room. A moment after the new
  // height is known: the native list does not have it yet when the event comes, and at its
  // old height it is at its end already and does not move.
  const height = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onHeight = (next: number) => {
    const before = height.current;
    height.current = next;
    // Not while a surface's input has the keyboard: it would go out of sight.
    if (next >= before || surfaceTyping()) return;
    clearTimeout(settle.current);
    settle.current = setTimeout(
      () => list.current?.scrollTo(true, 'bottom', count - 1, 0),
      100,
    );
  };
  useEffect(() => () => clearTimeout(settle.current), []);

  return (
    <view
      className={styles.box}
      bindlayoutchange={(e) => onHeight(e.detail.height)}
    >
      <List
        ref={list}
        className={styles.thread}
        listId="thread"
        listType="single"
        spanCount={1}
        scrollOrientation="vertical"
        useRefactorList={true}
        initialScrollIndex={count - 1}
      >
        {/* One array, so the arriving reply keeps its list-item (same key) when it
            is committed: the native list updates that cell instead of removing
            it and inserting a new one. */}
        {items.map((m, i) => (
          <list-item key={m.id} item-key={m.id}>
            {m.role === 'date' ? (
              <DateChip label={dateLabel(m.at)} first={i === 0} />
            ) : m.role === 'gone' ? (
              <GoneChip />
            ) : m.role === 'streaming' ? (
              <StreamingMessage />
            ) : m.role === 'surface' ? (
              <SurfaceView id={m.surfaceId} />
            ) : m.role === 'app' ? (
              <AppCardView id={m.cardId} onApps={onApps} />
            ) : m.role === 'undo' ? (
              <UndoCardView undoId={m.undoId} />
            ) : m.role === 'hold' ? (
              <HoldCardsView ids={m.holdIds} />
            ) : m.role === 'jobs' ? (
              <JobCardsView ids={m.ids} />
            ) : m.role === 'cost' ? (
              <CostCardView noticeId={m.noticeId} stop={m.stop} />
            ) : m.role === 'notice' ? (
              <ShinoMessage
                text={noticeText(m.notice)}
                stopped={false}
                tag={NOTICE_TAG[m.notice.kind]}
                muted={m.notice.text === null}
                onTap={() =>
                  // An app's: to the tool box, where it is. A mail's: to the mails
                  // before they go.
                  m.notice.kind === 'app'
                    ? onApps?.()
                    : m.notice.kind === 'send'
                      ? onSends?.()
                      : onNotice?.({
                          kind: 'notice',
                          id: m.notice.id,
                          text: noticeText(m.notice),
                        })
                }
              />
            ) : m.role === 'me' ? (
              <MyMessage message={m} probeName={probeNames[i]} />
            ) : (
              <ShinoMessage
                text={m.text}
                stopped={m.stopped}
                probeName={probeNames[i]}
                acts={m === messages[messages.length - 1]}
              />
            )}
          </list-item>
        ))}
      </List>
      <FollowStream list={list} last={count - 1} />
    </view>
  );
}

// Scrolls with the arriving text. Subscribes to the streaming text alone and renders nothing.
function FollowStream({
  list,
  last,
}: {
  list: { current: ListRef | null };
  last: number;
}) {
  const first = useRef(true);
  const text = useChat((s) => s.streaming?.text ?? null);
  const thinking = useChat((s) => s.streaming?.thinking ?? false);
  const queued = useChat((s) => s.streaming?.queued ?? null);
  useEffect(() => {
    // The list opens at the bottom by itself.
    if (first.current) first.current = false;
    else if (text !== null) list.current?.scrollTo(false, 'bottom', last, 0);
  }, [text, thinking, queued, last, list]);
  return null;
}
