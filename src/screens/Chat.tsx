import { List, type ListRef } from '@lynx-js/lynx-ui';
import { useEffect, useRef } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { useChat } from '../state/chat.js';
import { useUi } from '../state/ui.js';
import { CompanionPill } from '../ui/CompanionPill.js';
import { Composer } from '../ui/Composer.js';
import { DOCK_BOTTOM, Dock, useDockLift } from '../ui/Dock.js';
import { IconButton } from '../ui/IconButton.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import styles from './Chat.module.css';
import {
  DateChip,
  MyMessage,
  ShinoMessage,
  StreamingMessage,
} from './chat/Messages.js';

const COMPOSER_HEIGHT = 90;
const GAP = 8;

export function Chat() {
  const nav = useNavigate();
  const messages = useChat((s) => s.messages);
  const streamingId = useChat((s) => s.streaming?.id ?? null);
  const send = useChat((s) => s.send);
  const reset = useChat((s) => s.reset);
  const openDrawer = useUi((s) => s.setDrawer);
  const lift = useDockLift();
  const list = useRef<ListRef>(null);

  // Items: the date chip, the committed messages, and the arriving one.
  const items: {
    id: string;
    role: 'me' | 'shino' | 'streaming';
    text: string;
  }[] = streamingId
    ? [...messages, { id: streamingId, role: 'streaming', text: '' }]
    : messages;
  const count = 1 + items.length;
  // The first of each kind is measured by the layout probe (dev builds).
  const firstMe = items.findIndex((m) => m.role === 'me');
  const firstShino = items.findIndex((m) => m.role === 'shino');

  // Keep the newest line in view: on a new item, when the reply is committed (the
  // count stays the same but the action row appears under it), and when the keyboard
  // lifts the composer (the list shrinks by the same amount). While text arrives,
  // FollowStream does it, so this screen does not re-render per chunk.
  // The first render opens at the bottom (initialScrollIndex) without scrolling.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    list.current?.scrollTo(true, 'bottom', count - 1, 0);
  }, [count, streamingId, lift]);

  return (
    <Screen bottom={DOCK_BOTTOM + COMPOSER_HEIGHT + GAP + lift}>
      <TopBar
        left={
          <IconButton
            icon="menu"
            label="メニュー"
            onTap={() => openDrawer(true)}
          />
        }
        right={
          <IconButton
            icon="edit"
            label="新しい会話"
            onTap={() => {
              reset();
              nav('/');
            }}
          />
        }
      >
        <CompanionPill onTap={() => nav('/companion')} />
      </TopBar>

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
        <list-item item-key="date">
          <DateChip label="今日 21:04" />
        </list-item>
        {/* One array, so the arriving reply keeps its list-item (same key) when it
            is committed: the native list updates that cell instead of removing
            it and inserting a new one. */}
        {items.map((m, i) => (
          <list-item key={m.id} item-key={m.id}>
            {m.role === 'streaming' ? (
              <StreamingMessage />
            ) : m.role === 'me' ? (
              <MyMessage
                text={m.text}
                probeName={i === firstMe ? 'me0' : undefined}
              />
            ) : (
              <ShinoMessage
                text={m.text}
                probeName={i === firstShino ? 'ai0' : undefined}
              />
            )}
          </list-item>
        ))}
      </List>

      <FollowStream list={list} last={count - 1} />

      <Dock lift={lift}>
        <Composer
          onSend={send}
          onVoice={() => nav('/voice')}
          busy={streamingId !== null}
        />
      </Dock>
    </Screen>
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
  const text = useChat((s) => s.streaming?.text ?? null);
  useEffect(() => {
    if (text !== null) list.current?.scrollTo(false, 'bottom', last, 0);
  }, [text, last, list]);
  return null;
}
