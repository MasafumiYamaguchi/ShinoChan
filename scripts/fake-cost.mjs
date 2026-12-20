// The fake door's cost screen and runaway stop (docs/connection.md, 「費用と暴走止め」; the PC's
// 20-phone.md §10): GET /v1/usage/detail, GET /v1/usage/searches, POST /v1/usage/continue-today, and the notice with
// costStop. The numbers are fixed samples (src/__tests__/fixtures/cost-v1.json's), kept in
// memory only. Nothing is really stopped.
//
//   coststop  after her reply a notice says the day was stopped (costStop, only for a phone
//             that said cost=1), and the detail says stopped: true until 「今日は続ける」
//   costfail  as coststop, and the first press gives 500 (nothing raised), then works
// The press needs X-Shino-Surface: confirm and the body {requestId}. The same requestId again
// is the same answer and raises nothing twice.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = 86_400_000;
const STEP = 5;
const A = (amount, count) => ({ amount, count });

const TEXT = (unattended, line) =>
  `今日の本人のいない仕事（見張りと時刻の頼み）の費用が $${unattended.toFixed(2)} になり、線の $${line.toFixed(2)} を超えたので、今日はこの 2 つを止めています。見張りのメールは待たせてあります`;

export function createCost({ HttpError, readJson, addNotice, log, tokyoDay }) {
  const state = { unattended: 0.62, raised: 0, fail: 0 };
  // The requestIds that raised the line already.
  const pressed = new Set();

  const runaway = () => {
    const line = 5 + state.raised;
    return {
      unattended: state.unattended,
      line,
      base: 5,
      raised: state.raised,
      step: STEP,
      stopped: state.unattended > line,
    };
  };

  const bars = (f) =>
    Array.from({ length: 30 }, (_, i) => ({
      day: tokyoDay(Date.now() - (29 - i) * DAY),
      amount: Math.round(f(i) * 1000) / 1000,
    }));

  function detail() {
    const now = Date.now();
    return {
      v: 1,
      day: tokyoDay(now),
      month: tokyoDay(now).slice(0, 7),
      usd: {
        today: 1.52,
        month: 21.4,
        limit: 95,
        remaining: 73.6,
        byKind: [
          {
            kind: 'owner',
            label: '本人の回',
            today: A(0.9, 6),
            month: A(12.1, 88),
          },
          {
            kind: 'plan',
            label: '時刻の頼み',
            today: A(0.3, 1),
            month: A(2.4, 9),
          },
          {
            kind: 'watch',
            label: '見張り',
            today: A(0.32, 3),
            month: A(1.1, 7),
          },
          {
            kind: 'room',
            label: '作業部屋',
            today: A(0, 0),
            month: A(5, 0),
            estimate: true,
          },
        ],
        byName: [
          {
            kind: 'watch',
            name: '請求書',
            today: A(0.32, 3),
            month: A(1.1, 7),
          },
          {
            kind: 'plan',
            name: '朝のメール',
            today: A(0.3, 1),
            month: A(2.4, 9),
          },
        ],
        bars: bars((i) =>
          i === 29
            ? 1.52
            : [0.4, 0, 0.7, 0.9, 1.2, 0.3, 0][i % 7] + (i % 5) * 0.1,
        ),
        roomEstimate: true,
        barsLeaveRoomOut: true,
      },
      yen: {
        today: 12.5,
        month: 310.25,
        limit: 1000,
        remaining: 689.75,
        byKind: [
          {
            kind: 'front',
            label: '前の席',
            today: A(12.5, 20),
            month: A(310.25, 410),
          },
        ],
        byName: [],
        bars: bars((i) => (i === 29 ? 12.5 : 8 + (i % 6) * 3)),
      },
      runaway: runaway(),
    };
  }

  // After her reply to this word: the day is stopped, and the PC says so once.
  function afterwards(text) {
    const word = /^([a-z]+)/.exec(text.trim())?.[1] ?? '';
    if (word !== 'coststop' && word !== 'costfail') return;
    state.unattended = 5.12;
    state.fail = word === 'costfail' ? 1 : 0;
    log(`cost stopped (${word})`);
    setTimeout(
      () =>
        addNotice('reply', TEXT(5.12, 5 + state.raised), {
          costStop: {
            day: tokyoDay(Date.now()),
            unattended: 5.12,
            line: 5 + state.raised,
            action: { id: 'continue_today', label: '今日は続ける' },
          },
        }),
      1000,
    ).unref?.();
  }

  // Sample queries, newest first, dated back from now (the PC's: 7 days, up to 200).
  function searches() {
    const now = Date.now();
    const at = (ago) => new Date(now - ago).toISOString();
    return {
      v: 1,
      searches: [
        {
          at: at(3_600_000),
          kind: 'owner',
          label: '本人の回',
          query: '東京 天気 明日',
        },
        {
          at: at(9_000_000),
          kind: 'watch',
          label: '見張り',
          query: '宅配便 荷物追跡 不在票',
        },
        {
          at: at(30 * 3_600_000),
          kind: 'picture',
          label: '写真',
          query: 'この花の名前',
        },
        {
          at: at(52 * 3_600_000),
          kind: 'plan',
          label: '時刻の頼み',
          query: '近所 燃えるごみ 収集日',
        },
      ],
    };
  }

  async function route(req, _url, key) {
    if (key === 'GET /v1/usage/detail') return [200, detail()];
    if (key === 'GET /v1/usage/searches') return [200, searches()];
    if (key !== 'POST /v1/usage/continue-today') return null;
    const body = await readJson(req);
    if (
      req.headers['x-shino-surface'] !== 'confirm' ||
      typeof body !== 'object' ||
      body === null ||
      Array.isArray(body) ||
      Object.keys(body).some((k) => k !== 'requestId') ||
      typeof body.requestId !== 'string' ||
      !UUID.test(body.requestId)
    )
      throw new HttpError(400, 'bad_request');
    // The same press again: the same answer, and nothing raised twice.
    if (pressed.has(body.requestId))
      return [200, { status: 'raised', runaway: runaway() }];
    if (!runaway().stopped)
      return [409, { error: 'not_stopped', runaway: runaway() }];
    if (state.fail > 0) {
      state.fail--;
      return [500, { error: 'failed' }];
    }
    pressed.add(body.requestId);
    state.raised += STEP;
    log(`cost line raised to ${5 + state.raised}`);
    return [200, { status: 'raised', runaway: runaway() }];
  }

  return { route, afterwards, runaway };
}
