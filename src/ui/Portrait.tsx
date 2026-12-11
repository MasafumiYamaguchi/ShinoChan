import styles from './Portrait.module.css';

// Her standing picture. Placeholder (initial on primary-soft) until we decide how the
// art is kept outside this public repository; Live2D replaces it later.
export function Portrait({ tall = false }: { tall?: boolean }) {
  return (
    <view
      className={`${styles.portrait} ${tall ? styles.tall : ''}`}
      accessibility-element
      accessibility-label="しの"
    >
      <text className={styles.initial}>し</text>
    </view>
  );
}
