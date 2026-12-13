import type { ReactNode } from '@lynx-js/react';

import { probe } from '../dev/probe.js';
import { useInsets } from '../state/insets.js';
import styles from './Screen.module.css';

// A full screen. bottom: from the edge of the screen, or of the phone's own bar there.
export function Screen({
  children,
  bottom = 26,
}: {
  children: ReactNode;
  bottom?: number;
}) {
  const insets = useInsets();
  return (
    <view
      {...probe('screen')}
      className={styles.screen}
      style={{
        paddingTop: `${insets.top}px`,
        paddingBottom: `${insets.bottom + bottom}px`,
      }}
    >
      {children}
    </view>
  );
}
