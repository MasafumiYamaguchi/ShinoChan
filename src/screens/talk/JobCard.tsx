import { memo } from '@lynx-js/react';

import type { Job } from '../../door/client.js';
import { moneyLine, pressJob, stateLine, useJobs } from '../../state/jobs.js';
import { dollars } from '../../state/words.js';
import { Icon } from '../../ui/Icon.js';
import styles from './AppCard.module.css';

// A job (docs/connection.md, 「仕事」): its title and its state as the PC says them, what it
// has used, and 止める / 続ける as the state allows. 続ける on a money stop says the $2 that
// is added (a spend). Nothing else is written on it.

const icon = (j: Job) =>
  j.state === 'done'
    ? 'check'
    : j.state === 'failed' || j.state === 'interrupted'
      ? 'warning'
      : j.state === 'running'
        ? 'sparkle'
        : 'refresh';

function One({ job }: { job: Job }) {
  const entry = useJobs((s) => s.entries[job.id]);
  const working = entry?.phase === 'working';
  const says = entry?.says;
  const stop = job.canStop;
  const go = job.canContinue;
  return (
    <view className={styles.rowWide}>
      <view className={styles.card}>
        <view className={styles.head}>
          <Icon name={icon(job)} size="sm" color="accent" />
          <view className={styles.words}>
            <text className={styles.title}>{job.title || '（題なし）'}</text>
            <text className={styles.sub}>{stateLine(job)}</text>
            <text className={styles.sub}>{moneyLine(job)}</text>
            {go && job.addUsd ? (
              <text className={styles.sub}>
                {`続けると ${dollars(job.addUsd)} 加わります`}
              </text>
            ) : null}
            {says ? <text className={styles.sub}>{says}</text> : null}
          </view>
        </view>
        {stop || go ? (
          <view className={styles.acts}>
            <view
              className={go ? styles.btnPrimary : styles.btn}
              accessibility-element
              accessibility-label={
                working ? '実行中' : go ? '続ける' : '止める'
              }
              accessibility-traits="button"
              bindtap={
                working
                  ? undefined
                  : () => void pressJob(job.id, go ? 'continue' : 'stop')
              }
            >
              <text className={go ? styles.btnPrimaryText : styles.btnText}>
                {working ? '実行中…' : go ? '続ける' : '止める'}
              </text>
            </view>
          </view>
        ) : null}
      </view>
    </view>
  );
}

// These jobs, as they stand in the list now.
export const JobCardsView = memo(function JobCardsView({
  ids,
}: {
  ids?: string[];
}) {
  const list = useJobs((s) => s.list);
  const shown = ids ? list.filter((j) => ids.includes(j.id)) : list;
  return (
    <view className={styles.stack}>
      {shown.map((j) => (
        <One key={j.id} job={j} />
      ))}
    </view>
  );
});
