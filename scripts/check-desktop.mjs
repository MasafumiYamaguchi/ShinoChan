// The desktop host, run for real against the fake door: builds dist-desktop, starts it in
// Electron with a fresh state directory, plays the tray's part on stdin/stdout and goes
// through the app's own screens. Screenshots: .maestro-out/desktop/.
//
//   node scripts/check-desktop.mjs [--no-build]     Electron: SHINO_ELECTRON
//
// SHINO_SHOTS: another folder for the screenshots.
// Never the real door on 47100: the fake one listens on a free port.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { chromium } from 'playwright-core';

import { createDoor } from './fake-door.mjs';

const ROOT = join(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist-desktop');
const OUT = process.env['SHINO_SHOTS']
  ? join(process.env['SHINO_SHOTS'])
  : join(ROOT, '.maestro-out', 'desktop');
const ELECTRON = process.env['SHINO_ELECTRON'] ?? '';
const CUP = JSON.parse(
  readFileSync(join(ROOT, 'src', 'dev', 'cup.json'), 'utf8'),
);
const WAIT = 20_000;

if (!process.argv.includes('--no-build'))
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-desktop.mjs')], {
    stdio: 'inherit',
  });
assert.ok(existsSync(ELECTRON), `SHINO_ELECTRON: no Electron at "${ELECTRON}"`);
mkdirSync(OUT, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'shino-desk-'));

const door = createDoor({ trial: true, log: () => {} });
// What reached the door: never bodies.
let givenUp = null;
const reached = [];
// The room's screens asked for, and how many of them ended.
const rooms = { asked: 0, ended: 0 };
door.server.prependListener('request', (req, res) => {
  if (req.url === '/v1/room/screen') {
    rooms.asked++;
    res.on('close', () => rooms.ended++);
  }
  res.on('close', () => {
    if (req.url.endsWith('after=99'))
      givenUp = { answered: res.writableFinished };
  });
  reached.push({
    method: req.method,
    url: req.url,
    surface: req.headers['x-shino-surface'],
    origin: req.headers.origin,
    cookie: req.headers.cookie,
    referer: req.headers.referer,
    auth: req.headers.authorization,
  });
});
await new Promise((r) => door.server.listen(0, '127.0.0.1', r));
const PORT = door.server.address().port;
assert.notEqual(PORT, 47_100);

const running = new Set();
const started = [];
const until = async (ok, what, ms = WAIT) => {
  const end = Date.now() + ms;
  for (;;) {
    const got = await ok();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

/** The main process, through Node's inspector. */
async function inspector(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const waiting = new Map();
  socket.onmessage = (e) => {
    const said = JSON.parse(e.data);
    waiting.get(said.id)?.(said);
    waiting.delete(said.id);
  };
  return {
    // expression sees `electron`.
    run(expression) {
      return new Promise((resolve, reject) => {
        const mine = ++id;
        waiting.set(mine, ({ result, error }) => {
          if (error || result.exceptionDetails)
            reject(
              new Error(
                error?.message ??
                  result.exceptionDetails.exception?.description,
              ),
            );
          else resolve(result.result.value);
        });
        socket.send(
          JSON.stringify({
            id: mine,
            method: 'Runtime.evaluate',
            params: {
              expression: `(async () => { const electron = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); return ${expression}; })()`,
              awaitPromise: true,
              returnByValue: true,
              includeCommandLineAPI: true,
            },
          }),
        );
      });
    },
    close: () => socket.close(),
  };
}

/** One start of the app, with this script as its tray. */
async function start(stateDir, { code = () => door.code, more = [] } = {}) {
  const env = { ...process.env };
  delete env['ELECTRON_RUN_AS_NODE'];
  const child = spawn(
    ELECTRON,
    [
      DIST,
      '--state-dir',
      stateDir,
      '--port',
      String(PORT),
      '--inspect=0',
      '--remote-debugging-port=0',
      ...more,
    ],
    { env, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  running.add(child);
  const app = { child, lines: [], errors: '', exit: null };
  started.push(app);
  app.exited = new Promise((resolve) =>
    child.on('exit', (status) => {
      app.exit = status;
      running.delete(child);
      resolve(status);
    }),
  );
  createInterface({ input: child.stdout }).on('line', async (line) => {
    app.lines.push(line);
    if (line === '{"kind":"desk-pair"}') {
      const digits = await code();
      if (digits)
        child.stdin.write(
          `${JSON.stringify({ kind: 'desk-code', code: digits })}\n`,
        );
    }
  });
  let inspect;
  let devtools;
  child.stderr.on('data', (chunk) => {
    app.errors += chunk;
    inspect ??= /Debugger listening on (ws:\S+)/.exec(app.errors)?.[1];
    devtools ??= /DevTools listening on (ws:\S+)/.exec(app.errors)?.[1];
  });
  app.said = (kind) => app.lines.filter((l) => l.includes(`"${kind}"`)).length;
  await until(() => inspect && devtools, 'the debuggers');
  app.main = await inspector(inspect);
  // Attached in the middle of a navigation, Playwright can lose the page: wait until the
  // window has stopped moving from one page to the next.
  let still = 0;
  await until(async () => {
    const loading = await app.main.run(
      'electron.BrowserWindow.getAllWindows()[0]?.webContents.isLoading() ?? true',
    );
    still = loading ? 0 : still + 1;
    return still >= 8;
  }, 'the window to settle');
  app.browser = await chromium.connectOverCDP(devtools);
  app.page = await until(
    () =>
      app.browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().startsWith(`http://127.0.0.1:${PORT}/desk/`)),
    'the window',
  );
  app.page.setDefaultTimeout(WAIT);
  app.page.on('pageerror', (e) => {
    app.pageErrors = [...(app.pageErrors ?? []), e.message];
  });
  app.page.on('console', (m) => {
    if (m.type() === 'error') console.log(`  console: ${m.text()}`);
  });
  return app;
}

/** The window's × button. */
async function close(app) {
  app.main
    .run('electron.BrowserWindow.getAllWindows()[0].close()')
    .catch(() => {});
  app.main.close();
  const late = new Promise((r) => setTimeout(() => r('late'), 10_000));
  const status = await Promise.race([app.exited, late]);
  assert.equal(status, 0, 'closing the window quits the app');
}

const says = (page, text) =>
  page.getByText(text, { exact: false }).first().waitFor();
const gone = (page, text) =>
  page.getByText(text, { exact: false }).first().waitFor({ state: 'detached' });
const tap = (page, label) =>
  page.locator(`[accessibility-label="${label}"]`).first().click();
const box = (page) => page.locator('x-textarea#composer textarea');
const shot = async (app, name) => {
  await app.page.waitForTimeout(900);
  await app.page.screenshot({ path: join(OUT, `${name}.png`) });
  console.log(`  ${name}.png`);
};
const turns = () =>
  reached.filter((r) => r.method === 'POST' && r.url === '/v1/turns').length;
const step = (name) => console.log(`- ${name}`);

const state = join(temp, 'state');
try {
  step('failed pairing, then 再試行');
  {
    let first = true;
    const app = await start(join(temp, 'wrong'), {
      code: () => {
        if (!first) return door.code;
        first = false;
        return door.code === '00000000' ? '11111111' : '00000000';
      },
    });
    await says(app.page, 'しのにつながりませんでした');
    await says(app.page, 'HTTP 403 wrong');
    await shot(app, 'failed');
    await app.page.getByText('再試行').click();
    await until(() => app.said('desk-ready'), 'desk-ready');
    await close(app);
  }

  step('pairing with nothing typed');
  let app;
  {
    let give;
    const held = new Promise((r) => {
      give = r;
    });
    app = await start(state, { code: () => held });
    await says(app.page, 'しのにつないでいます…');
    await shot(app, 'connecting');
    give(door.code);
    await until(() => app.said('desk-ready'), 'desk-ready');
  }
  await app.main.run("(electron.nativeTheme.themeSource = 'light')");
  let { page } = app;
  await box(page).waitFor();
  assert.equal(await page.getByText('しのに接続').count(), 0);
  assert.equal(await page.getByText('接続しました').count(), 0);
  // The token is kept encrypted, and the page has a stand-in only.
  const kept = readFileSync(join(state, 'keep.json'), 'utf8');
  assert.match(kept, /"token":"/);

  step('GPU');
  const gpu = await app.main.run('electron.app.getGPUFeatureStatus()');
  // (multiple_raster_threads is about CPU threads.)
  for (const [feature, status] of Object.entries(gpu))
    if (
      /compositing|^rasterization|webgl|2d_canvas|opengl|webgpu|video/.test(
        feature,
      )
    )
      assert.ok(!/^enabled/.test(status), `${feature}: ${status}`);
  console.log(`  ${JSON.stringify(gpu)}`);

  step('nothing but this app and the door');
  const refused = await page.evaluate(async () => {
    const status = (url, init) =>
      fetch(url, init).then(
        (r) => r.status,
        () => 'failed',
      );
    return {
      web: await status('https://example.com/'),
      other: await status('http://127.0.0.1:1/'),
      pair: await status('/v1/pair', { method: 'POST', body: '{}' }),
      api: await status('/desk/api/ShinoKeep/get', {
        method: 'POST',
        body: '["door"]',
      }),
      get: await status('/desk/api/ShinoKeep/get'),
    };
  });
  assert.deepEqual(refused, {
    web: 'failed',
    other: 'failed',
    pair: 'failed',
    api: 403,
    get: 403,
  });
  assert.equal(
    reached.filter((r) => r.url === '/v1/pair').length,
    3,
    'only the host pairs',
  );

  step('Enter sends, Shift+Enter breaks the line, an IME keeps its Enter');
  // The box has the keys without a click.
  await until(
    () => box(page).evaluate((el) => el.getRootNode().activeElement === el),
    'the message box focused',
  );
  await page.keyboard.type('ただいま');
  await page.keyboard.press('Enter');
  await says(page, '今日もお疲れさまでした。');
  assert.equal(turns(), 1);
  assert.equal(await box(page).inputValue(), '');
  await page.waitForTimeout(2000);

  step('text can be selected with the mouse');
  const words = page
    .locator('x-text', { hasText: '今日もお疲れさまでした。' })
    .first();
  const at = await words.boundingBox();
  await page.mouse.move(at.x + 2, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width - 2, at.y + at.height - 8, {
    steps: 8,
  });
  await page.mouse.up();
  // The page lives in lynx-view's shadow root: its ranges are asked with it.
  const ranges = await page.evaluate(() =>
    getSelection()
      .getComposedRanges({
        shadowRoots: [document.querySelector('lynx-view').shadowRoot],
      })
      .map((r) => r.startContainer.textContent),
  );
  assert.match(ranges.join(''), /お疲れ/);
  await shot(app, 'selection');
  await page.mouse.click(200, 500);

  await box(page).click();
  await page.keyboard.type('一行目');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('二行目');
  assert.equal(await box(page).inputValue(), '一行目\n二行目');
  for (const composing of [{ isComposing: true }, { keyCode: 229 }])
    await box(page).evaluate((el, more) => {
      el.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          composed: true,
          cancelable: true,
          ...more,
        }),
      );
    }, composing);
  await page.waitForTimeout(800);
  assert.equal(turns(), 1, 'nothing sent while composing');
  await shot(app, 'chat-two-lines');
  await page.keyboard.press('Enter');
  await until(() => turns() === 2, 'the second turn');
  await page.waitForTimeout(2500);

  step('undo and hold presses carry the mark');
  const send = async (text) => {
    await box(page).click();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  await send('undo');
  await page.getByText('取り消す', { exact: true }).first().click();
  await until(
    () =>
      reached.find(
        (r) => r.method === 'POST' && r.url.startsWith('/v1/undos/'),
      ),
    'the undo press',
  );
  await send('hold');
  await page.getByText('承認', { exact: true }).first().click();
  await until(
    () =>
      reached.find(
        (r) => r.method === 'POST' && r.url.startsWith('/v1/holds/'),
      ),
    'the hold press',
  );
  await page.waitForTimeout(1500);
  await shot(app, 'chat-light');
  for (const r of reached) {
    const press = /^\/v1\/(undos|holds)\//.test(r.url) && r.method === 'POST';
    assert.equal(r.surface, press ? 'confirm' : undefined, r.url);
    assert.equal(r.origin, undefined, r.url);
    assert.equal(r.cookie, undefined, r.url);
    assert.equal(r.referer, undefined, r.url);
    assert.notEqual(r.auth, 'Bearer desktop', r.url);
  }

  step('copy and a picture, through the host');
  await app.main.run(
    '(electron.clipboard.writeText = (t) => { globalThis.copied = t; }, true)',
  );
  await page.locator('[accessibility-label="コピー"]').last().click();
  await until(
    () => app.main.run('globalThis.copied ?? null'),
    'the copied words',
  );
  const cup = join(temp, 'cup.jpg');
  writeFileSync(cup, Buffer.from(CUP.base64, 'base64'));
  await app.main.run(
    `(electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(cup)}] }), true)`,
  );
  await tap(page, '写真やファイルを添付');
  await page.waitForTimeout(800);
  await shot(app, 'add');
  await page.getByText('写真を添付').click();
  await page.locator('[accessibility-label="写真を削除"]').waitFor();
  await send('これ何？');
  await says(page, '白いマグカップですね。');

  step('Escape is back');
  await tap(page, 'メニュー');
  await says(page, 'これまでの会話');
  await shot(app, 'drawer');
  // The drawer ends where the window does, not the monitor.
  const low = await page.locator('[accessibility-label="設定"]').boundingBox();
  assert.ok(low.y + low.height <= (await page.evaluate(() => innerHeight)));
  await page.keyboard.press('Escape');
  await gone(page, 'これまでの会話');
  await tap(page, 'メニュー');
  await page.getByText('設定', { exact: true }).first().click();
  await says(page, '再接続');
  await shot(app, 'settings');
  await page.keyboard.press('Escape');
  await box(page).waitFor();

  step('her errands');
  await send('self');
  await until(
    () => page.getByText('冬の星の見ごろを進めています').count(),
    'what she is on, under her name',
    40_000,
  );
  await page.waitForTimeout(1500);
  await shot(app, 'self-home');
  await tap(page, 'メニュー');
  await says(page, 'これまでの会話');
  await shot(app, 'self-drawer');
  await tap(page, 'しのの用事');
  await says(page, '終わったもの');
  await shot(app, 'self-list');
  await tap(page, '冬の星の見ごろ');
  await says(page, 'きっかけ');
  await shot(app, 'self-thread');
  // Enter sends the reply, and the box empties once the PC has it.
  await box(page).click();
  await page.keyboard.type('オリオン座も見たい');
  await page.keyboard.press('Enter');
  await until(
    () =>
      reached.find(
        (r) => r.method === 'POST' && r.url === '/v1/threads/th_stars',
      ),
    'the reply',
  );
  await until(async () => (await box(page).inputValue()) === '', 'cleared');
  await tap(page, '止める');
  await page.locator('[accessibility-label="再開"]').waitFor();
  await tap(page, '削除');
  await says(page, 'この用事を削除しますか？');
  await shot(app, 'self-drop');
  await page.getByText('キャンセル').click();
  await gone(page, 'この用事を削除しますか？');
  await tap(page, '戻る');
  await tap(page, 'カレーの隠し味くらべ、未読');
  await says(page, '成果');
  await shot(app, 'self-done');
  await tap(page, '戻る');
  await tap(page, '自分から動く');
  await until(
    () => reached.find((r) => r.method === 'POST' && r.url === '/v1/self'),
    'the switch',
  );
  await shot(app, 'self-off');
  await tap(page, '戻る');
  await box(page).waitFor();

  step('her room');
  await send('roomwork');
  await until(
    () => page.getByText('部屋で作業中').count(),
    'work in her room, under her name',
    40_000,
  );
  await shot(app, 'room-work');
  const element = page.locator('shino-room');
  const screen = page.locator('shino-room canvas');
  // The canvas's own pixels: how many are not black, and a sum that says when they change.
  const seen = () =>
    screen.evaluate((c) => {
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      let lit = 0;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        const v = data[i] + data[i + 1] + data[i + 2];
        if (v > 30) lit++;
        sum = (sum + v * ((i % 9973) + 1)) % 2147483647;
      }
      return { lit, sum, zoom: c.dataset.zoom };
    });
  const live = () =>
    until(async () => (await seen()).lit > 1000, 'the room on screen');
  const watching = () => rooms.asked - rooms.ended;
  // The alpha of the canvas's pixel at this share of its size.
  const drawn = (fx, fy) =>
    screen.evaluate(
      (c, [x, y]) =>
        c
          .getContext('2d')
          .getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1)
          .data[3] > 0,
      [fx, fy],
    );
  const widthOf = async () =>
    Math.round((await page.locator('lynx-view').boundingBox()).width);
  await tap(page, '部屋で作業中');
  await live();
  const first = await seen();
  await until(async () => (await seen()).sum !== first.sum, 'it moves');
  assert.equal(watching(), 1);
  // A narrow window: the picture stands at the top.
  assert.equal(await element.getAttribute('align'), 'top');
  assert.ok(await drawn(0.5, 0.01), 'drawn from the top');
  assert.ok(!(await drawn(0.5, 0.99)), 'room to spare below');
  await shot(app, 'room');

  step('zoom, drag, double click');
  const area = await screen.boundingBox();
  const high = [area.x + area.width / 2, area.y + 80];
  await page.mouse.move(...high);
  await page.mouse.wheel(0, -600);
  await until(async () => Number((await seen()).zoom) > 2, 'zoomed in');
  const zoomed = await seen();
  assert.ok(zoomed.lit > first.lit * 1.5, 'the picture fills more');
  await shot(app, 'room-zoom');
  await page.mouse.down();
  await page.mouse.move(high[0] + 4000, high[1], { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  // Dragged far: still no gap at the left.
  assert.ok(
    await screen.evaluate((c) => {
      const at = c.getContext('2d').getImageData(1, c.height / 4, 1, 1).data;
      return at[0] + at[1] + at[2] > 30;
    }),
    'the drag is clamped',
  );
  await page.mouse.dblclick(...high);
  await until(async () => (await seen()).zoom === '1.00', 'fitted again');

  step('talking while watching');
  const asked = rooms.asked;
  await send('long');
  await until(
    () => page.locator('[accessibility-label="もっと見る"]').count(),
    'a long reply over the picture, cut',
    40_000,
  );
  await page.waitForTimeout(2500);
  await shot(app, 'room-long');
  // What is on the page over the picture does not move the room.
  const more = page.locator('[accessibility-label="もっと見る"]').last();
  const bubble = await more.boundingBox();
  const message = await box(page).boundingBox();
  for (const on of [bubble, message]) {
    await page.mouse.move(on.x + 4, on.y + on.height / 2);
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(300);
    assert.equal((await seen()).zoom, '1.00', 'the page kept the wheel');
  }
  // Beside the bubbles the pointer reaches the picture.
  await page.mouse.move(area.x + area.width - 6, bubble.y);
  await page.mouse.wheel(0, -300);
  await until(async () => Number((await seen()).zoom) > 1, 'through the gap');
  await page.mouse.dblclick(area.x + area.width - 6, bubble.y);
  await until(async () => (await seen()).zoom === '1.00', 'fitted again');
  await more.click();
  await page.locator('[accessibility-label="閉じる"]').waitFor();
  await shot(app, 'room-long-open');
  await tap(page, '閉じる');
  await more.waitFor();
  await send('wait 30');
  await page.locator('[accessibility-label="考えています"]').waitFor();
  await shot(app, 'room-thinking');
  await tap(page, '停止');
  await page.locator('[accessibility-label="送信、無効"]').waitFor();
  // One connection all along.
  assert.equal(rooms.asked, asked);
  assert.equal(watching(), 1);

  step('the conversation put away');
  await tap(page, '会話を非表示');
  await box(page).waitFor({ state: 'detached' });
  await shot(app, 'room-hidden');
  await tap(page, '会話を表示');
  await box(page).waitFor();

  step('what waits for a yes, answered over the picture');
  await send('holdone');
  await page.locator('[accessibility-label="承認"]').waitFor();
  await says(page, '予定を変えます');
  await shot(app, 'room-hold');
  // Its buttons answer only a while after they came.
  await page.waitForTimeout(800);
  await tap(page, '承認');
  await page.getByText('予定を変えました').first().waitFor();
  assert.equal(await page.getByText('予定を変えます').count(), 0);
  await shot(app, 'room-held');
  assert.equal(watching(), 1);

  step('minimised: let go; back: asked again');
  await app.main.run('electron.BrowserWindow.getAllWindows()[0].minimize()');
  await until(() => watching() === 0, 'closed while minimised', 3_000);
  await app.main.run('electron.BrowserWindow.getAllWindows()[0].restore()');
  await until(() => watching() === 1, 'open again');
  await live();

  step('Escape goes back and lets go');
  await page.keyboard.press('Escape');
  await element.waitFor({ state: 'detached' });
  await until(() => watching() === 0, 'closed at the PC', 3_000);
  await box(page).waitFor();

  step('from the menu; errors, talking without the picture, 再試行');
  await send('roombusy');
  await page.waitForTimeout(2500);
  await tap(page, 'メニュー');
  await says(page, 'しのの部屋');
  await shot(app, 'room-drawer');
  await tap(page, 'しのの部屋');
  await says(page, 'ほかの画面で開いています（429）');
  await shot(app, 'room-busy');
  const before = turns();
  await send('room');
  await until(() => turns() === before + 1, 'sent with no picture');
  await page.waitForTimeout(2500);
  await tap(page, '再試行');
  await live();
  // A drop while watching: one try by itself, then the button.
  const sofar = rooms.asked;
  await send('roomlost');
  await says(page, '部屋につながりません（room_unreachable）');
  assert.equal(rooms.asked, sofar + 1, 'tried once by itself');
  assert.equal(watching(), 0);
  await page.waitForTimeout(2000);
  await shot(app, 'room-lost');
  await send('room');
  await page.waitForTimeout(2500);
  await tap(page, '再試行');
  await live();

  step('a wide window with the room, and after it');
  await app.main.run(
    'electron.BrowserWindow.getAllWindows()[0].setContentSize(1100, 760)',
  );
  await until(async () => (await widthOf()) === 1100, 'the whole window');
  await until(
    async () => (await element.getAttribute('align')) === 'center',
    'in the middle',
  );
  await live();
  // The column at the left.
  assert.ok((await box(page).boundingBox()).x < 100);
  assert.ok((await box(page).boundingBox()).width < 440);
  await shot(app, 'room-wide');
  await app.main.run("(electron.nativeTheme.themeSource = 'dark')");
  await until(
    () => page.evaluate(() => document.body.className === 'theme-dark'),
    'the dark shell',
  );
  await shot(app, 'room-wide-dark');
  await app.main.run("(electron.nativeTheme.themeSource = 'light')");
  await tap(page, '戻る');
  await element.waitFor({ state: 'detached' });
  await until(() => watching() === 0, 'closed by 戻る', 3_000);
  await until(async () => (await widthOf()) === 760, 'the page as before');

  step('a wide window');
  await app.main.run(
    'electron.BrowserWindow.getAllWindows()[0].setContentSize(1100, 760)',
  );
  await page.waitForTimeout(800);
  const wide = await page.locator('lynx-view').boundingBox();
  assert.equal(Math.round(wide.width), 760);
  await shot(app, 'wide');
  await tap(page, 'メニュー');
  await shot(app, 'wide-drawer');
  await page.keyboard.press('Escape');
  await app.main.run(
    'electron.BrowserWindow.getAllWindows()[0].setContentSize(404, 720)',
  );

  step('the PC goes dark');
  await app.main.run("(electron.nativeTheme.themeSource = 'dark')");
  await until(
    () => page.evaluate(() => document.body.className === 'theme-dark'),
    'the dark shell',
  );
  await until(
    () =>
      page
        .locator('.theme-dark')
        .count()
        .then((n) => n > 1),
    'the dark app',
  );
  await shot(app, 'chat-dark');

  step('minimised and back');
  await app.main.run('electron.BrowserWindow.getAllWindows()[0].minimize()');
  await page.waitForTimeout(500);
  await app.main.run('electron.BrowserWindow.getAllWindows()[0].restore()');

  step('a second start focuses the first and leaves');
  {
    const env = { ...process.env };
    delete env['ELECTRON_RUN_AS_NODE'];
    const second = spawn(
      ELECTRON,
      [DIST, '--state-dir', state, '--port', String(PORT)],
      { env, stdio: 'ignore' },
    );
    running.add(second);
    const status = await new Promise((r) => second.on('exit', r));
    running.delete(second);
    assert.equal(status, 0);
    assert.equal(app.exit, null);
  }

  step('reload and restart keep the pairing');
  await page.reload();
  await box(page).waitFor();
  await says(page, '今日もお疲れさまでした。');
  assert.equal(app.said('desk-ready'), 1);
  assert.equal(app.said('desk-pair'), 1);
  assert.deepEqual(app.pageErrors ?? [], []);
  await close(app);
  app = await start(state);
  ({ page } = app);
  await until(() => app.said('desk-ready'), 'desk-ready');
  await box(page).waitFor();
  assert.equal(app.said('desk-pair'), 0);
  // Opened where it was.
  assert.ok(existsSync(join(state, 'window.json')));

  step('a request the page gives up is given up at the PC too');
  await page.evaluate(async () => {
    const post = (path, body) =>
      fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const r = await post('/v1/turns', {
      clientTurnId: 'givenup-1',
      text: 'wait 30',
    });
    const { turnId } = await r.json();
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1000);
    await fetch(`/v1/turns/${turnId}/events?after=99`, {
      signal: stop.signal,
    }).catch(() => {});
    await post(`/v1/turns/${turnId}/cancel`, {});
  });
  await until(() => givenUp, 'the door side closed', 3_000);
  assert.equal(givenUp.answered, false);
  await page.waitForTimeout(1500);

  step('401: the app says so, the token is forgotten, 再接続 pairs again');
  await box(page).click();
  await page.keyboard.type('unpair');
  await page.keyboard.press('Enter');
  await says(page, '再接続');
  await until(
    () => !/"token"/.test(readFileSync(join(state, 'keep.json'), 'utf8')),
    'the token gone',
  );
  await shot(app, 'removed');
  await page.getByText('再接続', { exact: true }).first().click();
  await until(() => app.said('desk-pair') === 1, 'asked for a code');
  await until(() => app.said('desk-ready') === 1, 'ready');
  await box(page).waitFor();
  // Only these lines ever go to the tray.
  for (const line of app.lines)
    assert.match(line, /^(\{"kind":"desk-(pair|ready)"\})?$/);
  await close(app);

  step('the next start after a 401 pairs by itself');
  {
    const revoked = await start(state, { code: () => null });
    await until(() => revoked.said('desk-ready'), 'ready');
    await close(revoked);
  }
  console.log('check:desktop: ok');
} catch (error) {
  // What the last start said, for the reason.
  const last = started.at(-1);
  if (last) console.log(last.lines, last.errors.slice(-2000));
  throw error;
} finally {
  // Only what this script started.
  for (const child of running) child.kill();
  door.server.closeAllConnections();
  door.server.close();
  await new Promise((r) => setTimeout(r, 500));
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
