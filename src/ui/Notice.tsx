import { probe } from '../dev/probe.js';
import { Button } from './Button.js';
import { Icon } from './Icon.js';
import type { IconName } from './icons.js';
import styles from './Notice.module.css';

type Props = {
  icon: IconName;
  title: string;
  sub?: string | null;
  action?: { label: string; onTap: () => void };
};

// Why she cannot be talked to right now, just above the message box.
export function Notice({ icon, title, sub, action }: Props) {
  return (
    <view {...probe('notice')} className={styles.notice}>
      <Icon name={icon} size="sm" color="ink-muted" />
      <view className={styles.words}>
        <text className={styles.title}>{title}</text>
        {sub ? <text className={styles.sub}>{sub}</text> : null}
      </view>
      {action ? (
        <Button small label={action.label} onTap={action.onTap} />
      ) : null}
    </view>
  );
}
