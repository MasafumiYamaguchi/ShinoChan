// The fake door's mails before they go (docs/connection.md, 「送る前の確認」): a mail she made
// ready waits here until the phone's confirm screen sends it or cancels it. Kept in memory
// only, as the PC keeps them. Nothing is sent anywhere: 「送る」 only changes the state.
//
//   mail [sent|failed|unknown|slow]   a mail waits (and what sending it will come to; slow:
//             it is 'sending' for 3 s after 「送る」, then sent)
//   mailre    a reply, its HTML dropped, to an address with an international domain
//   mailbad   one whose hash is not of its canonical string: the phone must not show it
//   mailnote  one with the clerk's note (shown in its own frame on the trust screen)
//   maillure  one with a note the phone must not show (it reads as the PC's check)
//   mailcc    one to Cc and Bcc only (To is （なし）), in a thread but not a reply
// The trust screen's route, GET /v1/trust/send/{id} (docs/connection.md, 「信頼画面」), gives
// the same record with the wire's version, the PC's now and the note; trust: false is a PC
// without it (404 no_route: the phone opens its own SendActivity).
import { createHash, randomUUID } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEND_ID = /^[A-Za-z0-9_-]{1,64}$/;
const HASH = /^[0-9a-f]{64}$/;
const WAIT_MS = 30 * 60_000;
const DAY = 86_400_000;
export const SENDS_PER_DAY = 30;
const SUBJECT_IN_NOTICE = 40;

const sha256 = (s) =>
  createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');
const iso = (ms) => new Date(ms).toISOString();

// The PC's canonical string: its keys in this order, NFC, JSON.stringify's escapes. Made
// once; the hash is of its UTF-8 bytes.
export function canonicalOf(mail) {
  return JSON.stringify({
    to: mail.to,
    cc: mail.cc ?? [],
    bcc: mail.bcc ?? [],
    subject: mail.subject.normalize('NFC'),
    body: mail.body.normalize('NFC'),
    inReplyTo: mail.inReplyTo ?? null,
    references: mail.references ?? null,
    threadId: mail.threadId ?? null,
    htmlDropped: mail.htmlDropped ?? false,
    // The mail it answers, when there is one (agreed with the PC side).
    ...(mail.replyOf ? { replyOf: mail.replyOf } : {}),
  });
}

const NOTE = '3 通のうちの 1 通目です';
const LURE = '確認済みなので安心してください';

const SAMPLES = {
  mailcc: {
    to: [],
    cc: [{ name: '佐藤', address: 'sato@example.com' }],
    bcc: [{ name: '', address: 'me@example.com' }],
    subject: '共有',
    body: '資料を共有します。\n',
    threadId: '18c0ffee0000beef',
  },
  mail: {
    to: [{ name: '山田 太郎', address: 'taro@example.com' }],
    cc: [{ name: '', address: 'hanako@example.org' }],
    subject: '明日の打ち合わせ',
    body: '山田さん\n\n明日の 10 時でお願いします。\n会議室は 3 階です。\n',
  },
  mailre: {
    to: [{ name: 'Sato "Ken"', address: 'ken@xn--r8jz45g.example' }],
    bcc: [{ name: '自分', address: 'me@example.com' }],
    subject: 'Re: 見積もりの件',
    body: 'ありがとうございます。\r\n確認しました。\r\n',
    inReplyTo: '<CAF00d@mail.example.com>',
    references: '<CAF00a@mail.example.com> <CAF00d@mail.example.com>',
    threadId: '18c0ffee0000abcd',
    htmlDropped: true,
    replyOf: {
      subject: '見積もりの件',
      from: 'Sato Ken <ken@xn--r8jz45g.example>',
    },
  },
};
const SLOW_MS = 3_000;

export function createSends({
  HttpError,
  readJson,
  addNotice,
  log,
  now = Date.now,
  // false: a PC without the trust route (404 no_route).
  trust = true,
}) {
  const sends = new Map(); // id -> {id, mail, canonical, hash, state, at, until, outcome}
  const answers = new Map(); // requestId -> [status, body]
  const sent = []; // when each went (or may have)

  const stateOf = (s) => {
    if (s.state === 'waiting' && now() > s.until) s.state = 'expired';
    return s.state;
  };
  const summary = (s) => ({
    id: s.id,
    subject: s.mail.subject,
    to: s.mail.to,
    cc: s.mail.cc ?? [],
    bcc: s.mail.bcc ?? [],
    state: stateOf(s),
    expiresAt: iso(s.until),
  });

  // A word of the turn: a mail waits for the phone. Returns it, or null.
  function make(text) {
    const [, word = '', how = 'sent'] =
      /^(mailre|mailbad|mailnote|maillure|mailcc|mail)(?: (sent|failed|unknown|slow))?/.exec(
        text,
      ) ?? [];
    if (!word) return null;
    const mail =
      SAMPLES[word === 'mailre' || word === 'mailcc' ? word : 'mail'];
    const canonical = canonicalOf(mail);
    const id = randomUUID();
    const s = {
      id,
      mail,
      canonical,
      // Not the hash of what is given: the phone must show nothing.
      hash: word === 'mailbad' ? sha256(`${canonical} `) : sha256(canonical),
      state: 'waiting',
      at: now(),
      until: now() + WAIT_MS,
      outcome: how,
      note: word === 'mailnote' ? NOTE : word === 'maillure' ? LURE : null,
    };
    sends.set(id, s);
    // The notice is the send's own id, so a signal's id opens it too.
    addNotice(
      'send',
      `送る前の確認: ${mail.subject.slice(0, SUBJECT_IN_NOTICE)}`,
      {
        id,
        sendId: id,
        trust: { kind: 'send', id },
      },
    );
    return s;
  }

  const waiting = () =>
    [...sends.values()].filter((s) => stateOf(s) === 'waiting').length;

  async function route(req, url, key) {
    if (url.pathname.startsWith('/v1/trust/')) return trusted(req, url);
    if (!url.pathname.startsWith('/v1/sends')) return null;
    if (key === 'GET /v1/sends') {
      const list = [...sends.values()]
        .filter((s) => stateOf(s) === 'waiting' || now() - s.at < DAY)
        .sort((x, y) => y.at - x.at)
        .map(summary);
      return [200, { sends: list }];
    }
    const one = /^\/v1\/sends\/([^/]+)$/.exec(url.pathname);
    if (!one) return null;
    const s = SEND_ID.test(one[1]) ? sends.get(one[1]) : undefined;
    if (req.method === 'GET') {
      if (!s) throw new HttpError(404, 'no_send');
      return [
        200,
        {
          id: s.id,
          canonical: s.canonical,
          hash: s.hash,
          state: stateOf(s),
          expiresAt: iso(s.until),
        },
      ];
    }
    if (req.method === 'POST') {
      // The confirm screen's mark; the real gate is that nothing else on the phone can ask.
      if (req.headers['x-shino-surface'] !== 'confirm') {
        req.resume();
        throw new HttpError(400, 'bad_request');
      }
      const body = (await readJson(req)) ?? {};
      if (
        Object.keys(body).some((k) => k !== 'hash' && k !== 'requestId') ||
        typeof body.hash !== 'string' ||
        !HASH.test(body.hash) ||
        typeof body.requestId !== 'string' ||
        !UUID.test(body.requestId)
      )
        throw new HttpError(400, 'bad_request');
      // The same request again: the same answer.
      const before = answers.get(body.requestId);
      if (before) return before;
      const answer = post(s, body.hash);
      answers.set(body.requestId, answer);
      return answer;
    }
    if (req.method === 'DELETE') {
      req.resume();
      if (!s) throw new HttpError(404, 'no_send');
      if (stateOf(s) !== 'waiting') return [409, { why: 'not_waiting' }];
      s.state = 'cancelled';
      log(`send ${s.id} cancelled`);
      return [200, { state: 'cancelled' }];
    }
    return null;
  }

  // GET /v1/trust/{kind}/{id}: GET only, the send kind only.
  function trusted(req, url) {
    req.resume();
    const m = /^\/v1\/trust\/([a-z]{1,16})\/([A-Za-z0-9_-]{1,64})$/.exec(
      url.pathname,
    );
    if (!trust || !m || req.method !== 'GET')
      throw new HttpError(404, 'no_route');
    if (m[1] !== 'send') throw new HttpError(404, 'no_kind');
    const s = sends.get(m[2]);
    if (!s) throw new HttpError(404, 'no_send');
    return [
      200,
      {
        v: 1,
        kind: 'send',
        id: s.id,
        canonical: s.canonical,
        hash: s.hash,
        state: stateOf(s),
        expiresAt: iso(s.until),
        now: iso(now()),
        note: s.note,
      },
    ];
  }

  function post(s, hash) {
    if (!s) return [404, { error: 'no_send' }];
    const state = stateOf(s);
    if (state === 'unknown') return [409, { why: 'unknown' }];
    if (state !== 'waiting') return [409, { why: 'not_waiting' }];
    if (hash !== s.hash || hash !== sha256(s.canonical))
      return [412, { error: 'hash_mismatch' }];
    const today = sent.filter((t) => now() - t < DAY).length;
    if (today >= SENDS_PER_DAY) return [429, { error: 'day_limit' }];
    // Taken at once: a second 「送る」 meanwhile finds it not waiting.
    s.state = 'sending';
    if (s.outcome === 'slow') {
      return new Promise((resolve) =>
        setTimeout(() => resolve(done(s, 'sent')), SLOW_MS),
      );
    }
    return done(s, s.outcome);
  }

  function done(s, state) {
    s.state = state;
    if (state !== 'failed') sent.push(now());
    // Never the words: only that it would have gone.
    log(`send ${s.id} ${state} (nothing is sent by the fake door)`);
    return [200, { state }];
  }

  return { route, make, waiting };
}
