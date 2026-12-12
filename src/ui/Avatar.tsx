import { probe } from '../dev/probe.js';
import styles from './Avatar.module.css';
import { Icon } from './Icon.js';

type Props = {
  size?: 28 | 40 | 88;
  // The mark at the edge: here (filled), away (hollow), asleep (a moon, on the 88px one).
  mark?: 'here' | 'away' | 'asleep';
  // 'me': the user's own avatar (their initial on surface-sunk).
  me?: string;
  // Layout probe name (dev builds; see src/dev/probe.ts).
  probeName?: string;
};

// Placeholder: her initial on primary-soft. The icon art (shino-icon) goes here
// once we decide how the art is kept outside this public repository.
export function Avatar({ size = 40, mark, me, probeName }: Props) {
  return (
    <view
      {...probe(probeName)}
      className={`${styles.ava} ${styles[`s${size}`]} ${me ? styles.me : ''}`}
      accessibility-element
      accessibility-label={me ? 'あなた' : 'しの'}
    >
      <text className={`${styles.initial} ${me ? styles.meInitial : ''}`}>
        {me ?? 'し'}
      </text>
      {mark === 'asleep' ? (
        <view className={styles.moon}>
          <Icon name="moon" size="sm" color="accent" />
        </view>
      ) : mark ? (
        <view
          className={`${mark === 'here' ? styles.online : styles.away} ${styles[`m${size}`]}`}
        >
          {mark === 'away' ? <view className={styles.ring} /> : null}
        </view>
      ) : null}
    </view>
  );
}
