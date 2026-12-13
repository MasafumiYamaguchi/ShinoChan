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

const WHY: Record<EarError | Exclude<EarState, 'ready' | 'ask'>, string> = {
  'nothing-heard': '聞き取れませんでした',
  'no-model': '日本語の聞き取りが、このスマホにまだ入っていません',
  denied: 'マイクが使えません。スマホの設定で許してください',
  busy: 'ほかのアプリがマイクを使っています',
  unsupported: 'このスマホでは、声で入力できません',
  failed: '聞き取りが止まりました。もう一度押してください',
  unknown: 'スマホの聞き取りが支度中です。もう一度押してください',
};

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
      return tellMe(
        '日本語の聞き取りを取り込んでいます。少し待って、もう一度押してください',
      );
    return tellMe(WHY[state === 'ask' ? 'denied' : state]);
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
      return tellMe(WHY[event.code]);
    case 'end':
      round = 0;
      return endDictation();
  }
}
