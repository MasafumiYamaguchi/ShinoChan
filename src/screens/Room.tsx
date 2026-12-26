import { useEffect, useState } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import type { RoomPicture } from '../native/room.js';
import { AddSheet } from '../overlays/AddSheet.js';
import { useHold } from '../state/hold.js';
import { useLink } from '../state/link.js';
import { useSurfaces } from '../state/surfaces.js';
import { useUi } from '../state/ui.js';
import { Button } from '../ui/Button.js';
import { Composer } from '../ui/Composer.js';
import { DOCK_BOTTOM, Dock, useDockLift } from '../ui/Dock.js';
import { IconButton } from '../ui/IconButton.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import { useKeyboardHeight } from '../ui/useKeyboardHeight.js';
import styles from './Room.module.css';
import { RoomLine } from './room/Bubbles.js';
import { LINES, LINES_FEW, linesOf, waitingHold } from './room/lines.js';
import { DockNotice } from './talk/DockNotice.js';
import { HoldCardsView } from './talk/HoldCard.js';
import { type Item, useItems } from './talk/Thread.js';

// From this width on the picture stands in the middle, the conversation in a column.
const WIDE = 760;

// Her room, live, and the conversation over it. The picture is the host's element
// <shino-room> (docs/connection.md, 「部屋を見る」); all the rest is the page's.
export function Room() {
  const nav = useNavigate();
  const back = useBack();
  const gone = useLink((s) => s.status !== 'linked' || s.room === null);
  const talk = useUi((s) => s.roomTalk);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [picture, setPicture] = useState<RoomPicture>({ state: 'connecting' });
  // Changed by 再試行: the element connects anew.
  const [attempt, setAttempt] = useState(0);
  const wide = stage.width >= WIDE;
  const { items } = useItems();
  const waiting = useHold((s) => waitingHold(items, s.entries));

  // The link ended, or the PC offers the room no more.
  useEffect(() => {
    if (gone) nav('/', { replace: true });
  }, [gone]);

  // She waits for a yes: it is not missed for the conversation being put away.
  useEffect(() => {
    if (waiting) useUi.setState({ roomTalk: true });
  }, [waiting]);

  return (
    <>
      <Screen bottom={0}>
        <TopBar
          title="しのの部屋"
          left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
          right={
            <IconButton
              icon="chat"
              label={talk ? '会話を非表示' : '会話を表示'}
              variant={talk ? 'on' : 'plain'}
              onTap={() => useUi.setState({ roomTalk: !talk })}
            />
          }
        />
        <view
          className={styles.stage}
          bindlayoutchange={(e) =>
            setStage({ width: e.detail.width, height: e.detail.height })
          }
        >
          <shino-room
            className={styles.picture}
            align={wide ? 'center' : 'top'}
            attempt={attempt}
            bindstate={(e) => setPicture(e.detail)}
          />
          {picture.state === 'live' ? null : (
            <NoPicture
              picture={picture}
              stage={stage}
              wide={wide}
              onRetry={() => {
                setPicture({ state: 'connecting' });
                setAttempt((n) => n + 1);
              }}
            />
          )}
        </view>
        {talk ? <Talking items={items} stage={stage} wide={wide} /> : null}
      </Screen>
      <AddSheet />
    </>
  );
}

type Stage = { width: number; height: number };

// Where the picture would be (1280x800, fitted): why it is not there.
function NoPicture({
  picture,
  stage,
  wide,
  onRetry,
}: {
  picture: RoomPicture;
  stage: Stage;
  wide: boolean;
  onRetry: () => void;
}) {
  const scale = Math.min(stage.width / 1280, stage.height / 800);
  const width = 1280 * scale;
  const height = 800 * scale;
  const again = picture.state === 'again';
  return (
    <view
      className={`${styles.state} ${again ? '' : styles.blank}`}
      style={{
        left: `${(stage.width - width) / 2}px`,
        top: `${wide ? (stage.height - height) / 2 : 0}px`,
        width: `${width}px`,
        height: `${height}px`,
      }}
    >
      <text className={`${styles.words} ${again ? styles.over : ''}`}>
        {picture.state === 'failed' ? picture.words : '接続中…'}
      </text>
      {picture.state === 'failed' ? (
        <view className={styles.retry}>
          <Button label="再試行" onTap={onRetry} />
        </view>
      ) : null}
    </view>
  );
}

// The conversation: the newest lines and the message box, at the bottom.
function Talking({
  items,
  stage,
  wide,
}: {
  items: Item[];
  stage: Stage;
  wide: boolean;
}) {
  const nav = useNavigate();
  const holds = useHold((s) => s.entries);
  const waiting = waitingHold(items, holds);
  const cards = useSurfaces((s) => s.cards);
  const keyboard = useKeyboardHeight();
  const lift = useDockLift();
  // The notice and the message box, as tall as they are now.
  const [foot, setFoot] = useState(60);
  const [opened, setOpened] = useState<string[]>([]);
  const lines = linesOf(
    items,
    (id) => cards.find((c) => c.id === id)?.name,
    holds,
    keyboard > 0 || waiting ? LINES_FEW : LINES,
  );
  // What is left of the room above the box.
  const room = Math.max(0, stage.height - DOCK_BOTTOM - foot - lift);
  return (
    <Dock lift={lift} className={styles.through}>
      <view className={`${styles.through} ${wide ? styles.wide : ''}`}>
        <view className={styles.lines} style={{ maxHeight: `${room}px` }}>
          {lines.map((line, i) => (
            <RoomLine
              key={line.id}
              line={line}
              age={lines.length === LINES && i < 2 ? i : null}
              perLine={wide ? 24 : 18}
              open={opened.includes(line.id)}
              // Six tenths of the room, and never past what is above the box.
              openHeight={Math.max(60, Math.min(stage.height * 0.6, room - 48))}
              onToggle={() =>
                setOpened((ids) =>
                  ids.includes(line.id)
                    ? ids.filter((id) => id !== line.id)
                    : [...ids, line.id],
                )
              }
              onTalk={() => nav('/', { replace: true })}
            />
          ))}
        </view>
        <view
          className={styles.touch}
          bindlayoutchange={(e) => setFoot(e.detail.height)}
        >
          {waiting ? <HoldCardsView ids={[waiting]} over /> : null}
          <DockNotice empty={false} />
          <Composer />
        </view>
      </view>
    </Dock>
  );
}
