import { expect, test } from '@rstest/core';

import { codeDigits, groupCode, parsePlace } from '../door/address';
import { type Fetch, openDoor, pair } from '../door/client';
import fixture from './fixtures/door-v1.json';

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
    });
  }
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
  expect(await door(413, {}).post('c-000001', 'x')).toBe('invalid');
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
