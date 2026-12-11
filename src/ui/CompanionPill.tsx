import { Avatar } from './Avatar.js';
import styles from './CompanionPill.module.css';
import { Icon } from './Icon.js';

// The centre of the top bar: her face, name and a chevron. Opens her profile.
export function CompanionPill({ onTap }: { onTap?: () => void }) {
  return (
    <view
      className={styles.pill}
      accessibility-element
      accessibility-label="しののプロフィール"
      bindtap={onTap}
    >
      <Avatar size={28} online />
      <text className={styles.name}>しの</text>
      <Icon name="chevron-down" size="xs" color="ink-muted" />
    </view>
  );
}
