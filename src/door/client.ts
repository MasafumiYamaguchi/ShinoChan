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

export type Door = ReturnType<typeof openDoor>;

export function openDoor(fetch: Fetch, base: string, token: string) {
  const turn = (id: string) => `${base}/v1/turns/${encodeURIComponent(id)}`;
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
  };
}
