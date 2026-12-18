import { useEffect, useMemo } from '@lynx-js/react';
import { useParams } from 'react-router';

import { answeredTurn, trustKind, trustSurface } from '../a2ui/trust.js';
import { sends } from '../native/sends.js';
import { trust } from '../native/trust.js';
import { approvalOver, follow } from '../state/chat.js';
import {
  closeTrust,
  openTrust,
  pressTrust,
  type TrustScreen,
  useTrust,
} from '../state/trust.js';
import { useUi } from '../state/ui.js';
import { IconButton } from '../ui/IconButton.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Apps.module.css';
import { type TrustDraw, TrustView } from './talk/Surface.js';

// A trust screen, full screen (docs/connection.md, 「信頼画面」): the confirm of a mail she made
// ready (/confirm/send/{id}), or of a call the PC holds (/confirm/approve/{id}). Its layout is the kind table's; its values are only the
// host's (they come with a ticket); its actions only say which, with that ticket. Nothing is
// drawn over it here: the app's drawer and sheets are not on this route (src/App.tsx).
export function Confirm() {
  const { kind = '', id = '' } = useParams();
  const back = useBack(kind === 'approve' ? '/' : '/sends');
  const screen = useTrust();

  useEffect(() => {
    const ui = useUi.getState();
    ui.setDrawer(false);
    ui.setSheet(null);
    const opened = openTrust(kind, id);
    // A host without trust screens: its own confirm screen, as before.
    if (
      opened === 'unsupported' &&
      kind === 'send' &&
      sends.open(id) === 'opened'
    )
      back();
    return () => closeTrust(kind, id);
  }, [kind, id]);

  // An older PC, or a page the host would not wait for: the host's own screen opened.
  useEffect(() => {
    if (screen.phase === 'fallback') back();
  }, [screen.phase]);

  // The values are on the screen: the host's wait for 「送信」 counts from here too.
  useEffect(() => {
    if (screen.phase === 'shown' && screen.ticket) trust.drawn(screen.ticket);
  }, [screen.phase, screen.ticket]);

  const table = trustKind(kind);
  return (
    <Screen bottom={0}>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title={table?.title ?? ''}
      />
      {screen.phase === 'shown' && table ? (
        <Shown kind={kind} screen={screen} onAnswered={back} />
      ) : (
        <text className={styles.off}>
          {screen.phase === 'refused' ? (screen.refused ?? '') : '読み込み中…'}
        </text>
      )}
    </Screen>
  );
}

// An approve's answer started a turn on the PC: the conversation follows it.
async function press(
  kind: string,
  id: string,
  action: string,
  done: () => void,
) {
  const result = await pressTrust(action);
  if (kind !== 'approve' || result === null) return;
  const turn = answeredTurn(result);
  if (turn || result === 'refused:expired') approvalOver(id);
  if (!turn) return;
  follow(turn);
  done();
}

function Shown({
  kind,
  screen,
  onAnswered,
}: {
  kind: string;
  screen: TrustScreen;
  onAnswered: () => void;
}) {
  const table = trustKind(kind);
  const surface = useMemo(
    () => trustSurface(kind, screen.slots, screen.note !== null),
    [kind, screen.slots, screen.note],
  );
  if (!table) return null;
  const offered = screen.waiting && !screen.over;
  const draw: TrustDraw = {
    slots: new Map(screen.slots.map((s) => [s.slot, s])),
    note: screen.note,
    stateSlot: `${kind}.state`,
    said: screen.said,
    actions: offered
      ? table.actions.map((def) => ({
          def,
          label: screen.lost === def.action ? def.again : def.label,
          on: screen.busy === null && (def.tone !== 'strong' || screen.armed),
          press: () => void press(kind, screen.id, def.action, onAnswered),
        }))
      : [],
  };
  return <TrustView surface={surface} draw={draw} />;
}
