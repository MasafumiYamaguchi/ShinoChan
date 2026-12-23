import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { canHeader, openDoor } from '../door/client';
import { resetApps } from '../state/apps';
import { resetChat } from '../state/chat';
import { resetLink, useLink } from '../state/link';
import { resetNotices } from '../state/notices';
import {
  logLine,
  newestFirst,
  resetSelf,
  rowSub,
  sectionOf,
  sendReply,
  typeReply,
  useSelf,
} from '../state/self';
import { resetSurfaces } from '../state/surfaces';
import { useUi } from '../state/ui';

// Her errands (「しのの用事」): the list, one errand, its presses and reply, the switch, and
// the line under her name.

rs.mock('../ui/Icon', () => ({ Icon: () => null }));

const AT = '2026-12-20T13:00:00.000Z';
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `用事${id}`,
  state: 'open',
  doing: false,
  stopped: false,
  updatedAt: AT,
  results: 0,
  unread: false,
  ...over,
});
const SELF = { enabled: true, limitUsd: 30 };
const THREADS = [
  row('a', { doing: true }),
  row('b', { state: 'waiting' }),
  row('c', { stopped: true }),
  row('d', { state: 'done', results: 1, unread: true }),
  row('e', { state: 'dropped' }),
];
const DETAIL = {
  ...row('a', { doing: true }),
  want: '',
  from: [{ at: AT, text: '星がきれいだよね' }],
  log: [
    { at: AT, label: '用事を開始', summary: '', outcome: 'started' },
    {
      at: '2026-12-20T13:01:00.000Z',
      label: '検索',
      summary: '天気 週間（タイムアウト）',
      outcome: 'error',
    },
  ],
  results: [{ title: '今週の見ごろ', kind: 'text', text: '木曜です。' }],
};

let asked: string[];
let bodies: unknown[];
let routes: Record<string, [number, unknown]>;
const realFetch = lynx.fetch;

beforeEach(async () => {
  asked = [];
  bodies = [];
  routes = {
    'GET /v1/state': [200, { state: 'ready' }],
    'GET /v1/threads': [200, { self: SELF, threads: THREADS }],
    'GET /v1/threads/a': [200, DETAIL],
  };
  lynx.fetch = (async (
    url: string,
    init: { method: string; body?: string },
  ) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    asked.push(`${init.method} ${path}`);
    if (init.body && path !== '/v1/pair') bodies.push(JSON.parse(init.body));
    const [code, body] =
      path === '/v1/pair'
        ? [200, { token: 'x', deviceId: 'd' }]
        : (routes[`${init.method} ${path}`] ?? [404, { error: 'no_route' }]);
    return { status: code, text: async () => JSON.stringify(body) };
  }) as unknown as typeof lynx.fetch;
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
  useLink.getState().closeWelcome();
});

afterEach(() => {
  resetChat();
  resetLink();
  resetApps();
  resetSurfaces();
  resetNotices();
  resetSelf();
  useUi.setState({ sheet: null, drawer: false, said: null });
  lynx.fetch = realFetch;
});

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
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
const screen = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

test('can self=1; doing comes with the state, and only a well-formed one', async () => {
  expect(canHeader({ ui: 'shino-1', self: 1 })).toBe('ui=shino-1;self=1');
  const state = async (doing: unknown) => {
    const door = openDoor(
      async () => ({
        status: 200,
        text: async () => JSON.stringify({ state: 'ready', doing }),
      }),
      'http://pc',
      't',
    );
    const answer = await door.state();
    return typeof answer === 'string' ? null : answer.doing;
  };
  expect(await state({ id: 'a', title: '星', since: AT })).toEqual({
    id: 'a',
    title: '星',
    since: Date.parse(AT),
  });
  expect(await state({ id: '../x', title: '星', since: AT })).toBeUndefined();
  expect(await state(undefined)).toBeUndefined();
});

test('the list: the groups, their second lines, the unread one; dropped is not shown', async () => {
  const { getByText, queryByText } = screen('/self');
  await settle();
  for (const word of ['進行中', 'これから', '停止中', '終わったもの'])
    expect(getByText(word)).toBeInTheDocument();
  expect(getByText('返事待ち')).toBeInTheDocument();
  expect(getByText('手動で停止')).toBeInTheDocument();
  expect(labelled('用事d、未読')).toBeTruthy();
  expect(queryByText('用事e')).not.toBeInTheDocument();
});

test('a paused day or month is said under the switch; an empty list; an older PC', async () => {
  routes['GET /v1/threads'] = [
    200,
    { self: { ...SELF, paused: 'month' }, threads: [] },
  ];
  const first = screen('/self');
  await settle();
  expect(
    first.getByText('今月の上限（$30.00）に達しました'),
  ).toBeInTheDocument();
  expect(first.getByText('用事はありません')).toBeInTheDocument();
  first.unmount();
  resetSelf();
  delete routes['GET /v1/threads'];
  const older = screen('/self');
  await settle();
  expect(
    older.getByText('PC 側で用事の機能が無効です（HTTP 404 no_route）'),
  ).toBeInTheDocument();
});

test('one errand: results, what started it, the log newest first with the cause', async () => {
  const { getByText } = screen('/self/a');
  await settle();
  expect(getByText('今週の見ごろ')).toBeInTheDocument();
  expect(getByText('星がきれいだよね')).toBeInTheDocument();
  expect(
    getByText('検索: 天気 週間 — 失敗（タイムアウト）'),
  ).toBeInTheDocument();
  expect(labelled('止める')).toBeTruthy();
});

test('止める sends the action; 409 is said with its code', async () => {
  const { getByText } = screen('/self/a');
  await settle();
  routes['POST /v1/threads/a'] = [409, { error: 'state' }];
  await tap('止める');
  expect(bodies).toContainEqual({ action: 'stop' });
  expect(
    getByText('この状態では操作できません（HTTP 409 state）'),
  ).toBeInTheDocument();
  routes['POST /v1/threads/a'] = [200, row('a', { stopped: true })];
  routes['GET /v1/threads/a'] = [
    200,
    { ...DETAIL, ...row('a', { stopped: true }), results: [] },
  ];
  await tap('止める');
  expect(labelled('再開')).toBeTruthy();
});

test('削除 asks once, then drops', async () => {
  const { getByText } = screen('/self/a');
  await settle();
  routes['POST /v1/threads/a'] = [200, row('a', { state: 'dropped' })];
  await tap('削除');
  expect(getByText('この用事を削除しますか？')).toBeInTheDocument();
  expect(bodies).toEqual([]);
});

test('a reply is kept on failure and cleared on 200', async () => {
  screen('/self/a');
  await settle();
  typeReply('a', 'オリオン座も');
  routes['POST /v1/threads/a'] = [500, {}];
  await act(() => sendReply('a'));
  expect(useSelf.getState().drafts['a']?.text).toBe('オリオン座も');
  expect(useSelf.getState().says['a']).toContain('HTTP 500');
  routes['POST /v1/threads/a'] = [200, row('a')];
  await act(() => sendReply('a'));
  expect(bodies).toContainEqual({ action: 'reply', text: 'オリオン座も' });
  expect(useSelf.getState().drafts['a']?.text).toBe('');
});

test('the switch posts and follows the answer', async () => {
  screen('/self');
  await settle();
  routes['POST /v1/self'] = [200, { enabled: false }];
  routes['GET /v1/threads'] = [
    200,
    { self: { ...SELF, enabled: false }, threads: [] },
  ];
  await tap('自分から動く');
  expect(bodies).toEqual([{ enabled: false }]);
  expect(useSelf.getState().self?.enabled).toBe(false);
});

test('the line under her name opens the errand; only while she is just online', async () => {
  const { getByText, queryByText } = screen('/');
  await settle();
  const doing = { id: 'a', title: '星', since: Date.parse(AT) };
  await act(async () => useLink.setState({ doing }));
  expect(getByText('星を進めています')).toBeInTheDocument();
  await act(async () => useLink.setState({ presence: { state: 'busy' } }));
  expect(queryByText('星を進めています')).not.toBeInTheDocument();
  await act(async () => useLink.setState({ presence: { state: 'ready' } }));
  await tap('星を進めています');
  expect(asked).toContain('GET /v1/threads/a');
});

test('the menu has しのの用事', async () => {
  screen('/');
  await settle();
  await act(async () => useUi.getState().setDrawer(true));
  await settle();
  await tap('しのの用事');
  expect(asked).toContain('GET /v1/threads');
});

test('words: sections, sub lines, log lines and their order', () => {
  const now = new Date(2026, 11, 24, 12, 0).getTime();
  const t = {
    ...row('x'),
    nextAt: new Date(2026, 11, 24, 21, 0).getTime(),
    waitFor: '',
    updatedAt: new Date(2026, 11, 23, 23, 10).getTime(),
    state: 'open' as const,
  };
  expect(rowSub(t, 0, now)).toBe('次は 今日 21:00');
  expect(rowSub({ ...t, state: 'done', results: 1 }, 0, now)).toBe(
    '昨日 23:10・成果 1',
  );
  expect(rowSub({ ...t, doing: true }, now - 6 * 60_000, now)).toBe(
    '6 分前から',
  );
  expect(sectionOf({ state: 'dropped', doing: false, stopped: false })).toBe(
    null,
  );
  const l = (at: number, label: string) => ({
    at,
    label,
    summary: '',
    outcome: 'ok' as const,
  });
  // Listed oldest first, two in one minute.
  expect(
    newestFirst([l(1, '開始'), l(1, '検索'), l(2, '完了')]).map((x) => x.label),
  ).toEqual(['完了', '検索', '開始']);
  expect(logLine({ ...l(0, '検索'), summary: '星', outcome: 'denied' })).toBe(
    '検索: 星 — 拒否',
  );
});
