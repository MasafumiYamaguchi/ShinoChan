// The fake door's undo records (docs/connection.md, 「取り消し」; the PC's 20-phone.md §9):
// what she did without asking, that the phone can take back. Kept in memory only. Nothing is
// really undone: 「取り消す」 only marks the record done.
//
//   undo         a reminder was made: its record (no end) comes as an undo event after her words
//   undoback     two reminders were deleted: 「戻す」, 7 days
//   undofail     the press gives 502 once (the PC cannot reach its keeper), then works
//   undogone     the press gives 409 (what it would undo is not there any more)
//   undonotice   a turn nobody watched: a notice with the record in its undo
// The press (POST /v1/undos/{id}) needs X-Shino-Surface: confirm and the body {}.
import { randomUUID } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CURSOR = /^\d{1,15}\.\d{1,6}$/;
const DAY = 86_400_000;
// A done record is kept for a day (the PC's).
const DONE_KEEP_MS = DAY;
const iso = (ms) => new Date(ms).toISOString();

const WORDS = {
  undo: {
    label: 'リマインドの登録を取り消す',
    line: '取り消しました: 時刻の頼みの登録',
    ttl: null,
    says: '登録しました。',
  },
  undoback: {
    label: 'リマインド2件を戻す',
    line: '戻しました: リマインド2件',
    ttl: 7 * DAY,
    says: '2件、消しました。',
  },
  undofail: {
    label: 'ファイルの上書きを戻す',
    line: '戻しました: メモ.txt',
    ttl: 30 * DAY,
    says: '上書きしました。',
    fail: 1,
  },
  undogone: {
    label: '道具を消したのを戻す',
    line: '戻しました: 道具',
    ttl: 7 * DAY,
    says: '消しました。',
    gone: true,
  },
  undonotice: {
    label: 'メールの見張りの登録を取り消す',
    line: '取り消しました: メールの見張り',
    ttl: null,
    says: '朝のメールを見張っておきました。',
  },
};

export function createUndos({ HttpError, readJson, addNotice, log }) {
  const records = []; // oldest first
  let n = 0;

  const offerOf = (r) => ({
    id: r.id,
    label: r.label,
    expires: r.expires === null ? null : iso(r.expires),
  });
  const live = (r, now = Date.now()) =>
    !(r.expires !== null && r.expires <= now) &&
    !(r.doneAt !== null && now - r.doneAt >= DONE_KEEP_MS);

  function make(word, now = Date.now()) {
    const w = WORDS[word];
    if (!w) return null;
    const r = {
      id: randomUUID(),
      n: ++n,
      label: w.label,
      line: w.line,
      expires: w.ttl === null ? null : now + w.ttl,
      at: now,
      doneAt: null,
      fail: w.fail ?? 0,
      gone: w.gone === true,
      says: w.says,
    };
    records.push(r);
    log(`undo record ${r.id} (${word})`);
    return r;
  }

  // The turn's undo for her word: records made, and what she says. canUndo: the phone said
  // undo=1, so the events are sent (without it the PC shows its own cancel card).
  function forTurn(text, canUndo) {
    const word = /^([a-z]+)/.exec(text.trim())?.[1] ?? '';
    if (!WORDS[word] || word === 'undonotice') return null;
    const r = make(word);
    return r && { says: r.says, events: canUndo ? [offerOf(r)] : [] };
  }

  // A turn nobody watched: the notice, with the record in it.
  function noticeFor(text) {
    if (!/^undonotice\b/.test(text.trim())) return;
    const r = make('undonotice');
    if (!r) return;
    setTimeout(
      () => addNotice('reminder', r.says, { sub: 'late', undo: [offerOf(r)] }),
      1000,
    ).unref?.();
  }

  const cursorOf = (r) => `${r.at}.${r.n}`;

  async function route(req, url, key) {
    if (key === 'GET /v1/undos') {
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
      const older = records.filter((r) => r.n < at && live(r)).reverse();
      const page = older.slice(0, limit);
      const last = page.at(-1);
      return [
        200,
        {
          undos: page.map((r) => ({ ...offerOf(r), at: iso(r.at) })),
          before: older.length > limit && last ? `${last.at}.${last.n}` : null,
        },
      ];
    }
    const press = /^\/v1\/undos\/([^/]+)$/.exec(url.pathname);
    if (!press || req.method !== 'POST') return null;
    if (!UUID.test(press[1])) throw new HttpError(404, 'no_route');
    const body = await readJson(req);
    if (
      req.headers['x-shino-surface'] !== 'confirm' ||
      typeof body !== 'object' ||
      body === null ||
      Array.isArray(body) ||
      Object.keys(body).length
    )
      throw new HttpError(400, 'bad_request');
    const r = records.find((x) => x.id === press[1]);
    if (!r || !live(r)) throw new HttpError(404, 'unknown');
    // The same press again: the same answer, and nothing done twice.
    if (r.doneAt !== null)
      return r.gone
        ? [409, { error: 'gone', line: GONE }]
        : [200, { status: 'done', line: r.line }];
    if (r.fail > 0) {
      r.fail--;
      return [502, { error: 'failed', line: FAILED }];
    }
    r.doneAt = Date.now();
    log(`undo done ${r.id}`);
    return r.gone
      ? [409, { error: 'gone', line: GONE }]
      : [200, { status: 'done', line: r.line }];
  }

  return { route, forTurn, noticeFor, offerOf, make, records };
}

const GONE = 'もう取り消せません（済んだか、もうありません）';
const FAILED = '今は取り消せませんでした（あとでもう一度）';
