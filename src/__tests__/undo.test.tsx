import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';

import {
  canHeader,
  type Fetch,
  lastFailure,
  openDoor,
  readUndoAnswer,
} from '../door/client';
import { undoHost } from '../native/undo';
import { resetChat } from '../state/chat';
import { phoneCan, resetLink, useLink } from '../state/link';
import { loadNotices, resetNotices, useNotices } from '../state/notices';
import { loadTrash, resetTrash, restoreTrash, useTrash } from '../state/trash';
import {
  expired,
  loadUndos,
  moreUndos,
  offerUndos,
  pressUndo,
  resetUndo,
  UNSUPPORTED,
  useUndo,
  verbOf,
} from '../state/undo';
import fixture from './fixtures/undo-v1.json';

// R3 on the phone: the wire's samples (the PC's 20-phone.md §9), the press that only the host
// sets the confirm mark for, and what the screens keep.

const BASE = 'https://my-pc.example.ts.net';
const ID = fixture.event.id;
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

test('undo=1 is said in the header, and only then', () => {
  expect(canHeader({ ui: 'shino-1', undo: 1 })).toBe(fixture.can);
  expect(canHeader({ ui: 'shino-1' })).toBe('ui=shino-1');
});

test('an undo event is read as it came; a bad one is dropped', async () => {
  const bad = [
    { n: 3, type: 'undo', id: '../x', label: 'x', expires: null },
    { n: 4, type: 'undo', id: ID },
    { n: 5, type: 'undo', id: ID, label: '   ', expires: null },
  ];
  const { fetch } = answering([
    200,
    {
      events: [
        fixture.event,
        { ...fixture.event, n: 6, expires: '2026-12-27T00:00:00.000Z' },
        ...bad,
      ],
      next: 6,
      done: false,
    },
  ]);
  const got = await openDoor(fetch, BASE, 't').events('t1', 0);
  expect(got).toEqual({
    events: [
      { n: 2, type: 'undo', id: ID, label: fixture.event.label, expires: null },
      {
        n: 6,
        type: 'undo',
        id: ID,
        label: fixture.event.label,
        expires: Date.parse('2026-12-27T00:00:00.000Z'),
      },
    ],
    next: 6,
    done: false,
  });
});

test('the list: its query, its records, the page to ask next', async () => {
  const { fetch, asked } = answering([200, fixture.list.response]);
  const page = await openDoor(fetch, BASE, 't').undos({
    limit: 50,
    before: '1766188800000.12',
  });
  expect(asked[0]?.url).toBe(
    `${BASE}/v1/undos?limit=50&before=1766188800000.12`,
  );
  expect(asked[0]?.method).toBe('GET');
  expect(page).toMatchObject({
    undos: [
      {
        id: fixture.list.response.undos[0]?.id,
        at: Date.parse('2026-12-20T00:00:00.000Z'),
      },
      { expires: null },
    ],
    before: '1766188800000.12',
  });
  // An older PC, or the feature off.
  expect(
    await openDoor(
      answering([404, { error: 'no_route' }]).fetch,
      BASE,
      't',
    ).undos(),
  ).toBe('none');
  expect(
    await openDoor(
      answering([401, { error: 'unauthorized' }]).fetch,
      BASE,
      't',
    ).undos(),
  ).toBe('removed');
  expect(
    await openDoor(
      answering([503, { error: 'starting' }]).fetch,
      BASE,
      't',
    ).undos(),
  ).toBe('starting');
});

test('what the press came to, by its cause', () => {
  const p = fixture.press;
  const read = ([code, body]: [number, unknown]) =>
    readUndoAnswer(code, JSON.stringify(body));
  expect(read(p.done as [number, unknown])).toEqual({
    kind: 'done',
    code: 200,
    line: '取り消しました: 時刻の頼みの登録',
  });
  expect(read(p.gone as [number, unknown])).toMatchObject({
    kind: 'gone',
    code: 409,
  });
  expect(read(p.failed as [number, unknown])).toMatchObject({
    kind: 'failed',
    code: 502,
  });
  expect(read(p.unknown as [number, unknown])).toEqual({
    kind: 'unknown',
    code: 404,
  });
  expect(read(p.bad_request as [number, unknown])).toEqual({
    kind: 'refused',
    code: 400,
    error: 'bad_request',
  });
  expect(read(p.no_route as [number, unknown])).toEqual({
    kind: 'none',
    code: 404,
  });
  expect(read(p.starting as [number, unknown])).toEqual({
    kind: 'starting',
    code: 503,
  });
  expect(read(p.removed as [number, unknown])).toEqual({ kind: 'removed' });
  // A 200 that is not the contract's, and a tunnel's page: nothing is known.
  expect(readUndoAnswer(200, '{}')).toEqual({ kind: 'lost' });
  expect(lastFailure()).toEqual({ kind: 'shape', status: 200 });
  expect(readUndoAnswer(502, '<html>')).toEqual({ kind: 'lost' });
  expect(lastFailure()).toEqual({ kind: 'http', status: 502, error: null });
  // No answer at all (the host's 499 carries the network error).
  expect(
    readUndoAnswer(499, 'java.net.SocketTimeoutException: timeout'),
  ).toEqual({ kind: 'lost' });
  expect(lastFailure()).toMatchObject({ kind: 'net' });
});

test("the PC's line is one short line, whatever it holds", () => {
  const a = readUndoAnswer(
    200,
    JSON.stringify({
      status: 'done',
      line: `取り消しました\n${'あ'.repeat(300)}`,
    }),
  );
  expect(a.kind === 'done' && a.line.includes('\n')).toBe(false);
  expect(a.kind === 'done' && a.line.length).toBe(120);
});

test('the notice carries its offers (at most 20); the others have none', async () => {
  const many = Array.from({ length: 25 }, (_, i) => ({
    id: `0b9f6a43-5d61-4c39-9a0e-0d55d4a1b${String(i).padStart(3, '0')}`,
    label: 'ファイルを戻す',
    expires: null,
  }));
  const { fetch, asked } = answering([
    200,
    {
      notices: [
        fixture.notice,
        {
          ...fixture.notice,
          id: '0b0c0d0e-0000-4000-8000-0000000000c2',
          undo: many,
        },
      ],
      before: null,
      unseen: 2,
    },
  ]);
  const door = openDoor(fetch, BASE, 't', { ui: 'shino-1', undo: 1 });
  const page = await door.notices();
  expect(asked[0]?.headers['X-Shino-Can']).toBe(fixture.can);
  expect(
    typeof page === 'object' && page.notices.map((n) => n.undo.length),
  ).toEqual([1, 20]);
  const old = await openDoor(
    answering([
      200,
      {
        notices: [{ ...fixture.notice, undo: undefined }],
        before: null,
        unseen: 1,
      },
    ]).fetch,
    BASE,
    't',
  ).notices();
  expect(typeof old === 'object' && old.notices[0]?.undo).toEqual([]);
});

test('the trash and its restore: the routes and what comes back', async () => {
  const one = answering([200, fixture.trash.list]);
  const list = await openDoor(one.fetch, BASE, 't').trash();
  expect(one.asked[0]).toMatchObject({
    url: `${BASE}/v1/apps/trash`,
    method: 'GET',
  });
  expect(list).toEqual([
    {
      id: 'a_0abc1234',
      name: '家計簿',
      version: 2,
      trashed: Date.parse('2026-12-20T00:00:00.000Z'),
      expires: Date.parse('2026-12-27T00:00:00.000Z'),
    },
  ]);
  const two = answering(
    [200, fixture.trash.restore.response],
    [200, { restored: [], missing: [] }],
  );
  const back = openDoor(two.fetch, BASE, 't');
  expect(await back.restoreTrash({ ids: ['a_0abc1234'] })).toEqual({
    restored: [{ id: 'a_0abc1234', name: '家計簿' }],
    missing: ['a_0000dead'],
  });
  await back.restoreTrash({ all: true });
  expect(two.asked.map((a) => `${a.method} ${a.url}`)).toEqual([
    `POST ${BASE}/v1/apps/trash/restore`,
    `POST ${BASE}/v1/apps/trash/restore`,
  ]);
  // No memory, no route, the PC not up.
  expect(
    await openDoor(
      answering([404, { error: 'no_memory' }]).fetch,
      BASE,
      't',
    ).trash(),
  ).toBe('no-memory');
  expect(
    await openDoor(
      answering([404, { error: 'no_route' }]).fetch,
      BASE,
      't',
    ).trash(),
  ).toBe('none');
  expect(
    await openDoor(
      answering([503, { error: 'starting' }]).fetch,
      BASE,
      't',
    ).restoreTrash({ all: true }),
  ).toBe('starting');
});

// --- The state, with the host's press and a PC behind the list --------------------------

const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;
let pressed: string[];
let nextPress: [number, unknown][];
let fetchAnswers: [number, unknown][];
let fetched: string[];

function withHost(undo: boolean) {
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.8.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal(
    'NativeModules',
    undo
      ? {
          ShinoUndo: {
            press: (id: string, done: (code: number, body: string) => void) => {
              pressed.push(id);
              const [code, body] = nextPress.shift() ?? [500, {}];
              done(code, JSON.stringify(body));
            },
          },
        }
      : {},
  );
}

beforeEach(async () => {
  pressed = [];
  nextPress = [];
  fetchAnswers = [];
  fetched = [];
  lynx.fetch = ((url: string, init: { method: string }) => {
    fetched.push(`${init.method} ${url.replace(BASE, '')}`);
    if (url.endsWith('/v1/pair'))
      return Promise.resolve({
        status: 200,
        text: async () => JSON.stringify({ token: 'x', deviceId: 'd' }),
      });
    const [status, body] = fetchAnswers.shift() ?? [200, { state: 'ready' }];
    return Promise.resolve({ status, text: async () => JSON.stringify(body) });
  }) as unknown as typeof lynx.fetch;
  resetChat();
  resetLink();
  resetUndo();
  resetTrash();
  resetNotices();
});
afterEach(() => {
  resetUndo();
  resetTrash();
  resetNotices();
  resetChat();
  resetLink();
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

async function linked() {
  expect(
    await useLink.getState().connect('my-pc.example.ts.net', '01234567', 'a'),
  ).toBeNull();
  fetched.length = 0;
}

test('the phone says undo only where the host presses it itself', () => {
  withHost(false);
  expect(undoHost.available).toBe(false);
  expect(phoneCan()).toEqual({ ui: 'shino-1', self: 1 });
  withHost(true);
  expect(undoHost.available).toBe(true);
  expect(phoneCan()).toEqual({ ui: 'shino-1', self: 1, undo: 1 });
});

test("the button word is the end of the PC's label; the end of time is the PC's", () => {
  expect(verbOf('リマインドの登録を取り消す')).toBe('取り消す');
  expect(verbOf('リマインド2件を戻す')).toBe('戻す');
  expect(verbOf('作業部屋の仕事を止める')).toBe('止める');
  const now = Date.parse('2026-12-20T00:00:00.000Z');
  expect(expired({ expires: null }, now)).toBe(false);
  expect(expired({ expires: now + 1 }, now)).toBe(false);
  expect(expired({ expires: now }, now)).toBe(true);
});

test('the press goes through the host, never through the page; and works once', async () => {
  withHost(true);
  await linked();
  offerUndos([{ id: ID, label: fixture.event.label, expires: null }]);
  nextPress = [fixture.press.done as [number, unknown]];
  await pressUndo(ID);
  expect(pressed).toEqual([ID]);
  // The page itself asked the PC for nothing.
  expect(fetched).toEqual([]);
  expect(useUndo.getState().entries[ID]).toMatchObject({
    phase: 'done',
    says: '取り消しました: 時刻の頼みの登録',
  });
  // Done: it cannot be pressed again, and an offer seen again does not undo that.
  await pressUndo(ID);
  offerUndos([{ id: ID, label: fixture.event.label, expires: null }]);
  expect(pressed).toEqual([ID]);
  expect(useUndo.getState().entries[ID]?.phase).toBe('done');
});

test('a press that did not work says its cause, once; only some can be tried again', async () => {
  withHost(true);
  await linked();
  offerUndos([{ id: ID, label: fixture.event.label, expires: null }]);
  const entry = () => useUndo.getState().entries[ID];
  nextPress = [fixture.press.failed as [number, unknown]];
  await pressUndo(ID);
  expect(entry()).toMatchObject({
    phase: 'ready',
    says: '今は取り消せませんでした（あとでもう一度）（HTTP 502 failed）',
  });
  nextPress = [fixture.press.gone as [number, unknown]];
  await pressUndo(ID);
  expect(entry()).toMatchObject({
    phase: 'closed',
    says: 'もう取り消せません（済んだか、もうありません）（HTTP 409 gone）',
  });
  nextPress = [fixture.press.done as [number, unknown]];
  await pressUndo(ID);
  expect(pressed).toHaveLength(2);

  resetUndo();
  offerUndos([{ id: ID, label: fixture.event.label, expires: null }]);
  nextPress = [fixture.press.unknown as [number, unknown]];
  await pressUndo(ID);
  expect(entry()).toMatchObject({
    phase: 'closed',
    says: 'もう取り消せません（HTTP 404 unknown）',
  });
  resetUndo();
  offerUndos([{ id: ID, label: fixture.event.label, expires: null }]);
  nextPress = [fixture.press.bad_request as [number, unknown]];
  await pressUndo(ID);
  expect(entry()).toMatchObject({
    phase: 'ready',
    says: 'HTTP 400 bad_request',
  });
});

test('a record whose time is over is not pressed', async () => {
  withHost(true);
  await linked();
  offerUndos([{ id: ID, label: fixture.event.label, expires: Date.now() - 1 }]);
  await pressUndo(ID);
  expect(pressed).toEqual([]);
});

test('without the host there is nothing to press with, and it says so', async () => {
  withHost(false);
  await linked();
  offerUndos([{ id: ID, label: fixture.event.label, expires: null }]);
  await pressUndo(ID);
  expect(useUndo.getState().entries[ID]).toMatchObject({
    phase: 'ready',
    says: UNSUPPORTED,
  });
  expect(fetched).toEqual([]);
});

test('an unknown PC answer (401) drops the link, and says it', async () => {
  withHost(true);
  await linked();
  offerUndos([{ id: ID, label: fixture.event.label, expires: null }]);
  nextPress = [fixture.press.removed as [number, unknown]];
  await pressUndo(ID);
  expect(useLink.getState().status).toBe('removed');
});

test('the list is read and paged; the records are known to the screens', async () => {
  withHost(true);
  await linked();
  fetchAnswers = [[200, fixture.list.response]];
  await loadUndos();
  expect(fetched).toEqual(['GET /v1/undos?limit=50']);
  expect(useUndo.getState()).toMatchObject({
    load: 'ready',
    before: '1766188800000.12',
  });
  expect(useUndo.getState().list).toHaveLength(2);
  expect(Object.keys(useUndo.getState().entries)).toHaveLength(2);
  fetchAnswers = [
    [
      200,
      {
        undos: [
          fixture.list.response.undos[1],
          {
            id: '0b9f6a43-5d61-4c39-9a0e-0d55d4a1b0dd',
            label: 'ファイルを戻す',
            expires: null,
            at: '2026-12-18T00:00:00.000Z',
          },
        ],
        before: null,
      },
    ],
  ];
  await moreUndos();
  expect(fetched[1]).toBe('GET /v1/undos?limit=50&before=1766188800000.12');
  // The record seen twice is one.
  expect(useUndo.getState().list).toHaveLength(3);
  expect(useUndo.getState().before).toBeNull();

  resetUndo();
  fetchAnswers = [[404, { error: 'no_route' }]];
  await loadUndos();
  expect(useUndo.getState().load).toBe('none');
  fetchAnswers = [[502, {}]];
  await loadUndos();
  expect(useUndo.getState().load).toBe('failed');
});

test('what the notice offers is known to the screens', async () => {
  withHost(true);
  await linked();
  fetchAnswers = [
    [200, { notices: [fixture.notice], before: null, unseen: 1 }],
  ];
  await loadNotices();
  expect(useNotices.getState().list[0]?.undo).toHaveLength(1);
  expect(
    useUndo.getState().entries[fixture.notice.undo[0]?.id ?? ''],
  ).toMatchObject({
    phase: 'ready',
    label: 'メールの見張りの登録を取り消す',
  });
});

test('another link: what the one before offered is gone', async () => {
  withHost(true);
  await linked();
  offerUndos([{ id: ID, label: fixture.event.label, expires: null }]);
  await linked();
  expect(useUndo.getState().entries).toEqual({});
});

test('the trash: read, put back one, put back all; the list is what is left', async () => {
  withHost(true);
  await linked();
  fetchAnswers = [[200, fixture.trash.list]];
  await loadTrash();
  expect(useTrash.getState()).toMatchObject({ load: 'ready' });
  expect(useTrash.getState().list.map((a) => a.id)).toEqual(['a_0abc1234']);
  fetchAnswers = [[200, fixture.trash.restore.response]];
  expect(await restoreTrash(['a_0abc1234'])).toBeNull();
  expect(fetched[fetched.length - 1]).toBe('POST /v1/apps/trash/restore');
  expect(useTrash.getState().list).toEqual([]);
  expect(useTrash.getState().busy).toBeNull();
  fetchAnswers = [[404, { error: 'no_memory' }]];
  expect(await restoreTrash('all')).toBe(
    '記憶が off のため道具は使えません（HTTP 404 no_memory）',
  );
  fetchAnswers = [[404, { error: 'no_route' }]];
  await loadTrash();
  expect(useTrash.getState().load).toBe('none');
});

// --- No other way to the press ---------------------------------------------------------

test('the page asks for the list only; the press is in the host alone', () => {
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
    // Only the list: no id after it, so no POST to a record.
    expect(text.match(/\/v1\/undos\/|undos\/\$\{/g)).toBeNull();
  }
  const client = readFileSync(join(src, 'door', 'client.ts'), 'utf8');
  expect(client.match(/\/v1\/undos/g)?.length).toBe(1);
});
