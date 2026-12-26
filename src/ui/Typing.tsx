import styles from './Typing.module.css';

// Three bouncing dots while she is thinking.
export function Typing({ className = '' }: { className?: string }) {
  return (
    <view
      className={`${styles.typing} ${className}`}
      accessibility-element
      accessibility-label="考えています"
    >
      <view className={`${styles.dot} ${styles.d1}`} />
      <view className={`${styles.dot} ${styles.d2}`} />
      <view className={`${styles.dot} ${styles.d3}`} />
    </view>
  );
}
