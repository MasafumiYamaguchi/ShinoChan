// Checks scripts/fake-door.mjs against the contract the app is written to.
//   node scripts/check-fake-door.mjs
import assert from 'node:assert/strict';

import { createDoor } from './fake-door.mjs';

const { server, code } = createDoor({ holdMs: 300, log: () => {} });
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
  console.log('fake door: ok');
} finally {
  server.closeAllConnections();
  server.close();
}
