import { useEffect } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { OptionSheet } from '../overlays/OptionSheet.js';
import { useLink } from '../state/link.js';
import { useUi } from '../state/ui.js';
import { THEME_LABEL, THEME_MODES, useTheme } from '../theme/store.js';
import { IconButton } from '../ui/IconButton.js';
import { Group, GroupLabel, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Settings.module.css';

export function Settings() {
  const back = useBack('/');
  const nav = useNavigate();
  const status = useLink((s) => s.status);
  const place = useLink((s) => s.place);
  const away = useLink((s) => s.presence.state === 'unreachable');
  const mode = useTheme((t) => t.mode);
  const setMode = useTheme((t) => t.setMode);
  const picker = useUi((u) => u.picker);
  const setPicker = useUi((u) => u.setPicker);
  // The choice sheet belongs to this screen: leaving closes it.
  useEffect(() => () => useUi.getState().setPicker(null), []);

  return (
    <Screen>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="設定"
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        <GroupLabel label="接続" probeName="glabel0" />
        <Group probeName="group0">
          <Row
            icon="chat"
            tone="slate"
            label="しののいる PC"
            sub={place}
            value={
              status !== 'linked'
                ? '未接続'
                : away
                  ? '届きません'
                  : 'つながっています'
            }
            probeName="row0"
          />
          <Row
            icon="refresh"
            label="再接続"
            chevron
            divider
            onTap={() => nav('/connect')}
          />
        </Group>
        <text {...probe('note')} className={styles.note}>
          このスマホを外すときは、PC のしのの画面で「外す」を押してください。
        </text>

        <GroupLabel label="表示" probeName="glabel1" />
        <Group probeName="group1">
          <Row
            icon="moon"
            label="テーマ"
            value={THEME_LABEL[mode]}
            chevron
            onTap={() => setPicker('theme')}
          />
        </Group>
      </scroll-view>

      <OptionSheet
        open={picker === 'theme'}
        title="テーマ"
        options={THEME_MODES}
        value={mode}
        onSelect={setMode}
        onClose={() => setPicker(null)}
      />
    </Screen>
  );
}
