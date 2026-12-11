import { probe } from '../dev/probe.js';
import styles from './Chip.module.css';
import { Icon } from './Icon.js';
import type { IconName } from './icons.js';

type Props = {
  label: string;
  icon?: IconName;
  variant?: 'fill' | 'line' | 'on';
  onTap?: () => void;
  // Layout probe name (dev builds; see src/dev/probe.ts).
  probeName?: string;
};

export function Chip({
  label,
  icon,
  variant = 'fill',
  onTap,
  probeName,
}: Props) {
  return (
    <view
      {...probe(probeName)}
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
