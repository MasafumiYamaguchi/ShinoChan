import { memo } from '@lynx-js/react';

import { jobSub, jobTitle } from '../../state/app-words.js';
import { cancelJob, openApp, useApps } from '../../state/apps.js';
import { useSurfaces } from '../../state/surfaces.js';
import { Icon } from '../../ui/Icon.js';
import styles from './AppCard.module.css';

// The card of an app she was asked for, under her reply: being made (and stopped from here),
// made or not, or one to open (docs/connection.md, 「道具」).
export const AppCardView = memo(function AppCardView({
  id,
  onApps,
}: {
  id: string;
  // To the tool box.
  onApps?: () => void;
}) {
  const card = useSurfaces((s) => s.cards.find((c) => c.id === id));
  const job = useApps((s) => (card?.job ? s.jobs[card.job] : undefined));
  const opening = useApps((s) => s.opening);
  if (!card) return null;

  let title = `「${card.name}」`;
  let sub = '道具';
  let act: { label: string; onTap: () => void } | null = null;
  const open = (appId: string) => ({
    label: opening === appId ? '開いています' : '開く',
    onTap: () => void openApp(appId, card.name),
  });
  if (card.op === 'open' && card.appId) act = open(card.appId);
  else if (job === 'unknown') {
    sub = '道具箱で見られます';
    if (onApps) act = { label: '道具箱', onTap: onApps };
  } else {
    // Not asked yet: being made, as she said.
    const now = job ?? {
      op: card.op === 'revise' ? ('revise' as const) : ('new' as const),
      state: 'writing' as const,
      why: null,
      id: null,
    };
    title = jobTitle({ ...now, name: card.name });
    sub = jobSub(now);
    if (now.state === 'writing' && card.job) {
      const named = card.job;
      act = { label: 'やめる', onTap: () => void cancelJob(named) };
    } else if (now.state === 'done' && now.id) act = open(now.id);
  }
  return (
    <view className={styles.row}>
      <view className={styles.card}>
        <view className={styles.head}>
          <Icon name="sparkle" size="sm" color="accent" />
          <view className={styles.words}>
            <text className={styles.title}>{title}</text>
            {sub ? <text className={styles.sub}>{sub}</text> : null}
          </view>
        </view>
        {act ? (
          <view
            className={styles.btn}
            accessibility-element
            accessibility-label={act.label}
            accessibility-traits="button"
            bindtap={act.onTap}
          >
            <text className={styles.btnText}>{act.label}</text>
          </view>
        ) : null}
      </view>
    </view>
  );
});
