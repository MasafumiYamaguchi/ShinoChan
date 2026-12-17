import { lastFailure } from '../door/client.js';
import type { Load } from '../state/book.js';
import { failureWords } from '../state/words.js';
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
          <text className={styles.text}>
            {`読み込みに失敗しました（${failureWords(lastFailure())}）`}
          </text>
          <view className={styles.gap} />
          <Button small label="再試行" onTap={onRetry} />
        </>
      ) : (
        <text className={styles.text}>
          {load === 'none' ? 'PC 側で記憶機能が無効です（HTTP 404）' : empty}
        </text>
      )}
    </view>
  );
}
