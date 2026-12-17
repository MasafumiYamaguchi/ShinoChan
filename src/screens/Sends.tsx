import { useEffect, useState } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { trust } from '../native/trust.js';

import {
  loadSends,
  NO_SCREEN,
  NO_SENDS,
  openSend,
  SEND_STATE,
  toLine,
  untilLabel,
  useSends,
  watchSends,
} from '../state/sends.js';
import { Blank } from '../ui/Blank.js';
import { IconButton } from '../ui/IconButton.js';
import { Group, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Apps.module.css';

// Her mails that wait for 「送る」 (docs/connection.md, 「送る前の確認」), and the ones over in
// the last day. A tap opens the mail's trust screen (/confirm/send/{id}; the host's own confirm
// screen on a host without one): that is where a mail is read in full and sent; nothing here
// sends.
export function Sends() {
  const back = useBack('/');
  const nav = useNavigate();
  const list = useSends((s) => s.list);
  const load = useSends((s) => s.load);
  // The host cannot show the confirm screen here (Lynx Explorer, the web shots).
  const [noScreen, setNoScreen] = useState(false);

  useEffect(() => {
    void loadSends();
    return watchSends();
  }, []);

  return (
    <Screen bottom={0}>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="送る前の確認"
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        {noScreen ? <text className={styles.off}>{NO_SCREEN}</text> : null}
        {load === 'none' ? (
          <text className={styles.off}>{NO_SENDS}</text>
        ) : list.length === 0 ? (
          <Blank
            load={load}
            empty="確認待ちのメールはありません"
            onRetry={() => void loadSends()}
          />
        ) : (
          <Group probeName="sends">
            {list.map((s, i) => (
              <Row
                key={s.id}
                probeName={i === 0 ? 'sends.row0' : undefined}
                icon={s.state === 'waiting' ? 'warning' : 'check'}
                tone={s.state === 'waiting' ? 'blush' : 'slate'}
                label={s.subject || '（件名なし）'}
                sub={[
                  toLine(s),
                  untilLabel(s) ??
                    (s.state === 'waiting' ? null : SEND_STATE[s.state]),
                ]
                  .filter((x) => x)
                  .join('\n')}
                lines={1}
                chevron
                divider={i > 0}
                onTap={() =>
                  trust.available
                    ? nav(`/confirm/send/${s.id}`)
                    : setNoScreen(openSend(s.id) === 'unsupported')
                }
              />
            ))}
          </Group>
        )}
        <view className={styles.end} />
      </scroll-view>
    </Screen>
  );
}
