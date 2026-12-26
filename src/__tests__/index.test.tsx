import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { SAMPLES, showSample } from '../dev/samples';
import { ForgetSheet } from '../overlays/ForgetSheet';
import { OptionSheet } from '../overlays/OptionSheet';
import { noteOf } from '../screens/talk/Messages';
import { openDay, resetBook, useBook } from '../state/book';
import {
  canResend,
  FAILED_WORDS,
  resetChat,
  resume,
  useChat,
} from '../state/chat';
import { resetLink, useLink } from '../state/link';
import { resetNotices } from '../state/notices';
import { useUi } from '../state/ui';
import { THEME_MODES, useTheme } from '../theme/store';

// The test environment has no native side to call on: keep what would be written.
const written: string[] = [];
rs.mock('../ui/writeInput', () => ({
  writeInput: (_: unknown, value: string) => written.push(value),
  writeInputSoon: (_: unknown, value: string) => {
    written.push(value);
    return () => {};
  },
}));

// Every test starts from the stores' initial state, whatever ran before it.
beforeEach(() => {
  resetChat();
  resetLink();
  resetBook();
  resetNotices();
  useTheme.setState(useTheme.getInitialState(), true);
  useUi.setState(useUi.getInitialState(), true);
});

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

const tapLabel = async (label: string) => {
  const el = document.querySelector(`[accessibility-label="${label}"]`);
  expect(el).not.toBeNull();
  await act(async () => {
    fireEvent.tap(el as Element);
  });
};

test('a finger to the right over the conversation opens the menu', async () => {
  useLink.setState({ status: 'linked' });
  renderAt('/');
  const over = document.querySelector('[accessibility-label="メニュー"]');
  expect(over).not.toBeNull();
  const go = (x: number) => ({ touches: [{ pageX: x, pageY: 300 }] });
  await act(async () => {
    fireEvent.touchstart(over as Element, { ...go(40), bubbles: true });
    fireEvent.touchmove(over as Element, { ...go(60), bubbles: true });
    fireEvent.touchmove(over as Element, { ...go(160), bubbles: true });
  });
  expect(useUi.getState().drawer).toBe(true);
});

// The sheet unmounts after its main-thread leave animation, which does not run
// here: check that picking asks it to close.
test('picking an option selects it and closes the sheet', async () => {
  const onSelect = rs.fn();
  const onClose = rs.fn();
  render(
    <OptionSheet
      open={true}
      title="テーマ"
      options={THEME_MODES}
      value="auto"
      onSelect={onSelect}
      onClose={onClose}
    />,
  );
  await tapLabel('ダーク');
  expect(onSelect).toHaveBeenCalledWith('dark');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('every screen renders', async () => {
  for (const [path, words] of [
    ['/companion', '覚えていること'],
    ['/search', '会話を検索'],
    ['/history/2026-12-01', '12月1日(火)'],
    ['/settings', 'しののいる PC'],
    ['/connect', 'しのに接続'],
  ] as const) {
    const { findByText, unmount } = renderAt(path);
    expect(await findByText(words)).toBeInTheDocument();
    unmount();
  }
});

test('being unwell is said once, in the band: no line under the message, 再送信 kept', () => {
  const failed = {
    id: 'm',
    role: 'me',
    text: 'ねえ',
    photo: null,
    at: 0,
    turnId: 't',
    read: true,
    note: 'failed',
  } as const;
  expect(noteOf({ ...failed, cause: 'unwell' })).toBeNull();
  expect(noteOf({ ...failed, cause: 'turn' })).toBe(FAILED_WORDS.turn);
  expect(canResend({ ...failed, cause: 'unwell' })).toBe(true);
});

test('each state of the conversation says what it is', () => {
  const says: Record<string, string[]> = {
    connect: ['しのに接続', 'ペアリングコード'],
    welcome: ['接続しました', 'さあ、始めましょう'],
    home: ['オンライン'],
    doing: ['冬の星の見ごろを進めています'],
    roomwork: ['部屋で作業中'],
    asleep: ['おやすみ中です', '朝 8:00 に再開', 'おやすみ中'],
    starting: ['PC が起動処理中です', '起動中'],
    unreachable: ['PC に接続できません', '再接続中', 'オフライン'],
    removed: ['接続が解除されました', '再接続', '未接続'],
    chat: ['オンライン'],
    'chat+thread': ['オンライン'],
    'chat+sending': ['オンライン'],
    'chat+thinking': ['考えています'],
    'chat+arriving': ['考えています'],
    'chat+stopped': ['オンライン'],
    'chat+silent': ['オンライン'],
    'chat+failed': ['オンライン'],
    'chat+unwell': [
      '体調不良',
      '体調が悪いそうです',
      'Claude API: HTTP 529（overloaded_error）',
    ],
    'chat+forgotten': ['オンライン'],
    'chat+photo': ['オンライン'],
    'chat+busy': ['PC で会話中です', 'PC で会話中'],
    'chat+lost': ['再接続中', 'オフライン'],
    'chat+coststop': ['オンライン'],
    'chat+undo': ['オンライン'],
    'chat+queued': ['オンライン'],
    'chat+jobnotice': ['オンライン'],
    'chat+hold': ['オンライン'],
  };
  expect(Object.keys(says)).toEqual(Object.keys(SAMPLES));
  for (const [scene, words] of Object.entries(says)) {
    resetChat();
    resetLink();
    resetNotices();
    showSample(scene);
    const { getAllByText, unmount } = renderAt('/');
    for (const w of words) expect(getAllByText(w).length).toBeGreaterThan(0);
    // One message for one cause: being unwell is not said as a failure too.
    if (scene === 'chat+unwell')
      expect(document.body.textContent).not.toContain(
        '応答の生成に失敗しました',
      );
    unmount();
  }
});

const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);

test('the button sends, is off when nothing can be sent, and stops her answer', async () => {
  showSample('home');
  renderAt('/');
  expect(label('送信、無効')).not.toBeNull();
  await act(async () => useChat.getState().type('ただいま'));
  expect(label('送信')).not.toBeNull();
  await act(async () => useLink.setState({ presence: { state: 'busy' } }));
  expect(label('送信、無効')).not.toBeNull();
  await act(async () => showSample('chat+thinking'));
  await act(async () => useLink.setState({ presence: { state: 'ready' } }));
  expect(label('停止')).not.toBeNull();
});

test('the thread is a native list, and the reply keeps its cell when it is whole', async () => {
  showSample('chat+arriving');
  const { container } = renderAt('/');
  const list = container.querySelector('list#thread') as Element;
  const ops = () =>
    JSON.parse(list.getAttribute('update-list-info') ?? '[]') as {
      insertAction: { 'item-key': string }[];
      removeAction: number[];
    }[];
  expect(
    ops().flatMap((o) => o.insertAction.map((a) => a['item-key'])),
  ).toEqual(['at-me0', 'me0', 'her0', 'me1', 'now']);
  expect(list.getAttribute('initial-scroll-index')).toBe('4');
  const before = ops().length;
  await act(async () =>
    useChat.setState((s) => ({
      streaming: null,
      phase: 'idle',
      messages: [
        ...s.messages,
        {
          id: 'now',
          role: 'shino',
          text: 'もちろんです。',
          at: Date.now(),
          turnId: 't1',
          stopped: false,
        },
      ],
    })),
  );
  const after = ops().slice(before);
  expect(after.flatMap((o) => o.removeAction)).toEqual([]);
  expect(after.flatMap((o) => o.insertAction)).toEqual([]);
});

test('the theme is chosen in a sheet', async () => {
  showSample('home');
  const { findByText } = renderAt('/settings');
  expect(await findByText('my-pc.example.ts.net')).toBeInTheDocument();
  expect(await findByText('接続済み')).toBeInTheDocument();
  await tapLabel('テーマ');
  expect(await findByText('ライト')).toBeInTheDocument();
  await tapLabel('ダーク');
  expect(useTheme.getState()).toMatchObject({ mode: 'dark', theme: 'dark' });
});

test('the message box moves above the keyboard, the screen does not', async () => {
  showSample('home');
  const { findByPlaceholderText } = renderAt('/');
  const style = (el: HTMLElement) => el.getAttribute('style') ?? '';
  let dock: HTMLElement | null =
    await findByPlaceholderText('しのにメッセージ');
  while (dock && !style(dock).includes('translateY')) dock = dock.parentElement;
  expect(dock).not.toBeNull();
  const screen = (dock as HTMLElement).parentElement as HTMLElement;
  const screenBefore = style(screen);
  const keyboard = (...status: [string, number]) =>
    act(async () => {
      lynx
        .getJSModule('GlobalEventEmitter')
        .emit('keyboardstatuschanged', status);
    });
  await keyboard('on', 300);
  // 300 + 8 - 26 = 282: 8px above the keyboard instead of 26px above the bottom.
  expect(style(dock as HTMLElement)).toMatch(/translateY\(-282px\)/);
  expect(style(dock as HTMLElement)).toMatch(/285ms/);
  expect(style(screen)).toBe(screenBefore);
  await keyboard('off', 0);
  expect(style(dock as HTMLElement)).toMatch(/translateY\(0px\)/);
});

test('back goes to the conversation when the screen was opened first', async () => {
  showSample('removed');
  const { findByText } = renderAt('/settings');
  await tapLabel('戻る');
  expect(await findByText('接続が解除されました')).toBeInTheDocument();
  await tapLabel('再接続');
  expect(await findByText('しのに接続')).toBeInTheDocument();
});

test('connecting: what went wrong is said under the code', async () => {
  const realFetch = lynx.fetch;
  let answer: [number, object] = [403, { error: 'wrong' }];
  lynx.fetch = (async () => ({
    status: answer[0],
    text: async () => JSON.stringify(answer[1]),
  })) as unknown as typeof lynx.fetch;
  try {
    const { findByText } = renderAt('/');
    const input = async (name: string, value: string) =>
      act(async () => {
        // Not the library's fireEvent: it does not take an <input>.
        label(name)?.dispatchEvent(
          new CustomEvent('bindEvent:input', { detail: { value } }),
        );
      });
    expect(label('接続、無効')).not.toBeNull();
    await input('PC のアドレス', 'my-pc.example.ts.net');
    await input('ペアリングコード', '48291760');
    expect(written[written.length - 1]).toBe('4829 1760');
    await tapLabel('接続');
    expect(
      await findByText('コードが一致しません（HTTP 403 wrong）'),
    ).toBeInTheDocument();
    answer = [502, {}];
    await input('ペアリングコード', '4829 1761');
    await tapLabel('接続');
    expect(await findByText('通信エラー: HTTP 502')).toBeInTheDocument();
    answer = [200, { token: 'x', deviceId: 'd' }];
    await input('ペアリングコード', '4829 1706');
    await tapLabel('接続');
    expect(await findByText('接続しました')).toBeInTheDocument();
    await tapLabel('開始');
    expect(label('メニュー')).not.toBeNull();
  } finally {
    resetLink();
    lynx.fetch = realFetch;
  }
});

// A PC that answers the book's routes; what it was asked is in `asked`.
function bookPc() {
  const at = new Date().toISOString();
  let lines = [
    { id: 'b', turn: 't', from: 'shino', text: 'おいしそうです。', at },
    { id: 'a', turn: 't', from: 'me', text: 'カレーを食べた', at },
  ];
  const day = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
  const asked: string[] = [];
  let forget: [number, object] | null = null;
  const real = lynx.fetch;
  lynx.fetch = (async (url: string, init: { body?: string }) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    asked.push(`${path} ${init.body ?? ''}`.trim());
    const answer = (): [number, object] => {
      if (path === '/v1/pair') return [200, { token: 'x', deviceId: 'd' }];
      if (path === '/v1/state') return [200, { state: 'ready' }];
      if (path === '/v1/days')
        return [
          200,
          {
            days: lines.length
              ? [{ day, lines: lines.length, first: 'カレーを食べた' }]
              : [],
          },
        ];
      if (path.startsWith('/v1/history')) return [200, { lines, before: null }];
      if (path === '/v1/search') return [200, { lines: lines.slice(1) }];
      if (path === '/v1/memories')
        return [200, { memories: [{ id: 'm', text: 'カレーが好き', at }] }];
      if (path === '/v1/usage')
        return [
          200,
          {
            month: '2026-12',
            app: { used: 1234.5, limit: 10_000 },
            credit: { used: 1.5, limit: 95 },
          },
        ];
      // A PC without notifications.
      if (path.startsWith('/v1/notices')) return [404, { error: 'no_route' }];
      if (forget) return forget;
      lines = [];
      return [200, { done: true, lines: ['a', 'b'], memories: 1 }];
    };
    const [status, body] = answer();
    return { status, text: async () => JSON.stringify(body) };
  }) as unknown as typeof lynx.fetch;
  return {
    asked,
    day,
    refuse: (status: number, error: string) => {
      forget = [status, { error }];
    },
    allow: () => {
      forget = null;
    },
    stop: () => {
      resetLink();
      lynx.fetch = real;
    },
  };
}
// The answers pass through a few promises.
const answers = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
const linkTo = () =>
  act(async () => {
    await useLink.getState().connect('my-pc.example.ts.net', '1', 'x');
    useLink.getState().closeWelcome();
  });

test('what was said lately is on the screen when the app is linked', async () => {
  const pc = bookPc();
  try {
    renderAt('/');
    await linkTo();
    await answers();
    expect(useChat.getState().messages.map((m) => m.id)).toEqual(['a', 'b']);
  } finally {
    pc.stop();
  }
});

test('the menu leads to the days, and a day to its words', async () => {
  const pc = bookPc();
  try {
    await linkTo();
    const { findByText, container } = renderAt('/settings');
    expect(await findByText('¥1,235 / ¥10,000')).toBeInTheDocument();
    expect(await findByText('$1.50 / $95.00')).toBeInTheDocument();
    await act(async () => useUi.getState().setDrawer(true));
    expect(await findByText('これまでの会話')).toBeInTheDocument();
    await answers();
    await tapLabel('今日の会話');
    await answers();
    expect(pc.asked).toContain(`/v1/history?day=${pc.day}&limit=100`);
    // The cells of a native list are not drawn here: its items are.
    const list = container.querySelector('list#day');
    expect(list?.getAttribute('update-list-info')).toContain('"item-key":"b"');
  } finally {
    pc.stop();
  }
});

test('a line is forgotten after asking, and is then off every screen', async () => {
  const pc = bookPc();
  const onClose = rs.fn();
  try {
    await linkTo();
    await resume();
    await openDay(pc.day);
    expect(useBook.getState().lines.map((l) => l.id)).toEqual(['a', 'b']);
    const { findByText } = render(
      <ForgetSheet
        open={true}
        asked={{ kind: 'line', id: 'b', text: 'おいしそうです。' }}
        onClose={onClose}
      />,
    );
    expect(await findByText('「おいしそうです。」')).toBeInTheDocument();
    pc.refuse(409, 'busy');
    await tapLabel('削除');
    expect(
      await findByText('応答の生成中は削除できません（HTTP 409 busy）'),
    ).toBeInTheDocument();
    expect(useBook.getState().lines).toHaveLength(2);
    pc.allow();
    await tapLabel('削除');
    await answers();
    expect(pc.asked).toContain('/v1/forget {"line":"b"}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useBook.getState()).toMatchObject({ lines: [], days: [] });
    expect(useChat.getState().messages).toEqual([]);
  } finally {
    pc.stop();
  }
});

test('a search shows who said it, and what she keeps is listed', async () => {
  const pc = bookPc();
  try {
    await linkTo();
    const found = renderAt('/search');
    await act(async () => {
      label('検索語句')?.dispatchEvent(
        new CustomEvent('bindEvent:input', { detail: { value: ' カレー ' } }),
      );
    });
    await tapLabel('検索');
    expect(await found.findByText('カレーを食べた')).toBeInTheDocument();
    expect(pc.asked).toContain('/v1/search {"text":"カレー"}');
    found.unmount();
    const her = renderAt('/companion');
    expect(await her.findByText('カレーが好き')).toBeInTheDocument();
    expect(await her.findByText('今日の会話から')).toBeInTheDocument();
  } finally {
    pc.stop();
  }
});
