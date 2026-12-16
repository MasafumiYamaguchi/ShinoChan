import { expect, test } from '@rstest/core';

import html from '../../android/app/src/main/assets/app-shell.html?raw';
import { COLORS as PHONE } from '../theme/colors';
import fixture from './fixtures/apps-v1.json';

// The mini-apps' shell (android/app/src/main/assets/app-shell.html): its checks, the frame
// it makes, and the prelude the app runs with, against stand-ins for the WebView's windows.

type Msg = Record<string, unknown>;
type Out = { host?: Msg; re?: Msg } | null;
type Shell = {
  CSP: string;
  PORT_WORD: string;
  MESSAGE_MAX: number;
  LIMITS: {
    value: number;
    keys: number;
    app: number;
    text: number;
    data: number;
  };
  BURST: number;
  bucket: (now: number) => (at: number) => boolean;
  COLORS: Record<'light' | 'dark', Record<string, string>>;
  prelude: (boot: unknown) => void;
  srcdocOf: (init: unknown) => string;
  fromTool: (d: unknown, touched: boolean) => Out;
  fromHost: (s: unknown) => Msg | null;
};

const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? '';
type Listener = (e: unknown) => void;
// The shell's window: what start() listens with, and the frame it makes.
function shellWindow(active = true) {
  const listeners: Listener[] = [];
  const toFrame: unknown[] = [];
  const frame = {
    attrs: {} as Record<string, string>,
    srcdoc: '',
    contentWindow: { postMessage: (m: unknown) => toFrame.push(m) },
    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    },
  };
  const made: (typeof frame)[] = [];
  const win = {
    navigator: { userActivation: { isActive: active } },
    addEventListener: (_: string, f: Listener) => listeners.push(f),
    document: {
      documentElement: { style: {} as Record<string, string> },
      body: { appendChild: (f: typeof frame) => made.push(f) },
      createElement: () => frame,
    },
  };
  const fire = (e: unknown) => {
    for (const f of listeners) f(e);
  };
  return { win, fire, frame, made, toFrame };
}
const load = (win: unknown) =>
  new Function('window', `${script}\nreturn ShinoShell;`)(win) as Shell;
const shell = load(shellWindow().win);

const init = {
  t: 'init',
  html: fixture.doc.response.html,
  kv: fixture.kv.response.kv,
  theme: 'dark',
  appId: 'a_k3f9x2m1',
  version: 3,
  name: '家計簿',
};

test('the shell and the frame are closed by the same CSP, with eval but no way out', () => {
  expect(html).toContain(
    `<meta http-equiv="Content-Security-Policy" content="${shell.CSP}">`,
  );
  expect(html).toContain(
    '<meta http-equiv="x-dns-prefetch-control" content="off">',
  );
  expect(shell.CSP).toContain("script-src 'unsafe-inline' 'unsafe-eval'");
  for (const closed of [
    "default-src 'none'",
    "connect-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ])
    expect(shell.CSP).toContain(closed);
  // Nothing in the shell itself asks for more.
  expect(html).not.toMatch(
    /allow-same-origin|allow-popups|allow-forms|allow-modals|allow-top-navigation/,
  );
  expect(html).not.toMatch(/https?:\/\/(?!shino-app\.invalid)/);
});

test('the frame gets the head first, the values as data, then the app without its doctype', () => {
  const doc = shell.srcdocOf({
    ...init,
    html: '<!DOCTYPE html>\n<html><body>x</body></html>',
    kv: { a: '</script><script>parent.x=1</script>', b: '\u2028' },
  });
  expect(
    doc.startsWith(
      '<!doctype html><meta charset="utf-8"><meta http-equiv="x-dns-prefetch-control" content="off"><meta http-equiv="Content-Security-Policy"',
    ),
  ).toBe(true);
  // One script: the prelude. A value never ends it, and is only a string for JSON.parse.
  expect(doc.split('</script>')).toHaveLength(2);
  expect(doc).toContain(')(JSON.parse("{');
  expect(doc).not.toContain('\u2028');
  expect(doc.endsWith('<html><body>x</body></html>')).toBe(true);
  expect(doc).not.toMatch(/<!DOCTYPE html>\n/);
});

test("the app's colours are the phone's", () => {
  for (const theme of ['light', 'dark'] as const) {
    const c = PHONE[theme];
    expect(shell.COLORS[theme]).toEqual({
      bg: c.bg,
      fg: c.ink,
      accent: c.accent,
      muted: c['ink-muted'],
      card: c.surface,
      line: c.line,
    });
  }
});

test('what the frame asks is checked before the host hears of it', () => {
  const { fromTool } = shell;
  expect(fromTool({ ch: 'other', id: 1, op: 'close' }, true)).toBeNull();
  expect(fromTool({ ch: 'shino', id: 1, op: 'remind' }, true)).toBeNull();
  expect(fromTool({ ch: 'shino', op: 'close' }, false)).toEqual({
    host: { t: 'close' },
  });
  expect(
    fromTool(
      { ch: 'shino', id: 1, op: 'set', key: 'x', value: 'y'.repeat(70_000) },
      true,
    ),
  ).toBeNull();
  // Saving: the value is JSON text; the host gets the value.
  expect(
    fromTool(
      { ch: 'shino', id: 2, op: 'set', key: 'items', value: '[1,2]' },
      true,
    ),
  ).toEqual({
    host: { t: 'kv', id: 2, set: { items: [1, 2] } },
  });
  expect(
    fromTool({ ch: 'shino', id: 3, op: 'set', key: 'items', value: null }, true)
      ?.host,
  ).toMatchObject({
    set: { items: null },
  });
  expect(
    fromTool(
      { ch: 'shino', id: 4, op: 'set', key: '__proto__', value: '{"a":1}' },
      true,
    )?.re,
  ).toMatchObject({ v: 'invalid' });
  for (const [key, value, why] of [
    ['a/b', '1', 'invalid'],
    ['x'.repeat(65), '1', 'invalid'],
    ['a', '{', 'invalid'],
    ['a', 1, 'invalid'],
    ['a', `"${'y'.repeat(16_400)}"`, 'too_large'],
  ])
    expect(
      fromTool({ ch: 'shino', id: 5, op: 'set', key, value }, true),
    ).toEqual({
      re: { ch: 'shino', re: 5, ok: false, v: why },
    });
  // Sending: only just after a touch, and within its limits.
  expect(
    fromTool(
      { ch: 'shino', id: 6, op: 'send', text: '合計は？', data: '{"m":12}' },
      true,
    ),
  ).toEqual({
    host: { t: 'send', id: 6, text: '合計は？', data: { m: 12 } },
  });
  expect(
    fromTool({ ch: 'shino', id: 7, op: 'send', text: '合計は？' }, false)?.re,
  ).toMatchObject({ v: 'no_touch' });
  expect(
    fromTool({ ch: 'shino', id: 8, op: 'send', text: 'x'.repeat(201) }, true)
      ?.re,
  ).toMatchObject({ v: 'invalid' });
  expect(
    fromTool(
      {
        ch: 'shino',
        id: 9,
        op: 'send',
        text: 'x',
        data: `"${'d'.repeat(3000)}"`,
      },
      true,
    )?.re,
  ).toMatchObject({ v: 'invalid' });
  expect(
    fromTool({ ch: 'shino', id: 1.5, op: 'send', text: 'x' }, true),
  ).toBeNull();
});

test("the host's answers reach the frame; nothing else does", () => {
  expect(
    shell.fromHost(JSON.stringify({ t: 're', id: 3, ok: false, v: 'busy' })),
  ).toEqual({
    ch: 'shino',
    re: 3,
    ok: false,
    v: 'busy',
  });
  expect(shell.fromHost(JSON.stringify(init))).toBeNull();
  expect(shell.fromHost({ t: 're', id: 1, ok: true })).toBeNull();
  expect(
    shell.fromHost(
      JSON.stringify({ t: 're', id: 1, ok: true, v: 'x'.repeat(70_000) }),
    ),
  ).toBeNull();
});

test('one port, from the host, before the app; the app in a frame with scripts only', () => {
  const { win, fire, frame, made, toFrame } = shellWindow();
  load(win);
  const sent: string[] = [];
  const port = {
    postMessage: (s: string) => sent.push(s),
    onmessage: null as Listener | null,
  };
  // From a page, or without the word: not the host's.
  fire({ source: frame.contentWindow, data: shell.PORT_WORD, ports: [port] });
  fire({ source: null, data: 'other', ports: [port] });
  expect(port.onmessage).toBeNull();
  fire({ source: null, data: shell.PORT_WORD, ports: [port] });
  const second = { postMessage: () => {}, onmessage: null };
  fire({ source: null, data: shell.PORT_WORD, ports: [second] });
  expect(second.onmessage).toBeNull();

  port.onmessage?.({ data: JSON.stringify({ t: 're', id: 1, ok: true }) });
  expect(made).toEqual([]);
  port.onmessage?.({ data: JSON.stringify(init) });
  expect(made).toHaveLength(1);
  expect(frame.attrs).toEqual({
    sandbox: 'allow-scripts',
    referrerpolicy: 'no-referrer',
    title: '家計簿',
  });
  expect(frame.srcdoc).toContain('\\"appId\\":\\"a_k3f9x2m1\\"');
  expect(win.document.documentElement.style.background).toBe(
    shell.COLORS.dark.bg,
  );
  // A second app is not opened over it.
  port.onmessage?.({ data: JSON.stringify({ ...init, appId: 'a_other' }) });
  expect(made).toHaveLength(1);

  // Only the frame's messages are the app's.
  fire({ source: {}, data: { ch: 'shino', op: 'close' } });
  expect(sent).toEqual([]);
  fire({
    source: frame.contentWindow,
    data: { ch: 'shino', id: 1, op: 'set', key: 'n', value: '1' },
  });
  fire({ source: frame.contentWindow, data: { ch: 'shino', op: 'close' } });
  expect(sent.map((s) => JSON.parse(s))).toEqual([
    { t: 'kv', id: 1, set: { n: 1 } },
    { t: 'close' },
  ]);
  port.onmessage?.({ data: JSON.stringify({ t: 're', id: 1, ok: true }) });
  expect(toFrame).toEqual([{ ch: 'shino', re: 1, ok: true }]);
});

test('no touch on the page: sending is refused by the shell too', () => {
  const { win, fire, frame, toFrame } = shellWindow(false);
  load(win);
  const port = { postMessage: () => {}, onmessage: null as Listener | null };
  fire({ source: null, data: shell.PORT_WORD, ports: [port] });
  port.onmessage?.({ data: JSON.stringify(init) });
  fire({
    source: frame.contentWindow,
    data: { ch: 'shino', id: 4, op: 'send', text: 'x' },
  });
  expect(toFrame).toEqual([{ ch: 'shino', re: 4, ok: false, v: 'no_touch' }]);
});

// --- The prelude, in the app's frame ---

function frameWindow() {
  const posted: Msg[] = [];
  const listeners: Listener[] = [];
  const style: Record<string, string> = {};
  const up = { postMessage: (m: Msg) => posted.push(m) };
  const w = {
    parent: up,
    addEventListener: (_: string, f: Listener) => listeners.push(f),
  } as Record<string, unknown>;
  const doc = {
    readyState: 'complete',
    documentElement: {
      style: { setProperty: (k: string, v: string) => (style[k] = v) },
    },
    addEventListener: () => {},
  };
  const answer = (re: number, ok: boolean, v?: unknown) => {
    for (const f of listeners)
      f({
        source: up,
        data: { ch: 'shino', re, ok, v },
        stopImmediatePropagation: () => {},
      });
  };
  return { w, doc, posted, style, answer };
}
type Bridge = {
  ready: Promise<unknown>;
  kv: {
    get(k: string): unknown;
    set(k: string, v: unknown): Promise<unknown>;
    keys(): string[];
  };
  send(text: string, data?: unknown): Promise<unknown>;
  close(): void;
};
type Store = Record<string, unknown> & {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
  clear(): void;
  key(i: number): string | null;
  length: number;
};
function run(kv: Record<string, unknown> = init.kv) {
  const f = frameWindow();
  const literal =
    /\(JSON\.parse\(("(?:[^"\\]|\\.)*")\)\);<\/script>/.exec(
      shell.srcdocOf({ ...init, kv }),
    )?.[1] ?? '"{}"';
  const boot = JSON.parse(JSON.parse(literal));
  new Function(
    'window',
    'document',
    'Navigator',
    `return (${shell.prelude.toString()})`,
  )(
    f.w,
    f.doc,
    undefined,
  )(boot);
  return { ...f, shino: f.w.shino as Bridge, ls: f.w.localStorage as Store };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

test('shino.ready gives the app what it is; its colours are set', async () => {
  const { shino, style, w } = run();
  expect(await shino.ready).toEqual({
    theme: 'dark',
    appId: 'a_k3f9x2m1',
    version: 3,
    name: '家計簿',
  });
  expect(style['--shino-bg']).toBe(shell.COLORS.dark.bg);
  expect(style['color-scheme']).toBe('dark');
  // Ways out are gone, and the bridge cannot be replaced.
  for (const name of [
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'RTCPeerConnection',
    'open',
  ])
    expect(w[name]).toBeUndefined();
  expect(() => {
    w.shino = {};
  }).toThrow();
});

test('shino.kv: read here at once, written through the host, within the limits', async () => {
  const { shino, posted, answer } = run();
  expect(shino.kv.get('items')).toEqual([{ what: 'お茶', yen: 150 }]);
  expect(shino.kv.get('none')).toBeNull();
  const saved = shino.kv.set('items', [{ what: 'パン', yen: 200 }]);
  expect(shino.kv.get('items')).toEqual([{ what: 'パン', yen: 200 }]);
  expect(posted).toEqual([
    {
      ch: 'shino',
      id: 1,
      op: 'set',
      key: 'items',
      value: '[{"what":"パン","yen":200}]',
    },
  ]);
  answer(1, true);
  expect(await saved).toBe(true);
  // null takes it away.
  void shino.kv.set('items', null).catch(() => {});
  expect(shino.kv.keys()).toEqual([]);
  await expect(shino.kv.set('a b', 1)).rejects.toBe('invalid');
  await expect(shino.kv.set('f', () => 1)).rejects.toBe('invalid');
  await expect(shino.kv.set('big', 'x'.repeat(16_384))).rejects.toBe(
    'too_large',
  );
  const many = run({});
  for (let i = 0; i < 64; i++)
    void many.shino.kv.set(`k${i}`, i).catch(() => {});
  await expect(many.shino.kv.set('k64', 1)).rejects.toBe('too_large');
  const heavy = run({});
  for (let i = 0; i < 16; i++)
    void heavy.shino.kv.set(`h${i}`, 'x'.repeat(16_000)).catch(() => {});
  await expect(heavy.shino.kv.set('h16', 'x'.repeat(16_000))).rejects.toBe(
    'too_large',
  );
  // A refusal from the host comes back as its word.
  const late = shino.kv.set('n', 1);
  answer(posted[posted.length - 1]?.id as number, false, 'too_large');
  await expect(late).rejects.toBe('too_large');
});

test('localStorage is kept in shino.kv', async () => {
  const { ls, shino, posted } = run({});
  ls.setItem('メモ', 'おはよう');
  ls.count = '3';
  expect(ls.getItem('メモ')).toBe('おはよう');
  expect(ls.count).toBe('3');
  expect(ls.length).toBe(2);
  expect([ls.key(0), ls.key(1)].sort()).toEqual(['count', 'メモ']);
  expect(shino.kv.keys().every((k) => /^ls\.[A-Za-z0-9_-]+$/.test(k))).toBe(
    true,
  );
  expect(posted).toHaveLength(2);
  ls.removeItem('count');
  expect(ls.getItem('count')).toBeNull();
  expect(() => ls.setItem('x'.repeat(60), '1')).toThrow();
  ls.clear();
  expect(ls.length).toBe(0);
  await flush();
});

test('shino.send: its word back, or why not', async () => {
  const { shino, posted, answer } = run();
  const sent = shino.send('今月の合計は？', { month: '2026-12' });
  expect(posted[0]).toEqual({
    ch: 'shino',
    id: 1,
    op: 'send',
    text: '今月の合計は？',
    data: '{"month":"2026-12"}',
  });
  answer(1, true);
  expect(await sent).toBe(true);
  const busy = shino.send('もう一回');
  answer(2, false, 'busy');
  await expect(busy).rejects.toBe('busy');
  await expect(shino.send('x'.repeat(201))).rejects.toBe('invalid');
  await expect(shino.send('x', { d: 'x'.repeat(3000) })).rejects.toBe(
    'invalid',
  );
  shino.close();
  expect(posted[posted.length - 1]).toEqual({ ch: 'shino', op: 'close' });
});

test('so many messages at once, then so many a second; the rest refused before the host', () => {
  const take = shell.bucket(0);
  let n = 0;
  while (take(0)) n++;
  expect(n).toBe(shell.BURST);
  expect(take(10)).toBe(false);
  expect(take(100)).toBe(true);
  const { win, fire, frame, toFrame } = shellWindow();
  load(win);
  const sent: string[] = [];
  const port = {
    postMessage: (s: string) => sent.push(s),
    onmessage: null as Listener | null,
  };
  fire({ source: null, data: shell.PORT_WORD, ports: [port] });
  port.onmessage?.({ data: JSON.stringify(init) });
  for (let id = 1; id <= shell.BURST + 5; id++)
    fire({
      source: frame.contentWindow,
      data: { ch: 'shino', id, op: 'set', key: 'n', value: '1' },
    });
  expect(sent.length).toBeLessThanOrEqual(shell.BURST + 1);
  expect(toFrame[toFrame.length - 1]).toMatchObject({ ok: false, v: 'limit' });
});

test('localStorage looks like a Storage to Object.keys and in; __proto__ is not a key', async () => {
  const { ls, shino } = run(JSON.parse('{"__proto__":1,"ok":2}'));
  expect(shino.kv.keys()).toEqual(['ok']);
  ls.setItem('a', '1');
  ls.b = '2';
  expect(Object.keys(ls).sort()).toEqual(['a', 'b']);
  expect('a' in ls).toBe(true);
  expect('none' in ls).toBe(false);
  expect(Object.getOwnPropertyDescriptor(ls, 'a')?.value).toBe('1');
  await expect(shino.kv.set('__proto__', 1)).rejects.toBe('invalid');
  await flush();
});
