import { useEffect, useState } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { AddSheet } from '../overlays/AddSheet.js';
import { ForgetSheet, type Pressed } from '../overlays/ForgetSheet.js';
import { useChat } from '../state/chat.js';
import { checkNow, type LinkPresence, useLink } from '../state/link.js';
import { setLooking, useNotices } from '../state/notices.js';
import { waitingCount, waitingTitle } from '../state/sends.js';
import { useUi } from '../state/ui.js';
import { wakeTime } from '../state/words.js';
import { Button } from '../ui/Button.js';
import { Composer } from '../ui/Composer.js';
import { DOCK_BOTTOM, Dock, useDockLift } from '../ui/Dock.js';
import { Notice } from '../ui/Notice.js';
import { Screen } from '../ui/Screen.js';
import { StatusHeader } from '../ui/StatusHeader.js';
import styles from './Talk.module.css';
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
  // Her mails waiting for 「送る」 on this phone.
  const waiting = useLink(waitingCount);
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
  const said = useUi((s) => s.said);
  const lift = useDockLift();
  const [dock, setDock] = useState(DOCK_HEIGHT);

  if (status !== 'linked') return <Removed />;
  return (
    // The sheet covers the whole screen: not inside its padding.
    <>
      <Screen bottom={DOCK_BOTTOM + dock + (empty ? 0 : GAP + lift)}>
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
        <Dock lift={lift} onHeight={setDock}>
          {said ? (
            <Notice icon="chat" title={said} />
          ) : waiting > 0 ? (
            <Notice
              icon="warning"
              title={waitingTitle(waiting)}
              sub="送るのは、確かめて押したときだけです"
              action={{ label: '確かめる', onTap: () => nav('/sends') }}
            />
          ) : (
            <Why presence={presence} empty={empty} />
          )}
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

// Why nothing can be sent. The greeting's place already says it when there are no messages.
function Why({ presence, empty }: { presence: LinkPresence; empty: boolean }) {
  switch (presence.state) {
    case 'busy':
      return (
        <Notice
          icon="chat"
          title="PC で話している途中です"
          sub="終わると、ここから送れます"
        />
      );
    case 'unreachable':
      return empty ? (
        <Notice
          icon="refresh"
          title="再接続中"
          action={{ label: '今すぐ確認', onTap: checkNow }}
        />
      ) : (
        <Notice icon="refresh" title="電波を待っています" />
      );
    case 'sleeping': {
      const wake = wakeTime(presence.until);
      return empty ? null : (
        <Notice
          icon="moon"
          title="おやすみ中です"
          sub={wake && `${wake} に起きます`}
        />
      );
    }
    case 'starting':
      return empty ? null : (
        <Notice icon="refresh" title="いま支度しています" />
      );
    default:
      return null;
  }
}

// The PC does not know this phone any more.
function Removed() {
  const nav = useNavigate();
  return (
    <Screen bottom={34}>
      <StatusHeader />
      <Hero presence={null} />
      <view className={styles.foot}>
        <Button label="もう一度接続" onTap={() => nav('/connect')} />
      </view>
    </Screen>
  );
}
