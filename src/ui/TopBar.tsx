import type { ReactNode } from '@lynx-js/react';

import { probe } from '../dev/probe.js';
import styles from './TopBar.module.css';

type Props = {
  left?: ReactNode;
  right?: ReactNode;
  title?: string;
  subtitle?: string;
  children?: ReactNode;
};

// Left button, a centred middle (title, or custom content), right button.
export function TopBar({ left, right, title, subtitle, children }: Props) {
  return (
    <view {...probe('top')} className={styles.top}>
      <view {...probe('top.left')} className={styles.side}>
        {left}
      </view>
      <view {...probe('top.mid')} className={styles.mid}>
        {children ?? (
          <>
            {title ? <text className={styles.title}>{title}</text> : null}
            {subtitle ? (
              <text className={styles.subtitle}>{subtitle}</text>
            ) : null}
          </>
        )}
      </view>
      <view {...probe('top.right')} className={styles.side}>
        {right}
      </view>
    </view>
  );
}
