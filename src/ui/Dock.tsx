import type { ReactNode } from '@lynx-js/react';

import { useInsets } from '../state/insets.js';
import styles from './Dock.module.css';
import { useKeyboardHeight } from './useKeyboardHeight.js';

export const DOCK_BOTTOM = 26;

// Follow the keyboard's own motion. Lynx sends only the start and end of it (no per-frame
// progress), so the dock runs the same curve: Android's IME animation is 285ms on
// PathInterpolator(0.2, 0, 0, 1) (AOSP InsetsController, SYNC_IME). Frame-exact sync needs
// a native WindowInsetsAnimation callback in our own host app.
export const KEYBOARD_TRANSITION = 'transform 285ms cubic-bezier(0.2, 0, 0, 1)';

// How far the dock is lifted: 8px above the keyboard instead of 26px above the bottom.
// Lynx measures the keyboard from the edge of the screen, the phone's bar included (seen on
// Android 12 and 15: the dock ended 8px above it), so what the dock already stands on at the
// bottom comes off.
export function useDockLift(): number {
  const keyboard = useKeyboardHeight();
  const { bottom } = useInsets();
  return keyboard > 0 ? keyboard + 8 - DOCK_BOTTOM - bottom : 0;
}

// Absolute at the bottom of the screen, so the keyboard moves only the dock and the
// rest of the screen stays where it is. Always styled inline (never removed):
// dropping an inline style does not reset it in Lynx.
export function Dock({
  lift,
  onHeight,
  className = '',
  children,
}: {
  lift: number;
  // Its height now: the message box grows, and a notice comes and goes.
  onHeight?: (height: number) => void;
  className?: string;
  children: ReactNode;
}) {
  const { bottom } = useInsets();
  return (
    <view
      className={`${styles.dock} ${className}`}
      bindlayoutchange={(e) => onHeight?.(e.detail.height)}
      style={{
        bottom: `${DOCK_BOTTOM + bottom}px`,
        transform: `translateY(${-lift}px)`,
        transition: KEYBOARD_TRANSITION,
      }}
    >
      {children}
    </view>
  );
}
