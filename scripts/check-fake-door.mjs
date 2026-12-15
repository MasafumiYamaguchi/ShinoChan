// Checks scripts/fake-door.mjs against the contract the app is written to.
//   node scripts/check-fake-door.mjs
import assert from 'node:assert/strict';

import { createDoor } from './fake-door.mjs';

const sends = [];
const { server, code } = createDoor({
  holdMs: 300,
  unseenReplyMs: 300,
  log: (line) => {
    if (line.startsWith('would send '))
      sends.push(JSON.parse(line.slice(11).split(' to ')[0]));
  },
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
let token = '';
const call = async (method, path, body) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const follow = async (id) => {
  const events = [];
  let after = 0;
  let done = false;
  while (!done) {
    const r = await call('GET', `/v1/turns/${id}/events?after=${after}`);
    assert.equal(r.status, 200);
    events.push(...r.body.events);
    after = r.body.next;
    done = r.body.done;
  }
  return events;
};

try {
  assert.equal((await call('GET', '/v1/state')).status, 401);
  const wrong = code === '00000000' ? '11111111' : '00000000';
  assert.equal(
    (await call('POST', '/v1/pair', { code: wrong, deviceName: 'check' }))
      .status,
    403,
  );
  assert.equal((await call('POST', '/v1/pair', { code })).status, 400);
  const pair = await call('POST', '/v1/pair', { code, deviceName: 'check' });
  assert.equal(pair.status, 200);
  assert.equal(
    (await call('POST', '/v1/pair', { code, deviceName: 'check' })).status,
    429,
  );
  token = 'x'.repeat(43);
  assert.equal((await call('GET', '/v1/state')).status, 401);
  token = pair.body.token;
  assert.deepEqual((await call('GET', '/v1/state')).body, {
    state: 'ready',
    pictures: true,
    notices: 0,
    push: 'on',
  });

  const sent = { clientTurnId: 'check-0001', text: 'ただいま' };
  const first = await call('POST', '/v1/turns', sent);
  assert.equal(first.status, 202);
  const again = await call('POST', '/v1/turns', sent);
  assert.equal(again.status, 200);
  assert.equal(again.body.turnId, first.body.turnId);
  const other = await call('POST', '/v1/turns', {
    clientTurnId: 'check-0002',
    text: 'x',
  });
  assert.equal(other.status, 409);
  assert.equal((await call('GET', '/v1/state')).body.state, 'busy');
  const events = await follow(first.body.turnId);
  assert.deepEqual(
    events.map((e) => [e.n, e.type]),
    [
      [1, 'thinking'],
      [2, 'text'],
      [3, 'text'],
      [4, 'done'],
    ],
  );
  // Read again from the start: nothing is lost by a dropped connection.
  assert.deepEqual(await follow(first.body.turnId), events);

  const long = await call('POST', '/v1/turns', {
    clientTurnId: 'check-0003',
    text: 'wait 1',
  });
  assert.equal(long.status, 202);
  const cancel = `/v1/turns/${long.body.turnId}/cancel`;
  assert.equal((await call('POST', cancel, {})).status, 202);
  assert.equal((await follow(long.body.turnId)).at(-1).reason, 'cancelled');
  assert.equal((await call('POST', cancel, {})).status, 200);

  assert.equal((await call('GET', '/v1/turns/none/events')).status, 404);
  // The words that make something else happen.
  const say = async (n, text) => {
    const r = await call('POST', '/v1/turns', {
      clientTurnId: `check-word-${n}`,
      text,
    });
    assert.equal(r.status, 202);
    return { id: r.body.turnId, events: await follow(r.body.turnId) };
  };
  const silent = await say(1, 'silent');
  assert.deepEqual(
    silent.events.map((e) => e.type),
    ['thinking', 'silent', 'done'],
  );
  const forgot = await say(2, 'forget');
  assert.deepEqual(forgot.events[0], {
    n: 1,
    type: 'forgotten',
    turnId: silent.id,
  });
  const shown = await call('POST', '/v1/turns', {
    clientTurnId: 'check-photo',
    text: '',
    picture: '/9j/AAAA',
  });
  assert.equal(shown.status, 202);
  await follow(shown.body.turnId);
  const kept = (await call('GET', '/v1/history?limit=2')).body.lines[1];
  assert.equal(kept.text, '（写真を1枚見せた）');
  assert.notEqual(kept.turn, shown.body.turnId);
  const notOne = { clientTurnId: 'check-photo2', text: '', picture: 'GIF8' };
  assert.equal((await call('POST', '/v1/turns', notOne)).status, 400);
  // A surface (A2UI v1.0), and its button's action as a turn of its own.
  const ui = await say(5, 'ui');
  assert.deepEqual(
    ui.events.map((e) => e.type),
    ['thinking', 'text', 'ui', 'done'],
  );
  const [made] = ui.events[2].messages;
  assert.equal(made.version, '1.0');
  const { surfaceId, components } = made.createSurface;
  assert.ok(components.some((c) => c.id === 'root'));
  const submit = components.find((c) => c.id === 'submit');
  assert.equal(submit.action.event.name, 'order');
  const action = {
    name: 'order',
    surfaceId,
    sourceComponentId: 'submit',
    timestamp: new Date().toISOString(),
    context: { name: 'しの', kind: ['curry'] },
  };
  const pressed = await call('POST', '/v1/turns', {
    clientTurnId: 'check-action',
    text: '注文する',
    action,
  });
  assert.equal(pressed.status, 202);
  const answered = await follow(pressed.body.turnId);
  assert.deepEqual(
    answered.map((e) => e.type),
    ['thinking', 'text', 'ui', 'done'],
  );
  assert.match(answered[1].text, /order/);
  assert.deepEqual(
    answered[2].messages.map((m) => Object.keys(m).sort()),
    [
      ['updateComponents', 'version'],
      ['updateDataModel', 'version'],
    ],
  );
  assert.equal(answered[2].messages[0].updateComponents.surfaceId, surfaceId);
  for (const [n, body] of [
    [1, { text: '', action }],
    [2, { text: 'x', action, picture: '/9j/AAAA' }],
    [3, { text: 'x', action: 'order' }],
    [4, { text: 'x', action: { ...action, name: '' } }],
    [
      5,
      { text: 'x', action: { ...action, context: { a: 'あ'.repeat(4000) } } },
    ],
  ])
    assert.equal(
      (
        await call('POST', '/v1/turns', {
          clientTurnId: `check-action-${n}`,
          ...body,
        })
      ).status,
      400,
    );
  assert.equal((await say(3, 'fail')).events.at(-1).reason, 'failed');
  await say(4, 'sleep 1');
  const asleep = await call('GET', '/v1/state');
  assert.equal(asleep.body.state, 'sleeping');
  assert.ok(Date.parse(asleep.body.until) > Date.now() - 1000);
  const refused = { clientTurnId: 'check-0005', text: 'x' };
  assert.equal((await call('POST', '/v1/turns', refused)).status, 423);
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await call('GET', '/v1/state')).body.state, 'ready');

  // The book: what was said above is in it, newest first, page by page.
  const page1 = (await call('GET', '/v1/history?limit=2')).body;
  assert.equal(page1.lines.length, 2);
  const page2 = (
    await call('GET', `/v1/history?limit=2&before=${page1.before}`)
  ).body;
  assert.ok(page1.lines.every((a) => page2.lines.every((b) => a.id !== b.id)));
  assert.equal((await call('GET', '/v1/history?limit=0')).status, 400);
  const days = (await call('GET', '/v1/days')).body.days;
  assert.equal(days.length, 3);
  const old = (await call('GET', `/v1/history?day=${days[1].day}`)).body;
  assert.equal(old.lines.length, days[1].lines);
  const facts = (await call('GET', '/v1/memories')).body.memories;
  const oneFact = { memory: facts[0].id };
  assert.deepEqual((await call('POST', '/v1/forget', oneFact)).body, {
    done: true,
    lines: [],
    memories: 1,
  });
  assert.equal((await call('POST', '/v1/forget', oneFact)).status, 404);
  const left = (await call('GET', '/v1/memories')).body.memories;
  assert.deepEqual(
    left.map((m) => m.id),
    facts.slice(1).map((m) => m.id),
  );
  const found = await call('POST', '/v1/search', { text: 'カレー' });
  assert.equal(found.body.lines.length, 3);
  const gone = await call('POST', '/v1/forget', {
    line: found.body.lines[0].id,
  });
  assert.equal(gone.body.lines.length, 2);
  const again2 = { line: found.body.lines[0].id };
  assert.equal((await call('POST', '/v1/forget', again2)).status, 404);
  assert.equal((await call('GET', '/v1/memories')).body.memories.length, 0);
  assert.equal((await call('GET', '/v1/usage')).body.app.limit, 1000);

  const tooLong = { clientTurnId: 'check-0004', text: 'あ'.repeat(2001) };
  assert.equal((await call('POST', '/v1/turns', tooLong)).status, 413);
  const short = { clientTurnId: 'a', text: 'x' };
  assert.equal((await call('POST', '/v1/turns', short)).status, 400);
  const page = await fetch(`${base}/v1/state`, {
    headers: { authorization: `Bearer ${token}`, origin: 'http://a.example' },
  });
  assert.equal(page.status, 403);
  await assert.rejects(call('GET', '/__spike/drop'));

  // Notifications (docs/connection.md, 「通知」).
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  assert.deepEqual((await call('POST', '/v1/push/test')).body, {
    error: 'no_token',
  });
  const fcm = { service: 'fcm', token: 'fAkEtOkEn0000000000:APA91bFake_-.0' };
  assert.equal((await call('PUT', '/v1/push', { ...fcm, x: 1 })).status, 400);
  assert.equal(
    (await call('PUT', '/v1/push', { ...fcm, token: 'short' })).status,
    400,
  );
  assert.deepEqual((await call('PUT', '/v1/push', fcm)).body, { push: 'on' });
  const before = (await call('GET', '/v1/notices')).body.unseen;
  assert.deepEqual((await call('POST', '/v1/push/test')).body, { sent: 1 });
  const test = sends.at(-1);
  assert.equal(test.v, '1');
  assert.equal(test.k, 'test');
  assert.match(test.id, UUID);
  assert.equal((await call('GET', '/v1/state')).body.notices, before + 1);
  const taken = await call('POST', `/v1/notices/${test.id}/take`);
  assert.equal(taken.status, 200);
  assert.equal(taken.body.text, '通知のテストです');
  assert.equal(taken.body.seen, false);
  assert.ok(!Number.isNaN(Date.parse(taken.body.at)));
  assert.equal((await call('POST', '/v1/notices/../take')).status, 404);
  assert.equal(
    (await call('POST', `/v1/notices/${'0'.repeat(36)}/take`)).status,
    404,
  );
  // A reply read out of sight is kept for the phone, and says so.
  const hidden = await call('POST', '/v1/turns', {
    clientTurnId: 'check-hidden',
    text: 'ただいま',
  });
  let next = 0;
  for (;;) {
    const r = await call(
      'GET',
      `/v1/turns/${hidden.body.turnId}/events?after=${next}&shown=0`,
    );
    assert.equal(r.status, 200);
    next = r.body.next;
    if (r.body.done) break;
  }
  assert.equal(
    (
      await call(
        'GET',
        `/v1/turns/${hidden.body.turnId}/events?after=0&shown=2`,
      )
    ).status,
    400,
  );
  const list = (await call('GET', '/v1/notices?limit=1')).body;
  assert.equal(list.notices.length, 1);
  assert.equal(list.notices[0].kind, 'reply');
  assert.equal(list.notices[0].turnId, hidden.body.turnId);
  // 'stop' is how a reply ends as usual.
  assert.equal(list.notices[0].reason, 'stop');
  assert.equal(
    list.notices[0].text,
    'おかえりなさい。今日もお疲れさまでした。',
  );
  assert.match(list.before, /^\d{1,15}\.\d{1,6}$/);
  const rest = (await call('GET', `/v1/notices?before=${list.before}`)).body;
  assert.ok(rest.notices.some((n) => n.id === test.id));
  assert.equal(rest.before, null);
  assert.equal((await call('GET', '/v1/notices?limit=101')).status, 400);
  const ids = [list.notices[0].id, test.id];
  assert.deepEqual((await call('POST', '/v1/notices/seen', { ids })).body, {
    unseen: 0,
  });
  assert.equal(
    (await call('POST', '/v1/notices/seen', { ids: [] })).status,
    400,
  );
  // Forgotten while she sleeps; the second time it is unknown.
  await say(6, 'sleep 1');
  assert.deepEqual(
    (await call('POST', '/v1/forget', { notice: test.id })).body,
    { done: true, lines: [], memories: 0 },
  );
  assert.equal(
    (await call('POST', '/v1/forget', { notice: test.id })).status,
    404,
  );
  assert.equal((await call('POST', `/v1/notices/${test.id}/take`)).status, 404);
  assert.deepEqual((await call('DELETE', '/v1/push')).body, {});
  assert.equal((await call('POST', '/v1/push/test')).status, 409);

  // An older PC: none of it.
  const olderPc = createDoor({ notify: false, log: () => {} });
  await new Promise((r) => olderPc.server.listen(0, '127.0.0.1', r));
  const oldBase = `http://127.0.0.1:${olderPc.server.address().port}`;
  try {
    const paired = await (
      await fetch(`${oldBase}/v1/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: olderPc.code, deviceName: 'old' }),
      })
    ).json();
    const ask = (method, path, body) =>
      fetch(oldBase + path, {
        method,
        headers: {
          authorization: `Bearer ${paired.token}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    const state = await (await ask('GET', '/v1/state')).json();
    assert.equal(state.push, undefined);
    assert.equal(state.notices, undefined);
    for (const [method, path, body] of [
      ['PUT', '/v1/push', fcm],
      ['DELETE', '/v1/push'],
      ['POST', '/v1/push/test'],
      ['GET', '/v1/notices'],
    ]) {
      const r = await ask(method, path, body);
      assert.equal(r.status, 404);
      assert.deepEqual(await r.json(), { error: 'no_route' });
    }
    const forget = await ask('POST', '/v1/forget', { notice: test.id });
    assert.equal(forget.status, 400);
  } finally {
    olderPc.server.closeAllConnections();
    olderPc.server.close();
  }
  console.log('fake door: ok');
} finally {
  server.closeAllConnections();
  server.close();
}
