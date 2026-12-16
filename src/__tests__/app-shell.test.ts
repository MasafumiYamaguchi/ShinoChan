import { expect, test } from '@rstest/core';
import html from '../../android/app/src/main/assets/app-shell.html?raw';
import bridgeKt from '../../android/app/src/main/java/dev/shinochan/app/AppBridge.kt?raw';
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
  PER_SECOND: number;
  SPARE: number;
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
  // Where the frame's messages go on to (the prelude), when a test joins them.
  const deliver: { to?: (m: unknown) => void } = {};
  const frame = {
    attrs: {} as Record<string, string>,
    srcdoc: '',
    contentWindow: {
      postMessage: (m: unknown) => {
        toFrame.push(m);
        deliver.to?.(m);
      },
    },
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
  return { win, fire, frame, made, toFrame, deliver };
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
      { ch: 'shino', id: 1, op: 'set', set: { x: 'y'.repeat(70_000) } },
      true,
    ),
  ).toBeNull();
  // Saving: each value is JSON text; the host gets the values, many keys at once.
  expect(
    fromTool(
      { ch: 'shino', id: 2, op: 'set', set: { items: '[1,2]', old: null } },
      true,
    ),
  ).toEqual({
    host: { t: 'kv', id: 2, set: { items: [1, 2], old: null } },
  });
  expect(
    fromTool(
      {
        ch: 'shino',
        id: 4,
        op: 'set',
        set: JSON.parse('{"__proto__":"{}","a":"1"}'),
      },
      true,
    )?.re,
  ).toMatchObject({ v: 'invalid' });
  const many = Object.fromEntries(
    Array.from({ length: 65 }, (_, i) => [`k${i}`, '1']),
  );
  for (const [set, why] of [
    [{ 'a/b': '1' }, 'invalid'],
    [{ ['x'.repeat(65)]: '1' }, 'invalid'],
    [{ a: '{' }, 'invalid'],
    [{ a: 1 }, 'invalid'],
    [{}, 'invalid'],
    [['1'], 'invalid'],
    ['a', 'invalid'],
    [many, 'invalid'],
    [{ a: '1', b: `"${'y'.repeat(16_400)}"` }, 'too_large'],
  ] as const)
    expect(fromTool({ ch: 'shino', id: 5, op: 'set', set }, true)).toEqual({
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
    data: { ch: 'shino', id: 1, op: 'set', set: { n: '1' } },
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
  const hook: { to?: (m: Msg) => void } = {};
  const up = {
    postMessage: (m: Msg) => {
      posted.push(m);
      hook.to?.(m);
    },
  };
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
  const send = (data: Msg) => {
    for (const f of listeners)
      f({ source: up, data, stopImmediatePropagation: () => {} });
  };
  return { w, doc, posted, style, answer, hook, up, send };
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
// localStorage's key in shino.kv: 'ls.' and the name's UTF-8 in base64url.
const lsKeyOf = (k: string) =>
  `ls.${btoa(String.fromCharCode(...new TextEncoder().encode(k)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')}`;
// The prelude's writes wait 100 ms to go together.
const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms));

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
  const again = shino.kv.set('n', 1);
  const more = shino.kv.set('m', 2);
  expect(shino.kv.get('items')).toEqual([{ what: 'パン', yen: 200 }]);
  // The first at once; the rest together, a moment later.
  expect(posted).toEqual([
    {
      ch: 'shino',
      id: 1,
      op: 'set',
      set: { items: '[{"what":"パン","yen":200}]' },
    },
  ]);
  await tick();
  expect(posted[1]).toEqual({
    ch: 'shino',
    id: 2,
    op: 'set',
    set: { n: '1', m: '2' },
  });
  answer(1, true);
  answer(2, true);
  expect(await saved).toBe(true);
  expect(await again).toBe(true);
  expect(await more).toBe(true);
  void shino.kv.set('m', null).catch(() => {});
  // null takes it away.
  void shino.kv.set('items', null).catch(() => {});
  expect(shino.kv.keys()).toEqual(['n']);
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
  // A refusal from the host comes back as its word; too large: the copy is as the host has it.
  await tick();
  const before = posted.length;
  const late = shino.kv.set('n', 2);
  const gone = shino.kv.set('items', 5);
  await tick();
  for (const m of posted.slice(before))
    answer(m.id as number, false, 'too_large');
  await expect(late).rejects.toBe('too_large');
  await expect(gone).rejects.toBe('too_large');
  expect(shino.kv.get('n')).toBe(1);
  // items (taken away, then 5, both refused) is back as the host has it.
  expect(shino.kv.get('items')).toEqual([{ what: 'パン', yen: 200 }]);
  // Lost on the way: refused, but it stays in the copy (it may well be on the PC).
  await tick();
  const lostAt = posted.length;
  const lost = shino.kv.set('n', 3);
  answer(posted[lostAt]?.id as number, false, 'lost');
  await expect(lost).rejects.toBe('lost');
  expect(shino.kv.get('n')).toBe(3);
});

test('closing sends the writes that wait first, from shino.close and when the host asks', async () => {
  const one = run({});
  one.ls.setItem('a', '1');
  one.ls.setItem('b', '2');
  void one.shino.kv.set('c', 3);
  one.shino.close();
  expect(
    one.posted.map((m) => [m.op, m.set && Object.keys(m.set as Msg)]),
  ).toEqual([
    ['set', [lsKeyOf('a')]],
    // a has no answer yet: it goes again, in case it comes back refused too late.
    ['set', [lsKeyOf('b'), 'c', lsKeyOf('a')]],
    ['close', undefined],
  ]);
  expect(one.posted[1]?.last).toBe(true);
  const two = run({});
  void two.shino.kv.set('x', 1);
  void two.shino.kv.set('y', 2);
  two.send({ ch: 'shino', op: 'flush' });
  expect(two.posted.map((m) => m.op)).toEqual(['set', 'set', 'flushed']);
  expect(two.posted[1]?.set).toEqual({ y: '2', x: '1' });
  // All answered, nothing waiting: only the word.
  two.answer(1, true);
  two.answer(2, true);
  await flush();
  two.send({ ch: 'shino', op: 'flush' });
  expect(two.posted.map((m) => m.op)).toEqual([
    'set',
    'set',
    'flushed',
    'flushed',
  ]);
  await tick();
  expect(two.posted).toHaveLength(4);
  // The shell passes both ways.
  expect(shell.fromHost(JSON.stringify({ t: 'flush' }))).toEqual({
    ch: 'shino',
    op: 'flush',
  });
  expect(shell.fromTool({ ch: 'shino', op: 'flushed' }, false)).toEqual({
    host: { t: 'flushed' },
  });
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
  expect(posted).toHaveLength(1);
  await tick();
  expect(posted).toHaveLength(2);
  expect(Object.keys(posted[1]?.set as Msg)).toHaveLength(1);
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
      data: { ch: 'shino', id, op: 'set', set: { n: '1' } },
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

// The host's Flood (AppBridge.kt), as it counts: the messages of the last second, this one too.
const FLOOD_PER_S = Number(/const val FLOOD_PER_S = (\d+)/.exec(bridgeKt)?.[1]);
function floodHit(times: number[]) {
  const window: number[] = [];
  for (const now of times) {
    while (window.length && now - (window[0] as number) >= 1000) window.shift();
    window.push(now);
    if (window.length > FLOOD_PER_S) return true;
  }
  return false;
}

test("what the shell's bucket lets through never makes the host close the app", () => {
  expect(FLOOD_PER_S).toBeGreaterThanOrEqual(
    shell.BURST + shell.PER_SECOND + shell.SPARE + 10,
  );
  // As many as it takes, every millisecond, after quiet and again later.
  for (const start of [0, 37, 999]) {
    const take = shell.bucket(start);
    const out: number[] = [];
    for (let t = start; t < start + 5000; t++) while (take(t)) out.push(t);
    expect(out.length).toBeGreaterThan(shell.BURST + 4 * shell.PER_SECOND);
    expect(floodHit(out)).toBe(false);
    // And the spare ones for closing, all at the busiest moment.
    const most = [...out, ...Array(shell.SPARE).fill(start + 500)].sort(
      (a, b) => a - b,
    );
    expect(floodHit(most)).toBe(false);
  }
  // At random times.
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let run = 0; run < 20; run++) {
    const take = shell.bucket(0);
    const out: number[] = [];
    let t = 0;
    for (let i = 0; i < 3000; i++) {
      t += rnd() < 0.5 ? 0 : rnd() * 40;
      if (take(t)) out.push(t);
    }
    expect(floodHit(out)).toBe(false);
  }
});

// The prelude, the shell and a host that writes what it is given, joined.
function joined(kv: Record<string, unknown> = {}) {
  const app = run(kv);
  const sh = shellWindow();
  load(sh.win);
  const written: Record<string, unknown> = {};
  const heard: Msg[] = [];
  const port = {
    onmessage: null as Listener | null,
    postMessage: (s: string) => {
      const d = JSON.parse(s);
      heard.push(d);
      if (d.t !== 'kv') return;
      Object.assign(written, d.set);
      queueMicrotask(() =>
        port.onmessage?.({
          data: JSON.stringify({ t: 're', id: d.id, ok: true }),
        }),
      );
    },
  };
  sh.fire({ source: null, data: shell.PORT_WORD, ports: [port] });
  port.onmessage?.({ data: JSON.stringify(init) });
  app.hook.to = (m) => sh.fire({ source: sh.frame.contentWindow, data: m });
  sh.deliver.to = (m) =>
    app.answer((m as Msg).re as number, (m as Msg).ok as boolean, (m as Msg).v);
  return { ...app, written, heard, toFrame: sh.toFrame };
}

test('60 localStorage writes at once all reach the host, even with the bucket spent', async () => {
  const { ls, written, posted, toFrame, hook } = joined();
  // Just as they go, the app has spent the bucket on nonsense.
  const forward = hook.to;
  let spent = false;
  hook.to = (m) => {
    if (m.op === 'set' && !spent) {
      spent = true;
      for (let i = 0; i < 100; i++)
        forward?.({ ch: 'shino', id: 10_000 + i, op: 'nope' });
    }
    forward?.(m);
  };
  for (let i = 0; i < 60; i++) ls.setItem(`k${i}`, `v${i}`);
  // Refused for 'limit' at first, then tried again until there is room.
  await tick(600);
  const setIds = new Set(posted.filter((m) => m.op === 'set').map((m) => m.id));
  expect(setIds.size).toBeGreaterThan(1);
  expect(
    toFrame.some((m) => setIds.has((m as Msg).re) && (m as Msg).v === 'limit'),
  ).toBe(true);
  expect(Object.keys(written)).toHaveLength(60);
  for (let i = 0; i < 60; i++) {
    expect(ls.getItem(`k${i}`)).toBe(`v${i}`);
    expect(written[Object.keys(written)[i] as string]).toMatch(/^v\d+$/);
  }
  expect(new Set(Object.values(written))).toEqual(
    new Set(Array.from({ length: 60 }, (_, i) => `v${i}`)),
  );
});

test('a large batch of writes goes in messages within the 64 KiB', async () => {
  const { shino, posted } = joined();
  for (let i = 0; i < 12; i++)
    void shino.kv.set(`b${i}`, '"'.repeat(8000)).catch(() => {});
  await tick();
  const sets = posted.filter((m) => m.op === 'set');
  expect(sets.length).toBeGreaterThan(1);
  for (const m of sets)
    expect(JSON.stringify(m).length).toBeLessThan(shell.MESSAGE_MAX);
});

test('with the bucket spent, closing still saves everything and closes at once', () => {
  const { ls, shino, up, written, heard } = joined();
  for (let i = 0; i < 120; i++)
    up.postMessage({ ch: 'shino', id: 10_000 + i, op: 'nope' });
  for (let i = 0; i < 20; i++) ls.setItem(`k${i}`, `v${i}`);
  void shino.kv.set('total', 20);
  // Nothing got through the bucket; on close all of it goes, and the close, now.
  expect(Object.keys(written)).toHaveLength(0);
  shino.close();
  expect(Object.keys(written)).toHaveLength(21);
  expect(written.total).toBe(20);
  expect(heard[heard.length - 1]).toEqual({ t: 'close' });
  // The host's flush too, and its word back.
  const two = joined();
  for (let i = 0; i < 120; i++)
    two.up.postMessage({ ch: 'shino', id: 10_000 + i, op: 'nope' });
  two.ls.setItem('a', '1');
  two.send({ ch: 'shino', op: 'flush' });
  expect(two.written).toEqual({ [lsKeyOf('a')]: '1' });
  expect(two.heard[two.heard.length - 1]).toEqual({ t: 'flushed' });
  // Spare ones are only for closing: other messages are still refused.
  void two.shino.kv.set('b', 2).catch(() => {});
  expect(two.toFrame[two.toFrame.length - 1]).toMatchObject({ v: 'limit' });
  expect(two.written).not.toHaveProperty('b');
});
