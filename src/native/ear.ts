import { hasModule, listen, nativeModule } from './host.js';

// 'ready'        start() will listen
// 'ask'          the microphone has not been allowed yet: askPermission() shows the dialog
// 'denied'       refused for good: only the phone's settings can change it
// 'no-model'     this phone can, but the Japanese model is not on it: download()
// 'unsupported'  no recognition on the device itself. There is no other way: voice is
//                never sent off the phone.
export type EarState = 'ready' | 'no-model' | 'unsupported' | 'denied' | 'ask';

export type EarError =
  | 'nothing-heard'
  | 'no-model'
  | 'denied'
  | 'busy'
  | 'unsupported'
  | 'failed';

export type EarEvent =
  // The words so far: each one replaces the one before.
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  | { type: 'error'; code: EarError }
  // How loud, 0 to 1, at most 10 a second.
  | { type: 'level'; value: number }
  // The microphone is off again. Always the last one, whatever came before it.
  | { type: 'end' };

type EarModule = {
  state(callback: (state: EarState) => void): void;
  askPermission(callback: (state: EarState) => void): void;
  download(callback: (asked: boolean) => void): void;
  start(locale: string): void;
  stop(): void;
  cancel(): void;
};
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
  start(locale = 'ja-JP') {
    earModule()?.start(locale);
  },
  // Enough said: 'final' comes next (or 'error' when nothing was heard), then 'end'.
  stop() {
    earModule()?.stop();
  },
  // Throws away what was heard: only 'end' comes.
  cancel() {
    earModule()?.cancel();
  },
  on(listener: (event: EarEvent) => void): () => void {
    return listen('shinoEar', (type, value) => {
      switch (type) {
        case 'partial':
        case 'final':
          return listener({ type, text: String(value) });
        case 'level':
          return listener({ type, value: Number(value) });
        case 'error':
          return listener({ type, code: value as EarError });
        case 'end':
          return listener({ type });
      }
    });
  },
};
