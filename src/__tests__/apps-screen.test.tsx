import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { apps } from '../native/apps';
import { AppCardView } from '../screens/talk/AppCard';
import { STOP_ASK } from '../state/app-words';
import { resetApps, useApps } from '../state/apps';
import { resetChat } from '../state/chat';
import { phoneCan, resetLink, useLink } from '../state/link';
import { addCard } from '../state/surfaces';
import { useUi } from '../state/ui';
import fixture from './fixtures/apps-v1.json';

// The tool box, and opening an app in the host (src/screens/Apps.tsx, src/state/apps.ts).

rs.mock('../ui/Icon', () => ({ Icon: () => null }));

let asked: { method: string; path: string }[];
let routes: Record<string, [number, unknown]>;
let opened: [string, string][];
let openAnswer: string;
const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;

beforeEach(async () => {
  asked = [];
  opened = [];
  openAnswer = 'ok';
  routes = {
    'GET /v1/state': [200, { state: 'ready', apps: { writing: true } }],
    'GET /v1/apps': [200, fixture.list.response],
    'DELETE /v1/apps/a_0q8w7e6r': [200, {}],
    'POST /v1/apps/a_k3f9x2m1/previous': [200, fixture.previous.response],
    'POST /v1/apps/jobs/j_0b0c0d0e0001/cancel': [200, {}],
    'GET /v1/apps/jobs/j_0b0c0d0e0001': [200, fixture.list.response.job],
  };
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.4.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', {
    ShinoApps: {
      can: () => true,
      open: (id: string, theme: string, done: (r: string) => void) => {
        opened.push([id, theme]);
        done(openAnswer);
      },
      confirmRemind: () => {},
      answerSend: () => {},
    },
  });
  lynx.fetch = (async (url: string, init: { method: string }) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    asked.push({ method: init.method, path });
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
  useUi.setState({ sheet: null, drawer: false, said: null });
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);
const tap = async (text: string) => {
  const el = label(text);
  expect(el).not.toBeNull();
  await act(async () => {
    fireEvent.tap(el as Element);
  });
  await settle();
};
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const screen = (path = '/apps') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

test('where the host can open apps, the PC is told so', () => {
  expect(phoneCan()).toEqual({ ui: 'shino-1', self: 1, apps: 1 });
});

test('the tool box lists the apps and the job going on; a tap opens one', async () => {
  const { getByText } = screen();
  await settle();
  expect(getByText('家計簿')).toBeInTheDocument();
  expect(getByText('出費を入れて、月の合計を見ます')).toBeInTheDocument();
  expect(getByText('漢字クイズ')).toBeInTheDocument();
  expect(getByText('「ポモドーロ」を作成中')).toBeInTheDocument();
  await tap('家計簿');
  expect(opened).toEqual([['a_k3f9x2m1', 'light']]);
  // Stopping the job: asked first (it is paid for).
  await tap('中止');
  expect(getByText(STOP_ASK)).toBeInTheDocument();
  expect(asked.some((a) => a.path.endsWith('/cancel'))).toBe(false);
  await tap('中止');
  expect(asked).toContainEqual({
    method: 'POST',
    path: '/v1/apps/jobs/j_0b0c0d0e0001/cancel',
  });
});

test('an app goes back to its version before, or goes, after asking', async () => {
  const { getByText } = screen();
  await settle();
  await tap('家計簿のこと');
  expect(getByText('版 3（前の版 2 もあります）')).toBeInTheDocument();
  // Its button is not a tap on the row: nothing was opened.
  expect(opened).toEqual([]);
  await tap('前の版に戻す');
  expect(useApps.getState().list[0]).toMatchObject({ version: 2, previous: 3 });

  await tap('漢字クイズのこと');
  await tap('削除');
  expect(getByText('この道具を削除しますか？')).toBeInTheDocument();
  // Asked first: nothing gone yet.
  expect(asked.some((a) => a.method === 'DELETE')).toBe(false);
  await tap('削除');
  expect(asked).toContainEqual({
    method: 'DELETE',
    path: '/v1/apps/a_0q8w7e6r',
  });
  expect(useApps.getState().list.map((a) => a.id)).toEqual(['a_k3f9x2m1']);
  expect(useUi.getState().sheet).toBeNull();
});

test('what the tool box says when there are none', async () => {
  routes['GET /v1/apps'] = [404, { error: 'no_memory' }];
  const { getByText } = screen();
  await settle();
  expect(
    getByText('記憶が off のため道具は使えません（HTTP 404 no_memory）'),
  ).toBeInTheDocument();
});

test('an app that cannot be opened says why', async () => {
  openAnswer = 'unknown';
  screen();
  await settle();
  await tap('家計簿');
  expect(useUi.getState().said).toBe(
    '道具が見つかりません（HTTP 404 unknown）',
  );
  expect(useApps.getState().list.map((a) => a.id)).toEqual(['a_0q8w7e6r']);
  // And without a host nothing opens.
  rs.stubGlobal('NativeModules', {});
  expect(await apps.open('a_k3f9x2m1', 'light')).toBe('unsupported');
});

test("the drawer has the tool box where the PC has apps; a card's button opens the app", async () => {
  const { getByText } = screen('/');
  await act(async () => {
    useLink.setState({ apps: { writing: false } });
    useUi.getState().setDrawer(true);
  });
  expect(getByText('道具箱')).toBeInTheDocument();
});

test('a card says how the job goes, and opens what was made', async () => {
  addCard({
    id: 'app-t1-2',
    turnId: 't1',
    anchor: 'her0',
    op: 'new',
    name: 'ポモドーロ',
    appId: null,
    job: 'j_0b0c0d0e0001',
  });
  addCard({
    id: 'app-t1-3',
    turnId: 't1',
    anchor: 'her0',
    op: 'open',
    name: '家計簿',
    appId: 'a_k3f9x2m1',
    job: null,
  });
  const writing = render(<AppCardView id="app-t1-2" />);
  expect(writing.getByText('「ポモドーロ」を作成中')).toBeInTheDocument();
  await tap('中止');
  await tap('続ける');
  expect(asked.some((a) => a.path.endsWith('/cancel'))).toBe(false);
  await tap('中止');
  expect(writing.getByText(STOP_ASK)).toBeInTheDocument();
  await tap('中止');
  expect(asked).toContainEqual({
    method: 'POST',
    path: '/v1/apps/jobs/j_0b0c0d0e0001/cancel',
  });
  await act(async () => {
    useApps.setState({
      jobs: {
        j_0b0c0d0e0001: {
          ...fixture.jobs.done,
          op: 'new',
          state: 'done',
          why: null,
          at: 0,
        },
      },
    });
  });
  expect(writing.getByText('「ポモドーロ」を作成しました')).toBeInTheDocument();
  await tap('開く');
  expect(opened).toEqual([['a_p0m0d0r0', 'light']]);
  writing.unmount();
  render(<AppCardView id="app-t1-3" />);
  await tap('開く');
  expect(opened[opened.length - 1]).toEqual(['a_k3f9x2m1', 'light']);
});

test('opening: shown on its row, given up from there or by leaving; a late one is dropped', async () => {
  let answer: ((r: string) => void) | null = null;
  let cancelled = 0;
  rs.stubGlobal('NativeModules', {
    ShinoApps: {
      can: () => true,
      open: (_id: string, _theme: string, done: (r: string) => void) => {
        answer = done;
      },
      cancelOpen: () => {
        cancelled++;
      },
      confirmRemind: () => {},
      answerSend: () => {},
    },
  });
  const { getByText, unmount } = screen();
  await settle();
  await tap('家計簿');
  expect(getByText('読み込み中…')).toBeInTheDocument();
  await tap('キャンセル');
  expect(cancelled).toBe(1);
  expect(useApps.getState().opening).toBeNull();
  // The host says so; nothing is told.
  await act(async () => answer?.('cancelled'));
  expect(useUi.getState().said).toBeNull();
  // A tap on the row a moment later (not the same tap) opens it again.
  await act(() => new Promise<void>((r) => setTimeout(r, 450)));
  await tap('家計簿');
  unmount();
  expect(cancelled).toBe(2);
  // Late, after the user left: not told either.
  await act(async () => answer?.('lost'));
  expect(useUi.getState().said).toBeNull();
});

test('given up, then opened again: the first answer coming late leaves the second opening', async () => {
  const answers: ((r: string) => void)[] = [];
  rs.stubGlobal('NativeModules', {
    ShinoApps: {
      can: () => true,
      open: (_id: string, _theme: string, done: (r: string) => void) => {
        answers.push(done);
      },
      cancelOpen: () => {},
      confirmRemind: () => {},
      answerSend: () => {},
    },
  });
  const { getByText, unmount } = screen();
  await settle();
  await tap('家計簿');
  await tap('キャンセル');
  await act(() => new Promise<void>((r) => setTimeout(r, 450)));
  await tap('家計簿');
  expect(answers).toHaveLength(2);
  await act(async () => answers[0]?.('cancelled'));
  expect(useApps.getState().opening).toBe('a_k3f9x2m1');
  expect(getByText('読み込み中…')).toBeInTheDocument();
  await act(async () => answers[1]?.('ok'));
  expect(useApps.getState().opening).toBeNull();
  unmount();
});

test('a card whose job the PC can no longer tell of says so', async () => {
  addCard({
    id: 'app-t2-1',
    turnId: 't2',
    anchor: 'her0',
    op: 'new',
    name: '時計',
    appId: null,
    job: 'j_gone',
  });
  await act(async () => {
    useApps.setState({ jobs: { j_gone: 'off' } });
  });
  const { getByText } = render(<AppCardView id="app-t2-1" />);
  expect(getByText('状態不明（PC 側で道具機能が無効）')).toBeInTheDocument();
});
