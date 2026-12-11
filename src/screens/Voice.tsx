import { useEffect, useState } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { IconButton } from '../ui/IconButton.js';
import { Orb, type OrbState } from '../ui/Orb.js';
import { Portrait } from '../ui/Portrait.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Voice.module.css';

const STATUS: Record<OrbState, string> = {
  listening: '聞いています…',
  thinking: '考えています…',
  speaking: '話しています',
};

// MOCK: no audio yet. The state walks listening -> thinking -> speaking so the motion
// can be seen; the captions are fixed.
const NEXT: Record<OrbState, OrbState> = {
  listening: 'thinking',
  thinking: 'speaking',
  speaking: 'listening',
};
const HOLD_MS: Record<OrbState, number> = {
  listening: 3200,
  thinking: 1600,
  speaking: 3600,
};

export function Voice() {
  const nav = useNavigate();
  const back = useBack('/chat');
  const [state, setState] = useState<OrbState>('listening');
  const [muted, setMuted] = useState(false);
  const [captions, setCaptions] = useState(true);

  useEffect(() => {
    if (muted) return;
    const t = setTimeout(() => setState(NEXT[state]), HOLD_MS[state]);
    return () => clearTimeout(t);
  }, [state, muted]);

  const speakerIsShino = state === 'speaking';

  return (
    <Screen>
      <TopBar
        left={
          <IconButton
            icon="captions"
            label="字幕"
            variant={captions ? 'plain' : 'muted'}
            onTap={() => setCaptions(!captions)}
          />
        }
        right={<IconButton icon="more" label="その他" />}
        title="しの"
        subtitle={muted ? 'ミュート中' : STATUS[state]}
      />

      <view className={styles.voice}>
        <view className={styles.standee}>
          <Portrait tall />
          <view className={styles.orbWrap}>
            <Orb size={64} state={muted ? 'thinking' : state} />
          </view>
        </view>
        {captions ? (
          <view className={styles.caption}>
            <text className={styles.who}>
              {speakerIsShino ? 'しの' : 'あなた'}
            </text>
            <text className={styles.line}>
              {speakerIsShino
                ? '肉まん、いいですね。温かいうちにどうぞ。'
                : '…それで、帰りに肉まん買ったんだ'}
            </text>
          </view>
        ) : null}
      </view>

      <view className={styles.controls}>
        <Control
          icon={muted ? 'mic-off' : 'mic'}
          label="ミュート"
          onTap={() => setMuted(!muted)}
        />
        <Control
          icon="keyboard"
          label="文字で"
          onTap={() => nav('/chat', { replace: true })}
        />
        <Control icon="speaker" label="スピーカー" />
        <Control icon="close" label="終了" danger onTap={back} />
      </view>
    </Screen>
  );
}

function Control({
  icon,
  label,
  danger = false,
  onTap,
}: {
  icon: 'mic' | 'mic-off' | 'keyboard' | 'speaker' | 'close';
  label: string;
  danger?: boolean;
  onTap?: () => void;
}) {
  return (
    <view className={styles.ctl}>
      <IconButton
        icon={icon}
        label={label}
        variant={danger ? 'danger' : 'soft'}
        size="lg"
        onTap={onTap}
      />
      <text className={styles.ctlLabel}>{label}</text>
    </view>
  );
}
