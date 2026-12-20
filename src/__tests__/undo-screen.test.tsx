import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { Thread } from '../screens/talk/Thread';
import { UndoCardView } from '../screens/talk/UndoCard';
import { resetApps } from '../state/apps';
import { resetChat, useChat } from '../state/chat';
import { resetLink, useLink } from '../state/link';
import { resetNotices, useNotices } from '../state/notices';
import { addUndoCard } from '../state/surfaces';
import { resetTrash } from '../state/trash';
import { useUi } from '../state/ui';
import { offerUndos, resetUndo, useUndo } from '../state/undo';
import apps from './fixtures/apps-v1.json';
import fixture from './fixtures/undo-v1.json';

// The screens of R3: the list of what can be taken back, and the tool box's trash.

rs.mock('../ui/Icon', () => ({ Icon: () => null }));

const ID = fixture.event.id;
let asked: { method: string; path: string }[];
let routes: Record<string, [number, unknown]>;
let pressed: string[];
let pressAnswer: [number, unknown];
const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;

beforeEach(async () => {
  asked = [];
  pressed = [];
  pressAnswer = fixture.press.done as [number, unknown];
  routes = {
    'GET /v1/state': [200, { state: 'ready', apps: { writing: false } }],
    'GET /v1/undos?limit=50': [200, { ...fixture.list.response, before: null }],
    'GET /v1/apps/trash': [200, fixture.trash.list],
    'POST /v1/apps/trash/restore': [200, fixture.trash.restore.response],
    'GET /v1/apps': [200, apps.list.response],
    'DELETE /v1/apps/a_0q8w7e6r': [200, {}],
  };
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.8.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', {
    ShinoUndo: {
      press: (id: string, done: (code: number, body: string) => void) => {
        pressed.push(id);
        done(pressAnswer[0], JSON.stringify(pressAnswer[1]));
      },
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
  resetUndo();
  resetTrash();
  resetNotices();
  useUi.setState({ sheet: null, drawer: false, said: null });
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const tap = async (text: string) => {
  const el = label(text);
  expect(el).not.toBeNull();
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

test("the list shows each record with the word its label ends in; a press shows the PC's line", async () => {
  const { getByText, queryByText } = screen('/undos');
  await settle();
  expect(getByText('リマインド2件を戻す')).toBeInTheDocument();
  expect(getByText('リマインドの登録を取り消す')).toBeInTheDocument();
  expect(label('戻す')).not.toBeNull();
  expect(label('取り消す')).not.toBeNull();
  await tap('取り消す');
  expect(pressed).toEqual([ID]);
  expect(getByText('取り消しました: 時刻の頼みの登録')).toBeInTheDocument();
  expect(queryByText('リマインドの登録を取り消す')).toBeNull();
  // Done: nothing to press for it any more; the other still is.
  expect(label('取り消す')).toBeNull();
  expect(label('戻す')).not.toBeNull();
  // The page asked the PC for the list only.
  expect(asked.filter((a) => a.path.includes('undos'))).toEqual([
    { method: 'GET', path: '/v1/undos?limit=50' },
  ]);
});

test('a failed press says its cause on the record, and can be pressed again', async () => {
  pressAnswer = fixture.press.failed as [number, unknown];
  const { getByText } = screen('/undos');
  await settle();
  await tap('取り消す');
  expect(
    getByText('今は取り消せませんでした（あとでもう一度）（HTTP 502 failed）'),
  ).toBeInTheDocument();
  expect(label('取り消す')).not.toBeNull();
  pressAnswer = fixture.press.done as [number, unknown];
  await tap('取り消す');
  expect(pressed).toEqual([ID, ID]);
  expect(useUndo.getState().entries[ID]?.phase).toBe('done');
});

test('a record whose time is over shows nothing to press', async () => {
  routes['GET /v1/undos?limit=50'] = [
    200,
    {
      undos: [
        {
          id: ID,
          label: 'リマインド2件を戻す',
          expires: '2020-01-01T00:00:00.000Z',
          at: '2019-12-25T00:00:00.000Z',
        },
      ],
      before: null,
    },
  ];
  const { getByText } = screen('/undos');
  await settle();
  expect(getByText('リマインド2件を戻す')).toBeInTheDocument();
  expect(label('戻す')).toBeNull();
});

test('the list says when there is none', async () => {
  routes['GET /v1/undos?limit=50'] = [200, { undos: [], before: null }];
  const { getByText } = screen('/undos');
  await settle();
  expect(getByText('取り消せることはありません')).toBeInTheDocument();
});

test('the settings reach the list', async () => {
  screen('/settings');
  await settle();
  await tap('取り消せること');
  await settle();
  expect(asked).toContainEqual({ method: 'GET', path: '/v1/undos?limit=50' });
});

test('the trash lists what was deleted; 戻す puts one back, すべて戻す all', async () => {
  const { getByText } = screen('/apps/trash');
  await settle();
  expect(getByText('家計簿')).toBeInTheDocument();
  await tap('戻す');
  expect(asked).toContainEqual({
    method: 'POST',
    path: '/v1/apps/trash/restore',
  });
  expect(getByText('ごみ箱は空です')).toBeInTheDocument();
});

test('the tool box reaches its trash; deleting says the trash, not that it cannot be undone', async () => {
  const { getByText, queryByText } = screen('/apps');
  await settle();
  await tap('漢字クイズのこと');
  await tap('削除');
  expect(getByText('この道具を削除しますか？')).toBeInTheDocument();
  expect(
    getByText('ごみ箱に移ります。7 日以内なら、ごみ箱から戻せます。'),
  ).toBeInTheDocument();
  expect(queryByText(/元には戻せません/)).toBeNull();
  useUi.setState({ sheet: null });
  await tap('ごみ箱');
  await settle();
  expect(asked).toContainEqual({ method: 'GET', path: '/v1/apps/trash' });
});

test('an offer is shown once however it came; offers of the notice stay known', () => {
  offerUndos([{ id: ID, label: 'x を取り消す', expires: null }]);
  offerUndos([{ id: ID, label: 'y を取り消す', expires: null }]);
  expect(useUndo.getState().entries[ID]?.label).toBe('x を取り消す');
});

// --- In the conversation ---------------------------------------------------------------

// The list draws its rows natively, so the order is read from the keys it was given.
const keysOf = (container: Element) =>
  [
    ...(container
      .querySelector('list#thread')
      ?.getAttribute('update-list-info')
      ?.matchAll(/"item-key":"([^"]+)"/g) ?? []),
  ]
    .map((m) => m[1])
    .filter((k) => !k?.startsWith('at-'));

test('under her reply, once; and under a notice, where its words are', () => {
  const t = Date.now();
  useChat.setState({
    messages: [
      {
        id: 'm1',
        role: 'me',
        text: '明日 7 時に起こして',
        photo: null,
        at: t - 2000,
        turnId: 't1',
        read: true,
        note: null,
      },
      {
        id: 'm2',
        role: 'shino',
        text: '登録しました。',
        at: t - 1000,
        turnId: 't1',
        stopped: false,
      },
    ],
  });
  const other = fixture.notice.undo[0]?.id ?? '';
  offerUndos([fixture.event, ...fixture.notice.undo]);
  addUndoCard({ id: `undo-${ID}`, turnId: 't1', anchor: 'm2', undoId: ID });
  useNotices.setState({
    list: [
      {
        id: fixture.notice.id,
        kind: 'reminder',
        at: t,
        text: fixture.notice.text,
        turnId: null,
        reason: null,
        sub: null,
        seen: false,
        appId: null,
        job: null,
        sendId: null,
        costStop: null,
        holds: [],
        // The same record also comes with the notice: it is shown once.
        undo: [
          { id: ID, label: fixture.event.label, expires: null },
          ...fixture.notice.undo.map((u) => ({ ...u, expires: null })),
        ],
      },
    ],
  });
  const { container, unmount } = render(<Thread />);
  expect(keysOf(container)).toEqual([
    'm1',
    'm2',
    `undo-${ID}`,
    `n-${fixture.notice.id}`,
    `undo-${other}`,
  ]);
  unmount();
  useChat.setState({ messages: [] });
  useNotices.setState({ list: [] });
});

test("the card: the PC's label and the button; done, the PC's line in its place", async () => {
  offerUndos([fixture.event]);
  const { getByText } = render(<UndoCardView undoId={ID} />);
  expect(getByText(fixture.event.label)).toBeInTheDocument();
  await tap('取り消す');
  expect(pressed).toEqual([ID]);
  expect(getByText('取り消しました: 時刻の頼みの登録')).toBeInTheDocument();
  expect(label('取り消す')).toBeNull();
});

test('the card of a record whose time is over, and of one not known, is nothing', () => {
  offerUndos([{ ...fixture.event, expires: Date.now() - 1 }]);
  const { container } = render(<UndoCardView undoId={ID} />);
  expect(container.textContent).toBe('');
  const none = render(
    <UndoCardView undoId="0b9f6a43-5d61-4c39-9a0e-0d55d4a1b0ff" />,
  );
  expect(none.container.textContent).toBe('');
});
