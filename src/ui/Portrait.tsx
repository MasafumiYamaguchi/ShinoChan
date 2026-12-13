import { probe } from '../dev/probe.js';
import { SHINO_ICON } from './art.js';
import styles from './Portrait.module.css';

// Her picture, or her initial where the art is missing (see art.ts). Live2D replaces it
// later.
export function Portrait({
  tall = false,
  probeName,
}: {
  tall?: boolean;
  probeName?: string;
}) {
  return (
    <view
      {...probe(probeName)}
      className={`${styles.portrait} ${tall ? styles.tall : ''}`}
      accessibility-element
      accessibility-label="しの"
    >
      {SHINO_ICON ? (
        <image src={SHINO_ICON} mode="aspectFill" className={styles.face} />
      ) : (
        <text className={styles.initial}>し</text>
      )}
    </view>
  );
}
