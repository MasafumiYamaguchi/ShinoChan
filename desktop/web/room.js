// The desktop host's <shino-room> (docs/desktop-host.md): her room's picture, which reads
// GET /v1/room/screen and draws it on a canvas. It only watches; the bar, the conversation
// and the words are the page's (src/screens/Room.tsx). Placed, it connects; removed or
// minimised, it lets go. It says how things are in its `state` event: {state, words}. The
// request goes as the page's own do: with the stand-in, which the main process swaps for the
// token.
import { createFrames, place, zoomAt } from './room-core.js';

const SILENCE_MS = 25_000;
const AGAIN_MS = 2_000;

const LOST = '接続が切れました';
const ERRORS = {
  room_unreachable: '部屋につながりません（room_unreachable）',
  room_auth: '部屋のパスワードが違います（room_auth）',
  room_busy: 'ほかの画面で開いています（429）',
  no_route: 'この PC では部屋を見られません（404）',
  starting: 'しのは起動中です（503）',
  unauthorized: '接続が解除されました（401）',
};

const STYLE = `
:host { display: block; overflow: hidden; }
canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: grab;
}
canvas:active { cursor: grabbing; }
`;

let hidden = false;
// The ones on the page.
const placed = new Set();

// Minimised or hidden: nothing is asked for; back again, it starts over.
export function roomShown(on) {
  hidden = !on;
  for (const room of placed) room.shown(on);
}

/** onPlaced(true): one is on the page; (false): none is any more. */
export function defineRoom(onPlaced) {
  customElements.define(
    'shino-room',
    class extends HTMLElement {
      static observedAttributes = ['align', 'attempt'];

      connectedCallback() {
        this.room ??= createRoom(this);
        placed.add(this.room);
        onPlaced(true);
        this.room.start();
      }

      disconnectedCallback() {
        this.room.stop();
        placed.delete(this.room);
        onPlaced(placed.size > 0);
      }

      attributeChangedCallback(name, was, now) {
        if (!this.isConnected || was === now) return;
        if (name === 'attempt') this.room.again();
        else this.room.draw();
      }
    },
  );
}

function createRoom(host) {
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '部屋の画面');
  root.append(style, canvas);

  // back: the rects as they come; front: the last whole picture, the only one shown.
  const l = {
    back: document.createElement('canvas'),
    front: document.createElement('canvas'),
    picture: null,
    dirty: [],
    view: { zoom: 1, x: 0, y: 0 },
    stop: null,
    silence: 0,
    again: 0,
    drawing: false,
  };
  const resized = new ResizeObserver(() => draw());

  // Ends the connection there is, and the clocks.
  function drop() {
    clearTimeout(l.silence);
    clearTimeout(l.again);
    l.stop?.abort();
    l.stop = null;
  }

  const say = (state, words = '') =>
    host.dispatchEvent(new CustomEvent('state', { detail: { state, words } }));

  function fail(words) {
    drop();
    l.picture = null;
    draw();
    say('failed', words);
  }

  async function connect() {
    drop();
    const stop = new AbortController();
    l.stop = stop;
    l.dirty = [];
    const mine = () => l.stop === stop;
    // A picture was there on this connection: a drop is worth one try by itself.
    let live = false;
    const lost = () => {
      if (!mine()) return;
      if (!live) return fail(LOST);
      drop();
      say('again');
      l.again = setTimeout(connect, AGAIN_MS);
    };
    const hear = () => {
      clearTimeout(l.silence);
      l.silence = setTimeout(lost, SILENCE_MS);
    };
    // Over a picture that is still there, it is one more try.
    say(l.picture ? 'again' : 'connecting');
    hear();
    try {
      const answer = await fetch('/v1/room/screen', {
        // No X-Shino-Can: the PC keeps a device's last word, and the page's whole one stands.
        headers: { authorization: 'Bearer desktop' },
        signal: stop.signal,
      });
      if (!mine()) return;
      if (answer.status !== 200) {
        const body = await answer.json().catch(() => null);
        if (!mine()) return;
        const known = ERRORS[body?.error];
        return fail(
          known ?? (body ? `${LOST}（HTTP ${answer.status}）` : LOST),
        );
      }
      const frames = createFrames();
      const reader = answer.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (!mine()) return;
        if (done) return lost();
        hear();
        for (const said of frames.push(value)) {
          if (said.type === 'end') {
            // Unpaired at the PC: trying again cannot help.
            if (said.reason === 'removed') return fail(ERRORS.unauthorized);
            return lost();
          }
          if (said.type === 'size') resize(said);
          else if (said.type === 'rect') {
            if (!l.picture) continue;
            const bitmap = await createImageBitmap(
              new Blob([said.png], { type: 'image/png' }),
            );
            if (!mine()) return bitmap.close();
            l.back.getContext('2d').drawImage(bitmap, said.x, said.y);
            l.dirty.push([said.x, said.y, bitmap.width, bitmap.height]);
            bitmap.close();
          } else if (said.type === 'frame' && l.picture) {
            const to = l.front.getContext('2d');
            for (const [x, y, w, h] of l.dirty)
              to.drawImage(l.back, x, y, w, h, x, y, w, h);
            l.dirty = [];
            // Said once: the page has nothing to do at each frame.
            if (!live) say('live');
            live = true;
            draw();
          }
        }
      }
    } catch {
      lost();
    }
  }

  // The first size, or another: the picture starts empty.
  function resize({ w, h }) {
    if (l.picture?.w !== w || l.picture?.h !== h)
      l.view = { zoom: 1, x: 0, y: 0 };
    l.picture = { w, h };
    for (const canvas of [l.back, l.front]) {
      canvas.width = w;
      canvas.height = h;
    }
    l.dirty = [];
  }

  const box = () => ({ w: host.clientWidth, h: host.clientHeight });
  const top = () => host.getAttribute('align') === 'top';

  // At most once a screen's refresh, and only when something changed.
  function draw() {
    if (l.drawing) return;
    l.drawing = true;
    requestAnimationFrame(() => {
      l.drawing = false;
      const { w, h } = box();
      const dpr = window.devicePixelRatio || 1;
      const wide = Math.round(w * dpr);
      const high = Math.round(h * dpr);
      if (canvas.width !== wide) canvas.width = wide;
      if (canvas.height !== high) canvas.height = high;
      const to = canvas.getContext('2d');
      to.clearRect(0, 0, wide, high);
      if (!l.picture || !wide || !high) return;
      const at = place(l.view, { w, h }, l.picture, top());
      l.view = at;
      canvas.dataset.zoom = at.zoom.toFixed(2);
      to.drawImage(l.front, at.x * dpr, at.y * dpr, at.w * dpr, at.h * dpr);
    });
  }

  // The new view, drawn when it moved.
  function move(next) {
    const was = l.view;
    l.view = next;
    if (was.zoom !== next.zoom || was.x !== next.x || was.y !== next.y) draw();
  }

  function gestures() {
    let held = null;
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (!l.picture) return;
        const at = canvas.getBoundingClientRect();
        move(
          zoomAt(
            l.view,
            Math.exp(-e.deltaY * 0.002),
            e.clientX - at.left,
            e.clientY - at.top,
            box(),
            l.picture,
            top(),
          ),
        );
      },
      { passive: false },
    );
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      held = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!held || !l.picture) return;
      const { view: at } = l;
      move(
        place(
          {
            zoom: at.zoom,
            x: at.x + e.clientX - held.x,
            y: at.y + e.clientY - held.y,
          },
          box(),
          l.picture,
          top(),
        ),
      );
      held = { x: e.clientX, y: e.clientY };
    });
    for (const end of ['pointerup', 'pointercancel'])
      canvas.addEventListener(end, () => {
        held = null;
      });
    canvas.addEventListener('dblclick', () => {
      if (l.picture)
        move(place({ zoom: 1, x: 0, y: 0 }, box(), l.picture, top()));
    });
  }

  gestures();

  return {
    draw,
    start() {
      resized.observe(host);
      draw();
      if (!hidden) connect();
    },
    stop() {
      resized.disconnect();
      drop();
    },
    // 再試行: whatever there is goes.
    again() {
      drop();
      l.picture = null;
      draw();
      if (!hidden) connect();
    },
    shown(on) {
      if (on) connect();
      else drop();
    },
  };
}
