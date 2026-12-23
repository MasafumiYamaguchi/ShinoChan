import { useEffect, useState } from '@lynx-js/react';
import { useParams } from 'react-router';

import type { ThreadDetail } from '../door/client.js';
import { DropSheet } from '../overlays/DropSheet.js';
import { useLink } from '../state/link.js';
import {
  GONE,
  headLine,
  logLine,
  NO_SELF,
  newestFirst,
  openThread,
  pressThread,
  sectionOf,
  sendReply,
  useSelf,
} from '../state/self.js';
import { clockOf, dateLabel } from '../state/words.js';
import { Blank } from '../ui/Blank.js';
import { DOCK_BOTTOM, Dock, useDockLift } from '../ui/Dock.js';
import { IconButton } from '../ui/IconButton.js';
import { ReplyBox } from '../ui/ReplyBox.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './SelfThread.module.css';

// One errand: its state, 止める / 再開 and 削除, what came of it, what started it, its log,
// and the box to answer it. Read again while she is on it.
const REFRESH_MS = 5_000;
// The reply box with one line in it, and the space above it.
const DOCK_HEIGHT = 60;
const GAP = 8;

export function SelfThread() {
  const { id = '' } = useParams();
  const back = useBack('/self');
  const thread = useSelf((s) => (s.open?.id === id ? s.open : null));
  const load = useSelf((s) => s.openLoad);
  const busy = useSelf((s) => s.busy[id]);
  const says = useSelf((s) => s.says[id]);
  const doing = useLink((s) => (s.doing?.id === id ? s.doing : null));
  const live = doing !== null || thread?.doing === true;
  const lift = useDockLift();
  const [dock, setDock] = useState(DOCK_HEIGHT);
  // 削除 is asked once.
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    void openThread(id);
  }, [id, doing !== null]);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void openThread(id), REFRESH_MS);
    return () => clearInterval(timer);
  }, [id, live]);

  const drop = async () => {
    setDropping(false);
    if (await pressThread(id, 'drop')) back();
  };

  return (
    // The sheet covers the whole screen: not inside its padding.
    <>
      <Screen bottom={thread ? DOCK_BOTTOM + dock + GAP + lift : 0}>
        <TopBar
          left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
          title="用事"
        />
        <scroll-view scroll-orientation="vertical" className={styles.scroll}>
          {thread ? (
            <Body
              thread={thread}
              since={doing?.since ?? thread.updatedAt}
              busy={busy !== undefined}
              says={says}
              onDrop={() => setDropping(true)}
            />
          ) : load === 'gone' || load === 'none' ? (
            <Blank
              load="ready"
              empty={load === 'gone' ? GONE : NO_SELF}
              onRetry={() => void openThread(id)}
            />
          ) : (
            <Blank load={load} empty="" onRetry={() => void openThread(id)} />
          )}
        </scroll-view>
        {thread ? (
          <Dock lift={lift} onHeight={setDock}>
            <ReplyBox id={id} onSend={() => void sendReply(id)} />
          </Dock>
        ) : null}
      </Screen>
      <DropSheet
        open={dropping}
        title={thread?.title ?? ''}
        onDrop={() => void drop()}
        onClose={() => setDropping(false)}
      />
    </>
  );
}

function Body({
  thread,
  since,
  busy,
  says,
  onDrop,
}: {
  thread: ThreadDetail;
  since: number;
  busy: boolean;
  says: string | undefined;
  onDrop: () => void;
}) {
  const section = sectionOf(thread);
  const halted = section === 'done' || section === 'stopped';
  return (
    <view className={styles.body}>
      <text className={styles.title}>{thread.title}</text>
      <text className={styles.state}>{headLine(thread, since)}</text>
      {section ? (
        <view className={styles.acts}>
          <Act
            label={halted ? '再開' : '止める'}
            busy={busy}
            onTap={() =>
              void pressThread(thread.id, halted ? 'resume' : 'stop')
            }
          />
          <view className={styles.gap} />
          <Act label="削除" busy={busy} onTap={onDrop} />
        </view>
      ) : null}
      {says ? <text className={styles.error}>{says}</text> : null}

      {thread.results.length > 0 ? (
        <>
          <text className={styles.sec}>成果</text>
          {thread.results.map((r, i) => (
            <view
              key={`${i}:${r.title}`}
              className={`${styles.card} ${i > 0 ? styles.nextCard : ''}`}
            >
              <text className={styles.cardTitle}>{r.title}</text>
              {r.kind === 'file' ? (
                <text className={styles.meta}>ファイル</text>
              ) : r.text ? (
                <text className={styles.words}>{r.text}</text>
              ) : null}
            </view>
          ))}
        </>
      ) : null}

      {thread.from.length > 0 ? (
        <>
          <text className={styles.sec}>きっかけ</text>
          {thread.from.map((f, i) => (
            <view
              key={`${i}:${f.at}`}
              className={`${styles.card} ${i > 0 ? styles.nextCard : ''}`}
            >
              <text className={styles.meta}>{dateLabel(f.at)}</text>
              <text className={styles.words}>{f.text}</text>
            </view>
          ))}
        </>
      ) : null}

      {thread.log.length > 0 ? (
        <>
          <text className={styles.sec}>記録</text>
          {newestFirst(thread.log).map((l, i) => (
            <view
              key={`${i}:${l.at}`}
              className={`${styles.log} ${i > 0 ? styles.nextLog : ''}`}
            >
              <text className={styles.time}>{clockOf(l.at)}</text>
              <text
                className={`${styles.said} ${l.outcome === 'error' || l.outcome === 'denied' ? styles.bad : ''}`}
              >
                {logLine(l)}
              </text>
            </view>
          ))}
        </>
      ) : null}
    </view>
  );
}

function Act({
  label,
  busy,
  onTap,
}: {
  label: string;
  busy: boolean;
  onTap: () => void;
}) {
  return (
    <view
      className={styles.act}
      accessibility-element
      accessibility-label={busy ? `${label}、無効` : label}
      accessibility-traits="button"
      bindtap={busy ? undefined : onTap}
    >
      <text className={styles.actText}>{label}</text>
    </view>
  );
}
