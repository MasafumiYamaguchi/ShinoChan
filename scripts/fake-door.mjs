// A stand-in for the backend the app talks to: the same HTTP contract, canned replies.
// For building the client and for trying the network path from a phone (spikes/door).
//
//   node scripts/fake-door.mjs [--port 47100] [--trial]
//
// Listens on 127.0.0.1 only. To reach it from a phone, put a private tunnel in front
// (docs/connection.md). Prints an 8-digit pairing code, good for one pairing within
// 5 minutes; with --trial it stays good until the server stops.
//
//   POST /v1/pair                {code, deviceName}      -> {token, deviceId}
//   GET  /v1/state                                       -> {state, activeTurnId?}
//   POST /v1/turns               {clientTurnId, text}    -> 202 {turnId} (200: seen before)
//   GET  /v1/turns/:id/events?after=n   waits up to 8 s  -> {events, next, done}
//   POST /v1/turns/:id/cancel                            -> 202 (200: already over)
//
// Words that make something else happen than the usual reply (start the text with one):
//   wait N    she thinks for N seconds
//   long      a first phrase, more thinking, then several sentences
//   silent    she says nothing          fail      the reply fails
//   forget    the turn before this one is forgotten
//   sleep N, start N, pc N   for N seconds after the reply (20 if none) she sleeps, the
//             app is starting, or a turn runs on the PC: texts are refused
//   unpair    this phone is removed after the reply
//
// Extra routes under /__spike are for the network trial only.
import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_BODY = 32 * 1024;
const MAX_TEXT = 2000;
const MAX_CODE_TRIES = 5;
const CODE_MS = 5 * 60_000;
const CLIENT_TURN_ID = /^[A-Za-z0-9_-]{8,64}$/;
const ROOT = join(import.meta.dirname, '..');

const digest = (s) => createHash('sha256').update(s).digest();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

async function readJson(req) {
  if (!(req.headers['content-type'] ?? '').startsWith('application/json'))
    throw new HttpError(415, 'json_only');
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'too_large');
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}

/** One turn: numbered events, and whoever is waiting for the next one. */
class Turn {
  constructor(id) {
    this.id = id;
    this.events = [];
    this.done = false;
    this.cancelled = false;
    this.waiters = new Set();
  }
  push(event) {
    if (this.done) return;
    this.events.push({ n: this.events.length + 1, ...event });
    if (event.type === 'done') this.done = true;
    for (const wake of this.waiters) wake();
    this.waiters.clear();
  }
  after(n) {
    return this.events.filter((e) => e.n > n);
  }
  wait(ms) {
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      this.waiters.add(wake);
    });
  }
}

const REPLY = ['おかえりなさい。', '今日もお疲れさまでした。'];
const LONG = [
  'そうですね、三つあります。',
  'まず、温かいお茶を淹れて、少し座ってください。',
  '次に、明日の支度を先に済ませてしまいましょう。',
  '最後に、今日は早めに休んでくださいね。',
];

// What she "says". before: the turn before this one.
async function play(turn, text, before) {
  const [, word = '', n] = /^([a-z]+)(?: (\d{1,3}))?/.exec(text) ?? [];
  const say = async (lines) => {
    for (const line of lines) {
      if (turn.cancelled) return;
      turn.push({ type: 'text', text: line });
      await sleep(400);
    }
  };
  // Stops waiting when she is told to stop, as the real one does.
  const think = async (ms) => {
    const until = Date.now() + ms;
    while (!turn.cancelled && Date.now() < until)
      await sleep(Math.min(100, until - Date.now()));
  };
  if (word === 'forget') {
    turn.push({ type: 'forgotten', turnId: before?.id ?? null });
    await say(['忘れました。']);
  } else {
    turn.push({ type: 'thinking' });
    await think(word === 'wait' && n ? Number(n) * 1000 : 600);
    if (word === 'fail') return turn.push({ type: 'done', reason: 'failed' });
    if (word === 'silent' && !turn.cancelled) turn.push({ type: 'silent' });
    else if (word === 'long') {
      await say(['少し考えますね。']);
      if (!turn.cancelled) turn.push({ type: 'thinking' });
      await think(2500);
      await say(LONG);
    } else await say(REPLY);
  }
  turn.push({ type: 'done', reason: turn.cancelled ? 'cancelled' : 'stop' });
}

const MOOD = { sleep: 'sleeping', start: 'starting', pc: 'busy' };
const REFUSED = { sleeping: 423, starting: 503, busy: 409 };

export function createDoor({
  // Below 10 s: Lynx on Android gives up on a silent request then (docs/connection.md).
  holdMs = 8_000,
  trial = false,
  log = console.log,
} = {}) {
  const code = String(randomInt(0, 100_000_000)).padStart(8, '0');
  const codeUntil = trial ? Number.POSITIVE_INFINITY : Date.now() + CODE_MS;
  let tries = 0;
  let codeUsed = false;
  const devices = new Map(); // deviceId -> digest of its token
  const turns = new Map();
  const seen = new Map(); // clientTurnId -> turnId
  let active = null;
  let last = null;
  // Why she takes no text right now, other than a turn of the phone's.
  let mood = null; // {state, until: ms}

  const moodNow = () => {
    if (mood && Date.now() > mood.until) mood = null;
    return mood;
  };
  // What a word asks for once its reply is over.
  const afterwards = (text) => {
    const [, word = '', n] = /^([a-z]+)(?: (\d{1,3}))?/.exec(text) ?? [];
    if (MOOD[word])
      mood = {
        state: MOOD[word],
        until: Date.now() + (n ? Number(n) : 20) * 1000,
      };
    if (word === 'unpair') devices.clear();
  };

  const authorized = (header) => {
    if (typeof header !== 'string' || !header.startsWith('Bearer '))
      return false;
    const got = digest(header.slice(7));
    return [...devices.values()].some((want) => timingSafeEqual(want, got));
  };
  const turnOf = (id) => {
    const turn = turns.get(id);
    if (!turn) throw new HttpError(404, 'unknown_turn');
    return turn;
  };

  async function route(req, url, res) {
    const key = `${req.method} ${url.pathname}`;
    // A web page's request: the backend serves none. If Lynx sent an Origin, it shows here.
    if (req.headers.origin !== undefined) throw new HttpError(403, 'origin');
    if (key === 'POST /v1/pair') {
      const body = await readJson(req);
      const name = body?.deviceName;
      if (
        !/^\d{8}$/.test(body?.code ?? '') ||
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > 40
      )
        throw new HttpError(400, 'bad_request');
      if (codeUsed || tries >= MAX_CODE_TRIES || Date.now() > codeUntil)
        throw new HttpError(429, 'over');
      tries++;
      if (body.code !== code) throw new HttpError(403, 'wrong');
      if (trial) tries = 0;
      else codeUsed = true;
      const token = randomBytes(32).toString('base64url');
      const deviceId = randomUUID();
      devices.set(deviceId, digest(token));
      return [200, { token, deviceId }];
    }
    if (!authorized(req.headers.authorization))
      throw new HttpError(401, 'unauthorized');

    if (key === 'GET /v1/state')
      return [
        200,
        active
          ? { state: 'busy', activeTurnId: active.id }
          : moodNow()?.state === 'sleeping'
            ? { state: 'sleeping', until: new Date(mood.until).toISOString() }
            : { state: mood?.state ?? 'ready' },
      ];

    if (key === 'POST /v1/turns') {
      const body = await readJson(req);
      const { clientTurnId, text } = body ?? {};
      if (
        typeof clientTurnId !== 'string' ||
        !CLIENT_TURN_ID.test(clientTurnId)
      )
        throw new HttpError(400, 'bad_request');
      // Sent again: the same turn, whatever she is doing now.
      const before = seen.get(clientTurnId);
      if (before) return [200, { turnId: before }];
      if (typeof text !== 'string' || !text.trim())
        throw new HttpError(400, 'bad_request');
      if ([...text].length > MAX_TEXT) throw new HttpError(413, 'too_large');
      if (active) throw new HttpError(409, 'busy');
      if (moodNow()) throw new HttpError(REFUSED[mood.state], mood.state);
      const turn = new Turn(randomUUID());
      turns.set(turn.id, turn);
      seen.set(clientTurnId, turn.id);
      active = turn;
      void play(turn, text, last).finally(() => {
        if (active === turn) active = null;
        afterwards(text);
      });
      last = turn;
      return [202, { turnId: turn.id }];
    }

    const events = /^\/v1\/turns\/([^/]+)\/events$/.exec(url.pathname);
    if (events && req.method === 'GET') {
      const turn = turnOf(events[1]);
      const after = Number(url.searchParams.get('after') ?? 0) || 0;
      if (!turn.after(after).length && !turn.done) await turn.wait(holdMs);
      const list = turn.after(after);
      return [
        200,
        { events: list, next: list.at(-1)?.n ?? after, done: turn.done },
      ];
    }

    const cancel = /^\/v1\/turns\/([^/]+)\/cancel$/.exec(url.pathname);
    if (cancel && req.method === 'POST') {
      const turn = turnOf(cancel[1]);
      if (turn.done) return [200, {}];
      turn.cancelled = true;
      return [202, {}];
    }

    // --- the network trial only ---
    if (key === 'GET /__spike/hold') {
      const ms = Math.min(Number(url.searchParams.get('ms')) || 0, 120_000);
      await sleep(ms);
      return [200, { held: ms }];
    }
    if (key === 'GET /__spike/drop') {
      await sleep(1500);
      res.destroy();
      return null;
    }
    if (key === 'POST /__spike/result') {
      const result = await readJson(req);
      const dir = join(ROOT, '.probe');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `door-${Date.now()}.json`);
      writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
      log(`result: ${file}`);
      return [204, null];
    }
    throw new HttpError(404, 'no_route');
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://door');
    // The trial page's own bundle (npx rsbuild build --config spikes/door/rsbuild.config.ts).
    if (req.method === 'GET' && url.pathname === '/door.lynx.bundle') {
      const file = join(ROOT, 'dist-door', 'door.lynx.bundle');
      if (!existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      createReadStream(file).pipe(res);
      log(`GET ${url.pathname} 200`);
      return;
    }
    let status = 500;
    let body = { error: 'internal' };
    try {
      const answer = await route(req, url, res);
      if (answer === null) {
        log(`${req.method} ${url.pathname} dropped`);
        return;
      }
      [status, body] = answer;
    } catch (error) {
      if (error instanceof HttpError) {
        status = error.status;
        body = { error: error.message };
      }
      req.resume();
    }
    // Never the body, the token or the code.
    log(`${req.method} ${url.pathname} ${status}`);
    if (res.destroyed) return;
    res.writeHead(status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    });
    res.end(body === null ? undefined : JSON.stringify(body));
  });
  return { server, code };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const at = process.argv.indexOf('--port');
  const port = at > 0 ? Number(process.argv[at + 1]) : 47_100;
  const trial = process.argv.includes('--trial');
  const { server, code } = createDoor({ trial });
  server.listen(port, '127.0.0.1', () => {
    console.log(`fake door: http://127.0.0.1:${port}`);
    console.log(`pairing code (${trial ? 'trial' : '5 min, once'}): ${code}`);
  });
}
