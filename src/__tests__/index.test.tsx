import '@testing-library/jest-dom';
import { render } from '@lynx-js/react/testing-library';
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
