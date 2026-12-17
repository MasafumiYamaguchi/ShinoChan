import '@testing-library/jest-dom';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { canHeader, type Fetch, openDoor, type SendItem } from '../door/client';
import { sends as host } from '../native/sends';
import { resetChat } from '../state/chat';
import { phoneCan, resetLink, useLink } from '../state/link';
import { resetNotices } from '../state/notices';
import {
  loadSends,
  ordered,
  resetSends,
  SEND_STATE,
  toLine,
  untilLabel,
  useSends,
  waitingTitle,
} from '../state/sends';
import { useUi } from '../state/ui';
import fixture from './fixtures/sends-v1.json';

// Her mails before they go (docs/connection.md, 「送る前の確認」): what the page lists, and
// that it never reads, sends or cancels one itself (the host's confirm screen does).

rs.mock('../ui/Icon', () => ({ Icon: () => null }));

const BASE = 'https://my-pc.example.ts.net';
const LIST = fixture.list.response.sends;

function answering(status: number, body: unknown) {
  const asked: {
    url: string;
    method: string;
    headers: Record<string, string>;
  }[] = [];
  const fetch: Fetch = async (url, init) => {
    asked.push({ url, method: init.method, headers: init.headers });
    return { status, text: async () => JSON.stringify(body) };
  };
  return { fetch, asked };
}

test('the phone says it can confirm mails', async () => {
  expect(canHeader(fixture.can.body as never)).toBe(fixture.can.header);
  expect(canHeader(fixture.can.sendsOnly.body as never)).toBe(
    fixture.can.sendsOnly.header,
  );
  const state = answering(200, fixture.state.response);
  const door = openDoor(state.fetch, BASE, 't', fixture.can.body as never);
  const answer = await door.state();
  expect(state.asked[0]?.headers['X-Shino-Can']).toBe(fixture.can.header);
  expect(typeof answer === 'object' && answer.sends).toEqual({ waiting: 2 });
  const none = await openDoor(
    answering(200, fixture.state.none).fetch,
    BASE,
    't',
  ).state();
  expect(typeof none === 'object' && none.sends).toBeNull();
});

test('the list is read with GET, and what is not one is dropped', async () => {
  const list = answering(200, {
    sends: [...LIST, ...fixture.list.rejected],
  });
  const got = (await openDoor(list.fetch, BASE, 't').sends()) as SendItem[];
  expect(list.asked).toEqual([
    expect.objectContaining({ url: `${BASE}/v1/sends`, method: 'GET' }),
  ]);
  expect(got.map((s) => [s.id, s.state])).toEqual(
    LIST.map((s) => [s.id, s.state]),
  );
  expect(got[1]?.to).toEqual([
    { name: 'Sato "Ken"', address: 'ken@xn--r8jz45g.example' },
  ]);
  expect(got[0]?.expiresAt).toBe(Date.parse(LIST[0]?.expiresAt ?? ''));
  const { status, body } = fixture.list.notOffered;
  expect(await openDoor(answering(status, body).fetch, BASE, 't').sends()).toBe(
    'none',
  );
  expect(await openDoor(answering(502, '').fetch, BASE, 't').sends()).toBe(
    'lost',
  );
});

test("a mail's notice says which send", async () => {
  const page = answering(200, {
    notices: [fixture.notice],
    before: null,
    unseen: 1,
  });
  const got = await openDoor(page.fetch, BASE, 't').notices();
  expect(typeof got === 'object' && got.notices[0]).toMatchObject({
    kind: 'send',
    sendId: fixture.notice.sendId,
    text: '送る前の確認: 明日の打ち合わせ',
  });
  const odd = answering(200, {
    notices: [{ ...fixture.notice, sendId: '../apps' }],
    before: null,
    unseen: 1,
  });
  const read = await openDoor(odd.fetch, BASE, 't').notices();
  expect(typeof read === 'object' && read.notices[0]?.sendId).toBeNull();
});

test('one being sent is listed as such, with the waiting ones', async () => {
  const going = { ...LIST[2], state: 'sending' };
  const got = (await openDoor(
    answering(200, { sends: [LIST[3], going] }).fetch,
    BASE,
    't',
  ).sends()) as SendItem[];
  expect(ordered(got).map((s) => s.state)).toEqual(['sending', 'unknown']);
  expect(SEND_STATE.sending).toBe('送っています');
});

test('waiting first; where they go, and until when', () => {
  const list = LIST.map((s) => ({
    ...s,
    expiresAt: Date.parse(s.expiresAt),
  })) as SendItem[];
  expect(ordered([...list].reverse()).map((s) => s.state)).toEqual([
    'waiting',
    'waiting',
    'sent',
    'unknown',
  ]);
  expect(toLine(list[0] as SendItem)).toBe('山田 太郎、hanako@example.org');
  const many = {
    ...(list[0] as SendItem),
    to: ['a', 'b', 'c', 'd', 'e'].map((n) => ({
      name: '',
      address: `${n}@example.com`,
    })),
    cc: [],
  };
  expect(toLine(many)).toBe(
    'a@example.com、b@example.com、c@example.com ほか 2 件',
  );
  const at = list[0]?.expiresAt ?? 0;
  expect(untilLabel(list[0] as SendItem, at - 60_000)).toMatch(
    /^\d{1,2}:\d\d まで$/,
  );
  expect(untilLabel(list[0] as SendItem, at)).toBe('期限切れ');
  expect(untilLabel(list[2] as SendItem, 0)).toBeNull();
  expect(waitingTitle(2)).toBe('送る前の確認 2 件');
});

// --- With the host ---------------------------------------------------------------------

let asked: { method: string; path: string; headers: Record<string, string> }[];
let opened: string[];
let routes: Record<string, [number, unknown]>;
const realFetch = lynx.fetch;
const realProps = lynx.__globalProps;

function withHost(screen: boolean) {
  lynx.__globalProps = {
    host: 'shinochan',
    hostVersion: '0.5.0',
    safeAreaTop: 0,
    safeAreaBottom: 0,
    theme: 'light',
  } as typeof lynx.__globalProps;
  rs.stubGlobal(
    'NativeModules',
    screen
      ? {
          ShinoSends: {
            open: (id: string) => {
              opened.push(id);
              return true;
            },
          },
        }
      : {},
  );
}

beforeEach(() => {
  asked = [];
  opened = [];
  routes = {
    'GET /v1/state': [200, fixture.state.response],
    'GET /v1/sends': [200, fixture.list.response],
    'GET /v1/notices': [200, { notices: [], before: null, unseen: 0 }],
  };
  lynx.fetch = (async (
    url: string,
    init: { method: string; headers: Record<string, string> },
  ) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
    asked.push({ method: init.method, path, headers: init.headers });
    const [code, body] =
      path === '/v1/pair'
        ? [200, { token: 'x', deviceId: 'd' }]
        : (routes[`${init.method} ${path}`] ?? [404, { error: 'no_route' }]);
    return { status: code, text: async () => JSON.stringify(body) };
  }) as unknown as typeof lynx.fetch;
});

afterEach(() => {
  resetChat();
  resetLink();
  resetNotices();
  resetSends();
  useUi.setState({ sheet: null, drawer: false, said: null });
  lynx.fetch = realFetch;
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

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

test('only a host with the confirm screen says it can confirm mails', () => {
  withHost(true);
  expect(phoneCan()).toEqual({ ui: 'shino-1', sends: 1 });
  expect(host.open('../v1/apps')).toBe('invalid');
  expect(opened).toEqual([]);
  withHost(false);
  expect(phoneCan()).toEqual({ ui: 'shino-1' });
  expect(host.open(LIST[0]?.id ?? '')).toBe('unsupported');
});

test('the home shows the count; the list opens the confirm screen, and the page never sends', async () => {
  withHost(true);
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
  useLink.getState().closeWelcome();
  const { getByText, queryByText } = render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>,
  );
  // The link's first look at her.
  await act(async () => {
    useLink.setState({ sends: { waiting: 2 } });
  });
  await settle();
  expect(getByText('送る前の確認 2 件')).toBeInTheDocument();
  await tap(label('確かめる'));
  expect(getByText('明日の打ち合わせ')).toBeInTheDocument();
  expect(getByText('Re: 見積もりの件 🙇\u200D♀️')).toBeInTheDocument();
  expect(getByText('先週の写真')).toBeInTheDocument();
  await tap(label('明日の打ち合わせ'));
  expect(opened).toEqual([LIST[0]?.id]);
  // None left: the home says nothing of them.
  await act(async () => {
    useLink.setState({ sends: { waiting: 0 } });
  });
  await settle();
  expect(queryByText('送る前の確認 2 件')).toBeNull();
  // Read again when the count changed.
  expect(asked.filter((a) => a.path === '/v1/sends').length).toBe(2);
  // Only reading, and never with the confirm mark.
  const toSends = asked.filter((a) => a.path.startsWith('/v1/sends'));
  expect(toSends.every((a) => a.method === 'GET')).toBe(true);
  expect(
    asked.every((a) =>
      Object.keys(a.headers).every(
        (h) => h.toLowerCase() !== 'x-shino-surface',
      ),
    ),
  ).toBe(true);
});

test('a phone without the confirm screen says so', async () => {
  withHost(false);
  await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
  await loadSends();
  expect(useSends.getState().list.length).toBe(4);
  const { getByText } = render(
    <MemoryRouter initialEntries={['/sends']}>
      <App />
    </MemoryRouter>,
  );
  await settle();
  await tap(label('明日の打ち合わせ'));
  expect(
    getByText(
      'この端末では確かめられません。ShinoChan のアプリで開いてください',
    ),
  ).toBeInTheDocument();
});

// --- No other way to /v1/sends ---------------------------------------------------------

const SRC = join(process.cwd(), 'src');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === '__tests__' ? [] : files(path);
    return /\.(ts|tsx|js|mjs)$/.test(name) ? [path] : [];
  });
}

test('the page names /v1/sends once, for the list, and never sets the confirm mark', () => {
  const all = files(SRC);
  expect(all.length).toBeGreaterThan(30);
  const naming = all.filter((f) =>
    readFileSync(f, 'utf8').includes('/v1/sends'),
  );
  expect(
    naming.map((f) => f.slice(SRC.length + 1).replace(/\\/g, '/')),
  ).toEqual(['door/client.ts']);
  const client = readFileSync(join(SRC, 'door', 'client.ts'), 'utf8');
  expect(client.match(/\/v1\/sends/g)?.length).toBe(1);
  expect(client).toContain("get('/v1/sends')");
  for (const f of all)
    expect(readFileSync(f, 'utf8').toLowerCase()).not.toContain(
      'x-shino-surface',
    );
  // Nor the mini-apps' shell, or their bridge.
  const android = join(process.cwd(), 'android', 'app', 'src', 'main');
  for (const f of [
    join(android, 'assets', 'app-shell.html'),
    join(android, 'java', 'dev', 'shinochan', 'app', 'AppBridge.kt'),
    join(android, 'java', 'dev', 'shinochan', 'app', 'AppDoor.kt'),
    join(android, 'java', 'dev', 'shinochan', 'app', 'AppHost.kt'),
  ]) {
    const text = readFileSync(f, 'utf8');
    expect(text).not.toContain('/v1/sends');
    expect(text.toLowerCase()).not.toContain('x-shino-surface');
  }
});
