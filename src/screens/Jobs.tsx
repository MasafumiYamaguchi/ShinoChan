import { useEffect } from '@lynx-js/react';

import { loadJobs, NO_JOBS, useJobs } from '../state/jobs.js';
import { Blank } from '../ui/Blank.js';
import { IconButton } from '../ui/IconButton.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Apps.module.css';
import { JobCardsView } from './talk/JobCard.js';

// What the back seat does and what waits (docs/connection.md, 「仕事」), newest first: each
// with its state and 止める / 続ける as the state allows. A running or waiting one is read
// again while the screen is open.
const REFRESH_MS = 5_000;

export function Jobs() {
  const back = useBack('/settings');
  const list = useJobs((s) => s.list);
  const load = useJobs((s) => s.load);
  const live = list.some((j) => j.state === 'queued' || j.state === 'running');

  useEffect(() => {
    void loadJobs();
  }, []);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void loadJobs(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [live]);

  return (
    <Screen bottom={0}>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="仕事"
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        {list.length === 0 ? (
          load === 'none' ? (
            <Blank
              load="ready"
              empty={NO_JOBS}
              onRetry={() => void loadJobs()}
            />
          ) : (
            <Blank
              load={load}
              empty="仕事はありません"
              onRetry={() => void loadJobs()}
            />
          )
        ) : (
          <view style={{ paddingTop: '12px' }}>
            <JobCardsView />
          </view>
        )}
        <view className={styles.end} />
      </scroll-view>
    </Screen>
  );
}
