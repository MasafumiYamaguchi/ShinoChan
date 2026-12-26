import { request } from 'node:http';
import { inflateSync } from 'node:zlib';

import { expect, test } from '@rstest/core';

import { createDoor } from '../../scripts/fake-door.mjs';
import { createFrames, MAX_LENGTH, place, zoomAt } from '../web/room-core.js';

// The room's viewer without a window: the framing, the view, and the fake door's stream.

const message = (type, body = []) => {
  const out = new Uint8Array(5 + body.length);
  out[0] = type;
  new DataView(out.buffer).setUint32(1, body.length);
  out.set(body, 5);
  return out;
};
const join = (...parts) => new Uint8Array(Buffer.concat(parts));
const SAMPLE = join(
  message(1, [5, 0, 3, 32]),
  message(2, [0, 10, 1, 0, 7, 8, 9]),
  message(9, [1, 2, 3]),
  message(3),
  message(4),
  message(5, [...Buffer.from('lost')]),
);
const SAID = [
  { type: 'size', w: 1280, h: 800 },
  { type: 'rect', x: 10, y: 256, png: new Uint8Array([7, 8, 9]) },
  { type: 'frame' },
  { type: 'ping' },
  { type: 'end', reason: 'lost' },
];

test('the framing, however the stream is cut; unknown types are passed over', () => {
  for (const size of [1, 2, 3, 5, 7, 11, SAMPLE.length]) {
    const frames = createFrames();
    const said = [];
    for (let at = 0; at < SAMPLE.length; at += size)
      said.push(...frames.push(SAMPLE.slice(at, at + size)));
    expect(said, `chunks of ${size}`).toEqual(SAID);
  }
});

test('a length over 16 MiB or a wrong shape ends it', () => {
  const head = (type, length) => {
    const out = new Uint8Array(5);
    out[0] = type;
    new DataView(out.buffer).setUint32(1, length);
    return out;
  };
  expect(createFrames().push(head(2, MAX_LENGTH))).toEqual([]);
  expect(() => createFrames().push(head(9, MAX_LENGTH + 1))).toThrow();
  expect(() => createFrames().push(message(1, [0, 0, 0, 1]))).toThrow();
  expect(() => createFrames().push(message(1, [16, 1, 0, 1]))).toThrow();
  expect(() => createFrames().push(message(2, [0, 0, 0, 0]))).toThrow();
});

const BOX = { w: 400, h: 600 };
const PICTURE = { w: 1280, h: 800 };

test('the picture keeps its shape, centred, and is never dragged off', () => {
  expect(place({ zoom: 1, x: 99, y: -99 }, BOX, PICTURE)).toEqual({
    zoom: 1,
    x: 0,
    y: 175,
    w: 400,
    h: 250,
  });
  const far = place({ zoom: 4, x: -9999, y: 9999 }, BOX, PICTURE);
  expect([far.x, far.y]).toEqual([400 - 1600, 0]);
});

test('with height to spare it stands in the middle, or at the top', () => {
  const view = { zoom: 1, x: 0, y: 0 };
  expect(place(view, BOX, PICTURE, true).y).toBe(0);
  expect(zoomAt(view, 1, 100, 300, BOX, PICTURE, true).y).toBe(0);
  // Zoomed past the height there is none left: the top has no say.
  expect(place({ zoom: 4, x: 0, y: -100 }, BOX, PICTURE, true).y).toBe(-100);
});

test('zoom holds the point under the pointer, from 1 to 6 times', () => {
  const one = place({ zoom: 1, x: 0, y: 0 }, BOX, PICTURE);
  const two = zoomAt(one, 4, 100, 300, BOX, PICTURE);
  // The same place of the picture is at (100, 300) before and after.
  expect((100 - two.x) / two.w).toBeCloseTo((100 - one.x) / one.w);
  expect((300 - two.y) / two.h).toBeCloseTo((300 - one.y) / one.h);
  expect(zoomAt(two, 100, 0, 0, BOX, PICTURE).zoom).toBe(6);
  expect(zoomAt(two, 0.001, 0, 0, BOX, PICTURE)).toEqual(one);
});

async function door(options) {
  const made = createDoor({ trial: true, log: () => {}, ...options });
  await new Promise((r) => made.server.listen(0, '127.0.0.1', r));
  const port = made.server.address().port;
  const ask = (method, path, headers = {}, body) =>
    new Promise((resolve, reject) => {
      const req = request(
        { host: '127.0.0.1', port, method, path, headers },
        resolve,
      );
      req.on('error', reject);
      req.end(body);
    });
  const json = async (...args) => {
    const res = await ask(...args);
    let text = '';
    for await (const part of res) text += part;
    return [res.statusCode, JSON.parse(text)];
  };
  const [, { token }] = await json(
    'POST',
    '/v1/pair',
    { 'content-type': 'application/json' },
    JSON.stringify({ code: made.code, deviceName: 'test' }),
  );
  const auth = (can) => ({
    authorization: `Bearer ${token}`,
    ...(can ? { 'x-shino-can': can } : {}),
  });
  const close = () => {
    made.server.closeAllConnections();
    made.server.close();
  };
  return { ask, json, auth, close };
}

/** The stream, until n frames have come. */
async function watch(res, n) {
  const frames = createFrames();
  const said = [];
  for await (const chunk of res) {
    said.push(...frames.push(chunk));
    if (said.filter((m) => m.type === 'frame').length >= n) break;
  }
  return said;
}

test('the fake door: only for room=1, a picture that moves, three at most', async () => {
  const d = await door();
  try {
    expect(
      (await d.json('GET', '/v1/state', d.auth()))[1].room,
    ).toBeUndefined();
    expect(await d.json('GET', '/v1/room/screen', d.auth())).toEqual([
      404,
      { error: 'no_route' },
    ]);
    expect(
      (await d.json('GET', '/v1/state', d.auth('room=1')))[1].room,
    ).toEqual({ working: false });
    const res = await d.ask('GET', '/v1/room/screen', d.auth('room=1'));
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-length']).toBeUndefined();
    const said = await watch(res, 3);
    expect(said[0]).toEqual({ type: 'size', w: 1280, h: 800 });
    const rects = said.filter((m) => m.type === 'rect');
    expect(rects.length).toBeGreaterThanOrEqual(3);
    // A PNG, RGB 8 bit, of the whole desktop first.
    const first = Buffer.from(rects[0].png);
    expect([first.readUInt32BE(16), first.readUInt32BE(20)]).toEqual([
      1280, 800,
    ]);
    expect([first[24], first[25]]).toEqual([8, 2]);
    const data = first.subarray(41, 41 + first.readUInt32BE(33));
    expect(inflateSync(data).length).toBe((1280 * 3 + 1) * 800);

    const three = [];
    for (let i = 0; i < 3; i++)
      three.push(await d.ask('GET', '/v1/room/screen', d.auth('room=1')));
    expect(three.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(await d.json('GET', '/v1/room/screen', d.auth('room=1'))).toEqual([
      429,
      { error: 'room_busy' },
    ]);
    for (const r of three) r.destroy();
  } finally {
    d.close();
  }
});

test('the fake door without a room', async () => {
  const d = await door({ room: false });
  try {
    expect(
      (await d.json('GET', '/v1/state', d.auth('room=1')))[1].room,
    ).toBeUndefined();
    expect((await d.json('GET', '/v1/room/screen', d.auth('room=1')))[0]).toBe(
      404,
    );
  } finally {
    d.close();
  }
});
