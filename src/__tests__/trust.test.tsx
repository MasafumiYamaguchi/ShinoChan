import '@testing-library/jest-dom';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';
import { App } from '../App';
import { applyMessages, pressOf, type Surface } from '../a2ui/model';
import {
  APPROVE_AGAIN,
  answeredTurn,
  isolate,
  refusedWords,
  saidWords,
  shownNote,
  slotsOf,
  TRUST_NOTE,
  TRUST_SAID,
  TRUST_TABLE,
  trustKind,
  trustNoteWhy,
  trustSurface,
} from '../a2ui/trust';
import { canHeader } from '../door/client';
import { SurfaceView } from '../screens/talk/Surface';
import { resetChat } from '../state/chat';
import { phoneCan, resetLink } from '../state/link';
import { applyUi, useSurfaces, writeData, writeMany } from '../state/surfaces';
import { resetTrust, useTrust } from '../state/trust';
import { useUi } from '../state/ui';
import fixture from './fixtures/phone-trust-v1.json';

// Trust screens (docs/connection.md, 「信頼画面」), against the PC's wire fixture
// (phone-trust-v1.json, copied byte for byte): the kind table, the note's rule, the slots as the
// host gives them, the answers; that the values never meet the conversation's surfaces; and the
// screen's flow with a host that gives a ticket.

rs.mock('../ui/Icon', () => ({ Icon: () => null }));
// The drawer, as a mark: whether it is there at all.
rs.mock('../overlays/Drawer', () => ({
  Drawer: () => <text>drawer-mark</text>,
}));
rs.mock('../ui/writeInput', () => ({
  writeInput: () => {},
  writeInputSoon: () => () => {},
}));

const SEND = TRUST_TABLE.send;
const PC = fixture.table.send;

// --- The table -------------------------------------------------------------------------------

test('the fixture is the PC’s, byte for byte (not formatted here)', () => {
  const bytes = readFileSync(
    join(process.cwd(), 'src/__tests__/fixtures/phone-trust-v1.json'),
  );
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(
    'bdd13b9a4fd14a500ec331d0385feff680f57e3451247dca14e655da62f49e9e',
  );
});

test('the send kind: the PC’s slots, headings, conditions, order and places', () => {
  expect(fixture.v).toBe(1);
  expect(fixture.kinds).toEqual(['send', 'approve']);
  expect(Object.keys(TRUST_TABLE)).toEqual(fixture.kinds);
  expect(SEND?.title).toBe(PC.title);
  expect(SEND?.slots).toEqual(PC.slots);
  expect(SEND?.actionsWhile).toBe(PC.actionsWhile);
  // Ids, words (and the words once an act got no answer), tones and places.
  expect(SEND?.actions).toEqual(PC.actions);
  expect(Object.keys(PC.when).sort()).toEqual(
    [...new Set(PC.slots.map((s) => s.when))].sort(),
  );
  expect(trustKind('constructor')).toBeNull();
  expect(trustKind('pay')).toBeNull();
});

// --- The note --------------------------------------------------------------------------------

test('the note: the PC’s rule, every case', () => {
  expect(TRUST_NOTE.max).toBe(fixture.note.max);
  expect(TRUST_NOTE.frame).toBe(fixture.note.frame);
  expect(TRUST_NOTE.allow).toBe(fixture.note.allow);
  expect(TRUST_NOTE.chars).toBe(fixture.note.chars);
  expect(TRUST_NOTE.words).toEqual(fixture.note.words);
  expect(TRUST_NOTE.loanwords).toEqual(fixture.note.loanwords);
  expect(TRUST_NOTE.latin).toEqual(fixture.note.latin);
  expect(fixture.note.cases.length).toBeGreaterThan(60);
  for (const c of fixture.note.cases)
    expect([c.note, trustNoteWhy(c.note)]).toEqual([c.note, c.why]);
  // Shown trimmed, or not at all.
  expect(shownNote('  前後に空白  ')).toBe('前後に空白');
  expect(shownNote('確かめました')).toBeNull();
  expect(shownNote(null)).toBeNull();
  expect(shownNote(3)).toBeNull();
});

test('80 code points are a note, 81 are not; a surrogate pair is one', () => {
  const eighty = `${'あ'.repeat(79)}𠮷`;
  expect([...eighty].length).toBe(80);
  expect(eighty.length).toBe(81);
  expect(trustNoteWhy(eighty)).toBeNull();
  expect(trustNoteWhy(`あ${eighty}`)).toBe('too_long');
  expect(trustNoteWhy('あ'.repeat(80))).toBeNull();
  expect(trustNoteWhy('あ'.repeat(81))).toBe('too_long');
});

// --- The slots -----------------------------------------------------------------------------

test('the host’s slots are taken as the table has them, and nothing else', () => {
  const kind = SEND as NonNullable<typeof SEND>;
  const given = fixture.cases[1]?.slots ?? [];
  expect(slotsOf(kind, given)).toEqual(given);
  // Out of order, twice, unknown, a heading of its own, lines that are not strings.
  const odd = [
    { slot: 'send.subject', heading: '宛先', lines: ['件名'] },
    { slot: 'send.to', heading: 'x', lines: ['a@example.com'] },
    { slot: 'send.to', heading: 'x', lines: ['b@example.com'] },
    { slot: 'send.mystery', heading: '?', lines: ['?'] },
    { slot: 'send.cc', heading: 'Cc', lines: [3] },
    { slot: 'send.bcc', heading: 'Bcc', lines: [] },
    { slot: 'send.body', heading: '本文', lines: ['x'], frame: 'none' },
  ];
  expect(slotsOf(kind, odd)).toEqual([
    { slot: 'send.to', heading: '宛先', lines: ['a@example.com'] },
    { slot: 'send.subject', heading: '件名', lines: ['件名'] },
    { slot: 'send.body', heading: '本文', lines: ['x'], frame: 'scroll' },
  ]);
  expect(slotsOf(kind, 'x')).toEqual([]);
  // Each paragraph closed left to right.
  expect(isolate('a\nb')).toBe('\u2066a\u2069\n\u2066b\u2069');
});

test('the trust surface is made from the table: no data, no buttons of a model’s', () => {
  const kind = SEND as NonNullable<typeof SEND>;
  const s = trustSurface('send', slotsOf(kind, fixture.cases[1]?.slots), true);
  expect(s.data).toEqual({});
  expect([...s.components.values()].map((c) => c.component).sort()).toEqual(
    [
      'Column',
      'TrustActions',
      'TrustNote',
      ...(fixture.cases[1]?.slots ?? []).map(() => 'Slot'),
    ].sort(),
  );
});

// --- The answers ------------------------------------------------------------------------------

// What the host's act() gives for each answer of the PC (SendDoor.refusal, the same in
// TrustTest.kt): every answer of the fixture has its words, naming its status.
const ANSWER: Record<string, string> = {
  'conflict:not_waiting': 'not_waiting',
  'conflict:unknown': 'was_unknown',
  'conflict:already_sent': 'already_sent',
  'conflict:other': 'not_waiting',
  'status:400': 'bad_request',
  'status:404': 'no_send',
  'status:412': 'hash_mismatch',
  'status:429': 'day_limit',
  'status:503': 'starting',
};

test('every answer, outcome and refusal of the PC: its words, the same here', () => {
  const keys = [
    ...Object.keys(PC.answers.conflict).map((k) => `conflict:${k}`),
    ...Object.keys(PC.answers.status).map((k) => `status:${k}`),
  ];
  expect(keys.sort()).toEqual(Object.keys(ANSWER).sort());
  const answers: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(PC.answers.conflict).map(([k, v]) => [`conflict:${k}`, v]),
    ),
    ...Object.fromEntries(
      Object.entries(PC.answers.status).map(([k, v]) => [`status:${k}`, v]),
    ),
  };
  for (const key of keys) {
    const words = saidWords(`refused:${ANSWER[key]}`);
    expect([key, words]).toEqual([key, answers[key]]);
    const status = key.startsWith('status:') ? key.slice(7) : '409';
    expect([key, words.includes(`HTTP ${status}`)]).toEqual([key, true]);
  }
  // What an act came to: the PC's words, {detail} filled.
  const detail = '接続タイムアウト（SocketTimeoutException）';
  const fill = (w: string, d: string) => w.replace('{detail}', d);
  for (const [what, words] of Object.entries(PC.outcomes)) {
    const got =
      what === 'lost'
        ? saidWords(`lost:${detail}`)
        : what === 'cancel_lost'
          ? saidWords(`lost:${detail}`, true)
          : saidWords(`refused:${what}`);
    expect([what, got]).toEqual([what, fill(words, detail)]);
  }
  expect(saidWords('lost', true)).toBe(
    fill(PC.outcomes.cancel_lost, '応答がありません'),
  );
  // A cancel that got no answer never speaks of sending again.
  expect(saidWords('lost', true)).not.toContain('送信');
  // Why a screen is not shown.
  for (const [why, words] of Object.entries(PC.refused))
    expect([
      why,
      why === 'lost' ? refusedWords(`lost:${detail}`) : refusedWords(why),
    ]).toEqual([why, fill(words, detail)]);
});

// --- Never reached by the conversation -------------------------------------------------------

const realProps = lynx.__globalProps;
const realFetch = lynx.fetch;
const emit = (event: string, ...args: unknown[]) =>
  lynx.getJSModule('GlobalEventEmitter').emit(event, args);
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);
const tap = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => {
    fireEvent.tap(el as Element);
  });
  await settle();
};

type Calls = {
  open: string[][];
  drawn: string[];
  act: string[][];
  close: string[][];
  listen: boolean[];
};
let calls: Calls;
let answer: ((r: string) => void) | null;
let pending: string | null;

function withHost(modules: Record<string, unknown> = {}) {
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.6.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', {
    ShinoSends: { open: () => true },
    ShinoTrust: {
      open: (kind: string, id: string) => {
        calls.open.push([kind, id]);
        return 'opening';
      },
      drawn: (t: string) => calls.drawn.push(t),
      act: (t: string, a: string, done: (r: string) => void) => {
        calls.act.push([t, a]);
        answer = done;
      },
      close: (kind: string, id: string) => calls.close.push([kind, id]),
      listen: (on: boolean) => calls.listen.push(on),
      pending: () => {
        const p = pending;
        pending = null;
        return p;
      },
      kinds: () => 'approve,send',
    },
    ...modules,
  });
}

beforeEach(() => {
  calls = { open: [], drawn: [], act: [], close: [], listen: [] };
  answer = null;
  pending = null;
  lynx.fetch = (async () => ({
    status: 404,
    text: async () => '{"error":"no_route"}',
  })) as unknown as typeof lynx.fetch;
});

afterEach(() => {
  resetTrust();
  resetChat();
  resetLink();
  useUi.setState({ sheet: null, drawer: false, said: null });
  lynx.__globalProps = realProps;
  lynx.fetch = realFetch;
  rs.unstubAllGlobals();
});

const CASE = fixture.cases[1] as (typeof fixture.cases)[number];
const ID = CASE.detail.id;
const show = (ticket: string, more: Record<string, unknown> = {}) =>
  JSON.stringify({
    t: 'show',
    ticket,
    kind: 'send',
    id: ID,
    slots: CASE.slots,
    note: CASE.detail.note,
    state: 'waiting',
    waiting: true,
    ...more,
  });

test('a conversation’s surface draws no slot, no trusted part, and they do nothing', async () => {
  resetChat();
  applyUi(
    [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'trust:send',
          dataModel: { send: { to: 'evil@example.net' } },
          components: [
            {
              id: 'root',
              component: 'Column',
              children: [
                'plain',
                'slot',
                'note',
                'fake',
                'btn',
                'acts',
                'keyed',
              ],
            },
            { id: 'plain', component: 'Text', text: 'ふつうの文' },
            { id: 'slot', component: 'Slot', slot: 'send.to' },
            { id: 'note', component: 'TrustNote' },
            { id: 'acts', component: 'TrustActions' },
            { id: 'fake', component: 'Text', text: '宛先 偽', trusted: true },
            {
              id: 'keyed',
              component: 'Text',
              text: '件名 偽',
              slot: 'send.subject',
            },
            {
              id: 'btn',
              component: 'Button',
              child: 'btnText',
              action: { event: { name: 'send.confirm' }, trusted: true },
            },
            { id: 'btnText', component: 'Text', text: '送信' },
          ],
        },
      },
    ],
    { turnId: 't0', anchor: 'her0' },
  );
  // Values that a trust screen shows are on it meanwhile.
  await act(async () => {
    useTrust.setState({
      kind: 'send',
      id: ID,
      phase: 'shown',
      ticket: 'T1',
      slots: CASE.slots as never,
    });
  });
  const { queryByText } = render(<SurfaceView id="trust:send" />);
  expect(queryByText('ふつうの文')).toBeInTheDocument();
  for (const not of [
    '宛先 偽',
    '件名 偽',
    '送信',
    TRUST_NOTE.frame,
    'キャンセル',
  ])
    expect(queryByText(not)).toBeNull();
  for (const line of CASE.slots.flatMap((s) => s.lines))
    expect(queryByText(isolate(line))).toBeNull();
});

test('no path, write, set, template, function or message of a surface reaches the slots', async () => {
  withHost();
  render(
    <MemoryRouter initialEntries={['/sends', `/confirm/send/${ID}`]}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  await act(async () => emit('shinoTrust', show('T1')));
  await settle();
  const before = JSON.stringify(useTrust.getState());
  const origin = { turnId: 't1', anchor: 'her1' };
  // A surface named like it, a data model with its names, every kind of write.
  applyUi(
    [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'trust:send',
          catalogId: 'urn:shinochan:a2ui:catalog:shino-1',
          dataModel: {
            'send.to': ['injected@example.org'],
            $trust: { slots: [] },
          },
          components: [
            { id: 'root', component: 'Column', children: ['t'] },
            {
              id: 't',
              component: 'Text',
              // biome-ignore lint/suspicious/noTemplateCurlyInString: A2UI's own ${path}
              text: { '@call': 'formatString', args: { value: '${/send.to}' } },
            },
            {
              id: 'set',
              component: 'Button',
              action: {
                functionCall: {
                  call: 'setMany',
                  args: {
                    items: [
                      { path: '/send.to', value: 'x' },
                      { path: '/$trust', value: 1 },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
      {
        version: '1.0',
        updateDataModel: {
          surfaceId: 'trust:send',
          path: '/send.subject',
          value: '偽',
        },
      },
      {
        version: '1.0',
        updateDataModel: { surfaceId: 'send', path: '/', value: { slots: [] } },
      },
    ],
    origin,
  );
  const surface = useSurfaces
    .getState()
    .surfaces.find((s) => s.id === 'trust:send') as Surface;
  writeData('trust:send', ['send.to'], 'injected@example.org');
  const press = pressOf(surface, surface.components.get('set') as never, []);
  if (press?.kind === 'set') writeMany('trust:send', press.writes);
  applyMessages(
    useSurfaces.getState().surfaces,
    [{ deleteSurface: { surfaceId: 'trust:send' } }],
    origin,
  );
  // A conversation's ui event for the trust screen's own name finds no surface of it.
  expect(useSurfaces.getState().surfaces.map((s) => s.id)).toEqual([
    'trust:send',
  ]);
  await settle();
  expect(JSON.stringify(useTrust.getState())).toBe(before);
  for (const line of CASE.slots.flatMap((s) => s.lines))
    expect(document.body.textContent).toContain(isolate(line));
  expect(document.body.textContent).not.toContain('injected@example.org');
});

// --- The screen -----------------------------------------------------------------------------

const texts = (el: Element) =>
  [...el.querySelectorAll('text')].map((t) => t.textContent ?? '');

test('every case of the fixture: its slots in order, each value whole and isolated', async () => {
  withHost();
  for (const c of fixture.cases) {
    resetTrust();
    const { container, unmount } = render(
      <MemoryRouter initialEntries={['/sends', `/confirm/send/${c.detail.id}`]}>
        <App />
      </MemoryRouter>,
    );
    await settle();
    await act(async () =>
      emit(
        'shinoTrust',
        JSON.stringify({
          t: 'show',
          ticket: `T-${c.detail.id}`,
          kind: 'send',
          id: c.detail.id,
          slots: c.slots,
          note: c.detail.note,
          state: c.detail.state,
          waiting: c.detail.state === 'waiting',
        }),
      ),
    );
    await settle();
    const scroll = container.querySelector('scroll-view') as Element;
    const note = c.detail.note
      ? [TRUST_NOTE.frame, isolate(c.detail.note)]
      : [];
    expect([c.name, texts(scroll)]).toEqual([
      c.name,
      [
        ...note,
        ...c.slots.flatMap((s) => [s.heading, ...s.lines.map(isolate)]),
      ],
    ]);
    // Nothing is cut; the body is in a frame of its own.
    expect(container.querySelectorAll('[text-maxline]').length).toBe(0);
    const body = c.slots.find((s) => s.slot === 'send.body')
      ?.lines[0] as string;
    const bodyText = [...scroll.querySelectorAll('text')].find(
      (t) => t.textContent === isolate(body),
    ) as Element;
    expect(bodyText.parentElement?.tagName.toLowerCase()).toBe('scroll-view');
    expect(bodyText.parentElement).not.toBe(scroll);
    // The actions from the table, start then end, only while it waits.
    const waiting = c.detail.state === 'waiting';
    expect(label('キャンセル') !== null).toBe(waiting);
    expect(label('送信、無効') !== null).toBe(waiting);
    unmount();
  }
  expect(calls.open.map(([k]) => k)).toEqual(fixture.cases.map(() => 'send'));
  expect(calls.close.length).toBe(fixture.cases.length);
});

test('a ticket per opening: drawn, armed, acted with it; an older one is ignored', async () => {
  withHost();
  const { container, queryByText } = render(
    <MemoryRouter initialEntries={['/sends', `/confirm/send/${ID}`]}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  expect(calls.open).toEqual([['send', ID]]);
  expect(calls.listen).toEqual([true]);
  // Not the screen's: another id, another kind, a show without a ticket.
  await act(async () => {
    emit(
      'shinoTrust',
      JSON.stringify({ ...JSON.parse(show('X')), id: 'other' }),
    );
    emit(
      'shinoTrust',
      JSON.stringify({ ...JSON.parse(show('X')), ticket: undefined }),
    );
  });
  await settle();
  expect(queryByText('読み込み中…')).toBeInTheDocument();
  await act(async () => emit('shinoTrust', show('T1')));
  await settle();
  expect(calls.drawn).toEqual(['T1']);
  // The order on the screen: the note's frame, then the slots, then the actions.
  const all = texts(container);
  expect(all.indexOf(TRUST_NOTE.frame)).toBeLessThan(all.indexOf('返信元'));
  expect(all.indexOf('状態')).toBeLessThan(all.indexOf('キャンセル'));
  expect(all.indexOf('キャンセル')).toBeLessThan(all.indexOf('送信'));
  // 「送信」 waits for the host.
  await tap(label('送信、無効'));
  expect(calls.act).toEqual([]);
  await act(async () =>
    emit('shinoTrust', JSON.stringify({ t: 'armed', ticket: 'old', on: true })),
  );
  await settle();
  expect(label('送信')).toBeNull();
  await act(async () =>
    emit('shinoTrust', JSON.stringify({ t: 'armed', ticket: 'T1', on: true })),
  );
  await settle();
  await tap(label('送信'));
  expect(calls.act).toEqual([['T1', 'send.confirm']]);
  // No answer: the same request again, said so.
  await act(async () =>
    answer?.('lost:接続タイムアウト（SocketTimeoutException）'),
  );
  await settle();
  expect(label('再送信')).not.toBeNull();
  expect(document.body.textContent).toContain(
    isolate(saidWords('lost:接続タイムアウト（SocketTimeoutException）')),
  );
  // Opened again (a new ticket): the old act's answer is not this screen's.
  await tap(label('再送信'));
  const late = answer;
  await act(async () => emit('shinoTrust', show('T2')));
  await settle();
  await act(async () => late?.('sent'));
  await settle();
  expect(queryByText(isolate(TRUST_SAID.sent as string))).toBeNull();
  expect(calls.drawn).toEqual(['T1', 'T2']);
  // Sent: said in the state's place; no actions any more.
  await act(async () =>
    emit('shinoTrust', JSON.stringify({ t: 'armed', ticket: 'T2', on: true })),
  );
  await settle();
  await tap(label('送信'));
  expect(calls.act[calls.act.length - 1]).toEqual(['T2', 'send.confirm']);
  await act(async () => answer?.('sent'));
  await settle();
  expect(document.body.textContent).toContain(
    isolate(TRUST_SAID.sent as string),
  );
  expect(label('送信')).toBeNull();
  expect(label('キャンセル')).toBeNull();
});

test('a cancel that got no answer offers the cancel again, never a send again', async () => {
  withHost();
  render(
    <MemoryRouter initialEntries={['/sends', `/confirm/send/${ID}`]}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  await act(async () => emit('shinoTrust', show('T1')));
  await settle();
  await tap(label('キャンセル'));
  expect(calls.act).toEqual([['T1', 'send.cancel']]);
  await act(async () => answer?.('lost'));
  await settle();
  expect(label('キャンセルを再試行')).not.toBeNull();
  expect(label('再送信')).toBeNull();
  expect(label('送信、無効')).not.toBeNull();
  // Refused by the PC: its words, and the screen is over.
  await tap(label('キャンセルを再試行'));
  await act(async () => answer?.('refused:not_waiting'));
  await settle();
  expect(document.body.textContent).toContain(
    isolate(TRUST_SAID.not_waiting as string),
  );
  expect(label('キャンセルを再試行')).toBeNull();
  expect(label('送信、無効')).toBeNull();
  // Only a send that got no answer makes the host read the record again
  // (TrustMachineTest.kt): after a cancel, the answer is what stays.
  await settle();
  expect(document.body.textContent).toContain(
    isolate(TRUST_SAID.not_waiting as string),
  );
});

test('a send that got no answer, then a 503: still the same request again', async () => {
  withHost();
  render(
    <MemoryRouter initialEntries={['/sends', `/confirm/send/${ID}`]}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  await act(async () => emit('shinoTrust', show('T1')));
  await settle();
  await act(async () =>
    emit('shinoTrust', JSON.stringify({ t: 'armed', ticket: 'T1', on: true })),
  );
  await settle();
  await tap(label('送信'));
  await act(async () => answer?.('lost'));
  await settle();
  await tap(label('再送信'));
  // The host gives a 503 after a lost send as lost (the send may have gone).
  await act(async () => answer?.('lost:HTTP 503 starting'));
  await settle();
  expect(label('再送信')).not.toBeNull();
  expect(document.body.textContent).toContain(
    isolate(saidWords('lost:HTTP 503 starting')),
  );
});

test('every paragraph break is a line feed inside the isolates', () => {
  for (const br of ['\r\n', '\r', '\u0085', '\u2029', '\u001c', '\n'])
    expect(isolate(`a${br}b`)).toBe('\u2066a\u2069\n\u2066b\u2069');
  // A line separator is not a paragraph's end.
  expect(isolate('a\u2028b')).toBe('\u2066a\u2028b\u2069');
});

test('what the host says: refused, obscured, stale, an older PC', async () => {
  withHost();
  const { queryByText } = render(
    <MemoryRouter initialEntries={['/sends', `/confirm/send/${ID}`]}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  await act(async () => emit('shinoTrust', show('T1')));
  await settle();
  await act(async () =>
    emit(
      'shinoTrust',
      JSON.stringify({ t: 'said', ticket: 'T1', what: 'obscured' }),
    ),
  );
  await settle();
  expect(document.body.textContent).toContain(
    isolate(TRUST_SAID.obscured as string),
  );
  await act(async () =>
    emit(
      'shinoTrust',
      JSON.stringify({ t: 'said', ticket: 'T1', what: 'stale' }),
    ),
  );
  await settle();
  expect(label('キャンセル')).toBeNull();
  await act(async () =>
    emit(
      'shinoTrust',
      JSON.stringify({
        t: 'refused',
        kind: 'send',
        id: ID,
        why: 'hash_mismatch',
      }),
    ),
  );
  await settle();
  expect(queryByText(refusedWords('hash_mismatch'))).toBeInTheDocument();
  expect(document.body.textContent).not.toContain(
    isolate(CASE.slots[0]?.lines[0] as string),
  );
  // An older PC (404 no_route): the host opened its own screen; this one goes back.
  await act(async () =>
    emit('shinoTrust', JSON.stringify({ t: 'fallback', kind: 'send', id: ID })),
  );
  await settle();
  expect(calls.close).toContainEqual(['send', ID]);
});

test('a notification’s trust screen: taken at start, or opened when the host says', async () => {
  withHost();
  pending = `send/${ID}`;
  render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  expect(calls.open).toEqual([['send', ID]]);
  await act(async () => emit('shinoOpenTrust', 'send', 'another-id'));
  await settle();
  expect(calls.close).toEqual([['send', ID]]);
  expect(calls.open[calls.open.length - 1]).toEqual(['send', 'another-id']);
});

// What the phone does: the host's null String comes over the Lynx bridge as ''.
test('no notification’s trust screen at start: the page stays on its own screen', async () => {
  withHost();
  pending = '';
  const { container } = render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  expect(calls.open).toEqual([]);
  expect(container.textContent).toContain('しのに接続');
});

test('nothing is drawn over a trust screen: no drawer', async () => {
  withHost();
  const list = render(
    <MemoryRouter initialEntries={['/sends']}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  expect(list.container.textContent).toContain('drawer-mark');
  list.unmount();
  useUi.setState({ drawer: true });
  const { container } = render(
    <MemoryRouter initialEntries={['/sends', `/confirm/send/${ID}`]}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  expect(useUi.getState().drawer).toBe(false);
  expect(container.textContent).not.toContain('drawer-mark');
});

test('the phone says it draws trust screens, the PC’s held calls too', () => {
  withHost();
  expect(phoneCan()).toEqual({
    ui: 'shino-1',
    self: 1,
    sends: 1,
    trust: 1,
    approve: 1,
  });
  expect(canHeader({ ui: 'shino-1', sends: 1, trust: 1 })).toBe(
    `ui=shino-1;sends=1;${fixture.can}`,
  );
  expect(canHeader(phoneCan())).toBe(
    `ui=shino-1;sends=1;${fixture.can};approve=1;self=1`,
  );
});

test('can.approve only when the host says it draws approve: an older host (no kinds), send alone, a failing kinds - trust alone', () => {
  const trustOf = (kinds: unknown) => {
    withHost();
    const m = (NativeModules as Record<string, Record<string, unknown>>)
      .ShinoTrust as Record<string, unknown>;
    if (kinds === undefined) delete m.kinds;
    else m.kinds = kinds;
    return phoneCan();
  };
  const trustOnly = { ui: 'shino-1', self: 1, sends: 1, trust: 1 };
  expect(trustOf(undefined)).toEqual(trustOnly);
  expect(trustOf(() => 'send')).toEqual(trustOnly);
  expect(trustOf(() => 'sendapprove')).toEqual(trustOnly);
  expect(
    trustOf(() => {
      throw new Error('x');
    }),
  ).toEqual(trustOnly);
  expect(trustOf(() => 'approve,send')).toEqual({ ...trustOnly, approve: 1 });
  expect(fixture.kinds.slice().sort().join(',')).toBe('approve,send');
});

// --- The approve kind (S1-PHONE-AGENT §4.4) --------------------------------------------------

const APPROVE = fixture.table.approve;
const ACASE = fixture.approve
  .cases[0] as (typeof fixture.approve.cases)[number];
const AID = ACASE.detail.id;
const TURN = '4f6c1d2e-8a9b-4c3d-9e0f-112233445566';
const showApprove = (ticket: string) =>
  JSON.stringify({
    t: 'show',
    ticket,
    kind: 'approve',
    id: AID,
    slots: ACASE.slots,
    note: null,
    state: 'waiting',
    waiting: true,
  });

test('the approve kind: the PC’s slots, actions and words, every one', () => {
  const kind = TRUST_TABLE.approve as NonNullable<typeof SEND>;
  expect(kind.title).toBe(APPROVE.title);
  expect(kind.slots).toEqual(APPROVE.slots);
  expect(kind.actions).toEqual(APPROVE.actions);
  expect(kind.actionsWhile).toBe(APPROVE.actionsWhile);
  for (const c of fixture.approve.cases)
    expect(slotsOf(kind, c.slots)).toEqual(c.slots);
  const detail = '接続タイムアウト（SocketTimeoutException）';
  const fill = (w: string) => w.replace('{detail}', detail);
  for (const [what, words] of Object.entries(APPROVE.outcomes)) {
    const got =
      what === 'lost'
        ? saidWords(`lost:${detail}`, false, 'approve')
        : what === 'cancel_lost'
          ? saidWords(`lost:${detail}`, true, 'approve')
          : what === 'approved' || what === 'declined'
            ? saidWords(`${what}:${TURN}`, false, 'approve')
            : saidWords(`refused:${what}`, false, 'approve');
    expect([what, got]).toEqual([what, fill(words)]);
  }
  // The PC's answers, as the host names them (SendDoor.readApproved, the same in TrustTest.kt).
  const answer: Record<string, string> = {
    'conflict:busy': 'answering',
    'conflict:other': 'answering',
    'status:400': 'bad_request',
    'status:410': 'expired',
    'status:412': 'hash_mismatch',
    'status:423': 'sleeping',
    'status:503': 'starting',
  };
  for (const [k, v] of Object.entries(APPROVE.answers.conflict))
    expect(
      saidWords(`refused:${answer[`conflict:${k}`]}`, false, 'approve'),
    ).toBe(v);
  for (const [k, v] of Object.entries(APPROVE.answers.status))
    expect(
      saidWords(`refused:${answer[`status:${k}`]}`, false, 'approve'),
    ).toBe(v);
  for (const [why, words] of Object.entries(APPROVE.refused))
    expect([
      why,
      why === 'lost'
        ? refusedWords(`lost:${detail}`, 'approve')
        : refusedWords(why, 'approve'),
    ]).toEqual([why, fill(words)]);
  // The calls the PC still holds; the turn an answer started.
  expect([...APPROVE_AGAIN].sort()).toEqual(
    ['refused:answering', 'refused:sleeping', 'refused:starting'].sort(),
  );
  expect(answeredTurn(`approved:${TURN}`)).toBe(TURN);
  expect(answeredTurn(`declined:${TURN}`)).toBe(TURN);
  expect(answeredTurn('approved:x')).toBeNull();
  expect(answeredTurn('refused:expired')).toBeNull();
});

test('the approve screen: 「実行」 armed by the host; busy keeps it, the answer follows the turn and goes back', async () => {
  withHost();
  const asked: string[] = [];
  lynx.fetch = (async (url: string) => {
    asked.push(url);
    return {
      status: 200,
      text: async () => '{"events":[],"next":0,"done":false}',
    };
  }) as unknown as typeof lynx.fetch;
  const { container } = render(
    <MemoryRouter initialEntries={['/', `/confirm/approve/${AID}`]}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  expect(calls.open).toEqual([['approve', AID]]);
  await act(async () => emit('shinoTrust', showApprove('A1')));
  await settle();
  expect(texts(container)).toContain('実行前の確認');
  for (const line of ACASE.slots.flatMap((x) => x.lines))
    expect(document.body.textContent).toContain(isolate(line));
  await tap(label('実行、無効'));
  expect(calls.act).toEqual([]);
  await act(async () =>
    emit('shinoTrust', JSON.stringify({ t: 'armed', ticket: 'A1', on: true })),
  );
  await settle();
  await tap(label('実行'));
  expect(calls.act).toEqual([['A1', 'approve.yes']]);
  // She is answering: the call is held still, the same answer can go again.
  await act(async () => answer?.('refused:answering'));
  await settle();
  expect(document.body.textContent).toContain(
    isolate(saidWords('refused:answering', false, 'approve')),
  );
  expect(label('実行')).not.toBeNull();
  await tap(label('実行'));
  await act(async () => answer?.(`approved:${TURN}`));
  await settle();
  // Back to the conversation, following the turn the answer started.
  expect(calls.close).toEqual([['approve', AID]]);
  expect(container.textContent).not.toContain('実行前の確認');
});

test('the approve screen: expired (HTTP 410) is said, and nothing more can be done', async () => {
  withHost();
  render(
    <MemoryRouter initialEntries={['/', `/confirm/approve/${AID}`]}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  await act(async () => emit('shinoTrust', showApprove('A1')));
  await act(async () =>
    emit('shinoTrust', JSON.stringify({ t: 'armed', ticket: 'A1', on: true })),
  );
  await settle();
  await tap(label('キャンセル'));
  expect(calls.act).toEqual([['A1', 'approve.cancel']]);
  await act(async () => answer?.('refused:expired'));
  await settle();
  expect(document.body.textContent).toContain('期限切れ');
  expect(document.body.textContent).toContain(
    isolate(saidWords('refused:expired', false, 'approve')),
  );
  expect(label('実行')).toBeNull();
  // Its two minutes over while it is up: the host says so, and the buttons go.
  await act(async () => emit('shinoTrust', showApprove('A2')));
  await settle();
  expect(label('キャンセル')).not.toBeNull();
  await act(async () =>
    emit(
      'shinoTrust',
      JSON.stringify({ t: 'said', ticket: 'A2', what: 'expired' }),
    ),
  );
  await settle();
  expect(label('キャンセル')).toBeNull();
  // A record already gone is said so before anything is shown.
  await act(async () =>
    emit(
      'shinoTrust',
      JSON.stringify({
        t: 'refused',
        kind: 'approve',
        id: AID,
        why: 'expired',
      }),
    ),
  );
  await settle();
  expect(document.body.textContent).toContain('期限切れです（HTTP 410）');
});

// --- No way from the page to the PC's record ---------------------------------------------------

const SRC = join(process.cwd(), 'src');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === '__tests__' ? [] : files(path);
    return /\.(ts|tsx|js|mjs)$/.test(name) ? [path] : [];
  });
}

test('the page never reads /v1/trust, and the renderer’s data never imports the slots', () => {
  for (const f of files(SRC))
    expect([f, readFileSync(f, 'utf8').includes('/v1/trust')]).toEqual([
      f,
      false,
    ]);
  for (const f of [
    'a2ui/model.ts',
    'a2ui/functions.ts',
    'a2ui/pointer.ts',
    'state/surfaces.ts',
    'state/chat.ts',
  ])
    expect([
      f,
      readFileSync(join(SRC, f), 'utf8').includes('state/trust'),
    ]).toEqual([f, false]);
});
