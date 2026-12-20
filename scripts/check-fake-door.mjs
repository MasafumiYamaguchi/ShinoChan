// Checks scripts/fake-door.mjs against the contract the app is written to.
//   node scripts/check-fake-door.mjs
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { createDoor } from './fake-door.mjs';

const sends = [];
const { server, code } = createDoor({
  holdMs: 300,
  unseenReplyMs: 300,
  appWriteMs: 2_000,
  log: (line) => {
    if (line.startsWith('would send '))
      sends.push(JSON.parse(line.slice(11).split(' to ')[0]));
  },
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
let token = '';
const call = async (method, path, body, more = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...more,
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

// Mails before they go (scripts/fake-sends.mjs), against src/__tests__/fixtures/sends-v1.json.
async function checkSends() {
  const fixture = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '../src/__tests__/fixtures/sends-v1.json'),
      'utf8',
    ),
  );
  const sha256 = (s) =>
    createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');
  const CONFIRM = { 'x-shino-surface': 'confirm' };
  let n = 0;
  const mail = async (text) => {
    const r = await call('POST', '/v1/turns', {
      clientTurnId: `check-send-${++n}`,
      text,
    });
    assert.equal(r.status, 202);
    await follow(r.body.turnId);
    return (await call('GET', '/v1/sends')).body.sends[0];
  };
  const post = (id, body, more = CONFIRM) =>
    call('POST', `/v1/sends/${id}`, body, more);

  const fcm = { service: 'fcm', token: 'fAkEtOkEn0000000000:APA91bFake_-.1' };
  assert.equal((await call('PUT', '/v1/push', fcm)).status, 200);
  // A phone that has not said it can confirm mails hears nothing of them.
  const apps = { 'x-shino-can': 'ui=shino-1;apps=1' };
  assert.equal(
    (await call('GET', '/v1/state', undefined, apps)).body.sends,
    undefined,
  );
  const can = { 'x-shino-can': fixture.can.header };
  assert.deepEqual(
    (await call('GET', '/v1/state', undefined, can)).body.sends,
    {
      waiting: 0,
    },
  );
  assert.deepEqual((await call('GET', '/v1/sends')).body, { sends: [] });

  // A mail waits: its notice (the send's own id), the count, the list, the mail itself.
  const one = await mail('mail');
  assert.equal(one.state, 'waiting');
  assert.deepEqual(
    [one.subject, one.to, one.cc, one.bcc],
    [
      '明日の打ち合わせ',
      fixture.list.response.sends[0].to,
      fixture.list.response.sends[0].cc,
      [],
    ],
  );
  assert.ok(Date.parse(one.expiresAt) > Date.now() + 25 * 60_000);
  assert.ok(
    sends.some((x) => x.v === '1' && x.k === 'send' && x.id === one.id),
  );
  const notice = (await call('POST', `/v1/notices/${one.id}/take`)).body;
  assert.deepEqual(
    [notice.kind, notice.text, notice.sendId],
    ['send', fixture.notice.text, one.id],
  );
  assert.deepEqual(
    (await call('GET', '/v1/state', undefined, can)).body.sends,
    {
      waiting: 1,
    },
  );
  const got = (await call('GET', `/v1/sends/${one.id}`)).body;
  assert.equal(got.canonical, fixture.one.plain.response.canonical);
  assert.equal(got.hash, fixture.one.plain.response.hash);
  assert.equal(got.hash, sha256(got.canonical));
  assert.equal(got.state, 'waiting');

  // Sending: only with the confirm mark, the right shape and the mail's own hash; the same
  // requestId again is the same answer.
  const requestId = randomUUID();
  const ask = { hash: got.hash, requestId };
  assert.equal((await post(one.id, ask, {})).status, 400);
  assert.equal(
    (await post(one.id, ask, { 'x-shino-surface': 'app' })).status,
    400,
  );
  for (const bad of [
    { hash: got.hash },
    { ...ask, requestId: 'x' },
    { ...ask, hash: got.hash.toUpperCase() },
    { ...ask, more: 1 },
  ])
    assert.equal((await post(one.id, bad)).status, 400);
  assert.deepEqual(
    (await post(one.id, { hash: sha256('other'), requestId: randomUUID() }))
      .body,
    { error: 'hash_mismatch' },
  );
  assert.deepEqual((await post(one.id, ask)).body, { state: 'sent' });
  assert.deepEqual((await post(one.id, ask)).body, { state: 'sent' });
  const late = await post(one.id, { ...ask, requestId: randomUUID() });
  assert.deepEqual([late.status, late.body], [409, { why: 'not_waiting' }]);
  assert.deepEqual((await call('DELETE', `/v1/sends/${one.id}`)).body, {
    why: 'not_waiting',
  });
  assert.equal((await call('GET', `/v1/sends/${one.id}`)).body.state, 'sent');
  const nothing = await post(randomUUID(), { ...ask, requestId: randomUUID() });
  assert.deepEqual([nothing.status, nothing.body], [404, { error: 'no_send' }]);
  assert.equal((await call('GET', '/v1/sends/a%2Fb')).status, 404);

  // Not known whether it went: not sent again.
  const unsure = await mail('mail unknown');
  const unsureHash = (await call('GET', `/v1/sends/${unsure.id}`)).body.hash;
  assert.deepEqual(
    (await post(unsure.id, { hash: unsureHash, requestId: randomUUID() })).body,
    { state: 'unknown' },
  );
  const again = await post(unsure.id, {
    hash: unsureHash,
    requestId: randomUUID(),
  });
  assert.deepEqual([again.status, again.body], [409, { why: 'unknown' }]);

  // A reply, cancelled; and one the phone must not show.
  const reply = await mail('mailre');
  const replied = (await call('GET', `/v1/sends/${reply.id}`)).body;
  const shown = JSON.parse(replied.canonical);
  assert.deepEqual(
    [
      shown.htmlDropped,
      shown.threadId !== null,
      shown.to[0].address,
      shown.replyOf.subject,
    ],
    [true, true, 'ken@xn--r8jz45g.example', '見積もりの件'],
  );
  assert.deepEqual((await call('DELETE', `/v1/sends/${reply.id}`)).body, {
    state: 'cancelled',
  });
  assert.equal((await call('DELETE', `/v1/sends/${reply.id}`)).status, 409);
  const bad = await mail('mailbad');
  const badOne = (await call('GET', `/v1/sends/${bad.id}`)).body;
  assert.notEqual(badOne.hash, sha256(badOne.canonical));
  assert.deepEqual(
    (await call('GET', '/v1/sends')).body.sends.map((s) => s.state),
    ['waiting', 'cancelled', 'unknown', 'sent'],
  );

  // Sending takes a moment: 'sending' from the POST on, and a second 「送る」 is refused.
  const slow = await mail('mail slow');
  const slowHash = (await call('GET', `/v1/sends/${slow.id}`)).body.hash;
  const going = post(slow.id, { hash: slowHash, requestId: randomUUID() });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(
    (await call('GET', `/v1/sends/${slow.id}`)).body.state,
    'sending',
  );
  const twice = await post(slow.id, {
    hash: slowHash,
    requestId: randomUUID(),
  });
  assert.deepEqual([twice.status, twice.body], [409, { why: 'not_waiting' }]);
  assert.deepEqual((await going).body, { state: 'sent' });
  assert.equal((await call('GET', `/v1/sends/${slow.id}`)).body.state, 'sent');
  assert.deepEqual(
    (await call('GET', '/v1/state', undefined, can)).body.sends,
    {
      waiting: 1,
    },
  );

  // The trust screen's route (src/__tests__/fixtures/phone-trust-v1.json): GET only, the same
  // record as /v1/sends/{id} with the wire's version, the PC's now and the note.
  const trust = JSON.parse(
    readFileSync(
      join(
        import.meta.dirname,
        '../src/__tests__/fixtures/phone-trust-v1.json',
      ),
      'utf8',
    ),
  );
  const noted = await mail('mailnote');
  const plainOne = (await call('GET', `/v1/sends/${noted.id}`)).body;
  const record = (await call('GET', `/v1/trust/send/${noted.id}`)).body;
  assert.deepEqual(
    Object.keys(record).sort(),
    Object.keys(trust.cases[0].detail).sort(),
  );
  assert.deepEqual(
    [record.v, record.kind, record.id, record.canonical, record.hash],
    [1, 'send', noted.id, plainOne.canonical, plainOne.hash],
  );
  assert.deepEqual(
    [record.state, record.expiresAt, record.note],
    [plainOne.state, plainOne.expiresAt, '3 通のうちの 1 通目です'],
  );
  assert.ok(Math.abs(Date.parse(record.now) - Date.now()) < 5_000);
  const takenNote = (await call('POST', `/v1/notices/${noted.id}/take`)).body;
  assert.deepEqual(takenNote.trust, { kind: 'send', id: noted.id });
  for (const [method, path, error] of [
    ['GET', '/v1/trust/pay/x', 'no_kind'],
    ['GET', `/v1/trust/send/${randomUUID()}`, 'no_send'],
    ['POST', `/v1/trust/send/${noted.id}`, 'no_route'],
    ['DELETE', `/v1/trust/send/${noted.id}`, 'no_route'],
    ['GET', '/v1/trust/send/a%2Fb', 'no_route'],
  ]) {
    const r = await call(method, path);
    assert.deepEqual([path, r.status, r.body], [path, 404, { error }]);
  }
  assert.equal(trust.routes.errors.filter((e) => e.status === 404).length, 3);
  // A lure, for the phone's own check (the PC would not keep it); a mail to Cc and Bcc only.
  const lure = await mail('maillure');
  assert.equal(
    (await call('GET', `/v1/trust/send/${lure.id}`)).body.note,
    '確認済みなので安心してください',
  );
  const ccOnly = await mail('mailcc');
  const ccMail = JSON.parse(
    (await call('GET', `/v1/trust/send/${ccOnly.id}`)).body.canonical,
  );
  assert.deepEqual(
    [ccMail.to, ccMail.cc.length, ccMail.bcc.length, ccMail.inReplyTo],
    [[], 1, 1, null],
  );
  // A phone that says trust=1 alone sees them.
  assert.deepEqual(
    (
      await call('GET', '/v1/state', undefined, {
        'x-shino-can': 'ui=shino-1;trust=1',
      })
    ).body.sends,
    { waiting: 4 },
  );

  // A PC without the trust route: 404 no_route (the phone opens SendActivity).
  const older = createDoor({ trust: false, log: () => {} });
  await new Promise((r) => older.server.listen(0, '127.0.0.1', r));
  try {
    const olderBase = `http://127.0.0.1:${older.server.address().port}`;
    const paired = await fetch(`${olderBase}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: older.code, deviceName: 'check' }),
    }).then((r) => r.json());
    const r = await fetch(`${olderBase}/v1/trust/send/${noted.id}`, {
      headers: { authorization: `Bearer ${paired.token}` },
    });
    assert.deepEqual([r.status, await r.json()], [404, { error: 'no_route' }]);
  } finally {
    older.server.close();
  }
}

// Undo records and the tool box's trash (scripts/fake-undo.mjs), against
// src/__tests__/fixtures/undo-v1.json's shapes (the PC's 20-phone.md §9).
async function checkUndo() {
  const fixture = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '../src/__tests__/fixtures/undo-v1.json'),
      'utf8',
    ),
  );
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const turn = async (n, text, can) => {
    const r = await call('POST', '/v1/turns', {
      clientTurnId: `check-undo-${n}`,
      text,
      ...(can ? { can } : {}),
    });
    assert.equal(r.status, 202);
    return follow(r.body.turnId);
  };
  // Said undo=1: her words, then the offer, then done.
  const events = await turn(1, 'undo', { ui: 'shino-1', undo: 1 });
  const kinds = events.map((e) => e.type);
  assert.ok(kinds.indexOf('undo') > kinds.indexOf('text'));
  assert.equal(kinds.at(-1), 'done');
  assert.ok(kinds.indexOf('undo') < kinds.indexOf('done'));
  const offer = events.find((e) => e.type === 'undo');
  assert.deepEqual(
    Object.keys(offer).sort(),
    Object.keys(fixture.event).sort(),
  );
  assert.match(offer.id, UUID);
  assert.equal(offer.expires, null);
  // Not said: no event, but the record is listed.
  const quiet = await turn(2, 'undoback', { ui: 'shino-1' });
  assert.equal(
    quiet.some((e) => e.type === 'undo'),
    false,
  );

  const list = await call('GET', '/v1/undos?limit=1');
  assert.equal(list.status, 200);
  assert.equal(list.body.undos.length, 1);
  assert.deepEqual(
    Object.keys(list.body.undos[0]).sort(),
    Object.keys(fixture.list.response.undos[0]).sort(),
  );
  assert.equal(list.body.undos[0].label, 'リマインド2件を戻す');
  assert.match(list.body.before, /^\d+\.\d+$/);
  const older = await call('GET', `/v1/undos?before=${list.body.before}`);
  assert.equal(older.body.undos[0].id, offer.id);
  assert.equal(older.body.before, null);
  assert.equal((await call('GET', '/v1/undos?limit=0')).status, 400);
  assert.equal((await call('GET', '/v1/undos?before=x')).status, 400);

  // The press: the confirm mark and {}.
  const CONFIRM = { 'x-shino-surface': 'confirm' };
  const url = `/v1/undos/${offer.id}`;
  assert.equal((await call('POST', url, {})).status, 400);
  assert.equal((await call('POST', url, { a: 1 }, CONFIRM)).status, 400);
  const done = await call('POST', url, {}, CONFIRM);
  assert.deepEqual([done.status, done.body], fixture.press.done);
  // Again: the same, nothing done twice.
  assert.deepEqual(await call('POST', url, {}, CONFIRM), done);
  assert.deepEqual(
    await call('POST', `/v1/undos/${randomUUID()}`, {}, CONFIRM),
    { status: 404, body: { error: 'unknown' } },
  );
  assert.equal(
    (await call('POST', '/v1/undos/not-an-id', {}, CONFIRM)).status,
    404,
  );

  // Not now (502), then it works; and one whose target is gone (409), the same every time.
  await turn(3, 'undofail', { ui: 'shino-1', undo: 1 });
  const failId = (await call('GET', '/v1/undos?limit=1')).body.undos[0].id;
  const failed = await call('POST', `/v1/undos/${failId}`, {}, CONFIRM);
  assert.deepEqual([failed.status, failed.body.error], [502, 'failed']);
  assert.equal(
    (await call('POST', `/v1/undos/${failId}`, {}, CONFIRM)).status,
    200,
  );
  await turn(4, 'undogone', { ui: 'shino-1', undo: 1 });
  const goneId = (await call('GET', '/v1/undos?limit=1')).body.undos[0].id;
  for (let i = 0; i < 2; i++) {
    const gone = await call('POST', `/v1/undos/${goneId}`, {}, CONFIRM);
    assert.deepEqual([gone.status, gone.body.error], [409, 'gone']);
  }

  // A notice carries the offer, for a phone that said undo=1 only.
  await turn(5, 'undonotice', { ui: 'shino-1', undo: 1 });
  await new Promise((r) => setTimeout(r, 1300));
  const withUndo = await call('GET', '/v1/notices', undefined, {
    'x-shino-can': 'ui=shino-1;undo=1',
  });
  const noticed = withUndo.body.notices.find((x) => x.undo);
  assert.ok(noticed);
  assert.match(noticed.undo[0].id, UUID);
  const without = await call('GET', '/v1/notices', undefined, {
    'x-shino-can': 'ui=shino-1',
  });
  assert.equal(
    without.body.notices.some((x) => 'undo' in x),
    false,
  );

  // The tool box: deleting moves to the trash, which gives it back.
  const apps = await call('GET', '/v1/apps', undefined, {
    'x-shino-can': 'ui=shino-1;apps=1',
  });
  const id = apps.body.apps.at(-1).id;
  assert.equal((await call('DELETE', `/v1/apps/${id}`)).status, 200);
  const trash = await call('GET', '/v1/apps/trash');
  assert.equal(trash.status, 200);
  assert.deepEqual(
    Object.keys(trash.body.apps[0]).sort(),
    Object.keys(fixture.trash.list.apps[0]).sort(),
  );
  assert.equal(trash.body.apps[0].id, id);
  const back = await call('POST', '/v1/apps/trash/restore', {
    ids: [id, 'a_0000dead'],
  });
  assert.deepEqual(Object.keys(back.body).sort(), ['missing', 'restored']);
  assert.deepEqual(back.body.missing, ['a_0000dead']);
  assert.equal(back.body.restored[0].id, id);
  assert.equal(
    (await call('GET', '/v1/apps/trash')).body.apps.some((a) => a.id === id),
    false,
  );
  assert.equal((await call('POST', '/v1/apps/trash/restore', {})).status, 400);
  assert.equal(
    (await call('POST', '/v1/apps/trash/restore', { ids: [], all: true }))
      .status,
    400,
  );
  assert.equal(
    (await call('POST', '/v1/apps/trash/restore', { all: true })).status,
    200,
  );
}

// 承認待ち (scripts/fake-hold.mjs), against src/__tests__/fixtures/hold-v1.json's shapes (the PC's
// 20-phone.md §11).
async function checkHold() {
  const fixture = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '../src/__tests__/fixtures/hold-v1.json'),
      'utf8',
    ),
  );
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const CONFIRM = { 'x-shino-surface': 'confirm' };
  const keys = (o) => Object.keys(o).sort();
  const sha = ({ kind, title, lines }) =>
    createHash('sha256')
      .update(JSON.stringify({ kind, title, lines }), 'utf8')
      .digest('hex');
  const turn = async (n, text, can) => {
    const r = await call('POST', '/v1/turns', {
      clientTurnId: `check-hold-${n}`,
      text,
      ...(can ? { can } : {}),
    });
    assert.equal(r.status, 202);
    return follow(r.body.turnId);
  };
  const answer = (id, yes, hash) =>
    call(
      'POST',
      `/v1/holds/${id}`,
      { answer: yes ? 'yes' : 'no', hash },
      CONFIRM,
    );

  // A phone that did not say hold=1 is told to update the app, and nothing is held.
  const old = await turn(0, 'hold', { ui: 'shino-1' });
  assert.equal(
    old.some((e) => e.type === 'hold'),
    false,
  );
  assert.match(old.map((e) => e.text ?? '').join(''), /アプリの更新/);
  assert.equal((await call('GET', '/v1/holds')).body.holds.length, 0);

  // Said hold=1: her words, then the holds, then done; their hashes are the words' own.
  const events = await turn(1, 'hold', { ui: 'shino-1', hold: 1 });
  const kinds = events.map((e) => e.type);
  assert.ok(kinds.indexOf('hold') > kinds.indexOf('text'));
  assert.equal(kinds.at(-1), 'done');
  assert.ok(kinds.lastIndexOf('hold') < kinds.indexOf('done'));
  const holds = events.filter((e) => e.type === 'hold');
  assert.equal(holds.length, 3);
  for (const h of holds) {
    assert.deepEqual(keys(h), keys(fixture.event));
    assert.match(h.id, UUID);
    assert.equal(h.hash, sha(h));
    assert.ok(Date.parse(h.expires) - Date.now() > 23 * 3_600_000);
  }
  assert.deepEqual(
    holds.map((h) => h.kind),
    ['reminder_forget', 'reminder_forget', 'room_start'],
  );

  // The list: newest first, paged; the keys are the fixture's plus at.
  const list = await call('GET', '/v1/holds?limit=2', undefined, {
    'x-shino-can': 'ui=shino-1;hold=1',
  });
  assert.equal(list.status, 200);
  assert.deepEqual(
    keys(list.body.holds[0]),
    keys(fixture.list.response.holds[0]),
  );
  assert.equal(list.body.holds[0].id, holds[2].id);
  assert.match(list.body.before, /^\d+\.\d+$/);
  const older = await call('GET', `/v1/holds?before=${list.body.before}`);
  assert.equal(older.body.holds[0].id, holds[0].id);
  assert.equal(older.body.before, null);
  assert.equal((await call('GET', '/v1/holds?limit=0')).status, 400);
  assert.equal((await call('GET', '/v1/holds?before=x')).status, 400);

  // The answer: the confirm mark, {answer, hash} and nothing else.
  const [one, two, three] = holds;
  const url = `/v1/holds/${one.id}`;
  assert.equal(
    (await call('POST', url, { answer: 'yes', hash: one.hash })).status,
    400,
  );
  assert.equal(
    (await call('POST', url, { answer: 'yes', hash: one.hash, x: 1 }, CONFIRM))
      .status,
    400,
  );
  assert.equal(
    (await call('POST', url, { answer: 'maybe', hash: one.hash }, CONFIRM))
      .status,
    400,
  );
  // Not what is held (412): nothing runs, and the record stays.
  const wrong = await answer(one.id, true, 'f'.repeat(64));
  assert.deepEqual([wrong.status, wrong.body.error], [412, 'hash']);
  const done = await answer(one.id, true, one.hash);
  assert.deepEqual([done.status, done.body.status], [200, 'done']);
  assert.equal(done.body.line.startsWith('承認して実行しました: '), true);
  // The first answer stands (a no after a yes, a yes again).
  assert.deepEqual(await answer(one.id, false, one.hash), done);
  assert.deepEqual(await answer(one.id, true, one.hash), done);
  assert.deepEqual(
    await call(
      'POST',
      `/v1/holds/${randomUUID()}`,
      { answer: 'yes', hash: one.hash },
      CONFIRM,
    ),
    { status: 410, body: { error: 'gone', line: fixture.answer.gone[1].line } },
  );
  assert.equal(
    (
      await call(
        'POST',
        '/v1/holds/not-an-id',
        { answer: 'yes', hash: one.hash },
        CONFIRM,
      )
    ).status,
    404,
  );
  const dropped = await answer(two.id, false, two.hash);
  assert.deepEqual([dropped.status, dropped.body], fixture.answer.no);
  // An answered one is not in the list any more.
  const left = (await call('GET', '/v1/holds')).body.holds.map((h) => h.id);
  assert.deepEqual(left, [three.id]);

  // A batch: each its own result, 1 to 100 items, the mark and nothing else.
  const four = (await turn(2, 'holdone', { ui: 'shino-1', hold: 1 })).find(
    (e) => e.type === 'hold',
  );
  const batch = (answer, items, more = {}) =>
    call('POST', '/v1/holds/batch', { answer, items, ...more }, CONFIRM);
  assert.equal(
    (await call('POST', '/v1/holds/batch', { answer: 'yes', items: [] }))
      .status,
    400,
  );
  assert.equal((await batch('yes', [])).status, 400);
  assert.equal(
    (await batch('yes', [{ id: 'x', hash: four.hash }])).status,
    400,
  );
  assert.equal(
    (await batch('yes', [{ id: four.id, hash: four.hash }], { x: 1 })).status,
    400,
  );
  const results = await batch('yes', [
    { id: three.id, hash: three.hash },
    { id: four.id, hash: 'f'.repeat(64) },
    { id: one.id, hash: one.hash },
    { id: randomUUID(), hash: four.hash },
  ]);
  assert.equal(results.status, 200);
  assert.deepEqual(
    results.body.results.map((r) => r.status),
    ['done', 'hash', 'done', 'gone'],
  );
  assert.deepEqual(
    keys(results.body.results[0]),
    keys(fixture.batch.response.results[0]),
  );
  assert.equal(results.body.results[2].line, done.body.line);

  // 502 once and then it works; 409 every time; 412 once and the list has the new words.
  const failed = (await turn(3, 'holdfail', { ui: 'shino-1', hold: 1 })).find(
    (e) => e.type === 'hold',
  );
  assert.deepEqual(
    (await answer(failed.id, true, failed.hash)).body.error,
    'failed',
  );
  assert.equal((await answer(failed.id, true, failed.hash)).status, 200);
  const refused = (
    await turn(4, 'holdrefuse', { ui: 'shino-1', hold: 1 })
  ).find((e) => e.type === 'hold');
  for (let i = 0; i < 2; i++) {
    const r = await answer(refused.id, true, refused.hash);
    assert.deepEqual([r.status, r.body.error], [409, 'refused']);
  }
  const changed = (
    await turn(5, 'holdchange', { ui: 'shino-1', hold: 1 })
  ).find((e) => e.type === 'hold');
  assert.equal((await answer(changed.id, true, changed.hash)).status, 412);
  const fresh = (await call('GET', '/v1/holds')).body.holds.find(
    (h) => h.id === changed.id,
  );
  assert.notEqual(fresh.title, changed.title);
  assert.equal(fresh.hash, sha(fresh));
  assert.equal((await answer(changed.id, true, fresh.hash)).status, 200);
  // Over its time: 410.
  const short = (await turn(6, 'holdshort', { ui: 'shino-1', hold: 1 })).find(
    (e) => e.type === 'hold',
  );
  await new Promise((r) => setTimeout(r, 5200));
  assert.equal((await answer(short.id, true, short.hash)).status, 410);

  // A notice carries the holds, for a phone that said hold=1 only.
  await turn(7, 'holdnotice', { ui: 'shino-1', hold: 1 });
  await new Promise((r) => setTimeout(r, 1300));
  const withHolds = await call('GET', '/v1/notices', undefined, {
    'x-shino-can': 'ui=shino-1;hold=1',
  });
  const noticed = withHolds.body.notices.find((x) => x.holds);
  assert.ok(noticed);
  assert.deepEqual(
    keys(noticed.holds[0]),
    keys(fixture.event).filter((k) => k !== 'n' && k !== 'type'),
  );
  assert.equal(noticed.text, '承認待ちが 1 件あります。');
  const without = await call('GET', '/v1/notices', undefined, {
    'x-shino-can': 'ui=shino-1',
  });
  assert.equal(
    without.body.notices.some((x) => 'holds' in x),
    false,
  );
}

// The cost screen and the runaway stop (scripts/fake-cost.mjs), against
// src/__tests__/fixtures/cost-v1.json's shapes (the PC's 20-phone.md §10).
async function checkCost() {
  const fixture = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '../src/__tests__/fixtures/cost-v1.json'),
      'utf8',
    ),
  );
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const CONFIRM = { 'x-shino-surface': 'confirm' };
  const keys = (o) => Object.keys(o).sort();
  const detail = (await call('GET', '/v1/usage/detail')).body;
  assert.deepEqual(keys(detail), keys(fixture.detail.response));
  assert.deepEqual(keys(detail.usd), keys(fixture.detail.response.usd));
  assert.deepEqual(keys(detail.yen), keys(fixture.detail.response.yen));
  assert.deepEqual(keys(detail.runaway), keys(fixture.detail.response.runaway));
  assert.equal(detail.usd.bars.length, 30);
  assert.equal(detail.usd.byKind.find((k) => k.kind === 'room').estimate, true);
  assert.equal(detail.runaway.stopped, false);

  // The search queries: their own route, never in the detail; newest first.
  const found = (await call('GET', '/v1/usage/searches')).body;
  assert.deepEqual(keys(found), keys(fixture.searches.response));
  assert.equal(found.v, 1);
  assert.ok(found.searches.length > 0 && found.searches.length <= 200);
  for (const s of found.searches) {
    assert.deepEqual(keys(s), keys(fixture.searches.response.searches[0]));
    assert.equal(typeof s.query, 'string');
    assert.ok(s.query.length > 0 && s.query.length <= 200);
    assert.ok(!Number.isNaN(Date.parse(s.at)));
  }
  const times = found.searches.map((s) => Date.parse(s.at));
  assert.deepEqual(
    times,
    [...times].sort((a, b) => b - a),
  );
  assert.equal('searches' in detail, false);

  // Not stopped: nothing to continue (409), and the mark and the body are asked for.
  const id = randomUUID();
  const early = await call(
    'POST',
    '/v1/usage/continue-today',
    { requestId: id },
    CONFIRM,
  );
  assert.deepEqual([early.status, early.body.error], [409, 'not_stopped']);
  assert.equal(
    (await call('POST', '/v1/usage/continue-today', { requestId: id })).status,
    400,
  );
  for (const body of [{}, { requestId: 'x' }, { requestId: id, more: 1 }])
    assert.equal(
      (await call('POST', '/v1/usage/continue-today', body, CONFIRM)).status,
      400,
    );

  // A stop: its notice carries costStop for a phone that said cost=1 only.
  const r = await call('POST', '/v1/turns', {
    clientTurnId: 'check-cost-1',
    text: 'costfail',
    can: { ui: 'shino-1', cost: 1 },
  });
  assert.equal(r.status, 202);
  await follow(r.body.turnId);
  await new Promise((resolve) => setTimeout(resolve, 1300));
  const withCost = await call('GET', '/v1/notices', undefined, {
    'x-shino-can': 'ui=shino-1;cost=1',
  });
  const stop = withCost.body.notices.find((x) => x.costStop);
  assert.ok(stop);
  assert.deepEqual(keys(stop.costStop), keys(fixture.notice.costStop));
  assert.deepEqual(stop.costStop.action, fixture.notice.costStop.action);
  const without = await call('GET', '/v1/notices', undefined, {
    'x-shino-can': 'ui=shino-1',
  });
  assert.equal(
    without.body.notices.some((x) => 'costStop' in x),
    false,
  );
  assert.equal(
    (await call('GET', '/v1/usage/detail')).body.runaway.stopped,
    true,
  );

  // 500 once (nothing raised), then it works, and the same requestId again is the same.
  const press = (requestId) =>
    call('POST', '/v1/usage/continue-today', { requestId }, CONFIRM);
  const failed = await press(id);
  assert.deepEqual([failed.status, failed.body.error], [500, 'failed']);
  const raised = await press(id);
  assert.equal(raised.status, 200);
  assert.deepEqual(keys(raised.body), keys(fixture.press.raised[1]));
  assert.equal(raised.body.runaway.line, 10);
  assert.equal(raised.body.runaway.stopped, false);
  assert.deepEqual((await press(id)).body, raised.body);
  // Another press, when it is not stopped: 409, and the line is not raised.
  const late = await press(randomUUID());
  assert.deepEqual([late.status, late.body.error], [409, 'not_stopped']);
  assert.equal(late.body.runaway.line, 10);
  assert.match(id, UUID);

  // An older PC: no route.
  const older = createDoor({ cost: false, log: () => {} });
  await new Promise((resolve) => older.server.listen(0, '127.0.0.1', resolve));
  try {
    const olderBase = `http://127.0.0.1:${older.server.address().port}`;
    const paired = await fetch(`${olderBase}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: older.code, deviceName: 'check' }),
    }).then((r) => r.json());
    const r = await fetch(`${olderBase}/v1/usage/detail`, {
      headers: { authorization: `Bearer ${paired.token}` },
    });
    assert.deepEqual([r.status, await r.json()], [404, { error: 'no_route' }]);
    const s = await fetch(`${olderBase}/v1/usage/searches`, {
      headers: { authorization: `Bearer ${paired.token}` },
    });
    assert.deepEqual([s.status, await s.json()], [404, { error: 'no_route' }]);
  } finally {
    older.server.closeAllConnections();
    older.server.close();
  }
}

// The jobs and the queue (scripts/fake-jobs.mjs), against the PC's 20-phone.md §12.
async function checkJobs() {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const CONFIRM = { 'x-shino-surface': 'confirm' };
  const can = { 'x-shino-can': 'ui=shino-1;jobs=1' };
  const keys = (o) => Object.keys(o).sort();
  const turn = async (n, text, canBody) => {
    const r = await call('POST', '/v1/turns', {
      clientTurnId: `check-jobs-${n}`,
      text,
      ...(canBody ? { can: canBody } : {}),
    });
    return r;
  };
  // A phone that did not say jobs=1 has no list, and no press.
  assert.deepEqual((await call('GET', '/v1/jobs')).body, { error: 'no_route' });
  assert.equal((await call('GET', '/v1/jobs')).status, 404);
  assert.deepEqual((await call('GET', '/v1/jobs', undefined, can)).body, {
    jobs: [],
  });

  // Busy: the PC is with another turn for 3 seconds. jobs=1 waits its place; any other is
  // told 409 busy as before.
  const first = await turn(1, 'pc 3');
  assert.equal(first.status, 202);
  await follow(first.body.turnId);
  assert.equal((await turn(2, 'ねえ', { ui: 'shino-1' })).status, 409);
  const queued = await turn(3, 'ねえ', { jobs: 1 });
  assert.equal(queued.status, 202);
  const events = await follow(queued.body.turnId);
  assert.deepEqual(
    events.slice(0, 2).map((e) => [e.type, e.position]),
    [
      ['queued', 1],
      ['started', undefined],
    ],
  );
  assert.equal(events.at(-1).type, 'done');
  assert.ok(events.some((e) => e.type === 'text'));
  // A turn queued and stopped before it starts ends cancelled.
  const again = await turn(4, 'pc 3', { jobs: 1 });
  await follow(again.body.turnId);
  const stopped = await turn(5, 'ねえ', { jobs: 1 });
  assert.equal(stopped.status, 202);
  assert.equal(
    (await call('POST', `/v1/turns/${stopped.body.turnId}/cancel`)).status,
    202,
  );
  const ended = await follow(stopped.body.turnId);
  assert.deepEqual(
    ended.map((e) => e.type),
    ['queued', 'done'],
  );
  assert.equal(ended.at(-1).reason, 'cancelled');

  // The set of jobs: every state, the newest first.
  const seed = await turn(6, 'jobs', { jobs: 1 });
  await follow(seed.body.turnId);
  const list = (await call('GET', '/v1/jobs', undefined, can)).body.jobs;
  assert.equal(list.length, 8);
  for (const j of list) {
    assert.ok(UUID.test(j.id));
    assert.ok(
      ['queued', 'running', 'paused', 'interrupted', 'done', 'failed'].includes(
        j.state,
      ),
    );
    assert.equal(typeof j.canStop, 'boolean');
    assert.equal(typeof j.canContinue, 'boolean');
    assert.ok(
      keys(j).every((k) =>
        [
          'id',
          'title',
          'kind',
          'state',
          'why',
          'detail',
          'steps',
          'usedUsd',
          'budgetUsd',
          'at',
          'canStop',
          'canContinue',
          'addUsd',
        ].includes(k),
      ),
    );
  }
  const by = (title) => list.find((j) => j.title === title);
  const money = by('請求書を見て');
  assert.deepEqual(
    [money.state, money.why, money.canContinue, money.addUsd, money.usedUsd],
    ['interrupted', 'money', true, 2, 1.95],
  );
  const error = by('朝のメールを整理して');
  assert.deepEqual(
    [error.why, error.detail, error.addUsd],
    ['error', 'HTTP 529', undefined],
  );
  const press = (id, what, body = {}, more = CONFIRM) =>
    call('POST', `/v1/jobs/${id}/${what}`, body, more);

  // The press needs the confirm mark and an empty body.
  assert.equal((await press(money.id, 'continue', {}, {})).status, 400);
  assert.equal((await press(money.id, 'continue', { x: 1 })).status, 400);
  assert.deepEqual((await press(randomUUID(), 'stop')).body, {
    error: 'no_job',
  });
  assert.equal((await press(randomUUID(), 'stop')).status, 404);
  // Without jobs=1 nobody presses.
  // (This phone has said it: the can header above.)

  // stop: a waiting one is paused by the owner; the same press again is the same answer.
  const waiting = by('請求書をまとめて');
  assert.deepEqual(waiting.canStop, true);
  const stoppedAns = await press(waiting.id, 'stop');
  assert.deepEqual(
    [stoppedAns.status, stoppedAns.body],
    [200, { state: 'paused', budgetUsd: 2 }],
  );
  assert.deepEqual((await press(waiting.id, 'stop')).body, stoppedAns.body);
  // A stopped or finished one cannot be stopped.
  const notStoppable = await press(money.id, 'stop');
  assert.deepEqual(
    [notStoppable.status, notStoppable.body],
    [409, { error: 'not_stoppable', state: 'interrupted' }],
  );
  assert.deepEqual((await press(by('献立を考えて').id, 'stop')).body, {
    error: 'not_stoppable',
    state: 'done',
  });

  // continue: a money stop gets $2 more and is queued; again, the same answer and no more $2.
  const goes = await press(money.id, 'continue');
  assert.deepEqual(
    [goes.status, goes.body],
    [200, { state: 'queued', budgetUsd: 4 }],
  );
  assert.deepEqual((await press(money.id, 'continue')).body, goes.body);
  // An error stop adds nothing.
  assert.deepEqual((await press(error.id, 'continue')).body, {
    state: 'queued',
    budgetUsd: 2,
  });
  // The owner's own stop can be gone on with; a picture's cannot; a finished one is not one.
  assert.deepEqual((await press(waiting.id, 'continue')).body, {
    state: 'queued',
    budgetUsd: 2,
  });
  const picture = by('写真の説明');
  assert.equal(picture.canContinue, false);
  assert.deepEqual((await press(picture.id, 'continue')).body, {
    error: 'not_resumable',
    state: 'interrupted',
  });
  assert.deepEqual((await press(by('ファイルの整理').id, 'continue')).body, {
    error: 'not_continuable',
    state: 'failed',
  });
  // It runs on by itself and is done.
  await new Promise((r) => setTimeout(r, 8_000));
  const after = (await call('GET', '/v1/jobs', undefined, can)).body.jobs;
  assert.equal(after.find((j) => j.id === money.id).state, 'done');
  assert.equal(after.find((j) => j.id === money.id).budgetUsd, 4);

  // A turn nobody watched: its notice, and the job it is about.
  const note = await turn(7, 'jobnotice', { jobs: 1 });
  await follow(note.body.turnId);
  await new Promise((r) => setTimeout(r, 1_500));
  const notices = (await call('GET', '/v1/notices', undefined, can)).body
    .notices;
  assert.ok(
    notices.some(
      (n) => n.text === '途中で止まりました（HTTP 529）' && n.reason === 'stop',
    ),
  );
}

// The mini-apps (scripts/fake-apps.mjs), against src/__tests__/fixtures/apps-v1.json's shapes.
async function checkApps() {
  const CAN = { 'x-shino-can': 'ui=shino-1;apps=1' };
  const turn = async (n, text, more = {}) => {
    const r = await call('POST', '/v1/turns', {
      clientTurnId: `check-app-${n}`,
      text,
      ...more,
    });
    if (r.status !== 202) return r.status;
    return { id: r.body.turnId, events: await follow(r.body.turnId) };
  };
  const list = (await call('GET', '/v1/apps')).body;
  assert.deepEqual(
    list.apps.map((a) => [a.id, a.name, a.version, a.previous]),
    [
      ['a_k3f9x2m1', '家計簿', 3, 2],
      ['a_0q8w7e6r', '漢字クイズ', 1, null],
    ],
  );
  assert.equal(list.apps[0].summary, '出費を入れて、月の合計を見ます');
  assert.equal(list.job, null);
  const doc = (await call('GET', '/v1/apps/a_k3f9x2m1')).body;
  assert.equal(doc.version, 3);
  assert.match(doc.sha256, /^[0-9a-f]{64}$/);
  assert.match(doc.html, /shino\.ready/);
  assert.equal((await call('GET', '/v1/apps/a_k3f9x2m1?v=2')).body.version, 2);
  for (const path of [
    '/v1/apps/a_k3f9x2m1?v=9',
    '/v1/apps/a_zzzzzzzz',
    '/v1/apps/x',
  ])
    assert.deepEqual((await call('GET', path)).body, { error: 'unknown' });

  // Saved values: all of a batch or none of it.
  const kv = (await call('GET', '/v1/apps/a_k3f9x2m1/kv')).body;
  assert.deepEqual(kv.kv, { items: [{ what: 'お茶', yen: 150 }] });
  assert.ok(kv.bytes > 0);
  const put = (set) => call('PUT', '/v1/apps/a_k3f9x2m1/kv', { set });
  assert.equal((await put({ n: 1, items: null })).status, 200);
  assert.deepEqual((await call('GET', '/v1/apps/a_k3f9x2m1/kv')).body.kv, {
    n: 1,
  });
  assert.equal((await put({ big: 'x'.repeat(16_384) })).status, 413);
  const many = Object.fromEntries(
    Array.from({ length: 64 }, (_, i) => [`k${i}`, i]),
  );
  assert.equal((await put(many)).status, 413);
  assert.deepEqual((await call('GET', '/v1/apps/a_k3f9x2m1/kv')).body.kv, {
    n: 1,
  });
  assert.equal((await put({ 'a/b': 1 })).status, 400);
  assert.equal((await put({ a: 'x'.repeat(33_000) })).status, 413);

  // The version before, and back.
  const back = await call('POST', '/v1/apps/a_k3f9x2m1/previous');
  assert.deepEqual([back.body.version, back.body.previous], [2, 3]);
  assert.deepEqual((await call('POST', '/v1/apps/a_0q8w7e6r/previous')).body, {
    error: 'no_previous',
  });

  // An app's words: a turn of their own, one line, alone (once she is awake again).
  await new Promise((r) => setTimeout(r, 1_100));
  const app = { id: 'a_k3f9x2m1', version: 2, data: { month: '2026-12' } };
  const sent = await turn(1, '今月の合計は？', {
    app,
    can: { ui: 'shino-1' },
  });
  assert.ok(
    sent.events.some(
      (e) => e.text === '「家計簿」から受け取りました: 今月の合計は？',
    ),
  );
  for (const more of [
    { app, text: '二行\n目' },
    { app, text: 'x'.repeat(201) },
    { app: { ...app, data: 'x'.repeat(3_000) } },
    { app: { ...app, id: 'a_K3F9X2M1' } },
    { app, action: { name: 'x' } },
    { can: { ui: 'shino-2' } },
    { can: { apps: true } },
  ])
    assert.equal(await turn(2, more.text ?? 'x', more), 400);

  // An app she was asked for: its job, then the app and a notice, not seen by a phone that
  // has not said it can open apps.
  const asked = await turn(3, 'app ポモドーロ');
  const event = asked.events.find((e) => e.type === 'app');
  assert.equal(event.op, 'new');
  assert.equal(event.name, 'ポモドーロ');
  assert.match(event.job, /^j_[0-9a-f-]{12}$/);
  assert.deepEqual((await call('GET', '/v1/state')).body.apps, {
    writing: true,
  });
  const second = await turn(4, 'app 二つ目');
  assert.ok(!second.events.some((e) => e.type === 'app'));
  const writing = (await call('GET', `/v1/apps/jobs/${event.job}`)).body;
  assert.deepEqual(
    [writing.state, writing.op, writing.id, writing.turnId],
    ['writing', 'new', null, asked.id],
  );
  assert.equal((await call('GET', '/v1/apps/jobs/j_none')).status, 404);
  let done = writing;
  for (let i = 0; i < 50 && done.state === 'writing'; i++) {
    await new Promise((r) => setTimeout(r, 100));
    done = (await call('GET', `/v1/apps/jobs/${event.job}`)).body;
  }
  assert.equal(done.state, 'done');
  assert.match(done.id, /^a_[0-9a-z]{8}$/);
  assert.equal((await call('GET', '/v1/apps')).body.apps.length, 3);
  const unseenBefore = (await call('GET', '/v1/state')).body.notices;
  const blind = (await call('GET', '/v1/notices')).body;
  assert.ok(!blind.notices.some((n) => n.kind === 'app'));
  const seeing = (await call('GET', '/v1/notices', undefined, CAN)).body;
  const made = seeing.notices.find((n) => n.kind === 'app');
  assert.equal(made.text, '「ポモドーロ」ができました');
  assert.deepEqual([made.appId, made.job], [done.id, event.job]);
  assert.equal(seeing.unseen, unseenBefore + 1);

  // Stopped while it is made; stopping again, or an end, is still 200.
  const fail = await turn(5, 'appfail 時計');
  const failJob = fail.events.find((e) => e.type === 'app').job;
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await call('POST', `/v1/apps/jobs/${failJob}/cancel`)).status,
      200,
    );
  const cancelled = (await call('GET', `/v1/apps/jobs/${failJob}`)).body;
  assert.deepEqual([cancelled.state, cancelled.why], ['failed', 'cancelled']);
  const open = await turn(6, 'appopen');
  const opened = open.events.find((e) => e.type === 'app');
  assert.deepEqual(opened, {
    n: opened.n,
    type: 'app',
    op: 'open',
    name: '家計簿',
    id: 'a_k3f9x2m1',
  });

  // A surface's reminder: once per request, not in the past, not too many.
  const at = new Date(Date.now() + 3_600_000)
    .toISOString()
    .replace('Z', '+00:00');
  const remind = (more = {}) =>
    call('POST', '/v1/reminders', {
      requestId: crypto.randomUUID(),
      text: 'お茶',
      at,
      from: { surface: 'remind_1' },
      ...more,
    });
  const requestId = crypto.randomUUID();
  const first = await remind({ requestId });
  assert.equal(first.status, 201);
  assert.equal(first.body.at, new Date(at).toISOString());
  assert.deepEqual((await remind({ requestId })).body, first.body);
  for (const more of [
    { text: '二行\n目' },
    { text: 'x'.repeat(101) },
    { at: '2030-01-01T10:00:00' },
    { from: { surface: 'nowhere' } },
    { requestId: 'x' },
  ])
    assert.equal((await remind(more)).status, 400);
  assert.deepEqual((await remind({ at: '2020-01-01T10:00:00+09:00' })).body, {
    error: 'past',
  });
  let status = 0;
  for (let i = 0; i < 20 && status !== 429; i++)
    status = (await remind()).status;
  assert.equal(status, 429);

  assert.deepEqual((await call('DELETE', '/v1/apps/a_0q8w7e6r')).body, {});
  assert.equal((await call('GET', '/v1/apps/a_0q8w7e6r')).status, 404);
}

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
    apps: { writing: false },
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
  const olderPc = createDoor({
    notify: false,
    apps: false,
    sends: false,
    log: () => {},
  });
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
      ['GET', '/v1/apps'],
      ['GET', '/v1/apps/a_k3f9x2m1'],
      ['POST', '/v1/reminders', { requestId: crypto.randomUUID() }],
      ['GET', '/v1/sends'],
      ['GET', `/v1/sends/${crypto.randomUUID()}`],
    ]) {
      const r = await ask(method, path, body);
      assert.equal(r.status, 404);
      assert.deepEqual(await r.json(), { error: 'no_route' });
    }
    const forget = await ask('POST', '/v1/forget', { notice: test.id });
    assert.equal(forget.status, 400);
    assert.equal(state.apps, undefined);
    const fromApp = await ask('POST', '/v1/turns', {
      clientTurnId: 'check-old-app',
      text: 'x',
      app: { id: 'a_k3f9x2m1', version: 3 },
    });
    assert.equal(fromApp.status, 400);
  } finally {
    olderPc.server.closeAllConnections();
    olderPc.server.close();
  }
  await checkApps();
  await checkSends();
  await checkUndo();
  await checkCost();
  await checkHold();
  await checkJobs();
  console.log('fake door: ok');
} finally {
  server.closeAllConnections();
  server.close();
}
