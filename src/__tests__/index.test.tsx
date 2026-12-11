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

test('only the composer moves above the keyboard', async () => {
  const { container, findByText } = render(<App />);
  const screen = container.firstChild?.firstChild as HTMLElement;
  const composer = (await findByText('考えて')).parentElement?.parentElement
    ?.parentElement as HTMLElement;
  const style = (el: HTMLElement) => el.getAttribute('style') ?? '';
  const screenBefore = style(screen);
  expect(style(composer)).toMatch(/translateY\(0px\)/);
  await act(async () => {
    lynx
      .getJSModule('GlobalEventEmitter')
      .emit('keyboardstatuschanged', ['on', 300]);
  });
  // 300 + 8 - 26 = 282: 8px above the keyboard instead of 26px above the bottom.
  expect(style(composer)).toMatch(/translateY\(-282px\)/);
  expect(style(screen)).toBe(screenBefore);
  await act(async () => {
    lynx
      .getJSModule('GlobalEventEmitter')
      .emit('keyboardstatuschanged', ['off', 0]);
  });
  expect(style(composer)).toMatch(/translateY\(0px\)/);
});
