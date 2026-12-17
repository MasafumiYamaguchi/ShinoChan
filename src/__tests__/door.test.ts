import { expect, test } from '@rstest/core';

import { codeDigits, groupCode, parsePlace } from '../door/address';
import { type Fetch, lastFailure, openDoor, pair } from '../door/client';
import { readLost } from '../native/apps';
import { failureWords, lostWords, pairWords } from '../state/words';
import fixture from './fixtures/door-v1.json';
import places from './places.json';

// The same samples the PC's own tests answer with.
const BASE = 'https://my-pc.example.ts.net';
type Asked = { url: string; method: string; headers: object; body: unknown };

function answering(status: number, body: unknown) {
  const asked: Asked[] = [];
  const fetch: Fetch = async (url, init) => {
    asked.push({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    return {
      status,
      text: async () =>
        typeof body === 'string' ? body : JSON.stringify(body),
    };
  };
  return { fetch, asked };
}
const door = (status: number, body: unknown) =>
  openDoor(answering(status, body).fetch, BASE, 'token');

test('a place is https, unless it is this device', () => {
  expect(parsePlace(' My-PC.example.ts.net ')).toBe(BASE);
  expect(parsePlace('https://my-pc.example.ts.net/')).toBe(BASE);
  expect(parsePlace('my-pc.example.ts.net:8443')).toBe(`${BASE}:8443`);
  expect(parsePlace('http://127.0.0.1:47100')).toBe('http://127.0.0.1:47100');
  expect(parsePlace('http://my-pc.example.ts.net')).toBeNull();
  expect(parsePlace('my-pc')).toBeNull();
  expect(parsePlace('my-pc.example.ts.net/path')).toBeNull();
  expect(parsePlace('user@my-pc.example.ts.net')).toBeNull();
  expect(parsePlace('')).toBeNull();
});

// The same table as the Android host's (it takes notices without this app's code).
test('the shared table of places', () => {
  for (const [typed, base] of places.cases)
    expect([typed, parsePlace(String(typed))]).toEqual([typed, base]);
});

test('a code is its digits, however it was typed', () => {
  expect(codeDigits('4829 1706')).toBe('48291706');
  expect(codeDigits('４８２９-1706 9')).toBe('48291706');
  expect(groupCode('48291706')).toBe('4829 1706');
  expect(groupCode('4829')).toBe('4829');
});

test('pairing', async () => {
  const { request, response } = fixture.pair;
  const { fetch, asked } = answering(200, response);
  expect(await pair(fetch, BASE, request.code, request.deviceName)).toEqual({
    token: response.token,
  });
  expect(asked).toEqual([
    {
      url: `${BASE}/v1/pair`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: request,
    },
  ]);
  for (const [status, error, want] of [
    [403, 'wrong', 'wrong'],
    [429, 'over', 'over'],
    [409, 'full', 'full'],
    [403, 'origin', 'rejected'],
    [400, 'bad_request', 'rejected'],
    [500, 'save_failed', 'rejected'],
  ] as const)
    expect(
      await pair(answering(status, { error }).fetch, BASE, '01234567', 'a'),
    ).toBe(want);
  // Lynx's own mark for no answer, the tunnel's error page, someone else's page.
  for (const [status, body] of [
    [499, ''],
    [502, '<html>Bad gateway</html>'],
    [200, '<html>hello</html>'],
    [404, 'not found'],
  ] as const)
    expect(
      await pair(answering(status, body).fetch, BASE, '01234567', 'a'),
    ).toBe('unreachable');
});

test('how she is', async () => {
  for (const state of fixture.states) {
    const { activeTurnId, pictures, ...presence } = state as {
      state: string;
      activeTurnId?: string;
      pictures?: boolean;
    };
    expect(await door(200, state).state()).toEqual({
      presence,
      pictures: pictures === true,
      activeTurnId: activeTurnId ?? null,
      // A PC without notifications says nothing of them.
      notices: 0,
      push: null,
      apps: null,
      sends: null,
    });
  }
  const pushes = fixture.statesWithNotices.map((s) => s.push);
  const answers = await Promise.all(
    fixture.statesWithNotices.map((s) => door(200, s).state()),
  );
  expect(answers).toMatchObject([
    { presence: { state: 'ready' }, notices: 2, push: { on: true } },
    {
      presence: { state: 'busy' },
      activeTurnId: '0b0c0d0e-0000-4000-8000-000000000002',
      notices: 0,
      push: { on: false, reason: 'no_key' },
    },
    { notices: 0, push: { on: false, reason: 'unhealthy' } },
    {
      presence: { state: 'sleeping', until: '2026-12-15T23:00:00.000Z' },
      notices: 1,
      push: { on: true },
    },
  ]);
  expect(pushes).toEqual(['on', 'off', 'off', 'on']);
  expect(await door(401, { error: 'unauthorized' }).state()).toBe('removed');
  // Something in between wants a sign-in: the link is still good.
  expect(await door(401, '<html>').state()).toBe('lost');
  expect(await door(502, '').state()).toBe('lost');
  expect(await door(200, { state: 'dancing' }).state()).toBe('lost');
});

test('sending a text', async () => {
  const { request, response } = fixture.turn;
  const { fetch, asked } = answering(202, response);
  const opened = openDoor(fetch, BASE, 'token');
  expect(await opened.post(request.clientTurnId, request.text)).toEqual(
    response,
  );
  expect(asked[0]).toMatchObject({
    url: `${BASE}/v1/turns`,
    headers: { Authorization: 'Bearer token' },
    body: request,
  });
  for (const [error, status] of Object.entries(fixture.refusals))
    expect(await door(status, { error }).post('c-000001', 'x')).toBe(error);
  expect(await door(200, response).post('c-000001', 'x')).toEqual(response);
  expect(await door(413, {}).post('c-000001', 'x')).toBe('too-large');
  const shown = fixture.turnWithPicture;
  const photo = answering(202, shown.response);
  const { clientTurnId, text, picture } = shown.request;
  expect(
    await openDoor(photo.fetch, BASE, 'token').post(
      clientTurnId,
      text,
      picture,
    ),
  ).toEqual(shown.response);
  expect(photo.asked[0]?.body).toEqual(shown.request);
  expect(
    await door(shown.notOffered, { error: 'no_pictures' }).post(
      'c-000001',
      '',
      picture,
    ),
  ).toBe('no-pictures');
  expect(await door(499, '').post('c-000001', 'x')).toBe('lost');
  // 503 from something in between is not "she is getting ready".
  expect(await door(503, '<html>').post('c-000001', 'x')).toBe('lost');
});

test('a button of a surface: the action goes with its words', async () => {
  const { request, response } = fixture.turnWithAction;
  const { fetch, asked } = answering(202, response);
  const { clientTurnId, text, action } = request;
  expect(
    await openDoor(fetch, BASE, 'token').post(
      clientTurnId,
      text,
      undefined,
      action,
    ),
  ).toEqual(response);
  expect(asked[0]?.body).toEqual(request);
  // A PC older than surfaces does not know the field.
  expect(
    await door(400, { error: 'bad_request' }).post('c-000001', 'x', undefined, {
      name: 'a',
    }),
  ).toBe('invalid');
});

test('a surface comes as a ui event, its messages as they are', async () => {
  const page = fixture.uiEvents;
  expect(await door(200, page).events('t', 0)).toEqual(page);
  // Without a list of messages it is not one.
  expect(
    await door(200, {
      events: [
        { n: 1, type: 'ui', messages: 'x' },
        { n: 2, type: 'ui' },
      ],
      next: 2,
      done: false,
    }).events('t', 0),
  ).toEqual({ events: [], next: 2, done: false });
});

test('following a turn', async () => {
  for (const page of fixture.events)
    expect(await door(200, page).events('t', 0)).toEqual(page);
  const { fetch, asked } = answering(200, fixture.events[1]);
  await openDoor(fetch, BASE, 'token').events('t-1', 2);
  expect(asked[0]?.url).toBe(`${BASE}/v1/turns/t-1/events?after=2`);
  // A kind this app does not know is left out, and the count goes on past it.
  expect(
    await door(200, {
      events: [{ n: 4, type: 'sings' }],
      next: 4,
      done: false,
    }).events('t', 3),
  ).toEqual({ events: [], next: 4, done: false });
  expect(await door(404, { error: 'unknown_turn' }).events('t', 0)).toBe(
    'gone',
  );
  expect(await door(410, { error: 'gone' }).events('t', 0)).toBe('gone');
  expect(await door(404, 'not found').events('t', 0)).toBe('lost');
  expect(await door(499, '').events('t', 0)).toBe('lost');
});

test('a request that throws is a lost one', async () => {
  const opened = openDoor(
    async () => {
      throw new Error('network');
    },
    BASE,
    'token',
  );
  expect(await opened.state()).toBe('lost');
  expect(await opened.post('c-000001', 'x')).toBe('lost');
  expect(await opened.events('t', 0)).toBe('lost');
  expect(await opened.cancel('t')).toBe(false);
});

test("the book's routes", async () => {
  const { book } = fixture;
  const history = answering(200, book.history);
  const open = openDoor(history.fetch, BASE, 'token');
  expect(await open.history({ day: '2026-12-13', before: '1.2' })).toEqual({
    lines: book.history.lines.map((l) => ({ ...l, at: Date.parse(l.at) })),
    before: book.history.before,
  });
  expect(history.asked[0]?.url).toBe(
    `${BASE}/v1/history?day=2026-12-13&before=1.2`,
  );
  expect(await door(200, book.days).days()).toEqual(book.days.days);
  const search = answering(200, book.history);
  const words = book.search.request.text;
  await openDoor(search.fetch, BASE, 'token').search(words);
  // Not in the URL.
  expect(search.asked[0]).toMatchObject({
    url: `${BASE}/v1/search`,
    body: book.search.request,
  });
  expect(await door(200, book.memories).memories()).toEqual(
    book.memories.memories.map((m) => ({ ...m, at: Date.parse(m.at) })),
  );
  const forget = answering(200, book.forget.response);
  expect(
    await openDoor(forget.fetch, BASE, 'token').forget(book.forget.request),
  ).toEqual(book.forget.response);
  expect(forget.asked[0]?.body).toEqual(book.forget.request);
  const one = answering(200, book.forgetMemory.response);
  expect(
    await openDoor(one.fetch, BASE, 'token').forget(book.forgetMemory.request),
  ).toEqual(book.forgetMemory.response);
  expect(one.asked[0]?.body).toEqual(book.forgetMemory.request);
  expect(await door(200, book.usage).usage()).toEqual(book.usage);

  expect(await door(404, { error: 'no_memory' }).days()).toBe('none');
  expect(await door(404, { error: 'no_route' }).days()).toBe('none');
  expect(await door(404, 'tunnel').days()).toBe('lost');
  expect(await door(503, { error: 'starting' }).days()).toBe('starting');
  expect(await door(401, { error: 'unauthorized' }).usage()).toBe('removed');
  expect(await door(404, { error: 'unknown' }).forget({ line: 'x' })).toBe(
    'unknown',
  );
  expect(await door(409, { error: 'busy' }).forget({ line: 'x' })).toBe('busy');
  expect(await door(423, { error: 'sleeping' }).forget({ line: 'x' })).toBe(
    'sleeping',
  );
});

// Notifications (docs/connection.md, 「通知」).
const N = fixture.notices;
const P = fixture.push;

test('the notices are read newest first, with what is not seen', async () => {
  const { fetch, asked } = answering(200, N.list.response);
  const page = await openDoor(fetch, BASE, 'token').notices({
    limit: 50,
    before: '1797310200000.4',
  });
  expect(asked[0]?.url).toBe(
    `${BASE}/v1/notices?limit=50&before=1797310200000.4`,
  );
  expect(asked[0]?.method).toBe('GET');
  if (typeof page === 'string') throw new Error(page);
  expect(page.before).toBe('1797310200000.4');
  expect(page.unseen).toBe(2);
  expect(page.notices.map((n) => [n.kind, n.seen, n.sub, n.reason])).toEqual([
    ['reminder', false, 'late', null],
    ['reply', false, null, 'stop'],
    ['reply', true, null, 'failed'],
    ['talk', true, 'meal', null],
  ]);
  // A failed reply has no words; when is a time.
  expect(page.notices[2]?.text).toBeNull();
  expect(page.notices[0]?.at).toBe(Date.parse('2026-12-15T06:00:00.000Z'));
  expect(page.notices[1]?.turnId).toBe('0b0c0d0e-0000-4000-8000-000000000002');
  // Something that is not a notice is passed over.
  const odd = await door(200, {
    notices: [{ ...N.list.response.notices[0], id: '../v1/state' }],
    before: null,
    unseen: 1,
  }).notices();
  expect(odd).toEqual({ notices: [], before: null, unseen: 1 });
  // An older PC, or one with notifications off.
  expect(await door(404, { error: 'no_route' }).notices()).toBe('none');
  expect(await door(401, { error: 'unauthorized' }).notices()).toBe('removed');
  expect(await door(503, { error: 'starting' }).notices()).toBe('starting');
});

test('a notice is taken by its id; a withdrawn one is gone', async () => {
  const id = N.take.response.id;
  const { fetch, asked } = answering(200, N.take.response);
  expect(await openDoor(fetch, BASE, 'token').take(id)).toMatchObject({
    id,
    kind: 'reminder',
    text: '15時から歯医者です。',
  });
  expect(asked[0]).toMatchObject({
    url: `${BASE}/v1/notices/${id}/take`,
    method: 'POST',
  });
  for (const refused of [N.take.withdrawn, N.take.unknown])
    expect(await door(refused.status, refused.body).take(id)).toBe('gone');
  // A tunnel's own 404 is not the PC's word.
  expect(await door(404, 'not found').take(id)).toBe('lost');
  expect(await door(499, '').take(id)).toBe('lost');
});

test('what was seen is told, and the rest is counted', async () => {
  const { fetch, asked } = answering(200, N.seen.response);
  const opened = openDoor(fetch, BASE, 'token');
  expect(await opened.seen(N.seen.request.ids)).toBe(0);
  expect(asked[0]).toMatchObject({
    url: `${BASE}/v1/notices/seen`,
    method: 'POST',
    body: N.seen.request,
  });
  // Nothing to tell: nothing is sent.
  expect(await opened.seen([])).toBeNull();
  expect(asked).toHaveLength(1);
  expect(await door(502, '').seen(['x'])).toBeNull();
});

test('a notice is forgotten, even while she sleeps or talks', async () => {
  const { fetch, asked } = answering(200, N.forget.response);
  expect(await openDoor(fetch, BASE, 'token').forget(N.forget.request)).toEqual(
    N.forget.response,
  );
  expect(asked[0]?.body).toEqual(N.forget.request);
  const { unknown, oldPc } = N.forget;
  expect(
    await door(unknown.status, unknown.body).forget(N.forget.request),
  ).toBe('unknown');
  expect(await door(oldPc.status, oldPc.body).forget(N.forget.request)).toBe(
    'none',
  );
});

test('the phone tells the PC where to send, and stops it', async () => {
  const { request, response, off, notOffered } = P.register;
  const { fetch, asked } = answering(200, response);
  expect(await openDoor(fetch, BASE, 'token').register(request.token)).toEqual({
    on: true,
  });
  expect(asked[0]).toMatchObject({
    url: `${BASE}/v1/push`,
    method: 'PUT',
    headers: { Authorization: 'Bearer token' },
    body: request,
  });
  expect(await door(200, off[0]).register(request.token)).toEqual({
    on: false,
    reason: 'no_key',
  });
  expect(await door(200, off[1]).register(request.token)).toEqual({
    on: false,
    reason: 'unhealthy',
  });
  expect(
    await door(notOffered.status, notOffered.body).register(request.token),
  ).toBe('none');
  expect(await door(502, '').register(request.token)).toBe('lost');

  const gone = answering(200, P.unregister.response);
  expect(await openDoor(gone.fetch, BASE, 'token').unregister()).toBe(true);
  expect(gone.asked[0]).toMatchObject({
    url: `${BASE}/v1/push`,
    method: 'DELETE',
  });
  const { status, body } = P.unregister.notOffered;
  // Nothing to stop is stopped.
  expect(await door(status, body).unregister()).toBe(true);
  expect(await door(499, '').unregister()).toBe(false);
});

test('the test notification, and why it could not be sent', async () => {
  const t = P.test;
  const { fetch, asked } = answering(200, t.response);
  expect(await openDoor(fetch, BASE, 'token').testPush()).toEqual({ sent: 1 });
  expect(asked[0]).toMatchObject({
    url: `${BASE}/v1/push/test`,
    method: 'POST',
  });
  expect(await door(t.off.status, t.off.body).testPush()).toEqual({
    off: 'no_key',
  });
  expect(await door(t.noToken.status, t.noToken.body).testPush()).toBe(
    'no-token',
  );
  expect(await door(t.notOffered.status, t.notOffered.body).testPush()).toBe(
    'none',
  );
});

test('events read out of sight say so', async () => {
  const { fetch, asked } = answering(200, { events: [], next: 2, done: false });
  const opened = openDoor(fetch, BASE, 'token');
  await opened.events('t1', 2, false);
  await opened.events('t1', 2);
  expect(asked.map((a) => a.url.split('?')[1])).toEqual([
    fixture.eventsShown.query,
    'after=2',
  ]);
});

test('a request that came to nothing says what it was', async () => {
  expect(await door(502, {}).state()).toBe('lost');
  expect(lostWords()).toBe('通信エラー: HTTP 502');
  expect(await door(500, { error: 'oops' }).apps()).toBe('lost');
  expect(failureWords(lastFailure())).toBe('HTTP 500 oops');
  expect(await door(200, {}).job('j')).toBe('lost');
  expect(failureWords(lastFailure())).toBe('応答の形式エラー（HTTP 200）');
  // The Android host's no-answer: 499, its text the exception.
  const host: Fetch = async () => ({
    status: 499,
    statusText: 'javax.net.ssl.SSLHandshakeException: Chain validation failed',
    text: async () => '',
  });
  expect(await openDoor(host, BASE, 't').state()).toBe('lost');
  expect(failureWords(lastFailure())).toBe(
    'TLS エラー（SSLHandshakeException）',
  );
  const thrown: Fetch = async () => {
    throw new Error('java.net.UnknownHostException: Unable to resolve host');
  };
  expect(await openDoor(thrown, BASE, 't').state()).toBe('lost');
  expect(failureWords(lastFailure())).toBe(
    '名前解決エラー（DNS）（UnknownHostException）',
  );
  expect(failureWords({ kind: 'timeout', seconds: 12 })).toBe(
    '応答タイムアウト（12 秒）',
  );
  // A list route's 'starting' is said as its status too.
  expect(await door(503, { error: 'starting' }).apps()).toBe('starting');
  expect(failureWords(lastFailure())).toBe('HTTP 503 starting');
  // The host's open of a mini-app says its own (AppDoor.kt).
  expect(readLost('http:502')).toEqual({
    kind: 'http',
    status: 502,
    error: null,
  });
  expect(readLost('http:404:no_route')).toEqual({
    kind: 'http',
    status: 404,
    error: 'no_route',
  });
  expect(
    failureWords(readLost('net:SocketTimeoutException') ?? lastFailure()),
  ).toBe('接続タイムアウト（SocketTimeoutException）');
  expect(readLost('x')).toBeNull();
});

test('pairing says the cause', async () => {
  expect(pairWords('wrong')).toBe('コードが一致しません（HTTP 403 wrong）');
  expect(
    await pair(answering(400, { error: 'origin' }).fetch, BASE, '1', 'p'),
  ).toBe('rejected');
  expect(pairWords('rejected')).toBe('PC に拒否されました（HTTP 400 origin）');
});
