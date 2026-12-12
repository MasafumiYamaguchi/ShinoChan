import { memo } from '@lynx-js/react';

import { probe } from '../../dev/probe.js';
import { useChat } from '../../state/chat.js';
import { Avatar } from '../../ui/Avatar.js';
import { IconButton } from '../../ui/IconButton.js';
import { Typing } from '../../ui/Typing.js';
import styles from './Messages.module.css';

// A messenger thread: her bubbles on the left by her avatar, mine on the right.

export const MyMessage = memo(function MyMessage({
  text,
  probeName,
}: {
  text: string;
  probeName?: string;
}) {
  return (
    <view className={styles.meRow}>
      <view {...probe(probeName)} className={styles.me}>
        <text className={styles.meText}>{text}</text>
      </view>
    </view>
  );
});

export const ShinoMessage = memo(function ShinoMessage({
  text,
  probeName,
}: {
  text: string;
  probeName?: string;
}) {
  return (
    <view className={styles.aiRow}>
      <view {...probe(probeName)} className={styles.ai}>
        <Avatar size={28} />
        <view className={styles.aiBody}>
          <view
            {...probe(probeName && `${probeName}.bubble`)}
            className={styles.aiBubble}
          >
            <text className={styles.aiText}>{text}</text>
          </view>
          <view className={styles.acts}>
            <IconButton
              icon="copy"
              label="コピー"
              variant="muted"
              size="sm"
              iconSize="xs"
            />
            <IconButton
              icon="speaker"
              label="読み上げ"
              variant="muted"
              size="sm"
              iconSize="xs"
            />
            <IconButton
              icon="thumb-up"
              label="よかった"
              variant="muted"
              size="sm"
              iconSize="xs"
            />
            <IconButton
              icon="refresh"
              label="もう一度"
              variant="muted"
              size="sm"
              iconSize="xs"
            />
          </view>
        </view>
      </view>
    </view>
  );
});

// The one message that is still arriving. It subscribes to the streaming slice
// alone, so each new chunk re-renders only this item, never the committed ones.
export function StreamingMessage() {
  const streaming = useChat((s) => s.streaming);
  if (!streaming) return null;
  return (
    <view className={styles.aiRow}>
      <view className={styles.ai}>
        <Avatar size={28} />
        <view className={styles.aiBody}>
          {streaming.text === null ? (
            <Typing />
          ) : (
            <view className={styles.aiBubble}>
              <text className={styles.aiText}>{streaming.text}</text>
            </view>
          )}
        </view>
      </view>
    </view>
  );
}

export function DateChip({ label }: { label: string }) {
  return (
    <view className={styles.dateRow}>
      <text {...probe('datechip')} className={styles.date}>
        {label}
      </text>
    </view>
  );
}
