import { useEffect, useRef, useState } from '@lynx-js/react';
import type { NodesRef } from '@lynx-js/types';
import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { startPlace } from '../dev/startScene.js';
import { codeDigits, groupCode } from '../door/address.js';
import type { PairFailure } from '../door/client.js';
import { hostProps, pairByHost } from '../native/host.js';
import { useLink } from '../state/link.js';
import { pairWords } from '../state/words.js';
import { Avatar } from '../ui/Avatar.js';
import { Button } from '../ui/Button.js';
import { IconButton } from '../ui/IconButton.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import { useKeyboardHeight } from '../ui/useKeyboardHeight.js';
import { writeInput, writeInputSoon } from '../ui/writeInput.js';
import styles from './Connect.module.css';

const DEVICE_NAME = 'スマホ';
// The contract's limit.
const NAME_MAX = 40;
const CODE_LENGTH = 8;

// Makes this phone one of hers: where the PC is, and the 8 digits it shows.
// again: opened from inside the app (there is something to go back to).
export function Connect({ again = false }: { again?: boolean }) {
  const nav = useNavigate();
  const back = useBack('/');
  const connect = useLink((s) => s.connect);
  const keyboard = useKeyboardHeight();

  const [place, setPlace] = useState(
    // As one would type it: the box is narrow, and https is what a bare name means.
    () => (useLink.getState().place || startPlace()).replace(/^https:\/\//, ''),
  );
  const [name, setName] = useState(DEVICE_NAME);
  const [digits, setDigits] = useState('');
  const [focused, setFocused] = useState(false);
  const [failure, setFailure] = useState<PairFailure | null>(null);
  const [asking, setAsking] = useState(false);

  const placeInput = useRef<NodesRef>(null);
  const nameInput = useRef<NodesRef>(null);
  const codeInput = useRef<NodesRef>(null);

  useEffect(() => {
    const stop = [
      writeInputSoon(placeInput, place),
      writeInputSoon(nameInput, name),
    ];
    return () => {
      for (const s of stop) s();
    };
  }, []);
  // A host that pairs by itself: this screen only asks it to, and it shows its own.
  const hosted = hostProps()?.pairs === true;
  useEffect(() => {
    if (hosted) pairByHost();
  }, []);

  const ready =
    !asking &&
    place.trim().length > 0 &&
    name.trim().length > 0 &&
    digits.length === CODE_LENGTH;

  const submit = async () => {
    if (!ready) return;
    setAsking(true);
    setFailure(null);
    const why = await connect(place, digits, name.trim());
    // Connected: the first screen says so (Welcome), and this one may be gone already.
    if (!why) return again ? nav('/', { replace: true }) : undefined;
    setAsking(false);
    setFailure(why);
  };

  const typeCode = (value: string) => {
    const next = codeDigits(value);
    // Nothing new (our own writing below can come back as an input).
    if (next === digits) return;
    setDigits(next);
    setFailure(null);
    // Grouped as the PC shows it, but only once all are there: writing while the keys are
    // going overwrites what was typed meanwhile.
    if (next.length === CODE_LENGTH && groupCode(next) !== value)
      writeInput(codeInput, groupCode(next));
  };

  if (hosted) return <Screen>{null}</Screen>;

  return (
    <Screen bottom={keyboard > 0 ? keyboard + 8 : 34}>
      {again ? (
        <TopBar
          left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        />
      ) : null}
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        <view className={styles.head}>
          {/* The keyboard leaves about half the screen: the boxes need her place. */}
          {keyboard > 0 ? null : (
            <Avatar size={88} probeName="connect.avatar" />
          )}
          <text
            {...probe('connect.title')}
            className={`t-title ${styles.title}`}
          >
            しのに接続
          </text>
        </view>

        <view {...probe('connect.fields')} className={styles.fields}>
          <view className={styles.field}>
            <text className={styles.label}>PC のアドレス</text>
            <input
              ref={placeInput}
              className={styles.input}
              placeholder="my-pc.example.ts.net"
              maxlength={260}
              confirm-type="next"
              accessibility-label="PC のアドレス"
              bindinput={(e) => setPlace(e.detail.value)}
            />
          </view>
          <view className={styles.line} />
          <view className={styles.field}>
            <text className={styles.label}>端末名</text>
            <input
              ref={nameInput}
              className={styles.input}
              maxlength={NAME_MAX}
              confirm-type="next"
              accessibility-label="端末名"
              bindinput={(e) => setName(e.detail.value)}
            />
          </view>
        </view>

        <text className={`${styles.label} ${styles.codeLabel}`}>
          ペアリングコード
        </text>
        <view
          {...probe('connect.code')}
          className={`${styles.code} ${failure ? styles.bad : focused ? styles.focus : ''}`}
        >
          <input
            ref={codeInput}
            className={styles.codeInput}
            // Not 'number': that keypad takes no space between the fours.
            type="tel"
            placeholder="0000 0000"
            maxlength={CODE_LENGTH + 1}
            confirm-type="done"
            accessibility-label="ペアリングコード"
            bindinput={(e) => typeCode(e.detail.value)}
            bindfocus={() => setFocused(true)}
            bindblur={() => setFocused(false)}
            bindconfirm={submit}
          />
        </view>
        {failure ? (
          <text {...probe('connect.hint')} className={styles.error}>
            {pairWords(failure)}
          </text>
        ) : null}
      </scroll-view>
      <view {...probe('connect.foot')} className={styles.foot}>
        <Button label="接続" disabled={!ready} onTap={submit} />
      </view>
    </Screen>
  );
}

const UNKEPT =
  'キーストアへの保存に失敗しました。\n接続情報はアプリの終了時に消えます。';

// Right after it worked.
export function Welcome() {
  const close = useLink((s) => s.closeWelcome);
  const unkept = useLink((s) => s.unkept);
  return (
    <Screen bottom={34}>
      <view className={styles.welcome}>
        <Avatar size={88} mark="here" />
        <text className={`t-display ${styles.title}`}>接続しました</text>
        <text className={styles.lead}>
          {unkept ? UNKEPT : 'さあ、始めましょう'}
        </text>
      </view>
      <view className={styles.foot}>
        <Button label="開始" onTap={close} />
      </view>
    </Screen>
  );
}
