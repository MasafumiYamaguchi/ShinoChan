import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { useChat } from '../state/chat.js';
import { useLink } from '../state/link.js';
import { useUi } from '../state/ui.js';
import { isHere, presenceLine } from '../state/words.js';
import { Avatar } from './Avatar.js';
import { IconButton } from './IconButton.js';
import styles from './StatusHeader.module.css';
import { TopBar } from './TopBar.js';

// The top bar of the conversation: the menu, and how she is, always in the same place.
export function StatusHeader() {
  const setDrawer = useUi((s) => s.setDrawer);
  const status = useLink((s) => s.status);
  const presence = useLink((s) => s.presence);
  const thinking = useChat((s) => s.streaming?.thinking ?? false);
  const unwell = useChat((s) => s.unwell !== null);
  const link = { status, presence };
  const doing = useLink((s) => s.doing);
  const nav = useNavigate();
  const line = presenceLine(link, thinking, unwell);
  // What she is on, only where she would otherwise just be online.
  const going = line === 'オンライン' ? doing : null;
  const words = going ? `${going.title}を進めています` : line;
  return (
    <TopBar
      left={
        <IconButton
          icon="menu"
          label="メニュー"
          onTap={() => setDrawer(true)}
        />
      }
    >
      <view
        {...probe('top.who')}
        className={styles.who}
        accessibility-element={going ? true : undefined}
        accessibility-label={going ? words : undefined}
        accessibility-traits={going ? 'button' : undefined}
        bindtap={going ? () => nav(`/self/${going.id}`) : undefined}
      >
        <Avatar size={28} mark={isHere(link, unwell) ? 'here' : 'away'} />
        <view className={styles.words}>
          <text className={styles.name}>しの</text>
          <text
            className={`${styles.state} ${going ? styles.going : ''}`}
            text-maxline={going ? '1' : undefined}
          >
            {words}
          </text>
        </view>
      </view>
    </TopBar>
  );
}
