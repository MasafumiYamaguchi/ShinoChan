// The desktop host's side of the door (docs/desktop-host.md, docs/connection.md): which
// requests of the page are answered, how /v1 goes on to the PC, the presses that carry the
// confirm mark, and the pairing. No electron here, so it is tested by itself.
import { request } from 'node:http';

export const SURFACE = 'x-shino-surface';
export const CONFIRM = 'confirm';
// The page's proof that a /desk/api call comes from this run of the app.
export const API_HEADER = 'x-desk-key';
// What the page keeps as its link: the real token never leaves the main process.
export const STAND_IN = 'desktop';
// The network error's status, as the Android host says it (Sends.kt).
export const LOST = 499;
export const DEVICE_NAME = 'デスクトップ';

const PRESS_MS = 30_000;
// The PC holds an events request up to 8 s; a picture can take a while to go in.
const FORWARD_MS = 90_000;
const PAIR_MS = 10_000;
const CHECK_MS = 5_000;
export const CODE_MS = 60_000;
export const RETRY_MS = 2_000;
// Nothing else the page says goes on to the PC.
const PASSED = ['content-type', 'accept', 'x-shino-can'];

/** One HTTP request to the PC, which only listens on this machine. */
export function sendTo(port) {
  return ({ method, path, headers = {}, body, signal, timeoutMs }) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          signal,
          headers: body
            ? { ...headers, 'content-length': Buffer.byteLength(body) }
            : headers,
        },
        (res) =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: res,
          }),
      );
      req.setTimeout(timeoutMs ?? FORWARD_MS, () =>
        req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })),
      );
      req.on('error', reject);
      req.end(body);
    });
}

export async function textOf(body) {
  if (typeof body === 'string') return body;
  const parts = [];
  for await (const part of body) parts.push(Buffer.from(part));
  return Buffer.concat(parts).toString('utf8');
}

const netWords = (error) =>
  error?.code === 'ETIMEDOUT' || error?.name === 'TimeoutError'
    ? 'タイムアウト'
    : String(error?.code ?? error?.message ?? error).slice(0, 200);

/**
 * What a request of the page is: 'page' (a file of the app), 'api' (/desk/api), 'door'
 * (/v1, to the PC) or 'refused'. Only this app's own origin is anything.
 */
export function routeOf(url, port) {
  let at;
  try {
    at = new URL(url);
  } catch {
    return 'refused';
  }
  if (
    at.protocol !== 'http:' ||
    at.hostname !== '127.0.0.1' ||
    Number(at.port || 80) !== port ||
    at.username ||
    at.password
  )
    return 'refused';
  const path = at.pathname;
  // Nothing of ours needs an escape or a double slash: no second reading of a path.
  if (path.includes('%') || path.includes('//') || path.includes('\\'))
    return 'refused';
  if (path.startsWith('/v1/'))
    // Pairing is the host's alone.
    return /^\/v1\/pair(\/|$)/i.test(path) ? 'refused' : 'door';
  if (path.startsWith('/desk/api/')) return 'api';
  if (path.startsWith('/desk/') || path.startsWith('/static/')) return 'page';
  return 'refused';
}

/** A /desk/api call: only a POST with this run's header. */
export const apiAllowed = (method, headers, key) =>
  method === 'POST' && !!key && headers.get(API_HEADER) === key;

/**
 * Sends a /v1 request of the page on to the PC with the real token. Origin, Referer, Cookie,
 * the page's Authorization and any confirm mark stay behind.
 * onRemoved(token): the PC no longer knows that token.
 */
export async function forward(
  { method, url, headers, body, signal },
  { send, token, onRemoved },
) {
  const at = new URL(url);
  const onward = {};
  for (const name of PASSED) {
    const value = headers.get(name);
    if (value !== null) onward[name] = value;
  }
  const real = token();
  if (real) onward.authorization = `Bearer ${real}`;
  let answer;
  try {
    answer = await send({
      method,
      path: at.pathname + at.search,
      headers: onward,
      body: body?.length ? body : undefined,
      signal,
    });
  } catch {
    return { status: 502, headers: {}, body: null };
  }
  if (answer.status === 401 && real) onRemoved(real);
  const type = answer.headers['content-type'];
  return {
    status: answer.status,
    headers: {
      ...(type ? { 'content-type': type } : {}),
      'cache-control': 'no-store',
    },
    body: answer.body,
  };
}

// --- The presses that need the confirm mark (android/.../Sends.kt SendDoor) ----------------

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const BAD = [400, '{"error":"bad_request"}'];
const isId = (v) => typeof v === 'string' && ID.test(v);
const isHash = (v) => typeof v === 'string' && HASH.test(v);
const isAnswer = (v) => v === 'yes' || v === 'no';
const MAX_BATCH = 100;

/** Each gives [status, body] as the PC sent them, or [499, the network error]. */
export function presses({ send, token, onRemoved }) {
  const post = async (path, body) => {
    const real = token();
    if (!real) return [LOST, 'unlinked'];
    try {
      const signal = AbortSignal.timeout(PRESS_MS);
      const answer = await send({
        method: 'POST',
        path,
        headers: {
          authorization: `Bearer ${real}`,
          'content-type': 'application/json',
          [SURFACE]: CONFIRM,
        },
        body,
        signal,
        timeoutMs: PRESS_MS,
      });
      const text = await textOf(answer.body);
      if (answer.status === 401) onRemoved(real);
      return [answer.status, text];
    } catch (error) {
      return [LOST, netWords(error)];
    }
  };
  return {
    undo: (id) => (isId(id) ? post(`/v1/undos/${id}`, '{}') : BAD),
    continueToday: (requestId) =>
      isId(requestId)
        ? post('/v1/usage/continue-today', JSON.stringify({ requestId }))
        : BAD,
    hold: (id, answer, hash) =>
      isId(id) && isAnswer(answer) && isHash(hash)
        ? post(`/v1/holds/${id}`, JSON.stringify({ answer, hash }))
        : BAD,
    holdBatch: (answer, items) => {
      let list;
      try {
        list = JSON.parse(items);
      } catch {
        return BAD;
      }
      if (
        !isAnswer(answer) ||
        !Array.isArray(list) ||
        list.length < 1 ||
        list.length > MAX_BATCH ||
        !list.every((one) => isId(one?.id) && isHash(one?.hash))
      )
        return BAD;
      const sent = list.map(({ id, hash }) => ({ id, hash }));
      return post('/v1/holds/batch', JSON.stringify({ answer, items: sent }));
    },
    job: (id, what) =>
      isId(id) && (what === 'stop' || what === 'continue')
        ? post(`/v1/jobs/${id}/${what}`, '{}')
        : BAD,
  };
}

// --- Pairing -------------------------------------------------------------------------------

const errorOf = async (answer) => {
  try {
    const body = JSON.parse(await textOf(answer.body));
    return { body, error: typeof body.error === 'string' ? body.error : '' };
  } catch {
    return { body: {}, error: '' };
  }
};

/**
 * Makes sure this PC is paired. The tray (the parent process) is asked for the 8 digits, so
 * the owner types nothing.
 *
 * send: to the door. tokens: {get, set, drop}. askCode(ms): the digits, or null when none
 * came in time. onState({kind: 'connecting'} | {kind: 'ready'} | {kind: 'failed', cause}).
 */
export function createLink({ send, tokens, askCode, onState, sleep }) {
  const wait = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let running = false;

  // Refused, or she is still starting: not a failure of pairing.
  const whenUp = async (ask) => {
    for (;;) {
      try {
        const answer = await ask();
        if (answer.status !== 503) return answer;
        const { error } = await errorOf(answer);
        if (error !== 'starting')
          return { status: 503, body: JSON.stringify({ error }) };
      } catch (e) {
        if (e?.code !== 'ECONNREFUSED') throw e;
      }
      onState({ kind: 'connecting' });
      await wait(RETRY_MS);
    }
  };

  const pair = async () => {
    onState({ kind: 'connecting' });
    const code = await askCode(CODE_MS);
    if (!code) return onState({ kind: 'failed', cause: 'タイムアウト' });
    try {
      const answer = await whenUp(() =>
        send({
          method: 'POST',
          path: '/v1/pair',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code, deviceName: DEVICE_NAME }),
          timeoutMs: PAIR_MS,
        }),
      );
      const { body, error } = await errorOf(answer);
      if (answer.status === 200 && typeof body.token === 'string') {
        // Unkept, the page would find no link and ask to pair again and again.
        if (tokens.set(body.token) === false)
          return onState({ kind: 'failed', cause: '合い鍵を保存できません' });
        return onState({ kind: 'ready' });
      }
      onState({
        kind: 'failed',
        cause: `HTTP ${answer.status}${error ? ` ${error}` : ''}`,
      });
    } catch (e) {
      onState({ kind: 'failed', cause: netWords(e) });
    }
  };

  const once = async (job) => {
    if (running) return;
    running = true;
    try {
      await job();
    } finally {
      running = false;
    }
  };

  return {
    // With a token the app is shown unless the PC says it is not one any more; a PC that
    // does not answer is for the app to say.
    start: () =>
      once(async () => {
        const token = tokens.get();
        if (!token) return pair();
        try {
          const answer = await send({
            method: 'GET',
            path: '/v1/state',
            headers: { authorization: `Bearer ${token}` },
            timeoutMs: CHECK_MS,
          });
          await textOf(answer.body);
          if (answer.status === 401) {
            tokens.drop(token);
            return pair();
          }
        } catch {
          // Not there for now.
        }
        onState({ kind: 'ready' });
      }),
    // Asked for by hand: 再試行 and 再接続. The token there is stays until a new one comes.
    pair: () => once(pair),
  };
}
