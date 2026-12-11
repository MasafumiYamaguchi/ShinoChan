import { useRef, useState } from '@lynx-js/react';
import type { NodesRef } from '@lynx-js/types';

import { probe } from '../dev/probe.js';
import { useSettings } from '../state/settings.js';
import { useUi } from '../state/ui.js';
import { Chip } from './Chip.js';
import styles from './Composer.module.css';
import { IconButton } from './IconButton.js';

type Props = {
  onSend: (text: string) => void;
  onVoice?: () => void;
  busy?: boolean;
};

// The message box. The right end is always voice (mic, voice mode); typing turns it
// into send. "+" opens the attach sheet; 考えて toggles think-before-answering.
export function Composer({ onSend, onVoice, busy = false }: Props) {
  const [text, setText] = useState('');
  const input = useRef<NodesRef>(null);
  const thinking = useSettings((s) => s.thinking);
  const setSettings = useSettings((s) => s.set);
  const openSheet = useUi((s) => s.setSheet);
  const typing = text.trim().length > 0;

  const send = () => {
    if (!typing || busy) return;
    onSend(text);
    setText('');
    input.current?.invoke({ method: 'setValue', params: { value: '' } }).exec();
  };

  return (
    <view {...probe('composer')} className={styles.composer}>
      <input
        ref={input}
        className={styles.field}
        placeholder="しのにメッセージ"
        confirm-type="send"
        bindinput={(e) => setText(e.detail.value)}
        bindconfirm={send}
      />
      <view {...probe('composer.bar')} className={styles.bar}>
        <IconButton
          icon="plus"
          label="添付"
          probeName="composer.plus"
          variant="soft"
          size="sm"
          onTap={() => openSheet(true)}
        />
        <view className={styles.gap} />
        <Chip
          label="考えて"
          probeName="composer.chip"
          icon="sparkle"
          variant={thinking ? 'on' : 'line'}
          onTap={() => setSettings({ thinking: !thinking })}
        />
        <view className={styles.sp} />
        {typing ? (
          <IconButton
            icon="arrow-up"
            label={busy ? '返事を待っています' : '送信'}
            variant={busy ? 'soft' : 'ink'}
            size="sm"
            onTap={send}
          />
        ) : (
          <>
            <IconButton icon="mic" label="音声入力" size="sm" />
            <view className={styles.gap} />
            <IconButton
              icon="wave"
              label="音声モード"
              variant="ink"
              size="sm"
              onTap={onVoice}
            />
          </>
        )}
      </view>
    </view>
  );
}
