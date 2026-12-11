import type { ReactNode } from '@lynx-js/react';

import { probe } from '../dev/probe.js';
import styles from './Screen.module.css';

// A full screen with the top inset. The inset is a placeholder until the host app
// passes the real safe area (env() is deprecated in Lynx).
export function Screen({
  children,
  bottom = 26,
}: {
  children: ReactNode;
  bottom?: number;
}) {
  return (
    <view
      {...probe('screen')}
      className={styles.screen}
      style={{ paddingBottom: `${bottom}px` }}
    >
      {children}
    </view>
  );
}
