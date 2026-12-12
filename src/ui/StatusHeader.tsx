import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { useChat } from '../state/chat.js';
import { useLink } from '../state/link.js';
import { isHere, presenceLine } from '../state/words.js';
import { Avatar } from './Avatar.js';
import { IconButton } from './IconButton.js';
import styles from './StatusHeader.module.css';
import { TopBar } from './TopBar.js';

// The top bar of the conversation: settings, and how she is, always in the same place.
export function StatusHeader() {
  const nav = useNavigate();
  const status = useLink((s) => s.status);
  const presence = useLink((s) => s.presence);
  const thinking = useChat((s) => s.streaming?.thinking ?? false);
  const link = { status, presence };
  return (
    <TopBar
      left={
        <IconButton
          icon="sliders"
          label="設定"
          onTap={() => nav('/settings')}
        />
      }
    >
      <view {...probe('top.who')} className={styles.who}>
        <Avatar size={28} mark={isHere(link) ? 'here' : 'away'} />
        <view className={styles.words}>
          <text className={styles.name}>しの</text>
          <text className={styles.state}>{presenceLine(link, thinking)}</text>
        </view>
      </view>
    </TopBar>
  );
}
