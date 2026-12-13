import { afterEach, expect, rs, test } from '@rstest/core';

import { clip } from '../native/clip';
import { type EarEvent, ear } from '../native/ear';
import { hostProps, onBack, onHostProps, onShown } from '../native/host';
import { keep } from '../native/keep';
import { type MouthEvent, mouth } from '../native/mouth';
import { pick } from '../native/pick';

const PROPS = {
  host: 'shinochan',
  hostVersion: '1.0.0',
  safeAreaTop: 24,
  safeAreaBottom: 16,
  theme: 'dark',
};
const realProps = lynx.__globalProps;

function inHost(modules: Record<string, unknown>) {
  lynx.__globalProps = { ...PROPS } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', modules);
}
const emit = (event: string, ...args: unknown[]) =>
  lynx.getJSModule('GlobalEventEmitter').emit(event, args);

afterEach(() => {
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

test('outside our host nothing is available, and nothing throws', async () => {
  expect(hostProps()).toBeNull();
  for (const m of [keep, clip, ear, mouth, pick])
    expect(m.available).toBe(false);
  expect(await keep.get('token')).toBeNull();
  expect(await keep.set('token', 'x')).toBe(false);
  await keep.remove('token');
  expect(await clip.copy('x')).toBe(false);
  expect(await ear.state()).toBe('unsupported');
  expect(await ear.askPermission()).toBe('unsupported');
  expect(await ear.download()).toBe(false);
  ear.start();
  ear.stop();
  ear.cancel();
  expect(await mouth.state()).toBe('unsupported');
  mouth.speak('1', 'x');
  mouth.stop();
  expect(await pick.pickText()).toBeNull();
  expect(await pick.pickImage()).toBeNull();
  onBack(() => true)();
});

// A host older than the bundle may lack a module.
test('a module that is missing in the host is not available', () => {
  inHost({ ShinoClip: { copy: () => true } });
  expect(clip.available).toBe(true);
  expect(keep.available).toBe(false);
});

test('keep and clip pass on what the host says', async () => {
  const kept = new Map<string, string>();
  inHost({
    ShinoKeep: {
      get: (k: string) => kept.get(k) ?? null,
      set: (k: string, v: string) => !!kept.set(k, v),
      remove: (k: string) => kept.delete(k),
    },
    ShinoClip: { copy: (text: string) => text.length > 0 },
  });
  expect(await keep.set('token', 'abc')).toBe(true);
  expect(await keep.get('token')).toBe('abc');
  await keep.remove('token');
  expect(await keep.get('token')).toBeNull();
  expect(await clip.copy('こんにちは')).toBe(true);
});

test('back: the last handler is asked first, and the host gets one answer', () => {
  const host = {
    listenBack: rs.fn(),
    answerBack: rs.fn(),
    setBars: rs.fn(),
  };
  inHost({ ShinoHost: host });
  const asked: string[] = [];
  const offScreen = onBack(() => {
    asked.push('screen');
    return false;
  });
  const offSheet = onBack(() => {
    asked.push('sheet');
    return true;
  });
  expect(host.listenBack.mock.calls).toEqual([[true]]);
  emit('shinoBack', 1);
  expect(asked).toEqual(['sheet']);
  offSheet();
  emit('shinoBack', 2);
  expect(asked).toEqual(['sheet', 'screen']);
  expect(host.answerBack.mock.calls).toEqual([
    [1, true],
    [2, false],
  ]);
  offScreen();
  expect(host.listenBack.mock.calls).toEqual([[true], [false]]);
  emit('shinoBack', 3);
  expect(host.answerBack).toHaveBeenCalledTimes(2);
});

test('the page hears when the app leaves the screen and comes back', () => {
  inHost({});
  const seen: boolean[] = [];
  const off = onShown((shown) => seen.push(shown));
  emit('shinoShown', false);
  emit('shinoShown', true);
  off();
  emit('shinoShown', false);
  expect(seen).toEqual([false, true]);
});

test('mouth gives typed events until it is turned off', () => {
  inHost({});
  const said: MouthEvent[] = [];
  const off = mouth.on((e) => said.push(e));
  emit('shinoMouth', 'start', 'm1');
  off();
  emit('shinoMouth', 'done', 'm1');
  expect(said).toEqual([{ type: 'start', id: 'm1' }]);
});

test('ear gives typed events, each with the number of its round', () => {
  const start = rs.fn();
  inHost({ ShinoEar: { start } });
  const heard: EarEvent[] = [];
  const off = ear.on((e) => heard.push(e));
  const first = ear.start();
  const second = ear.start('en-US');
  expect(second).not.toBe(first);
  expect(start.mock.calls).toEqual([
    [first, 'ja-JP'],
    [second, 'en-US'],
  ]);
  emit('shinoEar', 'end', first);
  emit('shinoEar', 'level', second, 0.5);
  emit('shinoEar', 'partial', second, 'ただ');
  emit('shinoEar', 'final', second, 'ただいま');
  emit('shinoEar', 'error', second, 'nothing-heard');
  emit('shinoEar', 'end', second);
  off();
  emit('shinoEar', 'end', second);
  expect(heard).toEqual([
    { type: 'end', round: first },
    { type: 'level', round: second, value: 0.5 },
    { type: 'partial', round: second, text: 'ただ' },
    { type: 'final', round: second, text: 'ただいま' },
    { type: 'error', round: second, code: 'nothing-heard' },
    { type: 'end', round: second },
  ]);
});

test("keep takes the host's '' for nothing", async () => {
  inHost({ ShinoKeep: { get: () => '' } });
  expect(await keep.get('token')).toBeNull();
});

test('keep says when the host could not keep a value', async () => {
  inHost({ ShinoKeep: { set: () => false } });
  expect(await keep.set('token', 'x')).toBe(false);
});

test('pick: a file, none, and a refused one', async () => {
  const answers: [string | null, string | null, string | null][] = [
    ['memo.txt', '', null],
    [null, null, null],
    [null, null, 'too-big'],
  ];
  inHost({
    ShinoPick: {
      pickText: (done: (...a: (string | null)[]) => void) =>
        done(...(answers.shift() ?? [])),
    },
  });
  const refused = rs.fn();
  expect(await pick.pickText(refused)).toEqual({ name: 'memo.txt', text: '' });
  expect(await pick.pickText(refused)).toBeNull();
  expect(refused).not.toHaveBeenCalled();
  expect(await pick.pickText(refused)).toBeNull();
  expect(refused).toHaveBeenCalledWith('too-big');
});

test('a change of the host props is passed on', () => {
  inHost({});
  const seen: string[] = [];
  const off = onHostProps((p) => seen.push(p.theme));
  lynx.__globalProps = { ...PROPS, theme: 'light' } as typeof realProps;
  emit('onGlobalPropsChanged', lynx.__globalProps);
  off();
  emit('onGlobalPropsChanged', lynx.__globalProps);
  expect(seen).toEqual(['light']);
});

test('a picked picture, a refused one, and none', async () => {
  const image = { name: 'cat.heic', width: 1280, height: 960, base64: '/9j/' };
  const answers = [
    [image, null],
    [null, 'unreadable'],
    [null, null],
  ];
  inHost({
    ShinoPick: {
      pickImage: (done: (...a: unknown[]) => void) =>
        done(...(answers.shift() ?? [])),
    },
  });
  const refused = rs.fn();
  expect(await pick.pickImage(refused)).toEqual({
    ...image,
    mime: 'image/jpeg',
  });
  expect(await pick.pickImage(refused)).toBeNull();
  expect(refused.mock.calls).toEqual([['unreadable']]);
  expect(await pick.pickImage(refused)).toBeNull();
  expect(refused).toHaveBeenCalledTimes(1);
});
