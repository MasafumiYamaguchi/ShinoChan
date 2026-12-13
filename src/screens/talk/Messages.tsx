import { memo } from '@lynx-js/react';

import { probe } from '../../dev/probe.js';
import { clip } from '../../native/clip.js';
import { mouth } from '../../native/mouth.js';
import { canTalk, type Mine, useChat } from '../../state/chat.js';
import { useLink } from '../../state/link.js';
import { tellMe } from '../../state/ui.js';
import { Avatar } from '../../ui/Avatar.js';
import { Icon } from '../../ui/Icon.js';
import { IconButton } from '../../ui/IconButton.js';
import { Typing } from '../../ui/Typing.js';
import styles from './Messages.module.css';

// A messenger thread: her bubbles on the left by her avatar, mine on the right.
// The words are copied by holding them (text-selection), or with the button under her last
// reply where our own host app gives the page a clipboard.

const NOTE: Record<NonNullable<Mine['note']>, string> = {
  silent: 'しのは何も言いませんでした',
  failed: 'うまく返せませんでした',
  stopped: 'ここで止めました',
};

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
  const { id, text, read, note } = message;
  return (
    <view className={styles.meRow}>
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
        <view {...probe(probeName)} className={styles.me} bindtap={onTap}>
          <text className={styles.meText} text-selection={true} flatten={false}>
            {text}
          </text>
        </view>
      </view>
      {note ? <text className={styles.meNote}>{NOTE[note]}</text> : null}
      {note === 'failed' ? <Again id={id} /> : null}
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
      accessibility-label={can ? 'もう一度送る' : 'もう一度送る、無効'}
      accessibility-traits="button"
      bindtap={can ? () => resend(id) : undefined}
    >
      <Icon name="refresh" size="xs" color={can ? 'ink' : 'ink-muted'} />
      <text className={`${styles.againText} ${can ? '' : styles.cannot}`}>
        もう一度送る
      </text>
    </view>
  );
}

export const ShinoMessage = memo(function ShinoMessage({
  text,
  stopped,
  probeName,
  acts = false,
  onTap,
}: {
  text: string;
  stopped: boolean;
  probeName?: string;
  // Copy and read aloud, where the phone can.
  acts?: boolean;
  onTap?: () => void;
}) {
  return (
    <view className={styles.aiRow}>
      <view {...probe(probeName)} className={styles.ai}>
        <Avatar size={28} />
        <view className={styles.aiBody}>
          <view
            {...probe(probeName && `${probeName}.bubble`)}
            className={styles.aiBubble}
            bindtap={onTap}
          >
            <text
              className={styles.aiText}
              text-selection={true}
              flatten={false}
            >
              {text}
            </text>
          </view>
          {stopped ? (
            <text className={styles.aiNote}>{NOTE.stopped}</text>
          ) : null}
          {acts ? <Acts text={text} /> : null}
        </view>
      </view>
    </view>
  );
});

function Acts({ text }: { text: string }) {
  if (!clip.available && !mouth.available) return null;
  return (
    <view className={styles.acts}>
      {clip.available ? (
        <IconButton
          icon="copy"
          label="写す"
          variant="muted"
          iconSize="sm"
          onTap={() => void clip.copy(text)}
        />
      ) : null}
      {mouth.available ? (
        <IconButton
          icon="speaker"
          label="読み上げる"
          variant="muted"
          iconSize="sm"
          onTap={() => void readAloud(text)}
        />
      ) : null}
    </view>
  );
}

// The phone's own voice, not hers. Again while it reads: the same from the start.
async function readAloud(text: string) {
  mouth.stop();
  if ((await mouth.state()) === 'ready') mouth.speak('reply', text);
  else tellMe('このスマホに、日本語の声が入っていません');
}

// The one message that is still arriving. It subscribes to the streaming slice
// alone, so each new chunk re-renders only this item, never the committed ones.
export function StreamingMessage() {
  const text = useChat((s) => s.streaming?.text ?? '');
  const full = useChat((s) => s.streaming?.full ?? '');
  const thinking = useChat((s) => s.streaming?.thinking ?? false);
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
