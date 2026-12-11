import styles from './Avatar.module.css';

type Props = {
  size?: 28 | 40 | 88;
  online?: boolean;
};

// Placeholder: her initial on primary-soft. The icon art (shino-icon) goes here
// once we decide how the art is kept outside this public repository.
export function Avatar({ size = 40, online = false }: Props) {
  return (
    <view
      className={`${styles.ava} ${styles[`s${size}`]}`}
      accessibility-element
      accessibility-label="しの"
    >
      <text className={styles.initial}>し</text>
      {online ? <view className={styles.online} /> : null}
    </view>
  );
}
