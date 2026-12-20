import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import {
  canHeader,
  type Fetch,
  openDoor,
  readCostAnswer,
} from '../door/client';
import { costHost } from '../native/cost';
import { CostCardView } from '../screens/talk/CostCard';
import { Thread } from '../screens/talk/Thread';
import { resetApps } from '../state/apps';
import { resetBook } from '../state/book';
import { resetChat } from '../state/chat';
import {
  loadCost,
  newRequestId,
  pressCost,
  resetCost,
  SCREEN,
  UNSUPPORTED,
  useCost,
} from '../state/cost';
import { phoneCan, resetLink, useLink } from '../state/link';
import { resetNotices, useNotices } from '../state/notices';
import { useUi } from '../state/ui';
import { dateLabel } from '../state/words';
import fixture from './fixtures/cost-v1.json';

// R4 on the phone: the wire's samples (the PC's 20-phone.md §10), the press that only the host
// sets the confirm mark for, and the cost screen.

rs.mock('../ui/Icon', () => ({ Icon: () => null }));

const BASE = 'https://my-pc.example.ts.net';
type Asked = { url: string; method: string; headers: Record<string, string> };

function answering(...answers: [number, unknown][]) {
  const asked: Asked[] = [];
  const fetch: Fetch = async (url, init) => {
    asked.push({ url, method: init.method, headers: init.headers });
    const [status, body] = answers.shift() ?? [500, {}];
    return { status, text: async () => JSON.stringify(body) };
  };
  return { fetch, asked };
}

const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;
let pressed: string[];
let pressAnswers: [number, unknown][];
let routes: Record<string, [number, unknown]>;

beforeEach(async () => {
  pressed = [];
  pressAnswers = [];
  routes = {
    'GET /v1/state': [200, { state: 'ready' }],
    'GET /v1/usage/detail': [200, fixture.detail.response],
    'GET /v1/usage': [
      200,
      {
        month: '2026-12',
        app: { used: 312.4, limit: 1000 },
        credit: { used: 18.8, limit: 95 },
      },
    ],
  };
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.8.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', {
    ShinoCost: {
      press: (id: string, done: (code: number, body: string) => void) => {
        pressed.push(id);
        const [code, body] = pressAnswers.shift() ?? fixture.press.raised;
        done(code as number, JSON.stringify(body));
      },
    },
  });
  lynx.fetch = (async (url: string, init: { method: string }) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const [code, body] =
      path === '/v1/pair'
        ? [200, { token: 'x', deviceId: 'd' }]
        : (routes[`${init.method} ${path}`] ?? [404, { error: 'no_route' }]);
    return { status: code, text: async () => JSON.stringify(body) };
  }) as unknown as typeof lynx.fetch;
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
});

afterEach(() => {
  resetChat();
  resetLink();
  resetApps();
  resetBook();
  resetCost();
  resetNotices();
  useUi.setState({ sheet: null, drawer: false, said: null });
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

test('cost=1 is said in the header, and only where the host has the module', () => {
  expect(canHeader({ ui: 'shino-1', cost: 1 })).toBe(fixture.can);
  expect(canHeader({ ui: 'shino-1' })).toBe('ui=shino-1');
  expect(costHost.available).toBe(true);
  expect(phoneCan().cost).toBe(1);
  rs.stubGlobal('NativeModules', {});
  expect(costHost.available).toBe(false);
  expect(phoneCan().cost).toBeUndefined();
});

test('the detail is read as the PC wrote it; an older PC gives none', async () => {
  const { fetch, asked } = answering([200, fixture.detail.response]);
  const got = await openDoor(fetch, BASE, 't').costDetail();
  expect(asked[0]?.url).toBe(`${BASE}/v1/usage/detail`);
  expect(asked[0]?.method).toBe('GET');
  expect(got).toMatchObject({
    day: '2026-12-20',
    usd: { today: 1.52, limit: 95, remaining: 73.6, roomEstimate: true },
    yen: { month: 310.25, limit: 1000 },
    runaway: { unattended: 0.62, line: 5, stopped: false },
  });
  if (typeof got === 'string') throw new Error(got);
  expect(got.usd.bars).toHaveLength(30);
  expect(got.usd.byKind.map((k) => k.kind)).toEqual([
    'owner',
    'plan',
    'watch',
    'room',
  ]);
  expect(got.usd.byKind[3]?.estimate).toBe(true);
  expect(got.usd.byName[0]).toMatchObject({ kind: 'watch', name: '請求書' });
  const door = (...a: [number, unknown][]) =>
    openDoor(answering(...a).fetch, BASE, 't');
  expect(await door([404, { error: 'no_route' }]).costDetail()).toBe('none');
  expect(await door([404, {}]).costDetail()).toBe('none');
  expect(await door([401, { error: 'unauthorized' }]).costDetail()).toBe(
    'removed',
  );
  expect(await door([503, { error: 'starting' }]).costDetail()).toBe(
    'starting',
  );
  // A 200 that is not the contract's shape is not taken.
  expect(await door([200, { v: 1 }]).costDetail()).toBe('lost');
});

test('the notice carries costStop only as the PC wrote it', async () => {
  const bad = {
    ...fixture.notice.costStop,
    action: { id: 'other', label: 'x' },
  };
  const { fetch } = answering([
    200,
    {
      notices: [
        fixture.notice,
        {
          ...fixture.notice,
          id: fixture.notice.id.replace('5a', '6b'),
          costStop: bad,
        },
        {
          ...fixture.notice,
          id: fixture.notice.id.replace('5a', '7c'),
          costStop: undefined,
        },
      ],
      before: null,
      unseen: 3,
    },
  ]);
  const page = await openDoor(fetch, BASE, 't').notices();
  if (typeof page === 'string') throw new Error(page);
  expect(page.notices.map((n) => n.costStop)).toEqual([
    { day: '2026-12-20', unattended: 5.12, line: 5, label: '今日は続ける' },
    null,
    null,
  ]);
});

test('what the press came to, by its cause', () => {
  const p = fixture.press;
  const read = ([code, body]: [number, unknown]) =>
    readCostAnswer(code, JSON.stringify(body));
  expect(read(p.raised as [number, unknown])).toMatchObject({
    kind: 'raised',
    code: 200,
    runaway: { line: 10, stopped: false },
  });
  expect(read(p.not_stopped as [number, unknown])).toMatchObject({
    kind: 'not_stopped',
    code: 409,
    runaway: { line: 5 },
  });
  expect(read(p.failed as [number, unknown])).toEqual({
    kind: 'failed',
    code: 500,
  });
  expect(read(p.none as [number, unknown])).toEqual({
    kind: 'none',
    code: 404,
  });
  expect(read(p.starting as [number, unknown])).toEqual({
    kind: 'starting',
    code: 503,
  });
  expect(read(p.bad_request as [number, unknown])).toEqual({
    kind: 'refused',
    code: 400,
    error: 'bad_request',
  });
  expect(readCostAnswer(401, '{"error":"unauthorized"}')).toEqual({
    kind: 'removed',
  });
  // No answer, a page of a tunnel, a status the route does not give, a 200 not in shape.
  expect(readCostAnswer(499, 'java.net.SocketTimeoutException')).toEqual({
    kind: 'lost',
  });
  expect(readCostAnswer(502, '<html>')).toEqual({ kind: 'lost' });
  expect(readCostAnswer(200, '{"status":"raised"}')).toEqual({ kind: 'lost' });
});

test('a request id is a v4 UUID, a new one each time', () => {
  const a = newRequestId();
  expect(a).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(newRequestId()).not.toBe(a);
});

test('a press keeps its request id while it did not work, and is new for the next press', async () => {
  pressAnswers = [
    fixture.press.failed as [number, unknown],
    [499, 'java.net.SocketTimeoutException'] as [number, unknown],
    fixture.press.raised as [number, unknown],
    fixture.press.raised as [number, unknown],
  ];
  await pressCost(SCREEN);
  expect(useCost.getState().entries[SCREEN]).toMatchObject({
    phase: 'ready',
    says: 'PC が台帳に書けませんでした（HTTP 500 failed）',
  });
  await pressCost(SCREEN);
  expect(useCost.getState().entries[SCREEN]?.phase).toBe('ready');
  expect(useCost.getState().entries[SCREEN]?.says).toContain('通信エラー');
  await pressCost(SCREEN);
  expect(useCost.getState().entries[SCREEN]).toMatchObject({
    phase: 'done',
    says: '今日の線を $10.00 にしました',
    requestId: null,
  });
  expect(pressed).toHaveLength(3);
  expect(new Set(pressed).size).toBe(1);
  // The screen's button, once more (stopped again): a request id of its own.
  await pressCost(SCREEN);
  expect(pressed).toHaveLength(4);
  expect(pressed[3]).not.toBe(pressed[0]);
});

test('409 says it is not stopped any more, and a notice is not pressed twice', async () => {
  pressAnswers = [fixture.press.not_stopped as [number, unknown]];
  await pressCost('n1');
  expect(useCost.getState().entries.n1).toMatchObject({
    phase: 'closed',
    says: 'もう止まっていません（HTTP 409 not_stopped）',
  });
  await pressCost('n1');
  expect(pressed).toHaveLength(1);
});

test('without the module nothing is asked and it says so', async () => {
  rs.stubGlobal('NativeModules', {});
  await pressCost('n2');
  expect(useCost.getState().entries.n2).toMatchObject({
    phase: 'ready',
    says: UNSUPPORTED,
  });
});

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);
const screen = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

test('the cost screen: two budgets, the kinds, the room as an estimate, the runaway line', async () => {
  const { getByText, queryByText } = screen('/cost');
  await settle();
  // The dollars and the yen are blocks of their own, never added.
  expect(getByText('ドル')).toBeInTheDocument();
  expect(getByText('円')).toBeInTheDocument();
  expect(getByText('$1.52')).toBeInTheDocument();
  expect(getByText('$21.40 / $95.00')).toBeInTheDocument();
  expect(getByText('$73.60')).toBeInTheDocument();
  expect(getByText('¥690')).toBeInTheDocument();
  expect(getByText('本人')).toBeInTheDocument();
  expect(getByText('$0.90・6回')).toBeInTheDocument();
  expect(getByText('前の席')).toBeInTheDocument();
  expect(getByText('作業部屋（見込み）')).toBeInTheDocument();
  expect(getByText('請求書')).toBeInTheDocument();
  expect(getByText('$0.62 / $5.00')).toBeInTheDocument();
  expect(getByText('動いています')).toBeInTheDocument();
  expect(queryByText('止めています')).toBeNull();
  expect(label('今日は続ける')).toBeNull();
});

test('stopped: 今日は続ける is on the screen, and its press shows the new line', async () => {
  routes['GET /v1/usage/detail'] = [
    200,
    {
      ...fixture.detail.response,
      runaway: {
        ...fixture.detail.response.runaway,
        unattended: 5.12,
        stopped: true,
      },
    },
  ];
  const { getByText } = screen('/cost');
  await settle();
  expect(getByText('止めています')).toBeInTheDocument();
  await act(async () => {
    fireEvent.tap(label('今日は続ける') as Element);
  });
  await settle();
  expect(pressed).toHaveLength(1);
  expect(getByText('今日の線を $10.00 にしました')).toBeInTheDocument();
  expect(useCost.getState().detail?.runaway).toMatchObject({
    line: 10,
    stopped: false,
  });
});

test('an older PC: the month as before', async () => {
  routes['GET /v1/usage/detail'] = [404, { error: 'no_route' }];
  const { getByText, queryByText } = screen('/cost');
  await settle();
  await settle();
  expect(getByText('¥312 / ¥1,000')).toBeInTheDocument();
  expect(getByText('$18.80 / $95.00')).toBeInTheDocument();
  expect(queryByText('ドル')).toBeNull();
  expect(useCost.getState().load).toBe('none');
});

test('settings leads to it from the month lines', async () => {
  const { getByText } = screen('/settings');
  await settle();
  await act(async () => {
    fireEvent.tap(
      getByText('会話と声').closest('[accessibility-label]') as Element,
    );
  });
  await settle();
  expect(getByText('費用')).toBeInTheDocument();
});

test("the notice's 今日は続ける presses with the notice's own request, and shows the new line", async () => {
  const t = Date.now();
  useNotices.setState({
    list: [
      {
        id: fixture.notice.id,
        kind: 'reply',
        at: t,
        text: fixture.notice.text,
        turnId: null,
        reason: 'stop',
        sub: null,
        seen: false,
        appId: null,
        job: null,
        sendId: null,
        undo: [],
        holds: [],
        costStop: {
          day: '2026-12-20',
          unattended: 5.12,
          line: 5,
          label: '今日は続ける',
        },
      },
    ],
  });
  // The thread draws its rows natively: the order is read from the keys it was given.
  const thread = render(<Thread />);
  expect(
    [
      ...(thread.container
        .querySelector('list#thread')
        ?.getAttribute('update-list-info')
        ?.matchAll(/"item-key":"([^"]+)"/g) ?? []),
    ].map((m) => m[1]),
  ).toEqual([
    `at-n-${fixture.notice.id}`,
    `n-${fixture.notice.id}`,
    `cost-${fixture.notice.id}`,
  ]);
  thread.unmount();
  pressAnswers = [fixture.press.failed as [number, unknown]];
  const { getByText } = render(
    <CostCardView
      noticeId={fixture.notice.id}
      stop={{
        day: '2026-12-20',
        unattended: 5.12,
        line: 5,
        label: '今日は続ける',
      }}
    />,
  );
  await settle();
  expect(getByText('$5.12 / $5.00')).toBeInTheDocument();
  await act(async () => {
    fireEvent.tap(label('今日は続ける') as Element);
  });
  await settle();
  expect(
    getByText('PC が台帳に書けませんでした（HTTP 500 failed）'),
  ).toBeInTheDocument();
  await act(async () => {
    fireEvent.tap(label('今日は続ける') as Element);
  });
  await settle();
  expect(pressed).toHaveLength(2);
  expect(pressed[0]).toBe(pressed[1]);
  expect(getByText('今日の線を $10.00 にしました')).toBeInTheDocument();
  expect(label('今日は続ける')).toBeNull();
});

test('loadCost keeps what it had while it asks again', async () => {
  await loadCost();
  expect(useCost.getState().load).toBe('ready');
  const pending = loadCost();
  expect(useCost.getState().load).toBe('ready');
  await pending;
  expect(useCost.getState().detail).not.toBeNull();
});

// --- No other way to the press ---------------------------------------------------------

test('the page reads the numbers only; the press is in the host alone', () => {
  const src = join(process.cwd(), 'src');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory())
        return name === '__tests__' ? [] : walk(path);
      return /\.(ts|tsx|js|mjs)$/.test(name) ? [path] : [];
    });
  for (const f of walk(src)) {
    const text = readFileSync(f, 'utf8');
    // Nothing in the page names the press's route, nor sets the mark.
    expect(text.match(/continue-today/g)).toBeNull();
    expect(text.match(/X-Shino-Surface/gi)).toBeNull();
  }
  const client = readFileSync(join(src, 'door', 'client.ts'), 'utf8');
  expect(client.match(/'\/v1\/usage\/detail'/g)?.length).toBe(1);
});
