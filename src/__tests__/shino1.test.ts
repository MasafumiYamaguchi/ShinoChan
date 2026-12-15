import { expect, test } from '@rstest/core';

import { chartSvg, escapeXml, MAX_CHART_ITEMS } from '../a2ui/chart';
import {
  evaluate,
  formatDate,
  formatNumber,
  freshSteps,
  MAX_LIST,
  MAX_NODES,
} from '../a2ui/functions';
import {
  applyMessages,
  type Component,
  callOf,
  labelOf,
  pressOf,
  resolve,
  type Surface,
  setAt,
} from '../a2ui/model';
import { SHINO_CATALOG_1 } from '../door/client';
import { remindText, withOffset } from '../state/remind';

// The shino-1 catalog (docs/connection.md, 「画面の拡張 shino-1」): pure functions, buttons
// that write here, Chart, and the reminder button's checks.

const call = (name: string, args: object = {}) => ({ '@call': name, args });
const path = (p: string) => ({ '@path': p });
const DATA = {
  a: 7,
  b: 2,
  s: '12',
  items: [
    { name: 'お茶', yen: 150, done: true },
    { name: 'パン', yen: 230, done: false },
    { name: '本', yen: '1200', done: true },
  ],
};
const ev = (v: unknown, data: unknown = DATA) =>
  evaluate(v, data, [], freshSteps());

test('arithmetic: a and b, or values; numbers in strings are numbers', () => {
  expect(ev(call('add', { a: path('/a'), b: path('/b') }))).toBe(9);
  expect(ev(call('add', { values: [1, 2, path('/s')] }))).toBe(15);
  expect(ev(call('sub', { a: path('/a'), b: 10 }))).toBe(-3);
  expect(ev(call('mul', { values: [2, 3, 4] }))).toBe(24);
  expect(ev(call('div', { a: 7, b: 2 }))).toBe(3.5);
  expect(ev(call('mod', { a: 7, b: 3 }))).toBe(1);
  expect(ev(call('min', { values: [3, -1, 2] }))).toBe(-1);
  expect(ev(call('max', { values: [3, -1, 2] }))).toBe(3);
  expect(ev(call('abs', { value: -4 }))).toBe(4);
  expect(ev(call('round', { value: 1.23456, digits: 2 }))).toBe(1.23);
  expect(ev(call('round', { value: 1234, digits: -2 }))).toBe(1200);
  // Nested.
  expect(
    ev(call('mul', { a: call('add', { a: 1, b: 2 }), b: path('/b') })),
  ).toBe(6);
});

test('nothing from 0, from what is not a number, or from too big a number', () => {
  expect(ev(call('div', { a: 1, b: 0 }))).toBeUndefined();
  expect(ev(call('mod', { a: 1, b: 0 }))).toBeUndefined();
  expect(ev(call('add', { a: 'x', b: 1 }))).toBeUndefined();
  expect(ev(call('add', { a: path('/missing'), b: 1 }))).toBeUndefined();
  expect(ev(call('mul', { a: 1e308, b: 10 }))).toBeUndefined();
  expect(ev(call('add', {}))).toBeUndefined();
  // A function it does not know, or one of the prototype's names.
  expect(ev(call('fetch', { url: 'https://example.invalid' }))).toBeUndefined();
  expect(ev(call('constructor'))).toBeUndefined();
  expect(ev(call('toString'))).toBeUndefined();
});

test('lists: sum, count, avg, with a field or not', () => {
  const list = path('/items');
  expect(ev(call('sum', { list, field: 'yen' }))).toBe(1580);
  expect(ev(call('avg', { list, field: 'yen' }))).toBeCloseTo(526.67, 1);
  expect(ev(call('count', { list }))).toBe(3);
  expect(ev(call('count', { list, field: 'done' }))).toBe(2);
  expect(ev(call('count', { list, field: 'name', equals: 'パン' }))).toBe(1);
  expect(ev(call('sum', { list: [1, 2, 'x', 3] }))).toBe(6);
  expect(ev(call('sum', { list: 'x' }))).toBeUndefined();
  expect(ev(call('length', { value: list }))).toBe(3);
  expect(ev(call('length', { value: 'あいう' }))).toBe(3);
  // Over the longest list: nothing.
  const long = Array.from({ length: MAX_LIST + 1 }, () => 1);
  expect(ev(call('sum', { list: path('/long') }), { long })).toBeUndefined();
  expect(
    ev(call('sum', { list: path('/long') }), { long: long.slice(1) }),
  ).toBe(MAX_LIST);
});

test('comparing, logic, and if (only the branch taken)', () => {
  expect(ev(call('eq', { a: path('/a'), b: 7 }))).toBe(true);
  expect(ev(call('ne', { a: 'x', b: 'x' }))).toBe(false);
  expect(ev(call('eq', { a: {}, b: {} }))).toBe(false);
  expect(ev(call('lt', { a: 1, b: path('/s') }))).toBe(true);
  expect(ev(call('ge', { a: 'b', b: 'a' }))).toBe(true);
  expect(ev(call('gt', { a: 'x', b: 1 }))).toBeUndefined();
  expect(ev(call('and', { values: [true, 1, 'x'] }))).toBe(true);
  expect(ev(call('and', { values: [true, 0] }))).toBe(false);
  expect(ev(call('or', { a: false, b: '' }))).toBe(false);
  expect(ev(call('not', { value: '' }))).toBe(true);
  expect(
    ev(
      call('if', {
        cond: call('gt', { a: path('/a'), b: 5 }),
        // biome-ignore lint/suspicious/noThenProperty: shino-1's own if
        then: '多い',
        else: '少ない',
      }),
    ),
  ).toBe('多い');
  // The branch not taken is not worked out: the steps it would spend are left.
  const steps = freshSteps();
  const heavy = call('sum', { list: path('/long') });
  evaluate(
    // biome-ignore lint/suspicious/noThenProperty: shino-1's own if
    call('if', { cond: false, then: heavy, else: 1 }),
    { long: Array.from({ length: 900 }, () => 1) },
    [],
    steps,
  );
  expect(steps.left).toBeGreaterThan(9_990);
});

test('formatting numbers and times, purely', () => {
  expect(formatNumber(1234567.891, 2, true)).toBe('1,234,567.89');
  expect(formatNumber(-1234, 0, true)).toBe('-1,234');
  expect(formatNumber(1234.5, undefined, false)).toBe('1234.5');
  expect(formatNumber(0.1 + 0.2, undefined, true)).toBe('0.3');
  expect(ev(call('formatNumber', { value: path('/s'), decimals: 1 }))).toBe(
    '12.0',
  );
  const at = new Date(2026, 11, 17, 15, 0).getTime();
  expect(formatDate(at, 'date')).toBe('12月17日(木)');
  expect(formatDate(at, 'time')).toBe('15:00');
  expect(formatDate(new Date(at).toISOString(), 'datetime')).toBe(
    '12月17日(木) 15:00',
  );
  expect(formatDate('昨日', 'date')).toBeUndefined();
  // formatString as before, and with the template from the data.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: A2UI's own ${path} syntax
  expect(ev(call('formatString', { value: '${/a}個で${/b}円' }))).toBe(
    '7個で2円',
  );
});

test('a value has at most 64 nodes; a drawing at most 10,000 steps', () => {
  let deep: unknown = 1;
  for (let i = 0; i <= MAX_NODES; i++) deep = call('add', { a: deep, b: 1 });
  expect(ev(deep)).toBeUndefined();
  let ok: unknown = 1;
  for (let i = 0; i < MAX_NODES; i++) ok = call('add', { a: ok, b: 1 });
  expect(ev(ok)).toBe(MAX_NODES + 1);

  const steps = freshSteps();
  // Each sum: its node, its path, and 998 items.
  const list = Array.from({ length: 998 }, () => 1);
  const sums = Array.from({ length: 11 }, () =>
    evaluate(call('sum', { list: path('/list') }), { list }, [], steps),
  );
  // The first ten fit; the eleventh does not.
  expect(sums.slice(0, 10)).toEqual(Array(10).fill(998));
  expect(sums[10]).toBeUndefined();
});

// --- Surfaces of the shino-1 catalog --------------------------------------------------

const ORIGIN = { turnId: 't1', anchor: 'm:1' };
function surface(components: object[], dataModel: object, catalogId?: string) {
  const [s] = applyMessages(
    [],
    [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's1',
          ...(catalogId ? { catalogId } : {}),
          components,
          dataModel,
        },
      },
    ],
    ORIGIN,
  );
  return s as Surface;
}
const button = (functionCall: object): Component => ({
  id: 'b',
  component: 'Button',
  child: 'bt',
  action: { functionCall },
});
const bt = { id: 'bt', component: 'Text', text: '足す' };

test('only a surface of the shino-1 catalog has its functions', () => {
  const shino = surface([], { a: 1 }, SHINO_CATALOG_1);
  const basic = surface([], { a: 1 });
  expect(shino.ext).toBe(true);
  expect(basic.ext).toBeUndefined();
  const sum = call('add', { a: path('/a'), b: 1 });
  expect(resolve(sum, shino.data, [], freshSteps())).toBe(2);
  // As before: formatString only.
  expect(resolve(sum, basic.data, [])).toBeUndefined();
});

test('set and setMany write here; nothing else does, and not on a basic surface', () => {
  const s = surface([bt], { n: 1, list: [] }, SHINO_CATALOG_1);
  const add = button({
    call: 'set',
    args: { path: '/n', value: call('add', { a: path('/n'), b: 1 }) },
  });
  expect(callOf(s, add)).toBe('set');
  const press = pressOf(s, add, [], freshSteps());
  expect(press).toEqual({ kind: 'set', writes: [{ path: ['n'], value: 2 }] });

  const many = button({
    call: 'setMany',
    args: {
      items: [
        { path: '/list/-', value: path('/n') },
        { path: '/n', value: 0 },
        { path: '/x', value: call('div', { a: 1, b: 0 }) },
      ],
    },
  });
  const both = pressOf(s, many, [], freshSteps());
  // Each worked out against the data before any is written; what is nothing is not written.
  expect(both).toEqual({
    kind: 'set',
    writes: [
      { path: ['list', '-'], value: 1 },
      { path: ['n'], value: 0 },
    ],
  });
  if (both?.kind !== 'set') throw new Error('set');
  const after = both.writes.reduce((d, w) => setAt(d, w.path, w.value), s.data);
  expect(after).toEqual({ n: 0, list: [1] });
  // An unsafe key writes nothing.
  const proto = pressOf(
    s,
    button({ call: 'set', args: { path: '/__proto__/x', value: 1 } }),
    [],
    freshSteps(),
  );
  if (proto?.kind !== 'set') throw new Error('set');
  expect(proto.writes.reduce((d, w) => setAt(d, w.path, w.value), s.data)).toBe(
    s.data,
  );
  // Too many at once, other calls, and a basic surface.
  const nine = button({
    call: 'setMany',
    args: {
      items: Array.from({ length: 9 }, () => ({ path: '/n', value: 1 })),
    },
  });
  expect(pressOf(s, nine, [], freshSteps())).toBeNull();
  expect(callOf(s, button({ call: 'openUrl', args: {} }))).toBeNull();
  expect(callOf(surface([bt], {}), add)).toBeNull();
  expect(pressOf(surface([bt], {}), add, [])).toBeNull();
});

test('a relative path writes in the item a template draws', () => {
  const s = surface([bt], { rows: [{ n: 1 }, { n: 5 }] }, SHINO_CATALOG_1);
  const inc = button({
    call: 'set',
    args: { path: 'n', value: call('add', { a: path('n'), b: 1 }) },
  });
  expect(pressOf(s, inc, ['rows', '1'], freshSteps())).toEqual({
    kind: 'set',
    writes: [{ path: ['rows', '1', 'n'], value: 6 }],
  });
});

test('the reminder button gives the words and time as they are', () => {
  const s = surface([bt], { when: '2026-12-17T15:00' }, SHINO_CATALOG_1);
  const remind = button({
    call: 'remind',
    args: { text: '歯医者', at: path('/when') },
  });
  expect(pressOf(s, remind, [], freshSteps())).toEqual({
    kind: 'remind',
    text: '歯医者',
    at: '2026-12-17T15:00',
  });
  expect(labelOf(s, 'bt', [], freshSteps())).toBe('足す');
});

test("a reminder's words: one line, no marks, not too long", () => {
  expect(remindText(' 歯医者 ')).toBe('歯医者');
  expect(remindText('歯医者\nに行く')).toBeNull();
  expect(remindText('歯\u202e医者')).toBeNull();
  expect(remindText('歯\u2066医者')).toBeNull();
  expect(remindText('')).toBeNull();
  expect(remindText('あ'.repeat(100))).not.toBeNull();
  expect(remindText('あ'.repeat(101))).toBeNull();
});

test("a reminder's time, with its offset", () => {
  expect(withOffset('2026-12-17T06:00:00Z', 9 * 60)).toBe(
    '2026-12-17T15:00:00+09:00',
  );
  expect(withOffset('2026-12-17T15:00:00+09:00', 0)).toBe(
    '2026-12-17T06:00:00+00:00',
  );
  // A time of the phone's own zone, as a DateTimeInput writes it.
  const local = withOffset('2026-12-17T15:00');
  expect(local).not.toBeNull();
  expect(Date.parse(local ?? '')).toBe(new Date(2026, 11, 17, 15, 0).getTime());
  expect(local).toMatch(/^2026-12-17T15:00:00[+-]\d\d:\d\d$/);
  expect(withOffset('2026-02-30T10:00')).toBeNull();
  expect(withOffset('2026-12-17')).toBeNull();
  expect(withOffset('明日の3時')).toBeNull();
});

// --- Chart ---------------------------------------------------------------------------------

const PALETTE = {
  ink: '#1f1d21',
  muted: '#6a656c',
  line: '#e2e0dc',
  series: ['#4f5f73', '#93473d'],
};

test('a chart is made of its own elements; the words are escaped', () => {
  const chart = chartSvg(
    'bar',
    [
      { label: '<script>alert(1)</script>', value: 3 },
      { label: '"><a href="https://example.invalid">', value: 5 },
      { label: 'x\u202ey', value: 1 },
    ],
    PALETTE,
  );
  if (!chart) throw new Error('chart');
  expect(chart.svg).not.toMatch(/<script|<a |href|on\w+=/i);
  expect(chart.svg).toContain('&lt;scri');
  expect(chart.svg).not.toContain('\u202e');
  const elements = new Set(
    [...chart.svg.matchAll(/<([a-z]+)/g)].map((m) => m[1]),
  );
  for (const e of elements)
    expect([
      'svg',
      'line',
      'rect',
      'text',
      'polyline',
      'circle',
      'path',
      'g',
    ]).toContain(e);
  expect(escapeXml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&#39;');
});

test('a chart leaves out what it cannot draw, and draws 200 at most', () => {
  const chart = chartSvg(
    'line',
    [
      { label: 'a', value: 1 },
      { label: 'b', value: Number.NaN },
      { label: 'c', value: 2e12 },
      { label: 'd', value: '3' },
      { label: 'e', value: 'x' },
      'not an item',
    ],
    PALETTE,
  );
  expect(chart?.items.map((i) => [i.label, i.value])).toEqual([
    ['a', 1],
    ['d', 3],
  ]);
  const many = Array.from({ length: 300 }, (_, i) => ({
    label: `${i}`,
    value: i,
  }));
  expect(chartSvg('bar', many, PALETTE)?.items.length).toBe(MAX_CHART_ITEMS);
  expect(chartSvg('bar', [], PALETTE)).toBeNull();
  expect(chartSvg('bar', 'x', PALETTE)).toBeNull();
  // A pie of nothing more than 0.
  expect(chartSvg('pie', [{ label: 'a', value: -1 }], PALETTE)).toBeNull();
  const pie = chartSvg(
    'pie',
    [
      { label: '食費', value: 3 },
      { label: '本', value: 1 },
    ],
    PALETTE,
  );
  expect(pie?.svg.match(/<path /g)?.length).toBe(2);
  // A colour that is not one is not put in.
  const odd = chartSvg('bar', [{ label: 'a', value: 1 }], {
    ...PALETTE,
    ink: 'red" onload="x',
    series: ['url(javascript:x)'],
  });
  expect(odd?.svg).not.toMatch(/onload|javascript/);
});
