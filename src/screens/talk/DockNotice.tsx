import { useNavigate } from 'react-router';

import { lastFailure } from '../../door/client.js';
import { jobHost } from '../../native/job.js';
import { UNWELL_TITLE, useChat } from '../../state/chat.js';
import { checkNow, type LinkPresence, useLink } from '../../state/link.js';
import { waitingCount, waitingTitle } from '../../state/sends.js';
import { useUi } from '../../state/ui.js';
import { failureWords, wakeTime } from '../../state/words.js';
import { Notice } from '../../ui/Notice.js';

// The one notice above the message box, if any. empty: nothing has been said, and her
// greeting is on the screen.
export function DockNotice({ empty }: { empty: boolean }) {
  const nav = useNavigate();
  const presence = useLink((s) => s.presence);
  // Her mails waiting for 「送る」 on this phone.
  const waiting = useLink(waitingCount);
  const said = useUi((s) => s.said);
  // Something inside the PC is down: its one line of the cause (null: it is not).
  const unwell = useChat((s) => s.unwell);
  // A call the PC holds for this phone's 「実行」 (its screen opened by itself; this reopens it).
  const approving = useChat((s) => s.approving);

  return said ? (
    <Notice icon="chat" title={said} />
  ) : approving ? (
    <Notice
      icon="warning"
      title="実行前の確認"
      action={{
        label: '確認',
        onTap: () => nav(`/confirm/approve/${approving.id}`),
      }}
    />
  ) : unwell !== null && presence.state === 'ready' ? (
    <Notice icon="warning" title={UNWELL_TITLE} sub={unwell} />
  ) : waiting > 0 ? (
    <Notice
      icon="warning"
      title={waitingTitle(waiting)}
      action={{ label: '確認', onTap: () => nav('/sends') }}
    />
  ) : (
    <Why presence={presence} empty={empty} />
  );
}

// Why nothing can be sent. The greeting's place already says it when there are no messages.
function Why({ presence, empty }: { presence: LinkPresence; empty: boolean }) {
  switch (presence.state) {
    case 'busy':
      // With jobs the words can be sent: they wait their place.
      return jobHost.available ? null : (
        <Notice icon="chat" title="PC で会話中です" />
      );
    case 'unreachable':
      return empty ? (
        <Notice
          icon="refresh"
          title="再接続中"
          action={{ label: '再試行', onTap: checkNow }}
        />
      ) : (
        <Notice
          icon="refresh"
          title="再接続中"
          sub={failureWords(lastFailure())}
        />
      );
    case 'sleeping': {
      const wake = wakeTime(presence.until);
      return empty ? null : (
        <Notice
          icon="moon"
          title="おやすみ中です"
          sub={wake && `${wake} に再開`}
        />
      );
    }
    case 'starting':
      return empty ? null : (
        <Notice icon="refresh" title="PC が起動処理中です" />
      );
    default:
      return null;
  }
}
