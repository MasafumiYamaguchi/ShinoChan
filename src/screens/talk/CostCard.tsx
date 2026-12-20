import { memo } from '@lynx-js/react';

import type { CostStop } from '../../door/client.js';
import { pressCost, useCost } from '../../state/cost.js';
import { dollars } from '../../state/words.js';
import { Icon } from '../../ui/Icon.js';
import styles from './AppCard.module.css';

// 「今日は続ける」 under the notice of the day's runaway stop: where it stands, and the button
// (docs/connection.md, 「費用と暴走止め」). After it worked the new line stands in its place; a
// press that found it not stopped any more says so, and the button goes.
export const CostCardView = memo(function CostCardView({
  noticeId,
  stop,
}: {
  noticeId: string;
  stop: CostStop;
}) {
  const entry = useCost((s) => s.entries[noticeId]);
  const phase = entry?.phase ?? 'ready';
  const says = entry?.says ?? null;
  const canPress = phase === 'ready';
  return (
    <view className={styles.row}>
      <view className={styles.card}>
        <view className={styles.head}>
          <Icon
            name={phase === 'done' ? 'check' : 'refresh'}
            size="sm"
            color="accent"
          />
          <view className={styles.words}>
            <text className={styles.title}>
              {phase === 'done' && says
                ? says
                : `${dollars(stop.unattended)} / ${dollars(stop.line)}`}
            </text>
            {phase !== 'done' && says ? (
              <text className={styles.sub}>{says}</text>
            ) : null}
          </view>
        </view>
        {canPress || phase === 'working' ? (
          <view className={styles.acts}>
            <view
              className={styles.btn}
              accessibility-element
              accessibility-label={
                phase === 'working' ? `${stop.label}、実行中` : stop.label
              }
              accessibility-traits="button"
              bindtap={canPress ? () => void pressCost(noticeId) : undefined}
            >
              <text className={styles.btnText}>
                {phase === 'working' ? '実行中…' : stop.label}
              </text>
            </view>
          </view>
        ) : null}
      </view>
    </view>
  );
});
