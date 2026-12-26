import { probe } from '../dev/probe.js';
import type { ColorToken } from '../theme/colors.js';
import { Icon } from './Icon.js';
import styles from './IconButton.module.css';
import type { IconName } from './icons.js';

type Variant = 'plain' | 'soft' | 'ink' | 'danger' | 'muted' | 'off' | 'on';
type Size = 'sm' | 'md' | 'lg';

const ICON_COLOR: Record<Variant, ColorToken> = {
  plain: 'ink',
  soft: 'ink',
  ink: 'bg',
  danger: 'on-danger',
  muted: 'ink-muted',
  off: 'ink-muted',
  on: 'ink',
};

type Props = {
  icon: IconName;
  label: string;
  variant?: Variant;
  size?: Size;
  // Icon size; by default md, or sm in a small button.
  iconSize?: 'md' | 'sm' | 'xs';
  // 'off' looks disabled, and is: no tap, and announced so.
  onTap?: () => void;
  // Layout probe name (dev builds; see src/dev/probe.ts).
  probeName?: string;
};

// 44px by default (the smallest tap target); sm 36px, lg 64px.
export function IconButton({
  icon,
  label,
  variant = 'plain',
  iconSize,
  size = 'md',
  onTap,
  probeName,
}: Props) {
  return (
    <view
      {...probe(probeName)}
      className={`${styles.btn} ${styles[size]} ${styles[variant]}`}
      accessibility-element
      accessibility-label={variant === 'off' ? `${label}、無効` : label}
      accessibility-traits="button"
      bindtap={variant === 'off' ? undefined : onTap}
    >
      <Icon
        name={icon}
        size={iconSize ?? (size === 'sm' ? 'sm' : 'md')}
        color={ICON_COLOR[variant]}
      />
    </view>
  );
}
