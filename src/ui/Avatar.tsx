import { probe } from '../dev/probe.js';
import styles from './Avatar.module.css';

type Props = {
  size?: 28 | 40 | 88;
  online?: boolean;
  // 'me': the user's own avatar (their initial on surface-sunk).
  me?: string;
  // Layout probe name (dev builds; see src/dev/probe.ts).
  probeName?: string;
};

// Placeholder: her initial on primary-soft. The icon art (shino-icon) goes here
// once we decide how the art is kept outside this public repository.
export function Avatar({ size = 40, online = false, me, probeName }: Props) {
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
      {online ? <view className={styles.online} /> : null}
    </view>
  );
}
