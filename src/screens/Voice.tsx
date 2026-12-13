import { useEffect, useState } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import {
  closeVoice,
  fetchModel,
  openVoice,
  rest,
  setAloud,
  tapOrb,
  useVoice,
  type VoicePhase,
  type VoiceTrouble,
  wake,
} from '../state/voice.js';
import { Button } from '../ui/Button.js';
import { IconButton } from '../ui/IconButton.js';
import { Orb, type OrbState } from '../ui/Orb.js';
import { Portrait } from '../ui/Portrait.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Voice.module.css';

const STATUS: Record<VoicePhase, string> = {
  opening: '支度しています…',
  listening: '聞いています…',
  thinking: '考えています…',
  speaking: '話しています',
  resting: 'マイクを休めています',
  blocked: '話せません',
};
const WHY: Record<Exclude<VoiceTrouble, null>, string> = {
  pc: 'いまは PC のしのと話せません。\nつながると、自動で続けます。',
  denied:
    'マイクを使う許可がありません。\nスマホの設定で、このアプリのマイクを許可してください。',
  'no-model':
    '日本語を聞き取る部品が、まだ入っていません。\n声をスマホの外へ出さないために使います。',
  unsupported:
    'このスマホは、声をスマホの中だけで\n文字にできません。文字で話してください。',
  busy: 'ほかのアプリがマイクを使っています。',
  failed: 'うまく聞き取れませんでした。',
  'nothing-heard': '何も聞こえませんでした。',
};

// The same conversation by voice (src/state/voice.ts): her picture, what is being said,
// and the microphone.
export function Voice() {
  const nav = useNavigate();
  const back = useBack('/');
  const phase = useVoice((s) => s.phase);
  const why = useVoice((s) => s.why);
  const caption = useVoice((s) => s.caption);
  const aloud = useVoice((s) => s.aloud);
  const canRead = useVoice((s) => s.canRead);
  const fetching = useVoice((s) => s.fetching);
  const [captions, setCaptions] = useState(true);

  useEffect(() => {
    void openVoice();
    return closeVoice;
  }, []);

  const resting = phase === 'resting' || phase === 'blocked';
  const orb: OrbState =
    phase === 'listening' || phase === 'speaking' ? phase : 'thinking';
  const told =
    phase === 'blocked' && why
      ? fetching
        ? '取り寄せています。届くと始めます。'
        : WHY[why]
      : phase === 'resting'
        ? 'マイクを押すと、また聞きます。'
        : null;

  return (
    <Screen bottom={0}>
      <TopBar
        left={
          <IconButton
            icon="captions"
            label={captions ? '字幕を消す' : '字幕を出す'}
            variant={captions ? 'plain' : 'muted'}
            onTap={() => setCaptions(!captions)}
          />
        }
        title="しの"
        subtitle={STATUS[phase]}
      />

      <view className={styles.voice}>
        <view {...probe('voice.standee')} className={styles.standee}>
          <Portrait tall probeName="voice.portrait" />
          <view
            className={styles.orbWrap}
            accessibility-element
            accessibility-label={
              phase === 'listening'
                ? '言い終わり'
                : phase === 'speaking'
                  ? '返事を止める'
                  : STATUS[phase]
            }
            accessibility-traits="button"
            bindtap={tapOrb}
          >
            <Orb size={64} state={orb} probeName="voice.orb" />
          </view>
        </view>
        {told ? (
          <view className={styles.caption}>
            <text className={styles.told}>{told}</text>
            {why === 'no-model' && !fetching ? (
              <view className={styles.fetch}>
                <Button
                  small
                  label="取り寄せる"
                  onTap={() => void fetchModel()}
                />
              </view>
            ) : null}
          </view>
        ) : caption && captions ? (
          <view {...probe('voice.caption')} className={styles.caption}>
            <text className={styles.who}>
              {caption.from === 'me' ? 'あなた' : 'しの'}
            </text>
            <text className={styles.line} text-maxline="5">
              {caption.text}
            </text>
          </view>
        ) : null}
      </view>

      <view {...probe('voice.controls')} className={styles.controls}>
        <Control
          probeName="voice.ctl0"
          icon={resting ? 'mic-off' : 'mic'}
          label={resting ? '聞く' : 'ミュート'}
          look={resting || phase === 'listening' ? 'soft' : 'off'}
          onTap={resting ? wake : rest}
        />
        <Control
          icon="keyboard"
          label="文字で"
          onTap={() => nav('/', { replace: true })}
        />
        <Control
          icon="speaker"
          label={aloud && canRead ? '読み上げ中' : '読み上げ'}
          look={!canRead ? 'off' : aloud ? 'soft' : 'muted'}
          onTap={() => setAloud(!aloud)}
        />
        <Control icon="close" label="終了" look="danger" onTap={back} />
      </view>
    </Screen>
  );
}

function Control({
  icon,
  label,
  look = 'soft',
  onTap,
  probeName,
}: {
  icon: 'mic' | 'mic-off' | 'keyboard' | 'speaker' | 'close';
  label: string;
  look?: 'soft' | 'muted' | 'off' | 'danger';
  onTap?: () => void;
  probeName?: string;
}) {
  return (
    <view {...probe(probeName)} className={styles.ctl}>
      <IconButton
        probeName={probeName ? `${probeName}.btn` : undefined}
        icon={icon}
        label={label}
        variant={look}
        size="lg"
        onTap={onTap}
      />
      <text className={styles.ctlLabel}>{label}</text>
    </view>
  );
}
