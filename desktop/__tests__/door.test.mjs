import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@rstest/core';

import {
  API_HEADER,
  apiAllowed,
  createLink,
  forward,
  presses,
  RETRY_MS,
  routeOf,
  sendTo,
} from '../door.mjs';
import { createKeep } from '../keep.mjs';
import { orientationOf, textFile, upright, within } from '../pick.mjs';

const PORT = 47123;
const at = (path) => `http://127.0.0.1:${PORT}${path}`;
const ID = '01234567-89ab-cdef-0123-456789abcdef';
const HASH = 'a'.repeat(64);

test('only the app itself and the PC’s /v1 are answered', () => {
  expect(routeOf(at('/desk/index.html'), PORT)).toBe('page');
  expect(routeOf(at('/static/js/client.js'), PORT)).toBe('page');
  expect(routeOf(at('/desk/api/ShinoKeep/get'), PORT)).toBe('api');
  expect(routeOf(at('/v1/turns'), PORT)).toBe('door');
  for (const url of [
    at('/v1/pair'),
    at('/v1/pair/'),
    at('/v1/PAIR'),
    at('/v1/%70air'),
    at('/v1//pair'),
    at('/'),
    at('/other'),
    'http://127.0.0.1:1/v1/state',
    `http://localhost:${PORT}/v1/state`,
    'http://example.com/',
    `https://127.0.0.1:${PORT}/v1/state`,
    `http://user@127.0.0.1:${PORT}/v1/state`,
    `ws://127.0.0.1:${PORT}/v1/state`,
    'file:///c:/x',
    'not a url',
  ])
    expect(routeOf(url, PORT), url).toBe('refused');
  // Dots are taken out before anything is decided.
  expect(routeOf(at('/desk/../v1/pair'), PORT)).toBe('refused');
});

test('/desk/api takes a POST with this run’s header only', () => {
  const headers = new Headers({ [API_HEADER]: 'key' });
  expect(apiAllowed('POST', headers, 'key')).toBe(true);
  expect(apiAllowed('GET', headers, 'key')).toBe(false);
  expect(apiAllowed('POST', headers, 'other')).toBe(false);
  expect(apiAllowed('POST', new Headers(), 'key')).toBe(false);
  expect(apiAllowed('POST', new Headers(), '')).toBe(false);
});

// A send that notes what it was asked and answers from a list.
function fakeSend(...answers) {
  const asked = [];
  const send = async (ask) => {
    asked.push(ask);
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (next instanceof Error) throw next;
    const [status, body = {}] = next;
    return {
      status,
      headers: { 'content-type': 'application/json', 'set-cookie': 'a=b' },
      body: JSON.stringify(body),
    };
  };
  return { send, asked };
}

test('forwarding puts the real token in and leaves the page’s headers', async () => {
  const { send, asked } = fakeSend([200]);
  const answer = await forward(
    {
      method: 'POST',
      url: at('/v1/turns?x=1'),
      headers: new Headers({
        authorization: 'Bearer desktop',
        origin: at(''),
        referer: at('/desk/index.html'),
        cookie: 'a=b',
        'x-shino-surface': 'confirm',
        'x-shino-can': 'undo=1',
        'content-type': 'application/json',
      }),
      body: Buffer.from('{}'),
    },
    { send, token: () => 'real', onRemoved: () => {} },
  );
  expect(asked[0].path).toBe('/v1/turns?x=1');
  expect(asked[0].headers).toEqual({
    authorization: 'Bearer real',
    'x-shino-can': 'undo=1',
    'content-type': 'application/json',
  });
  expect(Object.keys(answer.headers)).toEqual([
    'content-type',
    'cache-control',
  ]);
});

test('a 401 says which token the PC does not know; no answer is a 502', async () => {
  const removed = [];
  const request = { method: 'GET', url: at('/v1/state') };
  const ask = (send) =>
    forward(
      { ...request, headers: new Headers() },
      { send, token: () => 'real', onRemoved: (t) => removed.push(t) },
    );
  expect((await ask(fakeSend([401]).send)).status).toBe(401);
  expect(removed).toEqual(['real']);
  expect((await ask(fakeSend(new Error('x')).send)).status).toBe(502);
});

// A stream with no length that never ends by itself, as the room's screen.
for (const [how, stop] of [
  ['an abort', (given) => given.abort()],
  ['its body given up', (_, body) => body.destroy()],
])
  test(`a stream goes on piece by piece, and ${how} closes the PC's side`, async () => {
    let closed;
    let more;
    const gone = new Promise((r) => {
      closed = r;
    });
    const server = createServer((_, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.write('one');
      more = () => res.write('two');
      res.on('close', () => closed(res.writableFinished));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const given = new AbortController();
    const answer = await forward(
      {
        method: 'GET',
        url: at('/v1/room/screen'),
        headers: new Headers(),
        signal: given.signal,
      },
      {
        send: sendTo(server.address().port),
        token: () => 'real',
        onRemoved: () => {},
      },
    );
    answer.body.on('error', () => {});
    const next = () => new Promise((r) => answer.body.once('data', r));
    // Before the end, which never comes.
    expect(String(await next())).toBe('one');
    more();
    expect(String(await next())).toBe('two');
    stop(given, answer.body);
    expect(await gone).toBe(false);
    server.close();
  });

test('every press carries the confirm mark, as SendDoor does', async () => {
  const { send, asked } = fakeSend([200, { status: 'done' }]);
  const press = presses({ send, token: () => 'real', onRemoved: () => {} });
  expect(await press.undo(ID)).toEqual([200, '{"status":"done"}']);
  await press.continueToday(ID);
  await press.hold(ID, 'yes', HASH);
  await press.holdBatch('no', JSON.stringify([{ id: ID, hash: HASH, x: 1 }]));
  await press.job(ID, 'stop');
  expect(asked.map((a) => [a.method, a.path, a.body])).toEqual([
    ['POST', `/v1/undos/${ID}`, '{}'],
    ['POST', '/v1/usage/continue-today', `{"requestId":"${ID}"}`],
    ['POST', `/v1/holds/${ID}`, `{"answer":"yes","hash":"${HASH}"}`],
    [
      'POST',
      '/v1/holds/batch',
      `{"answer":"no","items":[{"id":"${ID}","hash":"${HASH}"}]}`,
    ],
    ['POST', `/v1/jobs/${ID}/stop`, '{}'],
  ]);
  for (const a of asked)
    expect(a.headers).toEqual({
      authorization: 'Bearer real',
      'content-type': 'application/json',
      'x-shino-surface': 'confirm',
    });
});

test('a press that is not one is not sent; no answer is 499', async () => {
  const { send, asked } = fakeSend([200]);
  const press = presses({ send, token: () => 'real', onRemoved: () => {} });
  const bad = [400, '{"error":"bad_request"}'];
  expect(await press.undo('../sends/x')).toEqual(bad);
  expect(await press.hold(ID, 'maybe', HASH)).toEqual(bad);
  expect(await press.holdBatch('yes', '[]')).toEqual(bad);
  expect(await press.holdBatch('yes', 'x')).toEqual(bad);
  expect(await press.job(ID, 'delete')).toEqual(bad);
  expect(asked).toHaveLength(0);
  const none = presses({ send, token: () => null, onRemoved: () => {} });
  expect(await none.undo(ID)).toEqual([499, 'unlinked']);
  const refused = Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
  const off = presses({
    send: fakeSend(refused).send,
    token: () => 'real',
    onRemoved: () => {},
  });
  expect(await off.undo(ID)).toEqual([499, 'ECONNREFUSED']);
});

function linkWith({ token = null, answers = [[200]], code = '12345678' }) {
  const states = [];
  const waits = [];
  const codes = [];
  let kept = token;
  const { send, asked } = fakeSend(...answers);
  const link = createLink({
    send,
    tokens: {
      get: () => kept,
      set: (t) => {
        kept = t;
      },
      drop: () => {
        kept = null;
      },
    },
    askCode: async (ms) => {
      codes.push(ms);
      return code;
    },
    onState: (s) => states.push(s),
    sleep: async (ms) => waits.push(ms),
  });
  return { link, states, asked, waits, codes, token: () => kept };
}
const down = () => Object.assign(new Error('x'), { code: 'ECONNREFUSED' });

test('pairing: the code from the tray, as デスクトップ', async () => {
  const t = linkWith({ answers: [[200, { token: 'new' }]] });
  await t.link.start();
  expect(t.codes).toEqual([60_000]);
  expect(JSON.parse(t.asked[0].body)).toEqual({
    code: '12345678',
    deviceName: 'デスクトップ',
  });
  expect(t.token()).toBe('new');
  expect(t.states.at(-1)).toEqual({ kind: 'ready' });
});

test('pairing: refused or starting is tried again, not a failure', async () => {
  const t = linkWith({
    answers: [down(), [503, { error: 'starting' }], [200, { token: 'new' }]],
  });
  await t.link.start();
  expect(t.waits).toEqual([RETRY_MS, RETRY_MS]);
  expect(t.states.every((s) => s.kind !== 'failed')).toBe(true);
  expect(t.token()).toBe('new');
});

test('pairing failures name their cause', async () => {
  const cause = async (options) => {
    const t = linkWith(options);
    await t.link.start();
    return t.states.at(-1).cause;
  };
  expect(await cause({ code: null })).toBe('タイムアウト');
  expect(await cause({ answers: [[403, { error: 'wrong' }]] })).toBe(
    'HTTP 403 wrong',
  );
  expect(await cause({ answers: [[429, { error: 'over' }]] })).toBe(
    'HTTP 429 over',
  );
  expect(
    await cause({
      answers: [Object.assign(new Error('x'), { code: 'ETIMEDOUT' })],
    }),
  ).toBe('タイムアウト');
});

test('with a token: shown, unless the PC says 401', async () => {
  const ok = linkWith({ token: 't' });
  await ok.link.start();
  expect([ok.codes, ok.states]).toEqual([[], [{ kind: 'ready' }]]);
  const off = linkWith({ token: 't', answers: [down()] });
  await off.link.start();
  expect([off.codes, off.states]).toEqual([[], [{ kind: 'ready' }]]);
  const removed = linkWith({
    token: 't',
    answers: [[401], [200, { token: 'new' }]],
  });
  await removed.link.start();
  expect(removed.codes).toEqual([60_000]);
  expect(removed.token()).toBe('new');
});

test('the page gets a stand-in, never the token', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shino-keep-'));
  const crypt = {
    encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 7)),
    decryptString: (b) => Buffer.from([...b].map((x) => x ^ 7)).toString(),
  };
  const keep = createKeep({ file: join(dir, 'keep.json'), crypt });
  expect(keep.get('door', PORT)).toBeNull();
  keep.tokens.set('secret');
  expect(JSON.parse(keep.get('door', PORT))).toEqual({
    place: at(''),
    token: 'desktop',
  });
  expect(keep.get('token', PORT)).toBeNull();
  expect(keep.set('door', 'x')).toBe(false);
  expect(keep.set('theme', 'dark')).toBe(true);
  const again = createKeep({ file: join(dir, 'keep.json'), crypt });
  expect([again.get('theme', PORT), again.tokens.get()]).toEqual([
    'dark',
    'secret',
  ]);
  // An older one the PC refused does not take a newer one.
  again.tokens.drop('older');
  expect(again.tokens.get()).toBe('secret');
  again.remove('door');
  expect(again.get('door', PORT)).toBeNull();
  rmSync(dir, { recursive: true, force: true });
});

test('chosen files: the refusals and sizes of the Android host', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shino-pick-'));
  const file = async (name, bytes) => {
    writeFileSync(join(dir, name), bytes);
    return textFile(join(dir, name));
  };
  expect(await file('a.txt', '\uFEFFこんにちは')).toEqual([
    'a.txt',
    'こんにちは',
    null,
  ]);
  expect((await file('b.md', 'x'.repeat(64 * 1024)))[2]).toBeNull();
  expect((await file('c.md', 'x'.repeat(64 * 1024 + 1)))[2]).toBe('too-big');
  expect((await file('d.txt', Buffer.from([0x82, 0xa0])))[2]).toBe('not-text');
  expect((await file('e.txt', 'a\0b'))[2]).toBe('not-text');
  expect((await file('f.exe', 'a'))[2]).toBe('not-text');
  expect((await textFile(join(dir, 'gone.txt')))[2]).toBe('unreadable');
  rmSync(dir, { recursive: true, force: true });
  expect(within(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
});

test('a picture is turned as its camera was held, on white', () => {
  const exif = (orientation) => {
    const tiff = Buffer.from('4d4d002a0000000800010112000300000001', 'hex');
    const app1 = Buffer.concat([
      Buffer.from('Exif\0\0', 'latin1'),
      tiff,
      Buffer.from([0, orientation, 0, 0]),
    ]);
    const size = Buffer.alloc(2);
    size.writeUInt16BE(app1.length + 2);
    return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), size, app1]);
  };
  expect(orientationOf(exif(6))).toBe(6);
  expect(orientationOf(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBe(1);
  // Two pixels side by side: a clear one, then a black one.
  const pixels = Buffer.from([0, 0, 0, 0, 0, 0, 0, 255]);
  const turned = upright(pixels, 2, 1, 6);
  expect([turned.width, turned.height]).toEqual([1, 2]);
  expect([...turned.pixels]).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
});
