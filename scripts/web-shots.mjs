// Pictures of the app without a phone: builds it for Lynx's web platform, opens each
// start scene (src/dev/startScene.ts) in a headless browser and saves a screenshot.
//
//   node scripts/web-shots.mjs [--dark] [scene ...]   -> .maestro-out/web/<scene>.png
//                                     and .probe/web/<scene>.json, for
//                                     node scripts/compare-layout.mjs --web
//   node scripts/web-shots.mjs --talk                 a conversation with the fake door
//
// For looking at the layout and the colours while building. The phone's own rendering
// (native input, keyboard, fonts) can differ: what counts is docs/visual-testing.md.
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, request } from 'node:http';
import { extname, join, normalize } from 'node:path';

import { pluginReactLynx } from '@lynx-js/react-rsbuild-plugin';
import { createRsbuild } from '@rsbuild/core';
import { chromium } from 'playwright-core';

import { artDefine } from './art.mjs';
import { createDoor } from './fake-door.mjs';
import { versionDefine } from './version.mjs';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, '.maestro-out', 'web');
const PROBE = join(ROOT, '.probe', 'web');
const DIST = join(ROOT, '.maestro-out', 'web-dist');
const CORE = join(ROOT, 'node_modules/@lynx-js/web-core/dist/client_prod');
const ASSETS = join(ROOT, 'src', 'assets');
const SCENES = [
  'connect',
  'welcome',
  'home',
  'asleep',
  'starting',
  'unreachable',
  'removed',
  'chat',
  'chat+thread',
  'chat+sending',
  'chat+thinking',
  'chat+arriving',
  'chat+stopped',
  'chat+silent',
  'chat+failed',
  'chat+unwell',
  'chat+forgotten',
  'chat+photo',
  'chat+busy',
  'chat+lost',
  'chat+coststop',
  'chat+undo',
  'chat+hold',
  'chat+queued',
  'chat+jobnotice',
  'home+drawer',
  'history',
  'search',
  'companion',
  'settings',
  'settings+picker-theme',
  'undos',
  'holds',
  'jobs',
  'cost',
  'cost+stopped',
  'trash',
];
// The design's screens are this size.
const VIEW = { width: 360, height: 760 };

const args = process.argv.slice(2);
const dark = args.includes('--dark');
const talk = args.includes('--talk');
const named = args.filter((a) => !a.startsWith('--'));

const TYPES = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
};
// The bundle's own font URLs do not load in a browser: give the families to the page.
const FONTS = Object.entries({
  400: 'Regular',
  500: 'Medium',
  700: 'Bold',
  800: 'ExtraBold',
})
  .map(
    ([weight, name]) =>
      `@font-face{font-family:"ShinoRounded-${weight}";src:url("/fonts/MPLUSRounded1c-${name}.subset.ttf")}`,
  )
  .join('');
const CUP = JSON.parse(
  readFileSync(join(ROOT, 'src', 'dev', 'cup.json'), 'utf8'),
);
const PAGE = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="/static/css/client.css">
<body><style>${FONTS}body{margin:0}lynx-view{display:block;width:100vw;height:100vh}</style>
<script type="module" src="/static/js/client.js"></script>
<script type="module">
  // Properties set before the element is defined would be lost.
  await customElements.whenDefined('lynx-view');
  const q = Object.fromEntries(new URLSearchParams(location.search));
  const view = document.createElement('lynx-view');
  view.globalProps = q;
  // Asked for by the keyboard's events; a browser has no such keyboard.
  view.nativeModulesMap = {
    LynxSetModule: 'data:text/javascript,' + encodeURIComponent(
      'export default () => ({ switchKeyBoardDetect() {} })'),
  };
  // As on the phone: a text area as tall as its text, not two lines.
  view.injectStyleRules = ['x-textarea::part(textarea){field-sizing:content}'];
  // The parts of our own host app the conversation below needs: one picture to choose.
  if (q.host) {
    view.globalProps = { ...q, host: 'shinochan', safeAreaTop: 24, safeAreaBottom: 0, theme: 'light' };
    view.nativeModulesMap = {
      ...view.nativeModulesMap,
      ShinoPick: 'data:text/javascript,' + encodeURIComponent(
        'export default () => ({ pickImage(done) { done(${JSON.stringify({ name: 'cup.jpg', ...CUP })}, null) } })'),
    };
  }
  view.setAttribute('url', location.origin + '/app/main.web.bundle');
  document.body.append(view);
</script>`;

const door = createDoor({ log: () => {} });
await new Promise((r) => door.server.listen(0, '127.0.0.1', r));

// One origin for the page, the app and the fake door. Browsers send Origin with a POST
// and the door refuses it, as it should; Lynx on a phone is no browser: drop it here.
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
    return;
  }
  if (pathname === '/__probe') {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const name = JSON.parse(body).scene.replace(/[^a-z0-9+_-]/gi, '_');
      writeFileSync(join(PROBE, `${name}.json`), `${body}\n`);
      res.writeHead(204).end();
    });
    return;
  }
  if (pathname.startsWith('/v1/')) {
    const { origin: _, ...headers } = req.headers;
    const onward = request(
      {
        host: '127.0.0.1',
        port: door.server.address().port,
        path: req.url,
        method: req.method,
        headers,
      },
      (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      },
    );
    onward.on('error', () => res.writeHead(502).end());
    req.pipe(onward);
    return;
  }
  // The platform's own files are under /static, the app's bundle under /app.
  const path = normalize(pathname.replace(/^\/app\//, '/'));
  const file = [CORE, DIST, ASSETS]
    .map((dir) => join(dir, path))
    .find(
      (f) =>
        [CORE, DIST, ASSETS].some((dir) => f.startsWith(dir)) &&
        existsSync(f) &&
        statSync(f).isFile(),
    );
  if (!file) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
  });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const rsbuild = await createRsbuild({
  cwd: ROOT,
  config: {
    source: {
      entry: { main: './src/index.tsx' },
      // Scenes are for dev builds: those have somewhere to report the layout to.
      define: {
        ...artDefine(),
        ...versionDefine(),
        __PROBE_URL__: JSON.stringify(`${origin}/__probe`),
      },
    },
    output: { distPath: { root: DIST } },
    environments: { web: {} },
    plugins: [
      // As in rsbuild.config.ts.
      pluginReactLynx({
        defaultDisplayLinear: false,
        enableCSSInheritance: true,
        enableNewGesture: true,
      }),
    ],
  },
});
await rsbuild.build();

// The web platform's own lynx.fetch does not work (0.28): use the browser's. The bundle
// is binary with lengths in it, so the new words take exactly as many bytes.
const BUNDLE = join(DIST, 'main.web.bundle');
const swap = (from, to) => {
  if (from.length !== to.length) throw new Error('lengths differ');
  const text = readFileSync(BUNDLE, 'latin1');
  writeFileSync(BUNDLE, text.replaceAll(from, to), 'latin1');
};
swap('lynx.fetch(', ' (0,fetch)(');

const launch = async () => {
  try {
    return await chromium.launch({ channel: 'msedge' });
  } catch {
    return await chromium.launch();
  }
};
const browser = await launch();
mkdirSync(OUT, { recursive: true });
mkdirSync(PROBE, { recursive: true });
const open = async (query) => {
  const page = await browser.newPage({
    viewport: VIEW,
    deviceScaleFactor: 2,
  });
  page.on('pageerror', (e) => console.error(`  page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/webpack:|ERR_FAILED/.test(m.text()))
      console.error(`  console: ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('/v1/'))
      console.error(`  ${r.status()} ${r.url()}`);
  });
  await page.goto(
    `${origin}/?${new URLSearchParams({ ...(dark ? { dark: '1' } : {}), ...query })}`,
  );
  return page;
};
const shot = async (page, name) => {
  await page.screenshot({
    path: join(OUT, `${name}${dark ? '-dark' : ''}.png`),
  });
  console.log(name);
};

try {
  if (talk) await conversation();
  else
    for (const scene of named.length ? named : SCENES) {
      const page = await open({ scene });
      await page.waitForTimeout(2500);
      await shot(page, scene);
      await page.close();
    }
} finally {
  await browser.close();
  server.close();
  door.server.closeAllConnections();
  door.server.close();
}

// Pairs with the fake door and talks, through the app's own screens.
async function conversation() {
  const page = await open({ door: origin, host: '1' });
  const says = (text) =>
    page.getByText(text, { exact: false }).first().waitFor({ timeout: 15_000 });
  const tap = (label) =>
    page.locator(`[accessibility-label="${label}"]`).first().click();
  // The real box is inside Lynx's element.
  const box = (placeholder) =>
    page.locator(`[placeholder="${placeholder}"]`).locator('input, textarea');
  const fill = async (placeholder, text) => {
    await box(placeholder).first().click();
    await page.keyboard.type(text);
  };
  page.setDefaultTimeout(15_000);
  try {
    await steps();
  } catch (error) {
    await shot(page, 'talk-failed');
    throw error;
  }

  async function steps() {
    await says('しのにつなぐ');
    await fill('0000 0000', door.code === '00000000' ? '11111111' : '00000000');
    await tap('つなぐ');
    await says('数字が違います');
    await shot(page, 'talk-1-wrong');
    await box('0000 0000').first().click();
    await page.keyboard.press('End');
    for (let i = 0; i < 9; i++) await page.keyboard.press('Backspace');
    await page.keyboard.type(door.code);
    await tap('つなぐ');
    await says('つながりました');
    await tap('話しはじめる');
    const send = async (text) => {
      await fill('しのにメッセージ', text);
      await tap('送る');
    };
    await send('ただいま');
    await says('今日もお疲れさまでした。');
    await page.waitForTimeout(1500);
    await shot(page, 'talk-2-reply');
    await send('long');
    await says('少し考えますね。');
    await page.waitForTimeout(800);
    await shot(page, 'talk-3-thinking-again');
    await says('早めに休んで');
    await page.waitForTimeout(1500);
    await send('wait 30');
    await page.waitForTimeout(1500);
    await tap('止める');
    await says('ここで止めました');
    await send('forget');
    await says('忘れました。');
    await says('前の話を画面から消しました');
    await page.waitForTimeout(1000);
    await send('silent');
    await says('しのは何も言いませんでした');
    await send('fail');
    await says('うまく返せませんでした');
    await page.waitForTimeout(800);
    await shot(page, 'talk-4-others');
    // A picture, with a word about it.
    await tap('写真やファイルを足す');
    await says('写真を見せる');
    await page.waitForTimeout(800);
    await shot(page, 'talk-11-add');
    await tap('写真を見せる');
    await page.waitForTimeout(800);
    await send('これ何？');
    await says('白いマグカップですね。');
    await page.waitForTimeout(1500);
    await shot(page, 'talk-12-photo');
    // A surface (A2UI): a small form under her reply, and its button.
    await send('ui');
    await says('夕ごはんの注文');
    await page.waitForTimeout(1500);
    await shot(page, 'talk-14-ui');
    await fill('しの', 'ゆう');
    await tap('うどん');
    await tap('大盛りにする');
    // Opens in place; nothing is sent.
    await tap('辛さの目安');
    await says('0 は甘口');
    await page.waitForTimeout(500);
    await shot(page, 'talk-15-ui-filled');
    await tap('品書き');
    await says('650円');
    await page.waitForTimeout(500);
    await shot(page, 'talk-16-ui-tab');
    await tap('注文する');
    await says('「order」を受け取りました。');
    await says('送りました');
    await page.waitForTimeout(1500);
    await shot(page, 'talk-17-ui-sent');
    await send('pc 4');
    await says('PC で話している途中です');
    await page.waitForTimeout(800);
    await shot(page, 'talk-5-busy');
    await page
      .getByText('PC で話している途中です')
      .first()
      .waitFor({ state: 'detached', timeout: 15_000 });
    // One of the things she keeps goes alone.
    await tap('メニュー');
    await tap('覚えていること');
    await tap('寒いのが苦手');
    await says('この 1 件を忘れさせますか？');
    await page.waitForTimeout(800);
    await shot(page, 'talk-13-forget-one');
    await tap('忘れる');
    await page
      .getByText('寒いのが苦手')
      .first()
      .waitFor({ state: 'detached', timeout: 15_000 });
    await says('金曜はカレーの日');
    await tap('戻る');
    // What was said is in the menu, by its day, and can be found and forgotten.
    await tap('メニュー');
    await says('これまでの会話');
    await page.waitForTimeout(800);
    await shot(page, 'talk-7-menu');
    await tap('昨日の会話');
    await says('カレーの隠し味');
    await page.waitForTimeout(500);
    await shot(page, 'talk-8-day');
    await page.getByText('カレーの隠し味').first().click();
    await says('これを忘れさせますか？');
    await page.waitForTimeout(800);
    await shot(page, 'talk-9-forget');
    await tap('忘れる');
    await page
      .getByText('カレーの隠し味')
      .first()
      .waitFor({ state: 'detached', timeout: 15_000 });
    await tap('戻る');
    await tap('メニュー');
    await tap('会話をさがす');
    await fill('話した言葉', 'ただいま');
    await tap('さがす');
    await says('あなた・今日');
    await shot(page, 'talk-10-found');
    await tap('戻る');
    await send('unpair');
    await says('接続が外れました');
    await shot(page, 'talk-6-removed');
    console.log('conversation: ok');
  }
}
