import { expect, test } from '@rstest/core';

import {
  canHeader,
  type Fetch,
  oneLine,
  openDoor,
  type TurnEvent,
} from '../door/client';
import fixture from './fixtures/apps-v1.json';

// The mini-apps' part of the contract (docs/connection.md, 「道具」), against the shared samples.

const BASE = 'https://my-pc.example.ts.net';
type Asked = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

function answering(status: number, body: unknown) {
  const asked: Asked[] = [];
  const fetch: Fetch = async (url, init) => {
    asked.push({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    return {
      status,
      text: async () =>
        typeof body === 'string' ? body : JSON.stringify(body),
    };
  };
  return { fetch, asked };
}
const CAN = fixture.can.body as { ui: 'shino-1'; apps: 1 };

test('what the phone can is said in a header, and with each turn', async () => {
  expect(canHeader(CAN)).toBe(fixture.can.header);
  expect(canHeader({ ui: 'shino-1' })).toBe(fixture.can.uiOnly.header);
  expect(canHeader({})).toBe('');

  const state = answering(200, { state: 'ready' });
  await openDoor(state.fetch, BASE, 'token', CAN).state();
  expect(state.asked[0]?.headers['X-Shino-Can']).toBe('ui=shino-1;apps=1');
  const notices = answering(200, { notices: [], before: null, unseen: 0 });
  await openDoor(notices.fetch, BASE, 'token', CAN).notices();
  expect(notices.asked[0]?.headers['X-Shino-Can']).toBe('ui=shino-1;apps=1');
  // Not on the other routes.
  const book = answering(200, { days: [] });
  await openDoor(book.fetch, BASE, 'token', CAN).days();
  expect(book.asked[0]?.headers['X-Shino-Can']).toBeUndefined();
  // An app that says nothing (as an older one).
  const old = answering(200, { state: 'ready' });
  await openDoor(old.fetch, BASE, 'token').state();
  expect(old.asked[0]?.headers['X-Shino-Can']).toBeUndefined();

  const { request, response } = fixture.appSend;
  const sent = answering(202, response);
  const door = openDoor(sent.fetch, BASE, 'token', CAN);
  expect(
    await door.post(
      request.clientTurnId,
      request.text,
      undefined,
      undefined,
      request.app,
    ),
  ).toEqual(response);
  expect(sent.asked[0]?.body).toEqual(request);
  // A typed turn says it too.
  const typed = answering(202, response);
  await openDoor(typed.fetch, BASE, 'token', CAN).post('c-00000001', 'x');
  expect(typed.asked[0]?.body).toEqual({
    clientTurnId: 'c-00000001',
    text: 'x',
    can: CAN,
  });
});

test('the PC says whether it has apps, and whether one is being made', async () => {
  const a = await openDoor(
    answering(200, fixture.stateWithApps).fetch,
    BASE,
    't',
  ).state();
  expect(typeof a === 'object' && a.apps).toEqual({ writing: true });
  const b = await openDoor(
    answering(200, { state: 'ready', apps: 'yes' }).fetch,
    BASE,
    't',
  ).state();
  expect(typeof b === 'object' && b.apps).toBeNull();
});

test('the list of apps, and the job going on', async () => {
  const { fetch, asked } = answering(200, fixture.list.response);
  const apps = await openDoor(fetch, BASE, 'token').apps();
  expect(asked[0]?.url).toBe(`${BASE}/v1/apps`);
  expect(asked[0]?.method).toBe('GET');
  if (typeof apps !== 'object') throw new Error(String(apps));
  expect(apps.apps.map((a) => [a.id, a.version, a.previous, a.opened])).toEqual(
    [
      ['a_k3f9x2m1', 3, 2, Date.parse('2026-12-16T04:00:00.000Z')],
      ['a_0q8w7e6r', 1, null, null],
    ],
  );
  expect(apps.job).toMatchObject({
    job: 'j_0b0c0d0e0001',
    state: 'writing',
    id: null,
    why: null,
  });
  expect(
    await openDoor(answering(200, fixture.list.empty).fetch, BASE, 't').apps(),
  ).toEqual({ apps: [], job: null });
  // What is not an app is left out: a bad id, no name, version 0.
  const odd = await openDoor(
    answering(200, {
      apps: [
        { ...fixture.list.response.apps[0], id: '../v1/state' },
        { ...fixture.list.response.apps[0], name: 3 },
        { ...fixture.list.response.apps[0], version: 0 },
        {
          ...fixture.list.response.apps[1],
          name: '家\u202e計\n簿',
          summary: 'a\u2066b',
        },
      ],
      job: { job: '../x', state: 'writing' },
    }).fetch,
    BASE,
    't',
  ).apps();
  expect(odd).toMatchObject({ apps: [{ name: '家計 簿', summary: 'ab' }] });
  expect(typeof odd === 'object' && odd.job).toBeNull();
  for (const [status, error, want] of fixture.refusals)
    expect(
      await openDoor(
        answering(Number(status), { error }).fetch,
        BASE,
        't',
      ).apps(),
    ).toBe(want);
  expect(await openDoor(answering(404, '<html>').fetch, BASE, 't').apps()).toBe(
    'lost',
  );
});

test('an app goes, or goes back to the version before', async () => {
  const gone = answering(200, {});
  expect(await openDoor(gone.fetch, BASE, 't').deleteApp('a_k3f9x2m1')).toBe(
    'done',
  );
  expect(gone.asked[0]).toMatchObject({
    url: `${BASE}/v1/apps/a_k3f9x2m1`,
    method: 'DELETE',
  });
  expect(
    await openDoor(
      answering(404, { error: 'unknown' }).fetch,
      BASE,
      't',
    ).deleteApp('a_k3f9x2m1'),
  ).toBe('unknown');

  const back = answering(200, fixture.previous.response);
  const info = await openDoor(back.fetch, BASE, 't').previousApp('a_k3f9x2m1');
  expect(back.asked[0]).toMatchObject({
    url: `${BASE}/v1/apps/a_k3f9x2m1/previous`,
    method: 'POST',
  });
  expect(info).toMatchObject({ version: 2, previous: 3 });
  const { status, body } = fixture.previous.none;
  expect(
    await openDoor(answering(status, body).fetch, BASE, 't').previousApp(
      'a_k3f9x2m1',
    ),
  ).toBe('no-previous');
});

test('a job is asked after, and stopped', async () => {
  const done = answering(200, fixture.jobs.done);
  expect(
    await openDoor(done.fetch, BASE, 't').job('j_0b0c0d0e0001'),
  ).toMatchObject({ state: 'done', id: 'a_p0m0d0r0' });
  expect(done.asked[0]?.url).toBe(`${BASE}/v1/apps/jobs/j_0b0c0d0e0001`);
  expect(
    await openDoor(answering(200, fixture.jobs.failed).fetch, BASE, 't').job(
      'j_0b0c0d0e0002',
    ),
  ).toMatchObject({ state: 'failed', why: 'budget', op: 'revise' });
  expect(
    await openDoor(answering(404, { error: 'unknown' }).fetch, BASE, 't').job(
      'j_x',
    ),
  ).toBe('unknown');
  const stop = answering(200, {});
  expect(await openDoor(stop.fetch, BASE, 't').cancelJob('j_x')).toBe(true);
  expect(stop.asked[0]).toMatchObject({
    url: `${BASE}/v1/apps/jobs/j_x/cancel`,
    method: 'POST',
  });
});

test('a reminder from a surface', async () => {
  const { request, response } = fixture.remind;
  const { fetch, asked } = answering(201, response);
  expect(
    await openDoor(fetch, BASE, 't').remind({
      requestId: request.requestId,
      text: request.text,
      at: request.at,
      surface: request.from.surface,
    }),
  ).toEqual({ at: Date.parse(response.at) });
  expect(asked[0]).toMatchObject({
    url: `${BASE}/v1/reminders`,
    method: 'POST',
    body: request,
  });
  for (const [status, error, want] of fixture.remind.refusals)
    expect(
      await openDoor(
        answering(Number(status), { error }).fetch,
        BASE,
        't',
      ).remind({ requestId: 'x', text: 'x', at: 'x', surface: 'x' }),
    ).toBe(want);
});

test("the turn's app events: only what can be shown", async () => {
  const page = await openDoor(
    answering(200, fixture.appEvents).fetch,
    BASE,
    't',
  ).events('t', 0);
  if (typeof page !== 'object') throw new Error(String(page));
  const apps = page.events.filter(
    (e): e is TurnEvent & { type: 'app' } => e.type === 'app',
  );
  expect(apps).toEqual([
    {
      n: 2,
      type: 'app',
      op: 'new',
      name: '家計簿',
      id: null,
      job: 'j_0b0c0d0e0003',
    },
    {
      n: 3,
      type: 'app',
      op: 'open',
      name: '家計簿',
      id: 'a_k3f9x2m1',
      job: null,
    },
  ]);
});

test('an app notice', async () => {
  const page = await openDoor(
    answering(200, { notices: [fixture.appNotice], before: null, unseen: 1 })
      .fetch,
    BASE,
    't',
  ).notices();
  if (typeof page !== 'object') throw new Error(String(page));
  expect(page.notices[0]).toMatchObject({
    kind: 'app',
    appId: 'a_p0m0d0r0',
    job: 'j_0b0c0d0e0001',
  });
});

test('one line: no breaks, no control or direction marks, not too long', () => {
  expect(oneLine(' a\nb\r\n\tc\u2028d ', 100)).toBe('a b c d');
  expect(oneLine('a\u202eb\u2066c\u200fd', 100)).toBe('abcd');
  expect(oneLine('\u0000x\u0007y\u009f', 100)).toBe('x y');
  expect(oneLine('あいうえお', 3)).toBe('あいう');
  // Never half of a pair.
  expect(oneLine('ab😀', 3)).toBe('ab');
});
