import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';

import { resetChat, useChat, write } from '../state/chat';
import {
  endDictation,
  finishDictation,
  startDictation,
  typed,
  useDictation,
} from '../state/dictation';
import { resetLink, restoreLink, useLink } from '../state/link';
import { useUi } from '../state/ui';

// What only our own host app has: writing by voice, and the link that is kept. Its
// modules are played by the test.

const calls: string[] = [];
const kept = new Map<string, string>();
let canKeep = true;
let earState = 'ready';
let round = 0;
const realProps = lynx.__globalProps;
const realFetch = lynx.fetch;
const emit = (type: string, ...args: unknown[]) =>
  lynx.getJSModule('GlobalEventEmitter').emit('shinoEar', [type, ...args]);
const draft = () => useChat.getState().draft;

beforeEach(() => {
  calls.length = 0;
  kept.clear();
  canKeep = true;
  earState = 'ready';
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
      set: (k: string, v: string) => canKeep && !!kept.set(k, v),
      remove: (k: string) => kept.delete(k),
    },
    ShinoEar: {
      state: (f: (s: string) => void) => f(earState),
      askPermission: (f: (s: string) => void) => f('denied'),
      download: (f: (asked: boolean) => void) => f(true),
      start: (r: number) => {
        round = r;
        calls.push('start');
      },
      stop: () => calls.push('stop'),
      cancel: () => calls.push('cancel'),
    },
  });
  resetChat();
  resetLink();
});
afterEach(() => {
  endDictation();
  resetChat();
  resetLink();
  lynx.__globalProps = realProps;
  lynx.fetch = realFetch;
  rs.unstubAllGlobals();
});

test('what is said is written behind what was typed, and nothing is sent', async () => {
  useChat.getState().type('ねえ、');
  await startDictation();
  expect(calls).toEqual(['start']);
  emit('partial', round, 'きょう');
  expect(draft()).toBe('ねえ、きょう');
  // The box tells of it: not typing.
  typed('ねえ、きょう');
  emit('partial', round, '今日は寒い');
  // An older one of ours, late.
  typed('ねえ、きょう');
  expect(draft()).toBe('ねえ、今日は寒い');
  finishDictation();
  emit('final', round, '今日は寒いね');
  emit('end', round);
  expect(draft()).toBe('ねえ、今日は寒いね');
  expect(useDictation.getState().on).toBe(false);
  expect(useChat.getState().messages).toEqual([]);
});

test('typing takes over, and what is still heard is let go', async () => {
  await startDictation();
  emit('partial', round, 'ただいま');
  typed('ただいま！');
  expect(calls).toEqual(['start', 'cancel']);
  emit('final', round, 'ただいま帰りました');
  expect(draft()).toBe('ただいま！');
  expect(useDictation.getState().on).toBe(false);
});

test('words taken away by hand are gone, also when an earlier guess was the same', async () => {
  await startDictation();
  emit('partial', round, '送って');
  emit('partial', round, '送ってね');
  typed('送って');
  expect(draft()).toBe('送ってね');
  typed('送ってね');
  typed('送って');
  expect(draft()).toBe('送って');
  expect(useDictation.getState().on).toBe(false);
});

test('words given back while she listens stay', async () => {
  await startDictation();
  emit('partial', round, 'えっと');
  write('大事な長い文\nえっと');
  emit('partial', round, 'えっとね');
  expect(draft()).toBe('大事な長い文\nえっと');
  expect(calls).toEqual(['start', 'cancel']);
});

test('why the microphone does not come on', async () => {
  earState = 'ask';
  await startDictation();
  expect(useUi.getState().said).toContain('RECORD_AUDIO');
  earState = 'no-model';
  await startDictation();
  expect(useUi.getState().said).toContain('ダウンロード中');
  earState = 'unknown';
  await startDictation();
  expect(useUi.getState().said).toContain('対応状況を確認できません');
  expect(calls).toEqual([]);
  expect(useDictation.getState().on).toBe(false);
});

test('the link is kept on the phone, read at the next start, and dropped when the PC removes it', async () => {
  let status = 200;
  lynx.fetch = (async (url: string) => ({
    status: url.endsWith('/pair') ? 200 : status,
    text: async () =>
      JSON.stringify(
        url.endsWith('/pair')
          ? { token: 'tok', deviceId: 'd' }
          : status === 401
            ? { error: 'unauthorized' }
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
  await new Promise((r) => setTimeout(r, 20));
  expect(useLink.getState().status).toBe('removed');
  expect(kept.has('door')).toBe(false);
  // Nothing kept: connect first.
  useLink.setState({ status: 'opening' });
  await restoreLink();
  expect(useLink.getState().status).toBe('none');
});

test('a phone that cannot keep the link says so', async () => {
  lynx.fetch = (async () => ({
    status: 200,
    text: async () => JSON.stringify({ token: 'tok', state: 'ready' }),
  })) as unknown as typeof lynx.fetch;
  canKeep = false;
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
  expect(useLink.getState()).toMatchObject({ status: 'linked', unkept: true });
});
