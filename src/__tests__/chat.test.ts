import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';

import { type Action, actionOf, type Component } from '../a2ui/model';
import { resetApps, useApps } from '../state/apps';
import { forget } from '../state/book';
import {
  APPROVE_MS,
  act,
  canResend,
  canTalk,
  follow,
  fromLine,
  type Mine,
  resetChat,
  resume,
  sendFromApp,
  showPhoto,
  TICK_MS,
  UNWELL_TITLE,
  useChat,
} from '../state/chat';
import {
  checkNow,
  phoneCan,
  resetLink,
  setShown,
  useLink,
} from '../state/link';
import { applyUi, useSurfaces, writeData } from '../state/surfaces';
import { useUi } from '../state/ui';
import { resetUndo, useUndo } from '../state/undo';
import fixture from './fixtures/door-v1.json';

// The conversation against a scripted PC: each request takes the next answer queued for
// its route, and waits when there is none (as a long request does).

type Answer = [status: number, body: unknown];
type Route =
  | 'state'
  | 'turns'
  | 'events'
  | 'cancel'
  | 'history'
  | 'forget'
  | 'jobs';
let queues: Record<Route, Answer[]>;
let waiting: Record<Route, ((a: Answer) => void)[]>;
let asked: {
  route: Route | 'pair';
  url: string;
  body: Record<string, string>;
}[];
const realFetch = lynx.fetch;

const routeOf = (url: string) =>
  (url.includes('/v1/apps/jobs/')
    ? 'jobs'
    : (/\/(pair|state|turns|events|cancel|history|forget)(\?|$)/.exec(
        url,
      )?.[1] ?? '')) as Route | 'pair';

function answer(route: Route, ...answers: Answer[]) {
  for (const a of answers) {
    const waiter = waiting[route].shift();
    if (waiter) waiter(a);
    else queues[route].push(a);
  }
}

const READY: Answer = [200, { state: 'ready' }];
const events = (list: object[], next: number, done = false): Answer => [
  200,
  { events: list, next, done },
];
const text = (n: number, words: string) => ({ n, type: 'text', text: words });
const done = (n: number, reason = 'stop') => ({ n, type: 'done', reason });

// Lets the promises and (with ms) the timers run.
const settle = (ms = 0) => rs.advanceTimersByTimeAsync(ms);
const roles = () => useChat.getState().messages.map((m) => m.role);
const texts = () =>
  useChat.getState().messages.map((m) => (m.role === 'gone' ? '-' : m.text));
const posts = () => asked.filter((a) => a.route === 'turns').map((a) => a.body);
const says = (words: string) => {
  useChat.getState().type(words);
  useChat.getState().send();
};

beforeEach(async () => {
  rs.useFakeTimers();
  queues = {
    state: [READY],
    turns: [],
    events: [],
    cancel: [],
    history: [],
    forget: [],
    jobs: [],
  };
  waiting = {
    state: [],
    turns: [],
    events: [],
    cancel: [],
    history: [],
    forget: [],
    jobs: [],
  };
  asked = [];
  lynx.fetch = ((url: string, init: { body?: string }) => {
    const route = routeOf(url);
    asked.push({ route, url, body: init.body ? JSON.parse(init.body) : {} });
    const next: Promise<Answer> =
      route === 'pair'
        ? Promise.resolve([200, { token: 'x', deviceId: 'd' }] as Answer)
        : new Promise((resolve) => {
            const a = queues[route].shift();
            if (a) resolve(a);
            else waiting[route].push(resolve);
          });
    return next.then(([status, body]) => ({
      status,
      text: async () => JSON.stringify(body),
    }));
  }) as unknown as typeof lynx.fetch;
  resetChat();
  resetLink();
  expect(
    await useLink.getState().connect('my-pc.example.ts.net', '01234567', 'a'),
  ).toBeNull();
  await settle();
  asked = [];
});

afterEach(() => {
  resetChat();
  resetLink();
  resetApps();
  resetUndo();
  rs.useRealTimers();
  lynx.fetch = realFetch;
});

test('a reply: read once taken, then her words typed out, then one message', async () => {
  says('  ただいま ');
  expect(useChat.getState()).toMatchObject({ phase: 'sending', draft: '' });
  expect(useChat.getState().messages[0]).toMatchObject({
    text: 'ただいま',
    read: false,
  });
  // One at a time.
  says('もう一つ');
  expect(roles()).toEqual(['me']);
  expect(useChat.getState().draft).toBe('もう一つ');

  answer('turns', [202, { turnId: 't1' }]);
  await settle();
  expect(useChat.getState().messages[0]).toMatchObject({ read: true });
  answer('events', events([{ n: 1, type: 'thinking' }], 1));
  await settle();
  expect(useChat.getState().streaming).toMatchObject({ thinking: true });
  answer('events', events([text(2, 'おかえりなさい。')], 2));
  await settle(TICK_MS);
  expect(useChat.getState().streaming).toMatchObject({
    text: 'おか',
    full: 'おかえりなさい。',
    thinking: false,
  });
  answer(
    'events',
    events([text(3, '寒かったですね。'), done(4)], 4, true),
    READY,
  );
  await settle(TICK_MS * 60);
  expect(texts()).toEqual(['ただいま', 'おかえりなさい。寒かったですね。']);
  expect(useChat.getState()).toMatchObject({ streaming: null, phase: 'idle' });
  expect(
    asked.filter((a) => a.route === 'events').map((a) => a.url.split('?')[1]),
  ).toEqual(['after=0', 'after=1', 'after=2']);
});

test('not sure it arrived: the same message again, with the same id', async () => {
  answer('turns', [499, '']);
  says('ただいま');
  await settle();
  expect(useChat.getState().messages[0]).toMatchObject({ read: false });
  expect(useLink.getState().presence.state).toBe('ready');
  answer('turns', [502, '']);
  await settle(1000);
  expect(useLink.getState().presence.state).toBe('unreachable');
  checkNow();
  answer('turns', [200, { turnId: 't1' }]);
  await settle();
  expect(useLink.getState().presence.state).toBe('ready');
  expect(posts()).toHaveLength(3);
  expect(new Set(posts().map((b) => b.clientTurnId)).size).toBe(1);
  expect(roles()).toEqual(['me']);
});

test('signal lost in the middle of a reply: it goes on from where it was', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  answer('events', events([text(1, 'はい。')], 1), [499, '']);
  says('ただいま');
  await settle(1000);
  // The same event twice is one.
  answer(
    'events',
    events([text(1, 'はい。'), text(2, 'どうぞ。'), done(3)], 3, true),
  );
  await settle(TICK_MS * 60);
  expect(texts()).toEqual(['ただいま', 'はい。どうぞ。']);
});

test('refused: the words go back to the message box', async () => {
  answer('turns', [423, { error: 'sleeping' }]);
  says('起きてる？');
  useChat.getState().type('ねえ');
  answer('state', [
    200,
    { state: 'sleeping', until: '2026-12-13T23:00:00.000Z' },
  ]);
  await settle();
  expect(roles()).toEqual([]);
  expect(useChat.getState().draft).toBe('起きてる？\nねえ');
  expect(useLink.getState().presence).toEqual({
    state: 'sleeping',
    until: '2026-12-13T23:00:00.000Z',
  });
  // Asleep: sending does nothing. Awake again (asked every few seconds): it does.
  useChat.getState().send();
  expect(posts()).toHaveLength(1);
  answer('state', READY);
  await settle(5000);
  useChat.getState().send();
  expect(posts()).toHaveLength(2);
});

test('stopping: what she had said stays, marked', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  answer('events', events([text(1, 'まず、')], 1));
  says('教えて');
  await settle(TICK_MS * 4);
  useChat.getState().stop();
  expect(useChat.getState().stopping).toBe(true);
  answer('cancel', [202, {}]);
  answer('events', events([done(2, 'cancelled')], 2, true));
  await settle();
  expect(useChat.getState().messages[1]).toMatchObject({
    text: 'まず、',
    stopped: true,
  });
  expect(useChat.getState()).toMatchObject({ phase: 'idle', stopping: false });
});

test('silence, failure, and sending a failed one again', async () => {
  answer('turns', [202, { turnId: 't1' }], [202, { turnId: 't2' }]);
  answer(
    'events',
    events([{ n: 1, type: 'silent' }, done(2)], 2, true),
    events([done(1, 'failed')], 1, true),
  );
  says('うん');
  await settle();
  says('ありがとう');
  await settle();
  const [quiet, failed] = useChat.getState().messages;
  expect(quiet).toMatchObject({ note: 'silent' });
  expect(failed).toMatchObject({ note: 'failed' });
  useChat.getState().resend(failed?.id ?? '');
  expect(texts()).toEqual(['うん', 'ありがとう']);
  expect(posts()[2]?.clientTurnId).not.toBe(posts()[1]?.clientTurnId);
});

test('forgetting takes the named turn and the request off the screen', async () => {
  answer('turns', [202, { turnId: 't1' }], [202, { turnId: 't2' }]);
  answer('events', events([text(1, 'はい。'), done(2)], 2, true));
  says('内緒だよ');
  await settle(TICK_MS * 20);
  expect(roles()).toEqual(['me', 'shino']);
  answer(
    'events',
    events(
      [
        { n: 1, type: 'forgotten', turnId: 't1' },
        text(2, '忘れました。'),
        done(3),
      ],
      3,
      true,
    ),
  );
  says('今の忘れて');
  await settle(TICK_MS * 20);
  expect(texts()).toEqual(['-', '忘れました。']);
});

const line = (id: string, from: string, words: string, at = Date.now()) => ({
  id,
  turn: 's1_1',
  from,
  text: words,
  at: new Date(at).toISOString(),
});
const history = (...lines: object[]): Answer => [200, { lines, before: null }];

test('forgetting also takes the lines that came from the history', async () => {
  answer(
    'history',
    history(line('b', 'shino', 'はい。'), line('a', 'me', '内緒だよ')),
  );
  await resume();
  expect(texts()).toEqual(['内緒だよ', 'はい。']);
  answer('turns', [202, { turnId: 't1' }]);
  answer(
    'events',
    events(
      [
        { n: 1, type: 'forgotten', turnId: null },
        text(2, '忘れました。'),
        done(3),
      ],
      3,
      true,
    ),
  );
  answer('history', history());
  says('今の忘れて');
  await settle(TICK_MS * 20);
  expect(texts()).toEqual(['-', '忘れました。']);
});

test('the turn is lost but she kept it: the history has both', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  answer('events', [404, { error: 'unknown_turn' }]);
  const kept = history(
    line('b', 'shino', 'おかえりなさい。'),
    line('a', 'me', 'ただいま'),
  );
  answer('history', kept, kept);
  says('ただいま');
  await settle();
  expect(texts()).toEqual(['ただいま', 'おかえりなさい。']);
  expect(useChat.getState().messages[0]).toMatchObject({ note: null });
});

test('the PC unwell: one line, in the band; 再送信 stays; gone with a turn that ends well', async () => {
  answer('turns', [202, { turnId: 't1' }], [202, { turnId: 't2' }]);
  const unwell = {
    n: 1,
    type: 'done',
    reason: 'failed',
    cause: 'unwell',
    detail: 'Claude API: HTTP 529（overloaded_error）\n',
  };
  answer('events', events([unwell], 1, true));
  says('ねえ');
  await settle();
  const mine = useChat.getState().messages[0] as Mine;
  expect(mine).toMatchObject({ note: 'failed', cause: 'unwell' });
  expect(canResend(mine)).toBe(true);
  expect(useChat.getState().unwell).toBe(
    'Claude API: HTTP 529（overloaded_error）',
  );
  // Not said again as a line of its own.
  expect(useUi.getState().said).toBeNull();
  expect(UNWELL_TITLE).toBe('体調が悪いそうです');
  // Sent again: the band goes; a turn that ends well does not bring it back.
  answer('events', events([text(1, 'はい。'), done(2)], 2, true));
  useChat.getState().resend(mine.id);
  expect(useChat.getState().unwell).toBeNull();
  await settle(TICK_MS * 4);
  expect(useChat.getState().unwell).toBeNull();
  // A failure without the cause (an older PC): the failure's line, no band.
  answer('turns', [202, { turnId: 't3' }]);
  answer('events', events([done(1, 'failed')], 1, true));
  says('もう一度');
  await settle();
  expect(useChat.getState().unwell).toBeNull();
  expect(useChat.getState().messages.slice(-1)[0]).toMatchObject({
    note: 'failed',
    cause: 'turn',
  });
});

test('a call the PC holds: noted with its turn; over with the next message or its two minutes', async () => {
  answer('turns', [202, { turnId: 't1' }], [202, { turnId: 't2' }]);
  const id = '0b9f6a43-5d61-4c39-9a0e-0d55d4a1b001';
  answer(
    'events',
    events(
      [text(1, '確かめてください。'), { n: 2, type: 'approve', id }, done(3)],
      3,
      true,
    ),
  );
  says('部屋でまとめて');
  await settle(TICK_MS * 20);
  expect(useChat.getState().approving).toEqual({ id, turnId: 't1' });
  // A malformed one is not taken (an older app ignores the type altogether).
  await settle(APPROVE_MS);
  expect(useChat.getState().approving).toBeNull();
  answer(
    'events',
    events([{ n: 1, type: 'approve', id: '../x' }, done(2)], 2, true),
  );
  says('もう一度');
  await settle(TICK_MS * 4);
  expect(useChat.getState().approving).toBeNull();
});

test('an undo offer after her words: kept once under her reply; a bad one is not', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  const id = '0b9f6a43-5d61-4c39-9a0e-0d55d4a1b0aa';
  answer(
    'events',
    events(
      [
        text(1, '登録しました。'),
        {
          n: 2,
          type: 'undo',
          id,
          label: 'リマインドの登録を取り消す',
          expires: null,
        },
        { n: 3, type: 'undo', id: '../x', label: '取り消す', expires: null },
        done(4),
      ],
      4,
      true,
    ),
  );
  says('明日の朝 7 時に起こして');
  await settle(TICK_MS * 20);
  const reply = useChat.getState().messages.find((m) => m.role === 'shino');
  expect(useUndo.getState().entries[id]).toMatchObject({
    phase: 'ready',
    label: 'リマインドの登録を取り消す',
  });
  expect(Object.keys(useUndo.getState().entries)).toEqual([id]);
  expect(useSurfaces.getState().undos).toEqual([
    { id: `undo-${id}`, turnId: 't1', anchor: reply?.id, undoId: id },
  ]);
  // This phone says it can (the header of every turn it sends).
  expect(posts()[0]).not.toHaveProperty('undo');
});

test('a new message drops the call the PC held', async () => {
  answer('turns', [202, { turnId: 't1' }], [202, { turnId: 't2' }]);
  const id = '0b9f6a43-5d61-4c39-9a0e-0d55d4a1b002';
  answer('events', events([{ n: 1, type: 'approve', id }, done(2)], 2, true));
  says('a');
  await settle(TICK_MS * 4);
  expect(useChat.getState().approving?.id).toBe(id);
  says('b');
  expect(useChat.getState().approving).toBeNull();
});

test('an answer that was coming when the app was closed is followed', async () => {
  answer('state', [200, { state: 'busy', activeTurnId: 't9' }]);
  await settle(15_000);
  expect(useLink.getState().strayTurn).toBe('t9');
  follow('t9');
  // She talks with this phone, not at the PC: the reply can be stopped.
  expect(useLink.getState().presence.state).toBe('ready');
  answer('events', events([text(1, 'はい。')], 1));
  await settle(TICK_MS * 4);
  expect(useChat.getState().streaming).toMatchObject({ text: 'はい。' });
  answer('events', events([done(2)], 2, true));
  answer(
    'history',
    history(line('b', 'shino', 'はい。'), line('a', 'me', 'ねえ')),
  );
  await settle(TICK_MS * 4);
  expect(texts()).toEqual(['ねえ', 'はい。']);
});

test('a picture goes with the words, and comes back when it is not taken', async () => {
  const photo = {
    name: 'a.jpg',
    mime: 'image/jpeg' as const,
    width: 4,
    height: 3,
    base64: '/9j/AAAA',
  };
  useLink.setState({ pictures: true });
  showPhoto(photo);
  answer('turns', [415, { error: 'no_pictures' }]);
  useChat.getState().send();
  expect(useChat.getState()).toMatchObject({ photo: null, phase: 'sending' });
  await settle();
  expect(useChat.getState()).toMatchObject({
    photo: { data: '/9j/AAAA' },
    messages: [],
    phase: 'idle',
  });
  // She cannot see it: the same picture is not sent over and over.
  says('これ何？');
  expect(posts()).toHaveLength(1);
  useLink.setState({ pictures: true });
  says('これ何？');
  expect(posts()[1]).toMatchObject({ text: 'これ何？', picture: '/9j/AAAA' });
  // As the PC keeps it.
  expect(
    fromLine({
      id: 'a',
      turn: 's',
      from: 'me',
      at: 0,
      text: '（写真を1枚見せた）\nこれ何？',
    }),
  ).toMatchObject({ text: 'これ何？', photo: { data: null } });
});

test('the PC started anew and cannot say yet: asked until it can', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  answer('events', [404, { error: 'unknown_turn' }]);
  answer('history', [503, { error: 'starting' }], [502, '']);
  answer('state', READY);
  says('ただいま');
  await settle();
  expect(useChat.getState().messages[0]).toMatchObject({ note: null });
  const book = history(
    line('b', 'shino', 'はい。'),
    line('a', 'me', 'ただいま'),
  );
  answer('history', book, book);
  await settle(5_000);
  await settle(5_000);
  expect(texts()).toEqual(['ただいま', 'はい。']);
  expect(useChat.getState().phase).toBe('idle');
});

test('the PC is there and cannot read its history: failed, not waiting for ever', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  answer('events', [404, { error: 'unknown_turn' }]);
  for (let i = 0; i < 3; i++) {
    answer('history', [500, { error: 'internal' }]);
    answer('state', READY);
  }
  says('ただいま');
  await settle(5_000);
  await settle(5_000);
  await settle(5_000);
  expect(useChat.getState().messages[0]).toMatchObject({ note: 'failed' });
  expect(useLink.getState().presence.state).toBe('ready');
});

test('words that did not get through stay when the rest is read again', async () => {
  answer('turns', [400, { error: 'invalid' }]);
  says('大事な長い文');
  await settle();
  answer('history', history(line('a', 'me', 'ただいま')));
  await resume(true);
  expect(texts().sort()).toEqual(['ただいま', '大事な長い文'].sort());
  // The PC has them after all: it keeps only what she answered, so once, unmarked.
  answer('history', history(line('b', 'me', '大事な長い文')));
  await resume(true);
  expect(texts()).toEqual(['大事な長い文']);
  expect(useChat.getState().messages[0]).toMatchObject({
    id: 'b',
    note: null,
  });
  // Forgotten there: gone here too.
  answer('history', history());
  await resume(true);
  expect(texts()).toEqual([]);
});

// What a lost turn leaves when the history cannot say whether she kept it.
const lostHere = (words: string, at: number, photo = false) =>
  useChat.setState({
    messages: [...useChat.getState().messages, lost(words, at, photo)],
  });
const lost = (words: string, at: number, photo = false): Mine => ({
  id: `m:${at}`,
  role: 'me',
  text: words,
  photo: photo ? { data: 'AAAA', width: 4, height: 3 } : null,
  at,
  turnId: 't1',
  read: true,
  note: 'failed',
});

test('a lost turn she did answer is no failure once the history can say', async () => {
  const at = Date.now();
  lostHere('おやすみ', at);
  answer(
    'history',
    history(
      line('b', 'shino', 'おやすみなさい。', at + 40_000),
      line('a', 'me', 'おやすみ', at + 40_000),
    ),
  );
  await resume(true);
  expect(texts()).toEqual(['おやすみ', 'おやすみなさい。']);
  expect(useChat.getState().messages[0]).toMatchObject({ id: 'a', note: null });
});

test('the same words said again: the lost one is the nearer line', async () => {
  const at = Date.now() - 120_000;
  lostHere('おやすみ', at);
  // A: the lost one, answered; B: the same words typed again later, answered too.
  answer(
    'history',
    history(
      line('b2', 'shino', 'はい。', at + 100_000),
      line('b', 'me', 'おやすみ', at + 100_000),
      line('a2', 'shino', 'おやすみなさい。', at + 30_000),
      line('a', 'me', 'おやすみ', at + 30_000),
    ),
  );
  await resume(true);
  expect(useChat.getState().messages.map((m) => m.id)).toEqual([
    'a',
    'a2',
    'b',
    'b2',
  ]);
  expect(
    useChat.getState().messages.filter((m) => m.role === 'me' && m.note),
  ).toEqual([]);
});

test('the same words lost twice: the later, answered, takes the line', async () => {
  const at = Date.now() - 60_000;
  // A was never answered; C, typed again, was answered and lost on the way back.
  lostHere('おやすみ', at);
  lostHere('おやすみ', at + 30_000);
  answer(
    'history',
    history(
      line('c2', 'shino', 'おやすみなさい。', at + 50_000),
      line('c', 'me', 'おやすみ', at + 50_000),
    ),
  );
  await resume(true);
  expect(
    useChat.getState().messages.map((m) => [m.id, m.role === 'me' && m.note]),
  ).toEqual([
    [`m:${at}`, 'failed'],
    ['c', null],
    ['c2', false],
  ]);
});

test('words lost before they were said are not a line from earlier', async () => {
  const at = Date.now();
  lostHere('おやすみ', at);
  // The same words, answered five minutes before: another exchange.
  answer('history', history(line('a', 'me', 'おやすみ', at - 300_000)));
  await resume(true);
  expect(
    useChat.getState().messages.map((m) => [m.id, m.role === 'me' && m.note]),
  ).toEqual([
    ['a', null],
    [`m:${at}`, 'failed'],
  ]);
});

test('a history that only fails does not make her unreachable', async () => {
  answer('history', [500, {}], [500, {}], [500, {}]);
  void resume();
  await settle(5_000);
  await settle(5_000);
  expect(useLink.getState().presence.state).toBe('ready');
});

test('the same words twice: one kept is not two', async () => {
  answer('turns', [202, { turnId: 't1' }], [202, { turnId: 't2' }]);
  answer('events', events([text(1, 'はい。'), done(2)], 2, true));
  says('うん');
  await settle(TICK_MS * 6);
  answer('events', [404, { error: 'unknown_turn' }]);
  answer('history', history(line('a', 'me', 'うん')));
  says('うん');
  await settle();
  expect(useChat.getState().messages[2]).toMatchObject({
    text: 'うん',
    note: 'failed',
  });
});

test('the history did not answer: it is asked again', async () => {
  answer('history', [502, '']);
  void resume();
  await settle();
  answer('history', history(line('a', 'me', 'ただいま')));
  await settle(5_000);
  expect(texts()).toEqual(['ただいま']);
});

test('another link: the old one is not asked or believed any more', async () => {
  says('ただいま');
  useChat.getState().type('それと');
  await useLink.getState().connect('other.example.ts.net', '01234567', 'a');
  expect(useChat.getState()).toMatchObject({
    messages: [],
    phase: 'idle',
    draft: 'ただいま\nそれと',
  });
  answer('turns', [401, { error: 'unauthorized' }]);
  await settle();
  expect(useLink.getState().status).toBe('linked');
});

test('nobody is asked how she is while the app is out of sight', async () => {
  setShown(false);
  checkNow();
  await settle(60_000);
  const before = asked.length;
  await settle(10 * 60_000);
  expect(asked).toHaveLength(before);
  setShown(true);
  await settle();
  expect(asked).toHaveLength(before + 1);
});

test('the PC started anew: the turn ends as failed', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  answer('events', [404, { error: 'unknown_turn' }]);
  answer('history', history());
  says('ただいま');
  await settle();
  expect(useChat.getState()).toMatchObject({ phase: 'idle', streaming: null });
  expect(useChat.getState().messages[0]).toMatchObject({ note: 'failed' });
});

test('removed on the PC: the link is gone and the words are kept', async () => {
  answer('turns', [401, { error: 'unauthorized' }]);
  says('ただいま');
  await settle();
  expect(useLink.getState().status).toBe('removed');
  expect(useChat.getState()).toMatchObject({
    draft: 'ただいま',
    phase: 'idle',
  });
  const before = asked.length;
  await settle(60_000);
  expect(asked).toHaveLength(before);
});

test('unreachable from the second miss, and back by itself', async () => {
  answer('state', [502, ''], [502, '']);
  await settle(15_000);
  expect(useLink.getState().presence.state).toBe('ready');
  await settle(1000);
  expect(useLink.getState().presence.state).toBe('unreachable');
  answer('state', [200, { state: 'busy' }]);
  await settle(5000);
  expect(useLink.getState().presence.state).toBe('busy');
  // A turn on the PC is looked at more often.
  answer('state', READY);
  await settle(3000);
  expect(useLink.getState().presence.state).toBe('ready');
});

// --- Surfaces (A2UI) ---

const surfaces = () => useSurfaces.getState().surfaces;
const uiPage = fixture.uiEvents;
// Her answer with the contract sample's surface in it.
async function pickerShown() {
  answer('turns', [202, { turnId: 't1' }]);
  answer(
    'events',
    events(uiPage.events.slice(0, 2), 2),
    events([done(3)], 3, true),
  );
  says('夕ごはん');
  // Not under her reply until it is whole.
  await settle();
  expect(surfaces()).toHaveLength(1);
  await settle(TICK_MS * 30);
  const { messages } = useChat.getState();
  const reply = messages[messages.length - 1];
  expect(reply).toMatchObject({ role: 'shino', text: 'どれにしますか。' });
  expect(surfaces()[0]).toMatchObject({ turnId: 't1', anchor: reply?.id });
}
const press = (at = new Date()) => {
  const menu = surfaces()[0];
  if (!menu) throw new Error('no surface');
  const ok = menu.components.get('ok') as Component;
  const sent = actionOf(menu, ok, [], 'これにする', at);
  if (!sent) throw new Error('nothing to send');
  act(sent.text, sent.action);
  return sent.action;
};

test('a button of a surface sends a turn of its own, as typed words are sent', async () => {
  await pickerShown();
  writeData('menu', ['choice'], ['curry']);
  answer('turns', [202, { turnId: 't2' }]);
  answer(
    'events',
    events(
      [
        text(1, 'カレーですね。'),
        {
          n: 2,
          type: 'ui',
          messages: [
            {
              version: '1.0',
              updateComponents: {
                surfaceId: 'menu',
                components: [
                  { id: 'okText', component: 'Text', text: '送りました' },
                ],
              },
            },
          ],
        },
        done(3),
      ],
      3,
      true,
    ),
  );
  const action = press(new Date('2026-12-15T00:00:00.000Z'));
  expect(posts()[1]).toEqual({
    ...fixture.turnWithAction.request,
    clientTurnId: expect.any(String),
    // What this phone can draw (no host here: no apps).
    can: { ui: 'shino-1', self: 1 },
  });
  expect(action).toEqual(fixture.turnWithAction.request.action);
  // While it goes, nothing else is sent.
  press();
  expect(posts()).toHaveLength(2);
  await settle(TICK_MS * 30);
  expect(texts()).toEqual([
    '夕ごはん',
    'どれにしますか。',
    'これにする',
    'カレーですね。',
  ]);
  expect(useChat.getState().messages[2]).toMatchObject({
    read: true,
    action: { name: 'pick' },
  });
  // Changed where it is: still under the first reply.
  const [menu] = surfaces();
  expect(menu?.components.get('okText')?.text).toBe('送りました');
  expect(menu?.anchor).toBe(useChat.getState().messages[1]?.id);
});

test('a button refused: not put in the message box; an old PC: not sent', async () => {
  await pickerShown();
  answer('turns', [409, { error: 'busy' }]);
  press();
  await settle();
  expect(texts()).toEqual(['夕ごはん', 'どれにしますか。']);
  expect(useChat.getState().draft).toBe('');
  expect(useUi.getState().said).toBe(
    'ボタン操作の送信に失敗しました（HTTP 409 busy）',
  );

  useLink.setState({ presence: { state: 'ready' } });
  answer('turns', [400, { error: 'bad_request' }]);
  press();
  await settle();
  expect(useChat.getState().messages[2]).toMatchObject({
    text: 'これにする',
    note: 'failed',
    cause: 'refused',
  });
  expect(useChat.getState().phase).toBe('idle');
});

test('an action too big is not sent at all', async () => {
  await pickerShown();
  const big: Action = {
    name: 'pick',
    surfaceId: 'menu',
    sourceComponentId: 'ok',
    timestamp: new Date().toISOString(),
    context: { words: 'あ'.repeat(4000) },
  };
  act('これにする', big);
  await settle();
  expect(posts()).toHaveLength(1);
  expect(useChat.getState().messages[2]).toMatchObject({ note: 'failed' });
  expect(useChat.getState().phase).toBe('idle');
});

test('forgetting the turn takes its surface too; a new link takes them all', async () => {
  await pickerShown();
  answer('turns', [202, { turnId: 't2' }]);
  answer(
    'events',
    events(
      [
        { n: 1, type: 'forgotten', turnId: 't1' },
        text(2, '忘れました。'),
        done(3),
      ],
      3,
      true,
    ),
  );
  says('今の忘れて');
  await settle(TICK_MS * 20);
  expect(surfaces()).toEqual([]);

  await pickerShown();
  resetChat();
  expect(surfaces()).toEqual([]);
});

test('a button with only spaces for words sends its action name', async () => {
  await pickerShown();
  answer('turns', [202, { turnId: 't2' }]);
  act('   ', {
    name: 'pick',
    surfaceId: 'menu',
    sourceComponentId: 'ok',
    timestamp: new Date().toISOString(),
    context: {},
  });
  expect(posts()[1]?.text).toBe('pick');
});

test('an action too big is not offered again', async () => {
  await pickerShown();
  act('これにする', {
    name: 'pick',
    surfaceId: 'menu',
    sourceComponentId: 'ok',
    timestamp: new Date().toISOString(),
    context: { words: 'あ'.repeat(4000) },
  });
  const failed = useChat.getState().messages[2] as Mine;
  expect(canResend(failed)).toBe(false);
  useChat.getState().resend(failed.id);
  await settle();
  expect(posts()).toHaveLength(1);
});

test('read anew from the history: a surface follows its words', async () => {
  await pickerShown();
  const [mine, reply] = useChat.getState().messages;
  const at = reply?.at ?? Date.now();
  // The history names the same exchange otherwise.
  answer(
    'history',
    history(
      line('h2', 'shino', 'どれにしますか。', at),
      line('h1', 'me', mine?.role === 'me' ? mine.text : '', at),
    ),
  );
  void resume(true);
  await settle();
  expect(texts()).toEqual(['夕ごはん', 'どれにしますか。']);
  expect(surfaces()[0]).toMatchObject({ anchor: 'h2', turnId: 's1_1' });

  // Words the history keeps otherwise: the surface stays as it was.
  answer('history', history(line('h3', 'shino', 'ほかの言葉', at)));
  void resume(true);
  await settle();
  expect(surfaces()[0]).toMatchObject({ anchor: 'h2' });
});

// A reply of hers with surfaces, as the screen has it after the turn.
const reply = (id: string, words: string, at: number) =>
  ({ id, role: 'shino', text: words, at, turnId: id, stopped: false }) as const;
const made = (surfaceId: string, anchor: string) =>
  applyUi([{ version: '1.0', createSurface: { surfaceId } }], {
    turnId: anchor,
    anchor,
  });

test('two surfaces of one reply both follow it', async () => {
  const at = Date.now();
  useChat.setState({ messages: [reply('m:a', 'どうぞ', at)] });
  made('one', 'm:a');
  made('two', 'm:a');
  answer('history', history(line('h1', 'shino', 'どうぞ', at)));
  void resume(true);
  await settle();
  expect(surfaces().map((x) => [x.id, x.anchor])).toEqual([
    ['one', 'h1'],
    ['two', 'h1'],
  ]);
});

test('the same words in two turns: each surface goes to the nearest', async () => {
  const at = Date.now() - 120_000;
  useChat.setState({
    messages: [reply('m:a', 'はい。', at), reply('m:b', 'はい。', at + 60_000)],
  });
  made('late', 'm:b');
  made('early', 'm:a');
  answer(
    'history',
    history(
      line('h2', 'shino', 'はい。', at + 61_000),
      line('h1', 'shino', 'はい。', at + 1_000),
    ),
  );
  void resume(true);
  await settle();
  expect(surfaces().map((x) => [x.id, x.anchor])).toEqual([
    ['late', 'h2'],
    ['early', 'h1'],
  ]);
});

test('forgotten through the history: its surface goes with the line', async () => {
  await pickerShown();
  const at = Date.now();
  answer('history', history(line('h2', 'shino', 'どれにしますか。', at)));
  void resume(true);
  await settle();
  expect(surfaces()[0]?.anchor).toBe('h2');
  answer('forget', [200, { done: true, lines: ['h2'], memories: 0 }]);
  answer('history', history());
  await forget({ line: 'h2' });
  await settle();
  expect(surfaces()).toEqual([]);
});

test('a reply read while the app is out of sight says so', async () => {
  setShown(false);
  follow('t1');
  await settle();
  // Asked while out of sight; then the app is in front again.
  setShown(true);
  answer('events', events([text(1, 'おかえりなさい。')], 1));
  await settle();
  answer('events', events([done(2)], 2, true));
  await settle(TICK_MS * 30);
  expect(
    asked.filter((a) => a.route === 'events').map((a) => a.url.split('?')[1]),
  ).toEqual(['after=0&shown=0', 'after=1']);
});

// --- Mini-apps ---

test('an app she was asked for: a card under her reply, its job followed to its end', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  answer(
    'events',
    events(
      [
        text(1, '作ってみますね。'),
        { n: 2, type: 'app', op: 'new', name: '家計簿', job: 'j_1' },
      ],
      2,
    ),
    events([done(3)], 3, true),
  );
  says('家計簿を作って');
  await settle(TICK_MS * 30);
  const { messages } = useChat.getState();
  const reply = messages[messages.length - 1];
  expect(useSurfaces.getState().cards).toEqual([
    {
      id: 'app-t1-2',
      turnId: 't1',
      anchor: reply?.id,
      op: 'new',
      name: '家計簿',
      appId: null,
      job: 'j_1',
    },
  ]);
  const writing = {
    job: 'j_1',
    op: 'new',
    name: '家計簿',
    id: null,
    state: 'writing',
    at: '2026-12-16T05:00:00.000Z',
    turnId: 't1',
  };
  answer('jobs', [200, writing]);
  await settle();
  expect(useApps.getState().jobs.j_1).toMatchObject({ state: 'writing' });
  answer('jobs', [200, { ...writing, state: 'done', id: 'a_k3f9x2m1' }]);
  await settle(4_000);
  expect(useApps.getState().jobs.j_1).toMatchObject({
    state: 'done',
    id: 'a_k3f9x2m1',
  });
  // Done: asked no more.
  const jobs = asked.filter((a) => a.route === 'jobs').length;
  await settle(20_000);
  expect(asked.filter((a) => a.route === 'jobs').length).toBe(jobs);
});

const fromApp = (over: object = {}) => ({
  req: 1,
  appId: 'a_k3f9x2m1',
  name: '家計簿',
  version: 3,
  text: '今月の\n合計は？',
  data: { month: '2026-12' },
  ...over,
});

test("an app's words: a turn of their own, shown as from the app", async () => {
  expect(sendFromApp(fromApp())).toBe('ok');
  expect(useChat.getState().messages[0]).toMatchObject({
    role: 'me',
    text: '家計簿から: 今月の 合計は？',
  });
  // Nothing else while it goes.
  expect(sendFromApp(fromApp())).toBe('busy');
  answer('turns', [202, { turnId: 't1' }]);
  await settle();
  expect(posts()[0]).toEqual({
    clientTurnId: expect.any(String),
    text: '今月の 合計は？',
    app: { id: 'a_k3f9x2m1', version: 3, data: { month: '2026-12' } },
    can: { ui: 'shino-1', self: 1 },
  });
  answer('events', events([text(1, '3,200円です。'), done(2)], 2, true));
  await settle(TICK_MS * 30);
  expect(texts()).toEqual(['家計簿から: 今月の 合計は？', '3,200円です。']);
});

test("an app's words she cannot take now, and words that are not to be sent", async () => {
  expect(sendFromApp(fromApp({ text: ' \n ' }))).toBe('invalid');
  expect(sendFromApp(fromApp({ version: 0 }))).toBe('invalid');
  expect(sendFromApp(fromApp({ data: { a: 'x'.repeat(3_000) } }))).toBe(
    'invalid',
  );
  useLink.setState({ presence: { state: 'sleeping' } });
  expect(sendFromApp(fromApp())).toBe('sleeping');
  useLink.setState({ presence: { state: 'busy' } });
  expect(sendFromApp(fromApp())).toBe('busy');
  expect(useChat.getState().messages).toEqual([]);
  // Refused by the PC: taken back, with a word, and nothing into the message box.
  useLink.setState({ presence: { state: 'ready' } });
  expect(sendFromApp(fromApp({ text: 'x'.repeat(250) }))).toBe('ok');
  answer('turns', [409, { error: 'busy' }]);
  await settle();
  expect(useChat.getState().messages).toEqual([]);
  expect(useChat.getState().draft).toBe('');
  expect(useUi.getState().said).toBe(
    '「家計簿」からの送信に失敗しました（HTTP 409 busy）',
  );
});

// --- Jobs (J1): a turn waits its place while the PC is busy ---

test('a turn the PC queues shows 順番待ち with its place until it starts', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  answer(
    'events',
    events([{ n: 1, type: 'queued', position: 2 }], 1),
    events([{ n: 2, type: 'queued', position: 1 }], 2),
  );
  says('お願い');
  await settle(TICK_MS * 4);
  expect(useChat.getState().streaming).toMatchObject({ queued: 1 });
  answer('events', events([{ n: 3, type: 'started' }, text(4, 'はい。')], 4));
  await settle(TICK_MS * 4);
  expect(useChat.getState().streaming).toMatchObject({
    queued: null,
    full: 'はい。',
  });
  // Not a place: nothing is shown for a position that is not one.
  answer('events', events([done(5)], 5, true));
  await settle(TICK_MS * 4);
});

test('with the module a busy PC is still talked to; without it, as before', async () => {
  useLink.setState({ presence: { state: 'busy' } });
  expect(canTalk({ phase: 'idle' }, useLink.getState())).toBe(false);
  rs.stubGlobal('NativeModules', { ShinoJob: { press: () => {} } });
  const props = lynx.__globalProps;
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.8.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  try {
    expect(canTalk({ phase: 'idle' }, useLink.getState())).toBe(true);
    expect(phoneCan().jobs).toBe(1);
  } finally {
    lynx.__globalProps = props;
    rs.unstubAllGlobals();
  }
  expect(phoneCan().jobs).toBeUndefined();
});
