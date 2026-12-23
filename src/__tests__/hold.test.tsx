import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';

import {
  canHeader,
  type Fetch,
  type HoldOffer,
  openDoor,
  readHoldAnswer,
  readHoldBatch,
} from '../door/client';
import { holdHash, sha256Hex } from '../door/sha256';
import { holdHost } from '../native/hold';
import { resetChat } from '../state/chat';
import {
  answerHold,
  answerHolds,
  groupHolds,
  loadHolds,
  moreHolds,
  offerHolds,
  pendingCount,
  resetHold,
  resultOf,
  UNSUPPORTED,
  useHold,
} from '../state/hold';
import { phoneCan, resetLink, useLink } from '../state/link';
import { loadNotices, resetNotices, useNotices } from '../state/notices';
import fixture from './fixtures/hold-v1.json';

// R6 on the phone: the wire's samples (the PC's 20-phone.md §11), the hash the phone makes
// itself, the answers that only the host sets the confirm mark for, and what the screens keep.

const BASE = 'https://my-pc.example.ts.net';
const [A, B, C] = fixture.list.response.holds.map((h) => h.id).reverse() as [
  string,
  string,
  string,
];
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

const sample = (id: string): HoldOffer => {
  const h = fixture.list.response.holds.find((x) => x.id === id);
  return { ...(h as NonNullable<typeof h>), expires: Date.now() + 3_600_000 };
};

// --- The hash ----------------------------------------------------------------------------

test('sha256 is the same as the system one, for words of every length and script', () => {
  const words = [
    '',
    'abc',
    'あ',
    '承認待ち',
    '🗓 予定',
    'x'.repeat(55),
    'x'.repeat(56),
    'x'.repeat(63),
    'x'.repeat(64),
    'x'.repeat(65),
    '長'.repeat(500),
    '😀'.repeat(100),
    '\u0000\u007f\u0080\u07ff\u0800\uffff',
  ];
  for (const w of words)
    expect(sha256Hex(w)).toBe(
      createHash('sha256').update(w, 'utf8').digest('hex'),
    );
});

test("the hash of a hold is the PC's: sha256 of {kind, title, lines} in that order", () => {
  for (const h of fixture.list.response.holds) expect(holdHash(h)).toBe(h.hash);
  // Quotes and escapes are those of JSON.stringify.
  const odd = { kind: 'k', title: '「"x"」\n', lines: ['a\\b', '\t'] };
  expect(holdHash(odd)).toBe(
    createHash('sha256')
      .update(JSON.stringify({ kind: 'k', title: odd.title, lines: odd.lines }))
      .digest('hex'),
  );
});

// --- The wire ----------------------------------------------------------------------------

test('hold=1 is said in the header, and only then', () => {
  expect(canHeader({ ui: 'shino-1', hold: 1 })).toBe(fixture.can);
  expect(canHeader({ ui: 'shino-1' })).toBe('ui=shino-1');
});

test('a hold event is read as it came (the words untouched); a bad one is dropped', async () => {
  const spaced = {
    ...fixture.event,
    n: 5,
    id: '0b9f6a43-5d61-4c39-9a0e-0d55d4a1c0ff',
    title: '  二重  空白  ',
    lines: ['  一行  ', ''],
  };
  const bad = [
    { ...fixture.event, n: 6, id: '../x' },
    { ...fixture.event, n: 7, title: '' },
    { ...fixture.event, n: 8, lines: 'x' },
    { ...fixture.event, n: 9, lines: ['a', 3] },
    { ...fixture.event, n: 10, hash: 'ABC' },
    { ...fixture.event, n: 11, expires: 'tomorrow' },
    { ...fixture.event, n: 12, kind: 'Bad Kind' },
    { ...fixture.event, n: 13, lines: Array(17).fill('x') },
  ];
  const { fetch } = answering([
    200,
    { events: [fixture.event, spaced, ...bad], next: 13, done: false },
  ]);
  const got = await openDoor(fetch, BASE, 't').events('t1', 0);
  expect(typeof got === 'object' && got.events).toEqual([
    {
      ...fixture.event,
      expires: Date.parse(fixture.event.expires),
    },
    { ...spaced, expires: Date.parse(spaced.expires) },
  ]);
});

test('the list: its query, its records, and the can header that tells the PC', async () => {
  const { fetch, asked } = answering([200, fixture.list.response]);
  const page = await openDoor(fetch, BASE, 't', {
    ui: 'shino-1',
    hold: 1,
  }).holds({ limit: 50, before: '1766188800000.12' });
  expect(asked[0]?.url).toBe(
    `${BASE}/v1/holds?limit=50&before=1766188800000.12`,
  );
  expect(asked[0]?.method).toBe('GET');
  expect(asked[0]?.headers['X-Shino-Can']).toBe(fixture.can);
  expect(page).toMatchObject({
    holds: [
      { id: C, at: Date.parse('2026-12-20T00:02:00.000Z') },
      { id: B },
      { id: A },
    ],
    before: null,
  });
  for (const [status, body, want] of [
    [404, { error: 'no_route' }, 'none'],
    [401, { error: 'unauthorized' }, 'removed'],
    [503, { error: 'starting' }, 'starting'],
  ] as const)
    expect(
      await openDoor(answering([status, body]).fetch, BASE, 't').holds(),
    ).toBe(want);
});

test('the notice carries its holds (at most 20); the others have none', async () => {
  const many = Array.from({ length: 25 }, (_, i) => ({
    ...fixture.event,
    id: `0b9f6a43-5d61-4c39-9a0e-0d55d4a1d${String(i).padStart(3, '0')}`,
  }));
  const { fetch } = answering([
    200,
    {
      notices: [
        fixture.notice,
        {
          ...fixture.notice,
          id: '0b0c0d0e-0000-4000-8000-0000000000c2',
          holds: many,
        },
        {
          ...fixture.notice,
          id: '0b0c0d0e-0000-4000-8000-0000000000c3',
          holds: undefined,
        },
      ],
      before: null,
      unseen: 3,
    },
  ]);
  const page = await openDoor(fetch, BASE, 't').notices();
  expect(
    typeof page === 'object' && page.notices.map((n) => n.holds.length),
  ).toEqual([1, 20, 0]);
});

test('what an answer came to, by its cause', () => {
  const body = (o: unknown) => JSON.stringify(o);
  const [done, no, gone, hash, refused, failed] = [
    fixture.answer.yes.done,
    fixture.answer.no,
    fixture.answer.gone,
    fixture.answer.hash,
    fixture.answer.refused,
    fixture.answer.failed,
  ] as [number, { line: string }][];
  expect(readHoldAnswer(done[0], body(done[1]))).toEqual({
    kind: 'done',
    code: 200,
    line: done[1].line,
  });
  expect(readHoldAnswer(no[0], body(no[1]))).toMatchObject({
    kind: 'declined',
  });
  expect(readHoldAnswer(gone[0], body(gone[1]))).toMatchObject({
    kind: 'gone',
    code: 410,
  });
  expect(readHoldAnswer(hash[0], body(hash[1]))).toMatchObject({
    kind: 'hash',
    code: 412,
  });
  expect(readHoldAnswer(refused[0], body(refused[1]))).toMatchObject({
    kind: 'refused',
    code: 409,
  });
  expect(readHoldAnswer(failed[0], body(failed[1]))).toMatchObject({
    kind: 'failed',
    code: 502,
  });
  expect(readHoldAnswer(404, body({ error: 'no_route' }))).toEqual({
    kind: 'none',
    code: 404,
  });
  expect(readHoldAnswer(503, body({ error: 'starting' }))).toEqual({
    kind: 'starting',
    code: 503,
  });
  expect(readHoldAnswer(400, body({ error: 'bad_request' }))).toEqual({
    kind: 'bad',
    code: 400,
    error: 'bad_request',
  });
  expect(readHoldAnswer(401, body({ error: 'unauthorized' }))).toEqual({
    kind: 'removed',
  });
  // Something in between, an answer the route does not give, no answer at all.
  expect(readHoldAnswer(502, '<html>')).toEqual({ kind: 'lost' });
  expect(readHoldAnswer(200, body({ status: 'maybe' }))).toEqual({
    kind: 'lost',
  });
  expect(readHoldAnswer(499, 'timeout')).toEqual({ kind: 'lost' });
});

test('a batch gives each one its own result; anything else is one for all', () => {
  const got = readHoldBatch(200, JSON.stringify(fixture.batch.response));
  expect(got).toMatchObject({
    kind: 'results',
    results: [
      { id: A, answer: { kind: 'done', code: 200 } },
      { id: B, answer: { kind: 'gone', code: 410 } },
      { id: C, answer: { kind: 'hash', code: 412 } },
    ],
  });
  // A result of a kind it does not know, or of no id, is not taken.
  expect(
    readHoldBatch(
      200,
      JSON.stringify({
        results: [
          { id: A, status: 'weird', line: 'x' },
          { id: 'x', status: 'done', line: 'x' },
        ],
      }),
    ),
  ).toEqual({ kind: 'results', results: [] });
  expect(readHoldBatch(404, JSON.stringify({ error: 'no_route' }))).toEqual({
    kind: 'none',
    code: 404,
  });
  expect(readHoldBatch(401, JSON.stringify({ error: 'unauthorized' }))).toEqual(
    { kind: 'removed' },
  );
  expect(readHoldBatch(400, JSON.stringify({ error: 'bad_request' }))).toEqual({
    kind: 'bad',
    code: 400,
    error: 'bad_request',
  });
  // A 200 that is not a batch's, and a single answer where a batch was asked.
  expect(readHoldBatch(200, '<html>')).toEqual({ kind: 'lost' });
  expect(readHoldBatch(410, JSON.stringify(fixture.answer.gone[1]))).toEqual({
    kind: 'lost',
  });
});

// --- The host's press ----------------------------------------------------------------------

type Call =
  | { how: 'answer'; id: string; answer: string; hash: string }
  | { how: 'batch'; answer: string; items: { id: string; hash: string }[] };
let calls: Call[];
let next: [number, unknown][];
let fetched: string[];
let fetchAnswers: [number, unknown][];
const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;

function withHost(on: boolean) {
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.8.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal(
    'NativeModules',
    on
      ? {
          ShinoHold: {
            answer: (
              id: string,
              answer: string,
              hash: string,
              done: (code: number, body: string) => void,
            ) => {
              calls.push({ how: 'answer', id, answer, hash });
              const [code, body] = next.shift() ?? [500, {}];
              done(code, JSON.stringify(body));
            },
            batch: (
              answer: string,
              items: string,
              done: (code: number, body: string) => void,
            ) => {
              calls.push({ how: 'batch', answer, items: JSON.parse(items) });
              const [code, body] = next.shift() ?? [500, {}];
              done(code, JSON.stringify(body));
            },
          },
        }
      : {},
  );
}

beforeEach(async () => {
  calls = [];
  next = [];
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
  resetHold();
  resetNotices();
});
afterEach(() => {
  resetHold();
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

test('the phone says hold only where the host answers it itself', () => {
  withHost(false);
  expect(holdHost.available).toBe(false);
  expect(phoneCan()).toEqual({ ui: 'shino-1', self: 1 });
  withHost(true);
  expect(holdHost.available).toBe(true);
  expect(phoneCan()).toEqual({ ui: 'shino-1', self: 1, hold: 1 });
});

test('the answer goes through the host with the hash the phone made, never through the page', async () => {
  withHost(true);
  await linked();
  offerHolds([sample(A)]);
  next = [fixture.answer.yes.done as [number, unknown]];
  await answerHold(A, 'yes');
  expect(calls).toEqual([
    {
      how: 'answer',
      id: A,
      answer: 'yes',
      hash: holdHash(sample(A)),
    },
  ]);
  expect(fetched).toEqual([]);
  expect(useHold.getState().entries[A]).toMatchObject({
    phase: 'done',
    says: (fixture.answer.yes.done as [number, { line: string }])[1].line,
  });
  // Done: it cannot be answered again, and the offer seen again does not undo that.
  await answerHold(A, 'no');
  offerHolds([sample(A)]);
  expect(calls.length).toBe(1);
  expect(useHold.getState().entries[A]?.phase).toBe('done');
});

test('the hash is of the words shown, so words that changed on the way are refused by the PC', async () => {
  withHost(true);
  await linked();
  // The PC offered a hash for other words than these.
  offerHolds([{ ...sample(A), title: 'ちがう題', hash: sample(A).hash }]);
  next = [fixture.answer.hash as [number, unknown]];
  await answerHold(A, 'yes');
  expect(calls[0]).toMatchObject({
    hash: holdHash({ ...sample(A), title: 'ちがう題' }),
  });
  expect((calls[0] as { hash: string }).hash).not.toBe(sample(A).hash);
});

test('no says the PC line; the others say their cause once, and only some can be tried again', async () => {
  withHost(true);
  await linked();
  offerHolds([sample(A)]);
  next = [fixture.answer.no as [number, unknown]];
  await answerHold(A, 'no');
  expect(useHold.getState().entries[A]).toMatchObject({
    phase: 'declined',
    says: 'やめました。何も実行していません。',
  });
  resetHold();

  const one = async (answer: [number, unknown]) => {
    offerHolds([sample(A)]);
    next = [answer];
    await answerHold(A, 'yes');
    const e = useHold.getState().entries[A];
    resetHold();
    return e;
  };
  expect(await one(fixture.answer.gone as [number, unknown])).toMatchObject({
    phase: 'closed',
    says: '承認待ちはもうありません（期限切れ、または対象がありません）（HTTP 410 gone）',
  });
  expect(await one(fixture.answer.refused as [number, unknown])).toMatchObject({
    phase: 'ready',
    says: '今は動かせません（作業部屋の今月の上限です）（HTTP 409 refused）',
  });
  expect(await one(fixture.answer.failed as [number, unknown])).toMatchObject({
    phase: 'ready',
    says: '今は実行できませんでした（あとでもう一度）（HTTP 502 failed）',
  });
  expect(await one([404, { error: 'no_route' }])).toMatchObject({
    phase: 'ready',
    says: 'PC 側で承認待ちが無効です（HTTP 404 no_route）',
  });
  expect(await one([503, { error: 'starting' }])).toMatchObject({
    phase: 'ready',
    says: 'PC が起動処理中です（HTTP 503 starting）',
  });
  expect(await one([400, { error: 'bad_request' }])).toMatchObject({
    phase: 'ready',
    says: 'HTTP 400 bad_request',
  });
});

test('a failed one can be answered again; a closed one cannot', async () => {
  withHost(true);
  await linked();
  offerHolds([sample(A), sample(B)]);
  next = [
    fixture.answer.failed as [number, unknown],
    fixture.answer.yes.done as [number, unknown],
    fixture.answer.gone as [number, unknown],
  ];
  await answerHold(A, 'yes');
  expect(useHold.getState().entries[A]?.phase).toBe('ready');
  await answerHold(A, 'yes');
  expect(useHold.getState().entries[A]?.phase).toBe('done');
  await answerHold(B, 'yes');
  expect(useHold.getState().entries[B]?.phase).toBe('closed');
  await answerHold(B, 'yes');
  expect(calls.length).toBe(3);
});

test('the one the PC holds differently (412) is read again, and takes its new words', async () => {
  withHost(true);
  await linked();
  offerHolds([sample(A)]);
  const changed = {
    ...fixture.list.response.holds.find((h) => h.id === A),
    title: 'リマインドを消します（変わりました）',
    lines: ['1件だけ消します（戻せません）'],
  };
  const fresh = {
    ...changed,
    hash: holdHash(changed as { kind: string; title: string; lines: string[] }),
  };
  fetchAnswers = [
    [
      200,
      { holds: [{ ...fresh, at: '2026-12-20T00:00:00.000Z' }], before: null },
    ],
  ];
  next = [fixture.answer.hash as [number, unknown]];
  await answerHold(A, 'yes');
  await new Promise((r) => setTimeout(r, 10));
  expect(fetched).toEqual(['GET /v1/holds?limit=50']);
  expect(useHold.getState().entries[A]).toMatchObject({
    phase: 'ready',
    title: 'リマインドを消します（変わりました）',
    says: null,
  });
  next = [fixture.answer.yes.done as [number, unknown]];
  await answerHold(A, 'yes');
  expect((calls[1] as { hash: string }).hash).toBe(fresh.hash);
});

test('without the host there is nothing to answer with, and it says so', async () => {
  withHost(false);
  await linked();
  offerHolds([sample(A)]);
  await answerHold(A, 'yes');
  expect(useHold.getState().entries[A]).toMatchObject({
    phase: 'ready',
    says: UNSUPPORTED,
  });
  expect(calls).toEqual([]);
});

test('a batch: one request for the ones that can be answered, each with its own result', async () => {
  withHost(true);
  await linked();
  offerHolds([sample(A), sample(B), sample(C)]);
  next = [[200, fixture.batch.response]];
  await answerHolds([A, B, C], 'yes');
  expect(calls).toEqual([
    {
      how: 'batch',
      answer: 'yes',
      items: [A, B, C].map((id) => ({ id, hash: sample(id).hash })),
    },
  ]);
  // The answers asked the PC through the host: the page only reads the list again, for the
  // one the PC holds differently (412).
  await new Promise((r) => setTimeout(r, 10));
  expect(fetched).toEqual(['GET /v1/holds?limit=50']);
  const e = useHold.getState().entries;
  expect(e[A]).toMatchObject({
    phase: 'done',
    says: '承認して実行しました: リマインド2件を消しました',
  });
  expect(e[B]).toMatchObject({ phase: 'closed' });
  expect(e[B]?.says).toContain('HTTP 410 gone');
  expect(e[C]).toMatchObject({ phase: 'closed', stale: true });
  expect(e[C]?.says).toContain('HTTP 412 hash');
});

test('a batch that failed as a whole says its cause on each; one the PC left out is not known', async () => {
  withHost(true);
  await linked();
  offerHolds([sample(A), sample(B)]);
  next = [[503, { error: 'starting' }]];
  await answerHolds([A, B], 'no');
  expect(useHold.getState().entries[A]).toMatchObject({
    phase: 'ready',
    says: 'PC が起動処理中です（HTTP 503 starting）',
  });
  next = [
    [
      200,
      {
        results: [
          {
            id: A,
            status: 'declined',
            line: 'やめました。何も実行していません。',
          },
        ],
      },
    ],
  ];
  await answerHolds([A, B], 'no');
  expect(useHold.getState().entries[A]?.phase).toBe('declined');
  expect(useHold.getState().entries[B]?.phase).toBe('ready');
  expect(useHold.getState().entries[B]?.says).toMatch(/^通信エラー/);
  // Only what can be answered goes: A is done, so only B.
  next = [[200, { results: [] }]];
  await answerHolds([A, B], 'yes');
  expect(calls[calls.length - 1]).toMatchObject({
    how: 'batch',
    items: [{ id: B }],
  });
});

test('one that is over its time is not answered, and is not counted', async () => {
  withHost(true);
  await linked();
  offerHolds([{ ...sample(A), expires: Date.now() - 1 }, sample(B)]);
  await answerHold(A, 'yes');
  expect(calls).toEqual([]);
  expect(pendingCount(useHold.getState().entries)).toBe(1);
});

test('the same kind goes together, in the order they came', () => {
  offerHolds([sample(A), sample(C), sample(B)]);
  expect(groupHolds([A, C, B], useHold.getState().entries)).toEqual([
    { kind: 'reminder_forget', ids: [A, B] },
    { kind: 'calendar_event', ids: [C] },
  ]);
});

test('an unknown answer (401) drops the link, and says it', async () => {
  withHost(true);
  await linked();
  offerHolds([sample(A)]);
  next = [[401, { error: 'unauthorized' }]];
  await answerHold(A, 'yes');
  expect(useLink.getState().status).not.toBe('linked');
  expect(resultOf({ kind: 'removed' }).says).toContain('HTTP 401');
});

test('the list is read and paged; the holds are known to the screens', async () => {
  await linked();
  fetchAnswers = [
    [200, { holds: fixture.list.response.holds.slice(0, 2), before: '1.2' }],
    [200, { holds: fixture.list.response.holds.slice(2), before: null }],
  ];
  await loadHolds();
  expect(useHold.getState().list.length).toBe(2);
  expect(useHold.getState().before).toBe('1.2');
  await moreHolds();
  expect(fetched).toEqual([
    'GET /v1/holds?limit=50',
    'GET /v1/holds?limit=50&before=1.2',
  ]);
  expect(useHold.getState().list.map((h) => h.id)).toEqual([C, B, A]);
  expect(Object.keys(useHold.getState().entries).sort()).toEqual([A, B, C]);
  expect(useHold.getState().before).toBeNull();
});

test('what the notice offers is known to the screens', async () => {
  await linked();
  fetchAnswers = [
    [200, { notices: [fixture.notice], before: null, unseen: 1 }],
  ];
  await loadNotices();
  expect(useNotices.getState().list[0]?.holds.map((h) => h.id)).toEqual([C]);
  expect(useHold.getState().entries[C]).toMatchObject({ phase: 'ready' });
});

test('another link: what the one before offered is gone', async () => {
  await linked();
  offerHolds([sample(A)]);
  await useLink.getState().connect('other-pc.example.ts.net', '01234567', 'b');
  expect(useHold.getState().entries).toEqual({});
});

// --- No other way to the answer ------------------------------------------------------------

test('the page asks for the list only; the answers are in the host alone', () => {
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
    // No id and no batch after it: no POST to a hold.
    expect(text.match(/\/v1\/holds\/|holds\/\$\{|holds\/batch/g)).toBeNull();
  }
  const client = readFileSync(join(src, 'door', 'client.ts'), 'utf8');
  expect(client.match(/\/v1\/holds/g)?.length).toBe(1);
  // Nothing on the page sets the mark.
  expect(client.match(/X-Shino-Surface/g)).toBeNull();
});
