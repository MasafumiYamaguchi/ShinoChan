import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';

import { resetChat, TICK_MS, useChat } from '../state/chat';
import { checkNow, resetLink, useLink } from '../state/link';

// The conversation against a scripted PC: each request takes the next answer queued for
// its route, and waits when there is none (as a long request does).

type Answer = [status: number, body: unknown];
type Route = 'state' | 'turns' | 'events' | 'cancel';
let queues: Record<Route, Answer[]>;
let waiting: Record<Route, ((a: Answer) => void)[]>;
let asked: {
  route: Route | 'pair';
  url: string;
  body: Record<string, string>;
}[];
const realFetch = lynx.fetch;

const routeOf = (url: string) =>
  (/\/(pair|state|turns|events|cancel)(\?|$)/.exec(url)?.[1] ?? '') as
    | Route
    | 'pair';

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
  queues = { state: [READY], turns: [], events: [], cancel: [] };
  waiting = { state: [], turns: [], events: [], cancel: [] };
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

test('the PC started anew: the turn ends as failed', async () => {
  answer('turns', [202, { turnId: 't1' }]);
  answer('events', [404, { error: 'unknown_turn' }]);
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
