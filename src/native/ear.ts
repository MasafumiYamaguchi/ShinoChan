import { hasModule, listen, nativeModule } from './host.js';

// 'ready'        start() will listen
// 'ask'          the microphone has not been allowed yet: askPermission() shows the dialog
// 'denied'       refused for good: only the phone's settings can change it
// 'no-model'     this phone can, but the Japanese model is not on it: download()
// 'unsupported'  no recognition on the device itself. There is no other way: voice is
//                never sent off the phone.
// 'unknown'      the phone did not say in time whether it has the model. Not a no: ask again.
export type EarState =
  | 'ready'
  | 'no-model'
  | 'unsupported'
  | 'denied'
  | 'ask'
  | 'unknown';

// The host's codes (Ear.kt, errorCode): SpeechRecognizer's errors, 'timeout' (the recognizer
// did not answer in 5 s), 'background' (asked for after the app was left), 'error-<n>' any
// other SpeechRecognizer error by its number.
export type EarError =
  | 'nothing-heard'
  | 'no-speech'
  | 'no-model'
  | 'denied'
  | 'busy'
  | 'too-many'
  | 'unsupported'
  | 'timeout'
  | 'background'
  | 'failed'
  | `error-${number}`;

type Happening =
  // The words so far: each one replaces the one before. A round can end without a 'final'
  // (an error, cancel(), the app was left): what the box shows is then the last 'partial',
  // and it is the page that keeps or drops it.
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  | { type: 'error'; code: EarError }
  // How loud, 0 to 1, at most 10 a second.
  | { type: 'level'; value: number }
  // The microphone is off again. Always the last one, whatever came before it.
  | { type: 'end' };

// One round is from start() to its 'end'. `round` is what that start() gave back: an event
// that was on its way when a new round began still has the old number.
export type EarEvent = Happening & { round: number };

type EarModule = {
  state(callback: (state: EarState) => void): void;
  askPermission(callback: (state: EarState) => void): void;
  download(callback: (asked: boolean) => void): void;
  start(round: number, locale: string): void;
  stop(): void;
  cancel(): void;
};
let rounds = 0;
const earModule = () => nativeModule<EarModule>('ShinoEar');

// Dictation, on the device only.
export const ear = {
  get available() {
    return hasModule('ShinoEar');
  },
  state(): Promise<EarState> {
    const m = earModule();
    return m
      ? new Promise((resolve) => m.state(resolve))
      : Promise.resolve('unsupported');
  },
  // The state after the dialog was answered.
  askPermission(): Promise<EarState> {
    const m = earModule();
    return m
      ? new Promise((resolve) => m.askPermission(resolve))
      : Promise.resolve('unsupported');
  },
  // Asks the phone to fetch the Japanese model. true: it was asked to, not that it is
  // done; state() turns 'ready' once it is.
  download(): Promise<boolean> {
    const m = earModule();
    return m
      ? new Promise((resolve) => m.download(resolve))
      : Promise.resolve(false);
  },
  // Gives back the number of the round. A round that runs already ends first.
  start(locale = 'ja-JP'): number {
    const round = ++rounds;
    earModule()?.start(round, locale);
    return round;
  },
  // Enough said: 'final' comes next (or 'error' when nothing was heard), then 'end'.
  stop() {
    earModule()?.stop();
  },
  // Off at once: only 'end' comes.
  cancel() {
    earModule()?.cancel();
  },
  on(listener: (event: EarEvent) => void): () => void {
    return listen('shinoEar', (type, of, value) => {
      const round = Number(of);
      switch (type) {
        case 'partial':
        case 'final':
          return listener({ type, round, text: String(value) });
        case 'level':
          return listener({ type, round, value: Number(value) });
        case 'error':
          return listener({ type, round, code: value as EarError });
        case 'end':
          return listener({ type, round });
      }
    });
  },
};
