import { probe } from '../dev/probe.js';
import styles from './Orb.module.css';

export type OrbState = 'listening' | 'thinking' | 'speaking';

// Three soft blobs: the pale ring and the blush layer turn slowly in opposite
// directions, the grey-blue core breathes. Thinking greys out; speaking pulses faster.
export function Orb({
  size = 220,
  state = 'listening',
  probeName,
}: {
  size?: number;
  state?: OrbState;
  probeName?: string;
}) {
  return (
    <view
      {...probe(probeName)}
      className={`${styles.orb} ${styles[state]}`}
      style={{ width: `${size}px`, height: `${size}px` }}
    >
      <view className={`${styles.layer} ${styles.l1}`} />
      <view className={`${styles.layer} ${styles.l2}`} />
      <view className={`${styles.layer} ${styles.l3}`} />
    </view>
  );
}
