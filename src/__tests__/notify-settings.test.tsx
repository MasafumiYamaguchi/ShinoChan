import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import type { Notice } from '../door/client';
import { notify } from '../native/notify';
import { NotifyGroup } from '../screens/settings/Notify';
import { Thread } from '../screens/talk/Thread';
import { useChat } from '../state/chat';
import { resetLink, useLink } from '../state/link';
import { useNotices } from '../state/notices';
import fixture from './fixtures/door-v1.json';

// The settings' 「通知」: shown only where both sides can, and what the test came to.

const T = fixture.push.test;
const base: Notice = {
  id: '',
  kind: 'reply',
  at: 0,
  text: 'はい',
  turnId: null,
  reason: null,
  sub: null,
  seen: false,
  appId: null,
  job: null,
  sendId: null,
  undo: [],
  holds: [],
  costStop: null,
};
let status: string;
let enabled: [boolean, string, string][];
let testAnswer: [number, unknown];
let tests = 0;
const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;

beforeEach(async () => {
  status = 'on';
  enabled = [];
  testAnswer = [200, T.response];
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.3.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal('NativeModules', {
    ShinoNotify: {
      status: (done: (s: string) => void) => done(status),
      enable: (on: boolean, done: (s: string, pc: string) => void) => {
        status = on ? 'on' : 'off';
        const pc = on ? 'no_key' : '';
        enabled.push([on, status, pc]);
        done(status, pc);
      },
      register: () => {},
      retry: () => {},
      clearExcept: () => {},
      pendingOpen: () => 'x',
    },
  });
  lynx.fetch = (async (url: string) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    if (path === '/v1/push/test') tests++;
    const [code, body] =
      path === '/v1/pair'
        ? [200, { token: 'x', deviceId: 'd' }]
        : path === '/v1/push/test'
          ? testAnswer
          : path === '/v1/state'
            ? [200, { state: 'ready', notices: 0, push: 'on' }]
            : [404, { error: 'no_route' }];
    return { status: code, text: async () => JSON.stringify(body) };
  }) as unknown as typeof lynx.fetch;
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
});

afterEach(() => {
  resetLink();
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);
const tap = async (text: string) => {
  const el = label(text);
  expect(el).not.toBeNull();
  await act(async () => {
    fireEvent.tap(el as Element);
    await new Promise((r) => setTimeout(r, 20));
  });
};
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

test('the native side: what it says, and what it is asked', async () => {
  expect(notify.available).toBe(true);
  expect(await notify.status()).toBe('on');
  expect(await notify.enable(true)).toEqual({ status: 'on', pc: 'no_key' });
  expect(await notify.enable(false)).toEqual({ status: 'off', pc: null });
  expect(notify.pendingOpen()).toBe('x');
  rs.stubGlobal('NativeModules', {});
  expect(notify.available).toBe(false);
  expect(await notify.status()).toBe('unsupported');
  expect(notify.pendingOpen()).toBeNull();
});

test('nothing about notifications from a PC that has none', async () => {
  useLink.setState({ push: null });
  const { container } = render(<NotifyGroup />);
  await settle();
  expect(container.textContent).not.toContain('通知');
});

test('nothing in a build without Firebase settings', async () => {
  status = 'unsupported';
  useLink.setState({ push: { on: true } });
  const { container } = render(<NotifyGroup />);
  await settle();
  expect(container.textContent).not.toContain('通知');
});

test('the test is sent, and each refusal has its words', async () => {
  useLink.setState({ push: { on: true } });
  const { findByText } = render(<NotifyGroup />);
  await settle();
  await tap('テスト通知を送信');
  expect(await findByText('送信しました')).toBeInTheDocument();
  testAnswer = [T.off.status, T.off.body];
  await tap('テスト通知を送信');
  expect(
    await findByText(
      'PC に FCM の認証鍵がありません（no_key）（HTTP 409 push_off）',
    ),
  ).toBeInTheDocument();
  testAnswer = [T.notOffered.status, T.notOffered.body];
  await tap('テスト通知を送信');
  expect(
    await findByText('PC 側で通知機能が無効です（HTTP 404）'),
  ).toBeInTheDocument();
  expect(tests).toBe(3);
});

test('a PC that cannot send says why, under the switch', async () => {
  useLink.setState({ push: { on: false, reason: 'unhealthy' } });
  const { findByText } = render(<NotifyGroup />);
  expect(
    await findByText('PC から FCM への送信が失敗しています（unhealthy）'),
  ).toBeInTheDocument();
});

test('off: no test button, and nothing under the switch', async () => {
  status = 'off';
  useLink.setState({ push: { on: true } });
  const { findByText, container } = render(<NotifyGroup />);
  expect(await findByText('しのからの通知')).toBeInTheDocument();
  expect(container.textContent).toBe('通知しのからの通知');
  expect(label('テスト通知を送信')).toBeNull();
});

test('the conversation lists the notices among the messages, by time', async () => {
  const at = Date.parse('2026-12-15T05:00:00.000Z');
  useChat.setState({
    messages: [
      {
        id: 'm1',
        role: 'me',
        text: 'ねえ',
        photo: null,
        at,
        turnId: 't1',
        read: true,
        note: null,
      },
      {
        id: 'h1',
        role: 'shino',
        text: 'はい',
        at: at + 60_000,
        turnId: 't1',
        stopped: false,
      },
    ],
  });
  useNotices.setState({
    list: [
      // Her reply to t1, which the conversation has: one row.
      { ...base, id: 'r1', kind: 'reply', turnId: 't1', at: at + 60_000 },
      { ...base, id: 'k1', kind: 'reminder', at: at + 30_000 },
    ],
  });
  const { container, unmount } = render(<Thread />);
  const keys = [
    ...(container
      .querySelector('list#thread')
      ?.getAttribute('update-list-info')
      ?.matchAll(/"item-key":"([^"]+)"/g) ?? []),
  ].map((m) => m[1]);
  expect(keys.filter((k) => !k?.startsWith('at-'))).toEqual([
    'm1',
    'n-k1',
    'h1',
  ]);
  // Gone first: a change would scroll the list, which is not drawn here.
  unmount();
  useChat.setState({ messages: [] });
  useNotices.setState({ list: [] });
});
