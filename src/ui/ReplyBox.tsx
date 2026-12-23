import { useEffect, useRef } from '@lynx-js/react';
import type { NodesRef } from '@lynx-js/types';

import { hostProps, listen } from '../native/host.js';
import { MAX_TEXT } from '../state/chat.js';
import { typeReply, useSelf } from '../state/self.js';
import styles from './Composer.module.css';
import { IconButton } from './IconButton.js';
import { writeInputSoon } from './writeInput.js';

// The message box's look, for a reply to one errand: words and 送信, nothing else. What is
// typed stays until the PC has it.
export function ReplyBox({ id, onSend }: { id: string; onSend: () => void }) {
  const input = useRef<NodesRef>(null);
  const draft = useSelf((s) => s.drafts[id]?.text ?? '');
  const rev = useSelf((s) => s.drafts[id]?.rev ?? 0);
  const sending = useSelf((s) => s.busy[id] === 'reply');
  const ready = draft.trim() !== '' && !sending;
  const send = useRef(onSend);
  send.current = onSend;

  // The box holds its own text: written when the app changed it, or when it comes up.
  useEffect(() => {
    const value = useSelf.getState().drafts[id]?.text ?? '';
    if (rev === 0 && !value) return;
    return writeInputSoon(input, value);
  }, [id, rev]);
  // Enter on a PC (the desktop host sends it): what the send button does.
  useEffect(() => {
    if (!hostProps()) return;
    return listen('shinoEnter', () => send.current());
  }, []);

  return (
    <view className={styles.composer} ignore-focus>
      <view className={styles.line}>
        <textarea
          ref={input}
          // The desktop host finds the message box by it.
          id="composer"
          className={styles.field}
          placeholder="この用事に返信"
          accessibility-label="この用事に返信"
          maxlength={MAX_TEXT}
          bindinput={(e) => typeReply(id, e.detail.value)}
        />
        <IconButton
          icon="arrow-up"
          label="送信"
          iconSize="sm"
          variant={ready ? 'ink' : 'off'}
          onTap={onSend}
        />
      </view>
    </view>
  );
}
