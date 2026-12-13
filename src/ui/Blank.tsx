import type { Load } from '../state/book.js';
import styles from './Blank.module.css';
import { Button } from './Button.js';
import { Typing } from './Typing.js';

// Where a list would be, while there is none: it is coming, it is empty, it cannot be had.
export function Blank({
  load,
  empty,
  onRetry,
}: {
  load: Load;
  empty: string;
  onRetry: () => void;
}) {
  if (load === 'idle') return null;
  return (
    <view className={styles.blank}>
      {load === 'loading' ? (
        <Typing />
      ) : load === 'failed' ? (
        <>
          <text className={styles.text}>いまは PC に聞けませんでした</text>
          <view className={styles.gap} />
          <Button small label="もう一度" onTap={onRetry} />
        </>
      ) : (
        <text className={styles.text}>
          {load === 'none' ? 'PC の側で、記憶が使えません' : empty}
        </text>
      )}
    </view>
  );
}
