// A stand-in for the backend the app talks to: the same HTTP contract, canned replies.
// For building the client and for trying the network path from a phone (spikes/door).
//
//   node scripts/fake-door.mjs [--port 47100] [--trial] [--no-notify] [--no-apps] [--no-sends]
//                              [--no-trust] [--no-cost] [--no-room]
//
// Listens on 127.0.0.1 only. To reach it from a phone, put a private tunnel in front
// (docs/connection.md). Prints an 8-digit pairing code, good for one pairing within
// 5 minutes; with --trial it stays good until the server stops.
//
//   POST /v1/pair                {code, deviceName}      -> {token, deviceId}
//   GET  /v1/state                                       -> {state, activeTurnId?, pictures}
//   POST /v1/turns               {clientTurnId, text, picture?, action?, app?, can?} -> 202 {turnId} (200: seen before)
//   GET  /v1/turns/:id/events?after=n   waits up to 8 s  -> {events, next, done}
//   POST /v1/turns/:id/cancel                            -> 202 (200: already over)
//   GET  /v1/history?limit&before&day, GET /v1/days, POST /v1/search {text},
//   GET  /v1/memories, POST /v1/forget {line} or {memory}, GET /v1/usage: what was said here, after
//   a small made-up past
//   PUT/DELETE /v1/push, POST /v1/push/test, GET /v1/notices, POST /v1/notices/:id/take,
//   POST /v1/notices/seen, POST /v1/forget {notice}: notifications (docs/connection.md). There
//   is no FCM here: what would be sent is printed (`would send {"v":"1",...}`), for the debug
//   build's stand-in (docs/connection.md, 「通知を試す」). With --no-notify the routes are not
//   there, as on an older PC.
//
// Words that make something else happen than the usual reply (start the text with one):
//   wait N    she thinks for N seconds
//   long      a first phrase, more thinking, then several sentences
//   silent    she says nothing          fail      the reply fails
//   forget    the turn before this one is forgotten
//   sleep N, start N, pc N   for N seconds after the reply (20 if none) she sleeps, the
//             app is starting, or a turn runs on the PC: texts are refused
//   unpair    this phone is removed after the reply
//   ui        a short reply and a 'ui' event: an A2UI surface with a small form
//   remind N, talk N   after N seconds (10 if none) a reminder, or a word from her, is kept
//             for the phone as a notice
// A reply whose end the phone did not read on screen (events read with shown=0, or none
// read within 10 s) is kept as a notice too.
// A turn with an action (a surface's button) is answered with its name, and the surface
// is marked 「送りました」.
//
//   uix       a short reply and a surface of the shino-1 catalog (Chart, Timer, set, remind)
//   app NAME  she asks for an app: a job, done in a few seconds, and a notice
//   appfail NAME, appfix, appopen   one that cannot be made, 家計簿 mended, 家計簿 to open
// The mini-apps' routes (GET /v1/apps, …/kv, jobs, POST /v1/reminders; scripts/fake-apps.mjs)
// are there unless --no-apps (an older PC). A phone that has not said it can open apps (can
// in a turn, or X-Shino-Can on /v1/state and /v1/notices) does not see their notices.
//
//   mail [sent|failed|unknown], mailre, mailbad, mailnote, maillure, mailcc   after the reply,
//             a mail waits for the phone's confirm (scripts/fake-sends.mjs; GET/POST/DELETE
//             /v1/sends, GET /v1/trust/send/{id})
// A phone that has not said it can confirm mails (sends=1 or trust=1) does not see them.
// --no-sends: an older PC without them; --no-trust: one without the trust route.
//
//   undo, undoback, undofail, undogone, undonotice   something she did that can be taken back
//             (scripts/fake-undo.mjs; GET /v1/undos, POST /v1/undos/{id} with the confirm mark;
//             the undo event only for a phone that said undo=1). The tool box's trash:
//             GET /v1/apps/trash, POST /v1/apps/trash/restore (scripts/fake-apps.mjs).
//
//   hold, holdone, holdfail, holdrefuse, holdchange, holdshort, holdnotice   what she cannot do
//             without the owner's yes waits in 承認待ち (scripts/fake-hold.mjs; GET /v1/holds,
//             POST /v1/holds/{id} and /batch with the confirm mark; the hold event only for a
//             phone that said hold=1, any other is told to update the app).
//
//   jobs, jobmoney, joberror, jobpause, jobnotice   the jobs (scripts/fake-jobs.mjs; GET /v1/jobs,
//             POST /v1/jobs/{id}/stop and /continue with the confirm mark; only for a phone that
//             said jobs=1, which is also taken in while she is busy: 202, queued, then started;
//             any other is told 409 busy as before).
//
//   coststop, costfail   the day's runaway stop: a notice with 「今日は続ける」 (costStop, only for
//             a phone that said cost=1; scripts/fake-cost.mjs), and GET /v1/usage/detail says
//             stopped until POST /v1/usage/continue-today (the confirm mark, {requestId}) raises
//             the line. costfail: the first press gives 500. --no-cost: an older PC (404).
//
//   self, selfmonth, selfday   her errands (scripts/fake-self.mjs; GET /v1/threads, GET and
//             POST /v1/threads/{id}, POST /v1/self, and `doing` in /v1/state; only for a phone
//             that said self=1, any other is told 404 no_route).
//   room, roomwork, roombusy, roomauth, roomlost   her room's screen (scripts/fake-room.mjs;
//             GET /v1/room/screen and `room` in /v1/state, only for a phone that said room=1).
//             room: as at the start; roomwork: she works there; roombusy: 429 from now;
//             roomauth: 502 room_auth; roomlost: the screens being watched end (lost) and
//             502 room_unreachable from now. --no-room: a PC without it (404).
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

import {
  appTextOk,
  createApps,
  parseCanHeader,
  readAppSend,
  readCan,
} from './fake-apps.mjs';
import { createCost } from './fake-cost.mjs';
import { createHolds } from './fake-hold.mjs';
import { createJobs } from './fake-jobs.mjs';
import { createRoom } from './fake-room.mjs';
import { createSelf } from './fake-self.mjs';
import { createSends } from './fake-sends.mjs';
import { createUndos } from './fake-undo.mjs';

const MAX_BODY = 32 * 1024;
const MAX_PICTURE = 900_000;
const SHOWN = '（写真を1枚見せた）';
const MAX_TEXT = 2000;
const MAX_ACTION = 4000;
const MAX_CODE_TRIES = 5;
const CODE_MS = 5 * 60_000;
const CLIENT_TURN_ID = /^[A-Za-z0-9_-]{8,64}$/;
const ROOT = join(import.meta.dirname, '..');

const NOTICE_ID = /^[0-9a-f-]{36}$/;
const CURSOR = /^\d{1,15}\.\d{1,6}$/;
const FCM_TOKEN = /^[A-Za-z0-9_:.-]{20,4096}$/;
const UNSEEN_REPLY_MS = 10_000;

const digest = (s) => createHash('sha256').update(s).digest();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

async function readJson(req, max = MAX_BODY) {
  if (!(req.headers['content-type'] ?? '').startsWith('application/json'))
    throw new HttpError(415, 'json_only');
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new HttpError(413, 'too_large');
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

// The sample surface of 'ui': most of the basic catalog that the app draws.
let surfaces = 0;
function sampleSurface() {
  const surfaceId = `order_${++surfaces}`;
  const text = (id, words, more = {}) => ({
    id,
    component: 'Text',
    text: words,
    ...more,
  });
  return {
    version: '1.0',
    createSurface: {
      surfaceId,
      catalogId:
        'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
      dataModel: {
        form: { name: '', kind: ['curry'], spice: 2, large: false },
        menu: [
          { name: 'カレー', price: 800 },
          { name: 'うどん', price: 650 },
          { name: 'おにぎり', price: 300 },
        ],
      },
      components: [
        {
          id: 'root',
          component: 'Column',
          children: ['title', 'tabs', 'line', 'submit'],
        },
        text('title', '夕ごはんの注文', { variant: 'h3' }),
        {
          id: 'tabs',
          component: 'Tabs',
          tabs: [
            { title: '注文', child: 'form' },
            { title: '品書き', child: 'menuCard' },
          ],
        },
        {
          id: 'form',
          component: 'Column',
          children: ['name', 'kind', 'spice', 'large', 'hint'],
        },
        {
          id: 'name',
          component: 'TextField',
          label: 'お名前',
          value: { '@path': '/form/name' },
          placeholder: 'しの',
          variant: 'shortText',
        },
        {
          id: 'kind',
          component: 'ChoicePicker',
          label: '主食',
          options: [
            { label: 'カレー', value: 'curry' },
            { label: 'うどん', value: 'udon' },
            { label: 'おにぎり', value: 'onigiri' },
          ],
          value: { '@path': '/form/kind' },
          variant: 'mutuallyExclusive',
          displayStyle: 'chips',
        },
        {
          id: 'spice',
          component: 'Slider',
          label: '辛さ',
          value: { '@path': '/form/spice' },
          min: 0,
          max: 5,
          steps: 5,
        },
        {
          id: 'large',
          component: 'CheckBox',
          label: '大盛りにする',
          value: { '@path': '/form/large' },
        },
        {
          id: 'hint',
          component: 'Modal',
          trigger: 'hintButton',
          content: 'hintText',
        },
        {
          id: 'hintButton',
          component: 'Button',
          variant: 'borderless',
          child: 'hintLabel',
          action: { event: { name: 'press' } },
        },
        {
          id: 'hintLabel',
          component: 'Row',
          children: ['hintIcon', 'hintWords'],
          align: 'center',
        },
        { id: 'hintIcon', component: 'Icon', name: 'info' },
        text('hintWords', '辛さの目安', { variant: 'caption' }),
        text('hintText', '0 は甘口、3 で中辛、5 はとても辛いです。', {
          variant: 'caption',
        }),
        { id: 'menuCard', component: 'Card', child: 'menuList' },
        {
          id: 'menuList',
          component: 'List',
          direction: 'vertical',
          children: { componentId: 'menuItem', path: '/menu' },
        },
        {
          id: 'menuItem',
          component: 'Row',
          children: ['menuIcon', 'menuName', 'menuPrice'],
          align: 'center',
        },
        { id: 'menuIcon', component: 'Icon', name: 'star' },
        text('menuName', { '@path': 'name' }, { weight: 1 }),
        text(
          'menuPrice',
          // biome-ignore lint/suspicious/noTemplateCurlyInString: A2UI's own ${path} syntax
          { '@call': 'formatString', args: { value: '${price}円' } },
          { variant: 'caption' },
        ),
        { id: 'line', component: 'Divider', axis: 'horizontal' },
        {
          id: 'submit',
          component: 'Button',
          variant: 'primary',
          child: 'submitText',
          action: {
            event: {
              name: 'order',
              context: {
                name: { '@path': '/form/name' },
                kind: { '@path': '/form/kind' },
                spice: { '@path': '/form/spice' },
                large: { '@path': '/form/large' },
              },
            },
          },
        },
        text('submitText', '注文する'),
      ],
    },
  };
}

// The answer to a surface's button: the surface says it was sent.
const sentMessages = (surfaceId) => [
  {
    version: '1.0',
    updateComponents: {
      surfaceId,
      components: [{ id: 'submitText', component: 'Text', text: '送りました' }],
    },
  },
  {
    version: '1.0',
    updateDataModel: { surfaceId, path: '/sent', value: true },
  },
];

// A surface of the shino-1 catalog: pure functions, set, Chart, Timer and the reminder button.
function extSurface() {
  const call = (name, args) => ({ '@call': name, args });
  const path = (p) => ({ '@path': p });
  const soon = new Date(Date.now() + 5 * 60_000);
  const local = new Date(soon.getTime() + 9 * 3_600_000)
    .toISOString()
    .slice(0, 16);
  return {
    version: '1.0',
    createSurface: {
      surfaceId: 'remind_1',
      catalogId: 'urn:shinochan:a2ui:catalog:shino-1',
      dataModel: {
        n: 1,
        spent: [
          { label: '食費', value: 1200 },
          { label: '本', value: 800 },
          { label: '電車', value: 400 },
        ],
        when: `${local}:00+09:00`,
      },
      components: [
        {
          id: 'root',
          component: 'Column',
          children: ['total', 'plus', 'chart', 'timer', 'remind'],
        },
        {
          id: 'total',
          component: 'Text',
          // biome-ignore lint/suspicious/noTemplateCurlyInString: A2UI's own ${path} syntax
          text: call('formatString', { value: '合計 ${/n} こ' }),
        },
        {
          id: 'plus',
          component: 'Button',
          child: 'plusText',
          action: {
            functionCall: {
              call: 'set',
              args: { path: '/n', value: call('add', { a: path('/n'), b: 1 }) },
            },
          },
        },
        { id: 'plusText', component: 'Text', text: 'ひとつ足す' },
        {
          id: 'chart',
          component: 'Chart',
          kind: 'pie',
          items: path('/spent'),
          unit: '円',
        },
        {
          id: 'timer',
          component: 'Timer',
          mode: 'countdown',
          seconds: 90,
          label: 'お茶',
        },
        {
          id: 'remind',
          component: 'Button',
          child: 'remindText',
          action: {
            functionCall: {
              call: 'remind',
              args: { text: '（試し）お茶が入りました', at: path('/when') },
            },
          },
        },
        { id: 'remindText', component: 'Text', text: '5 分後にリマインド' },
      ],
    },
  };
}

// What she "says". before: the turn before this one. more: {app, appEvent} of the mini-apps.
async function play(turn, text, before, picture, action, more = {}) {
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
  if (more.app) {
    turn.push({ type: 'thinking' });
    await think(400);
    await say([`「${more.app.name}」から受け取りました: ${text}`]);
  } else if (more.appEvent) {
    turn.push({ type: 'thinking' });
    await think(400);
    if (more.appEvent.words) await say([more.appEvent.words]);
    else {
      await say([
        more.appEvent.op === 'open'
          ? '「家計簿」を開けます。'
          : '作ってみますね。できたらお知らせします。',
      ]);
      if (!turn.cancelled) turn.push(more.appEvent);
    }
  } else if (more.hold) {
    turn.push({ type: 'thinking' });
    await think(400);
    await say([more.hold.says]);
    // After her words, before done.
    for (const offer of more.hold.events)
      if (!turn.cancelled) turn.push({ type: 'hold', ...offer });
  } else if (more.undo) {
    turn.push({ type: 'thinking' });
    await think(400);
    await say([more.undo.says]);
    // After her words, before done.
    for (const offer of more.undo.events)
      if (!turn.cancelled) turn.push({ type: 'undo', ...offer });
  } else if (word === 'uix') {
    turn.push({ type: 'thinking' });
    await think(400);
    await say(['画面を出しますね。']);
    if (!turn.cancelled) turn.push({ type: 'ui', messages: [extSurface()] });
  } else if (action) {
    turn.push({ type: 'thinking' });
    await think(400);
    await say([`「${action.name}」を受け取りました。`]);
    if (!turn.cancelled)
      turn.push({ type: 'ui', messages: sentMessages(action.surfaceId) });
  } else if (word === 'forget') {
    turn.push({ type: 'forgotten', turnId: before?.id ?? null });
    await say(['忘れました。']);
  } else if (word === 'ui') {
    turn.push({ type: 'thinking' });
    await think(400);
    await say(['こちらで選んでくださいね。']);
    if (!turn.cancelled) turn.push({ type: 'ui', messages: [sampleSurface()] });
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
    } else await say(picture ? ['白いマグカップですね。'] : REPLY);
  }
  turn.push({ type: 'done', reason: turn.cancelled ? 'cancelled' : 'stop' });
}

const DAY = 86_400_000;
const PAST = [
  [9, '年末どこ行く？', '温泉などいかがでしょう。お仕事が落ち着いてからで。'],
  [
    1,
    'カレーの隠し味って何がいい？',
    'インスタントコーヒーを少しだけ、はいかがでしょう。',
  ],
  [
    1,
    '金曜はカレーの日にしよう',
    'かしこまりました。金曜はカレーの日、ですね。',
  ],
];
const tokyoDay = (at) =>
  new Date(at + 9 * 3_600_000).toISOString().slice(0, 10);

// What was said, oldest first, as the backend's memory keeps it.
class Book {
  lines = [];
  facts = ['寒いのが苦手', '金曜はカレーの日'].map((text, i) => ({
    id: `nf:night-1:1:${i}`,
    text,
  }));

  constructor() {
    const now = Date.now();
    PAST.forEach(([ago, mine, hers], i) => {
      this.add(mine, hers, now - ago * DAY + i * 60_000);
    });
  }
  // Gives back the exchange's own name: not the turn's id of /v1/turns.
  add(mine, hers, at = Date.now()) {
    const turn = `s1_${at}`;
    const line = (from, text) =>
      text &&
      this.lines.push({
        id: randomUUID(),
        turn,
        from,
        text,
        at: new Date(at).toISOString(),
      });
    line('me', mine);
    line('shino', hers);
    return turn;
  }
  page(limit, before, day) {
    const all = this.lines
      .map((l, i) => ({ ...l, i }))
      .filter((l) => !day || tokyoDay(Date.parse(l.at)) === day)
      .filter((l) => before === undefined || l.i < before)
      .reverse();
    const lines = all.slice(0, limit);
    return {
      lines: lines.map(({ i: _, ...l }) => l),
      before: all.length > limit ? `0.${lines.at(-1).i}` : null,
    };
  }
  days() {
    const days = new Map();
    for (const l of this.lines) {
      const day = tokyoDay(Date.parse(l.at));
      const d = days.get(day) ?? { day, lines: 0, first: '' };
      d.lines++;
      if (!d.first && l.from === 'me') d.first = l.text.slice(0, 40);
      days.set(day, d);
    }
    return [...days.values()].reverse();
  }
  forgetMemory(id) {
    const left = this.facts.filter((f) => f.id !== id);
    if (left.length === this.facts.length) return null;
    this.facts = left;
    return { done: true, lines: [], memories: 1 };
  }
  forget(id) {
    return this.forgetTurn(this.lines.find((l) => l.id === id)?.turn);
  }
  forgetTurn(turn) {
    if (!turn) return null;
    const gone = this.lines.filter((l) => l.turn === turn).map((l) => l.id);
    this.lines = this.lines.filter((l) => l.turn !== turn);
    // What she keeps is from the days before: today is sorted out at night.
    const old = Date.now() - Number(turn.split('_')[1]) > DAY / 2;
    const memories = old ? this.facts.length : 0;
    if (old) this.facts = [];
    return { done: true, lines: gone, memories };
  }
}

const MOOD = { sleep: 'sleeping', start: 'starting', pc: 'busy' };
const REFUSED = { sleeping: 423, starting: 503, busy: 409 };

export function createDoor({
  // Below 10 s: Lynx on Android gives up on a silent request then (docs/connection.md).
  holdMs = 8_000,
  trial = false,
  // false: an older PC, with no notifications.
  notify = true,
  // false: an older PC, with no mini-apps (nor reminders from a surface).
  apps = true,
  // false: an older PC, with no mails to confirm.
  sends = true,
  // false: an older PC, with no cost screen (404 on /v1/usage/detail).
  cost = true,
  // false: a PC with mails to confirm but no trust route (0.5.0's SendActivity only).
  trust = true,
  // false: a PC that offers no room's screen.
  room = true,
  // How long the fake writer takes to make an app.
  appWriteMs = 8_000,
  // How long a reply waits to be read on screen before it is kept as a notice.
  unseenReplyMs = UNSEEN_REPLY_MS,
  log = console.log,
} = {}) {
  const code = String(randomInt(0, 100_000_000)).padStart(8, '0');
  const codeUntil = trial ? Number.POSITIVE_INFINITY : Date.now() + CODE_MS;
  let tries = 0;
  let codeUsed = false;
  const devices = new Map(); // deviceId -> digest of its token
  const turns = new Map();
  const book = new Book();
  const seen = new Map(); // clientTurnId -> turnId
  let active = null;
  let last = null;
  // Why she takes no text right now, other than a turn of the phone's.
  let mood = null; // {state, until: ms}
  // Notifications: where each phone wants its signals, and what is kept for them.
  const pushTokens = new Map(); // deviceId -> FCM token
  const notices = []; // oldest first: {id, kind, at, text, turnId?, reason?, sub?, seen, n}
  let noticeN = 0;
  // A phone that has not said it can open apps does not see their notices.
  const visible = (device) => (x) =>
    (x.kind !== 'app' || fakeApps.canApps(device)) &&
    (x.kind !== 'send' || fakeApps.canSends(device));
  const unseen = (device) =>
    notices.filter((x) => !x.seen && visible(device)(x)).length;
  // A phone that has not said undo=1 gets the notice without its undo (older apps read a
  // notice's form strictly).
  // costStop likewise needs cost=1.
  // holds likewise needs hold=1.
  const shape = ({ n, undo, costStop, holds, ...notice }, device) => ({
    ...notice,
    ...(holds && fakeApps.canHold(device) ? { holds } : {}),
    ...(costStop && fakeApps.canCost(device) ? { costStop } : {}),
    ...(undo && fakeApps.canUndo(device) ? { undo } : {}),
    at: new Date(notice.at).toISOString(),
  });
  function addNotice(kind, text, more = {}) {
    const notice = {
      id: randomUUID(),
      kind,
      at: Date.now(),
      text,
      ...more,
      seen: false,
      n: ++noticeN,
    };
    notices.push(notice);
    // The data of the FCM message; the words are taken from here, never sent.
    const data = { v: '1', k: kind, id: notice.id };
    const to = [...pushTokens.keys()].filter((d) => visible(d)(notice)).length;
    if (to) log(`would send ${JSON.stringify(data)} to ${to} phone(s)`);
    else log(`notice ${notice.id} (${kind}): no phone to send it to`);
    return notice;
  }

  const fakeApps = createApps({
    HttpError,
    readJson,
    addNotice,
    log,
    writeMs: appWriteMs,
  });
  const fakeUndos = createUndos({ HttpError, readJson, addNotice, log });
  const fakeHolds = createHolds({ HttpError, readJson, addNotice, log });
  const fakeJobs = createJobs({
    HttpError,
    readJson,
    addNotice,
    log,
    canJobs: (device) => fakeApps.canJobs(device),
  });
  const fakeSelf = createSelf({
    HttpError,
    readJson,
    log,
    canSelf: (device) => fakeApps.canSelf(device),
  });
  const fakeRoom = createRoom({
    HttpError,
    log,
    enabled: room,
    canRoom: (device) => fakeApps.canRoom(device),
  });
  const fakeCost = createCost({
    HttpError,
    readJson,
    addNotice,
    log,
    tokyoDay,
  });
  const fakeSends = createSends({
    HttpError,
    readJson,
    addNotice,
    log,
    trust,
  });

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
    if (word === 'unpair') {
      devices.clear();
      fakeRoom.end('removed');
    }
    fakeRoom.forWord(text);
    if (sends) fakeSends.make(text);
    fakeUndos.noticeFor(text);
    fakeHolds.noticeFor(text);
    fakeJobs.noticeFor(text);
    fakeJobs.forWord(text);
    fakeSelf.forWord(text);
    if (cost) fakeCost.afterwards(text);
    if (notify && (word === 'remind' || word === 'talk'))
      setTimeout(
        () =>
          word === 'remind'
            ? addNotice('reminder', '15時から歯医者です。', { sub: 'late' })
            : addNotice('talk', 'お昼、ちゃんと食べましたか？', {
                sub: 'meal',
              }),
        (n ? Number(n) : 10) * 1000,
      );
  };
  // A reply the phone did not read on screen is kept for it.
  const keepIfUnseen = (turn) => {
    if (!notify || turn.shownDone || turn.noticed) return;
    turn.noticed = true;
    const hers = turn
      .after(0)
      .map((e) => e.text ?? '')
      .join('');
    const end = turn.events.at(-1);
    if (end?.reason === 'cancelled') return;
    const failed = end?.reason === 'failed';
    // She said nothing (or only a screen, which is not kept): nothing to tell.
    if (!failed && !hers) return;
    addNotice('reply', failed ? null : hers, {
      turnId: turn.id,
      reason: failed ? 'failed' : 'stop',
    });
  };

  // The phone the request is from, or null.
  const deviceOf = (header) => {
    if (typeof header !== 'string' || !header.startsWith('Bearer '))
      return null;
    const got = digest(header.slice(7));
    for (const [id, want] of devices) if (timingSafeEqual(want, got)) return id;
    return null;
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
    const device = deviceOf(req.headers.authorization);
    if (!device) throw new HttpError(401, 'unauthorized');

    // What the phone can, again after a restart of the PC (which keeps it in memory only).
    if (
      key === 'GET /v1/state' ||
      key === 'GET /v1/notices' ||
      key === 'GET /v1/holds' ||
      key === 'GET /v1/jobs' ||
      url.pathname.startsWith('/v1/threads') ||
      url.pathname === '/v1/self' ||
      url.pathname === '/v1/room/screen'
    )
      fakeApps.tell(device, parseCanHeader(req.headers['x-shino-can']));
    if (key === 'GET /v1/state')
      return [
        200,
        {
          ...(active
            ? { state: 'busy', activeTurnId: active.id }
            : moodNow()?.state === 'sleeping'
              ? { state: 'sleeping', until: new Date(mood.until).toISOString() }
              : { state: mood?.state ?? 'ready' }),
          pictures: true,
          ...(fakeSelf.doing(device) ? { doing: fakeSelf.doing(device) } : {}),
          // Not while starting, as the real one.
          ...(moodNow()?.state !== 'starting' && fakeRoom.state(device)
            ? { room: fakeRoom.state(device) }
            : {}),
          ...(notify ? { notices: unseen(device), push: 'on' } : {}),
          ...(apps ? { apps: { writing: fakeApps.writing() } } : {}),
          ...(sends && fakeApps.canSends(device)
            ? { sends: { waiting: fakeSends.waiting() } }
            : {}),
        },
      ];

    if (key === 'POST /v1/turns') {
      const body = await readJson(req, MAX_BODY + MAX_PICTURE);
      const { clientTurnId, text, picture, action, can, app } = body ?? {};
      if (
        typeof clientTurnId !== 'string' ||
        !CLIENT_TURN_ID.test(clientTurnId)
      )
        throw new HttpError(400, 'bad_request');
      // Sent again: the same turn, whatever she is doing now.
      const before = seen.get(clientTurnId);
      if (before) return [200, { turnId: before }];
      if (picture !== undefined && !/^\/9j\/[\w+/=]+$/.test(picture))
        throw new HttpError(400, 'bad_request');
      if (typeof text !== 'string' || (!text.trim() && !picture))
        throw new HttpError(400, 'bad_request');
      // A surface's button: with words, without a picture, and not too big.
      if (
        action !== undefined &&
        (picture !== undefined ||
          !text.trim() ||
          typeof action !== 'object' ||
          action === null ||
          typeof action.name !== 'string' ||
          !action.name ||
          typeof action.surfaceId !== 'string' ||
          typeof action.sourceComponentId !== 'string' ||
          typeof action.timestamp !== 'string' ||
          typeof action.context !== 'object' ||
          action.context === null ||
          JSON.stringify(action).length > MAX_ACTION)
      )
        throw new HttpError(400, 'bad_request');
      // What the phone can (an older PC drops it), and an app's words: one line, alone.
      if (can !== undefined && !readCan(can))
        throw new HttpError(400, 'bad_request');
      if (
        app !== undefined &&
        (!apps ||
          !readAppSend(app) ||
          picture !== undefined ||
          action !== undefined ||
          !appTextOk(text))
      )
        throw new HttpError(400, 'bad_request');
      if (can !== undefined) fakeApps.tell(device, readCan(can));
      if ((picture?.length ?? 0) > MAX_PICTURE)
        throw new HttpError(413, 'too_large');
      if ([...text].length > MAX_TEXT) throw new HttpError(413, 'too_large');
      // Busy: a phone that said jobs=1 is taken in and waits its place; any other is refused.
      const waits =
        fakeApps.canJobs(device) &&
        (moodNow()?.state ?? 'busy') === 'busy' &&
        (!!active || moodNow()?.state === 'busy');
      if (active && !waits) throw new HttpError(409, 'busy');
      if (moodNow() && !waits)
        throw new HttpError(REFUSED[mood.state], mood.state);
      const turn = new Turn(randomUUID());
      turns.set(turn.id, turn);
      seen.set(clientTurnId, turn.id);
      const earlier = last;
      const appSent = app && {
        ...app,
        name: fakeApps.app(app.id)?.name ?? '道具',
      };
      const appEvent =
        apps && !app && !action && !picture
          ? fakeApps.eventOf(text, turn.id)
          : null;
      // What she did that can be taken back (the events only for a phone that said undo=1).
      const undo =
        !app && !action && !picture
          ? fakeUndos.forTurn(text, fakeApps.canUndo(device))
          : null;
      // What she cannot do without the owner's yes (put in 承認待ち only for hold=1).
      const hold =
        !app && !action && !picture
          ? fakeHolds.forTurn(text, fakeApps.canHold(device))
          : null;
      // Its place in the line, until the PC is free (1 is the next).
      const place = async () => {
        if (!waits) return true;
        turn.push({ type: 'queued', position: 1 });
        while (!turn.cancelled && (active || moodNow()?.state === 'busy'))
          await sleep(200);
        if (turn.cancelled) {
          turn.push({ type: 'done', reason: 'cancelled' });
          return false;
        }
        turn.push({ type: 'started' });
        return true;
      };
      if (!waits) active = turn;
      void place().then((go) => {
        if (!go) return;
        active = turn;
        return play(turn, text, earlier, picture, action, {
          app: appSent,
          appEvent,
          undo,
          hold,
        }).finally(() => {
          if (active === turn) active = null;
          const hers = turn
            .after(0)
            .map((e) => e.text ?? '')
            .join('');
          if (/^forget/.test(text)) book.forgetTurn(earlier?.kept);
          else
            turn.kept = book.add(
              picture
                ? [SHOWN, text].filter(Boolean).join('\n')
                : appSent
                  ? `${appSent.name}から: ${text}`
                  : text,
              hers,
            );
          afterwards(text);
          setTimeout(() => keepIfUnseen(turn), unseenReplyMs).unref?.();
        });
      });
      last = turn;
      return [202, { turnId: turn.id }];
    }

    const q = url.searchParams;
    if (key === 'GET /v1/history') {
      const limit = Number(q.get('limit') ?? 50);
      const before = q.get('before') ?? undefined;
      const day = q.get('day') ?? undefined;
      if (
        !(limit >= 1 && limit <= 100) ||
        (before !== undefined && !/^\d{1,15}\.\d{1,15}$/.test(before)) ||
        (day !== undefined && !/^\d{4}-\d\d-\d\d$/.test(day))
      )
        throw new HttpError(400, 'bad_request');
      return [
        200,
        book.page(limit, before && Number(before.split('.')[1]), day),
      ];
    }
    if (key === 'GET /v1/days') return [200, { days: book.days() }];
    if (key === 'GET /v1/memories')
      return [
        200,
        {
          memories: book.facts.map((f) => ({
            ...f,
            at: new Date(Date.now() - DAY).toISOString(),
          })),
        },
      ];
    if (key === 'GET /v1/usage')
      return [
        200,
        {
          month: tokyoDay(Date.now()).slice(0, 7),
          app: { used: 312.4, limit: 1000 },
          credit: { used: 18.8, limit: 95 },
        },
      ];
    if (key === 'POST /v1/search') {
      const text = (await readJson(req))?.text;
      if (typeof text !== 'string' || !text.trim() || text.length > 100)
        throw new HttpError(400, 'bad_request');
      const fold = (s) => s.normalize('NFKC').toLowerCase();
      const lines = book
        .page(Number.POSITIVE_INFINITY)
        .lines.filter((l) => fold(l.text).includes(fold(text.trim())));
      return [200, { lines: lines.slice(0, 50) }];
    }
    if (notify) {
      const answer = await notices_(req, url, key, device);
      if (answer) return answer;
    }
    if (apps) {
      const answer = await fakeApps.route(req, url, key);
      if (answer) return answer;
    }
    {
      const answer = await fakeUndos.route(req, url, key);
      if (answer) return answer;
    }
    {
      const answer = await fakeHolds.route(req, url, key, device);
      if (answer) return answer;
    }
    {
      const answer = await fakeJobs.route(req, url, key, device);
      if (answer) return answer;
    }
    {
      const answer = await fakeSelf.route(req, url, key, device);
      if (answer) return answer;
    }
    if (
      fakeRoom.route(res, key, device, moodNow()?.state === 'starting') === true
    )
      return null;
    if (cost) {
      const answer = await fakeCost.route(req, url, key);
      if (answer) return answer;
    }
    if (sends) {
      const answer = await fakeSends.route(req, url, key);
      if (answer) return answer;
    }
    if (key === 'POST /v1/forget') {
      const { line, memory, notice } = (await readJson(req)) ?? {};
      const one = (v) => typeof v === 'string' && v !== '';
      if (notice !== undefined) {
        // Asleep or not, mid-turn or not.
        if (!notify || one(line) || one(memory) || !NOTICE_ID.test(notice))
          throw new HttpError(400, 'bad_request');
        const at = notices.findIndex((x) => x.id === notice);
        if (at < 0) throw new HttpError(404, 'unknown');
        notices.splice(at, 1);
        return [200, { done: true, lines: [], memories: 0 }];
      }
      if (one(line) === one(memory)) throw new HttpError(400, 'bad_request');
      if (active) throw new HttpError(409, 'busy');
      if (moodNow()) throw new HttpError(REFUSED[mood.state], mood.state);
      const gone = line ? book.forget(line) : book.forgetMemory(memory);
      if (!gone) throw new HttpError(404, 'unknown');
      return [200, gone];
    }

    const events = /^\/v1\/turns\/([^/]+)\/events$/.exec(url.pathname);
    if (events && req.method === 'GET') {
      const turn = turnOf(events[1]);
      const after = Number(url.searchParams.get('after') ?? 0) || 0;
      const shown = url.searchParams.get('shown') ?? '1';
      if (shown !== '0' && shown !== '1')
        throw new HttpError(400, 'bad_request');
      if (!turn.after(after).length && !turn.done) await turn.wait(holdMs);
      const list = turn.after(after);
      // Its end was read on screen: no notice for it. Read out of sight, there will be.
      if (turn.done && list.some((e) => e.type === 'done')) {
        if (shown === '1') turn.shownDone = true;
        else keepIfUnseen(turn);
      }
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

  // The notifications' routes. They answer while she sleeps or talks.
  async function notices_(req, url, key, device) {
    const q = url.searchParams;
    if (key === 'PUT /v1/push') {
      const body = (await readJson(req)) ?? {};
      if (
        Object.keys(body).some((k) => k !== 'service' && k !== 'token') ||
        body.service !== 'fcm' ||
        typeof body.token !== 'string' ||
        !FCM_TOKEN.test(body.token)
      )
        throw new HttpError(400, 'bad_request');
      pushTokens.set(device, body.token);
      return [200, { push: 'on' }];
    }
    if (key === 'DELETE /v1/push') {
      pushTokens.delete(device);
      return [200, {}];
    }
    if (key === 'POST /v1/push/test') {
      if (!pushTokens.has(device)) throw new HttpError(409, 'no_token');
      addNotice('test', '通知のテストです');
      return [200, { sent: 1 }];
    }
    if (key === 'GET /v1/notices') {
      const limit = Number(q.get('limit') ?? 50);
      const before = q.get('before') ?? undefined;
      if (
        !(Number.isInteger(limit) && limit >= 1 && limit <= 100) ||
        (before !== undefined && !CURSOR.test(before))
      )
        throw new HttpError(400, 'bad_request');
      const n = before
        ? Number(before.split('.')[1])
        : Number.POSITIVE_INFINITY;
      const older = notices
        .filter((x) => x.n < n && visible(device)(x))
        .reverse();
      const page = older.slice(0, limit);
      const last = page.at(-1);
      return [
        200,
        {
          notices: page.map((x) => shape(x, device)),
          before: older.length > limit && last ? `${last.at}.${last.n}` : null,
          unseen: unseen(device),
        },
      ];
    }
    if (key === 'POST /v1/notices/seen') {
      const ids = (await readJson(req))?.ids;
      if (
        !Array.isArray(ids) ||
        ids.length < 1 ||
        ids.length > 100 ||
        !ids.every((id) => typeof id === 'string' && NOTICE_ID.test(id))
      )
        throw new HttpError(400, 'bad_request');
      for (const x of notices) if (ids.includes(x.id)) x.seen = true;
      return [200, { unseen: unseen(device) }];
    }
    const take = /^\/v1\/notices\/([^/]+)\/take$/.exec(url.pathname);
    if (take && req.method === 'POST') {
      if (!NOTICE_ID.test(take[1])) throw new HttpError(400, 'bad_request');
      req.resume();
      const notice = notices.find((x) => x.id === take[1]);
      if (!notice) throw new HttpError(404, 'unknown');
      return [200, shape(notice, device)];
    }
    return null;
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
        log(
          `${req.method} ${url.pathname} ${res.headersSent ? 'streaming' : 'dropped'}`,
        );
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
  const notify = !process.argv.includes('--no-notify');
  const apps = !process.argv.includes('--no-apps');
  const sends = !process.argv.includes('--no-sends');
  const trust = !process.argv.includes('--no-trust');
  const cost = !process.argv.includes('--no-cost');
  const room = !process.argv.includes('--no-room');
  const { server, code } = createDoor({
    trial,
    notify,
    apps,
    sends,
    trust,
    cost,
    room,
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`fake door: http://127.0.0.1:${port}`);
    console.log(`pairing code (${trial ? 'trial' : '5 min, once'}): ${code}`);
  });
}
