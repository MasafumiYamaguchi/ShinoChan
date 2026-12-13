import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';

import { resetChat, useChat } from '../state/chat';
import { resetLink, restoreLink, useLink } from '../state/link';
import {
  closeVoice,
  openVoice,
  resetVoice,
  rest,
  tapOrb,
  useVoice,
  wake,
} from '../state/voice';

// Voice and what is kept, in our own host app: its modules are played by the test, the
// conversation's end is set by hand.

const calls: string[] = [];
const kept = new Map<string, string>();
let earState = 'ready';
let mouthState = 'ready';
const realProps = lynx.__globalProps;
const realFetch = lynx.fetch;
const emit = (event: string, ...args: unknown[]) =>
  lynx.getJSModule('GlobalEventEmitter').emit(event, args);
const settle = () => rs.advanceTimersByTimeAsync(0);

beforeEach(() => {
  rs.useFakeTimers();
  calls.length = 0;
  kept.clear();
  earState = 'ready';
  mouthState = 'ready';
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '1',
    safeAreaTop: 24,
    safeAreaBottom: 24,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', {
    ShinoKeep: {
      get: (k: string) => kept.get(k) ?? null,
      set: (k: string, v: string) => !!kept.set(k, v),
      remove: (k: string) => kept.delete(k),
    },
    ShinoEar: {
      state: (f: (s: string) => void) => f(earState),
      askPermission: (f: (s: string) => void) => {
        calls.push('ask');
        f(earState === 'ask' ? 'denied' : earState);
      },
      download: (f: (asked: boolean) => void) => f(true),
      start: () => calls.push('listen'),
      stop: () => calls.push('enough'),
      cancel: () => calls.push('deaf'),
    },
    ShinoMouth: {
      state: (f: (s: string) => void) => f(mouthState),
      speak: (id: string, text: string) => calls.push(`say ${id} ${text}`),
      stop: () => calls.push('hush'),
    },
  });
  resetChat();
  resetLink();
  resetVoice();
  useLink.setState({ status: 'linked', presence: { state: 'ready' } });
  // Nothing is sent anywhere here: the request never ends.
  lynx.fetch = (() => new Promise(() => {})) as unknown as typeof lynx.fetch;
  calls.length = 0;
});
afterEach(() => {
  resetVoice();
  resetChat();
  resetLink();
  lynx.__globalProps = realProps;
  lynx.fetch = realFetch;
  rs.unstubAllGlobals();
  rs.useRealTimers();
});

const said = () => calls.filter((c) => c.startsWith('say'));
const phase = () => useVoice.getState().phase;
const answering = (full: string) =>
  useChat.setState({
    phase: 'answering',
    streaming: { id: 's', turnId: 't', full, text: full, thinking: false },
  });

test('one round: heard, sent, read aloud sentence by sentence, and my turn again', async () => {
  await openVoice();
  expect(phase()).toBe('listening');
  expect(calls.at(-1)).toBe('listen');
  emit('shinoEar', 'partial', 'ただい');
  expect(useVoice.getState().caption).toEqual({ from: 'me', text: 'ただい' });
  emit('shinoEar', 'final', 'ただいま');
  emit('shinoEar', 'end');
  expect(phase()).toBe('thinking');
  expect(useChat.getState().messages).toMatchObject([
    { role: 'me', text: 'ただいま' },
  ]);

  answering('おかえりなさい。');
  answering('おかえりなさい。寒かったですね。');
  expect(phase()).toBe('speaking');
  expect(said().map((c) => c.split(' ')[2])).toEqual([
    'おかえりなさい。',
    '寒かったですね。',
  ]);
  const ids = said().map((c) => c.split(' ')[1]);
  useChat.setState({ phase: 'idle', streaming: null });
  // Her words are all there, the reading is not over: the microphone stays off.
  expect(phase()).toBe('speaking');
  emit('shinoMouth', 'done', ids[0]);
  expect(phase()).toBe('speaking');
  emit('shinoMouth', 'done', ids[1]);
  expect(phase()).toBe('listening');
  expect(calls.filter((c) => c === 'listen')).toHaveLength(2);
});

test('nothing heard three times: the microphone rests until it is pressed', async () => {
  await openVoice();
  for (let i = 0; i < 3; i++) {
    expect(phase()).toBe('listening');
    emit('shinoEar', 'error', 'nothing-heard');
    emit('shinoEar', 'end');
  }
  expect(phase()).toBe('resting');
  wake();
  expect(phase()).toBe('listening');
  rest();
  expect(phase()).toBe('resting');
  expect(calls.at(-1)).toBe('deaf');
});

test('the orb stops her, and it is my turn once the reply has ended', async () => {
  await openVoice();
  emit('shinoEar', 'final', 'ねえ');
  emit('shinoEar', 'end');
  answering('はい。');
  tapOrb();
  expect(calls).toContain('hush');
  answering('はい。続きです。');
  expect(said()).toHaveLength(1);
  useChat.setState({ phase: 'idle', streaming: null });
  expect(phase()).toBe('listening');
});

test('why it cannot: the microphone, the phone, or the PC', async () => {
  earState = 'ask';
  await openVoice();
  expect(calls).toContain('ask');
  expect(useVoice.getState()).toMatchObject({
    phase: 'blocked',
    why: 'denied',
  });
  earState = 'unsupported';
  await openVoice();
  expect(useVoice.getState().why).toBe('unsupported');
  earState = 'ready';
  useLink.setState({ presence: { state: 'unreachable' } });
  await openVoice();
  expect(useVoice.getState().why).toBe('pc');
  // By itself, once she is back.
  useLink.setState({ presence: { state: 'ready' } });
  expect(phase()).toBe('listening');
});

test('without a Japanese voice her words are only shown', async () => {
  mouthState = 'no-voice';
  await openVoice();
  emit('shinoEar', 'final', 'ねえ');
  emit('shinoEar', 'end');
  answering('はい。');
  expect(said()).toEqual([]);
  useChat.setState({ phase: 'idle', streaming: null });
  expect(phase()).toBe('listening');
});

test('after leaving, nothing that still comes starts the microphone', async () => {
  await openVoice();
  closeVoice();
  calls.length = 0;
  emit('shinoEar', 'final', 'ねえ');
  emit('shinoEar', 'end');
  await settle();
  expect(calls).toEqual([]);
  expect(useChat.getState().messages).toEqual([]);
});

test('the link is kept on the phone, read at the next start, and dropped when the PC removes it', async () => {
  let status = 200;
  lynx.fetch = (async (url: string) => ({
    status: url.endsWith('/pair') ? 200 : status,
    text: async () =>
      JSON.stringify(
        url.endsWith('/pair')
          ? { token: 'tok', deviceId: 'd' }
          : { state: 'ready' },
      ),
  })) as unknown as typeof lynx.fetch;
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
  expect(JSON.parse(kept.get('door') ?? '')).toEqual({
    place: 'my-pc.example.ts.net',
    token: 'tok',
  });
  resetLink();
  useLink.setState({ status: 'opening' });
  await restoreLink();
  expect(useLink.getState()).toMatchObject({
    status: 'linked',
    place: 'my-pc.example.ts.net',
    welcome: false,
  });
  status = 401;
  resetLink();
  useLink.setState({ status: 'opening' });
  await restoreLink();
  await settle();
  expect(useLink.getState().status).toBe('removed');
  expect(kept.has('door')).toBe(false);
  // Nothing kept: connect first.
  useLink.setState({ status: 'opening' });
  await restoreLink();
  expect(useLink.getState().status).toBe('none');
});
