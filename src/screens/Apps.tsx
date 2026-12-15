import { useEffect, useState } from '@lynx-js/react';

import type { AppInfo } from '../door/client.js';
import { AppSheet } from '../overlays/AppSheet.js';
import { jobSub, jobTitle } from '../state/app-words.js';
import {
  cancelJob,
  loadApps,
  NO_APPS,
  NO_MEMORY,
  openApp,
  useApps,
} from '../state/apps.js';
import { useUi } from '../state/ui.js';
import { dayLabel, dayOf } from '../state/words.js';
import { Blank } from '../ui/Blank.js';
import { Button } from '../ui/Button.js';
import { IconButton } from '../ui/IconButton.js';
import { Group, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Apps.module.css';

// The tool box: the mini-apps she made, kept on the PC, the one opened last first. A tap
// opens one; its button asks what else to do with it (docs/connection.md, 「道具」).
export function Apps() {
  const back = useBack('/');
  const list = useApps((s) => s.list);
  const load = useApps((s) => s.load);
  const off = useApps((s) => s.off);
  const job = useApps((s) => s.job);
  const sheet = useUi((s) => s.sheet);
  const setSheet = useUi((s) => s.setSheet);
  const [chosen, choose] = useState<AppInfo | null>(null);

  useEffect(() => {
    void loadApps();
    return () => useUi.getState().setSheet(null);
  }, []);

  // A job that is over is in the list (done) or said here once (failed).
  const shownJob = job && job.state !== 'done' ? job : null;
  return (
    <>
      <Screen bottom={0}>
        <TopBar
          left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
          title="道具箱"
        />
        <scroll-view scroll-orientation="vertical" className={styles.scroll}>
          {shownJob ? (
            <view className={styles.job}>
              <Group probeName="apps.job">
                <Row
                  icon="sparkle"
                  tone="slate"
                  label={jobTitle(shownJob)}
                  sub={jobSub(shownJob)}
                  trailing={
                    shownJob.state === 'writing' ? (
                      <Button
                        small
                        label="やめる"
                        onTap={() => void cancelJob(shownJob.job)}
                      />
                    ) : null
                  }
                />
              </Group>
            </view>
          ) : null}
          {load === 'none' ? (
            <text className={styles.off}>
              {off === 'no-memory' ? NO_MEMORY : NO_APPS}
            </text>
          ) : list.length === 0 ? (
            <Blank
              load={load}
              empty={
                'まだ道具がありません。\nしのに「〜する道具を作って」と頼むと、ここに並びます。'
              }
              onRetry={() => void loadApps()}
            />
          ) : (
            <Group probeName="apps">
              {list.map((a, i) => (
                <Row
                  key={a.id}
                  probeName={i === 0 ? 'apps.row0' : undefined}
                  label={a.name}
                  sub={a.summary || `${dayLabel(dayOf(a.at))}に作った道具`}
                  lines={1}
                  divider={i > 0}
                  dividerInset={16}
                  onTap={() => void openApp(a.id, a.name)}
                  trailing={
                    <IconButton
                      icon="more"
                      label={`${a.name}のこと`}
                      variant="muted"
                      onTap={() => {
                        choose(a);
                        setSheet('app');
                      }}
                    />
                  }
                />
              ))}
            </Group>
          )}
          <view className={styles.end} />
        </scroll-view>
      </Screen>
      <AppSheet
        open={sheet === 'app'}
        app={chosen}
        onClose={() => setSheet(null)}
      />
    </>
  );
}
