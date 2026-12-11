import type { ColorToken } from '../theme/colors.js';
import { Icon } from './Icon.js';
import type { IconName } from './icons.js';
import styles from './Tile.module.css';

export type TileTone = 'plain' | 'ink' | 'slate' | 'blush' | 'warn';

const COLOR: Record<TileTone, ColorToken> = {
  plain: 'ink',
  ink: 'on-primary',
  slate: 'accent',
  blush: 'blush-ink',
  warn: 'danger',
};

// 36px rounded square holding an icon, at the start of a settings row.
export function Tile({
  icon,
  tone = 'plain',
}: {
  icon: IconName;
  tone?: TileTone;
}) {
  return (
    <view className={`${styles.tile} ${styles[tone]}`}>
      <Icon name={icon} size="sm" color={COLOR[tone]} />
    </view>
  );
}
