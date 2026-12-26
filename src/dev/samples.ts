import type {
  CostDetail,
  Job,
  Line,
  Thread,
  ThreadDetail,
} from '../door/client.js';
import { holdHash } from '../door/sha256.js';
import { useBook } from '../state/book.js';
import { type Message, type Mine, useChat } from '../state/chat.js';
import { useCost } from '../state/cost.js';
import { offerHolds, useHold } from '../state/hold.js';
import { useJobs } from '../state/jobs.js';
import { useLink } from '../state/link.js';
import { useNotices } from '../state/notices.js';
import { useSelf } from '../state/self.js';
import { addHoldCard, addUndoCard } from '../state/surfaces.js';
import { useTrash } from '../state/trash.js';
import { offerUndos, useUndo } from '../state/undo.js';
import { dayOf } from '../state/words.js';
import cup from './cup.json';

// The states of the conversation as still pictures, with no PC behind them: for the
// layout comparison, the screenshots and the tests. Names are the part after "chat+" or
// the whole name of a start scene (src/dev/startScene.ts).

const AT = Date.now();
const me = (n: number, text: string, more: Partial<Mine> = {}): Message => ({
  id: `me${n}`,
  role: 'me',
  text,
  photo: null,
  at: AT,
  turnId: `t${n}`,
  read: true,
  note: null,
  ...more,
});
const her = (n: number, text: string, stopped = false): Message => ({
  id: `her${n}`,
  role: 'shino',
  text,
  at: AT,
  turnId: `t${n}`,
  stopped,
});

// The design's chat.
const ASKED = me(0, 'ただいま〜。今日めちゃくちゃ寒かった');
const ANSWERED = her(
  0,
  'おかえりなさい。本当に冷えましたね。手袋はお持ちでしたか？ 温かいお茶を淹れますから、少し休んでくださいね。',
);
export const SAMPLE_CHAT: Message[] = [ASKED, ANSWERED];

const chat = (
  messages: Message[],
  more: Partial<ReturnType<typeof useChat.getState>> = {},
) => useChat.setState({ messages, ...more });
const answering = (text: string, thinking: boolean) => ({
  phase: 'answering' as const,
  streaming: {
    id: 'now',
    turnId: 't1',
    full: text,
    text,
    thinking,
    queued: null,
  },
});
const presence = (p: ReturnType<typeof useLink.getState>['presence']): void =>
  useLink.setState({ presence: p });

// 8:00 tomorrow or today, whichever comes next.
const wake = () => {
  const d = new Date();
  if (d.getHours() >= 8) d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
};

// What the PC would have given.
export const SAMPLE_DAY = dayOf(AT - 86_400_000);
const line = (n: number, from: Line['from'], text: string): Line => ({
  id: `l${n}`,
  turn: `s${n >> 1}`,
  from,
  text,
  at: AT - 86_400_000 + (n >> 1) * 60_000,
});
const book = () =>
  useBook.setState({
    days: [
      {
        day: dayOf(AT),
        lines: 4,
        first: 'ただいま〜。今日めちゃくちゃ寒かった',
      },
      { day: SAMPLE_DAY, lines: 6, first: 'カレーの隠し味って何がいい？' },
      { day: '2025-12-05', lines: 2, first: '年末どこ行く？' },
    ],
    daysLoad: 'ready',
    day: SAMPLE_DAY,
    lines: [
      line(0, 'me', 'カレーの隠し味って何がいい？'),
      line(1, 'shino', 'インスタントコーヒーを少しだけ、はいかがでしょう。'),
      line(2, 'me', 'やってみる'),
      line(3, 'shino', 'ふふ、入れすぎには気をつけてくださいね。'),
      line(4, 'me', '金曜はカレーの日にしよう'),
      line(5, 'shino', 'かしこまりました。金曜はカレーの日、ですね。'),
    ],
    dayLoad: 'ready',
    sought: 'カレー',
    found: [
      line(5, 'shino', 'かしこまりました。金曜はカレーの日、ですね。'),
      line(0, 'me', 'カレーの隠し味って何がいい？'),
    ],
    foundLoad: 'ready',
    memories: [
      { id: 'k1', text: '寒いのが苦手', at: AT },
      { id: 'k2', text: '金曜はカレーの日', at: AT - 86_400_000 },
      {
        id: 'k3',
        text: '来週プレゼンがある',
        at: AT - 5 * 86_400_000,
      },
    ],
    memoriesLoad: 'ready',
    usage: {
      month: '2026-12',
      app: { used: 312.4, limit: 1000 },
      credit: { used: 18.8, limit: 95 },
    },
    usageLoad: 'ready',
  });

// What can be taken back (R3): one under her reply, and the list with a done one.
const UNDO_NOW = '0b9f6a43-5d61-4c39-9a0e-0d55d4a1b0aa';
const UNDO_WEEK = '0b9f6a43-5d61-4c39-9a0e-0d55d4a1b0bb';
const UNDO_DONE = '0b9f6a43-5d61-4c39-9a0e-0d55d4a1b0cc';
const undos = () => {
  const list = [
    {
      id: UNDO_NOW,
      label: 'リマインドの登録を取り消す',
      expires: null,
      at: AT,
    },
    {
      id: UNDO_WEEK,
      label: 'リマインド2件を戻す',
      expires: AT + 7 * 86_400_000,
      at: AT - 3_600_000,
    },
    {
      id: UNDO_DONE,
      label: 'ファイルの上書きを戻す',
      expires: AT + 30 * 86_400_000,
      at: AT - 86_400_000,
    },
  ];
  offerUndos(list);
  useUndo.setState((s) => ({
    list,
    load: 'ready',
    entries: {
      ...s.entries,
      [UNDO_DONE]: {
        ...(s.entries[UNDO_DONE] as NonNullable<(typeof s.entries)[string]>),
        phase: 'done',
        says: '戻しました: メモ.txt',
      },
    },
  }));
};
// What waits for her yes (R6): two of one kind (grouped) and one of another, under her reply
// and in the list.
const HOLD_IDS = [
  '0b9f6a43-5d61-4c39-9a0e-0d55d4a1c001',
  '0b9f6a43-5d61-4c39-9a0e-0d55d4a1c002',
  '0b9f6a43-5d61-4c39-9a0e-0d55d4a1c003',
];
const holdOffers = () => {
  const make = (id: string, kind: string, title: string, lines: string[]) => ({
    id,
    kind,
    title,
    lines,
    hash: holdHash({ kind, title, lines }),
    expires: AT + 24 * 3_600_000,
  });
  return [
    make(HOLD_IDS[0] as string, 'reminder_forget', 'リマインドを消します', [
      '「歯医者」を消します（戻せません）',
    ]),
    make(HOLD_IDS[1] as string, 'reminder_forget', 'リマインドを消します', [
      '「燃えるごみ」を消します（戻せません）',
    ]),
    make(HOLD_IDS[2] as string, 'calendar_event', '予定を変えます', [
      '「打ち合わせ」を 12/22 10:00 から 11:00 に',
      '参加者: 2 人',
    ]),
  ];
};
const holds = () => {
  const offers = holdOffers();
  offerHolds(offers);
  useHold.setState({
    list: offers.map((o, i) => ({ ...o, at: AT - i * 60_000 })),
    load: 'ready',
  });
};
// The jobs (J1): every state, and the stopped ones with 続ける (a money stop says its $2).
const JOB = (n: number) => `0b9f6a43-5d61-4c39-9a0e-0d55d4a1d00${n}`;
const jobOf = (n: number, more: Partial<Job>): Job => ({
  id: JOB(n),
  title: '',
  kind: 'owner',
  state: 'done',
  why: null,
  detail: '',
  steps: 3,
  usedUsd: 0.5,
  budgetUsd: 2,
  at: AT - n * 60_000,
  canStop: false,
  canContinue: false,
  addUsd: null,
  ...more,
});
const jobList = (): Job[] => [
  jobOf(1, {
    title: '請求書をまとめて',
    state: 'queued',
    steps: 1,
    canStop: true,
  }),
  jobOf(2, {
    title: '来週の予定を調べて',
    state: 'running',
    usedUsd: 0.42,
    canStop: true,
  }),
  jobOf(3, {
    title: '請求書を見て',
    state: 'interrupted',
    why: 'money',
    steps: 7,
    usedUsd: 1.95,
    canContinue: true,
    addUsd: 2,
  }),
  jobOf(4, {
    title: '朝のメールを整理して',
    state: 'interrupted',
    why: 'error',
    detail: 'HTTP 529',
    steps: 4,
    usedUsd: 0.31,
    canContinue: true,
  }),
  jobOf(5, {
    title: '部屋の片付けの計画',
    state: 'paused',
    why: 'owner',
    steps: 2,
    canContinue: true,
  }),
  jobOf(6, { title: '献立を考えて', state: 'done', usedUsd: 0.12 }),
  jobOf(7, {
    title: 'ファイルの整理',
    state: 'failed',
    why: 'restart',
    steps: 1,
  }),
];
const jobs = () => useJobs.setState({ list: jobList(), load: 'ready' });
// Her errands (「しのの用事」): one she is on, two to come, two finished.
export const SAMPLE_THREAD = 'th_stars';
const DAY = 86_400_000;
const threadOf = (more: Partial<Thread> & { id: string }): Thread => ({
  title: '',
  state: 'open',
  doing: false,
  stopped: false,
  nextAt: null,
  waitFor: '',
  updatedAt: AT,
  results: 0,
  unread: false,
  ...more,
});
const STARS = threadOf({
  id: SAMPLE_THREAD,
  title: '冬の星の見ごろ',
  doing: true,
});
const threadList = (): Thread[] => [
  STARS,
  threadOf({
    id: 'th_home',
    title: '年末の帰省の行き方',
    nextAt: AT + 3_600_000,
  }),
  threadOf({ id: 'th_air', title: '加湿器の手入れ', state: 'waiting' }),
  threadOf({
    id: 'th_curry',
    title: 'カレーの隠し味くらべ',
    state: 'done',
    updatedAt: AT - DAY,
    results: 1,
    unread: true,
  }),
  threadOf({
    id: 'th_book',
    title: '読みかけの本の続き',
    state: 'done',
    updatedAt: AT - 2 * DAY,
    results: 1,
  }),
];
const entry = (min: number, label: string, summary = '') => ({
  at: AT - min * 60_000,
  label,
  summary,
  outcome: 'ok' as const,
});
const LOG = [
  entry(12, '検索', 'ふたご座流星群 観察 時間'),
  entry(13, '検索', '12月 夜空 見やすい星'),
  entry(13, '用事を開始'),
];
const detailOf = (done: boolean): ThreadDetail => ({
  ...STARS,
  doing: !done,
  state: done ? 'done' : 'open',
  from: [{ at: AT - 30 * 60_000, text: 'そういえば最近、星がきれいだよね' }],
  log: done
    ? [
        entry(0, '完了'),
        entry(1, 'ファイルに書き込み', '星の見ごろ.md'),
        {
          ...entry(4, '検索', '天気 週間（タイムアウト）'),
          outcome: 'error' as const,
        },
        ...LOG,
      ]
    : LOG,
  results: done
    ? [
        {
          title: '今週の見ごろ',
          kind: 'text',
          text: 'いちばん見やすいのは木曜の 22 時ごろ。南の空にオリオン座、その左にシリウスが見えます。\n金曜からは雲が多い予報です。',
        },
        { title: '星の見ごろ.md', kind: 'file', text: '' },
      ]
    : [],
});
const doingNow = () =>
  useLink.setState({
    doing: { id: STARS.id, title: STARS.title, since: AT - 6 * 60_000 },
  });
const errands = (
  list: Thread[],
  enabled = true,
  paused: 'month' | null = null,
) =>
  useSelf.setState({
    self: { enabled, paused, limitUsd: 30 },
    list,
    load: 'ready',
  });
const thread = (done: boolean) => {
  if (!done) doingNow();
  useSelf.setState({
    id: STARS.id,
    open: detailOf(done),
    openLoad: 'ready',
  });
};
const trashed = () =>
  useTrash.setState({
    list: [
      {
        id: 'a_0abc1234',
        name: '家計簿',
        version: 2,
        trashed: AT - 3_600_000,
        expires: AT + 7 * 86_400_000,
      },
      {
        id: 'a_0q8w7e6r',
        name: '漢字クイズ',
        version: 1,
        trashed: AT - 2 * 86_400_000,
        expires: AT + 5 * 86_400_000,
      },
    ],
    load: 'ready',
  });

// The cost screen (R4): the numbers of the PC's sample, and the day stopped.
const bars = (f: (i: number) => number) =>
  Array.from({ length: 30 }, (_, i) => ({
    day: dayOf(AT - (29 - i) * 86_400_000),
    amount: Math.round(f(i) * 1000) / 1000,
  }));
const amount = (a: number, count: number) => ({ amount: a, count });
const costDetail = (stopped: boolean): CostDetail => ({
  day: dayOf(AT),
  month: dayOf(AT).slice(0, 7),
  usd: {
    today: 1.52,
    month: 21.4,
    limit: 95,
    remaining: 73.6,
    byKind: [
      {
        kind: 'owner',
        label: '本人の回',
        today: amount(0.9, 6),
        month: amount(12.1, 88),
        estimate: false,
      },
      {
        kind: 'plan',
        label: '時刻の頼み',
        today: amount(0.3, 1),
        month: amount(2.4, 9),
        estimate: false,
      },
      {
        kind: 'watch',
        label: '見張り',
        today: amount(0.32, 3),
        month: amount(1.1, 7),
        estimate: false,
      },
      {
        kind: 'room',
        label: '作業部屋',
        today: amount(0, 0),
        month: amount(5, 0),
        estimate: true,
      },
    ],
    byName: [
      {
        kind: 'watch',
        name: '請求書',
        today: amount(0.32, 3),
        month: amount(1.1, 7),
      },
      {
        kind: 'plan',
        name: '朝のメール',
        today: amount(0.3, 1),
        month: amount(2.4, 9),
      },
    ],
    bars: bars((i) =>
      i === 29 ? 1.52 : [0.4, 0, 0.7, 0.9, 1.2, 0.3, 0][i % 7] + (i % 5) * 0.1,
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
        today: amount(12.5, 20),
        month: amount(310.25, 410),
        estimate: false,
      },
    ],
    byName: [],
    bars: bars((i) => (i === 29 ? 12.5 : 8 + (i % 6) * 3)),
  },
  runaway: {
    unattended: stopped ? 5.12 : 0.62,
    line: 5,
    base: 5,
    raised: 0,
    step: 5,
    stopped,
  },
});
const searches = [
  [0.04, 'owner', '本人の回', '東京 天気 明日'],
  [0.1, 'watch', '見張り', '宅配便 荷物追跡 不在票'],
  [1.3, 'picture', '写真', 'この花の名前'],
  [2.2, 'plan', '時刻の頼み', '近所 燃えるごみ 収集日'],
].map(([ago, kind, label, query]) => ({
  at: AT - (ago as number) * 86_400_000,
  kind: kind as string,
  label: label as string,
  query: query as string,
}));
const cost = () =>
  useCost.setState({
    detail: costDetail(false),
    load: 'ready',
    searches,
    searchLoad: 'ready',
  });
const costStopped = () =>
  useCost.setState({
    detail: costDetail(true),
    load: 'ready',
    searches,
    searchLoad: 'ready',
  });

const COST_NOTICE = '5a0c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3';

export const SAMPLES: Record<string, () => void> = {
  connect: () => useLink.setState({ status: 'none' }),
  welcome: () => useLink.setState({ welcome: true }),
  home: () => {},
  doing: () =>
    useLink.setState({
      doing: { id: SAMPLE_THREAD, title: '冬の星の見ごろ', since: AT },
    }),
  roomwork: () => useLink.setState({ room: { working: true } }),
  asleep: () => {
    presence({ state: 'sleeping', until: wake() });
    useChat.setState({ draft: '明日の朝、起こしてくれる？', draftRev: 1 });
  },
  starting: () => presence({ state: 'starting' }),
  unreachable: () => presence({ state: 'unreachable' }),
  removed: () => useLink.setState({ status: 'removed' }),
  chat: () => chat(SAMPLE_CHAT),
  'chat+thread': () =>
    chat([
      ...SAMPLE_CHAT,
      me(1, 'ただいま'),
      her(1, 'なるほど、そうだったんですね。もう少し聞かせてもらえますか？'),
      me(2, 'ありがとう'),
      her(2, 'お疲れさまでした。今日はゆっくり休みましょうね。'),
    ]),
  'chat+sending': () =>
    chat([...SAMPLE_CHAT, me(1, 'ただいま', { read: false })], {
      phase: 'sending',
    }),
  'chat+thinking': () =>
    chat(
      [...SAMPLE_CHAT, me(1, 'もう一杯もらっていい？')],
      answering('', true),
    ),
  'chat+arriving': () =>
    chat(
      [...SAMPLE_CHAT, me(1, 'もう一杯もらっていい？')],
      answering('もちろんです。少しお待ちくださいね。', true),
    ),
  'chat+stopped': () =>
    chat([ASKED, her(0, 'おかえりなさい。本当に冷えましたね。', true)]),
  'chat+silent': () =>
    chat([...SAMPLE_CHAT, me(1, 'うん', { note: 'silent' })]),
  'chat+failed': () =>
    chat([...SAMPLE_CHAT, me(1, 'ありがとう', { note: 'failed' })]),
  // Something inside the PC is down (done's cause 'unwell', the design's 「体調が悪いそうです」).
  'chat+unwell': () =>
    chat(
      [
        ...SAMPLE_CHAT,
        me(1, 'もう一杯もらっていい？', { note: 'failed', cause: 'unwell' }),
      ],
      { unwell: 'Claude API: HTTP 529（overloaded_error）' },
    ),
  'chat+forgotten': () =>
    chat([
      ...SAMPLE_CHAT,
      { id: 'gone', role: 'gone', at: AT },
      her(1, '忘れました。'),
    ]),
  // A picture that was shown, and another that waits by the message box.
  'chat+photo': () => {
    const photo = { data: cup.base64, width: cup.width, height: cup.height };
    useLink.setState({ pictures: true });
    useChat.setState({
      messages: [
        me(0, 'これ、買っちゃった', { photo }),
        her(0, '白いマグカップですね。朝のコーヒーが楽しみになります。'),
        me(1, 'でしょ', { photo: { data: null, width: 0, height: 0 } }),
      ],
      draft: 'もう一つ',
      draftRev: 1,
      photo,
    });
  },
  'chat+busy': () => {
    chat(SAMPLE_CHAT, {
      draft: '手袋忘れた…。でも帰りに肉まん買った',
      draftRev: 1,
    });
    presence({ state: 'busy' });
  },
  'chat+lost': () => {
    chat([...SAMPLE_CHAT, me(1, 'もう一杯もらっていい？', { read: false })], {
      phase: 'sending',
    });
    presence({ state: 'unreachable' });
  },
  'chat+coststop': () => {
    chat([me(0, 'ありがとう'), her(0, 'どういたしまして。')]);
    useNotices.setState({
      list: [
        {
          id: COST_NOTICE,
          kind: 'reply',
          at: AT,
          text: '今日の本人のいない仕事（見張りと時刻の頼み）の費用が $5.12 になり、線の $5.00 を超えたので、今日はこの 2 つを止めています。見張りのメールは待たせてあります',
          turnId: null,
          reason: 'stop',
          sub: null,
          seen: false,
          appId: null,
          job: null,
          sendId: null,
          undo: [],
          holds: [],
          costStop: {
            day: dayOf(AT),
            unattended: 5.12,
            line: 5,
            label: '今日は続ける',
          },
        },
      ],
    });
  },
  'chat+undo': () => {
    undos();
    chat([
      me(0, '明日の朝 7 時に起こして'),
      her(0, '承知しました。明日の朝 7 時にお声がけしますね。'),
    ]);
    addUndoCard({
      id: `undo-${UNDO_NOW}`,
      turnId: 't0',
      anchor: 'her0',
      undoId: UNDO_NOW,
    });
  },
  'chat+queued': () =>
    chat([...SAMPLE_CHAT, me(1, '請求書を見ておいて')], {
      phase: 'answering',
      streaming: {
        id: 'now',
        turnId: 't1',
        full: '',
        text: '',
        thinking: false,
        queued: 2,
      },
    }),
  // A turn nobody watched stopped: its notice, and 続ける under it.
  'chat+jobnotice': () => {
    jobs();
    chat([me(0, 'ありがとう'), her(0, 'どういたしまして。')]);
    useNotices.setState({
      list: [
        {
          id: COST_NOTICE,
          kind: 'reply',
          at: AT,
          text: '請求書を見て: 途中で止まりました（HTTP 529）',
          turnId: null,
          reason: 'stop',
          sub: null,
          seen: false,
          appId: null,
          job: null,
          sendId: null,
          undo: [],
          holds: [],
          costStop: null,
        },
      ],
    });
  },
  'chat+hold': () => {
    holds();
    chat([
      me(0, '歯医者と燃えるごみのリマインドを消して。あと打ち合わせを 11 時に'),
      her(0, '承知しました。スマホの承認待ちに3件置きました。'),
    ]);
    for (const id of HOLD_IDS)
      addHoldCard({
        id: `hold-${id}`,
        turnId: 't0',
        anchor: 'her0',
        holdId: id,
      });
  },
};

// The other screens' states (start scenes with their own route, src/dev/startScene.ts).
const SCREENS: Record<string, () => void> = {
  self: () => {
    doingNow();
    errands(threadList());
  },
  selfpaused: () => errands(threadList().slice(1), true, 'month'),
  selfoff: () =>
    errands(
      threadList().map((t) => ({
        ...t,
        doing: false,
        stopped: t.id === STARS.id,
      })),
      false,
    ),
  selfempty: () => errands([]),
  thread: () => thread(false),
  threaddone: () => thread(true),
  undos,
  holds,
  jobs,
  trash: trashed,
  cost,
  'cost+stopped': costStopped,
};

// A connected phone, then the sample on top of it.
export function showSample(name: string) {
  useLink.setState({ status: 'linked', place: 'my-pc.example.ts.net' });
  book();
  SAMPLES[name]?.();
  SCREENS[name]?.();
}
