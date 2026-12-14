import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { showSample } from '../dev/samples';
import { SurfaceView } from '../screens/talk/Surface';
import * as chat from '../state/chat' with { rstest: 'importActual' };
import { resetChat, useChat } from '../state/chat';
import { resetLink, useLink } from '../state/link';
import { applyUi, useSurfaces } from '../state/surfaces';

// A surface drawn under her reply (src/screens/talk/Surface.tsx).

const written: string[] = [];
rs.mock('../ui/writeInput', () => ({
  writeInput: (_: unknown, value: string) => written.push(value),
  writeInputSoon: (_: unknown, value: string) => {
    written.push(value);
    return () => {};
  },
}));
// What a button would send: kept here, not sent.
const acted: unknown[][] = [];
rs.mock('../state/chat', () => ({
  ...chat,
  act: (...args: unknown[]) => acted.push(args),
}));

beforeEach(() => {
  resetChat();
  resetLink();
  written.length = 0;
  acted.length = 0;
});

const SURFACE = {
  version: '1.0',
  createSurface: {
    surfaceId: 'order',
    dataModel: {
      form: { name: 'しの', kind: [], large: false, spice: 2 },
      menu: [
        { name: 'カレー', price: 800 },
        { name: 'うどん', price: 650 },
      ],
    },
    components: [
      {
        id: 'root',
        component: 'Column',
        children: [
          'title',
          'tabs',
          'photo',
          'loop',
          'mystery',
          'line',
          'hint',
          'help',
          'send',
        ],
      },
      { id: 'title', component: 'Text', text: '**夕ごはん**の注文' },
      {
        id: 'tabs',
        component: 'Tabs',
        tabs: [
          { title: '注文', child: 'form' },
          { title: 'メニュー', child: 'menuCard' },
        ],
      },
      {
        id: 'form',
        component: 'Column',
        children: ['name', 'kind', 'large', 'spice', 'when'],
      },
      {
        id: 'name',
        component: 'TextField',
        label: 'お名前',
        value: { '@path': '/form/name' },
      },
      {
        id: 'kind',
        component: 'ChoicePicker',
        label: '主食',
        options: [
          { label: 'カレー', value: 'curry' },
          { label: 'うどん', value: 'udon' },
        ],
        value: { '@path': '/form/kind' },
        variant: 'mutuallyExclusive',
        displayStyle: 'chips',
      },
      {
        id: 'large',
        component: 'CheckBox',
        label: '大盛り',
        value: { '@path': '/form/large' },
      },
      {
        id: 'spice',
        component: 'Slider',
        label: '辛さ',
        value: { '@path': '/form/spice' },
        max: 5,
      },
      {
        id: 'when',
        component: 'DateTimeInput',
        value: { '@path': '/form/when' },
      },
      { id: 'menuCard', component: 'Card', child: 'menuList' },
      {
        id: 'menuList',
        component: 'List',
        children: { componentId: 'menuItem', path: '/menu' },
      },
      {
        id: 'menuItem',
        component: 'Row',
        children: ['menuIcon', 'menuName', 'menuPrice'],
      },
      { id: 'menuIcon', component: 'Icon', name: 'star' },
      { id: 'menuName', component: 'Text', text: { '@path': 'name' } },
      {
        id: 'menuPrice',
        component: 'Text',
        text: { '@call': 'formatString', args: { value: '${price}円' } },
      },
      { id: 'photo', component: 'Image', url: 'https://example.com/a.png' },
      { id: 'loop', component: 'Row', children: ['loop2'] },
      { id: 'loop2', component: 'Column', children: ['loop'] },
      { id: 'mystery', component: 'Hologram', text: '見えない' },
      { id: 'line', component: 'Divider' },
      { id: 'hint', component: 'Modal', trigger: 'hintText', content: 'more' },
      { id: 'hintText', component: 'Text', text: '目安' },
      {
        id: 'help',
        component: 'Modal',
        trigger: 'helpButton',
        content: 'more',
      },
      {
        id: 'helpButton',
        component: 'Button',
        variant: 'borderless',
        child: 'helpText',
        action: { event: { name: 'press' } },
      },
      { id: 'helpText', component: 'Text', text: 'ヘルプ' },
      { id: 'more', component: 'Text', text: '3 で中辛です' },
      {
        id: 'send',
        component: 'Button',
        variant: 'primary',
        child: 'sendText',
        action: {
          event: {
            name: 'order',
            context: { kind: { '@path': '/form/kind' } },
          },
        },
      },
      { id: 'sendText', component: 'Text', text: '注文する' },
    ],
  },
};

const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);
const tap = async (text: string) => {
  const el = label(text);
  expect(el).not.toBeNull();
  await act(async () => {
    fireEvent.tap(el as Element);
  });
};
const data = () =>
  useSurfaces.getState().surfaces[0]?.data as {
    form: Record<string, unknown>;
  };

function shown() {
  showSample('chat');
  applyUi([SURFACE], { turnId: 't0', anchor: 'her0' });
  return render(<SurfaceView id="order" />);
}

test('a surface has its own cell in the thread, after her reply', async () => {
  const keysOf = (scene: string, anchor: string) => {
    resetChat();
    showSample(scene);
    applyUi([SURFACE], { turnId: 't0', anchor });
    const { container, unmount } = render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    const list = container.querySelector('list#thread') as Element;
    const keys = (
      JSON.parse(list.getAttribute('update-list-info') ?? '[]') as {
        insertAction: { 'item-key': string }[];
      }[]
    ).flatMap((o) => o.insertAction.map((a) => a['item-key']));
    unmount();
    return keys;
  };
  expect(keysOf('chat', 'her0')).toEqual(['at-me0', 'me0', 'her0', 'ui-order']);
  // While her reply to its turn is arriving, it waits.
  expect(keysOf('chat+arriving', 'now')).not.toContain('ui-order');
  // Her reply is not on the screen by its id: under the last line of its turn.
  expect(keysOf('chat', 'm:other')).toEqual([
    'at-me0',
    'me0',
    'her0',
    'ui-order',
  ]);
});

test('a surface is drawn, and its inputs write its data', async () => {
  const { getByText, queryByText, container } = shown();
  expect(getByText('夕ごはんの注文')).toBeInTheDocument();
  expect(getByText('お名前')).toBeInTheDocument();
  expect(written).toContain('しの');
  // Not drawn: a picture from elsewhere, a component it does not know, a loop.
  expect(queryByText('見えない')).toBeNull();
  expect(container.querySelector('image')).toBeNull();

  await act(async () => {
    label('お名前')?.dispatchEvent(
      new CustomEvent('bindEvent:input', { detail: { value: 'ゆう' } }),
    );
  });
  expect(data().form.name).toBe('ゆう');
  await tap('カレー');
  expect(data().form.kind).toEqual(['curry']);
  await tap('うどん');
  expect(data().form.kind).toEqual(['udon']);
  expect(label('うどん、選択中')).not.toBeNull();
  await tap('大盛り');
  expect(data().form.large).toBe(true);
  expect(getByText('日付')).toBeInTheDocument();
  expect(getByText('2')).toBeInTheDocument();

  // The other tab: a card with a list made from the data.
  await tap('メニュー');
  expect(getByText('800円')).toBeInTheDocument();
  expect(getByText('うどん')).toBeInTheDocument();
  expect(queryByText('お名前')).toBeNull();

  // The modal opens in place.
  expect(queryByText('3 で中辛です')).toBeNull();
  await act(async () => {
    fireEvent.tap(getByText('目安'));
  });
  expect(getByText('3 で中辛です')).toBeInTheDocument();
});

test('its button sends while she can talk, and is off while she cannot', async () => {
  const { getByText } = shown();
  await tap('カレー');
  useLink.setState({ status: 'linked', presence: { state: 'ready' } });
  await act(async () => {});
  await tap('注文する');
  expect(acted).toHaveLength(1);
  expect(acted[0]?.[0]).toBe('注文する');
  expect(acted[0]?.[1]).toMatchObject({
    name: 'order',
    surfaceId: 'order',
    sourceComponentId: 'send',
    context: { kind: ['curry'] },
  });
  await act(async () => useChat.setState({ phase: 'answering' }));
  expect(label('注文する、無効')).not.toBeNull();
  await tap('注文する、無効');
  expect(acted).toHaveLength(1);
  // A button that opens a modal only opens it, even now.
  await tap('ヘルプ');
  expect(acted).toHaveLength(1);
  expect(getByText('3 で中辛です')).toBeInTheDocument();
});

test('a later turn changes the surface where it is; delete takes it away', async () => {
  const { getByText, queryByText } = shown();
  await act(async () =>
    applyUi(
      [
        {
          version: '1.0',
          updateComponents: {
            surfaceId: 'order',
            components: [
              { id: 'sendText', component: 'Text', text: '送りました' },
            ],
          },
        },
      ],
      { turnId: 't9', anchor: 'm:9' },
    ),
  );
  expect(getByText('送りました')).toBeInTheDocument();
  await act(async () =>
    applyUi([{ version: '1.0', deleteSurface: { surfaceId: 'order' } }], {
      turnId: 't9',
      anchor: 'm:9',
    }),
  );
  expect(queryByText('送りました')).toBeNull();
});
