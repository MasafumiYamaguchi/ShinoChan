import { useEffect } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import type { Cost } from '../door/client.js';
import { holdHost } from '../native/hold.js';
import { jobHost } from '../native/job.js';
import { OptionSheet } from '../overlays/OptionSheet.js';
import { type Load, loadUsage, useBook } from '../state/book.js';
import { loadHolds, pendingCount, useHold } from '../state/hold.js';
import { loadJobs, useJobs } from '../state/jobs.js';
import { useLink } from '../state/link.js';
import { useUi } from '../state/ui.js';
import { APP_BUILD, APP_VERSION } from '../state/version.js';
import { dollars, yen } from '../state/words.js';
import { THEME_LABEL, THEME_MODES, useTheme } from '../theme/store.js';
import { IconButton } from '../ui/IconButton.js';
import { Group, GroupLabel, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Settings.module.css';
import { NotifyGroup } from './settings/Notify.js';

export function Settings() {
  const back = useBack('/');
  const nav = useNavigate();
  const status = useLink((s) => s.status);
  const place = useLink((s) => s.place);
  const away = useLink((s) => s.presence.state === 'unreachable');
  const mode = useTheme((t) => t.mode);
  const setMode = useTheme((t) => t.setMode);
  const sheet = useUi((u) => u.sheet);
  const setSheet = useUi((u) => u.setSheet);
  const usage = useBook((b) => b.usage);
  const usageLoad = useBook((b) => b.usageLoad);
  // The choice sheet belongs to this screen: leaving closes it.
  useEffect(() => () => useUi.getState().setSheet(null), []);
  useEffect(() => {
    if (status === 'linked') void loadUsage();
  }, [status]);
  // How many wait for her yes (read only where this phone can answer them).
  const waiting = useHold((h) => pendingCount(h.entries));
  useEffect(() => {
    if (status === 'linked' && holdHost.available) void loadHolds();
  }, [status]);
  // How many jobs run or wait for her 「続ける」 (read only where this phone can press them).
  const going = useJobs(
    (j) =>
      j.list.filter(
        (x) => x.state === 'queued' || x.state === 'running' || x.canContinue,
      ).length,
  );
  useEffect(() => {
    if (status === 'linked' && jobHost.available) void loadJobs();
  }, [status]);

  return (
    // The sheet covers the whole screen: not inside its padding.
    <>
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
                    ? 'オフライン'
                    : '接続済み'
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

          {status === 'linked' ? (
            <>
              <GroupLabel label="今月の利用額" />
              <Group>
                <Row
                  icon="chat"
                  tone="blush"
                  label="会話と声"
                  value={cost(usageLoad, usage?.app, yen)}
                  chevron
                  onTap={() => nav('/cost')}
                />
                <Row
                  icon="sparkle"
                  tone="ink"
                  label="考えごとなど"
                  sub="Claude の枠"
                  value={cost(usageLoad, usage?.credit, dollars)}
                  divider
                  chevron
                  onTap={() => nav('/cost')}
                />
              </Group>
            </>
          ) : null}

          {status === 'linked' ? <NotifyGroup /> : null}

          <GroupLabel label="表示" probeName="glabel1" />
          <Group probeName="group1">
            <Row
              icon="moon"
              label="テーマ"
              value={THEME_LABEL[mode]}
              chevron
              onTap={() => setSheet('theme')}
            />
          </Group>

          {status === 'linked' ? (
            <>
              <GroupLabel label="しのの操作" />
              <Group>
                <Row
                  icon="shield"
                  label="承認待ち"
                  {...(waiting > 0 ? { value: `${waiting} 件` } : {})}
                  chevron
                  onTap={() => nav('/holds')}
                />
                <Row
                  icon="sparkle"
                  label="仕事"
                  divider
                  {...(going > 0 ? { value: `${going} 件` } : {})}
                  chevron
                  onTap={() => nav('/jobs')}
                />
                <Row
                  icon="refresh"
                  label="取り消せること"
                  divider
                  chevron
                  onTap={() => nav('/undos')}
                />
              </Group>
            </>
          ) : null}

          <GroupLabel label="このアプリ" />
          <Group>
            <Row
              icon="info"
              label="バージョン"
              {...(APP_BUILD ? { sub: APP_BUILD } : {})}
              value={APP_VERSION}
            />
          </Group>
        </scroll-view>
      </Screen>
      <OptionSheet
        open={sheet === 'theme'}
        title="テーマ"
        options={THEME_MODES}
        value={mode}
        onSelect={setMode}
        onClose={() => setSheet(null)}
      />
    </>
  );
}

export function cost(
  load: Load,
  c: Cost | null | undefined,
  money: (n: number) => string,
): string {
  if (c) return `${money(c.used)} / ${money(c.limit)}`;
  return load === 'loading' || load === 'idle' ? '…' : '分かりません';
}
