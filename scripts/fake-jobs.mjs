// The fake door's jobs (docs/connection.md, 「仕事」; the PC's 20-phone.md §12): what the back
// seat does, what waits its place, and what stopped. Kept in memory only. Nothing is really
// run: a job that is gone on with only moves through its states by timers.
//
//   jobs         a set of every state: one waiting, one running, a money stop (1.95 of 2), an
//                error stop (HTTP 529), one the owner stopped, one that cannot be gone on
//                with (a picture's), one done, one failed
//   jobmoney, joberror, jobpause     one job of that kind
//   jobnotice    a turn nobody watched: a notice 「途中で止まりました（HTTP 529）」 and its job
// Only for a phone that said jobs=1 (a turn's can, or X-Shino-Can on /v1/jobs, /v1/state and
// /v1/notices): any other is told 404 no_route here and 409 busy on a turn while she is busy
// (scripts/fake-door.mjs). The presses (POST /v1/jobs/{id}/stop, .../continue) need
// X-Shino-Surface: confirm and the body {}; the same press again gives the same answer.
// 続ける on a money stop adds $2; after it the job is queued, runs, and is done (timers).
import { randomUUID } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ADD_USD = 2;
const iso = (ms) => new Date(ms).toISOString();

const SEED = {
  queued: {
    title: '請求書をまとめて',
    state: 'queued',
    usedUsd: 0,
    steps: 1,
    resumable: true,
  },
  running: {
    title: '来週の予定を調べて',
    state: 'running',
    usedUsd: 0.42,
    steps: 3,
  },
  money: {
    title: '請求書を見て',
    state: 'interrupted',
    why: 'money',
    usedUsd: 1.95,
    steps: 7,
    resumable: true,
  },
  error: {
    title: '朝のメールを整理して',
    state: 'interrupted',
    why: 'error',
    detail: 'HTTP 529',
    usedUsd: 0.31,
    steps: 4,
    resumable: true,
  },
  pause: {
    title: '部屋の片付けの計画',
    state: 'paused',
    why: 'owner',
    usedUsd: 0.2,
    steps: 2,
    resumable: true,
  },
  picture: {
    title: '写真の説明',
    state: 'interrupted',
    why: 'restart',
    usedUsd: 0.05,
    steps: 1,
    resumable: false,
  },
  done: { title: '献立を考えて', state: 'done', usedUsd: 0.12, steps: 2 },
  failed: {
    title: 'ファイルの整理',
    state: 'failed',
    why: 'restart',
    usedUsd: 0.08,
    steps: 1,
  },
};
const WORDS = {
  jobs: Object.keys(SEED),
  jobmoney: ['money'],
  joberror: ['error'],
  jobpause: ['pause'],
};

export function createJobs({ HttpError, readJson, addNotice, log, canJobs }) {
  const jobs = []; // oldest first
  let n = 0;

  const make = (kind, now = Date.now()) => {
    const w = SEED[kind];
    const j = {
      id: randomUUID(),
      n: ++n,
      kind: 'owner',
      budgetUsd: 2,
      at: now,
      resumable: false,
      ...w,
    };
    jobs.push(j);
    log(`job ${j.id} (${kind})`);
    return j;
  };
  const canStop = (j) => j.state === 'queued' || j.state === 'running';
  const canContinue = (j) =>
    (j.state === 'paused' || j.state === 'interrupted') && j.resumable === true;
  const viewOf = (j) => ({
    id: j.id,
    title: j.title,
    kind: j.kind,
    state: j.state,
    ...(j.why ? { why: j.why } : {}),
    ...(j.detail ? { detail: j.detail } : {}),
    steps: j.steps,
    usedUsd: j.usedUsd,
    budgetUsd: j.budgetUsd,
    at: iso(j.at),
    canStop: canStop(j),
    canContinue: canContinue(j),
    ...(canContinue(j) && j.why === 'money' ? { addUsd: ADD_USD } : {}),
  });
  const set = (j, state, more = {}) => {
    j.state = state;
    j.at = Date.now();
    delete j.why;
    delete j.detail;
    Object.assign(j, more);
  };
  const answer = (j) => [200, { state: j.state, budgetUsd: j.budgetUsd }];
  // After 「続ける」: it waits its place, runs, and is done.
  const run = (j) => {
    setTimeout(() => {
      if (j.state !== 'queued') return;
      set(j, 'running');
      setTimeout(() => {
        if (j.state === 'running')
          set(j, 'done', { steps: j.steps + 2, usedUsd: j.usedUsd + 0.3 });
      }, 4000).unref?.();
    }, 3000).unref?.();
  };

  // The jobs a word makes (a phone that did not say jobs=1 sees none of them).
  function forWord(text) {
    const word = /^([a-z]+)/.exec(text.trim())?.[1] ?? '';
    for (const kind of WORDS[word] ?? []) make(kind);
  }
  // A turn nobody watched: the notice, and the job it is about.
  function noticeFor(text) {
    if (!/^jobnotice\b/.test(text.trim())) return;
    make('error');
    setTimeout(
      () =>
        addNotice('reply', '途中で止まりました（HTTP 529）', {
          reason: 'stop',
        }),
      1000,
    ).unref?.();
  }

  async function route(req, url, key, device) {
    if (key === 'GET /v1/jobs') {
      if (!canJobs(device)) throw new HttpError(404, 'no_route');
      return [200, { jobs: [...jobs].reverse().slice(0, 50).map(viewOf) }];
    }
    const press = /^\/v1\/jobs\/([^/]+)\/(stop|continue)$/.exec(url.pathname);
    if (!press || req.method !== 'POST') return null;
    if (!canJobs(device)) throw new HttpError(404, 'no_route');
    if (!UUID.test(press[1])) throw new HttpError(404, 'no_job');
    const body = await readJson(req);
    if (
      req.headers['x-shino-surface'] !== 'confirm' ||
      typeof body !== 'object' ||
      body === null ||
      Array.isArray(body) ||
      Object.keys(body).length
    )
      throw new HttpError(400, 'bad_request');
    const j = jobs.find((x) => x.id === press[1]);
    if (!j) throw new HttpError(404, 'no_job');
    if (press[2] === 'stop') {
      // The same press again: the same answer.
      if (j.state === 'paused' && j.why === 'owner') return answer(j);
      if (!canStop(j)) return [409, { error: 'not_stoppable', state: j.state }];
      set(j, 'paused', { why: 'owner' });
      return answer(j);
    }
    if (j.state === 'queued' || j.state === 'running') return answer(j);
    if (j.state !== 'paused' && j.state !== 'interrupted')
      return [409, { error: 'not_continuable', state: j.state }];
    if (!canContinue(j))
      return [409, { error: 'not_resumable', state: j.state }];
    // Only a money stop adds to the budget.
    if (j.why === 'money') j.budgetUsd += ADD_USD;
    set(j, 'queued');
    run(j);
    return answer(j);
  }

  return { route, forWord, noticeFor, jobs };
}
