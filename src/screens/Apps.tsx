import { useEffect, useRef, useState } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import type { AppInfo } from '../door/client.js';
import { AppSheet } from '../overlays/AppSheet.js';
import { jobSub, jobTitle, STOP_ASK } from '../state/app-words.js';
import {
  cancelJob,
  cancelOpening,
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
  const nav = useNavigate();
  const list = useApps((s) => s.list);
  const load = useApps((s) => s.load);
  const off = useApps((s) => s.off);
  const job = useApps((s) => s.job);
  const sheet = useUi((s) => s.sheet);
  const setSheet = useUi((s) => s.setSheet);
  const opening = useApps((s) => s.opening);
  const [chosen, choose] = useState<AppInfo | null>(null);
  // Stopping a job is asked first: making an app is paid for.
  const [asking, setAsking] = useState(false);
  // When a row's own button was last tapped: that tap is not the row's too.
  const ownTap = useRef(0);
  const own = (f: () => void) => () => {
    ownTap.current = Date.now();
    f();
  };

  useEffect(() => {
    void loadApps();
    return () => {
      useUi.getState().setSheet(null);
      // Gone from here: an app still on its way is not opened over another screen.
      cancelOpening();
    };
  }, []);

  // A job that is over is in the list (done) or said here once (failed).
  const shownJob = job && job.state !== 'done' ? job : null;
  return (
    <>
      <Screen bottom={0}>
        <TopBar
          left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
          title="道具箱"
          right={
            <IconButton
              icon="trash"
              label="ごみ箱"
              onTap={() => nav('/apps/trash')}
            />
          }
        />
        <scroll-view scroll-orientation="vertical" className={styles.scroll}>
          {shownJob ? (
            <view className={styles.job}>
              <Group probeName="apps.job">
                <Row
                  icon="sparkle"
                  tone="slate"
                  label={jobTitle(shownJob)}
                  sub={
                    asking && shownJob.state === 'writing'
                      ? STOP_ASK
                      : jobSub(shownJob)
                  }
                  trailing={
                    shownJob.state !== 'writing' ? null : asking ? (
                      <view className={styles.pair}>
                        <Button
                          small
                          variant="soft"
                          label="続ける"
                          onTap={() => setAsking(false)}
                        />
                        <view className={styles.gap} />
                        <Button
                          small
                          label="中止"
                          onTap={() => {
                            setAsking(false);
                            void cancelJob(shownJob.job);
                          }}
                        />
                      </view>
                    ) : (
                      <Button
                        small
                        variant="soft"
                        label="中止"
                        onTap={() => setAsking(true)}
                      />
                    )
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
              empty="まだ道具がありません"
              onRetry={() => void loadApps()}
            />
          ) : (
            <Group probeName="apps">
              {list.map((a, i) => (
                <Row
                  key={a.id}
                  probeName={i === 0 ? 'apps.row0' : undefined}
                  label={a.name}
                  sub={
                    opening === a.id
                      ? '読み込み中…'
                      : a.summary || `${dayLabel(dayOf(a.at))}に作った道具`
                  }
                  lines={1}
                  divider={i > 0}
                  dividerInset={16}
                  onTap={() => {
                    if (Date.now() - ownTap.current < 400) return;
                    void openApp(a.id);
                  }}
                  trailing={
                    // Its own taps stay its own: not the row's (which opens the app).
                    <view catchtap={() => {}}>
                      {opening === a.id ? (
                        <Button
                          small
                          variant="soft"
                          label="キャンセル"
                          onTap={own(cancelOpening)}
                        />
                      ) : (
                        <IconButton
                          icon="more"
                          label={`${a.name}のこと`}
                          variant="muted"
                          onTap={own(() => {
                            choose(a);
                            setSheet('app');
                          })}
                        />
                      )}
                    </view>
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
