import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { canHeader, readJobAnswer } from '../door/client';
import { StreamingMessage } from '../screens/talk/Messages';
import { Thread } from '../screens/talk/Thread';
import { resetApps } from '../state/apps';
import { resetChat, useChat } from '../state/chat';
import { resetHold } from '../state/hold';
import { resetJobs, useJobs } from '../state/jobs';
import { resetLink, useLink } from '../state/link';
import { resetNotices, useNotices } from '../state/notices';
import { resetSurfaces } from '../state/surfaces';
import { useUi } from '../state/ui';
import { resetUndo } from '../state/undo';

// The screens of J1: the list of jobs with 止める / 続ける, and 続ける under a reply notice.

rs.mock('../ui/Icon', () => ({ Icon: () => null }));

const J = (n: number) => `0b9f6a43-5d61-4c39-9a0e-0d55d4a1b0${n}0`;
const job = (n: number, over: Record<string, unknown>) => ({
  id: J(n),
  title: `仕事${n}`,
  kind: 'owner',
  state: 'done',
  steps: 3,
  usedUsd: 0.5,
  budgetUsd: 2,
  at: '2026-12-20T13:00:00.000Z',
  canStop: false,
  canContinue: false,
  ...over,
});
const LIST = {
  jobs: [
    job(1, { state: 'queued', canStop: true }),
    job(2, { state: 'running', canStop: true }),
    job(3, {
      state: 'interrupted',
      why: 'money',
      usedUsd: 1.95,
      canContinue: true,
      addUsd: 2,
    }),
    job(4, {
      state: 'interrupted',
      why: 'error',
      detail: 'HTTP 529',
      canContinue: true,
    }),
    job(5, { state: 'paused', why: 'owner', canContinue: true }),
    job(6, { state: 'failed', why: 'restart' }),
  ],
};

type Call = { id: string; what: string };
let calls: Call[];
let asked: string[];
let answers: [number, unknown][];
let routes: Record<string, [number, unknown]>;
const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;

beforeEach(async () => {
  calls = [];
  asked = [];
  answers = [];
  routes = {
    'GET /v1/state': [200, { state: 'ready' }],
    'GET /v1/jobs': [200, LIST],
  };
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.8.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', {
    ShinoJob: {
      press: (
        id: string,
        what: string,
        done: (code: number, body: string) => void,
      ) => {
        calls.push({ id, what });
        const [code, body] = answers.shift() ?? [500, {}];
        done(code, JSON.stringify(body));
      },
    },
  });
  lynx.fetch = (async (url: string, init: { method: string }) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    asked.push(`${init.method} ${path}`);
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
  resetUndo();
  resetHold();
  resetJobs();
  resetSurfaces();
  resetNotices();
  useUi.setState({ sheet: null, drawer: false, said: null });
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const labels = (text: string) =>
  document.querySelectorAll(`[accessibility-label="${text}"]`);
const tapEl = async (el: Element | null | undefined) => {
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

test('the jobs say they are taken: can jobs=1 is in the header only with the host module', () => {
  expect(canHeader({ ui: 'shino-1', jobs: 1 })).toBe('ui=shino-1;jobs=1');
  expect(canHeader({ ui: 'shino-1' })).toBe('ui=shino-1');
});

test('the list: each job with its state, 止める for the live ones, 続ける for the stopped ones', async () => {
  const { getByText, getAllByText } = screen('/jobs');
  await settle();
  expect(getByText('仕事1')).toBeInTheDocument();
  expect(getByText('順番待ち')).toBeInTheDocument();
  expect(getByText('実行中')).toBeInTheDocument();
  expect(getByText('中断・金額の上限')).toBeInTheDocument();
  expect(getByText('中断・エラー（HTTP 529）')).toBeInTheDocument();
  expect(getByText('一時停止・手動で停止')).toBeInTheDocument();
  expect(getByText('失敗・再起動')).toBeInTheDocument();
  expect(labels('止める').length).toBe(2);
  expect(labels('続ける').length).toBe(3);
  // Only the money stop says what is added.
  expect(getAllByText('続けると $2.00 加わります').length).toBe(1);
  expect(getByText('$1.95 / $2.00・3 段')).toBeInTheDocument();
  expect(asked).toContain('GET /v1/jobs');
});

test('止める: the host presses it with the job and the word; the state the PC says is shown', async () => {
  const { getByText } = screen('/jobs');
  await settle();
  answers.push([200, { state: 'paused', budgetUsd: 2 }]);
  routes['GET /v1/jobs'] = [
    200,
    { jobs: [job(1, { state: 'paused', why: 'owner', canContinue: true })] },
  ];
  await tapEl(labels('止める')[0]);
  expect(calls).toEqual([{ id: J(1), what: 'stop' }]);
  expect(getByText('一時停止・手動で停止')).toBeInTheDocument();
});

test('続ける on a money stop: pressed once, and the new budget is shown', async () => {
  screen('/jobs');
  await settle();
  answers.push([200, { state: 'queued', budgetUsd: 4 }]);
  routes['GET /v1/jobs'] = [
    200,
    {
      jobs: [
        job(3, { state: 'queued', budgetUsd: 4, usedUsd: 1.95, canStop: true }),
      ],
    },
  ];
  await tapEl(labels('続ける')[0]);
  expect(calls).toEqual([{ id: J(3), what: 'continue' }]);
  expect(useJobs.getState().list[0]).toMatchObject({
    state: 'queued',
    budgetUsd: 4,
  });
});

test('a press that did not work says the cause with the HTTP code, and the list is read again', async () => {
  const { getByText } = screen('/jobs');
  await settle();
  asked = [];
  answers.push([409, { error: 'not_stoppable', state: 'done' }]);
  await tapEl(labels('止める')[0]);
  expect(
    getByText('止められません（HTTP 409 not_stoppable、完了）'),
  ).toBeInTheDocument();
  expect(asked).toContain('GET /v1/jobs');
});

test('each cause of a press has its own words', () => {
  const body = (o: object) => JSON.stringify(o);
  expect(
    readJobAnswer(409, body({ error: 'not_resumable', state: 'paused' })),
  ).toEqual({
    kind: 'not_resumable',
    code: 409,
    state: 'paused',
  });
  expect(readJobAnswer(404, body({ error: 'no_job' }))).toEqual({
    kind: 'no_job',
    code: 404,
  });
  expect(readJobAnswer(404, body({ error: 'no_route' })).kind).toBe('none');
  expect(readJobAnswer(503, body({ error: 'starting' })).kind).toBe('starting');
  expect(readJobAnswer(400, body({ error: 'bad_request' }))).toEqual({
    kind: 'bad',
    code: 400,
    error: 'bad_request',
  });
  expect(readJobAnswer(401, body({ error: 'unauthorized' })).kind).toBe(
    'removed',
  );
  expect(readJobAnswer(499, 'SocketTimeoutException').kind).toBe('lost');
  // A 200 that is not the contract's: nobody knows.
  expect(readJobAnswer(200, body({ state: 'bogus' })).kind).toBe('lost');
});

test('a host without the module: the press says so, and asks nothing', async () => {
  rs.unstubAllGlobals();
  const { getByText } = screen('/jobs');
  await settle();
  await tapEl(labels('止める')[0]);
  expect(
    getByText('このホストは仕事の操作に対応していません'),
  ).toBeInTheDocument();
});

test('a PC without jobs: the screen says it, with the HTTP code', async () => {
  routes['GET /v1/jobs'] = [404, { error: 'no_route' }];
  const { getByText } = screen('/jobs');
  await settle();
  expect(
    getByText('PC 側で仕事の機能が無効です（HTTP 404 no_route）'),
  ).toBeInTheDocument();
});

test('under a reply notice: 続ける for the stopped jobs the PC offers it for, and only them', async () => {
  useNotices.setState({
    list: [
      {
        id: J(9),
        kind: 'reply',
        at: Date.now() - 1000,
        text: '途中で止まりました（HTTP 529）',
        turnId: null,
        reason: 'stop',
        sub: null,
        seen: true,
        appId: null,
        job: null,
        sendId: null,
        undo: [],
        costStop: null,
        holds: [],
      },
    ],
    open: null,
  });
  useJobs.setState({
    list: LIST.jobs.map((j) => ({
      ...j,
      why: (j as { why?: string }).why ?? null,
      detail: (j as { detail?: string }).detail ?? '',
      addUsd: (j as { addUsd?: number }).addUsd ?? null,
      at: Date.parse(j.at),
    })) as never,
    load: 'ready',
  });
  const { container, unmount } = render(<Thread />);
  const keys = [
    ...(container
      .querySelector('list#thread')
      ?.getAttribute('update-list-info')
      ?.matchAll(/"item-key":"([^"]+)"/g) ?? []),
  ]
    .map((m) => m[1])
    .filter((k) => !k?.startsWith('at-'));
  unmount();
  // One card, under the notice, for the three the PC offers 「続ける」 for.
  expect(keys).toEqual([`n-${J(9)}`, `jobs-${J(3)}`]);
  expect(useJobs.getState().list.filter((j) => j.canContinue).length).toBe(3);
});

test('a queued turn shows 順番待ち with its place in the chat, and nothing once it started', async () => {
  useChat.setState({
    phase: 'answering',
    streaming: {
      id: 's1',
      turnId: 't1',
      full: '',
      text: '',
      thinking: false,
      queued: 2,
    },
  });
  const { getByText, queryByText } = render(<StreamingMessage />);
  expect(getByText('順番待ち（2 番目）')).toBeInTheDocument();
  await act(async () => {
    useChat.setState((s) => ({
      streaming: s.streaming && { ...s.streaming, queued: null },
    }));
  });
  expect(queryByText('順番待ち（2 番目）')).toBeNull();
});
