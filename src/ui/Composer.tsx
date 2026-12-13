import { useEffect, useRef } from '@lynx-js/react';
import type { NodesRef } from '@lynx-js/types';
import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { ear } from '../native/ear.js';
import { type PickRefusal, pick } from '../native/pick.js';
import { attach, canSend, MAX_TEXT, useChat } from '../state/chat.js';
import { useLink } from '../state/link.js';
import { tellMe } from '../state/ui.js';
import styles from './Composer.module.css';
import { IconButton } from './IconButton.js';
import { writeInputSoon } from './writeInput.js';

// The message box: what is typed, and one button: send, stop (while she answers), or talk
// by voice (nothing typed, on a phone that can). Typing is always possible; what cannot be
// sent yet stays here. "+" puts a text file's words into it.
export function Composer() {
  const nav = useNavigate();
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
    <view
      {...probe('composer')}
      className={`${styles.composer} ${pick.available ? styles.withPlus : ''}`}
      ignore-focus
    >
      {pick.available ? (
        <IconButton icon="plus" label="ファイルを足す" onTap={addFile} />
      ) : null}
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
      ) : ear.available && !draft.trim() ? (
        <IconButton
          icon="wave"
          label="声で話す"
          variant="ink"
          onTap={() => nav('/voice')}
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

const TOO_LONG = '長すぎて入りません（2,000 文字まで）';
const REFUSED: Record<PickRefusal, string> = {
  'too-big': TOO_LONG,
  'not-text': '文字のファイルだけ足せます',
  unreadable: 'ファイルを開けませんでした',
};

async function addFile() {
  const file = await pick.pickText((why) => tellMe(REFUSED[why]));
  if (file && !attach(file.name, file.text)) tellMe(TOO_LONG);
}
