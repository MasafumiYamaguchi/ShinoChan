import * as actualSheet from '@lynx-js/lynx-ui-sheet' with {
  rstest: 'importActual',
};
import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { canHeader, type Notice, openDoor } from '../door/client';
import { isLong, type Line, linesOf, waitingHold } from '../screens/room/lines';
import type { Item } from '../screens/talk/Thread';
import { type Mine, useChat } from '../state/chat';
import { type HoldEntry, resetHold, UNSUPPORTED, useHold } from '../state/hold';
import {
  checkNow,
  currentDoor,
  forgetLink,
  phoneCan,
  resetLink,
  useLink,
} from '../state/link';
import { useNotices } from '../state/notices';
import { useSurfaces } from '../state/surfaces';
import { useUi } from '../state/ui';
import { useTheme } from '../theme/store';

// Her room (「部屋を見る」): the can, the state, the two ways in and the screen with the
// conversation over it. The picture is the host's element (desktop/__tests__/room.test.mjs
// for the desktop's reading of it).

rs.mock('../ui/Icon', () => ({ Icon: () => null }));
// The drawer's own motion ends after a test is over, on a thread the tests do not have:
// here it is there or not.
rs.mock('@lynx-js/lynx-ui-sheet', () => {
  const Pass = ({ children }: { children?: unknown }) => children ?? null;
  return {
    ...actualSheet,
    SheetRoot: ({ show, children }: { show: boolean; children?: unknown }) =>
      show ? children : null,
    SheetView: Pass,
    SheetContent: Pass,
    SheetBackdrop: () => null,
    SheetHandle: () => null,
  };
});

const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;
let room: unknown;
let doing: unknown;
let presence: string;

const withHost = (module: boolean) => {
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.9.0',
    safeAreaTop: 8,
    safeAreaBottom: 0,
    theme: 'dark',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', module ? { ShinoRoom: {} } : {});
};

beforeEach(() => {
  useTheme.setState({ theme: 'dark' });
  room = { working: false };
  doing = undefined;
  presence = 'ready';
  lynx.fetch = (async (url: string) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const [code, body] =
      path === '/v1/pair'
        ? [200, { token: 'x', deviceId: 'd' }]
        : path === '/v1/state'
          ? [200, { state: presence, room, doing }]
          : [404, { error: 'no_route' }];
    return { status: code, text: async () => JSON.stringify(body) };
  }) as unknown as typeof lynx.fetch;
});

afterEach(() => {
  resetLink();
  useChat.setState(useChat.getInitialState(), true);
  useNotices.setState(useNotices.getInitialState(), true);
  useSurfaces.setState(useSurfaces.getInitialState(), true);
  resetHold();
  useTheme.setState(useTheme.getInitialState(), true);
  useUi.setState(useUi.getInitialState(), true);
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const linked = async () => {
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
  useLink.getState().closeWelcome();
  await settle();
};
const again = async () => {
  checkNow();
  await settle();
};
const labelled = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);
const tap = async (label: string) => {
  const el = labelled(label);
  expect(el).toBeTruthy();
  await act(async () => {
    fireEvent.tap(el as Element);
  });
  await settle();
};
const screen = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>,
  );

test('can room=1 only where the host has the module', () => {
  withHost(false);
  expect(phoneCan()).toEqual({ ui: 'shino-1', self: 1 });
  withHost(true);
  expect(phoneCan()).toEqual({ ui: 'shino-1', self: 1, room: 1 });
  expect(canHeader(phoneCan())).toBe('ui=shino-1;self=1;room=1');
});

test('the state: only {working: boolean} is a room', async () => {
  const state = async (value: unknown) => {
    const door = openDoor(
      async () => ({
        status: 200,
        text: async () => JSON.stringify({ state: 'ready', room: value }),
      }),
      'http://pc',
      't',
    );
    const answer = await door.state();
    return typeof answer === 'string' ? null : answer.room;
  };
  expect(await state({ working: true })).toEqual({ working: true });
  expect(await state({ working: false, more: 1 })).toEqual({ working: false });
  for (const bad of [undefined, null, true, {}, { working: 'yes' }, []])
    expect(await state(bad)).toBeUndefined();

  withHost(true);
  await linked();
  expect(useLink.getState().room).toEqual({ working: false });
  room = undefined;
  await again();
  expect(useLink.getState().room).toBeNull();
});

// Sent from the element or the page's own views to the page.
const say = async (el: Element | null, name: string, detail: unknown) => {
  expect(el).toBeTruthy();
  await act(async () => {
    el?.dispatchEvent(new CustomEvent(`bindEvent:${name}`, { detail }));
  });
  await settle();
};
const element = () => document.querySelector('shino-room');
const picture = (state: string, words = '') =>
  say(element(), 'state', { state, words });
const size = (width: number, height = 600) =>
  say(element()?.parentElement ?? null, 'layoutchange', { width, height });
const keyboard = async (status: 'on' | 'off') => {
  await act(async () => {
    lynx
      .getJSModule('GlobalEventEmitter')
      .emit('keyboardstatuschanged', [status, status === 'on' ? 300 : 0]);
  });
  await settle();
};

const mine = (id: string, text: string, more: Partial<Mine> = {}): Mine => ({
  id,
  role: 'me',
  text,
  photo: null,
  at: Date.now(),
  turnId: `t-${id}`,
  read: true,
  note: null,
  ...more,
});
const hers = (id: string, text: string) => ({
  id,
  role: 'shino' as const,
  text,
  at: Date.now(),
  turnId: `t-${id}`,
  stopped: false,
});
const talked = async (messages: ReturnType<typeof hers | typeof mine>[]) => {
  await act(async () => useChat.setState({ messages }));
  await settle();
};

const enter = async () => {
  withHost(true);
  await linked();
  const made = screen();
  await act(async () => useUi.getState().setDrawer(true));
  await settle();
  await tap('しのの部屋');
  return made;
};

test('the menu has the row while the PC offers the room', async () => {
  await enter();
  expect(element()).toBeTruthy();
  expect(useUi.getState().drawer).toBe(false);
  await tap('戻る');
  expect(element()).toBeNull();

  room = null;
  await again();
  await act(async () => useUi.getState().setDrawer(true));
  await settle();
  expect(labelled('しのの部屋')).toBeNull();
});

test('work there is said under her name, and an errand comes first', async () => {
  withHost(true);
  room = { working: true };
  await linked();
  const { queryByText } = screen();
  await settle();
  await tap('部屋で作業中');
  expect(element()).toBeTruthy();
  await tap('戻る');

  doing = { id: 'a', title: '星', since: '2026-12-20T13:00:00.000Z' };
  await again();
  expect(queryByText('星を進めています')).toBeInTheDocument();
  expect(queryByText('部屋で作業中')).not.toBeInTheDocument();

  doing = undefined;
  room = { working: false };
  await again();
  expect(queryByText('部屋で作業中')).not.toBeInTheDocument();
  expect(queryByText('オンライン')).toBeInTheDocument();
});

test('no room any more, or no link: back to the conversation', async () => {
  await enter();
  room = undefined;
  await again();
  expect(element()).toBeNull();

  room = { working: false };
  await again();
  await act(async () => useUi.getState().setDrawer(true));
  await settle();
  await tap('しのの部屋');
  await act(async () => forgetLink(currentDoor()));
  await settle();
  expect(element()).toBeNull();
  expect(useLink.getState().room).toBeNull();
});

test('the element: where the picture stands, its words and 再試行', async () => {
  const { queryByText } = await enter();
  expect(element()?.getAttribute('align')).toBe('top');
  expect(element()?.getAttribute('attempt')).toBe('0');
  await size(900);
  expect(element()?.getAttribute('align')).toBe('center');
  await size(360);
  expect(element()?.getAttribute('align')).toBe('top');

  expect(queryByText('接続中…')).toBeInTheDocument();
  await picture('live');
  expect(queryByText('接続中…')).not.toBeInTheDocument();
  await picture('again');
  expect(queryByText('接続中…')).toBeInTheDocument();
  await picture('failed', '部屋につながりません（room_unreachable）');
  expect(
    queryByText('部屋につながりません（room_unreachable）'),
  ).toBeInTheDocument();
  // She can still be talked to.
  expect(document.querySelector('#composer')).toBeTruthy();
  await tap('再試行');
  expect(element()?.getAttribute('attempt')).toBe('1');
  expect(queryByText('接続中…')).toBeInTheDocument();
});

test('the conversation is put away and out again, and stays as it was left', async () => {
  const { queryByText } = await enter();
  await talked([hers('a', 'おかえりなさい。')]);
  expect(queryByText('おかえりなさい。')).toBeInTheDocument();
  await tap('会話を非表示');
  expect(queryByText('おかえりなさい。')).not.toBeInTheDocument();
  expect(document.querySelector('#composer')).toBeNull();
  await tap('戻る');
  await act(async () => useUi.getState().setDrawer(true));
  await settle();
  await tap('しのの部屋');
  expect(document.querySelector('#composer')).toBeNull();
  await tap('会話を表示');
  expect(document.querySelectorAll('#composer')).toHaveLength(1);
});

test('six lines over the picture, two while the keyboard is up', async () => {
  const { queryByText } = await enter();
  await talked([1, 2, 3, 4, 5, 6, 7].map((n) => hers(`h${n}`, `話${n}`)));
  expect(queryByText('話1')).not.toBeInTheDocument();
  for (const n of [2, 7]) expect(queryByText(`話${n}`)).toBeInTheDocument();
  await keyboard('on');
  expect(queryByText('話5')).not.toBeInTheDocument();
  for (const n of [6, 7]) expect(queryByText(`話${n}`)).toBeInTheDocument();
  await keyboard('off');
  expect(queryByText('話2')).toBeInTheDocument();
});

test('a long text is cut, opened and closed; a short one is not', async () => {
  const { queryByText } = await enter();
  const long = 'あ'.repeat(80);
  await talked([hers('a', 'はい。'), hers('b', long)]);
  expect(queryByText(long)?.getAttribute('text-maxline')).toBe('3');
  expect(queryByText('はい。')?.getAttribute('text-maxline')).toBe('-1');
  expect(
    document.querySelectorAll('[accessibility-label="もっと見る"]'),
  ).toHaveLength(1);
  await tap('もっと見る');
  expect(queryByText(long)?.getAttribute('text-maxline')).toBe('-1');
  await tap('閉じる');
  expect(queryByText(long)?.getAttribute('text-maxline')).toBe('3');
});

test('she thinks, or the turn waits its place, where her reply will be', async () => {
  const { queryByText } = await enter();
  const streaming = {
    id: 's',
    turnId: 't',
    full: '',
    text: '',
    thinking: true,
    queued: null,
  };
  await act(async () => useChat.setState({ streaming, phase: 'answering' }));
  await settle();
  expect(labelled('考えています')).toBeTruthy();
  expect(labelled('停止')).toBeTruthy();
  await act(async () =>
    useChat.setState({
      streaming: { ...streaming, thinking: false, queued: 2 },
    }),
  );
  await settle();
  expect(queryByText('順番待ち（2 番目）')).toBeInTheDocument();
});

test('a bigger thing is one short line, and goes to the conversation', async () => {
  await enter();
  await talked([mine('a', '', { photo: { data: null, width: 1, height: 1 } })]);
  await tap('写真');
  expect(element()).toBeNull();
});

const held = (id: string, more: Partial<HoldEntry> = {}): HoldEntry => ({
  id,
  kind: 'room_start',
  title: '作業部屋で始めます',
  lines: ['プロジェクト: hello'],
  hash: 'x',
  expires: Date.now() + 60_000,
  phase: 'ready',
  says: null,
  stale: false,
  ...more,
});

// As the PC names one.
const HOLD = `${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}`;

test('what waits for a yes stands over the box with its buttons, then says what came of it', async () => {
  const { queryByText } = await enter();
  await talked([hers('a', '始めますね。')]);
  await tap('会話を非表示');
  await act(async () => {
    useHold.setState({ entries: { [HOLD]: held(HOLD) } });
    useSurfaces.setState({
      holds: [{ id: 'hold-h1', turnId: 't-a', anchor: 'a', holdId: HOLD }],
    });
  });
  await settle();
  // Put away, the conversation comes out for it.
  expect(queryByText('作業部屋で始めます')).toBeInTheDocument();
  expect(queryByText('プロジェクト: hello')).toBeInTheDocument();
  expect(labelled('承認')).toBeTruthy();
  expect(labelled('やめる')).toBeTruthy();
  // Pressed too soon (a second press for the card before it): nothing.
  await tap('承認');
  expect(useHold.getState().entries[HOLD]?.says).toBeNull();
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 750)));
  await tap('承認');
  // Here is no host to ask; the card says so and can be pressed again.
  expect(useHold.getState().entries[HOLD]?.says).toBe(UNSUPPORTED);
  expect(labelled('承認')).toBeTruthy();
  // And can be put away again.
  await tap('会話を非表示');
  expect(labelled('承認')).toBeNull();
  await tap('会話を表示');

  await act(async () =>
    useHold.setState({
      entries: { [HOLD]: held(HOLD, { phase: 'done', says: '始めました。' }) },
    }),
  );
  await settle();
  expect(labelled('承認')).toBeNull();
  expect(queryByText('始めました。')).toBeInTheDocument();
});

test('one that waits is a card, of the newest; the others are one line each', () => {
  const items: Item[] = [
    { id: 'a', role: 'hold', holdIds: ['h1'] },
    { id: 'b', role: 'hold', holdIds: ['h2', 'h3'] },
    { id: 'c', role: 'hold', holdIds: ['h4'] },
  ];
  const holds = {
    h1: held('h1'),
    h2: held('h2'),
    h3: held('h3', { phase: 'declined', says: 'やめました。' }),
    h4: held('h4', { expires: 1 }),
  };
  expect(waitingHold(items, holds)).toBe('h2');
  const text = (l: Line) => (l.kind === 'arriving' ? '' : l.text);
  expect(linesOf(items, () => '', holds, 9).map(text)).toEqual([
    '承認待ち',
    'やめました。',
  ]);
  holds.h2 = held('h2', { phase: 'done', says: '始めました。' });
  expect(waitingHold(items, holds)).toBe('h1');
  expect(linesOf(items, () => '', holds, 9).map(text)).toEqual([
    '始めました。',
    'やめました。',
  ]);
});

test('the lines: words, and short ones for the rest', () => {
  const notice = (kind: Notice['kind'], text: string | null) =>
    ({
      id: `n-${kind}`,
      role: 'notice',
      at: 0,
      notice: { kind, text } as Notice,
    }) satisfies Item;
  const items: Item[] = [
    { id: 'd', role: 'date', at: 0 },
    mine('a', '見て', { photo: { data: null, width: 1, height: 1 } }),
    mine('b', '送って', { note: 'failed', cause: 'turn' }),
    { ...hers('c', 'はい。'), stopped: true },
    { id: 'ui', role: 'surface', surfaceId: 's' },
    { id: 'card', role: 'app', cardId: 'k' },
    { id: 'u', role: 'undo', undoId: 'u' },
    { id: 'h', role: 'hold', holdIds: ['h'] },
    { id: 'j', role: 'jobs', ids: ['j'] },
    { id: 'y', role: 'cost', noticeId: 'y', stop: {} as never },
    notice('reminder', '薬の時間です'),
    notice('reply', '見えました。'),
    { id: 's', role: 'streaming' },
  ];
  const said = (l: Line) =>
    `${l.who} ${l.kind}${l.kind === 'arriving' ? '' : ` ${l.text}`}`;
  expect(
    linesOf(items, () => '家計簿', { h: held('h') }, 99).map(said),
  ).toEqual([
    'me short 写真',
    'me words 見て',
    'me words 送って',
    'me short 応答の生成に失敗しました（done: failed）',
    'shino words はい。',
    'shino short 停止しました',
    'shino short 画面',
    'shino short 家計簿',
    'shino short 取り消し',
    'shino short 仕事',
    'shino short 費用',
    'shino short リマインダー：薬の時間です',
    'shino words 見えました。',
    'shino arriving',
  ]);
  expect(linesOf(items, () => undefined, {}, 2).map(said)).toEqual([
    'shino words 見えました。',
    'shino arriving',
  ]);
});

test('long: more than three lines, a half-width character counting half', () => {
  expect(isLong('あ'.repeat(54), 18)).toBe(false);
  expect(isLong('あ'.repeat(55), 18)).toBe(true);
  expect(isLong('a'.repeat(108), 18)).toBe(false);
  expect(isLong('a'.repeat(109), 18)).toBe(true);
  expect(isLong('ｱ'.repeat(108), 18)).toBe(false);
  expect(isLong('一\n二\n三', 18)).toBe(false);
  expect(isLong('一\n二\n三\n四', 18)).toBe(true);
  expect(isLong('一\n\n\n四', 18)).toBe(true);
});
