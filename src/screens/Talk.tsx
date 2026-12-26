import { type ReactNode, useEffect, useRef, useState } from '@lynx-js/react';
import { useNavigate } from 'react-router';
import { onBack } from '../native/host.js';
import { AddSheet } from '../overlays/AddSheet.js';
import { ForgetSheet, type Pressed } from '../overlays/ForgetSheet.js';
import { useChat } from '../state/chat.js';
import { useLink } from '../state/link.js';
import { setLooking, useNotices } from '../state/notices.js';
import { useUi } from '../state/ui.js';
import { Button } from '../ui/Button.js';
import { Composer } from '../ui/Composer.js';
import { DOCK_BOTTOM, Dock, useDockLift } from '../ui/Dock.js';
import { Screen } from '../ui/Screen.js';
import { StatusHeader } from '../ui/StatusHeader.js';
import { swipeRight } from '../ui/swipeRight.js';
import styles from './Talk.module.css';
import { DockNotice } from './talk/DockNotice.js';
import { Hero } from './talk/Hero.js';
import { Thread } from './talk/Thread.js';

// One line in the message box; measured from then on.
const DOCK_HEIGHT = 60;
// Between the last message and the box.
const GAP = 8;

// The conversation. There is one, the same as on the PC, so this is also the first screen:
// her greeting while nothing has been said here, then the messages.
export function Talk() {
  const nav = useNavigate();
  const status = useLink((s) => s.status);
  const presence = useLink((s) => s.presence);
  const noNotices = useNotices((s) => s.list.length === 0);
  const empty =
    useChat((s) => s.messages.length === 0 && !s.streaming) && noNotices;
  // A notice pressed: it can be forgotten. Kept while the sheet goes down.
  const [asked, setAsked] = useState<Pressed | null>(null);
  const [forgetting, setForgetting] = useState(false);
  // What the PC kept for the phone is seen while this screen is up.
  useEffect(() => {
    setLooking(true);
    return () => setLooking(false);
  }, []);
  const lift = useDockLift();
  const [dock, setDock] = useState(DOCK_HEIGHT);

  if (status !== 'linked') return <Removed />;
  return (
    // The sheet covers the whole screen: not inside its padding.
    <>
      <Screen bottom={DOCK_BOTTOM + dock + (empty ? 0 : GAP + lift)}>
        <MenuBySwipe off={forgetting}>
          <StatusHeader />
          {empty ? (
            <Hero presence={presence} lift={lift} />
          ) : (
            <Thread
              onApps={() => nav('/apps')}
              onSends={() => nav('/sends')}
              onNotice={(pressed) => {
                setAsked(pressed);
                setForgetting(true);
              }}
            />
          )}
        </MenuBySwipe>
        <Dock lift={lift} onHeight={setDock}>
          <DockNotice empty={empty} />
          <Composer />
        </Dock>
      </Screen>
      <AddSheet />
      <ForgetSheet
        open={forgetting}
        asked={asked}
        onClose={() => setForgetting(false)}
      />
    </>
  );
}

// All of the screen but the message box. A finger to the right opens the menu; from the very
// edge the phone takes it as its back gesture, which here would only put the app away, so
// from the left edge that opens the menu too, where Android tells the edges apart (from the
// right one it stays what it is).
function MenuBySwipe({
  off = false,
  children,
}: {
  // Something else is over the conversation.
  off?: boolean;
  children: ReactNode;
}) {
  const covered = useRef(off);
  covered.current = off;
  const open = () => {
    const ui = useUi.getState();
    if (covered.current || ui.drawer || ui.sheet) return false;
    ui.setDrawer(true);
    return true;
  };
  const [swipe] = useState(() => swipeRight(open));
  useEffect(() => onBack((left) => left && open()), []);
  return (
    <view className={styles.all} {...swipe}>
      {children}
    </view>
  );
}

// The PC does not know this phone any more.
function Removed() {
  const nav = useNavigate();
  return (
    <Screen bottom={34}>
      <MenuBySwipe>
        <StatusHeader />
        <Hero presence={null} />
      </MenuBySwipe>
      <view className={styles.foot}>
        <Button label="再接続" onTap={() => nav('/connect')} />
      </view>
    </Screen>
  );
}
