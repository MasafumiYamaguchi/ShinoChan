// The room's viewer of the desktop host (docs/desktop-host.md): a layer over the app's page
// that reads GET /v1/room/screen and draws it on a canvas. It only watches. The request goes
// as the page's own do: with the stand-in, which the main process swaps for the token.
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

const make = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
};

/** view: the page beneath; focused(), focusBox(): the shell's. */
export function createRoom({ view, focused, focusBox }) {
  let layer = null; // everything of one opening
  let hidden = false;

  function open(theme) {
    if (layer) return;
    const root = make('div', `room theme-${theme}`);
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'しのの部屋');
    const bar = make('div', 'room-bar');
    const shut = make('button', 'room-back');
    shut.type = 'button';
    shut.setAttribute('aria-label', '戻る');
    // The page's own chevron-left (src/ui/icons.ts).
    shut.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
    bar.append(shut, make('h1', 'room-title', 'しのの部屋'));
    const area = make('div', 'room-area');
    const canvas = make('canvas', 'room-screen');
    const panel = make('div', 'room-state');
    panel.setAttribute('role', 'status');
    const words = make('p', 'room-words');
    const retry = make('button', 'room-retry', '再試行');
    retry.type = 'button';
    panel.append(words, retry);
    area.append(canvas, panel);
    root.append(bar, area);

    // back: the rects as they come; front: the last whole picture, the only one shown.
    const back = document.createElement('canvas');
    const front = document.createElement('canvas');
    layer = {
      root,
      area,
      canvas,
      panel,
      words,
      retry,
      back,
      front,
      picture: null,
      dirty: [],
      view: { zoom: 1, x: 0, y: 0 },
      from: focused(),
      stop: null,
      silence: 0,
      again: 0,
      drawing: false,
      resized: new ResizeObserver(() => draw()),
    };

    shut.addEventListener('click', close);
    retry.addEventListener('click', connect);
    gestures(canvas);
    view.inert = true;
    document.body.append(root);
    layer.resized.observe(area);
    shut.focus();
    if (!hidden) connect();
  }

  function close() {
    const l = layer;
    if (!l) return;
    drop();
    layer = null;
    l.resized.disconnect();
    l.root.remove();
    view.inert = false;
    if (l.from?.isConnected && l.from !== document.body) l.from.focus();
    else focusBox();
  }

  // Minimised or hidden: nothing is asked for; back again, it starts over.
  function shown(on) {
    hidden = !on;
    if (!layer) return;
    if (on) connect();
    else drop();
  }

  // Ends the connection there is, and the clocks.
  function drop() {
    clearTimeout(layer.silence);
    clearTimeout(layer.again);
    layer.stop?.abort();
    layer.stop = null;
  }

  // words: what is in the way, or '' when the picture is there.
  function say(words, again = false) {
    layer.panel.hidden = !words;
    // Over the last picture the words stand on a surface of their own.
    layer.panel.classList.toggle('over', layer.picture !== null);
    layer.words.textContent = words;
    layer.retry.hidden = !again;
  }

  function fail(words) {
    drop();
    layer.picture = null;
    draw();
    say(words, true);
    layer.retry.focus();
  }

  async function connect() {
    drop();
    const l = layer;
    const stop = new AbortController();
    l.stop = stop;
    l.dirty = [];
    const mine = () => layer === l && l.stop === stop;
    // A picture was there on this connection: a drop is worth one try by itself.
    let live = false;
    const lost = () => {
      if (!mine()) return;
      if (!live) return fail(LOST);
      drop();
      say('接続中…');
      l.again = setTimeout(connect, AGAIN_MS);
    };
    const hear = () => {
      clearTimeout(l.silence);
      l.silence = setTimeout(lost, SILENCE_MS);
    };
    say('接続中…');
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
            live = true;
            say('');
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
    const l = layer;
    if (l.picture?.w !== w || l.picture?.h !== h)
      l.view = { zoom: 1, x: 0, y: 0 };
    l.picture = { w, h };
    for (const canvas of [l.back, l.front]) {
      canvas.width = w;
      canvas.height = h;
    }
    l.dirty = [];
  }

  const box = () => ({
    w: layer.area.clientWidth,
    h: layer.area.clientHeight,
  });

  // At most once a screen's refresh, and only when something changed.
  function draw() {
    if (!layer || layer.drawing) return;
    layer.drawing = true;
    const l = layer;
    requestAnimationFrame(() => {
      l.drawing = false;
      if (layer !== l) return;
      const { w, h } = box();
      const dpr = window.devicePixelRatio || 1;
      const wide = Math.round(w * dpr);
      const high = Math.round(h * dpr);
      if (l.canvas.width !== wide) l.canvas.width = wide;
      if (l.canvas.height !== high) l.canvas.height = high;
      const to = l.canvas.getContext('2d');
      to.clearRect(0, 0, wide, high);
      if (!l.picture || !wide || !high) return;
      const at = place(l.view, { w, h }, l.picture);
      l.view = at;
      l.canvas.dataset.zoom = at.zoom.toFixed(2);
      to.drawImage(l.front, at.x * dpr, at.y * dpr, at.w * dpr, at.h * dpr);
    });
  }

  // The new view, drawn when it moved.
  function move(next) {
    const was = layer.view;
    layer.view = next;
    if (was.zoom !== next.zoom || was.x !== next.x || was.y !== next.y) draw();
  }

  function gestures(canvas) {
    let held = null;
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (!layer?.picture) return;
        const at = canvas.getBoundingClientRect();
        move(
          zoomAt(
            layer.view,
            Math.exp(-e.deltaY * 0.002),
            e.clientX - at.left,
            e.clientY - at.top,
            box(),
            layer.picture,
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
      if (!held || !layer?.picture) return;
      const { view: at } = layer;
      move(
        place(
          {
            zoom: at.zoom,
            x: at.x + e.clientX - held.x,
            y: at.y + e.clientY - held.y,
          },
          box(),
          layer.picture,
        ),
      );
      held = { x: e.clientX, y: e.clientY };
    });
    for (const end of ['pointerup', 'pointercancel'])
      canvas.addEventListener(end, () => {
        held = null;
      });
    canvas.addEventListener('dblclick', () => {
      if (layer?.picture)
        move(place({ zoom: 1, x: 0, y: 0 }, box(), layer.picture));
    });
  }

  return { open, close, shown, isOpen: () => layer !== null };
}
