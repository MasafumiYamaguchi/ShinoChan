// The fake door's room (docs/connection.md, 「部屋を見る」): a made-up 1280x800 desktop with a
// window, bars like text and a block that moves, sent as PNG rects. Nothing is looked at.
//
//   room       as at the start          roomwork   she is working there
//   roombusy   429 room_busy            roomauth   502 room_auth
//   roomlost   the screens being watched end (lost), then 502 room_unreachable
// Only for a phone that said room=1: any other is told 404 no_route and has no `room`.
import { deflateSync } from 'node:zlib';

export const WIDTH = 1280;
export const HEIGHT = 800;
const BLOCK = 96;
const FRAME_MS = 200;
const PING_MS = 10_000;
const MAX_VIEWERS = 3;

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

/** A PNG (RGB 8 bit) of w x h; rgb: w*h*3 bytes. */
export function png(w, h, rgb) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  // Each line begins with its filter (none).
  const lines = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    rgb.copy(lines, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(lines, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// The desktop without the block: rects, later ones on top.
const SCENE = [
  [0, 0, WIDTH, HEIGHT, [52, 84, 110]],
  [0, HEIGHT - 40, WIDTH, 40, [30, 32, 38]],
  [180, 90, 820, 560, [244, 244, 240]],
  [180, 90, 820, 36, [70, 74, 92]],
  [964, 100, 24, 16, [214, 90, 80]],
  ...Array.from({ length: 12 }, (_, i) => [
    220,
    160 + i * 34,
    300 + ((i * 137) % 420),
    14,
    [90, 90, 100],
  ]),
];

/** One part of the desktop, the block at bx, by. */
function part(x, y, w, h, bx, by) {
  const out = Buffer.alloc(w * h * 3);
  for (const [rx, ry, rw, rh, colour] of [
    ...SCENE,
    [bx, by, BLOCK, BLOCK, [240, 170, 40]],
  ]) {
    const left = Math.max(x, rx);
    const right = Math.min(x + w, rx + rw);
    if (right <= left) continue;
    for (let at = Math.max(y, ry); at < Math.min(y + h, ry + rh); at++)
      out.fill(
        Buffer.from(colour),
        ((at - y) * w + left - x) * 3,
        ((at - y) * w + right - x) * 3,
      );
  }
  return out;
}

const message = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(5);
  head[0] = type;
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
};
const pair = (a, b) => {
  const out = Buffer.alloc(4);
  out.writeUInt16BE(a, 0);
  out.writeUInt16BE(b, 2);
  return out;
};
const rect = (x, y, w, h, bx, by) =>
  message(2, pair(x, y), png(w, h, part(x, y, w, h, bx, by)));

const blockAt = (ms) => {
  const step = Math.floor(ms / FRAME_MS);
  const span = WIDTH - BLOCK;
  const far = (step * 24) % (2 * span);
  return [far > span ? 2 * span - far : far, 660];
};

export function createRoom({ HttpError, log, canRoom, enabled = true }) {
  let working = false;
  let refuse = null; // [status, code]
  const viewers = new Set(); // end(reason)

  function end(reason) {
    for (const close of [...viewers]) close(reason);
  }

  function forWord(text) {
    const word = /^([a-z]+)/.exec(text.trim())?.[1] ?? '';
    if (word === 'room') [working, refuse] = [false, null];
    if (word === 'roomwork') working = true;
    if (word === 'roombusy') refuse = [429, 'room_busy'];
    if (word === 'roomauth') refuse = [502, 'room_auth'];
    if (word === 'roomlost') {
      refuse = [502, 'room_unreachable'];
      end('lost');
    }
  }

  // What GET /v1/state says of it: null when this phone is told nothing.
  const state = (device) => (enabled && canRoom(device) ? { working } : null);

  function stream(res) {
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'cache-control': 'no-store',
    });
    let [bx, by] = blockAt(Date.now());
    res.write(message(1, pair(WIDTH, HEIGHT)));
    res.write(rect(0, 0, WIDTH, HEIGHT, bx, by));
    res.write(message(3));
    // Not while the phone's side is full: the next picture has what changed meanwhile.
    const frames = setInterval(() => {
      if (res.writableNeedDrain) return;
      const [x, y] = blockAt(Date.now());
      if (x === bx && y === by) return;
      const left = Math.min(x, bx);
      const width = Math.abs(x - bx) + BLOCK;
      [bx, by] = [x, y];
      res.write(rect(left, y, width, BLOCK, x, y));
      res.write(message(3));
    }, FRAME_MS);
    const pings = setInterval(() => res.write(message(4)), PING_MS);
    const stop = () => {
      clearInterval(frames);
      clearInterval(pings);
      viewers.delete(close);
      log(`room closed (${viewers.size} watching)`);
    };
    const close = (reason) => {
      clearInterval(frames);
      clearInterval(pings);
      res.end(message(5, Buffer.from(reason)));
    };
    viewers.add(close);
    res.once('close', stop);
    log(`room open (${viewers.size} watching)`);
  }

  // true: the answer is under way. null: not this route.
  function route(res, key, device, starting) {
    if (key !== 'GET /v1/room/screen') return null;
    if (!state(device)) throw new HttpError(404, 'no_route');
    if (starting) throw new HttpError(503, 'starting');
    if (refuse) throw new HttpError(...refuse);
    if (viewers.size >= MAX_VIEWERS) throw new HttpError(429, 'room_busy');
    stream(res);
    return true;
  }

  return {
    route,
    forWord,
    state,
    end,
    get viewers() {
      return viewers.size;
    },
  };
}
