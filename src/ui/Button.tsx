import type { ColorToken } from '../theme/colors.js';
import styles from './Button.module.css';
import { Icon } from './Icon.js';
import type { IconName } from './icons.js';

type Props = {
  label: string;
  icon?: IconName;
  variant?: 'primary' | 'soft';
  grow?: boolean;
  disabled?: boolean;
  // 44px, on the surface colour: inside a notice.
  small?: boolean;
  onTap?: () => void;
};

export function Button({
  label,
  icon,
  variant = 'primary',
  grow = false,
  disabled = false,
  small = false,
  onTap,
}: Props) {
  const look = disabled ? 'off' : small ? 'small' : variant;
  const color: ColorToken = disabled
    ? 'ink-muted'
    : variant === 'primary' && !small
      ? 'on-primary'
      : 'ink';
  return (
    <view
      className={`${styles.btn} ${styles[look]} ${grow ? styles.grow : ''}`}
      accessibility-element
      accessibility-label={disabled ? `${label}、無効` : label}
      accessibility-traits="button"
      bindtap={disabled ? undefined : onTap}
    >
      {icon ? <Icon name={icon} size="sm" color={color} /> : null}
      <text className={`${styles.label} ${icon ? styles.afterIcon : ''}`}>
        {label}
      </text>
    </view>
  );
}
