import '@testing-library/jest-dom';
import { act, fireEvent, render } from '@lynx-js/react/testing-library';
import { beforeEach, expect, rs, test } from '@rstest/core';
import { MemoryRouter } from 'react-router';

import { App } from '../App';
import { OptionSheet } from '../overlays/OptionSheet';
import { THINK_MS, TICK_MS, useChat } from '../state/chat';
import { useMemories } from '../state/memories';
import { REPLY_LENGTHS, useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { useTheme } from '../theme/store';

// Every test starts from the stores' initial state, whatever ran before it.
beforeEach(() => {
  useChat.getState().reset();
  useChat.setState(useChat.getInitialState(), true);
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

test('Home shows the greeting and the composer', async () => {
  const { findByText } = renderAt('/');
  expect(
    await findByText('声でも文字でも、お話しください。'),
  ).toBeInTheDocument();
  expect(await findByText('今日の話を聞いて')).toBeInTheDocument();
});

test('every screen renders', async () => {
  for (const [path, text] of [
    ['/chat', 'しのにメッセージ'],
    ['/voice', 'スピーカー'],
    ['/companion', '金曜はカレーの日'],
    ['/settings', '今月のアプリ利用'],
  ] as const) {
    const { findByText, findByPlaceholderText, unmount } = renderAt(path);
    if (path === '/chat')
      expect(await findByPlaceholderText(text)).toBeInTheDocument();
    else expect(await findByText(text)).toBeInTheDocument();
    unmount();
  }
});

test('the chat thread is a native list with one item per message', async () => {
  const { container, unmount } = renderAt('/chat');
  const list = container.querySelector('list#thread');
  expect(list).not.toBeNull();
  // The native list creates item views lazily; check what was inserted, by key.
  const ops = JSON.parse(list?.getAttribute('update-list-info') ?? '[]') as {
    insertAction: { 'item-key': string }[];
  }[];
  const keys = ops.flatMap((o) => o.insertAction.map((a) => a['item-key']));
  expect(keys).toEqual(['date', 'm1', 'm2']);
  expect(list?.getAttribute('initial-scroll-index')).toBe('2');
  unmount();
});

const tapLabel = async (label: string) => {
  const el = document.querySelector(`[accessibility-label="${label}"]`);
  expect(el).not.toBeNull();
  await act(async () => {
    fireEvent.tap(el as Element);
  });
};

test('the menu opens the drawer, and + opens the attach sheet', async () => {
  const { findByText, queryByText } = renderAt('/');
  expect(queryByText('会話をさがす')).toBeNull();
  await tapLabel('メニュー');
  expect(await findByText('会話をさがす')).toBeInTheDocument();
  expect(await findByText('寒かった帰り道')).toBeInTheDocument();
  await act(async () => useUi.getState().setDrawer(false));
  await tapLabel('添付');
  expect(await findByText('考えてから答える')).toBeInTheDocument();
  await act(async () => useUi.getState().setSheet(false));
});

test('sending streams a reply: thinking, then text, then a committed message', () => {
  rs.useFakeTimers();
  try {
    useChat.getState().send('ただいま');
    expect(useChat.getState().messages.map((m) => m.role)).toEqual([
      'me',
      'shino',
      'me',
    ]);
    expect(useChat.getState().streaming?.text).toBeNull();
    rs.advanceTimersByTime(THINK_MS);
    expect(useChat.getState().streaming?.text?.length).toBeGreaterThan(0);
    // A second send while she is answering is ignored.
    useChat.getState().send('もう一つ');
    expect(useChat.getState().messages).toHaveLength(3);
    rs.advanceTimersByTime(TICK_MS * 100);
    expect(useChat.getState().streaming).toBeNull();
    expect(useChat.getState().messages.map((m) => m.role)).toEqual([
      'me',
      'shino',
      'me',
      'shino',
    ]);
  } finally {
    rs.useRealTimers();
  }
});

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

test('a setting with choices opens a sheet and picking applies it', async () => {
  const { findByText, queryByText } = renderAt('/settings');
  expect(await findByText('今月のアプリ利用')).toBeInTheDocument();
  expect(queryByText('くわしく話す')).toBeNull();

  await tapLabel('返事の長さ');
  expect(await findByText('くわしく話す')).toBeInTheDocument();
  // The current value is marked.
  expect(
    document.querySelector('[accessibility-label="ふつう、選択中"]'),
  ).not.toBeNull();
  await tapLabel('ながめ');
  expect(useSettings.getState().replyLength).toBe('ながめ');

  await tapLabel('テーマ');
  expect(await findByText('端末の設定に合わせる')).toBeInTheDocument();
  await tapLabel('ダーク');
  expect(useTheme.getState()).toMatchObject({ mode: 'dark', theme: 'dark' });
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

test('suggestions and composer move together above the keyboard', async () => {
  const { findByText } = renderAt('/');
  const style = (el: HTMLElement) => el.getAttribute('style') ?? '';
  const dockOf = (el: HTMLElement) => {
    let n: HTMLElement | null = el;
    while (n && !style(n).includes('translateY')) n = n.parentElement;
    return n;
  };
  const dock = dockOf(await findByText('考えて'));
  expect(dock).not.toBeNull();
  expect(dockOf(await findByText('今日の話を聞いて'))).toBe(dock);
  // The screen (the dock's parent) must not move or reflow.
  const screen = (dock as HTMLElement).parentElement as HTMLElement;
  const screenBefore = style(screen);
  expect(style(dock as HTMLElement)).toMatch(/translateY\(0px\)/);
  await act(async () => {
    lynx
      .getJSModule('GlobalEventEmitter')
      .emit('keyboardstatuschanged', ['on', 300]);
  });
  // 300 + 8 - 26 = 282: 8px above the keyboard instead of 26px above the bottom.
  expect(style(dock as HTMLElement)).toMatch(/translateY\(-282px\)/);
  expect(style(dock as HTMLElement)).toMatch(/285ms/);
  expect(style(screen)).toBe(screenBefore);
  await act(async () => {
    lynx
      .getJSModule('GlobalEventEmitter')
      .emit('keyboardstatuschanged', ['off', 0]);
  });
  expect(style(dock as HTMLElement)).toMatch(/translateY\(0px\)/);
});

test('the reply keeps its list cell when it is committed', async () => {
  rs.useFakeTimers();
  try {
    const { container, unmount } = renderAt('/chat');
    const list = container.querySelector('list#thread') as Element;
    const ops = () =>
      JSON.parse(list.getAttribute('update-list-info') ?? '[]') as {
        insertAction: { 'item-key': string }[];
        removeAction: number[];
      }[];
    await act(async () => useChat.getState().send('ただいま'));
    const id = useChat.getState().streaming?.id as string;
    const before = ops().length;
    await act(async () => {
      rs.advanceTimersByTime(THINK_MS + TICK_MS * 100);
    });
    expect(useChat.getState().streaming).toBeNull();
    const after = ops().slice(before);
    expect(after.flatMap((o) => o.removeAction)).toEqual([]);
    expect(
      after.flatMap((o) => o.insertAction.map((a) => a['item-key'])),
    ).not.toContain(id);
    unmount();
  } finally {
    rs.useRealTimers();
  }
});

test('back goes home when the screen was opened first', async () => {
  const { findByText } = renderAt('/settings');
  expect(await findByText('今月のアプリ利用')).toBeInTheDocument();
  await tapLabel('戻る');
  expect(
    await findByText('声でも文字でも、お話しください。'),
  ).toBeInTheDocument();
});

test('usage shows grouped yen without Intl', async () => {
  const { findByText } = renderAt('/settings');
  expect(await findByText('/ ¥1,000')).toBeInTheDocument();
});
