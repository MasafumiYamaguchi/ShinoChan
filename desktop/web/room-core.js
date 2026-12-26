// The pure part of the room's viewer (docs/connection.md, 「部屋を見る」): the framing of
// GET /v1/room/screen, and where the picture sits in its box. No DOM, so tested by itself.

export const MAX_LENGTH = 16 * 1024 * 1024;
export const MAX_SIDE = 4096;
export const MAX_ZOOM = 6;

const bad = () => new Error('bad_frame');

function message(type, body) {
  const at = new DataView(body.buffer, body.byteOffset, body.byteLength);
  if (type === 1) {
    if (body.length !== 4) throw bad();
    const w = at.getUint16(0);
    const h = at.getUint16(2);
    if (!w || !h || w > MAX_SIDE || h > MAX_SIDE) throw bad();
    return { type: 'size', w, h };
  }
  if (type === 2) {
    if (body.length <= 4) throw bad();
    return {
      type: 'rect',
      x: at.getUint16(0),
      y: at.getUint16(2),
      png: body.subarray(4),
    };
  }
  if (type === 3) return { type: 'frame' };
  if (type === 4) return { type: 'ping' };
  if (type === 5)
    return {
      type: 'end',
      reason: String.fromCharCode(...body.subarray(0, 32)),
    };
  // One this app does not know yet.
  return null;
}

/**
 * push(chunk) gives the messages that are whole now, however the stream was cut. A length
 * over 16 MiB, or a known message of the wrong shape, throws.
 */
export function createFrames() {
  const parts = [];
  let held = 0;
  let head = null; // {type, length}

  const take = (n) => {
    const out = new Uint8Array(n);
    let at = 0;
    while (at < n) {
      const part = parts[0];
      const some = Math.min(part.length, n - at);
      out.set(part.subarray(0, some), at);
      at += some;
      if (some === part.length) parts.shift();
      else parts[0] = part.subarray(some);
    }
    held -= n;
    return out;
  };

  return {
    push(chunk) {
      if (chunk.length) parts.push(chunk);
      held += chunk.length;
      const out = [];
      for (;;) {
        if (!head) {
          if (held < 5) return out;
          const bytes = take(5);
          const length = new DataView(bytes.buffer).getUint32(1);
          if (length > MAX_LENGTH) throw bad();
          head = { type: bytes[0], length };
        }
        if (held < head.length) return out;
        const said = message(head.type, take(head.length));
        head = null;
        if (said) out.push(said);
      }
    },
  };
}

const within = (v, low, high) => Math.min(high, Math.max(low, v));

/**
 * Where the picture is in a box of CSS pixels, its shape kept. view: {zoom, x, y}; box and
 * picture: {w, h}. A side that fits is centred (up and down: at the top, where `top`); a
 * longer one never leaves a gap.
 */
export function place(view, box, picture, top = false) {
  const zoom = within(view.zoom, 1, MAX_ZOOM);
  const scale = Math.min(box.w / picture.w, box.h / picture.h) * zoom;
  const w = picture.w * scale;
  const h = picture.h * scale;
  return {
    zoom,
    x: w <= box.w ? (box.w - w) / 2 : within(view.x, box.w - w, 0),
    y: h > box.h ? within(view.y, box.h - h, 0) : top ? 0 : (box.h - h) / 2,
    w,
    h,
  };
}

/** Zooms by factor, the point of the picture under (px, py) staying there. */
export function zoomAt(view, factor, px, py, box, picture, top = false) {
  const was = place(view, box, picture, top);
  const zoom = within(was.zoom * factor, 1, MAX_ZOOM);
  const by = zoom / was.zoom;
  return place(
    { zoom, x: px - (px - was.x) * by, y: py - (py - was.y) * by },
    box,
    picture,
    top,
  );
}
