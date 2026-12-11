import { useLynxGlobalEventListener, useState } from '@lynx-js/react';

// Lynx's <input>/<textarea> do not avoid the keyboard. The page gets a global
// 'keyboardstatuschanged' event with ('on' | 'off', height in px) and moves things itself.
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useLynxGlobalEventListener(
    'keyboardstatuschanged',
    (status: unknown, keyboardHeight: unknown) => {
      setHeight(
        status === 'on' && typeof keyboardHeight === 'number'
          ? keyboardHeight
          : 0,
      );
    },
  );
  return height;
}
