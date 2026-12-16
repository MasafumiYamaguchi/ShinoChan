import { memo, useState } from '@lynx-js/react';

import { jobSub, jobTitle, STOP_ASK } from '../../state/app-words.js';
import {
  cancelJob,
  cancelOpening,
  openApp,
  useApps,
} from '../../state/apps.js';
import { useSurfaces } from '../../state/surfaces.js';
import { Icon } from '../../ui/Icon.js';
import styles from './AppCard.module.css';

type Act = { label: string; onTap: () => void };

// The card of an app she was asked for, under her reply: being made (and stopped from here,
// after asking: making one is paid for), made or not, or one to open (docs/connection.md,
// 「道具」).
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
  const [asking, setAsking] = useState(false);
  if (!card) return null;

  let title = `「${card.name}」`;
  let sub = '道具';
  let acts: Act[] = [];
  const open = (appId: string): Act[] =>
    opening === appId
      ? [{ label: 'やめる', onTap: cancelOpening }]
      : [{ label: '開く', onTap: () => void openApp(appId) }];
  const openingThis = (appId: string | null) =>
    appId !== null && opening === appId;
  if (card.op === 'open' && card.appId) {
    acts = open(card.appId);
    if (openingThis(card.appId)) sub = '開いています…';
  } else if (job === 'unknown') {
    sub = '道具箱で見られます';
    if (onApps) acts = [{ label: '道具箱', onTap: onApps }];
  } else if (job === 'off') {
    sub = 'PC の側で道具が使えなくなったので、どうなったか分かりません';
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
    const named = card.job;
    if (now.state === 'writing' && named) {
      if (asking) {
        sub = STOP_ASK;
        acts = [
          { label: '続ける', onTap: () => setAsking(false) },
          {
            label: 'やめる',
            onTap: () => {
              setAsking(false);
              void cancelJob(named);
            },
          },
        ];
      } else acts = [{ label: 'やめる', onTap: () => setAsking(true) }];
    } else if (now.state === 'done' && now.id) {
      acts = open(now.id);
      if (openingThis(now.id)) sub = '開いています…';
    }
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
        {acts.length ? (
          <view className={styles.acts}>
            {acts.map((a, i) => (
              <view
                key={a.label}
                className={`${styles.btn} ${i > 0 ? styles.next : ''}`}
                accessibility-element
                accessibility-label={a.label}
                accessibility-traits="button"
                bindtap={a.onTap}
              >
                <text className={styles.btnText}>{a.label}</text>
              </view>
            ))}
          </view>
        ) : null}
      </view>
    </view>
  );
});
