// The fake door's 承認待ち (docs/connection.md, 「承認待ち」; the PC's 20-phone.md §11): what
// she cannot do without the owner's yes waits here. Kept in memory only. Nothing is really
// run: 「承認」 only marks the record done.
//
//   hold         two reminders to forget (one kind: 「2 件をすべて承認」), and a room to start
//   holdone      one call that changes a shared event
//   holdfail     the yes gives 502 once (the PC cannot reach its keeper), then works
//   holdrefuse   the yes gives 409 (the room's month is used up), every time
//   holdchange   what the PC holds changes before the yes: the first one gives 412, and the
//                list has the new words (and their hash)
//   holdshort    ends in 5 seconds: after it, 410
//   holdnotice   a turn nobody watched: a notice with the holds in it
// Only for a phone that said hold=1 (a turn's can, or X-Shino-Can on /v1/holds, /v1/state and
// /v1/notices); any other is told what the PC says to an old app and nothing is held.
// The answer (POST /v1/holds/{id}, POST /v1/holds/batch) needs X-Shino-Surface: confirm.
import { createHash, randomUUID } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const CURSOR = /^\d{1,15}\.\d{1,6}$/;
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const hashOf = ({ kind, title, lines }) =>
  createHash('sha256')
    .update(JSON.stringify({ kind, title, lines }), 'utf8')
    .digest('hex');

const DONE = (what) => `承認して実行しました: ${what}`;
const DECLINED = 'やめました。何も実行していません。';
const GONE = '承認待ちはもうありません（期限切れ、または対象がありません）';
const BAD_HASH = '確かめた内容と違います。';
const REFUSED = '今は動かせません（作業部屋の今月の上限です）';
const FAILED = '今は実行できませんでした（あとでもう一度）';
export const OLD_APP =
  'この操作は、スマホの承認待ちの画面が要る。スマホのアプリの更新が要る。';

const FORGET = (what) => ({
  kind: 'reminder_forget',
  title: 'リマインドを消します',
  lines: [what],
  ran: 'リマインドを消しました',
});

const WORDS = {
  hold: {
    items: [
      FORGET('「歯医者」を消します（戻せません）'),
      FORGET('「燃えるごみ」を消します（戻せません）'),
      {
        kind: 'room_start',
        title: '作業部屋を始めます',
        lines: ['「家計簿の整理」を作業部屋で始めます'],
        ran: '作業部屋を始めました',
      },
    ],
  },
  holdone: {
    items: [
      {
        kind: 'calendar_event',
        title: '予定を変えます',
        lines: ['「打ち合わせ」を 12/22 10:00 から 11:00 に', '参加者: 2 人'],
        ran: '予定を変えました',
      },
    ],
  },
  holdfail: { items: [FORGET('「歯医者」を消します（戻せません）')], fail: 1 },
  holdrefuse: {
    items: [FORGET('「燃えるごみ」を消します（戻せません）')],
    refuse: true,
  },
  holdchange: {
    items: [FORGET('「歯医者」を消します（戻せません）')],
    change: true,
  },
  holdshort: {
    items: [FORGET('「歯医者」を消します（戻せません）')],
    ttl: 5000,
  },
  holdnotice: {
    items: [FORGET('「燃えるごみ」を消します（戻せません）')],
  },
};

export function createHolds({ HttpError, readJson, addNotice, log }) {
  const records = []; // oldest first
  let n = 0;

  const offerOf = (r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    lines: r.lines,
    hash: r.hash,
    expires: iso(r.expires),
  });

  function make(word, now = Date.now()) {
    const w = WORDS[word];
    if (!w) return [];
    return w.items.map((item) => {
      const r = {
        id: randomUUID(),
        n: ++n,
        kind: item.kind,
        title: item.title,
        lines: [...item.lines],
        ran: item.ran,
        hash: hashOf(item),
        expires: now + (w.ttl ?? 24 * HOUR),
        at: now,
        // The first answer: [status, body]. A refusal or a failure is not one.
        answered: null,
        fail: w.fail ?? 0,
        refuse: w.refuse === true,
        change: w.change === true,
      };
      records.push(r);
      log(`hold ${r.id} (${word}: ${r.kind})`);
      return r;
    });
  }

  // A turn's holds for her word. Said hold=1: they are put in 承認待ち, and she says so; if
  // not, the PC refuses as it does to an old app.
  function forTurn(text, hold) {
    const word = /^([a-z]+)/.exec(text.trim())?.[1] ?? '';
    if (!WORDS[word] || word === 'holdnotice') return null;
    if (!hold) return { says: OLD_APP, events: [] };
    const made = make(word);
    return {
      says:
        made.length > 1
          ? `スマホの承認待ちに${made.length}件置きました。`
          : 'スマホの承認待ちに置きました。',
      events: made.map(offerOf),
    };
  }

  // A turn nobody watched: the notice, with the holds in it (for a phone that said hold=1).
  function noticeFor(text) {
    if (!/^holdnotice\b/.test(text.trim())) return;
    const made = make('holdnotice');
    if (!made.length) return;
    setTimeout(
      () =>
        addNotice('reminder', `承認待ちが ${made.length} 件あります。`, {
          sub: 'late',
          holds: made.map(offerOf),
        }),
      1000,
    ).unref?.();
  }

  const live = (r, now = Date.now()) => r.expires > now;

  // One answer, as §11.4 orders it. [status, body].
  function answer(id, yes, hash, now = Date.now()) {
    const r = records.find((x) => x.id === id);
    if (!r || !live(r, now)) return [410, { error: 'gone', line: GONE }];
    // What the PC holds is not what was shown: it changes under the first yes.
    if (r.change && yes) {
      r.change = false;
      r.lines = ['1件だけ消します（戻せません）'];
      r.title = 'リマインドを消します（内容が変わりました）';
      r.hash = hashOf(r);
    }
    if (hash !== r.hash) return [412, { error: 'hash', line: BAD_HASH }];
    // The first answer is the only one (a no after a yes, a yes after a no, the same).
    if (r.answered) return r.answered;
    if (!yes) {
      r.answered = [200, { status: 'declined', line: DECLINED }];
      log(`hold drop ${r.id}`);
      return r.answered;
    }
    if (r.refuse) return [409, { error: 'refused', line: REFUSED }];
    if (r.fail > 0) {
      r.fail--;
      return [502, { error: 'failed', line: FAILED }];
    }
    r.answered = [200, { status: 'done', line: DONE(r.ran) }];
    log(`hold run ${r.id}`);
    return r.answered;
  }

  const STATUS = {
    200: null,
    410: 'gone',
    412: 'hash',
    409: 'refused',
    502: 'failed',
  };

  const surfaceOk = (req) => req.headers['x-shino-surface'] === 'confirm';
  const only = (o, keys) =>
    typeof o === 'object' &&
    o !== null &&
    !Array.isArray(o) &&
    Object.keys(o).every((k) => keys.includes(k));

  async function route(req, url, key, device) {
    if (key === 'GET /v1/holds') {
      const q = url.searchParams;
      const limit = Number(q.get('limit') ?? 50);
      const before = q.get('before') ?? undefined;
      if (
        !(Number.isInteger(limit) && limit >= 1 && limit <= 100) ||
        (before !== undefined && !CURSOR.test(before))
      )
        throw new HttpError(400, 'bad_request');
      const at = before
        ? Number(before.split('.')[1])
        : Number.POSITIVE_INFINITY;
      const older = records
        .filter((r) => r.n < at && live(r) && !r.answered)
        .reverse();
      const page = older.slice(0, limit);
      const last = page.at(-1);
      return [
        200,
        {
          holds: page.map((r) => ({ ...offerOf(r), at: iso(r.at) })),
          before: older.length > limit && last ? `${last.at}.${last.n}` : null,
        },
      ];
    }
    if (key === 'POST /v1/holds/batch') {
      const body = await readJson(req);
      if (
        !surfaceOk(req) ||
        !only(body, ['answer', 'items']) ||
        (body.answer !== 'yes' && body.answer !== 'no') ||
        !Array.isArray(body.items) ||
        body.items.length < 1 ||
        body.items.length > 100 ||
        !body.items.every(
          (i) =>
            only(i, ['id', 'hash']) &&
            typeof i.id === 'string' &&
            UUID.test(i.id) &&
            typeof i.hash === 'string' &&
            HASH.test(i.hash),
        )
      )
        throw new HttpError(400, 'bad_request');
      return [
        200,
        {
          results: body.items.map((i) => {
            const [status, out] = answer(i.id, body.answer === 'yes', i.hash);
            return {
              id: i.id,
              status: status === 200 ? out.status : STATUS[status],
              line: out.line,
            };
          }),
        },
      ];
    }
    const one = /^\/v1\/holds\/([^/]+)$/.exec(url.pathname);
    if (!one || req.method !== 'POST') return null;
    if (!UUID.test(one[1])) throw new HttpError(404, 'no_route');
    const body = await readJson(req);
    if (
      !surfaceOk(req) ||
      !only(body, ['answer', 'hash']) ||
      (body.answer !== 'yes' && body.answer !== 'no') ||
      typeof body.hash !== 'string' ||
      !HASH.test(body.hash)
    )
      throw new HttpError(400, 'bad_request');
    void device;
    return answer(one[1], body.answer === 'yes', body.hash);
  }

  return { route, forTurn, noticeFor, offerOf, make, records };
}
