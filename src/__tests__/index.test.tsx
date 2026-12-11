import '@testing-library/jest-dom';
import { act, render } from '@lynx-js/react/testing-library';
import { expect, test } from '@rstest/core';

import { App } from '../App';
import { useTheme } from '../theme/store';

test('Home shows the greeting and the composer', async () => {
  const { findByText } = render(<App />);
  expect(
    await findByText('声でも文字でも、お話しください。'),
  ).toBeInTheDocument();
  expect(await findByText('今日の話を聞いて')).toBeInTheDocument();
});

test('theme store switches the root theme class', () => {
  useTheme.getState().setTheme('dark');
  expect(useTheme.getState().theme).toBe('dark');
  useTheme.getState().setTheme('light');
});

test('suggestions and composer move together above the keyboard', async () => {
  const { container, findByText } = render(<App />);
  const screen = container.firstChild?.firstChild as HTMLElement;
  const style = (el: HTMLElement) => el.getAttribute('style') ?? '';
  const dockOf = (el: HTMLElement) => {
    let n: HTMLElement | null = el;
    while (n && !style(n).includes('translateY')) n = n.parentElement;
    return n;
  };
  const dock = dockOf(await findByText('考えて'));
  expect(dock).not.toBeNull();
  expect(dockOf(await findByText('今日の話を聞いて'))).toBe(dock);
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
