import styles from './Chip.module.css';
import { Icon } from './Icon.js';
import type { IconName } from './icons.js';

type Props = {
  label: string;
  icon?: IconName;
  variant?: 'fill' | 'line' | 'on';
  onTap?: () => void;
};

export function Chip({ label, icon, variant = 'fill', onTap }: Props) {
  return (
    <view
      className={`${styles.chip} ${styles[variant]}`}
      accessibility-element
      accessibility-label={label}
      bindtap={onTap}
    >
      {icon ? <Icon name={icon} size="xs" /> : null}
      <text className={`${styles.label} ${icon ? styles.withIcon : ''}`}>
        {label}
      </text>
    </view>
  );
}
