// The fake door's errands (docs/connection.md, 「用事」): a few she keeps, one of them on.
// Kept in memory only; nothing is really done.
//
//   self        the errands: one she is on, two to come, one stopped, two finished, one dropped
//   selfmonth, selfday    the same, with the month's / the day's limit reached
// Only for a phone that said self=1: any other is told 404 no_route and has no `doing`.

const MONTH_USD = 30;
const iso = (ms) => new Date(ms).toISOString();

export function createSelf({ HttpError, readJson, log, canSelf }) {
  let threads = [];
  const self = { enabled: true, limitUsd: MONTH_USD };

  const make = (id, title, more = {}) => ({
    id,
    title,
    state: 'open',
    doing: false,
    stopped: false,
    updatedAt: Date.now(),
    unread: false,
    want: '',
    from: [],
    log: [],
    results: [],
    ...more,
  });
  const entry = (at, label, summary = '', outcome = 'ok') => ({
    at: iso(at),
    label,
    summary,
    outcome,
  });
  function seed() {
    const now = Date.now();
    const min = 60_000;
    const day = 24 * 60 * min;
    threads = [
      make('th_stars', '冬の星の見ごろ', {
        doing: true,
        since: now - 6 * min,
        from: [
          {
            at: iso(now - 20 * min),
            text: 'そういえば最近、星がきれいだよね',
          },
        ],
        log: [
          entry(now - 6 * min, '用事を開始', '', 'started'),
          entry(now - 5 * min, '検索', '12月 夜空 見やすい星'),
          entry(now - 4 * min, '検索', 'ふたご座流星群 観察 時間'),
        ],
      }),
      make('th_home', '年末の帰省の行き方', { nextAt: now + 60 * min }),
      make('th_air', '加湿器の手入れ', { state: 'waiting' }),
      make('th_desk', '机の上の片付け', { stopped: true }),
      make('th_curry', 'カレーの隠し味くらべ', {
        state: 'done',
        updatedAt: now - day,
        unread: true,
        from: [{ at: iso(now - day), text: 'カレーの隠し味って何がいい？' }],
        log: [
          entry(now - day - 3 * min, '用事を開始', '', 'started'),
          entry(
            now - day - 2 * min,
            '検索',
            '天気 週間（タイムアウト）',
            'error',
          ),
          entry(now - day - min, 'ファイルに書き込み', '隠し味.md'),
          entry(now - day, '完了'),
        ],
        results: [
          {
            title: '隠し味くらべ',
            kind: 'text',
            text: 'コクなら味噌、香りならコーヒーです。\nどちらも小さじ 1 からがおすすめです。',
          },
          { title: '隠し味.md', kind: 'file', ref: 'files/1' },
        ],
      }),
      make('th_book', '読みかけの本の続き', {
        state: 'done',
        updatedAt: now - 2 * day,
        results: [{ title: '続きのメモ', kind: 'draft', text: '3 章から。' }],
      }),
      make('th_old', '消した用事', { state: 'dropped' }),
    ];
    log('errands');
  }

  function forWord(text) {
    const word = /^([a-z]+)/.exec(text.trim())?.[1] ?? '';
    if (!['self', 'selfmonth', 'selfday'].includes(word)) return;
    seed();
    delete self.paused;
    self.enabled = true;
    if (word === 'selfmonth') self.paused = 'month';
    if (word === 'selfday') self.paused = 'day';
  }

  const rowOf = (t) => ({
    id: t.id,
    title: t.title,
    state: t.state,
    doing: t.doing,
    stopped: t.stopped,
    ...(t.nextAt ? { nextAt: iso(t.nextAt) } : {}),
    ...(t.waitFor ? { waitFor: t.waitFor } : {}),
    updatedAt: iso(t.updatedAt),
    results: t.results.length,
    unread: t.unread,
  });
  const detailOf = (t) => ({
    ...rowOf(t),
    want: t.want,
    from: t.from,
    log: t.log,
    results: t.results,
  });

  // What she is on, for GET /v1/state.
  function doing(device) {
    const t = canSelf(device) && threads.find((x) => x.doing);
    return t ? { id: t.id, title: t.title, since: iso(t.since) } : null;
  }

  function press(t, body) {
    const { action, text } = body ?? {};
    if (action === 'reply') {
      if (typeof text !== 'string' || !text.trim() || text.length > 2000)
        throw new HttpError(400, 'bad_request');
      if (t.state === 'dropped') return false;
      t.from.push({ at: iso(Date.now()), text });
      if (t.state === 'waiting') t.state = 'open';
      return true;
    }
    if (action === 'stop') {
      if (t.state === 'done' || t.state === 'dropped') return false;
      t.stopped = true;
      t.doing = false;
    } else if (action === 'resume') {
      if (!t.stopped && t.state !== 'done') return false;
      t.stopped = false;
      t.state = 'open';
    } else if (action === 'drop') {
      t.state = 'dropped';
      t.doing = false;
    } else throw new HttpError(400, 'bad_request');
    return true;
  }

  async function route(req, url, key, device) {
    const one = /^\/v1\/threads\/([^/]+)$/.exec(url.pathname);
    if (url.pathname !== '/v1/threads' && url.pathname !== '/v1/self' && !one)
      return null;
    if (!canSelf(device)) throw new HttpError(404, 'no_route');
    if (key === 'GET /v1/threads')
      return [200, { self, threads: threads.map(rowOf) }];
    if (key === 'POST /v1/self') {
      const body = await readJson(req);
      if (typeof body?.enabled !== 'boolean')
        throw new HttpError(400, 'bad_request');
      self.enabled = body.enabled;
      if (!self.enabled) for (const t of threads) t.doing = false;
      return [200, { enabled: self.enabled }];
    }
    if (!one) throw new HttpError(404, 'no_route');
    const t = threads.find((x) => x.id === one[1]);
    if (!t) throw new HttpError(404, 'unknown');
    if (req.method === 'GET') {
      t.unread = false;
      return [200, detailOf(t)];
    }
    if (req.method !== 'POST') throw new HttpError(404, 'no_route');
    if (!press(t, await readJson(req))) throw new HttpError(409, 'state');
    t.updatedAt = Date.now();
    return [200, rowOf(t)];
  }

  return { route, forWord, doing };
}
