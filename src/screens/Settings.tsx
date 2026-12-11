import { useMemories } from '../state/memories.js';
import { useSettings } from '../state/settings.js';
import { THEME_LABEL, useTheme } from '../theme/store.js';
import { IconButton } from '../ui/IconButton.js';
import { Group, GroupLabel, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { Switch } from '../ui/Switch.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Settings.module.css';

// MOCK usage until the backend reports it.
const USED_YEN = 312;
const CAP_YEN = 1000;

// PrimJS has no Intl, so toLocaleString would print 1000: group the digits by hand.
const yen = (n: number) =>
  `¥${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

export function Settings() {
  const back = useBack('/');
  const s = useSettings();
  const mode = useTheme((t) => t.mode);
  const cycleMode = useTheme((t) => t.cycleMode);
  const clearMemories = useMemories((m) => m.clear);
  const ratio = Math.min(1, USED_YEN / CAP_YEN);

  return (
    <Screen>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="設定"
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        <view className={styles.card}>
          <view className={styles.usageHead}>
            <text className={styles.usageLabel}>今月のアプリ利用</text>
            <text className={styles.usageValue}>
              {`${yen(USED_YEN)} `}
              <text className={styles.usageCap}>{`/ ${yen(CAP_YEN)}`}</text>
            </text>
          </view>
          <view className={styles.meter}>
            <view
              className={styles.meterFill}
              style={{ width: `${Math.round(ratio * 100)}%` }}
            />
          </view>
          <text className={styles.usageNote}>
            上限に近づくと、しのがお知らせします
          </text>
        </view>

        <GroupLabel label="会話" />
        <Group>
          <Row icon="wave" tone="ink" label="声" value="準備中" chevron />
          <Row
            icon="sliders"
            tone="blush"
            label="返事の長さ"
            value={s.replyLength}
            chevron
            divider
            onTap={s.cycleReplyLength}
          />
          <Row
            icon="bell"
            tone="slate"
            label="通知"
            divider
            trailing={
              <Switch
                label="通知"
                checked={s.notifications}
                onChange={(on) => s.set({ notifications: on })}
              />
            }
          />
        </Group>

        <GroupLabel label="記憶" />
        <Group>
          <Row
            icon="bookmark"
            tone="ink"
            label="記憶を使う"
            trailing={
              <Switch
                label="記憶を使う"
                checked={s.useMemory}
                onChange={(on) => s.set({ useMemory: on })}
              />
            }
          />
          <Row
            icon="moon"
            label="テーマ"
            value={THEME_LABEL[mode]}
            chevron
            divider
            onTap={cycleMode}
          />
          <Row
            icon="trash"
            label="すべての記憶を消す"
            warn
            divider
            onTap={clearMemories}
          />
        </Group>
      </scroll-view>
    </Screen>
  );
}
