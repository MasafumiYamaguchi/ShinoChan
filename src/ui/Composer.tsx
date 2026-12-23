import { useEffect, useRef } from '@lynx-js/react';
import type { NodesRef } from '@lynx-js/types';

import { probe } from '../dev/probe.js';
import { ear } from '../native/ear.js';
import { hostProps, listen } from '../native/host.js';
import { jobHost } from '../native/job.js';
import { pick } from '../native/pick.js';
import { addFile } from '../overlays/AddSheet.js';
import { canSend, MAX_TEXT, showPhoto, useChat } from '../state/chat.js';
import {
  endDictation,
  finishDictation,
  startDictation,
  typed,
  useDictation,
} from '../state/dictation.js';
import { useLink } from '../state/link.js';
import { useUi } from '../state/ui.js';
import styles from './Composer.module.css';
import { IconButton } from './IconButton.js';
import { Photo } from './Photo.js';
import { writeInputSoon } from './writeInput.js';

// The message box: what is typed, and one button: send, or stop (while she answers).
// Typing is always possible; what cannot be sent yet stays here. In our own host app there
// are two more: "+" for a picture or a text file's words, and the microphone, which writes
// what is said into the box.
export function Composer() {
  const input = useRef<NodesRef>(null);
  const draft = useChat((s) => s.draft);
  const rev = useChat((s) => s.draftRev);
  const phase = useChat((s) => s.phase);
  const stopping = useChat((s) => s.stopping);
  const photo = useChat((s) => s.photo);
  const send = useChat((s) => s.send);
  const stop = useChat((s) => s.stop);
  const status = useLink((s) => s.status);
  const presence = useLink((s) => s.presence);
  const pictures = useLink((s) => s.pictures);
  const setSheet = useUi((s) => s.setSheet);
  const dictating = useDictation((s) => s.on);
  const hearing = useDictation((s) => s.hearing);

  // The box holds its own text: it is written only when the app changed the draft (sent,
  // given back), or when it comes up with a draft kept from before.
  useEffect(() => {
    const value = useChat.getState().draft;
    if (rev === 0 && !value) return;
    return writeInputSoon(input, value);
  }, [rev]);
  // The microphone belongs to the box that is on the screen.
  useEffect(() => endDictation, []);
  // Enter on a PC (the desktop host sends it): what the send button does, when it can.
  useEffect(() => {
    if (!hostProps()) return;
    return listen('shinoEnter', () => {
      const chat = useChat.getState();
      if (chat.phase === 'answering' || !canSend(chat, useLink.getState()))
        return;
      endDictation();
      chat.send();
    });
  }, []);

  return (
    // ignore-focus: a tap on the button keeps the keyboard, for the next message.
    <view
      {...probe('composer')}
      className={`${styles.composer} ${pick.available ? styles.withPlus : ''}`}
      ignore-focus
    >
      {photo ? (
        <view className={styles.photo}>
          <Photo photo={photo} small />
          <IconButton
            icon="close"
            label="写真を削除"
            variant="muted"
            iconSize="sm"
            onTap={() => showPhoto(null)}
          />
        </view>
      ) : null}
      <view className={styles.line}>
        {pick.available ? (
          <IconButton
            icon="plus"
            label={pictures ? '写真やファイルを添付' : 'ファイルを添付'}
            onTap={() => (pictures ? setSheet('add') : void addFile())}
          />
        ) : null}
        <textarea
          ref={input}
          // The desktop host finds the message box by it.
          id="composer"
          className={styles.field}
          placeholder={
            hearing
              ? '音声入力中…'
              : dictating
                ? 'マイクを準備しています…'
                : 'しのにメッセージ'
          }
          maxlength={MAX_TEXT}
          bindinput={(e) => typed(e.detail.value)}
        />
        {ear.available ? (
          <IconButton
            icon="mic"
            label={dictating ? '音声入力を停止' : '音声入力'}
            variant={dictating ? 'danger' : 'muted'}
            onTap={() =>
              dictating ? finishDictation() : void startDictation()
            }
          />
        ) : null}
        {phase === 'answering' ? (
          <IconButton
            icon="stop"
            label="停止"
            // Without a signal the stop would not arrive either.
            variant={
              stopping ||
              !(
                presence.state === 'ready' ||
                (presence.state === 'busy' && jobHost.available)
              )
                ? 'off'
                : 'ink'
            }
            onTap={stop}
          />
        ) : (
          <IconButton
            icon="arrow-up"
            label="送信"
            iconSize="sm"
            variant={
              canSend({ phase, draft, photo }, { status, presence, pictures })
                ? 'ink'
                : 'off'
            }
            onTap={() => {
              endDictation();
              send();
            }}
          />
        )}
      </view>
    </view>
  );
}
