import { memo } from '@lynx-js/react';

import { probe } from '../../dev/probe.js';
import { clip } from '../../native/clip.js';
import {
  canResend,
  canTalk,
  FAILED_WORDS,
  type Mine,
  useChat,
} from '../../state/chat.js';
import { useLink } from '../../state/link.js';
import { Avatar } from '../../ui/Avatar.js';
import { Icon } from '../../ui/Icon.js';
import { IconButton } from '../../ui/IconButton.js';
import { Photo } from '../../ui/Photo.js';
import { Typing } from '../../ui/Typing.js';
import styles from './Messages.module.css';

// A messenger thread: her bubbles on the left by her avatar, mine on the right.
// The words are copied by holding them (text-selection), or with the button under her last
// reply where our own host app gives the page a clipboard.

export const NOTE: Record<NonNullable<Mine['note']>, string> = {
  silent: '応答なし（silent）',
  failed: '送信に失敗しました',
  stopped: '停止しました',
};
// The PC being unwell is said once, in the band above the message box: no line here.
export const noteOf = (m: Mine) =>
  m.note === 'failed' && m.cause === 'unwell'
    ? null
    : m.note === 'failed' && m.cause
      ? FAILED_WORDS[m.cause]
      : m.note
        ? NOTE[m.note]
        : null;

export const MyMessage = memo(function MyMessage({
  message,
  probeName,
  plain = false,
  onTap,
}: {
  message: Mine;
  probeName?: string;
  // In the history: no mark of having been read.
  plain?: boolean;
  onTap?: () => void;
}) {
  const { id, text, photo, read, note } = message;
  const said = noteOf(message);
  return (
    <view className={styles.meRow}>
      {photo ? (
        <view className={text ? styles.mePhoto : undefined} bindtap={onTap}>
          <Photo photo={photo} />
        </view>
      ) : null}
      <view className={styles.meLine}>
        {/* No mark until the PC has it. */}
        {read && !plain ? (
          <view
            {...probe(probeName && `${probeName}.read`)}
            className={styles.read}
          >
            <Icon name="check" size="mark" color="accent" />
            <text className={styles.readText}>既読</text>
          </view>
        ) : null}
        {text ? (
          <view {...probe(probeName)} className={styles.me} bindtap={onTap}>
            <text
              className={styles.meText}
              text-selection={true}
              flatten={false}
            >
              {text}
            </text>
          </view>
        ) : null}
      </view>
      {said ? <text className={styles.meNote}>{said}</text> : null}
      {note === 'failed' && canResend(message) ? <Again id={id} /> : null}
    </view>
  );
});

function Again({ id }: { id: string }) {
  const resend = useChat((s) => s.resend);
  const phase = useChat((s) => s.phase);
  const status = useLink((s) => s.status);
  const presence = useLink((s) => s.presence);
  const can = canTalk({ phase }, { status, presence });
  return (
    <view
      className={styles.again}
      accessibility-element
      accessibility-label={can ? '再送信' : '再送信、無効'}
      accessibility-traits="button"
      bindtap={can ? () => resend(id) : undefined}
    >
      <Icon name="refresh" size="xs" color={can ? 'ink' : 'ink-muted'} />
      <text className={`${styles.againText} ${can ? '' : styles.cannot}`}>
        再送信
      </text>
    </view>
  );
}

export const ShinoMessage = memo(function ShinoMessage({
  text,
  stopped,
  probeName,
  acts = false,
  tag,
  muted = false,
  onTap,
}: {
  text: string;
  stopped: boolean;
  probeName?: string;
  // Copy, where the phone can.
  acts?: boolean;
  // Over the bubble: what kind of notice it is (src/state/notices.ts).
  tag?: string | null;
  // Not her words: what became of them.
  muted?: boolean;
  onTap?: () => void;
}) {
  return (
    <view className={styles.aiRow}>
      <view {...probe(probeName)} className={styles.ai}>
        <Avatar size={28} />
        <view className={styles.aiBody}>
          {tag ? <text className={styles.tag}>{tag}</text> : null}
          <view
            {...probe(probeName && `${probeName}.bubble`)}
            className={styles.aiBubble}
            bindtap={onTap}
          >
            <text
              className={`${styles.aiText} ${muted ? styles.mutedText : ''}`}
              text-selection={true}
              flatten={false}
            >
              {text}
            </text>
          </view>
          {stopped ? (
            <text className={styles.aiNote}>{NOTE.stopped}</text>
          ) : null}
          {acts && clip.available ? (
            <view className={styles.acts}>
              <IconButton
                icon="copy"
                label="コピー"
                variant="muted"
                iconSize="sm"
                onTap={() => void clip.copy(text)}
              />
            </view>
          ) : null}
        </view>
      </view>
    </view>
  );
});

// The one message that is still arriving. It subscribes to the streaming slice
// alone, so each new chunk re-renders only this item, never the committed ones.
export function StreamingMessage() {
  const text = useChat((s) => s.streaming?.text ?? '');
  const full = useChat((s) => s.streaming?.full ?? '');
  const thinking = useChat((s) => s.streaming?.thinking ?? false);
  const queued = useChat((s) => s.streaming?.queued ?? null);
  // The dots come after the words she has already said, once those are out.
  const dots = thinking && text === full;
  return (
    <view className={styles.aiRow}>
      <view className={styles.ai}>
        <Avatar size={28} />
        <view className={styles.aiBody}>
          {text ? (
            <view className={styles.aiBubble}>
              <text className={styles.aiText}>{text}</text>
            </view>
          ) : null}
          {text && dots ? <view className={styles.gap} /> : null}
          {dots ? <Typing /> : null}
          {queued !== null ? (
            <view className={styles.aiBubble}>
              <text
                className={styles.aiText}
              >{`順番待ち（${queued} 番目）`}</text>
            </view>
          ) : null}
        </view>
      </view>
    </view>
  );
}

export function DateChip({ label, first }: { label: string; first: boolean }) {
  return (
    <view className={`${styles.chipRow} ${first ? styles.first : ''}`}>
      <text {...probe(first ? 'datechip' : undefined)} className={styles.chip}>
        {label}
      </text>
    </view>
  );
}

export function GoneChip() {
  return (
    <view className={styles.chipRow}>
      <text className={styles.chip}>前の話を画面から消しました</text>
    </view>
  );
}
