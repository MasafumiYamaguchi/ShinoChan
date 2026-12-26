import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { canHeader, openDoor } from '../door/client';
import {
  checkNow,
  currentDoor,
  forgetLink,
  phoneCan,
  resetLink,
  useLink,
} from '../state/link';
import { useUi } from '../state/ui';
import { useTheme } from '../theme/store';

// Her room (「部屋を見る」): the can, the state, and the two ways in. The screen itself is the
// host's (desktop/__tests__/room.test.mjs for the desktop's).

rs.mock('../ui/Icon', () => ({ Icon: () => null }));

const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;
const open = rs.fn();
const close = rs.fn();
let room: unknown;
let doing: unknown;
let presence: string;

const withHost = (module: boolean) => {
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.9.0',
    safeAreaTop: 8,
    safeAreaBottom: 0,
    theme: 'dark',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', module ? { ShinoRoom: { open, close } } : {});
};

beforeEach(() => {
  useTheme.setState({ theme: 'dark' });
  room = { working: false };
  doing = undefined;
  presence = 'ready';
  open.mockClear();
  close.mockClear();
  lynx.fetch = (async (url: string) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const [code, body] =
      path === '/v1/pair'
        ? [200, { token: 'x', deviceId: 'd' }]
        : path === '/v1/state'
          ? [200, { state: presence, room, doing }]
          : [404, { error: 'no_route' }];
    return { status: code, text: async () => JSON.stringify(body) };
  }) as unknown as typeof lynx.fetch;
});

afterEach(() => {
  resetLink();
  useTheme.setState(useTheme.getInitialState(), true);
  useUi.setState(useUi.getInitialState(), true);
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const linked = async () => {
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
  useLink.getState().closeWelcome();
  await settle();
};
const again = async () => {
  checkNow();
  await settle();
};
const labelled = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);
const tap = async (label: string) => {
  const el = labelled(label);
  expect(el).toBeTruthy();
  await act(async () => {
    fireEvent.tap(el as Element);
  });
  await settle();
};
const screen = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>,
  );

test('can room=1 only where the host has the module', () => {
  withHost(false);
  expect(phoneCan()).toEqual({ ui: 'shino-1', self: 1 });
  withHost(true);
  expect(phoneCan()).toEqual({ ui: 'shino-1', self: 1, room: 1 });
  expect(canHeader(phoneCan())).toBe('ui=shino-1;self=1;room=1');
});

test('the state: only {working: boolean} is a room', async () => {
  const state = async (value: unknown) => {
    const door = openDoor(
      async () => ({
        status: 200,
        text: async () => JSON.stringify({ state: 'ready', room: value }),
      }),
      'http://pc',
      't',
    );
    const answer = await door.state();
    return typeof answer === 'string' ? null : answer.room;
  };
  expect(await state({ working: true })).toEqual({ working: true });
  expect(await state({ working: false, more: 1 })).toEqual({ working: false });
  for (const bad of [undefined, null, true, {}, { working: 'yes' }, []])
    expect(await state(bad)).toBeUndefined();

  withHost(true);
  await linked();
  expect(useLink.getState().room).toEqual({ working: false });
  room = undefined;
  await again();
  expect(useLink.getState().room).toBeNull();
});

test('a link that ends closes the screen', async () => {
  withHost(true);
  await linked();
  await act(async () => forgetLink(currentDoor()));
  expect(close).toHaveBeenCalledTimes(1);
  expect(useLink.getState().room).toBeNull();
});

test('the menu has the row while the PC offers the room; it opens it in the theme', async () => {
  withHost(true);
  await linked();
  screen();
  await act(async () => useUi.getState().setDrawer(true));
  await settle();
  await tap('しのの部屋');
  expect(open).toHaveBeenCalledWith('dark');
  expect(useUi.getState().drawer).toBe(false);

  room = null;
  await again();
  await act(async () => useUi.getState().setDrawer(true));
  await settle();
  expect(labelled('しのの部屋')).toBeNull();
});

test('work there is said under her name, and an errand comes first', async () => {
  withHost(true);
  room = { working: true };
  await linked();
  const { queryByText } = screen();
  await settle();
  await tap('部屋で作業中');
  expect(open).toHaveBeenCalledWith('dark');

  doing = { id: 'a', title: '星', since: '2026-12-20T13:00:00.000Z' };
  await again();
  expect(queryByText('星を進めています')).toBeInTheDocument();
  expect(queryByText('部屋で作業中')).not.toBeInTheDocument();

  doing = undefined;
  room = { working: false };
  await again();
  expect(queryByText('部屋で作業中')).not.toBeInTheDocument();
  expect(queryByText('オンライン')).toBeInTheDocument();
});
