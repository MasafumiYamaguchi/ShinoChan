import { create } from 'zustand';

import { type EarError, type EarEvent, ear } from '../native/ear.js';
import { mouth } from '../native/mouth.js';
import { canTalk, sayAloud, useChat } from './chat.js';
import { checkNow, useLink } from './link.js';

// Talking by voice, on top of the same conversation: the phone itself turns my words into
// text, the text goes to her as if typed, and the phone's own voice reads her reply.
// No sound leaves the phone. The microphone is off while she speaks, so she never hears
// herself.

export type VoicePhase =
  // Finding out whether this phone can, and asking for the microphone.
  | 'opening'
  | 'listening'
  // Sent; her first words are not here yet.
  | 'thinking'
  | 'speaking'
  // The microphone rests: muted, or nothing was said for a while.
  | 'resting'
  // Cannot go on; `why` says so.
  | 'blocked';

export type VoiceTrouble = EarError | 'pc' | null;

type VoiceState = {
  phase: VoicePhase;
  why: VoiceTrouble;
  // My words as they are heard, then her words as they come.
  caption: { from: 'me' | 'shino'; text: string } | null;
  level: number;
  // Her replies are read aloud.
  aloud: boolean;
  // This phone has a Japanese voice of its own.
  canRead: boolean;
  // The Japanese model is being fetched by the phone.
  fetching: boolean;
};

const START: VoiceState = {
  phase: 'opening',
  why: null,
  caption: null,
  level: 0,
  aloud: true,
  canRead: false,
  fetching: false,
};
export const useVoice = create<VoiceState>(() => START);
const set = useVoice.setState;
const get = useVoice.getState;

// After this many rounds with nothing heard the microphone rests.
const QUIET_ROUNDS = 3;
// The phone does not tell when its model has arrived.
const MODEL_CHECK_MS = 5_000;

// What is running belongs to the visit that started it.
let visit = 0;
let stops: (() => void)[] = [];
let quiet = 0;
// How much of her reply has been given to the mouth, and which pieces are not over yet.
let given = 0;
let piece = 0;
const speaking = new Set<string>();
// The end of a round of listening decides what comes next.
let heard: string | null = null;
let trouble: EarError | null = null;

export async function openVoice() {
  closeVoice();
  const mine = ++visit;
  set({ ...START, aloud: get().aloud });
  stops = [
    ear.on(hear),
    mouth.on(spoken),
    useChat.subscribe(follow),
    useLink.subscribe(back),
  ];
  const [mouthState, earState] = await Promise.all([
    mouth.state(),
    ear.state(),
  ]);
  if (mine !== visit) return;
  set({ canRead: mouthState === 'ready' });
  const state = earState === 'ask' ? await ear.askPermission() : earState;
  if (mine !== visit) return;
  if (state === 'ready') return listen();
  block(state === 'ask' ? 'denied' : state);
}

export function closeVoice() {
  visit++;
  for (const stop of stops) stop();
  stops = [];
  speaking.clear();
  quiet = 0;
  ear.cancel();
  mouth.stop();
}

const block = (why: VoiceTrouble) => set({ phase: 'blocked', why, level: 0 });

// The PC was busy or away, and is not any more.
function back() {
  const { phase, why } = get();
  if (phase !== 'blocked' || why !== 'pc') return;
  if (canTalk(useChat.getState(), useLink.getState())) listen();
}

function listen() {
  const link = useLink.getState();
  if (!canTalk(useChat.getState(), link)) return block('pc');
  heard = null;
  trouble = null;
  set({ phase: 'listening', why: null, level: 0 });
  ear.start();
}

// Starts again after a rest or a trouble.
export function wake() {
  quiet = 0;
  checkNow();
  const { why } = get();
  if (why === 'denied' || why === 'no-model' || why === 'unsupported')
    void openVoice();
  else listen();
}

export function rest() {
  if (get().phase !== 'listening') return;
  set({ phase: 'resting', level: 0 });
  ear.cancel();
}

// The orb: what I said is over, or enough of her.
export function tapOrb() {
  const { phase } = get();
  if (phase === 'listening') ear.stop();
  else if (phase === 'speaking' || phase === 'thinking') {
    mouth.stop();
    speaking.clear();
    given = Number.POSITIVE_INFINITY;
    if (useChat.getState().phase === 'idle') listen();
    else useChat.getState().stop();
  } else if (phase === 'resting' || phase === 'blocked') wake();
}

export function setAloud(aloud: boolean) {
  set({ aloud });
  if (aloud) return;
  mouth.stop();
  speaking.clear();
  turnOver();
}

// Has the phone fetch its Japanese model, and goes on once it is there.
export async function fetchModel() {
  const mine = visit;
  if (!(await ear.download()) || mine !== visit) return;
  set({ fetching: true });
  const check = async () => {
    if (mine !== visit) return;
    if ((await ear.state()) === 'ready') {
      if (mine === visit) void openVoice();
    } else setTimeout(check, MODEL_CHECK_MS);
  };
  setTimeout(check, MODEL_CHECK_MS);
}

function hear(event: EarEvent) {
  if (get().phase !== 'listening') return;
  switch (event.type) {
    case 'partial':
      return set({ caption: { from: 'me', text: event.text } });
    case 'final':
      heard = event.text.trim();
      return;
    case 'level':
      return set({ level: event.value });
    case 'error':
      trouble = event.code;
      return;
    case 'end':
      if (heard) return tell(heard);
      if (trouble && trouble !== 'nothing-heard') return block(trouble);
      if (++quiet < QUIET_ROUNDS) return listen();
      set({ phase: 'resting', level: 0 });
  }
}

function tell(text: string) {
  quiet = 0;
  given = 0;
  set({ phase: 'thinking', caption: { from: 'me', text }, level: 0 });
  if (!sayAloud(text)) block('pc');
}

// Her reply, as it comes.
function follow(
  chat: ReturnType<typeof useChat.getState>,
  before: ReturnType<typeof useChat.getState>,
) {
  const { phase } = get();
  if (phase !== 'thinking' && phase !== 'speaking') return;
  const full = chat.streaming?.full ?? '';
  if (full.length > given) {
    const text = full.slice(given);
    given = full.length;
    set({ phase: 'speaking', caption: { from: 'shino', text: full } });
    const { aloud, canRead } = get();
    if (aloud && canRead) {
      const id = `v${++piece}`;
      speaking.add(id);
      mouth.speak(id, text);
    }
  }
  if (chat.phase === 'idle' && before.phase !== 'idle') turnOver();
}

function spoken(event: { type: string; id: string }) {
  if (event.type === 'start') return;
  speaking.delete(event.id);
  turnOver();
}

// Both her words and the reading of them are over: my turn.
function turnOver() {
  const { phase } = get();
  if (phase !== 'thinking' && phase !== 'speaking') return;
  if (speaking.size || useChat.getState().phase !== 'idle') return;
  listen();
}

// For the tests and the dev scenes.
export function resetVoice() {
  closeVoice();
  set(START, true);
}
