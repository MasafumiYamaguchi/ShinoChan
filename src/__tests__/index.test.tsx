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

test('the composer moves above the keyboard', async () => {
  const { container } = render(<App />);
  const screen = () => container.firstChild?.firstChild as HTMLElement;
  expect(screen().getAttribute('style') ?? '').toMatch(
    /padding-bottom:\s*26px/,
  );
  await act(async () => {
    lynx
      .getJSModule('GlobalEventEmitter')
      .emit('keyboardstatuschanged', ['on', 300]);
  });
  expect(screen().getAttribute('style') ?? '').toMatch(
    /padding-bottom:\s*308px/,
  );
  await act(async () => {
    lynx
      .getJSModule('GlobalEventEmitter')
      .emit('keyboardstatuschanged', ['off', 0]);
  });
  expect(screen().getAttribute('style') ?? '').toMatch(
    /padding-bottom:\s*26px/,
  );
});
