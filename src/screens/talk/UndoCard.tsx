import { memo } from '@lynx-js/react';

import { expired, pressUndo, useUndo, verbOf } from '../../state/undo.js';
import { Icon } from '../../ui/Icon.js';
import styles from './AppCard.module.css';

// 「取り消す」 under a reply (or a notice) she did something on her own in: the PC's own words
// for it, and the button. After it worked the PC's line stands in its place; a record whose
// time is over shows nothing to press (docs/connection.md, 「取り消し」).
export const UndoCardView = memo(function UndoCardView({
  undoId,
}: {
  undoId: string;
}) {
  const entry = useUndo((s) => s.entries[undoId]);
  if (!entry) return null;
  const { label, phase, says } = entry;
  if (phase === 'ready' && expired(entry) && !says) return null;
  const verb = verbOf(label);
  const canPress = phase === 'ready' && !expired(entry);
  return (
    <view className={styles.row}>
      <view className={styles.card}>
        <view className={styles.head}>
          <Icon
            name={phase === 'done' ? 'check' : 'refresh'}
            size="sm"
            color="accent"
          />
          <view className={styles.words}>
            <text className={styles.title}>
              {phase === 'done' && says ? says : label}
            </text>
            {phase !== 'done' && says ? (
              <text className={styles.sub}>{says}</text>
            ) : null}
          </view>
        </view>
        {canPress || phase === 'working' ? (
          <view className={styles.acts}>
            <view
              className={styles.btn}
              accessibility-element
              accessibility-label={
                phase === 'working' ? `${verb}、実行中` : verb
              }
              accessibility-traits="button"
              bindtap={canPress ? () => void pressUndo(undoId) : undefined}
            >
              <text className={styles.btnText}>
                {phase === 'working' ? '実行中…' : verb}
              </text>
            </view>
          </view>
        ) : null}
      </view>
    </view>
  );
});
