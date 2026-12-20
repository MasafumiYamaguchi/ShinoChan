import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';

import type { Notice } from '../door/client';
import { forget } from '../state/book';
import type { Message } from '../state/chat';
import { resetLink, setShown, useLink } from '../state/link';
import {
  FAILED_REPLY,
  loadNotices,
  noticesAmong,
  noticeText,
  openNotice,
  resetNotices,
  setLooking,
  useNotices,
  withNotices,
} from '../state/notices';
import fixture from './fixtures/door-v1.json';

// Notices against a PC that answers with the shared samples.

const LIST = fixture.notices.list.response;
const T0 = Date.parse('2026-12-15T05:00:00.000Z');
const MIN = 60_000;

const notice = (over: Partial<Notice>): Notice => ({
  id: '0b0c0d0e-0000-4000-8000-0000000000aa',
  kind: 'reply',
  at: T0,
  text: 'はい',
  turnId: null,
  reason: null,
  sub: null,
  seen: false,
  appId: null,
  job: null,
  sendId: null,
  undo: [],
  holds: [],
  costStop: null,
  ...over,
});
const mine = (id: string, at: number, turnId: string, note = null) =>
  ({
    id,
    role: 'me',
    text: 'ねえ',
    photo: null,
    at,
    turnId,
    read: true,
    note,
  }) as Message;
const hers = (id: string, at: number, turnId: string, text: string) =>
  ({ id, role: 'shino', text, at, turnId, stopped: false }) as Message;

test('a reply the conversation has already is not shown twice', () => {
  const messages = [
    mine('m1', T0, 't1'),
    hers('h1', T0 + MIN, 't1', 'こんにちは'),
    mine('m2', T0 + 2 * MIN, 't2'),
    mine('m3', T0 + 3 * MIN, 't3', 'failed' as never),
  ];
  const own = notice({ id: 'a', turnId: 't1', text: 'こんにちは' });
  // Its reply never came here (the app was closed): the notice is it.
  const missing = notice({ id: 'b', turnId: 't2', text: 'あとで' });
  // A failed one, and my words say so already.
  const failed = notice({
    id: 'c',
    turnId: 't3',
    text: null,
    reason: 'failed',
  });
  // From the history, without a turn: the same words, at about the same time.
  const same = notice({ id: 'd', at: T0 + 2 * MIN, text: ' こんにちは ' });
  const reminder = notice({ id: 'e', kind: 'reminder', turnId: 't1' });
  expect(
    noticesAmong(messages, [own, missing, failed, same, reminder]).map(
      (n) => n.id,
    ),
  ).toEqual(['b', 'e']);
});

test('messages and notices go by time', () => {
  const messages = [mine('m1', T0, 't1'), hers('h1', T0 + 2 * MIN, 't1', 'x')];
  const early = notice({ id: 'early', at: T0 - MIN });
  const between = notice({ id: 'between', at: T0 + MIN });
  const late = notice({ id: 'late', at: T0 + 3 * MIN });
  expect(
    withNotices(messages, [early, between, late]).map((m) => m.id),
  ).toEqual(['early', 'm1', 'between', 'h1', 'late']);
  expect(noticeText(notice({ text: null }))).toBe(FAILED_REPLY);
});

// The PC, scripted by route.
type Asked = { method: string; path: string; body: unknown };
let asked: Asked[];
let notices: [number, unknown];
let notifyCalls: unknown[][];
const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;

beforeEach(() => {
  asked = [];
  notices = [200, LIST];
  notifyCalls = [];
  lynx.fetch = (async (
    url: string,
    init: { method: string; body?: string },
  ) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    asked.push({ method: init.method, path, body });
    const answer = (): [number, unknown] => {
      if (path === '/v1/pair') return [200, { token: 'x', deviceId: 'd' }];
      if (path === '/v1/state') return [200, { state: 'ready' }];
      if (path.startsWith('/v1/notices?')) return notices;
      if (path === '/v1/notices/seen') return [200, { unseen: 0 }];
      if (path === '/v1/forget') return [200, fixture.notices.forget.response];
      return [404, { error: 'no_route' }];
    };
    const [status, json] = answer();
    return { status, text: async () => JSON.stringify(json) };
  }) as unknown as typeof lynx.fetch;
  // Our host, with notifications and nothing else.
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.3.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', {
    ShinoNotify: {
      register: () => notifyCalls.push(['register']),
      retry: () => notifyCalls.push(['retry']),
      clearExcept: (ids: string[]) => notifyCalls.push(['clearExcept', ids]),
      pendingOpen: () => '',
    },
  });
});

afterEach(() => {
  resetLink();
  resetNotices();
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

const settle = () => new Promise((r) => setTimeout(r, 20));
const link = async () => {
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
  await settle();
};
const seenAsked = () =>
  asked.filter((a) => a.path === '/v1/notices/seen').map((a) => a.body);

test('a new link reads its notices, oldest first; the host is told of it', async () => {
  await link();
  expect(asked.map((a) => a.path)).toContain('/v1/notices?limit=50');
  expect(useNotices.getState().list.map((n) => n.kind)).toEqual([
    'talk',
    'reply',
    'reply',
    'reminder',
  ]);
  expect(notifyCalls[0]).toEqual(['register']);
  // The phone's notifications of what is seen already go; the others stay.
  expect(notifyCalls).toContainEqual([
    'clearExcept',
    [
      '0b0c0d0e-0000-4000-8000-000000000020',
      '0b0c0d0e-0000-4000-8000-000000000021',
    ],
  ]);
  // Nobody is looking: nothing is seen.
  expect(seenAsked()).toEqual([]);
});

test('notices are seen while the conversation is on the screen, and only then', async () => {
  await link();
  setShown(false);
  setLooking(true);
  await settle();
  expect(seenAsked()).toEqual([]);
  setShown(true);
  setLooking(true);
  await settle();
  expect(seenAsked()).toEqual([
    {
      ids: [
        '0b0c0d0e-0000-4000-8000-000000000020',
        '0b0c0d0e-0000-4000-8000-000000000021',
      ],
    },
  ]);
  expect(useNotices.getState().list.every((n) => n.seen)).toBe(true);
  expect(notifyCalls).toContainEqual(['clearExcept', []]);
  // Seen once is enough.
  setLooking(true);
  await settle();
  expect(seenAsked()).toHaveLength(1);
  setLooking(false);
});

test('the count of the PC brings them; an older PC changes nothing', async () => {
  notices = [404, { error: 'no_route' }];
  await link();
  expect(useNotices.getState().list).toEqual([]);
  notices = [200, LIST];
  useLink.setState({ notices: 2 });
  await settle();
  expect(useNotices.getState().list).toHaveLength(4);
  // Then gone from the PC (forgotten elsewhere): it goes here too.
  notices = [
    200,
    { notices: LIST.notices.slice(0, 1), before: null, unseen: 1 },
  ];
  await loadNotices();
  expect(useNotices.getState().list.map((n) => n.kind)).toEqual(['reminder']);
});

test('a tapped notification opens its notice; a forgotten one goes', async () => {
  await link();
  openNotice('0b0c0d0e-0000-4000-8000-000000000022');
  expect(useNotices.getState().open).toBe(
    '0b0c0d0e-0000-4000-8000-000000000022',
  );
  expect(await forget({ notice: '0b0c0d0e-0000-4000-8000-000000000022' })).toBe(
    'done',
  );
  expect(asked.find((a) => a.path === '/v1/forget')?.body).toEqual(
    fixture.notices.forget.request,
  );
  expect(useNotices.getState().list.map((n) => n.id)).not.toContain(
    '0b0c0d0e-0000-4000-8000-000000000022',
  );
  // A notice is not in the book: nothing else is asked again.
  expect(asked.some((a) => a.path.startsWith('/v1/days'))).toBe(false);
});

test('a tapped notice that is no longer on the PC opens nothing', async () => {
  await link();
  openNotice('0b0c0d0e-0000-4000-8000-0000000000ff');
  await settle();
  expect(useNotices.getState().open).toBeNull();
  openNotice('0b0c0d0e-0000-4000-8000-000000000021');
  await settle();
  expect(useNotices.getState().open).toBe(
    '0b0c0d0e-0000-4000-8000-000000000021',
  );
});
