import { useEffect, useRef } from '@lynx-js/react';
import type { NodesRef } from '@lynx-js/types';

import { probe } from '../dev/probe.js';
import { canSend, MAX_TEXT, useChat } from '../state/chat.js';
import { useLink } from '../state/link.js';
import styles from './Composer.module.css';
import { IconButton } from './IconButton.js';
import { writeInputSoon } from './writeInput.js';

// The message box: what is typed, and one button, send or (while she answers) stop.
// Typing is always possible; what cannot be sent yet stays here.
export function Composer() {
  const input = useRef<NodesRef>(null);
  const draft = useChat((s) => s.draft);
  const rev = useChat((s) => s.draftRev);
  const phase = useChat((s) => s.phase);
  const stopping = useChat((s) => s.stopping);
  const type = useChat((s) => s.type);
  const send = useChat((s) => s.send);
  const stop = useChat((s) => s.stop);
  const status = useLink((s) => s.status);
  const presence = useLink((s) => s.presence);

  // The box holds its own text: it is written only when the app changed the draft (sent,
  // given back), or when it comes up with a draft kept from before.
  useEffect(() => {
    const value = useChat.getState().draft;
    if (rev === 0 && !value) return;
    return writeInputSoon(input, value);
  }, [rev]);

  return (
    // ignore-focus: a tap on the button keeps the keyboard, for the next message.
    <view {...probe('composer')} className={styles.composer} ignore-focus>
      <textarea
        ref={input}
        className={styles.field}
        placeholder="しのにメッセージ"
        maxlength={MAX_TEXT}
        bindinput={(e) => type(e.detail.value)}
      />
      {phase === 'answering' ? (
        <IconButton
          icon="stop"
          label="止める"
          // Without a signal the stop would not arrive either.
          variant={stopping || presence.state !== 'ready' ? 'off' : 'ink'}
          onTap={stop}
        />
      ) : (
        <IconButton
          icon="arrow-up"
          label="送る"
          iconSize="sm"
          variant={
            canSend({ phase, draft }, { status, presence }) ? 'ink' : 'off'
          }
          onTap={send}
        />
      )}
    </view>
  );
}
