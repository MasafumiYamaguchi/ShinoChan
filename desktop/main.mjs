// ShinoChan's desktop host (docs/desktop-host.md): the phone app's web build in a window,
// talking to her on this PC. For while a game has the GPU: everything is drawn in software.
//
//   electron <dist-desktop> --state-dir <abs> [--port 47100] [--dev]
//            [--shot <png> [--shot-after <ms>]]
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, isAbsolute, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';

import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  safeStorage,
  screen,
  session,
} from 'electron';

import {
  apiAllowed,
  createLink,
  forward,
  presses,
  routeOf,
  sendTo,
} from './door.mjs';
import { createKeep } from './keep.mjs';
import { appPage, connectPage, csp } from './pages.mjs';
import {
  PICTURE_ENDINGS,
  pictureFile,
  TEXT_ENDINGS,
  textFile,
} from './pick.mjs';
import { createTray } from './tray.mjs';

const HERE = import.meta.dirname;
const WEB = join(HERE, 'web');
// About what Android lets one process hand to another.
const COPY_MAX = 1_000_000;

const argument = (name) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const PORT = Number(argument('--port') ?? 47_100);
const DEV = process.argv.includes('--dev');
const SHOT = argument('--shot');

// No GPU: a game has it.
app.disableHardwareAcceleration();
for (const name of [
  'disable-gpu',
  'disable-gpu-compositing',
  'disable-background-networking',
  'disable-component-update',
])
  app.commandLine.appendSwitch(name);

app.setName('ShinoChan');
const stateDir = argument('--state-dir');
if (stateDir) {
  if (!isAbsolute(stateDir)) {
    process.stderr.write('--state-dir must be an absolute path\n');
    app.exit(2);
  }
  mkdirSync(stateDir, { recursive: true });
  app.setPath('userData', stateDir);
  app.setPath('sessionData', stateDir);
}

if (app.requestSingleInstanceLock()) void main();
else app.exit(0);

async function main() {
  const nonce = randomBytes(16).toString('base64');
  const apiKey = randomBytes(32).toString('base64url');
  const info = JSON.parse(readFileSync(join(HERE, 'build-info.json'), 'utf8'));
  const tray = createTray();
  const send = sendTo(PORT);
  let win = null;
  let keep;
  let link;
  let state = { kind: 'connecting' };
  let saidReady = false;
  let shown = true;
  // When a new pairing last brought the app up.
  let shownAt = 0;
  let asked = false;

  const theme = () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
  // The page's own background (tokens.css), so a resize does not flash another.
  const background = (of) => (of === 'dark' ? '#161517' : '#f7f6f4');
  const tell = (call) => {
    if (!win || win.isDestroyed()) return;
    win.webContents.executeJavaScript(`window.__desk?.${call}`).catch(() => {});
  };

  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());
  await app.whenReady();
  Menu.setApplicationMenu(null);

  keep = createKeep({
    file: join(app.getPath('userData'), 'keep.json'),
    crypt: safeStorage,
  });
  const onRemoved = (token) => keep.tokens.drop(token);
  const press = presses({ send, token: keep.tokens.get, onRemoved });

  // --- The window's own pages ------------------------------------------------------------
  const origin = `http://127.0.0.1:${PORT}`;
  const show = (page) => {
    if (!win || win.isDestroyed()) return;
    win.loadURL(`${origin}/desk/${page}.html`).catch(() => {});
  };

  let dialogOpen = false;
  const chooseFile = async (name, extensions) => {
    // One picker at a time: a second press gets nothing.
    if (dialogOpen) return null;
    dialogOpen = true;
    try {
      const chosen = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: [{ name, extensions }],
      });
      return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
    } finally {
      dialogOpen = false;
    }
  };

  // What the modules of web/modules.js (and the shell) ask for.
  const API = {
    'Shell/ready': () => {
      if (!saidReady) tray.say({ kind: 'desk-ready' });
      saidReady = true;
      return null;
    },
    'Shell/retry': () => {
      void link.pair();
      return null;
    },
    'ShinoHost/setBars': (of) => {
      const bars = of === 'dark' ? 'dark' : 'light';
      win?.setBackgroundColor(background(bars));
      tell(`bars('${bars}')`);
      return [];
    },
    // 再接続: the host pairs, nothing is typed.
    'ShinoHost/pair': () => {
      // Not right after a pairing: a page that lost its link would ask over and over, and
      // the PC keeps only 8 devices.
      if (Date.now() - shownAt > 10_000) void link.pair();
      return [];
    },
    'ShinoKeep/get': (key) => keep.get(key, PORT),
    'ShinoKeep/set': (key, value) => keep.set(key, value),
    'ShinoKeep/remove': (key) => {
      keep.remove(key);
      return null;
    },
    'ShinoClip/copy': (text) => {
      if (typeof text !== 'string' || Buffer.byteLength(text) > COPY_MAX)
        return false;
      clipboard.writeText(text);
      return true;
    },
    'ShinoPick/pickText': async () => {
      const path = await chooseFile('テキストファイル', TEXT_ENDINGS);
      return path ? textFile(path) : [null, null, null];
    },
    'ShinoPick/pickImage': async () => {
      const path = await chooseFile('画像', PICTURE_ENDINGS);
      return path ? pictureFile(path, nativeImage) : [null, null];
    },
    'ShinoUndo/press': (id) => press.undo(id),
    'ShinoCost/press': (requestId) => press.continueToday(requestId),
    'ShinoHold/answer': (id, answer, hash) => press.hold(id, answer, hash),
    'ShinoHold/batch': (answer, items) => press.holdBatch(answer, items),
    'ShinoJob/press': (id, what) => press.job(id, what),
    'ShinoRoom/open': (of) => {
      tell(`room('${of === 'dark' ? 'dark' : 'light'}')`);
      return [];
    },
    'ShinoRoom/close': () => {
      tell('roomClose()');
      return [];
    },
  };

  // --- Every request of the window -------------------------------------------------------
  const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.wasm': 'application/wasm',
    '.ttf': 'font/ttf',
    '.json': 'application/json',
    '.jpg': 'image/jpeg',
  };
  const headers = (type, more = {}) => ({
    'content-type': type,
    'content-security-policy': csp(nonce),
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
    ...more,
  });
  const nothing = (status) =>
    new Response(null, {
      status,
      headers: { 'content-security-policy': csp(nonce) },
    });

  const page = async (path) => {
    if (path === '/desk/index.html') {
      const props = {
        host: 'shinochan',
        hostVersion: info.version,
        safeAreaTop: 8,
        safeAreaBottom: 0,
        theme: theme(),
        pairs: true,
      };
      return new Response(appPage({ nonce, key: apiKey, props }), {
        headers: headers(TYPES['.html']),
      });
    }
    if (path === '/desk/connect.html')
      return new Response(
        connectPage({ nonce, key: apiKey, theme: theme(), state }),
        { headers: headers(TYPES['.html']) },
      );
    const file = resolve(
      WEB,
      `.${path.startsWith('/desk/') ? path.slice('/desk'.length) : path}`,
    );
    if (!file.startsWith(WEB + sep)) return nothing(404);
    try {
      return new Response(await readFile(file), {
        headers: headers(TYPES[extname(file)] ?? 'application/octet-stream'),
      });
    } catch {
      return nothing(404);
    }
  };

  const api = async (request, path) => {
    if (!apiAllowed(request.method, request.headers, apiKey))
      return nothing(403);
    const name = path.slice('/desk/api/'.length);
    if (!Object.hasOwn(API, name)) return nothing(404);
    let args;
    try {
      args = await request.json();
    } catch {
      return nothing(400);
    }
    if (!Array.isArray(args)) return nothing(400);
    try {
      const answer = await API[name](...args);
      return new Response(JSON.stringify(answer), {
        headers: headers(TYPES['.json']),
      });
    } catch {
      return nothing(500);
    }
  };

  // The handler's own signal does not fire when the page gives a request up (Electron 45);
  // the session's error event does.
  const going = new Map();
  const door = async (request) => {
    const given = new AbortController();
    going.set(given, request.url);
    const answer = await forward(
      {
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.from(await request.arrayBuffer()),
        signal: given.signal,
      },
      { send, token: keep.tokens.get, onRemoved },
    );
    if (answer.body) answer.body.once('close', () => going.delete(given));
    else going.delete(given);
    const empty = [101, 204, 205, 304].includes(answer.status);
    if (empty) answer.body?.resume();
    return new Response(
      empty || !answer.body ? null : Readable.toWeb(answer.body),
      { status: answer.status, headers: answer.headers },
    );
  };

  const ses = session.fromPartition('persist:desk');
  ses.protocol.handle('http', (request) => {
    const route = routeOf(request.url, PORT);
    const path = route === 'refused' ? '' : new URL(request.url).pathname;
    if (route === 'page' && request.method === 'GET') return page(path);
    if (route === 'api') return api(request, path);
    if (route === 'door') return door(request);
    return nothing(403);
  });
  // Nothing leaves by another scheme either.
  ses.webRequest.onBeforeRequest((details, done) => {
    const url = details.url;
    const ours = url.startsWith('http:') && routeOf(url, PORT) !== 'refused';
    const local = /^(blob|data|about):/.test(url);
    done({
      cancel: !(ours || local || (DEV && url.startsWith('devtools:'))),
    });
  });
  ses.webRequest.onErrorOccurred(({ error, url }) => {
    if (error !== 'net::ERR_ABORTED') return;
    for (const [given, of] of going) {
      if (of !== url) continue;
      going.delete(given);
      given.abort();
      return;
    }
  });
  ses.setPermissionRequestHandler((_contents, _permission, done) =>
    done(false),
  );
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (event) => event.preventDefault());

  // --- The window ------------------------------------------------------------------------
  const boundsFile = join(app.getPath('userData'), 'window.json');
  const bounds = readBounds(boundsFile);
  const icon = join(HERE, 'icon.jpg');
  win = new BrowserWindow({
    title: 'しの',
    width: 420,
    height: 760,
    ...bounds,
    minWidth: 360,
    minHeight: 560,
    backgroundColor: background(theme()),
    ...(existsSync(icon) ? { icon } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      webgl: false,
      devTools: DEV,
    },
  });
  win.removeMenu();
  win.on('page-title-updated', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const event of ['will-navigate', 'will-redirect'])
    win.webContents.on(event, (e) => e.preventDefault());

  let saving;
  const save = () => {
    clearTimeout(saving);
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    try {
      writeFileSync(`${boundsFile}.tmp`, JSON.stringify(win.getNormalBounds()));
      renameSync(`${boundsFile}.tmp`, boundsFile);
    } catch {
      // The next one opens where it would have anyway.
    }
  };
  const later = () => {
    clearTimeout(saving);
    saving = setTimeout(save, 400);
  };
  win.on('resize', later);
  win.on('move', later);
  win.on('close', save);

  const setShown = (on) => {
    if (on === shown) return;
    shown = on;
    tell(`shown(${on})`);
  };
  for (const event of ['minimize', 'hide'])
    win.on(event, () => setShown(false));
  for (const event of ['restore', 'show']) win.on(event, () => setShown(true));
  win.on('focus', () => {
    win.webContents.focus();
    tell('focused()');
  });
  nativeTheme.on('updated', () => {
    win?.setBackgroundColor(background(theme()));
    tell(`theme('${theme()}')`);
    if (state.kind !== 'ready') show('connect');
  });
  win.on('closed', () => {
    win = null;
  });

  if (SHOT) {
    setTimeout(
      async () => {
        try {
          const image = await win.webContents.capturePage();
          writeFileSync(SHOT, image.toPNG());
        } finally {
          app.quit();
        }
      },
      Number(argument('--shot-after') ?? 5_000),
    );
  }

  link = createLink({
    send,
    tokens: keep.tokens,
    askCode: (ms) => {
      asked = true;
      return tray.askCode(ms);
    },
    onState: (next) => {
      const same = JSON.stringify(next) === JSON.stringify(state);
      state = next;
      if (next.kind === 'ready') {
        if (asked) shownAt = Date.now();
        asked = false;
        show('index');
      } else if (!same) show('connect');
    },
  });
  show('connect');
  void link.start();
}

// Where it was, when that is still on a screen.
function readBounds(file) {
  try {
    const { x, y, width, height } = JSON.parse(readFileSync(file, 'utf8'));
    if (![x, y, width, height].every(Number.isInteger)) return {};
    const seen = screen.getAllDisplays().some(({ workArea: a }) => {
      const across = Math.min(x + width, a.x + a.width) - Math.max(x, a.x);
      // The title bar must be reachable.
      return across >= 100 && y >= a.y - 8 && y < a.y + a.height - 40;
    });
    const size = {
      width: Math.max(360, width),
      height: Math.max(560, height),
    };
    return seen ? { x, y, ...size } : size;
  } catch {
    return {};
  }
}
