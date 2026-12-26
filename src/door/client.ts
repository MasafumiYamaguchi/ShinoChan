// The connection's contract (docs/connection.md), one function per route. Every answer is
// a value: nothing here throws, and nothing retries (src/state does).

// --- Mini-apps (docs/connection.md, 「道具」) -------------------------------------------
// The same numbers as the PC's contract.
export const PHONE_APP_HTML_MAX = 64 * 1024; // UTF-8 bytes
export const PHONE_APP_SEND_TEXT_MAX = 200;
export const PHONE_APP_DATA_MAX = 3_000; // characters of data as JSON
export const PHONE_KV_VALUE_MAX = 16 * 1024;
export const PHONE_KV_KEYS_MAX = 64;
export const PHONE_KV_APP_MAX = 256 * 1024;
export const PHONE_REMIND_TEXT_MAX = 100;
export const SHINO_CATALOG_1 = 'urn:shinochan:a2ui:catalog:shino-1';
export const APP_ID = /^a_[0-9a-z]{8}$/;
// The PC's one line of why it could not answer (done's detail).
export const DETAIL_MAX = 120;
// A job's name goes into a URL: letters, digits, _ and - only.
const JOB_ID = /^[A-Za-z0-9_-]{1,64}$/;

// What this phone can draw and open: sent with every turn (an older PC drops it), and as the
// X-Shino-Can header of GET /v1/state and /v1/notices (the PC keeps it in memory only).
// sends: the host has the confirm screen for her mails (docs/connection.md, 「送る前の確認」).
// trust: the page draws trust screens with the host's values (「信頼画面」); said beside sends
// while the host keeps its own screen (0.6.x).
// approve: the trust screen of kind approve (実行前の確認) - the PC asks before a call it holds
// (S1-PHONE-AGENT §4.4); a phone that does not say it is never asked (the PC refuses the call).
// undo: the host presses 「取り消す」 itself (ShinoUndo, which sets the confirm mark), so the PC
// offers what can be taken back (undo events, notices' undo; R3).
// cost: the host presses 「今日は続ける」 itself (ShinoCost, the confirm mark), so the PC puts
// costStop in its notice (R4).
// hold: the host answers 承認待ち itself (ShinoHold, the confirm mark), so the PC puts what needs
// her yes in the phone's 承認待ち (hold events, notices' holds) and not in a 2-minute card (R6).
// jobs: the host presses 「止める」 / 「続ける」 itself (ShinoJob, the confirm mark), so the PC takes
// a turn while it is busy (202, queued) instead of answering 409 busy, and lists the jobs (J1).
// self: the page draws her errands (「しのの用事」), so the PC says what she is doing and
// answers /v1/threads and /v1/self.
// room: the host shows her room's screen (ShinoRoom), so the PC says `room` in the state and
// answers /v1/room/screen (「部屋を見る」).
export type Can = {
  ui?: 'basic' | 'shino-1';
  apps?: 1;
  sends?: 1;
  trust?: 1;
  approve?: 1;
  undo?: 1;
  cost?: 1;
  hold?: 1;
  jobs?: 1;
  self?: 1;
  room?: 1;
};
export const canHeader = (can: Can): string =>
  [
    can.ui ? `ui=${can.ui}` : '',
    can.apps ? 'apps=1' : '',
    can.sends ? 'sends=1' : '',
    can.trust ? 'trust=1' : '',
    can.approve ? 'approve=1' : '',
    can.undo ? 'undo=1' : '',
    can.cost ? 'cost=1' : '',
    can.hold ? 'hold=1' : '',
    can.jobs ? 'jobs=1' : '',
    can.self ? 'self=1' : '',
    can.room ? 'room=1' : '',
  ]
    .filter((x) => x)
    .join(';');

// --- Her own errands (docs/connection.md, 「用事」) ------------------------------------------
export type Doing = { id: string; title: string; since: number };
export type ThreadState = 'open' | 'waiting' | 'done' | 'dropped';
export type Thread = {
  id: string;
  title: string;
  state: ThreadState;
  doing: boolean;
  stopped: boolean;
  nextAt: number | null;
  waitFor: string;
  updatedAt: number;
  results: number;
  unread: boolean;
};
export type ThreadLog = {
  at: number;
  label: string;
  summary: string;
  outcome: 'started' | 'ok' | 'error' | 'denied' | 'stopped';
};
export type ThreadResult = {
  title: string;
  kind: 'text' | 'file' | 'draft';
  text: string;
};
export type ThreadDetail = Omit<Thread, 'results'> & {
  from: { at: number; text: string }[];
  log: ThreadLog[];
  results: ThreadResult[];
};
// paused: the month's or the day's limit is reached.
export type SelfInfo = {
  enabled: boolean;
  paused: 'month' | 'day' | null;
  limitUsd: number;
};
export type Threads = { self: SelfInfo; threads: Thread[] };
export type ThreadPress =
  | { action: 'stop' | 'resume' | 'drop' }
  | { action: 'reply'; text: string };
// An errand's id goes into a URL.
export const THREAD_ID = /^[A-Za-z0-9_-]{1,64}$/;

// --- Mails before they go (docs/connection.md, 「送る前の確認」) ----------------------------
// The page only lists them. Reading one, sending it and cancelling it are the host's own
// confirm screen's (android/.../SendActivity.kt): nothing here posts to them.
export type SendAddress = { name: string; address: string };
export type SendState =
  | 'waiting'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'unknown'
  | 'cancelled'
  | 'expired';
export type SendItem = {
  id: string;
  subject: string;
  to: SendAddress[];
  cc: SendAddress[];
  bcc: SendAddress[];
  state: SendState;
  expiresAt: number | null;
};
// A send's id goes into a URL.
export const SEND_ID = /^[A-Za-z0-9_-]{1,64}$/;
export type NoSends = 'none' | 'starting' | Broken;

// A turn sent from a mini-app: its words are the turn's text (made one line); the PC shows
// them as 「<name>から: …」.
export type AppSend = { id: string; version: number; data?: unknown };

export type AppInfo = {
  id: string;
  name: string;
  // The app's own line about itself: data, not her words.
  summary: string;
  version: number;
  previous: number | null;
  at: number;
  opened: number | null;
  bytes: number;
  kvBytes: number;
};
export type AppWhy =
  | 'size'
  | 'shape'
  | 'url'
  | 'script'
  | 'timeout'
  | 'budget'
  | 'limit'
  | 'full'
  | 'stopped'
  | 'cancelled'
  | 'writer';
export type AppJob = {
  job: string;
  op: 'new' | 'revise';
  name: string;
  id: string | null;
  state: 'writing' | 'done' | 'failed';
  why: AppWhy | null;
  at: number;
  turnId: string;
};
export type Apps = { apps: AppInfo[]; job: AppJob | null };
// 'none': the PC has no apps (turned off, or older); 'no-memory': her memory is off.
export type NoApps = 'none' | 'no-memory' | 'starting' | Broken;
export type RemindAsk = {
  requestId: string;
  text: string;
  // With its offset (2026-12-17T15:00:00+09:00).
  at: string;
  surface: string;
};
export type RemindAnswer =
  | { at: number }
  | 'past'
  | 'limit'
  | 'keeper'
  | 'invalid'
  | 'none'
  | 'starting'
  | Broken;

export type Presence =
  | { state: 'ready' | 'busy' | 'starting' }
  | { state: 'sleeping'; until?: string };

// How she is, and what comes with it.
export type StateAnswer = {
  presence: Presence;
  // She can be shown a picture.
  pictures: boolean;
  // A phone's turn is going on: its events can be read.
  activeTurnId: string | null;
  // Notices not seen yet (docs/connection.md, 「通知」). 0 from a PC without them.
  notices: number;
  // Whether the PC can wake this phone. null: a PC without notifications (or with them
  // off): nothing about them is shown.
  push: PushState | null;
  // Mini-apps: null when the PC has none (off, older, or her memory is off).
  apps: { writing: boolean } | null;
  // Mails waiting for 「送る」 on this phone: null when the PC says nothing of them (older,
  // or this phone has not said it can confirm them).
  sends: { waiting: number } | null;
  // The errand she is on now (can self=1); left out when there is none.
  doing?: Doing;
  // Her room can be looked into (can room=1), and whether she works in it now. Left out
  // when the PC says nothing of it.
  room?: { working: boolean };
};

export type PushReason = 'no_key' | 'unhealthy';
export type PushState = { on: true } | { on: false; reason: PushReason | null };

// Something the PC kept for the phone: the reply to a turn it did not see, a reminder, a
// word from her, a test.
export type NoticeKind =
  | 'reply'
  | 'reminder'
  | 'talk'
  | 'test'
  | 'app'
  | 'send';
export type Notice = {
  id: string;
  kind: NoticeKind;
  at: number;
  // null: a reply that failed.
  text: string | null;
  turnId: string | null;
  // A reply's: 'stop' she said it (the usual end), 'failed' there is none (text null).
  reason: 'stop' | 'failed' | null;
  sub: string | null;
  seen: boolean;
  // An app's ('app'): the app it is about, and the job that made it.
  appId: string | null;
  job: string | null;
  // A mail's ('send'): the send it is about (without one, the notice's own id is).
  sendId: string | null;
  // What an unattended turn did that can be taken back (only for a phone that said undo=1).
  undo: UndoOffer[];
  // The day's runaway stop (only for a phone that said cost=1): its button's words.
  costStop: CostStop | null;
  // What an unattended turn put in 承認待ち (only for a phone that said hold=1).
  holds: HoldOffer[];
};
// A held approval the PC offers (docs/connection.md, 「承認待ち」). title and lines are the
// PC's own fixed words, kept exactly as they came: hash is sha256 of them, and the phone
// computes it again from what it shows. expires is the end of its 24 hours.
export type HoldOffer = {
  id: string;
  kind: string;
  title: string;
  lines: string[];
  hash: string;
  expires: number;
};
// A live one of the list: at is when the PC put it there.
export type HoldRecord = HoldOffer & { at: number };
export type HoldPage = { holds: HoldRecord[]; before: string | null };
// What the answer to one came to. line is the PC's own words.
export type HoldAnswer =
  | { kind: 'done' | 'declined'; code: number; line: string }
  // 410 gone, 412 hash (changed), 409 refused (not now), 502 failed (try again).
  | { kind: 'gone' | 'hash' | 'refused' | 'failed'; code: number; line: string }
  | { kind: 'none' | 'starting'; code: number }
  // 400 and a status the route does not answer with.
  | { kind: 'bad'; code: number; error: string }
  | { kind: 'removed' | 'lost' };
export type HoldBatchAnswer =
  | { kind: 'results'; results: { id: string; answer: HoldAnswer }[] }
  | Exclude<
      HoldAnswer,
      {
        kind: 'done' | 'declined' | 'gone' | 'hash' | 'refused' | 'failed';
      }
    >;
// The notice of the runaway stop (docs/connection.md, 「費用と暴走止め」).
export type CostStop = {
  day: string;
  unattended: number;
  line: number;
  label: string;
};
// Something the PC did without asking that can be taken back (docs/connection.md, 「取り消し」).
// The label is the PC's own fixed words, ending in 取り消す / 戻す / 止める. expires: null is
// no end (until it is pressed).
export type UndoOffer = { id: string; label: string; expires: number | null };
// A live record of the list of undos: at is when the PC made it.
export type UndoRecord = UndoOffer & { at: number };
export type UndoPage = { undos: UndoRecord[]; before: string | null };
// What the press of one came to. code is its HTTP status, line the PC's own words.
export type UndoAnswer =
  | { kind: 'done' | 'gone' | 'failed'; code: number; line: string }
  // 404 unknown: no such record (or its time is over).
  | { kind: 'unknown'; code: number }
  // 400, 404 no_route, 503 starting, and a status the route does not answer with.
  | { kind: 'refused'; code: number; error: string }
  | { kind: 'starting'; code: number }
  | { kind: 'none'; code: number }
  | { kind: 'removed' | 'lost' };
// The trash of the tool box (docs/connection.md, 「道具箱のごみ箱」).
export type TrashedApp = {
  id: string;
  name: string;
  version: number;
  trashed: number;
  expires: number;
};
export type Restored = {
  restored: { id: string; name: string }[];
  missing: string[];
};
export type NoTrash = NoApps;
export type NoticePage = {
  notices: Notice[];
  before: string | null;
  unseen: number;
};
// 'gone': withdrawn, or never known.
export type TakeAnswer = Notice | 'gone' | Broken;
// 'none': a PC without notifications (or with them off).
export type PushAnswer = PushState | 'none' | Broken;
export type PushTest =
  | { sent: number }
  | { off: PushReason | null }
  | 'no-token'
  | 'none'
  | Broken;

export type TurnEvent =
  | { n: number; type: 'thinking' | 'silent' }
  | { n: number; type: 'text'; text: string }
  | { n: number; type: 'forgotten'; turnId: string | null }
  // A2UI v1.0 messages, applied in order (src/a2ui/model.ts checks what is in them).
  | { n: number; type: 'ui'; messages: unknown[] }
  // She asked for a mini-app to be made, mended or opened (the thread's card for it).
  | {
      n: number;
      type: 'app';
      op: 'new' | 'revise' | 'open';
      name: string;
      id: string | null;
      job: string | null;
    }
  // The PC holds a call until it is confirmed here: its trust screen (/confirm/approve/{id}).
  | { n: number; type: 'approve'; id: string }
  // Something she just did can be taken back: after her words, before done.
  | ({ n: number; type: 'undo' } & UndoOffer)
  // Something she cannot do without her yes now waits in 承認待ち (R6): after her words.
  | ({ n: number; type: 'hold' } & HoldOffer)
  // The PC is busy and the turn waits its place (J1, can jobs=1): 1 is the next. `started`
  // follows when it begins.
  | { n: number; type: 'queued'; position: number }
  | { n: number; type: 'started' }
  // cause 'unwell': something inside the PC is down (the Claude API, its credit, ...); detail
  // is the PC's one line of the cause.
  | {
      n: number;
      type: 'done';
      reason: 'stop' | 'cancelled' | 'failed';
      cause?: 'unwell';
      detail?: string;
    };

// 'lost': no answer from her side (no signal, the PC is off). The request may have arrived.
// 'removed': the PC does not know this phone's token.
type Broken = 'lost' | 'removed';

// What the last 'lost' (or list route's 'starting') was, for its words (src/state/words.ts, failureWords): the app's own
// give-up, the host's network error (its exception, as the Android host says it), a status
// the route does not answer with, or a 2xx whose body is not the contract's.
export type Failure =
  | { kind: 'timeout'; seconds: number }
  | { kind: 'net'; what: string }
  | { kind: 'http'; status: number; error: string | null }
  | { kind: 'shape'; status: number };
let lastLost: Failure = { kind: 'net', what: '' };
export const lastFailure = (): Failure => lastLost;

export type PairFailure =
  // The place typed is not an address.
  'bad-place' | 'wrong' | 'over' | 'full' | 'unreachable' | 'rejected';
export type PairAnswer = { token: string } | PairFailure;
export type PostAnswer =
  | { turnId: string }
  | 'busy'
  | 'sleeping'
  | 'starting'
  | 'invalid'
  // 413: over the PC's size limit.
  | 'too-large'
  // She takes no pictures (the PC has no key for it).
  | 'no-pictures'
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
// The cost screen's numbers (GET /v1/usage/detail, docs/connection.md, 「費用と暴走止め」).
// USD and yen are two budgets and are never added.
export type CostAmount = { amount: number; count: number };
export type CostKind = {
  kind: string;
  // The PC's own words, for a kind this app does not know.
  label: string;
  today: CostAmount;
  month: CostAmount;
  // The room's: a guess, not a bill.
  estimate: boolean;
};
export type CostName = {
  kind: 'watch' | 'plan';
  // null: a name the PC could not open.
  name: string | null;
  today: CostAmount;
  month: CostAmount;
};
export type CostBar = { day: string; amount: number };
export type CostSide = {
  today: number;
  month: number;
  limit: number;
  remaining: number;
  byKind: CostKind[];
  byName: CostName[];
  bars: CostBar[];
};
export type Runaway = {
  unattended: number;
  line: number;
  base: number;
  raised: number;
  step: number;
  stopped: boolean;
};
export type CostDetail = {
  day: string;
  month: string;
  usd: CostSide & { roomEstimate: boolean; barsLeaveRoomOut: boolean };
  yen: CostSide;
  runaway: Runaway;
};
// What the press of 「今日は続ける」 came to. code is its HTTP status.
// One search query of the last 7 days (GET /v1/usage/searches): when, the turn's kind (the PC's
// fixed Japanese label), and the words searched for.
export type SearchQuery = {
  at: number;
  kind: string;
  label: string;
  query: string;
};
export const SEARCH_QUERY_MAX = 200;
export const SEARCH_LABEL_MAX = 24;
export type CostAnswer =
  | { kind: 'raised'; code: number; runaway: Runaway }
  // 409: it is not stopped now (raised already, or the day changed).
  | { kind: 'not_stopped'; code: number; runaway: Runaway | null }
  // 500: nothing was raised; the same press can be made again.
  | { kind: 'failed'; code: number }
  | { kind: 'none'; code: number }
  | { kind: 'starting'; code: number }
  // 400, and a status the route does not answer with.
  | { kind: 'refused'; code: number; error: string }
  | { kind: 'removed' | 'lost' };
export type Usage = { month: string; app: Cost | null; credit: Cost | null };
// 'none': her memory is off, or the PC's app is older than these routes.
export type NoBook = 'none' | 'starting' | Broken;
// What to forget: a line (and the exchange it is in), or one of the things she keeps.
export type ToForget =
  | { line: string }
  | { memory: string }
  | { notice: string };
// done false: it is gone, but the PC has not finished checking that nothing of it is left.
export type Forgotten = { done: boolean; lines: string[]; memories: number };
export type NoForget = 'busy' | 'sleeping' | 'unknown' | NoBook;

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Init = {
  method: Method;
  headers: Record<string, string>;
  body?: string;
};
export type Fetch = (
  url: string,
  init: Init,
) => Promise<{ status: number; statusText?: string; text(): Promise<string> }>;

type Raw = { status: number; body: Record<string, unknown>; failure?: Failure };
// The Android host's status when there was no answer (HttpService.kt): its text is the
// exception.
const NO_ANSWER = 499;
const netFailure = (what: unknown): Raw => ({
  status: NO_ANSWER,
  body: {},
  failure: { kind: 'net', what: String(what ?? '').slice(0, 200) },
});

// A request that came to nothing: what it was is kept for the words.
function lost(r: Raw): 'lost' {
  lastLost =
    r.failure ??
    (r.status >= 200 && r.status < 300
      ? { kind: 'shape', status: r.status }
      : {
          kind: 'http',
          status: r.status,
          error: typeof r.body.error === 'string' ? r.body.error : null,
        });
  return 'lost';
}

// The server holds a request for up to 8 s, and Lynx on Android drops it at 10. This is
// for hosts that never give up by themselves.
const GIVE_UP_MS = 12_000;
// A picture takes its time on a weak signal.
const PICTURE_GIVE_UP_MS = 60_000;

async function call(
  fetch: Fetch,
  url: string,
  token: string | null,
  body?: unknown,
  method: Method = 'POST',
  giveUpMs = GIVE_UP_MS,
  more: Record<string, string> = {},
): Promise<Raw> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Raw>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          status: NO_ANSWER,
          body: {},
          failure: { kind: 'timeout', seconds: Math.round(giveUpMs / 1000) },
        }),
      giveUpMs,
    );
  });
  const answer = (async (): Promise<Raw> => {
    try {
      const res = await fetch(url, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...more,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (res.status === NO_ANSWER) return netFailure(res.statusText);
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
    } catch (e) {
      return netFailure(e instanceof Error ? e.message : e);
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
  if (typeof r.body.error === 'string' && r.body.error !== 'no_route') {
    lost(r);
    return 'rejected';
  }
  lost(r);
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
  if (v.type === 'ui' && Array.isArray(v.messages))
    return { n, type: 'ui', messages: v.messages };
  if (
    v.type === 'app' &&
    (v.op === 'new' || v.op === 'revise' || v.op === 'open') &&
    typeof v.name === 'string'
  ) {
    const id = typeof v.id === 'string' && APP_ID.test(v.id) ? v.id : null;
    const job = typeof v.job === 'string' && JOB_ID.test(v.job) ? v.job : null;
    // Nothing to show: an app to open with no id, or one being made with no job.
    if (v.op === 'open' ? !id : !job) return null;
    return { n, type: 'app', op: v.op, name: oneLine(v.name, 40), id, job };
  }
  if (
    v.type === 'approve' &&
    typeof v.id === 'string' &&
    /^[A-Za-z0-9_-]{1,64}$/.test(v.id)
  )
    return { n, type: 'approve', id: v.id };
  if (v.type === 'undo') {
    const offer = readUndoOffer(v);
    return offer && { n, type: 'undo', ...offer };
  }
  if (v.type === 'queued') {
    const at = typeof v.position === 'number' ? Math.floor(v.position) : 0;
    return at >= 1 && at <= 9_999 ? { n, type: 'queued', position: at } : null;
  }
  if (v.type === 'started') return { n, type: 'started' };
  if (v.type === 'hold') {
    const offer = readHoldOffer(v);
    return offer && { n, type: 'hold', ...offer };
  }
  if (v.type === 'done') {
    const reason =
      v.reason === 'stop' || v.reason === 'cancelled' ? v.reason : 'failed';
    // The cause only with a failure; its line made one line and short (the PC's words).
    const detail =
      typeof v.detail === 'string' ? oneLine(v.detail, DETAIL_MAX) : '';
    return reason === 'failed' && v.cause === 'unwell'
      ? { n, type: 'done', reason, cause: 'unwell', detail }
      : { n, type: 'done', reason };
  }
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
const KINDS = new Set(['reply', 'reminder', 'talk', 'test', 'app', 'send']);
// A notice's id: a UUID (it goes into a URL).
export const NOTICE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const UNDO_ID = NOTICE_ID;
export const UNDO_LABEL_MAX = 60;
export const UNDO_LINE_MAX = 120;
// A record the PC offers: a UUID, its words (one line), the end of its time (null: none).
function readUndoOffer(o: Record<string, unknown>): UndoOffer | null {
  if (typeof o.id !== 'string' || !UNDO_ID.test(o.id)) return null;
  const label =
    typeof o.label === 'string' ? oneLine(o.label, UNDO_LABEL_MAX) : '';
  if (!label) return null;
  return { id: o.id, label, expires: time(o.expires) };
}
const readUndo = (o: Record<string, unknown>): UndoRecord | null => {
  const offer = readUndoOffer(o);
  const at = time(o.at);
  return offer && at !== null ? { ...offer, at } : null;
};

// The press of one, from the host's status and body (android/.../Sends.kt SendDoor.undo:
// 499 is no answer, its body the network error).
export function readUndoAnswer(code: number, text: string): UndoAnswer {
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    // A page from something in between.
  }
  const body = record(parsed);
  const r: Raw = code === NO_ANSWER ? netFailure(text) : { status: code, body };
  if (code === NO_ANSWER) {
    lost(r);
    return { kind: 'lost' };
  }
  if (removed(r)) return { kind: 'removed' };
  const line =
    typeof body.line === 'string' ? oneLine(body.line, UNDO_LINE_MAX) : '';
  if (code === 200 && body.status === 'done' && line)
    return { kind: 'done', code, line };
  if (code === 409 && body.error === 'gone' && line)
    return { kind: 'gone', code, line };
  if (code === 502 && body.error === 'failed' && line)
    return { kind: 'failed', code, line };
  if (code === 404 && body.error === 'unknown')
    return { kind: 'unknown', code };
  if (code === 404 && body.error === 'no_route') return { kind: 'none', code };
  if (code === 503 && body.error === 'starting')
    return { kind: 'starting', code };
  if (code === 400 && typeof body.error === 'string')
    return { kind: 'refused', code, error: body.error };
  lost(r);
  return { kind: 'lost' };
}

// --- Cost (docs/connection.md, 「費用と暴走止め」) ---------------------------------------------
export function readSearches(o: Record<string, unknown>): SearchQuery[] | null {
  if (o.v !== 1 || !Array.isArray(o.searches)) return null;
  return listOf(o.searches, (s) => {
    const at = time(s.at);
    const query =
      typeof s.query === 'string' ? oneLine(s.query, SEARCH_QUERY_MAX) : '';
    if (at === null || query === '') return null;
    const kind = typeof s.kind === 'string' ? s.kind : 'other';
    const label =
      typeof s.label === 'string' ? oneLine(s.label, SEARCH_LABEL_MAX) : '';
    return { at, kind, label, query };
  }).slice(0, 200);
}

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const readAmount = (v: unknown): CostAmount | null => {
  const o = record(v);
  const amount = num(o.amount);
  const n = num(o.count);
  return amount === null || n === null
    ? null
    : { amount, count: Math.floor(n) };
};
const readCostKind = (o: Record<string, unknown>): CostKind | null => {
  const today = readAmount(o.today);
  const month = readAmount(o.month);
  if (typeof o.kind !== 'string' || !o.kind || !today || !month) return null;
  return {
    kind: o.kind.slice(0, 32),
    label: oneLine(typeof o.label === 'string' ? o.label : '', 24),
    today,
    month,
    estimate: o.estimate === true,
  };
};
const readCostName = (o: Record<string, unknown>): CostName | null => {
  const today = readAmount(o.today);
  const month = readAmount(o.month);
  if ((o.kind !== 'watch' && o.kind !== 'plan') || !today || !month)
    return null;
  return {
    kind: o.kind,
    name: typeof o.name === 'string' ? oneLine(o.name, 40) : null,
    today,
    month,
  };
};
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const readCostBar = (o: Record<string, unknown>): CostBar | null => {
  const amount = num(o.amount);
  return typeof o.day === 'string' && DAY_TEXT.test(o.day) && amount !== null
    ? { day: o.day, amount }
    : null;
};
export function readRunaway(v: unknown): Runaway | null {
  const o = record(v);
  const [unattended, line, base, raised, step] = [
    o.unattended,
    o.line,
    o.base,
    o.raised,
    o.step,
  ].map(num);
  if (
    unattended === null ||
    line === null ||
    base === null ||
    raised === null ||
    step === null ||
    typeof o.stopped !== 'boolean'
  )
    return null;
  return { unattended, line, base, raised, step, stopped: o.stopped };
}
function readCostSide(v: unknown): CostSide | null {
  const o = record(v);
  const [today, month, limit, remaining] = [
    o.today,
    o.month,
    o.limit,
    o.remaining,
  ].map(num);
  if (
    today === null ||
    month === null ||
    limit === null ||
    remaining === null ||
    !Array.isArray(o.byKind) ||
    !Array.isArray(o.bars)
  )
    return null;
  return {
    today,
    month,
    limit,
    remaining,
    byKind: listOf(o.byKind, readCostKind),
    byName: listOf(o.byName, readCostName),
    bars: listOf(o.bars, readCostBar),
  };
}
export function readCostDetail(o: Record<string, unknown>): CostDetail | null {
  const usd = readCostSide(o.usd);
  const yen = readCostSide(o.yen);
  const runaway = readRunaway(o.runaway);
  if (
    !usd ||
    !yen ||
    !runaway ||
    typeof o.day !== 'string' ||
    typeof o.month !== 'string'
  )
    return null;
  const u = record(o.usd);
  return {
    day: o.day,
    month: o.month,
    usd: {
      ...usd,
      roomEstimate: u.roomEstimate === true,
      barsLeaveRoomOut: u.barsLeaveRoomOut === true,
    },
    yen,
    runaway,
  };
}
export const COST_LABEL_MAX = 24;
function readCostStop(v: unknown): CostStop | null {
  const o = record(v);
  const action = record(o.action);
  const unattended = num(o.unattended);
  const line = num(o.line);
  if (
    typeof o.day !== 'string' ||
    !DAY_TEXT.test(o.day) ||
    unattended === null ||
    line === null ||
    action.id !== 'continue_today'
  )
    return null;
  const label =
    typeof action.label === 'string'
      ? oneLine(action.label, COST_LABEL_MAX)
      : '';
  return { day: o.day, unattended, line, label: label || '今日は続ける' };
}
// A requestId: a UUID of the phone's own making, one for each press.
export const COST_REQUEST_ID = NOTICE_ID;

// The press of 「今日は続ける」, from the host's status and body (android/.../Sends.kt
// SendDoor.continueToday: 499 is no answer, its body the network error).
export function readCostAnswer(code: number, text: string): CostAnswer {
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    // A page from something in between.
  }
  const body = record(parsed);
  const r: Raw = code === NO_ANSWER ? netFailure(text) : { status: code, body };
  if (code === NO_ANSWER) {
    lost(r);
    return { kind: 'lost' };
  }
  if (removed(r)) return { kind: 'removed' };
  const runaway = readRunaway(body.runaway);
  if (code === 200 && body.status === 'raised' && runaway)
    return { kind: 'raised', code, runaway };
  if (code === 409 && body.error === 'not_stopped')
    return { kind: 'not_stopped', code, runaway };
  if (code === 500 && body.error === 'failed') return { kind: 'failed', code };
  if (code === 404 && body.error === 'no_route') return { kind: 'none', code };
  if (code === 503 && body.error === 'starting')
    return { kind: 'starting', code };
  if (code === 400 && typeof body.error === 'string')
    return { kind: 'refused', code, error: body.error };
  lost(r);
  return { kind: 'lost' };
}

// --- Jobs (J1, docs/connection.md, 「仕事」) --------------------------------------------------
export const JOB_UUID = NOTICE_ID;
export type JobState =
  | 'queued'
  | 'running'
  | 'paused'
  | 'interrupted'
  | 'done'
  | 'failed';
export type JobKind = 'owner' | 'plan' | 'watch';
export type JobWhy =
  | 'time'
  | 'money'
  | 'error'
  | 'owner'
  | 'restart'
  | 'expired'
  | 'picture'
  | 'steps'
  | 'busy';
// One job: title is the PC's short words; detail is the cause's technical word (HTTP 529,
// タイムアウト); the money in dollars; at is the last change. addUsd: pressing 「続ける」 adds
// this much to the job's budget (a money stop only).
export type Job = {
  id: string;
  title: string;
  kind: JobKind;
  state: JobState;
  why: JobWhy | null;
  detail: string;
  steps: number;
  usedUsd: number;
  budgetUsd: number;
  at: number;
  canStop: boolean;
  canContinue: boolean;
  addUsd: number | null;
};
const JOB_STATES = new Set([
  'queued',
  'running',
  'paused',
  'interrupted',
  'done',
  'failed',
]);
const JOB_WHYS = new Set([
  'time',
  'money',
  'error',
  'owner',
  'restart',
  'expired',
  'picture',
  'steps',
  'busy',
]);
const JOB_TITLE_MAX = 80;
const JOB_DETAIL_MAX = 120;
const money = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1_000_000
    ? v
    : null;
function readPhoneJob(o: Record<string, unknown>): Job | null {
  const at = time(o.at);
  const usedUsd = money(o.usedUsd);
  const budgetUsd = money(o.budgetUsd);
  if (
    typeof o.id !== 'string' ||
    !JOB_UUID.test(o.id) ||
    typeof o.state !== 'string' ||
    !JOB_STATES.has(o.state) ||
    (o.kind !== 'owner' && o.kind !== 'plan' && o.kind !== 'watch') ||
    at === null ||
    usedUsd === null ||
    budgetUsd === null
  )
    return null;
  const addUsd = money(o.addUsd);
  return {
    id: o.id,
    title: oneLine(typeof o.title === 'string' ? o.title : '', JOB_TITLE_MAX),
    kind: o.kind,
    state: o.state as JobState,
    why:
      typeof o.why === 'string' && JOB_WHYS.has(o.why)
        ? (o.why as JobWhy)
        : null,
    detail: oneLine(
      typeof o.detail === 'string' ? o.detail : '',
      JOB_DETAIL_MAX,
    ),
    steps: count(o.steps),
    usedUsd,
    budgetUsd,
    at,
    canStop: o.canStop === true,
    canContinue: o.canContinue === true,
    addUsd:
      o.canContinue === true && addUsd !== null && addUsd > 0 ? addUsd : null,
  };
}
// What a press came to. code is the HTTP status.
export type JobAnswer =
  // 200: the state after the press (stop: paused; continue: queued) and the budget.
  | { kind: 'pressed'; code: number; state: JobState; budgetUsd: number }
  // 409: not now. state: where the job is.
  | {
      kind: 'not_stoppable' | 'not_continuable' | 'not_resumable';
      code: number;
      state: JobState | null;
    }
  // 404: no such job (gone: the finished ones go after 24 hours).
  | { kind: 'no_job'; code: number }
  | { kind: 'none' | 'starting'; code: number }
  // 400 and a status the route does not answer with.
  | { kind: 'bad'; code: number; error: string }
  | { kind: 'removed' | 'lost' };

// The press of one, from the host's status and body (android/.../Sends.kt SendDoor.job: 499
// is no answer, its body the network error).
export function readJobAnswer(code: number, text: string): JobAnswer {
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    // A page from something in between.
  }
  const body = record(parsed);
  const r: Raw = code === NO_ANSWER ? netFailure(text) : { status: code, body };
  if (code === NO_ANSWER) {
    lost(r);
    return { kind: 'lost' };
  }
  if (removed(r)) return { kind: 'removed' };
  const state =
    typeof body.state === 'string' && JOB_STATES.has(body.state)
      ? (body.state as JobState)
      : null;
  if (code === 200) {
    const budgetUsd = money(body.budgetUsd);
    if (state && budgetUsd !== null)
      return { kind: 'pressed', code, state, budgetUsd };
  }
  if (
    code === 409 &&
    (body.error === 'not_stoppable' ||
      body.error === 'not_continuable' ||
      body.error === 'not_resumable')
  )
    return { kind: body.error, code, state };
  if (code === 404 && body.error === 'no_job') return { kind: 'no_job', code };
  if (code === 404 && body.error === 'no_route') return { kind: 'none', code };
  if (code === 503 && body.error === 'starting')
    return { kind: 'starting', code };
  if (code === 400 && typeof body.error === 'string')
    return { kind: 'bad', code, error: body.error };
  lost(r);
  return { kind: 'lost' };
}

export const HOLD_ID = NOTICE_ID;
export const HOLD_HASH = /^[0-9a-f]{64}$/;
const HOLD_KIND = /^[a-z][a-z0-9_]{0,39}$/;
// Loose caps (the PC's are 80 chars, 8 lines of 200): what is longer is not the PC's.
const HOLD_TITLE_MAX = 160;
const HOLD_LINES_MAX = 16;
const HOLD_LINE_MAX = 400;
const HOLD_SAY_MAX = 200;
// What the PC offers: kept exactly as it came (no trimming: the hash is over these words).
function readHoldOffer(o: Record<string, unknown>): HoldOffer | null {
  const expires = time(o.expires);
  const lines = o.lines;
  if (
    typeof o.id !== 'string' ||
    !HOLD_ID.test(o.id) ||
    typeof o.kind !== 'string' ||
    !HOLD_KIND.test(o.kind) ||
    typeof o.title !== 'string' ||
    !o.title ||
    o.title.length > HOLD_TITLE_MAX ||
    !Array.isArray(lines) ||
    lines.length > HOLD_LINES_MAX ||
    !lines.every((l) => typeof l === 'string' && l.length <= HOLD_LINE_MAX) ||
    typeof o.hash !== 'string' ||
    !HOLD_HASH.test(o.hash) ||
    expires === null
  )
    return null;
  return {
    id: o.id,
    kind: o.kind,
    title: o.title,
    lines: lines as string[],
    hash: o.hash,
    expires,
  };
}
const readHold = (o: Record<string, unknown>): HoldRecord | null => {
  const offer = readHoldOffer(o);
  const at = time(o.at);
  return offer && at !== null ? { ...offer, at } : null;
};

const HOLD_BY_STATUS: Record<string, [number, HoldAnswer['kind']]> = {
  done: [200, 'done'],
  declined: [200, 'declined'],
  gone: [410, 'gone'],
  hash: [412, 'hash'],
  refused: [409, 'refused'],
  failed: [502, 'failed'],
};
const holdLine = (v: unknown) =>
  typeof v === 'string' ? oneLine(v, HOLD_SAY_MAX) : '';

// The answer to one, from the host's status and body (android/.../Sends.kt SendDoor.hold:
// 499 is no answer, its body the network error).
export function readHoldAnswer(code: number, text: string): HoldAnswer {
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    // A page from something in between.
  }
  const body = record(parsed);
  const r: Raw = code === NO_ANSWER ? netFailure(text) : { status: code, body };
  if (code === NO_ANSWER) {
    lost(r);
    return { kind: 'lost' };
  }
  if (removed(r)) return { kind: 'removed' };
  const line = holdLine(body.line);
  if (code === 200 && (body.status === 'done' || body.status === 'declined'))
    return { kind: body.status, code, line };
  if (code === 410 && body.error === 'gone')
    return { kind: 'gone', code, line };
  if (code === 412 && body.error === 'hash')
    return { kind: 'hash', code, line };
  if (code === 409 && body.error === 'refused')
    return { kind: 'refused', code, line };
  if (code === 502 && body.error === 'failed')
    return { kind: 'failed', code, line };
  if (code === 404 && body.error === 'no_route') return { kind: 'none', code };
  if (code === 503 && body.error === 'starting')
    return { kind: 'starting', code };
  if (code === 400 && typeof body.error === 'string')
    return { kind: 'bad', code, error: body.error };
  lost(r);
  return { kind: 'lost' };
}

// The answer to a batch: 200 gives each one's own result; anything else is one for all.
export function readHoldBatch(code: number, text: string): HoldBatchAnswer {
  if (code === 200) {
    let results: unknown;
    try {
      results = (JSON.parse(text) as { results?: unknown }).results;
    } catch {
      // A page from something in between.
    }
    if (Array.isArray(results)) {
      const got = listOf(results, (o) => {
        const by = HOLD_BY_STATUS[String(o.status)];
        if (typeof o.id !== 'string' || !HOLD_ID.test(o.id) || !by) return null;
        const [status, kind] = by;
        return {
          id: o.id,
          answer: {
            kind,
            code: status,
            line: holdLine(o.line),
          } as HoldAnswer,
        };
      });
      return { kind: 'results', results: got };
    }
  }
  const one = readHoldAnswer(code, text);
  switch (one.kind) {
    case 'done':
    case 'declined':
    case 'gone':
    case 'hash':
    case 'refused':
    case 'failed':
      // An answer for one, where the PC should have given each its own.
      lost({ status: code, body: {} });
      return { kind: 'lost' };
    default:
      return one;
  }
}

const readTrashed = (o: Record<string, unknown>): TrashedApp | null => {
  const trashed = time(o.trashed);
  const expires = time(o.expires);
  const version = count(o.version);
  if (
    typeof o.id !== 'string' ||
    !APP_ID.test(o.id) ||
    typeof o.name !== 'string' ||
    trashed === null ||
    expires === null ||
    version < 1
  )
    return null;
  return { id: o.id, name: oneLine(o.name, 40), version, trashed, expires };
};

const readNotice = (o: Record<string, unknown>): Notice | null => {
  const at = time(o.at);
  if (
    typeof o.id !== 'string' ||
    !NOTICE_ID.test(o.id) ||
    !KINDS.has(String(o.kind)) ||
    at === null ||
    (o.text !== null && typeof o.text !== 'string')
  )
    return null;
  return {
    id: o.id,
    kind: o.kind as NoticeKind,
    at,
    text: o.text,
    turnId: typeof o.turnId === 'string' ? o.turnId : null,
    reason: o.reason === 'stop' || o.reason === 'failed' ? o.reason : null,
    sub: typeof o.sub === 'string' ? o.sub : null,
    seen: o.seen === true,
    appId: typeof o.appId === 'string' && APP_ID.test(o.appId) ? o.appId : null,
    job: typeof o.job === 'string' && JOB_ID.test(o.job) ? o.job : null,
    sendId:
      o.kind === 'send' &&
      typeof o.sendId === 'string' &&
      SEND_ID.test(o.sendId)
        ? o.sendId
        : null,
    undo: listOf(o.undo, readUndoOffer).slice(0, 20),
    costStop: readCostStop(o.costStop),
    holds: listOf(o.holds, readHoldOffer).slice(0, 20),
  };
};

const SEND_STATES = new Set([
  'waiting',
  'sending',
  'sent',
  'failed',
  'unknown',
  'cancelled',
  'expired',
]);
const readAddresses = (v: unknown): SendAddress[] | null => {
  if (!Array.isArray(v)) return null;
  const out: SendAddress[] = [];
  for (const a of v) {
    const o = record(a);
    if (typeof o.address !== 'string') return null;
    out.push({
      name: typeof o.name === 'string' ? o.name : '',
      address: o.address,
    });
  }
  return out;
};
const readSend = (o: Record<string, unknown>): SendItem | null => {
  const to = readAddresses(o.to);
  const cc = readAddresses(o.cc ?? []);
  const bcc = readAddresses(o.bcc ?? []);
  if (
    typeof o.id !== 'string' ||
    !SEND_ID.test(o.id) ||
    typeof o.subject !== 'string' ||
    !SEND_STATES.has(String(o.state)) ||
    !to ||
    !cc ||
    !bcc
  )
    return null;
  return {
    id: o.id,
    subject: o.subject,
    to,
    cc,
    bcc,
    state: o.state as SendState,
    expiresAt: time(o.expiresAt),
  };
};

const count = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
const readAppInfo = (o: Record<string, unknown>): AppInfo | null => {
  const at = time(o.at);
  const version = count(o.version);
  if (
    typeof o.id !== 'string' ||
    !APP_ID.test(o.id) ||
    typeof o.name !== 'string' ||
    at === null ||
    version < 1
  )
    return null;
  const previous = count(o.previous);
  return {
    id: o.id,
    name: oneLine(o.name, 40),
    summary: typeof o.summary === 'string' ? oneLine(o.summary, 80) : '',
    version,
    previous: previous >= 1 ? previous : null,
    at,
    opened: time(o.opened),
    bytes: count(o.bytes),
    kvBytes: count(o.kvBytes),
  };
};
const WHYS = new Set([
  'size',
  'shape',
  'url',
  'script',
  'timeout',
  'budget',
  'limit',
  'full',
  'stopped',
  'cancelled',
  'writer',
]);
const readJob = (o: Record<string, unknown>): AppJob | null => {
  const at = time(o.at);
  if (
    typeof o.job !== 'string' ||
    !JOB_ID.test(o.job) ||
    (o.op !== 'new' && o.op !== 'revise') ||
    typeof o.name !== 'string' ||
    (o.state !== 'writing' && o.state !== 'done' && o.state !== 'failed') ||
    at === null
  )
    return null;
  return {
    job: o.job,
    op: o.op,
    name: oneLine(o.name, 40),
    id: typeof o.id === 'string' && APP_ID.test(o.id) ? o.id : null,
    state: o.state,
    why: WHYS.has(String(o.why)) ? (o.why as AppWhy) : null,
    at,
    turnId: typeof o.turnId === 'string' ? o.turnId : '',
  };
};

// Text that came from elsewhere, for one line on the screen: no line breaks, no control or
// direction marks, and no longer than max (UTF-16 units, never half a pair).
export function oneLine(text: string, max: number): string {
  const flat = text
    .replace(BIDI, '')
    .replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}
// The marks that turn the direction of text (a line that reads otherwise than it is).
export const BIDI = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: what it is for
const CONTROL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;

const readReason = (v: unknown): PushReason | null =>
  v === 'no_key' || v === 'unhealthy' ? v : null;
function readPush(push: unknown, reason: unknown): PushState | null {
  if (push === 'on') return { on: true };
  if (push === 'off') return { on: false, reason: readReason(reason) };
  return null;
}

const readCost = (v: unknown): Cost | null => {
  const { used, limit } = record(v);
  return typeof used === 'number' && typeof limit === 'number'
    ? { used, limit }
    : null;
};

const THREAD_TITLE_MAX = 80;
const THREAD_LINE_MAX = 200;
const THREAD_TEXT_MAX = 20_000;
const THREAD_STATES = new Set(['open', 'waiting', 'done', 'dropped']);
const OUTCOMES = new Set(['started', 'ok', 'error', 'denied', 'stopped']);
const line = (v: unknown, max = THREAD_LINE_MAX): string =>
  typeof v === 'string' ? oneLine(v, max) : '';
const block = (v: unknown): string =>
  typeof v === 'string' ? v.slice(0, THREAD_TEXT_MAX) : '';

function readDoing(v: unknown): Doing | null {
  const o = record(v);
  const since = time(o.since);
  const title = line(o.title, THREAD_TITLE_MAX);
  return typeof o.id === 'string' &&
    THREAD_ID.test(o.id) &&
    title &&
    since !== null
    ? { id: o.id, title, since }
    : null;
}

// The fields an errand's row and its own page share (results is read by each).
function readThreadHead(
  o: Record<string, unknown>,
): Omit<Thread, 'results'> | null {
  const updatedAt = time(o.updatedAt);
  if (
    typeof o.id !== 'string' ||
    !THREAD_ID.test(o.id) ||
    typeof o.state !== 'string' ||
    !THREAD_STATES.has(o.state) ||
    updatedAt === null
  )
    return null;
  return {
    id: o.id,
    title: line(o.title, THREAD_TITLE_MAX),
    state: o.state as ThreadState,
    doing: o.doing === true,
    stopped: o.stopped === true,
    nextAt: time(o.nextAt),
    waitFor: line(o.waitFor),
    updatedAt,
    unread: o.unread === true,
  };
}
function readThread(o: Record<string, unknown>): Thread | null {
  const head = readThreadHead(o);
  return head && { ...head, results: count(o.results) };
}
function readThreadDetail(o: Record<string, unknown>): ThreadDetail | null {
  const head = readThreadHead(o);
  if (!head) return null;
  return {
    ...head,
    from: listOf(o.from, (f) => {
      const at = time(f.at);
      return at !== null && typeof f.text === 'string'
        ? { at, text: block(f.text) }
        : null;
    }),
    log: listOf(o.log, (l) => {
      const at = time(l.at);
      return at !== null &&
        typeof l.label === 'string' &&
        typeof l.outcome === 'string' &&
        OUTCOMES.has(l.outcome)
        ? {
            at,
            label: line(l.label),
            summary: line(l.summary),
            outcome: l.outcome as ThreadLog['outcome'],
          }
        : null;
    }),
    results: listOf(o.results, (r) =>
      r.kind === 'text' || r.kind === 'file' || r.kind === 'draft'
        ? {
            title: line(r.title, THREAD_TITLE_MAX),
            kind: r.kind,
            text: block(r.text),
          }
        : null,
    ),
  };
}

// The PC's own words that it does not know the token. A 401 of something in between is not.
const removed = (r: Raw) => r.status === 401 && r.body.error === 'unauthorized';

const hasError = (r: Raw) => typeof r.body.error === 'string';

// Why a push route gave nothing.
function noPush(r: Raw): 'none' | Broken {
  if (removed(r)) return 'removed';
  // The PC's own words: no such route (an older PC, or notifications off there).
  if (r.status === 404 && hasError(r)) return 'none';
  return lost(r);
}

// Why a book route gave nothing.
function noBook(r: Raw): NoBook {
  if (removed(r)) return 'removed';
  if (r.status === 404 && typeof r.body.error === 'string') return 'none';
  if (r.status === 503 && r.body.error === 'starting') {
    lost(r);
    return 'starting';
  }
  return lost(r);
}

// Why an apps route gave nothing.
function noApps(r: Raw): NoApps {
  if (removed(r)) return 'removed';
  if (r.status === 404 && r.body.error === 'no_memory') return 'no-memory';
  if (r.status === 404 && r.body.error === 'no_route') return 'none';
  if (r.status === 503 && r.body.error === 'starting') {
    lost(r);
    return 'starting';
  }
  return lost(r);
}
const unknownApp = (r: Raw) => r.status === 404 && r.body.error === 'unknown';

// Anything but {working: boolean} is the same as nothing.
function room(value: unknown): { room?: { working: boolean } } {
  if (typeof value !== 'object' || value === null) return {};
  const { working } = value as { working?: unknown };
  return typeof working === 'boolean' ? { room: { working } } : {};
}

const doing = (v: unknown): { doing?: Doing } => {
  const d = readDoing(v);
  return d ? { doing: d } : {};
};

export type Door = ReturnType<typeof openDoor>;

// can: what this phone can draw and open (null: nothing is said, as an older app).
export function openDoor(
  fetch: Fetch,
  base: string,
  token: string,
  can: Can | null = null,
) {
  const turn = (id: string) => `${base}/v1/turns/${encodeURIComponent(id)}`;
  const said = can ? canHeader(can) : '';
  const canHeaders: Record<string, string> = said
    ? { 'X-Shino-Can': said }
    : {};
  const get = (path: string, more: Record<string, string> = {}) =>
    call(fetch, `${base}${path}`, token, undefined, 'GET', GIVE_UP_MS, more);
  const app = (id: string) => `/v1/apps/${encodeURIComponent(id)}`;
  const job = (id: string) => `/v1/apps/jobs/${encodeURIComponent(id)}`;
  return {
    // 'none': a PC without errands.
    async threads(): Promise<Threads | NoBook> {
      const r = await get('/v1/threads', canHeaders);
      if (r.status !== 200 || !Array.isArray(r.body.threads)) return noBook(r);
      const self = record(r.body.self);
      return {
        self: {
          enabled: self.enabled === true,
          paused:
            self.paused === 'month' || self.paused === 'day'
              ? self.paused
              : null,
          limitUsd: money(self.limitUsd) ?? 0,
        },
        threads: listOf(r.body.threads, readThread),
      };
    },

    // One errand. Reading it makes it read on the PC.
    async thread(id: string): Promise<ThreadDetail | 'unknown' | NoBook> {
      const r = await get(`/v1/threads/${encodeURIComponent(id)}`, canHeaders);
      if (r.status === 404 && r.body.error === 'unknown') return 'unknown';
      if (r.status !== 200) return noBook(r);
      return readThreadDetail(r.body) ?? lost(r);
    },

    // The errand's row as it is now.
    async pressThread(
      id: string,
      press: ThreadPress,
    ): Promise<Thread | 'unknown' | 'state' | NoBook> {
      const r = await call(
        fetch,
        `${base}/v1/threads/${encodeURIComponent(id)}`,
        token,
        press,
        'POST',
        GIVE_UP_MS,
        canHeaders,
      );
      if (r.status === 404 && r.body.error === 'unknown') return 'unknown';
      if (r.status === 409 && r.body.error === 'state') return 'state';
      if (r.status !== 200) return noBook(r);
      return readThread(r.body) ?? lost(r);
    },

    // 「自分から動く」.
    async setSelf(enabled: boolean): Promise<{ enabled: boolean } | NoBook> {
      const r = await call(
        fetch,
        `${base}/v1/self`,
        token,
        { enabled },
        'POST',
        GIVE_UP_MS,
        canHeaders,
      );
      if (r.status !== 200 || typeof r.body.enabled !== 'boolean')
        return noBook(r);
      return { enabled: r.body.enabled };
    },

    async state(): Promise<StateAnswer | Broken> {
      const r = await get('/v1/state', canHeaders);
      const answer = (presence: Presence): StateAnswer => ({
        presence,
        pictures: r.body.pictures === true,
        activeTurnId:
          typeof r.body.activeTurnId === 'string' ? r.body.activeTurnId : null,
        notices:
          typeof r.body.notices === 'number' && r.body.notices > 0
            ? Math.floor(r.body.notices)
            : 0,
        push: readPush(r.body.push, r.body.pushReason),
        apps:
          typeof r.body.apps === 'object' && r.body.apps !== null
            ? { writing: record(r.body.apps).writing === true }
            : null,
        sends:
          typeof r.body.sends === 'object' && r.body.sends !== null
            ? { waiting: count(record(r.body.sends).waiting) }
            : null,
        ...doing(r.body.doing),
        ...room(r.body.room),
      });
      if (removed(r)) return 'removed';
      if (r.status === 503 && r.body.error === 'starting')
        return answer({ state: 'starting' });
      if (r.status !== 200 || !PRESENCE.has(String(r.body.state)))
        return lost(r);
      const state = r.body.state as Presence['state'];
      return answer(
        state === 'sleeping' && typeof r.body.until === 'string'
          ? { state, until: r.body.until }
          : { state },
      );
    },

    // picture: a JPEG in base64. With one, there may be no text. action: a button of a
    // surface was pressed (src/a2ui/model.ts); a PC older than that answers 400. app: a
    // mini-app sent the words (never with a picture or an action).
    async post(
      clientTurnId: string,
      text: string,
      picture?: string,
      action?: object,
      app?: AppSend,
    ): Promise<PostAnswer> {
      const r = await call(
        fetch,
        `${base}/v1/turns`,
        token,
        {
          clientTurnId,
          text,
          ...(picture ? { picture } : {}),
          ...(action ? { action } : {}),
          ...(app ? { app } : {}),
          ...(can ? { can } : {}),
        },
        'POST',
        picture ? PICTURE_GIVE_UP_MS : GIVE_UP_MS,
      );
      if (
        (r.status === 200 || r.status === 202) &&
        typeof r.body.turnId === 'string'
      )
        return { turnId: r.body.turnId };
      if (removed(r)) return 'removed';
      if (r.status === 409) return 'busy';
      if (r.status === 423) return 'sleeping';
      if (r.status === 503 && r.body.error === 'starting') return 'starting';
      if (r.status === 415 && r.body.error === 'no_pictures')
        return 'no-pictures';
      if (r.status === 400) return 'invalid';
      if (r.status === 413) return 'too-large';
      return lost(r);
    },

    // shown: the app is on the screen. Read while it is not, the reply is not seen, and the
    // PC may keep it as a notice. Said only when not (1 is the default, and older PCs know no
    // other).
    async events(
      turnId: string,
      after: number,
      shown = true,
    ): Promise<EventsAnswer> {
      const r = await call(
        fetch,
        `${turn(turnId)}/events?after=${after}${shown ? '' : '&shown=0'}`,
        token,
        undefined,
        'GET',
      );
      if (removed(r)) return 'removed';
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
        return lost(r);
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

    async forget(what: ToForget): Promise<Forgotten | NoForget> {
      const r = await call(fetch, `${base}/v1/forget`, token, what);
      if (r.status === 200 && typeof r.body.done === 'boolean')
        return {
          done: r.body.done,
          lines: (Array.isArray(r.body.lines) ? r.body.lines : []).filter(
            (id): id is string => typeof id === 'string',
          ),
          memories: Number(r.body.memories) || 0,
        };
      if (r.status === 409) return 'busy';
      if (r.status === 423) return 'sleeping';
      if (r.status === 404 && r.body.error === 'unknown') return 'unknown';
      // A PC that knows no notices does not know what is asked.
      if ('notice' in what && r.status === 400 && hasError(r)) return 'none';
      return noBook(r);
    },

    // Newest first. before: what the page before this one gave.
    async notices(
      ask: { limit?: number; before?: string } = {},
    ): Promise<NoticePage | NoBook> {
      const query = Object.entries(ask)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
        .join('&');
      const r = await get(`/v1/notices${query ? `?${query}` : ''}`, canHeaders);
      if (r.status !== 200) return noBook(r);
      return {
        notices: listOf(r.body.notices, readNotice),
        before: typeof r.body.before === 'string' ? r.body.before : null,
        unseen: Number(r.body.unseen) || 0,
      };
    },

    async take(id: string): Promise<TakeAnswer> {
      const r = await call(
        fetch,
        `${base}/v1/notices/${encodeURIComponent(id)}/take`,
        token,
      );
      if (removed(r)) return 'removed';
      if (r.status === 200) return readNotice(r.body) ?? lost(r);
      if (
        (r.status === 404 || r.status === 410) &&
        typeof r.body.error === 'string'
      )
        return 'gone';
      return lost(r);
    },

    // Returns how many are left unseen, or null when the PC did not say.
    async seen(ids: string[]): Promise<number | null> {
      if (!ids.length) return null;
      const r = await call(fetch, `${base}/v1/notices/seen`, token, {
        ids: ids.slice(0, 100),
      });
      return r.status === 200 && typeof r.body.unseen === 'number'
        ? r.body.unseen
        : null;
    },

    // This phone's FCM token: where the PC sends its wake-up signals. Done by the Android
    // host itself (Registrar.kt); here for the tests and other hosts.
    async register(fcmToken: string): Promise<PushAnswer> {
      const r = await call(
        fetch,
        `${base}/v1/push`,
        token,
        { service: 'fcm', token: fcmToken },
        'PUT',
      );
      if (r.status === 200)
        return readPush(r.body.push, r.body.reason) ?? lost(r);
      return noPush(r);
    },

    // No more signals to this phone. Done, too, when the PC never had any.
    async unregister(): Promise<boolean> {
      const r = await call(
        fetch,
        `${base}/v1/push`,
        token,
        undefined,
        'DELETE',
      );
      return r.status === 200 || (r.status === 404 && hasError(r));
    },

    // The PC sends this phone a test notice.
    async testPush(): Promise<PushTest> {
      const r = await call(fetch, `${base}/v1/push/test`, token);
      if (r.status === 200 && typeof r.body.sent === 'number')
        return { sent: r.body.sent };
      if (r.status === 409 && r.body.error === 'push_off')
        return { off: readReason(r.body.reason) };
      if (r.status === 409 && r.body.error === 'no_token') return 'no-token';
      return noPush(r);
    },

    // The mini-apps on the PC, the one opened last first, and the job going on (or the last
    // one of a day).
    async apps(): Promise<Apps | NoApps> {
      const r = await get('/v1/apps');
      if (r.status !== 200) return noApps(r);
      const job = readJob(record(r.body.job));
      return { apps: listOf(r.body.apps, readAppInfo), job };
    },

    async deleteApp(id: string): Promise<'done' | 'unknown' | NoApps> {
      const r = await call(
        fetch,
        `${base}${app(id)}`,
        token,
        undefined,
        'DELETE',
      );
      if (r.status === 200) return 'done';
      return unknownApp(r) ? 'unknown' : noApps(r);
    },

    // The version before becomes the one opened, and this one the one before.
    async previousApp(
      id: string,
    ): Promise<AppInfo | 'unknown' | 'no-previous' | NoApps> {
      const r = await call(fetch, `${base}${app(id)}/previous`, token);
      if (r.status === 200) return readAppInfo(r.body) ?? lost(r);
      if (r.status === 409 && r.body.error === 'no_previous')
        return 'no-previous';
      return unknownApp(r) ? 'unknown' : noApps(r);
    },

    async job(id: string): Promise<AppJob | 'unknown' | NoApps> {
      const r = await get(job(id));
      if (r.status === 200) return readJob(r.body) ?? lost(r);
      return r.status === 404 && r.body.error === 'unknown'
        ? 'unknown'
        : noApps(r);
    },

    // Done too when it was over already.
    async cancelJob(id: string): Promise<boolean> {
      const r = await call(fetch, `${base}${job(id)}/cancel`, token);
      return r.status === 200;
    },

    // A reminder from a surface's button, once the phone's own question was answered yes.
    // The same requestId again is the same reminder.
    async remind(ask: RemindAsk): Promise<RemindAnswer> {
      const r = await call(fetch, `${base}/v1/reminders`, token, {
        requestId: ask.requestId,
        text: ask.text,
        at: ask.at,
        from: { surface: ask.surface },
      });
      if (r.status === 201 || r.status === 200) {
        const at = time(r.body.at);
        return at === null ? lost(r) : { at };
      }
      if (removed(r)) return 'removed';
      if (r.status === 409 && r.body.error === 'past') return 'past';
      if (r.status === 429) return 'limit';
      if (r.status === 503 && r.body.error === 'starting') return 'starting';
      if (r.status === 503) return 'keeper';
      if (r.status === 404 && hasError(r)) return 'none';
      if (r.status === 400) return 'invalid';
      return lost(r);
    },

    // Her mails waiting for 「送る」, and the ones over in the last day. Only the list: the
    // host's confirm screen reads each one, and sends or cancels it, itself.
    async sends(): Promise<SendItem[] | NoSends> {
      const r = await get('/v1/sends');
      if (r.status === 200) return listOf(r.body.sends, readSend);
      return noBook(r);
    },

    // What can be taken back, newest first (docs/connection.md, 「取り消し」). The press itself
    // is the host's (src/native/undo.ts): only it sets the confirm mark.
    async undos(
      ask: { limit?: number; before?: string } = {},
    ): Promise<UndoPage | NoBook> {
      const query = Object.entries(ask)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
        .join('&');
      const r = await get(`/v1/undos${query ? `?${query}` : ''}`);
      if (r.status !== 200 || !Array.isArray(r.body.undos)) return noBook(r);
      return {
        undos: listOf(r.body.undos, readUndo),
        before: typeof r.body.before === 'string' ? r.body.before : null,
      };
    },

    // What waits for her yes, newest first (docs/connection.md, 「承認待ち」). The can header
    // here tells the PC this phone takes holds. The answers are the host's
    // (src/native/hold.ts): only it sets the confirm mark.
    async holds(
      ask: { limit?: number; before?: string } = {},
    ): Promise<HoldPage | NoBook> {
      const query = Object.entries(ask)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
        .join('&');
      const r = await get(`/v1/holds${query ? `?${query}` : ''}`, canHeaders);
      if (r.status !== 200 || !Array.isArray(r.body.holds)) return noBook(r);
      return {
        holds: listOf(r.body.holds, readHold),
        before: typeof r.body.before === 'string' ? r.body.before : null,
      };
    },

    // The jobs, newest first (docs/connection.md, 「仕事」). 'none': a PC without jobs. The
    // presses are the host's (src/native/job.ts): only it sets the confirm mark.
    async jobs(): Promise<Job[] | NoBook> {
      const r = await get('/v1/jobs', canHeaders);
      if (r.status !== 200 || !Array.isArray(r.body.jobs)) return noBook(r);
      return listOf(r.body.jobs, readPhoneJob);
    },

    // The tool box's trash, newest first.
    async trash(): Promise<TrashedApp[] | NoTrash> {
      const r = await get('/v1/apps/trash');
      if (r.status !== 200) return noApps(r);
      return listOf(r.body.apps, readTrashed);
    },

    // Puts apps back: these ids, or all of them.
    async restoreTrash(
      what: { ids: string[] } | { all: true },
    ): Promise<Restored | NoTrash> {
      const r = await call(fetch, `${base}/v1/apps/trash/restore`, token, what);
      if (r.status !== 200 || !Array.isArray(r.body.restored)) return noApps(r);
      return {
        restored: listOf(r.body.restored, (o) =>
          typeof o.id === 'string' && APP_ID.test(o.id)
            ? { id: o.id, name: oneLine(String(o.name ?? ''), 40) }
            : null,
        ),
        missing: (Array.isArray(r.body.missing) ? r.body.missing : []).filter(
          (id): id is string => typeof id === 'string',
        ),
      };
    },

    // The cost screen's numbers. 'none': a PC older than this route (the simple usage is
    // there). The press of 「今日は続ける」 is the host's (src/native/cost.ts).
    async costDetail(): Promise<CostDetail | NoBook> {
      const r = await get('/v1/usage/detail');
      if (r.status === 404) return 'none';
      if (r.status !== 200) return noBook(r);
      return readCostDetail(r.body) ?? lost(r);
    },

    // The last 7 days' search queries, newest first. 'none': a PC without it (show nothing).
    async searches(): Promise<SearchQuery[] | NoBook> {
      const r = await get('/v1/usage/searches');
      if (r.status === 404) return 'none';
      if (r.status !== 200) return noBook(r);
      return readSearches(r.body) ?? lost(r);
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
