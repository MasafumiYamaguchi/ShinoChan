import type { ColorToken } from '../theme/colors.js';
import styles from './Button.module.css';
import { Icon } from './Icon.js';
import type { IconName } from './icons.js';

type Props = {
  label: string;
  icon?: IconName;
  variant?: 'primary' | 'soft';
  grow?: boolean;
  onTap?: () => void;
};

export function Button({
  label,
  icon,
  variant = 'primary',
  grow = false,
  onTap,
}: Props) {
  const color: ColorToken = variant === 'primary' ? 'on-primary' : 'ink';
  return (
    <view
      className={`${styles.btn} ${styles[variant]} ${grow ? styles.grow : ''}`}
      accessibility-element
      accessibility-label={label}
      accessibility-traits="button"
      bindtap={onTap}
    >
      {icon ? <Icon name={icon} size="sm" color={color} /> : null}
      <text className={styles.label}>{label}</text>
    </view>
  );
}
