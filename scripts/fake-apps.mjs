// The fake door's mini-apps (docs/connection.md, 「道具」): the tool box, its jobs, the saved
// values, the reminders a surface makes, and what each phone said it can (can, X-Shino-Can).
// Sample apps from scripts/fake-apps/. Kept in memory only, as the rest of the fake door.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const APP_ID = /^a_[0-9a-z]{8}$/;
const JOB_ID = /^[A-Za-z0-9_-]{1,64}$/;
const KEY = /^[A-Za-z0-9_.-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UI_ID = /^[A-Za-z0-9_-]{1,64}$/;
const NOT_ONE_LINE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: what it is for
  /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;
const OFFSET_TIME =
  /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,9})?)?(Z|[+-]\d\d:\d\d)$/;
export const PHONE_APP_DATA_MAX = 3_000;
export const PHONE_APP_SEND_TEXT_MAX = 200;
const VALUE_MAX = 16 * 1024;
const KEYS_MAX = 64;
const APP_MAX = 256 * 1024;
const PUT_MAX = 32 * 1024;
const REMIND_TEXT_MAX = 100;
const REMINDS_PER_DAY = 20;
const DAY = 86_400_000;
// How long the fake writer takes.
const WRITE_MS = 8_000;

const HERE = join(import.meta.dirname, 'fake-apps');
const sample = (file) => readFileSync(join(HERE, file), 'utf8');
const utf8 = (s) => Buffer.byteLength(s, 'utf8');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const iso = (ms) => new Date(ms).toISOString();
const newId = () =>
  `a_${Array.from({ length: 8 }, () => '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 36)]).join('')}`;
const summaryOf = (html) =>
  /<meta name="shino-summary" content="([^"]{0,80})"/.exec(html)?.[1] ?? '';

// A new app's page, from the fake writer: its name, and a counter kept in shino.kv.
const madePage = (name) => `<html lang="ja"><head><meta charset="utf-8">
<meta name="shino-summary" content="${name}（フェイクの書き手の作った見本）">
<style>body{margin:0;padding:16px;font:16px sans-serif;background:var(--shino-bg);color:var(--shino-fg)}
button{min-height:48px;padding:0 20px;font-size:18px;border-radius:24px;border:0;background:var(--shino-accent);color:var(--shino-bg)}</style>
</head><body><h2></h2><p id="n"></p><button id="b">ひとつ足す</button>
<script>shino.ready.then(function (info) {
  document.querySelector('h2').textContent = info.name + '（版 ' + info.version + '）';
  var n = shino.kv.get('n') || 0;
  var show = function () { document.getElementById('n').textContent = n + ' 回'; };
  document.getElementById('b').onclick = function () { n++; shino.kv.set('n', n); show(); };
  show();
});</script></body></html>`;

// "ui=shino-1;apps=1;sends=1" -> {ui, apps, sends}; null when it is not one.
export function parseCanHeader(v) {
  if (typeof v !== 'string' || v.length > 100) return null;
  const can = {};
  for (const part of v.split(';')) {
    const [k, val] = part.trim().split('=');
    if (k === 'ui' && (val === 'basic' || val === 'shino-1')) can.ui = val;
    else if (k === 'apps' && val === '1') can.apps = 1;
    else if (k === 'sends' && val === '1') can.sends = 1;
    else if (k === 'trust' && val === '1') can.trust = 1;
    else if (k === 'approve' && val === '1') can.approve = 1;
    else if (k === 'undo' && val === '1') can.undo = 1;
    else if (k === 'cost' && val === '1') can.cost = 1;
    else if (k === 'hold' && val === '1') can.hold = 1;
    else if (k === 'jobs' && val === '1') can.jobs = 1;
    else if (k === 'self' && val === '1') can.self = 1;
    else if (k === 'room' && val === '1') can.room = 1;
    else if (part.trim()) return null;
  }
  return can;
}

// The turn's can: null when it is not one.
export function readCan(v) {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  for (const k of Object.keys(v))
    if (
      k !== 'ui' &&
      k !== 'apps' &&
      k !== 'sends' &&
      k !== 'trust' &&
      k !== 'approve' &&
      k !== 'undo' &&
      k !== 'cost' &&
      k !== 'hold' &&
      k !== 'jobs' &&
      k !== 'self' &&
      k !== 'room'
    )
      return null;
  if (v.ui !== undefined && v.ui !== 'basic' && v.ui !== 'shino-1') return null;
  if (v.apps !== undefined && v.apps !== 1) return null;
  if (v.sends !== undefined && v.sends !== 1) return null;
  if (v.trust !== undefined && v.trust !== 1) return null;
  if (v.approve !== undefined && v.approve !== 1) return null;
  if (v.undo !== undefined && v.undo !== 1) return null;
  if (v.cost !== undefined && v.cost !== 1) return null;
  if (v.hold !== undefined && v.hold !== 1) return null;
  if (v.jobs !== undefined && v.jobs !== 1) return null;
  if (v.self !== undefined && v.self !== 1) return null;
  if (v.room !== undefined && v.room !== 1) return null;
  return { ...v };
}

// A turn's app: null when it is not one.
export function readAppSend(v) {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  for (const k of Object.keys(v))
    if (!['id', 'version', 'data'].includes(k)) return null;
  if (typeof v.id !== 'string' || !APP_ID.test(v.id)) return null;
  if (!Number.isInteger(v.version) || v.version < 1) return null;
  if (JSON.stringify(v.data ?? null).length > PHONE_APP_DATA_MAX) return null;
  return v;
}
// An app's words: one line, 1 to 200 characters.
export const appTextOk = (text) =>
  typeof text === 'string' &&
  text.trim() !== '' &&
  text.length <= PHONE_APP_SEND_TEXT_MAX &&
  !NOT_ONE_LINE.test(text);

export function createApps({
  HttpError,
  readJson,
  addNotice,
  log,
  writeMs = WRITE_MS,
  now = Date.now,
}) {
  const start = now();
  const apps = new Map();
  const put = (id, name, versions, kv = {}, opened = null) =>
    apps.set(id, {
      id,
      name,
      versions, // oldest first: [{version, html}], the current last
      previous: null,
      at: start - 3 * 3_600_000,
      opened,
      kv,
    });
  put(
    'a_k3f9x2m1',
    '家計簿',
    [
      {
        version: 2,
        html: sample('kakeibo.html').replace(
          '出費を入れて',
          '（前の版）出費を入れて',
        ),
      },
      { version: 3, html: sample('kakeibo.html') },
    ],
    { items: [{ what: 'お茶', yen: 150 }] },
    start - 3_600_000,
  );
  put('a_0q8w7e6r', '漢字クイズ', [{ version: 1, html: sample('kanji.html') }]);

  // Deleted from the tool box: 7 days in the trash (docs/connection.md, 「道具箱のごみ箱」).
  const trash = new Map(); // id -> {app, trashed}
  const TRASH_MS = 7 * DAY;
  const inTrash = () =>
    [...trash.values()].filter((t) => now() - t.trashed < TRASH_MS);

  const jobs = new Map();
  let lastJob = null;
  // What each phone said it can, in memory only (as the PC).
  const cans = new Map();
  const reminders = new Map(); // requestId -> {at}
  const remindTimes = []; // when each was made
  // Surfaces a reminder may come from (those the fake door drew).
  const surfaces = new Set(['remind_1', 'count']);

  const current = (a) => a.versions.at(-1);
  const kvBytes = (kv) =>
    Object.entries(kv).reduce(
      (n, [k, v]) => n + k.length + utf8(JSON.stringify(v)),
      0,
    );
  const info = (a) => ({
    id: a.id,
    name: a.name,
    summary: summaryOf(current(a).html),
    version: current(a).version,
    previous: a.versions.length > 1 ? a.versions.at(-2).version : null,
    at: iso(a.at),
    opened: a.opened === null ? null : iso(a.opened),
    bytes: utf8(current(a).html),
    kvBytes: kvBytes(a.kv),
  });
  const shapeJob = (j) => ({
    job: j.job,
    op: j.op,
    name: j.name,
    id: j.id,
    state: j.state,
    ...(j.why ? { why: j.why } : {}),
    at: iso(j.at),
    turnId: j.turnId,
  });
  const appOf = (id) => {
    const a = APP_ID.test(id) ? apps.get(id) : undefined;
    if (!a) throw new HttpError(404, 'unknown');
    return a;
  };

  // A job of the writer's: done after WRITE_MS, or failed (why), unless cancelled.
  function startJob(op, name, turnId, { id = null, why = null } = {}) {
    if ([...jobs.values()].some((j) => j.state === 'writing')) return null;
    const job = {
      job: `j_${randomUUID().slice(0, 12)}`,
      op,
      name,
      id,
      state: 'writing',
      at: now(),
      turnId,
    };
    jobs.set(job.job, job);
    lastJob = job;
    job.timer = setTimeout(() => {
      if (job.state !== 'writing') return;
      job.at = now();
      if (why) {
        job.state = 'failed';
        job.why = why;
        addNotice(
          'app',
          `「${name}」を${op === 'revise' ? '直せませんでした' : '作れませんでした'}`,
          { appId: id, job: job.job },
        );
        return;
      }
      if (op === 'revise' && apps.has(id)) {
        const a = apps.get(id);
        a.versions = [
          current(a),
          { version: current(a).version + 1, html: madePage(name) },
        ];
      } else {
        job.id = newId();
        put(job.id, name, [{ version: 1, html: madePage(name) }]);
      }
      job.state = 'done';
      addNotice(
        'app',
        `「${name}」${op === 'revise' ? 'を直しました' : 'ができました'}`,
        { appId: job.id, job: job.job },
      );
    }, writeMs);
    job.timer.unref?.();
    return job;
  }

  // The app event of a turn's word (fake-door.mjs, play): null when there is none.
  //   app 名前       a new app, made in a few seconds
  //   appfail 名前   one that cannot be made
  //   appfix         家計簿 mended
  //   appopen        家計簿 to open
  function eventOf(text, turnId) {
    const m = /^(app|appfail|appfix|appopen)(?:\s+(.+))?$/.exec(text.trim());
    if (!m) return null;
    const [, word, rest = ''] = m;
    if (word === 'appopen')
      return { type: 'app', op: 'open', name: '家計簿', id: 'a_k3f9x2m1' };
    const name =
      word === 'appfix' ? '家計簿' : rest.trim().slice(0, 20) || 'カウンター';
    const job = startJob(word === 'appfix' ? 'revise' : 'new', name, turnId, {
      id: word === 'appfix' ? 'a_k3f9x2m1' : null,
      why: word === 'appfail' ? 'script' : null,
    });
    // One at a time: her words say so, and there is no card.
    if (!job)
      return {
        words: '今はほかの道具を作っています。できたらまた言ってください。',
      };
    return {
      type: 'app',
      op: job.op,
      name,
      job: job.job,
      ...(job.op === 'revise' ? { id: job.id } : {}),
    };
  }

  // A phone's can, from a turn or a header.
  const tell = (device, can) => {
    if (can) cans.set(device, can);
  };
  const canApps = (device) => cans.get(device)?.apps === 1;
  const canUndo = (device) => cans.get(device)?.undo === 1;
  const canCost = (device) => cans.get(device)?.cost === 1;
  const canHold = (device) => cans.get(device)?.hold === 1;
  const canJobs = (device) => cans.get(device)?.jobs === 1;
  const canSelf = (device) => cans.get(device)?.self === 1;
  const canRoom = (device) => cans.get(device)?.room === 1;
  // The 0.5.0 confirm screen (sends=1) or the trust screen (trust=1) can show a send.
  const canSends = (device) =>
    cans.get(device)?.sends === 1 || cans.get(device)?.trust === 1;

  async function route(req, url, key) {
    if (key === 'POST /v1/reminders') return remind(req);
    if (!url.pathname.startsWith('/v1/apps')) return null;
    if (key === 'GET /v1/apps')
      return [
        200,
        {
          apps: [...apps.values()]
            .sort((x, y) => (y.opened ?? y.at) - (x.opened ?? x.at))
            .map(info),
          job:
            lastJob && (lastJob.state === 'writing' || now() - lastJob.at < DAY)
              ? shapeJob(lastJob)
              : null,
        },
      ];
    const job = /^\/v1\/apps\/jobs\/([^/]+)(\/cancel)?$/.exec(url.pathname);
    if (job) {
      const j = JOB_ID.test(job[1]) ? jobs.get(job[1]) : undefined;
      if (job[2] && req.method === 'POST') {
        req.resume();
        if (j?.state === 'writing') {
          j.state = 'failed';
          j.why = 'cancelled';
          j.at = now();
          clearTimeout(j.timer);
        }
        return [200, {}];
      }
      if (!job[2] && req.method === 'GET') {
        if (!j) throw new HttpError(404, 'unknown');
        return [200, shapeJob(j)];
      }
      return null;
    }
    if (key === 'GET /v1/apps/trash')
      return [
        200,
        {
          apps: inTrash()
            .sort((x, y) => y.trashed - x.trashed)
            .map((t) => ({
              id: t.app.id,
              name: t.app.name,
              version: current(t.app).version,
              trashed: iso(t.trashed),
              expires: iso(t.trashed + TRASH_MS),
            })),
        },
      ];
    if (key === 'POST /v1/apps/trash/restore') {
      const body = await readJson(req);
      const ids = body?.ids;
      const all = body?.all;
      if (
        Object.keys(body ?? {}).length !== 1 ||
        !(
          (all === true && ids === undefined) ||
          (all === undefined &&
            Array.isArray(ids) &&
            ids.length >= 1 &&
            ids.length <= 500 &&
            ids.every((id) => typeof id === 'string' && APP_ID.test(id)))
        )
      )
        throw new HttpError(400, 'bad_request');
      const here = new Map(inTrash().map((t) => [t.app.id, t]));
      const want = all === true ? [...here.keys()] : ids;
      const restored = [];
      const missing = [];
      for (const id of want) {
        const t = here.get(id);
        if (!t) missing.push(id);
        else {
          apps.set(id, t.app);
          trash.delete(id);
          restored.push({ id, name: t.app.name });
        }
      }
      return [200, { restored, missing }];
    }
    const one = /^\/v1\/apps\/([^/]+)(\/kv|\/previous)?$/.exec(url.pathname);
    if (!one) return null;
    const a = appOf(one[1]);
    if (!one[2] && req.method === 'GET') {
      const v = url.searchParams.get('v');
      const page =
        v === null
          ? current(a)
          : a.versions.find((x) => String(x.version) === v);
      if (!page) throw new HttpError(404, 'unknown');
      a.opened = now();
      return [
        200,
        {
          id: a.id,
          name: a.name,
          version: page.version,
          html: page.html,
          sha256: sha256(page.html),
        },
      ];
    }
    if (!one[2] && req.method === 'DELETE') {
      apps.delete(a.id);
      trash.set(a.id, { app: a, trashed: now() });
      return [200, {}];
    }
    if (one[2] === '/previous' && req.method === 'POST') {
      req.resume();
      if (a.versions.length < 2) throw new HttpError(409, 'no_previous');
      a.versions = [a.versions[1], a.versions[0]];
      return [200, info(a)];
    }
    if (one[2] === '/kv' && req.method === 'GET')
      return [200, { kv: a.kv, bytes: kvBytes(a.kv) }];
    if (one[2] === '/kv' && req.method === 'PUT') {
      const body = await readJson(req, PUT_MAX);
      const set = body?.set;
      if (
        Object.keys(body ?? {}).some((k) => k !== 'set') ||
        typeof set !== 'object' ||
        set === null ||
        Array.isArray(set) ||
        !Object.keys(set).every((k) => KEY.test(k))
      )
        throw new HttpError(400, 'bad_request');
      const next = { ...a.kv };
      for (const [k, v] of Object.entries(set)) {
        if (v === null) delete next[k];
        else if (utf8(JSON.stringify(v)) > VALUE_MAX)
          throw new HttpError(413, 'too_large');
        else next[k] = v;
      }
      if (Object.keys(next).length > KEYS_MAX || kvBytes(next) > APP_MAX)
        throw new HttpError(413, 'too_large');
      a.kv = next;
      return [200, { bytes: kvBytes(next) }];
    }
    return null;
  }

  async function remind(req) {
    const body = await readJson(req);
    const { requestId, text, at, from } = body ?? {};
    const keys = Object.keys(body ?? {});
    if (
      keys.some((k) => !['requestId', 'text', 'at', 'from'].includes(k)) ||
      typeof requestId !== 'string' ||
      !UUID.test(requestId) ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.trim().length > REMIND_TEXT_MAX ||
      NOT_ONE_LINE.test(text) ||
      typeof at !== 'string' ||
      !OFFSET_TIME.test(at) ||
      Number.isNaN(Date.parse(at)) ||
      typeof from !== 'object' ||
      from === null ||
      Object.keys(from).some((k) => k !== 'surface') ||
      typeof from.surface !== 'string' ||
      !UI_ID.test(from.surface) ||
      !surfaces.has(from.surface)
    )
      throw new HttpError(400, 'bad_request');
    // The same request again: the same answer.
    const before = reminders.get(requestId);
    if (before) return [201, before];
    const when = Date.parse(at);
    if (when <= now()) throw new HttpError(409, 'past');
    while (remindTimes.length && now() - remindTimes[0] >= DAY)
      remindTimes.shift();
    if (remindTimes.length >= REMINDS_PER_DAY)
      throw new HttpError(429, 'limit');
    remindTimes.push(now());
    const answer = { at: iso(when) };
    reminders.set(requestId, answer);
    log(`reminder at ${answer.at}`);
    // Soon enough to try: kept for the phone then.
    if (when - now() <= 10 * 60_000)
      setTimeout(
        () => addNotice('reminder', text.trim(), { sub: 'late' }),
        when - now(),
      ).unref?.();
    return [201, answer];
  }

  return {
    route,
    eventOf,
    tell,
    canApps,
    canUndo,
    canCost,
    canHold,
    canJobs,
    canSelf,
    canRoom,
    canSends,
    surfaces,
    writing: () => [...jobs.values()].some((j) => j.state === 'writing'),
    // For the check: an app's page as it is now.
    app: (id) => apps.get(id),
  };
}
