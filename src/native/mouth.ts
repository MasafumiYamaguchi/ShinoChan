import { hasModule, listen, nativeModule } from './host.js';

// 'no-voice': the phone has a speech engine, but no Japanese voice on the device itself.
export type MouthState = 'ready' | 'no-voice' | 'unsupported';

export type MouthEvent = { type: 'start' | 'done' | 'error'; id: string };

type MouthModule = {
  state(callback: (state: MouthState) => void): void;
  speak(id: string, text: string): void;
  stop(): void;
};
const mouthModule = () => nativeModule<MouthModule>('ShinoMouth');

// Reading aloud with the phone's own Japanese voice, never one that needs the network.
export const mouth = {
  get available() {
    return hasModule('ShinoMouth');
  },
  state(): Promise<MouthState> {
    const m = mouthModule();
    return m
      ? new Promise((resolve) => m.state(resolve))
      : Promise.resolve('unsupported');
  },
  // Queued after what is being read. Each id gets 'start' and then 'done', or 'error'.
  speak(id: string, text: string) {
    mouthModule()?.speak(id, text);
  },
  // Silence, and the queue is dropped: no more events for what was in it.
  stop() {
    mouthModule()?.stop();
  },
  on(listener: (event: MouthEvent) => void): () => void {
    return listen('shinoMouth', (type, id) =>
      listener({ type: type as MouthEvent['type'], id: String(id) }),
    );
  },
};
