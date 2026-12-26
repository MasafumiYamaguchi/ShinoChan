import { probe } from '../dev/probe.js';
import styles from './Avatar.module.css';
import { SHINO_ICON, SHINO_ICON_SMALL } from './art.js';
import { Icon } from './Icon.js';

type Props = {
  size?: 24 | 28 | 40 | 88;
  // The mark at the edge: here (filled), away (hollow), asleep (a moon, on the 88px one).
  mark?: 'here' | 'away' | 'asleep';
  // 'me': the user's own avatar (their initial on surface-sunk).
  me?: string;
  // Layout probe name (dev builds; see src/dev/probe.ts).
  probeName?: string;
};

// Her face, or her initial on primary-soft where the art is missing (see art.ts).
export function Avatar({ size = 40, mark, me, probeName }: Props) {
  const face = me ? '' : size === 88 ? SHINO_ICON : SHINO_ICON_SMALL;
  return (
    <view
      {...probe(probeName)}
      className={`${styles.ava} ${styles[`s${size}`]} ${me ? styles.me : ''}`}
      accessibility-element
      accessibility-label={me ? 'あなた' : 'しの'}
    >
      {face ? (
        <image src={face} mode="aspectFill" className={styles.face} />
      ) : (
        <text className={`${styles.initial} ${me ? styles.meInitial : ''}`}>
          {me ?? 'し'}
        </text>
      )}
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
