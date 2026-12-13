import { List, type ListRef } from '@lynx-js/lynx-ui';
import { useEffect, useRef } from '@lynx-js/react';

import { type Message, useChat } from '../../state/chat.js';
import { dateLabel } from '../../state/words.js';
import {
  DateChip,
  GoneChip,
  MyMessage,
  ShinoMessage,
  StreamingMessage,
} from './Messages.js';
import styles from './Thread.module.css';

type Item =
  | Message
  | { id: string; role: 'streaming' }
  | { id: string; role: 'date'; at: number };

// A new time is shown after a pause this long.
const NEW_TIME_MS = 60 * 60_000;

function itemsOf(messages: Message[], streamingId: string | null): Item[] {
  const items: Item[] = [];
  let last = Number.NEGATIVE_INFINITY;
  for (const m of messages) {
    if (m.at - last >= NEW_TIME_MS)
      items.push({ id: `at-${m.id}`, role: 'date', at: m.at });
    last = m.at;
    items.push(m);
  }
  if (streamingId) items.push({ id: streamingId, role: 'streaming' });
  return items;
}

export function Thread() {
  const messages = useChat((s) => s.messages);
  // Her cell appears with the dots or the first words, not when the turn is taken.
  const streamingId = useChat((s) =>
    s.streaming && (s.streaming.thinking || s.streaming.text)
      ? s.streaming.id
      : null,
  );
  const list = useRef<ListRef>(null);
  const items = itemsOf(messages, streamingId);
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
  }, [count, messages]);

  // And when the keyboard, a notice or a longer draft takes room. A moment after the new
  // height is known: the native list does not have it yet when the event comes, and at its
  // old height it is at its end already and does not move.
  const height = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onHeight = (next: number) => {
    const before = height.current;
    height.current = next;
    if (next >= before) return;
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
  useEffect(() => {
    // The list opens at the bottom by itself.
    if (first.current) first.current = false;
    else if (text !== null) list.current?.scrollTo(false, 'bottom', last, 0);
  }, [text, thinking, last, list]);
  return null;
}
