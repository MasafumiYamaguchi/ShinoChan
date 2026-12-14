import { expect, test } from '@rstest/core';

import {
  type Action,
  actionOf,
  applyMessages,
  type Component,
  formatString,
  getAt,
  labelOf,
  MAX_SURFACES,
  plainText,
  pointer,
  resolve,
  type Surface,
  setAt,
} from '../a2ui/model';
import fixture from './fixtures/door-v1.json';

// A2UI v1.0 surfaces, as the 'ui' event brings them (docs/connection.md, 「画面の部品」).

const ORIGIN = { turnId: 't1', anchor: 'm:1' };
const v = '1.0';
const create = (surfaceId: string, more: object = {}) => ({
  version: v,
  createSurface: { surfaceId, ...more },
});
const one = (surfaces: Surface[], id = 's1') =>
  surfaces.find((s) => s.id === id) as Surface;

test('JSON Pointer: read, write, delete', () => {
  expect(pointer('')).toEqual([]);
  expect(pointer('/')).toEqual([]);
  expect(pointer('/a/b~1c/d~0e')).toEqual(['a', 'b/c', 'd~e']);
  const data = { a: { list: [{ name: 'x' }, { name: 'y' }] } };
  expect(getAt(data, pointer('/a/list/1/name'))).toBe('y');
  expect(getAt(data, pointer('/a/list/name'))).toBeUndefined();
  expect(getAt(data, pointer('/a/missing/deep'))).toBeUndefined();
  // Not the object's prototype.
  expect(getAt({}, ['constructor'])).toBeUndefined();

  const written = setAt(data, pointer('/a/list/0/name'), 'z');
  expect(getAt(written, pointer('/a/list/0/name'))).toBe('z');
  // A copy: the data before stays as it was.
  expect(data.a.list[0]?.name).toBe('x');
  // Made on the way.
  expect(setAt({}, pointer('/form/name'), 'しの')).toEqual({
    form: { name: 'しの' },
  });
  expect(setAt({ a: 1, b: 2 }, pointer('/a'), null)).toEqual({ b: 2 });
  expect(setAt([1, 2, 3], ['1'], null)).toEqual([1, 3]);
  expect(setAt([1], ['5'], 2)).toEqual([1, 2]);
  expect(setAt({ list: [1] }, pointer('/list/-'), 2)).toEqual({ list: [1, 2] });
  expect(setAt({ a: 1 }, [], { b: 2 })).toEqual({ b: 2 });
  expect(setAt({ a: 1 }, [], null)).toEqual({});
  const unsafe = setAt({}, ['__proto__', 'polluted'], true);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  expect(unsafe).toEqual({});
});

test('dynamic values: literals, paths, formatString', () => {
  const data = { user: { name: 'しの' }, items: [{ price: 800 }] };
  expect(resolve('そのまま', data, [])).toBe('そのまま');
  expect(resolve(3, data, [])).toBe(3);
  expect(resolve({ '@path': '/user/name' }, data, [])).toBe('しの');
  // Relative: against the item a template draws.
  expect(resolve({ '@path': 'price' }, data, ['items', '0'])).toBe(800);
  expect(
    resolve(
      {
        '@call': 'formatString',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: A2UI's own ${path} syntax
        args: { value: 'こんにちは、${/user/name}さん（${price}円）' },
      },
      data,
      ['items', '0'],
    ),
  ).toBe('こんにちは、しのさん（800円）');
  // biome-ignore lint/suspicious/noTemplateCurlyInString: A2UI's own ${path} syntax
  expect(formatString('${/nothing}!', data, [])).toBe('!');
  // Another function is not known here.
  expect(resolve({ '@call': 'now', args: {} }, data, [])).toBeUndefined();
  expect(plainText('**太字**と`code`と*斜体*')).toBe('太字とcodeと斜体');
});

test('messages make, change and delete surfaces', () => {
  let s = applyMessages(
    [],
    [
      create('s1', {
        components: [
          { id: 'root', component: 'Text', text: { '@path': '/greeting' } },
        ],
        dataModel: { greeting: 'やあ' },
      }),
    ],
    ORIGIN,
  );
  expect(one(s)).toMatchObject({ turnId: 't1', anchor: 'm:1' });
  expect(one(s).data).toEqual({ greeting: 'やあ' });

  // The same id again, without deleting it first: left out.
  const again = applyMessages(
    s,
    [create('s1', { dataModel: { greeting: 'x' } })],
    ORIGIN,
  );
  expect(one(again).data).toEqual({ greeting: 'やあ' });

  // A later turn changes it where it is.
  s = applyMessages(
    s,
    [
      {
        version: v,
        updateComponents: {
          surfaceId: 's1',
          components: [
            { id: 'root', component: 'Column', children: ['t'] },
            { id: 't', component: 'Text', text: 'あ' },
          ],
        },
      },
      {
        version: v,
        updateDataModel: { surfaceId: 's1', path: '/count', value: 2 },
      },
    ],
    { turnId: 't2', anchor: 'm:2' },
  );
  expect(one(s).components.get('root')?.component).toBe('Column');
  expect(one(s).components.size).toBe(2);
  expect(one(s).data).toEqual({ greeting: 'やあ', count: 2 });
  expect(one(s).anchor).toBe('m:1');

  s = applyMessages(
    s,
    [
      {
        version: v,
        updateDataModel: { surfaceId: 's1', path: '/greeting', value: null },
      },
    ],
    ORIGIN,
  );
  expect(one(s).data).toEqual({ count: 2 });
  s = applyMessages(
    s,
    [{ version: v, updateDataModel: { surfaceId: 's1', value: { a: 1 } } }],
    ORIGIN,
  );
  expect(one(s).data).toEqual({ a: 1 });

  // Messages for a surface that is not there, and kinds not drawn here.
  const same = applyMessages(
    s,
    [
      { version: v, updateDataModel: { surfaceId: 'nope', value: 1 } },
      { version: v, callRendererFunction: { name: 'x' } },
      { version: v, agentFunctionResponse: {} },
      'garbage',
    ],
    ORIGIN,
  );
  expect(same).toBe(s);

  s = applyMessages(
    s,
    [{ version: v, deleteSurface: { surfaceId: 's1' } }],
    ORIGIN,
  );
  expect(s).toEqual([]);
});

test('the guards: too many messages or components, bad ids, too many surfaces', () => {
  const many = Array.from({ length: 51 }, (_, i) => create(`s${i}`));
  expect(applyMessages([], many, ORIGIN)).toEqual([]);
  const big = Array.from({ length: 301 }, (_, i) => ({
    id: `c${i}`,
    component: 'Text',
    text: '',
  }));
  expect(
    applyMessages([], [create('s1', { components: big })], ORIGIN),
  ).toEqual([]);
  expect(applyMessages([], 'not a list', ORIGIN)).toEqual([]);

  const s = applyMessages(
    [],
    [
      create('s1', {
        components: [
          { id: 'root', component: 'Text' },
          { id: 'with-dash', component: 'Text' },
          { id: 'has space', component: 'Text' },
          { id: '', component: 'Text' },
          { id: 'noKind' },
          { id: 5, component: 'Text' },
        ],
      }),
      create('bad id!'),
    ],
    ORIGIN,
  );
  expect([...one(s).components.keys()]).toEqual(['root', 'with-dash']);
  expect(s).toHaveLength(1);

  let all: Surface[] = [];
  for (let i = 0; i < MAX_SURFACES + 3; i++)
    all = applyMessages(all, [create(`s${i}`)], ORIGIN);
  expect(all).toHaveLength(MAX_SURFACES);
  // The oldest went.
  expect(all[0]?.id).toBe('s3');
});

test('the contract sample: a picker and its button', () => {
  const ui = fixture.uiEvents.events[1] as { messages: unknown[] };
  const s = applyMessages([], ui.messages, ORIGIN);
  const menu = one(s, 'menu');
  expect(menu.components.size).toBe(4);
  const ok = menu.components.get('ok') as Component;
  expect(labelOf(menu, ok.child, [])).toBe('これにする');

  const chosen: Surface = {
    ...menu,
    data: setAt(menu.data, ['choice'], ['curry']),
  };
  const at = new Date('2026-12-15T00:00:00.000Z');
  const sent = actionOf(chosen, ok, [], 'これにする', at);
  const { request } = fixture.turnWithAction;
  expect(sent).toEqual({ text: request.text, action: request.action });
});

test('a button: its words, its context, and what is not sent', () => {
  const surface = applyMessages(
    [],
    [
      create('s1', {
        dataModel: { name: 'しの', items: [{ id: 7 }] },
        components: [],
      }),
    ],
    ORIGIN,
  )[0] as Surface;
  const button = (action: unknown): Component => ({
    id: 'b',
    component: 'Button',
    action,
  });
  const said = actionOf(
    surface,
    button({
      event: {
        name: 'go',
        context: {
          who: { '@path': '/name' },
          item: { '@path': 'id' },
          missing: { '@path': '/none' },
          fixed: 3,
        },
        userMessage: {
          '@call': 'formatString',
          // biome-ignore lint/suspicious/noTemplateCurlyInString: A2UI's own ${path} syntax
          args: { value: '${/name}に決めた' },
        },
      },
    }),
    ['items', '0'],
    'ラベル',
  );
  expect(said?.text).toBe('しのに決めた');
  expect(said?.action).toMatchObject({
    name: 'go',
    surfaceId: 's1',
    sourceComponentId: 'b',
    context: { who: 'しの', item: 7, missing: null, fixed: 3 },
  } satisfies Partial<Action>);
  // No words of its own: its label, else the action's name.
  expect(
    actionOf(surface, button({ event: { name: 'go' } }), [], '押す')?.text,
  ).toBe('押す');
  expect(
    actionOf(surface, button({ event: { name: 'go' } }), [], ' ')?.text,
  ).toBe('go');
  expect(
    actionOf(surface, button({ functionCall: { call: 'openUrl' } }), [], 'x'),
  ).toBeNull();
  expect(actionOf(surface, button({ event: {} }), [], 'x')).toBeNull();
});

test('a label is found under a cycle without looping', () => {
  const s = applyMessages(
    [],
    [
      create('s1', {
        components: [
          { id: 'a', component: 'Row', children: ['b'] },
          { id: 'b', component: 'Row', children: ['a'] },
        ],
      }),
    ],
    ORIGIN,
  )[0] as Surface;
  expect(labelOf(s, 'a', [])).toBe('');
});

test('a label is found in a graph that names the same components over and over, quickly', () => {
  // A row that names itself twice, and a chain where each row names the next one twice
  // (2^40 paths without care).
  const rows = Array.from({ length: 40 }, (_, i) => ({
    id: `r${i}`,
    component: 'Row',
    children: [`r${i + 1}`, `r${i + 1}`],
  }));
  const s = applyMessages(
    [],
    [
      create('s1', {
        components: [
          { id: 'b', component: 'Button', child: 'self' },
          { id: 'self', component: 'Row', children: ['self', 'self'] },
          { id: 'c', component: 'Button', child: 'r0' },
          ...rows,
          { id: 'r40', component: 'Text', text: '奥' },
        ],
      }),
    ],
    ORIGIN,
  )[0] as Surface;
  const started = Date.now();
  expect(labelOf(s, 'b', [])).toBe('');
  expect(labelOf(s, 'c', [])).toBe('');
  expect(Date.now() - started).toBeLessThan(1000);
  // Within reach, it is found.
  expect(labelOf(s, 'r20', [])).toBe('奥');
});

test('only formatString is a function; a plain path key is a literal', () => {
  expect(resolve({ path: '/a' }, { a: 1 }, [])).toEqual({ path: '/a' });
  expect(resolve({ '@call': 'add', args: {} }, {}, [])).toBeUndefined();
});
