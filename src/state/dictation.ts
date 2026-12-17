import { create } from 'zustand';

import {
  type EarError,
  type EarEvent,
  type EarState,
  ear,
} from '../native/ear.js';
import { MAX_TEXT, useChat, write } from './chat.js';
import { tellMe } from './ui.js';

// Writing by voice: the phone itself turns what is said into words, in the message box,
// behind what was there. Nothing is sent until the send button is pressed, and no sound
// leaves the phone.

// on: from the press to the end. hearing: the phone listens (before that it is asked
// whether it can).
export const useDictation = create<{ on: boolean; hearing: boolean }>(() => ({
  on: false,
  hearing: false,
}));

const WHY: Record<
  Exclude<EarError, `error-${number}`> | Exclude<EarState, 'ready' | 'ask'>,
  string
> = {
  'nothing-heard': '音声を認識できませんでした（ERROR_NO_MATCH）',
  'no-speech': '音声が入力されませんでした（ERROR_SPEECH_TIMEOUT）',
  'no-model': '日本語の音声認識モデルが未インストールです',
  denied: 'マイクの権限がありません（RECORD_AUDIO 拒否）',
  busy: '音声認識サービスが使用中です（ERROR_RECOGNIZER_BUSY）',
  'too-many':
    '音声認識のリクエスト数が上限を超えました（ERROR_TOO_MANY_REQUESTS）',
  unsupported: 'この端末はオンデバイス音声認識に未対応です',
  timeout: '音声認識サービスの応答タイムアウト（5 秒）',
  background: 'アプリがバックグラウンドのため音声入力を開始できません',
  failed: '音声認識エラー',
  unknown: '音声認識の対応状況を確認できません（応答なしまたはエラー）',
};
const whyOf = (code: EarError | Exclude<EarState, 'ready' | 'ask'>) =>
  code.startsWith('error-')
    ? `音声認識エラー（SpeechRecognizer ${code.slice(6)}）`
    : WHY[code as keyof typeof WHY];

// The round that writes now (0: none), what was in the box before it, and what it wrote
// that the box has not said back yet.
let round = 0;
let before = '';
const written = new Set<string>();
let writing = false;
let stopListening: (() => void) | null = null;
// A press while the phone is still being asked whether it can.
let asking = 0;

export async function startDictation() {
  if (useDictation.getState().on) return;
  useDictation.setState({ on: true });
  const mine = ++asking;
  let state = await ear.state();
  if (state === 'ask') state = await ear.askPermission();
  if (mine !== asking) return;
  if (state !== 'ready') {
    endDictation();
    if (state === 'no-model' && (await ear.download()))
      return tellMe('日本語の音声認識モデルをダウンロード中です');
    return tellMe(whyOf(state === 'ask' ? 'denied' : state));
  }
  before = useChat.getState().draft;
  written.clear();
  stopListening = ear.on(hear);
  round = ear.start();
  useDictation.setState({ hearing: true });
}

// Enough said: the last words still come.
export const finishDictation = () => (round ? ear.stop() : endDictation());

// Off at once; what is in the box stays.
export function endDictation() {
  asking++;
  stopListening?.();
  stopListening = null;
  if (round) ear.cancel();
  round = 0;
  useDictation.setState({ on: false, hearing: false });
}

// Somebody else wrote the box (a message that was not taken, a file's words): what was
// there before is not any more.
useChat.subscribe((now, was) => {
  if (now.draftRev !== was.draftRev && round && !writing) endDictation();
});

// The box says what is in it. Ours coming back is not typing; anything else is, and the
// hands have it from there.
export function typed(text: string) {
  if (round) {
    if (written.has(text)) {
      // The newest is in the box: from here an older one is typing (words taken away).
      if (text === useChat.getState().draft) {
        written.clear();
        written.add(text);
      }
      return;
    }
    if (text === useChat.getState().draft) return;
    endDictation();
  }
  useChat.getState().type(text);
}

function hear(event: EarEvent) {
  if (event.round !== round) return;
  switch (event.type) {
    case 'partial':
    case 'final': {
      const text = [...(before + event.text)].slice(0, MAX_TEXT).join('');
      written.add(text);
      writing = true;
      write(text);
      writing = false;
      return;
    }
    case 'error':
      return tellMe(whyOf(event.code));
    case 'end':
      round = 0;
      return endDictation();
  }
}
