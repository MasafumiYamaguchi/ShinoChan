import type { Photo as Shown } from '../state/chat.js';
import { Icon } from './Icon.js';
import styles from './Photo.module.css';

// Nothing wider or taller than this, whatever its shape.
const WIDE = 200;
const TALL = 260;

// A picture that was shown to her; small, by the message box. The history keeps only that
// there was one.
export function Photo({ photo, small }: { photo: Shown; small?: boolean }) {
  if (!photo.data)
    return (
      <view className={styles.kept}>
        <Icon name="image" size="sm" color="ink-muted" />
        <text className={styles.keptText}>写真を送信しました</text>
      </view>
    );
  const by = Math.min(WIDE / photo.width, TALL / photo.height);
  const size = small
    ? { width: '64px', height: '64px' }
    : {
        width: `${Math.round(photo.width * by)}px`,
        height: `${Math.round(photo.height * by)}px`,
      };
  return (
    <image
      src={`data:image/jpeg;base64,${photo.data}`}
      mode="aspectFill"
      className={styles.photo}
      style={size}
      accessibility-element
      accessibility-label="写真"
    />
  );
}
