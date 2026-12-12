import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { SAMPLES, showSample } from '../dev/samples';
import { OptionSheet } from '../overlays/OptionSheet';
import { resetChat, useChat } from '../state/chat';
import { resetLink, useLink } from '../state/link';
import { useMemories } from '../state/memories';
import { REPLY_LENGTHS, useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { useTheme } from '../theme/store';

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
  useMemories.setState(useMemories.getInitialState(), true);
  useSettings.setState(useSettings.getInitialState(), true);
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

test('forgetting a memory removes its row', async () => {
  const { findByText, queryByText } = renderAt('/companion');
  const label = '寒いのが苦手';
  expect(await findByText(label)).toBeInTheDocument();
  const trash = document.querySelector(
    `[accessibility-label="「${label}」を忘れる"]`,
  );
  expect(trash).not.toBeNull();
  fireEvent.tap(trash as Element);
  expect(queryByText(label)).toBeNull();
});

// The sheet unmounts after its main-thread leave animation, which does not run
// here: check that picking asks it to close.
test('picking an option selects it and closes the sheet', async () => {
  const onSelect = rs.fn();
  const onClose = rs.fn();
  render(
    <OptionSheet
      open={true}
      title="返事の長さ"
      options={REPLY_LENGTHS}
      value="ふつう"
      onSelect={onSelect}
      onClose={onClose}
    />,
  );
  await tapLabel('みじかめ');
  expect(onSelect).toHaveBeenCalledWith('みじかめ');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('every screen renders', async () => {
  for (const [path, words] of [
    ['/voice', 'スピーカー'],
    ['/companion', '金曜はカレーの日'],
    ['/settings', 'しののいる PC'],
    ['/connect', 'しのにつなぐ'],
  ] as const) {
    const { findByText, unmount } = renderAt(path);
    expect(await findByText(words)).toBeInTheDocument();
    unmount();
  }
});

test('each state of the conversation says what it is', () => {
  const says: Record<string, string[]> = {
    connect: ['しのにつなぐ', '数字は 5 分で使えなくなります'],
    welcome: ['つながりました', 'さあ、始めましょう'],
    home: ['オンライン'],
    asleep: ['おやすみ中です', 'しのは朝 8:00 に起きます。', '眠っています'],
    starting: ['いま支度しています', '支度中'],
    unreachable: ['しのに届きません', '再接続中', '届きません'],
    removed: ['接続が外れました', 'もう一度接続', '未接続'],
    chat: ['オンライン'],
    'chat+thread': ['オンライン'],
    'chat+sending': ['オンライン'],
    'chat+thinking': ['考えています'],
    'chat+arriving': ['考えています'],
    'chat+stopped': ['オンライン'],
    'chat+silent': ['オンライン'],
    'chat+failed': ['オンライン'],
    'chat+forgotten': ['オンライン'],
    'chat+busy': ['PC で話している途中です', 'PC で話しています'],
    'chat+lost': ['電波を待っています', '届きません'],
  };
  expect(Object.keys(says)).toEqual(Object.keys(SAMPLES));
  for (const [scene, words] of Object.entries(says)) {
    resetChat();
    resetLink();
    showSample(scene);
    const { getAllByText, unmount } = renderAt('/');
    for (const w of words) expect(getAllByText(w).length).toBeGreaterThan(0);
    unmount();
  }
});

const label = (text: string) =>
  document.querySelector(`[accessibility-label="${text}"]`);

test('the button sends, is off when nothing can be sent, and stops her answer', async () => {
  showSample('home');
  renderAt('/');
  expect(label('送る、無効')).not.toBeNull();
  await act(async () => useChat.getState().type('ただいま'));
  expect(label('送る')).not.toBeNull();
  await act(async () => useLink.setState({ presence: { state: 'busy' } }));
  expect(label('送る、無効')).not.toBeNull();
  await act(async () => showSample('chat+thinking'));
  await act(async () => useLink.setState({ presence: { state: 'ready' } }));
  expect(label('止める')).not.toBeNull();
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
  expect(await findByText('つながっています')).toBeInTheDocument();
  await tapLabel('テーマ');
  expect(await findByText('端末の設定に合わせる')).toBeInTheDocument();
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
  expect(await findByText('接続が外れました')).toBeInTheDocument();
  await tapLabel('もう一度接続');
  expect(await findByText('しのにつなぐ')).toBeInTheDocument();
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
    expect(label('つなぐ、無効')).not.toBeNull();
    await input('PC の場所', 'my-pc.example.ts.net');
    await input('PC に出た数字', '48291760');
    expect(written.at(-1)).toBe('4829 1760');
    await tapLabel('つなぐ');
    expect(
      await findByText('数字が違います。PC の画面をもう一度見てください。'),
    ).toBeInTheDocument();
    answer = [200, { token: 'x', deviceId: 'd' }];
    await input('PC に出た数字', '4829 1706');
    await tapLabel('つなぐ');
    expect(await findByText('つながりました')).toBeInTheDocument();
    await tapLabel('話しはじめる');
    expect(label('設定')).not.toBeNull();
  } finally {
    resetLink();
    lynx.fetch = realFetch;
  }
});
