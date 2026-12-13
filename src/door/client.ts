// The connection's contract (docs/connection.md), one function per route. Every answer is
// a value: nothing here throws, and nothing retries (src/state does).

export type Presence =
  | { state: 'ready' | 'busy' | 'starting' }
  | { state: 'sleeping'; until?: string };

export type TurnEvent =
  | { n: number; type: 'thinking' | 'silent' }
  | { n: number; type: 'text'; text: string }
  | { n: number; type: 'forgotten'; turnId: string | null }
  | { n: number; type: 'done'; reason: 'stop' | 'cancelled' | 'failed' };

// 'lost': no answer from her side (no signal, the PC is off). The request may have arrived.
// 'removed': the PC does not know this phone's token.
type Broken = 'lost' | 'removed';

export type PairFailure =
  | 'wrong'
  | 'over'
  | 'full'
  | 'unreachable'
  | 'rejected';
export type PairAnswer = { token: string } | PairFailure;
export type PostAnswer =
  | { turnId: string }
  | 'busy'
  | 'sleeping'
  | 'starting'
  | 'invalid'
  | Broken;
export type EventsAnswer =
  | { events: TurnEvent[]; next: number; done: boolean }
  | 'gone'
  | Broken;

// What was said before, and what she keeps of it (docs/connection.md, 「履歴と記憶」).
export type Line = {
  id: string;
  // The exchange it belongs to: forgetting a line takes the whole of it.
  turn: string;
  from: 'me' | 'shino';
  text: string;
  at: number;
};
export type Day = { day: string; lines: number; first: string };
export type Memory = {
  id: string;
  text: string;
  // When the conversation it was made from ended.
  at: number | null;
};
export type Cost = { used: number; limit: number };
export type Usage = { month: string; app: Cost | null; credit: Cost | null };
// 'none': her memory is off, or the PC's app is older than these routes.
export type NoBook = 'none' | 'starting' | Broken;
export type Forgotten = { lines: string[]; memories: number };
export type NoForget = 'busy' | 'sleeping' | 'unknown' | NoBook;

type Init = {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
};
export type Fetch = (
  url: string,
  init: Init,
) => Promise<{ status: number; text(): Promise<string> }>;

type Raw = { status: number; body: Record<string, unknown> };
const LOST: Raw = { status: 499, body: {} };

// The server holds a request for up to 8 s, and Lynx on Android drops it at 10. This is
// for hosts that never give up by themselves.
const GIVE_UP_MS = 12_000;

async function call(
  fetch: Fetch,
  url: string,
  token: string | null,
  body?: unknown,
  method: 'GET' | 'POST' = 'POST',
): Promise<Raw> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Raw>((resolve) => {
    timer = setTimeout(() => resolve(LOST), GIVE_UP_MS);
  });
  const answer = (async (): Promise<Raw> => {
    try {
      const res = await fetch(url, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await res.text();
      let parsed: unknown = {};
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        // A page from something in between (the tunnel's own error page).
      }
      return {
        status: res.status,
        body:
          typeof parsed === 'object' && parsed !== null
            ? (parsed as Record<string, unknown>)
            : {},
      };
    } catch {
      return LOST;
    }
  })();
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function pair(
  fetch: Fetch,
  base: string,
  code: string,
  deviceName: string,
): Promise<PairAnswer> {
  const r = await call(fetch, `${base}/v1/pair`, null, { code, deviceName });
  if (r.status === 200 && typeof r.body.token === 'string')
    return { token: r.body.token };
  if (r.status === 403 && r.body.error === 'wrong') return 'wrong';
  if (r.status === 429) return 'over';
  if (r.status === 409) return 'full';
  // It answered in the contract's own words, but with a no (an Origin header, a bad name,
  // the device list could not be saved).
  if (typeof r.body.error === 'string' && r.body.error !== 'no_route')
    return 'rejected';
  return 'unreachable';
}

const PRESENCE = new Set(['ready', 'busy', 'starting', 'sleeping']);

function readEvent(e: unknown): TurnEvent | null {
  if (typeof e !== 'object' || e === null) return null;
  const v = e as Record<string, unknown>;
  if (typeof v.n !== 'number') return null;
  const n = v.n;
  if (v.type === 'thinking' || v.type === 'silent') return { n, type: v.type };
  if (v.type === 'text' && typeof v.text === 'string')
    return { n, type: 'text', text: v.text };
  if (v.type === 'forgotten')
    return {
      n,
      type: 'forgotten',
      turnId: typeof v.turnId === 'string' ? v.turnId : null,
    };
  if (v.type === 'done')
    return {
      n,
      type: 'done',
      reason:
        v.reason === 'stop' || v.reason === 'cancelled' ? v.reason : 'failed',
    };
  // A kind added after this app was built: nothing to do for it.
  return null;
}

const record = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
function listOf<T>(
  v: unknown,
  read: (o: Record<string, unknown>) => T | null,
): T[] {
  return (Array.isArray(v) ? v : [])
    .map((o) => read(record(o)))
    .filter((o) => o !== null) as T[];
}
const time = (v: unknown): number | null => {
  const at = typeof v === 'string' ? new Date(v).getTime() : Number.NaN;
  return Number.isNaN(at) ? null : at;
};

const readLine = (o: Record<string, unknown>): Line | null => {
  const at = time(o.at);
  return typeof o.id === 'string' && typeof o.text === 'string' && at !== null
    ? {
        id: o.id,
        turn: typeof o.turn === 'string' ? o.turn : o.id,
        from: o.from === 'shino' ? 'shino' : 'me',
        text: o.text,
        at,
      }
    : null;
};
const readDay = (o: Record<string, unknown>): Day | null =>
  typeof o.day === 'string' && /^\d{4}-\d\d-\d\d$/.test(o.day)
    ? {
        day: o.day,
        lines: Number(o.lines) || 0,
        first: typeof o.first === 'string' ? o.first : '',
      }
    : null;
const readMemory = (o: Record<string, unknown>): Memory | null =>
  typeof o.id === 'string' && typeof o.text === 'string'
    ? { id: o.id, text: o.text, at: time(o.at) }
    : null;
const readCost = (v: unknown): Cost | null => {
  const { used, limit } = record(v);
  return typeof used === 'number' && typeof limit === 'number'
    ? { used, limit }
    : null;
};

// Why a book route gave nothing.
function noBook(r: Raw): NoBook {
  if (r.status === 401) return 'removed';
  if (r.status === 404 && typeof r.body.error === 'string') return 'none';
  if (r.status === 503 && r.body.error === 'starting') return 'starting';
  return 'lost';
}

export type Door = ReturnType<typeof openDoor>;

export function openDoor(fetch: Fetch, base: string, token: string) {
  const turn = (id: string) => `${base}/v1/turns/${encodeURIComponent(id)}`;
  const get = (path: string) =>
    call(fetch, `${base}${path}`, token, undefined, 'GET');
  return {
    async state(): Promise<Presence | Broken> {
      const r = await call(fetch, `${base}/v1/state`, token, undefined, 'GET');
      if (r.status === 401) return 'removed';
      if (r.status === 503 && r.body.error === 'starting')
        return { state: 'starting' };
      if (r.status !== 200 || !PRESENCE.has(String(r.body.state)))
        return 'lost';
      const state = r.body.state as Presence['state'];
      if (state !== 'sleeping') return { state };
      return typeof r.body.until === 'string'
        ? { state, until: r.body.until }
        : { state };
    },

    async post(clientTurnId: string, text: string): Promise<PostAnswer> {
      const r = await call(fetch, `${base}/v1/turns`, token, {
        clientTurnId,
        text,
      });
      if (
        (r.status === 200 || r.status === 202) &&
        typeof r.body.turnId === 'string'
      )
        return { turnId: r.body.turnId };
      if (r.status === 401) return 'removed';
      if (r.status === 409) return 'busy';
      if (r.status === 423) return 'sleeping';
      if (r.status === 503 && r.body.error === 'starting') return 'starting';
      if (r.status === 400 || r.status === 413) return 'invalid';
      return 'lost';
    },

    async events(turnId: string, after: number): Promise<EventsAnswer> {
      const r = await call(
        fetch,
        `${turn(turnId)}/events?after=${after}`,
        token,
        undefined,
        'GET',
      );
      if (r.status === 401) return 'removed';
      // A tunnel's own 404 has no error of ours: her side is not there, the turn may be.
      if (
        (r.status === 404 && typeof r.body.error === 'string') ||
        r.status === 410
      )
        return 'gone';
      if (
        r.status !== 200 ||
        !Array.isArray(r.body.events) ||
        typeof r.body.next !== 'number'
      )
        return 'lost';
      return {
        events: r.body.events
          .map(readEvent)
          .filter((e): e is TurnEvent => e !== null),
        next: r.body.next,
        done: r.body.done === true,
      };
    },

    // Best effort: whether it worked shows in the turn's own events.
    async cancel(turnId: string): Promise<boolean> {
      const r = await call(fetch, `${turn(turnId)}/cancel`, token);
      return r.status === 200 || r.status === 202;
    },

    // Newest first. before: what the page before this one gave.
    async history(ask: {
      limit?: number;
      before?: string;
      day?: string;
    }): Promise<{ lines: Line[]; before: string | null } | NoBook> {
      const query = Object.entries(ask)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
        .join('&');
      const r = await get(`/v1/history?${query}`);
      if (r.status !== 200) return noBook(r);
      return {
        lines: listOf(r.body.lines, readLine),
        before: typeof r.body.before === 'string' ? r.body.before : null,
      };
    },

    async days(): Promise<Day[] | NoBook> {
      const r = await get('/v1/days');
      return r.status === 200 ? listOf(r.body.days, readDay) : noBook(r);
    },

    // The words go in the body: a URL can end up in somebody's log.
    async search(text: string): Promise<Line[] | NoBook> {
      const r = await call(fetch, `${base}/v1/search`, token, { text });
      return r.status === 200 ? listOf(r.body.lines, readLine) : noBook(r);
    },

    async memories(): Promise<Memory[] | NoBook> {
      const r = await get('/v1/memories');
      return r.status === 200 ? listOf(r.body.memories, readMemory) : noBook(r);
    },

    // Takes the whole exchange the line belongs to.
    async forget(line: string): Promise<Forgotten | NoForget> {
      const r = await call(fetch, `${base}/v1/forget`, token, { line });
      if (r.status === 200 && r.body.done === true)
        return {
          lines: (Array.isArray(r.body.lines) ? r.body.lines : []).filter(
            (id): id is string => typeof id === 'string',
          ),
          memories: Number(r.body.memories) || 0,
        };
      if (r.status === 409) return 'busy';
      if (r.status === 423) return 'sleeping';
      if (r.status === 404 && r.body.error === 'unknown') return 'unknown';
      return noBook(r);
    },

    async usage(): Promise<Usage | NoBook> {
      const r = await get('/v1/usage');
      if (r.status !== 200) return noBook(r);
      return {
        month: String(r.body.month ?? ''),
        app: readCost(r.body.app),
        credit: readCost(r.body.credit),
      };
    },
  };
}
