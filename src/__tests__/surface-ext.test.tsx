import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { beforeEach, expect, rs, test } from '@rstest/core';

import { showSample } from '../dev/samples';
import { SHINO_CATALOG_1 } from '../door/client';
import { SurfaceView } from '../screens/talk/Surface';
import { clock } from '../screens/talk/SurfaceExt';
import * as chat from '../state/chat' with { rstest: 'importActual' };
import { resetChat } from '../state/chat';
import { resetLink } from '../state/link';
import { applyUi, useSurfaces } from '../state/surfaces';

// A surface of the shino-1 catalog drawn: its functions, its buttons that write here, its
// Chart and Timer, and its reminder button (src/screens/talk/Surface.tsx).

rs.mock('../ui/Icon', () => ({ Icon: () => null }));
const acted: unknown[][] = [];
rs.mock('../state/chat', () => ({
  ...chat,
  act: (...args: unknown[]) => acted.push(args),
}));

beforeEach(() => {
  resetChat();
  resetLink();
  acted.length = 0;
});

const call = (name: string, args: object) => ({ '@call': name, args });
const path = (p: string) => ({ '@path': p });

function surface(catalogId?: string) {
  return {
    version: '1.0',
    createSurface: {
      surfaceId: 'count',
      ...(catalogId ? { catalogId } : {}),
      dataModel: {
        n: 1,
        spent: [
          { label: '食費', value: 1200 },
          { label: '本', value: 800 },
        ],
        when: '2030-12-17T15:00',
      },
      components: [
        {
          id: 'root',
          component: 'Column',
          children: ['total', 'plus', 'chart', 'timer', 'remind'],
        },
        {
          id: 'total',
          component: 'Text',
          text: call('formatString', {
            // biome-ignore lint/suspicious/noTemplateCurlyInString: A2UI's own ${path} syntax
            value: '${/n}こ',
          }),
        },
        {
          id: 'plus',
          component: 'Button',
          child: 'plusText',
          action: {
            functionCall: {
              call: 'set',
              args: { path: '/n', value: call('add', { a: path('/n'), b: 1 }) },
            },
          },
        },
        { id: 'plusText', component: 'Text', text: 'ひとつ足す' },
        {
          id: 'chart',
          component: 'Chart',
          kind: 'pie',
          items: path('/spent'),
          unit: '円',
        },
        {
          id: 'timer',
          component: 'Timer',
          mode: 'countdown',
          seconds: 90,
          label: 'お茶',
        },
        {
          id: 'remind',
          component: 'Button',
          child: 'remindText',
          action: {
            functionCall: {
              call: 'remind',
              args: { text: 'お茶', at: path('/when') },
            },
          },
        },
        { id: 'remindText', component: 'Text', text: 'リマインドを入れる' },
      ],
    },
  };
}

const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);

function shown(catalogId?: string) {
  showSample('chat');
  applyUi([surface(catalogId)], { turnId: 't0', anchor: 'her0' });
  return render(<SurfaceView id="count" />);
}

test('set writes here and sends nothing, even while she cannot talk', async () => {
  const { getByText } = shown(SHINO_CATALOG_1);
  expect(getByText('1こ')).toBeInTheDocument();
  await act(async () => {
    fireEvent.tap(label('ひとつ足す') as Element);
  });
  expect(getByText('2こ')).toBeInTheDocument();
  expect(acted).toEqual([]);
  expect((useSurfaces.getState().surfaces[0]?.data as { n: number }).n).toBe(2);
});

test('a chart, a timer, and the reminder button off where the phone cannot ask', async () => {
  const { getByText, container } = shown(SHINO_CATALOG_1);
  expect(container.querySelectorAll('svg').length).toBeGreaterThan(0);
  expect(getByText('食費')).toBeInTheDocument();
  expect(getByText('1,200円')).toBeInTheDocument();
  expect(getByText('1:30')).toBeInTheDocument();
  expect(getByText('お茶')).toBeInTheDocument();
  // No host here: the phone cannot ask first, so the button does nothing.
  expect(label('リマインドを入れる、無効')).not.toBeNull();
});

test('a surface of the basic catalog draws none of it', async () => {
  const { queryByText, container } = shown();
  // formatString as before.
  expect(queryByText('1こ')).toBeInTheDocument();
  expect(queryByText('食費')).toBeNull();
  expect(queryByText('1:30')).toBeNull();
  expect(container.querySelector('svg')).toBeNull();
  // A function call is not an event: nothing is sent, nothing written.
  await act(async () => {
    fireEvent.tap(label('ひとつ足す') as Element);
  });
  expect(acted).toEqual([]);
  expect(queryByText('1こ')).toBeInTheDocument();
});

test('the timer shows minutes and seconds', () => {
  expect(clock(90_000)).toBe('1:30');
  expect(clock(59_001)).toBe('1:00');
  expect(clock(3_600_000)).toBe('1:00:00');
  expect(clock(-5)).toBe('0:00');
});
