import '@testing-library/jest-dom';
import { act, render } from '@lynx-js/react/testing-library';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';

import { resetChat, useChat } from '../state/chat';
import { resetLink, useLink } from '../state/link';
import { Composer } from '../ui/Composer';

// Enter in the message box on a PC: the desktop host sends shinoEnter.

rs.mock('../ui/Icon', () => ({ Icon: () => null }));

const realProps = lynx.__globalProps;
const send = rs.fn();

const PROPS = {
  host: 'shinochan',
  hostVersion: '0.8.1',
  safeAreaTop: 8,
  safeAreaBottom: 0,
  theme: 'light',
};
const enter = async () => {
  await act(async () => {
    lynx.getJSModule('GlobalEventEmitter').emit('shinoEnter', []);
  });
};

beforeEach(() => {
  rs.stubGlobal('NativeModules', {});
  useLink.setState({ status: 'linked', presence: { state: 'ready' } });
  useChat.setState({ draft: 'ただいま', phase: 'idle', send });
  send.mockClear();
});

afterEach(() => {
  resetChat();
  resetLink();
  lynx.__globalProps = realProps;
  rs.unstubAllGlobals();
});

test('Enter does what the send button does', async () => {
  lynx.__globalProps = { ...PROPS } as typeof lynx.__globalProps;
  render(<Composer />);
  await enter();
  expect(send).toHaveBeenCalledTimes(1);
});

test('Enter does nothing while the button cannot send', async () => {
  lynx.__globalProps = { ...PROPS } as typeof lynx.__globalProps;
  render(<Composer />);
  for (const state of [{ draft: '  ' }, { phase: 'answering' as const }]) {
    act(() => useChat.setState({ draft: 'a', phase: 'idle', ...state }));
    await enter();
  }
  act(() => {
    useChat.setState({ draft: 'a', phase: 'idle' });
    useLink.setState({ presence: { state: 'unreachable' } });
  });
  await enter();
  expect(send).not.toHaveBeenCalled();
});

test('without a host there is no Enter', async () => {
  render(<Composer />);
  await enter();
  expect(send).not.toHaveBeenCalled();
});
