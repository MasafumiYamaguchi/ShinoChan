import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { holdHash } from '../door/sha256';
import { HoldCardsView } from '../screens/talk/HoldCard';
import { Thread } from '../screens/talk/Thread';
import { resetApps } from '../state/apps';
import { resetChat, useChat } from '../state/chat';
import { offerHolds, resetHold, useHold } from '../state/hold';
import { resetLink, useLink } from '../state/link';
import { resetNotices, useNotices } from '../state/notices';
import { addHoldCard, resetSurfaces } from '../state/surfaces';
import { useUi } from '../state/ui';
import { resetUndo } from '../state/undo';
import fixture from './fixtures/hold-v1.json';

// The screens of R6: 承認待ち under her reply and under a notice, and its list.

rs.mock('../ui/Icon', () => ({ Icon: () => null }));

const [A, B, C] = fixture.list.response.holds.map((h) => h.id).reverse() as [
  string,
  string,
  string,
];
type Call = { how: string; answer: string; ids: string[]; hashes: string[] };
let calls: Call[];
let asked: { method: string; path: string }[];
let routes: Record<string, [number, unknown]>;
let nextAnswers: [number, unknown][];
const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;

beforeEach(async () => {
  calls = [];
  asked = [];
  nextAnswers = [];
  routes = {
    'GET /v1/state': [200, { state: 'ready', apps: { writing: false } }],
    'GET /v1/holds?limit=50': [200, fixture.list.response],
  };
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.8.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  const next = () => nextAnswers.shift() ?? [500, {}];
  rs.stubGlobal('NativeModules', {
    ShinoHold: {
      answer: (
        id: string,
        answer: string,
        hash: string,
        done: (code: number, body: string) => void,
      ) => {
        calls.push({ how: 'answer', answer, ids: [id], hashes: [hash] });
        const [code, body] = next();
        done(code, JSON.stringify(body));
      },
      batch: (
        answer: string,
        items: string,
        done: (code: number, body: string) => void,
      ) => {
        const list = JSON.parse(items) as { id: string; hash: string }[];
        calls.push({
          how: 'batch',
          answer,
          ids: list.map((i) => i.id),
          hashes: list.map((i) => i.hash),
        });
        const [code, body] = next();
        done(code, JSON.stringify(body));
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
  asked = [];
});

afterEach(() => {
  resetChat();
  resetLink();
  resetApps();
  resetUndo();
  resetHold();
  resetSurfaces();
  resetNotices();
  useUi.setState({ sheet: null, drawer: false, said: null });
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);
const labels = (text: string) =>
  document.querySelectorAll(`[accessibility-label="${text}"]`);
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const tapEl = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => {
    fireEvent.tap(el as Element);
  });
  await settle();
};
const tap = (text: string) => tapEl(label(text));
const screen = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

const offers = () =>
  fixture.list.response.holds.map((h) => ({
    ...h,
    expires: Date.now() + 3_600_000,
  }));

test('the list: the PC words as they came, the same kind together with 「N 件をすべて承認」', async () => {
  const { getByText, getAllByText } = screen('/holds');
  await settle();
  expect(getAllByText('リマインドを消します').length).toBe(2);
  expect(getByText('予定を変えます')).toBeInTheDocument();
  expect(
    getByText('2件のリマインドをすべて消します（戻せません）'),
  ).toBeInTheDocument();
  expect(getByText('参加者: 2 人 🗓')).toBeInTheDocument();
  // The two of one kind have the group's buttons; the one alone has only its own.
  expect(labels('2 件をすべて承認').length).toBe(1);
  expect(labels('すべてやめる').length).toBe(1);
  expect(labels('承認').length).toBe(3);
  expect(labels('やめる').length).toBe(3);
  // The page asked the PC for the list only.
  expect(asked.filter((a) => a.path.includes('holds'))).toEqual([
    { method: 'GET', path: '/v1/holds?limit=50' },
  ]);
});

test('承認 on one: the host is asked with the hash of the words shown; the PC line is in its place', async () => {
  nextAnswers = [fixture.answer.yes.done as [number, unknown]];
  const { getByText } = screen('/holds');
  await settle();
  // Newest first: the calendar one is the only one of its kind, and the first card.
  await tapEl(labels('承認')[0]);
  expect(calls).toEqual([
    {
      how: 'answer',
      answer: 'yes',
      ids: [C],
      hashes: [holdHash(offers().find((o) => o.id === C) as never)],
    },
  ]);
  expect(
    getByText('承認して実行しました: リマインド2件を消しました'),
  ).toBeInTheDocument();
  expect(labels('承認').length).toBe(2);
});

test('「N 件をすべて承認」: one batch of the two of that kind; each shows its own result', async () => {
  nextAnswers = [
    [
      200,
      {
        results: [
          { id: B, status: 'done', line: '承認して実行しました: 1件目' },
          { id: A, status: 'gone', line: '承認待ちはもうありません' },
        ],
      },
    ],
  ];
  const { getByText } = screen('/holds');
  await settle();
  await tap('2 件をすべて承認');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ how: 'batch', answer: 'yes', ids: [B, A] });
  expect(getByText('承認して実行しました: 1件目')).toBeInTheDocument();
  expect(
    getByText('承認待ちはもうありません（HTTP 410 gone）'),
  ).toBeInTheDocument();
  // What is left to answer is the calendar one only: no group buttons.
  expect(labels('すべてやめる').length).toBe(0);
  expect(labels('承認').length).toBe(1);
});

test('やめる and すべてやめる answer no', async () => {
  nextAnswers = [
    fixture.answer.no as [number, unknown],
    [
      200,
      {
        results: [
          {
            id: B,
            status: 'declined',
            line: 'やめました。何も実行していません。',
          },
        ],
      },
    ],
  ];
  const { getAllByText } = screen('/holds');
  await settle();
  // The calendar one (the first card), by its own やめる.
  await tapEl(labels('やめる')[0]);
  expect(calls[0]).toMatchObject({ how: 'answer', answer: 'no', ids: [C] });
  expect(getAllByText('やめました。何も実行していません。').length).toBe(1);
  await tap('すべてやめる');
  expect(calls[1]).toMatchObject({ how: 'batch', answer: 'no', ids: [B, A] });
});

test('a failed answer says its cause with the HTTP code and keeps the buttons', async () => {
  nextAnswers = [fixture.answer.failed as [number, unknown]];
  const { getByText } = screen('/holds');
  await settle();
  await tapEl(labels('承認')[0]);
  expect(
    getByText('今は実行できませんでした（あとでもう一度）（HTTP 502 failed）'),
  ).toBeInTheDocument();
  expect(labels('承認').length).toBe(3);
});

test('the list says when there is none', async () => {
  routes['GET /v1/holds?limit=50'] = [200, { holds: [], before: null }];
  const { getByText } = screen('/holds');
  await settle();
  expect(getByText('承認待ちはありません')).toBeInTheDocument();
});

test('one over its time shows nothing to answer', () => {
  offerHolds([{ ...offers()[0], expires: Date.now() - 1 } as never]);
  const { container } = render(<HoldCardsView ids={[A]} />);
  expect(container.textContent).toBe('');
  const none = render(<HoldCardsView ids={['not-known']} />);
  expect(none.container.textContent).toBe('');
});

test('the settings reach the list, and say how many wait', async () => {
  useHold.setState({ list: [], load: 'idle' });
  const { getByText } = screen('/settings');
  await settle();
  expect(getByText('3 件')).toBeInTheDocument();
  await tap('承認待ち');
  await settle();
  expect(asked.filter((a) => a.path.includes('holds')).length).toBe(2);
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

test('under her reply: one place for the kinds, once; and under a notice, where its words are', () => {
  const t = Date.now();
  useChat.setState({
    messages: [
      {
        id: 'm1',
        role: 'me',
        text: '消して',
        photo: null,
        at: t - 2000,
        turnId: 't1',
        read: true,
        note: null,
      },
      {
        id: 'm2',
        role: 'shino',
        text: 'スマホの承認待ちに置きました。',
        at: t - 1000,
        turnId: 't1',
        stopped: false,
      },
    ],
  });
  offerHolds(offers().slice(0, 2));
  for (const id of [A, B])
    addHoldCard({ id: `hold-${id}`, turnId: 't1', anchor: 'm2', holdId: id });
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
        undo: [],
        // A also comes with the notice: it is shown once.
        holds: [offers()[0], offers()[2]] as never,
      },
    ],
  });
  const { container, unmount } = render(<Thread />);
  expect(keysOf(container)).toEqual([
    'm1',
    'm2',
    `hold-${A}`,
    `n-${fixture.notice.id}`,
    `hold-${C}`,
  ]);
  unmount();
  useChat.setState({ messages: [] });
  useNotices.setState({ list: [] });
});

test('the card under her reply: a button for each, and the PC line once answered', async () => {
  offerHolds(offers());
  nextAnswers = [fixture.answer.yes.done as [number, unknown]];
  const { getByText } = render(<HoldCardsView ids={[C]} />);
  expect(getByText('予定を変えます')).toBeInTheDocument();
  await tap('承認');
  expect(calls[0]).toMatchObject({ answer: 'yes', ids: [C] });
  expect(
    getByText('承認して実行しました: リマインド2件を消しました'),
  ).toBeInTheDocument();
  expect(label('承認')).toBeNull();
});
