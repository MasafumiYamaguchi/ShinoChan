import { probe } from '../../dev/probe.js';
import { lastFailure } from '../../door/client.js';
import type { LinkPresence } from '../../state/link.js';
import { failureWords, wakeTime } from '../../state/words.js';
import { Avatar } from '../../ui/Avatar.js';
import { KEYBOARD_TRANSITION } from '../../ui/Dock.js';
import styles from './Hero.module.css';

type Words = {
  mark: 'here' | 'away' | 'asleep';
  title: string;
  lead: string | null;
};

// null: the link is gone.
function wordsFor(presence: LinkPresence | null): Words {
  if (!presence)
    return {
      mark: 'away',
      title: '接続が解除されました',
      lead: 'この端末の登録が PC にありません（HTTP 401 unauthorized）',
    };
  switch (presence.state) {
    case 'sleeping': {
      const wake = wakeTime(presence.until);
      return {
        mark: 'asleep',
        title: 'おやすみ中です',
        lead: wake && `${wake} に再開`,
      };
    }
    case 'starting':
      return {
        mark: 'away',
        title: 'PC が起動処理中です',
        lead: null,
      };
    case 'unreachable':
      return {
        mark: 'away',
        title: 'PC に接続できません',
        lead: failureWords(lastFailure()),
      };
    default:
      return {
        mark: 'here',
        title: 'おかえりなさい。\n今日はどうでしたか？',
        lead: null,
      };
  }
}

// Her face and one thing to say, in the middle of an empty screen: of what is left of it
// when the keyboard is up (lift: how far the message box went up).
export function Hero({
  presence,
  lift = 0,
}: {
  presence: LinkPresence | null;
  lift?: number;
}) {
  const { mark, title, lead } = wordsFor(presence);
  return (
    <view
      {...probe('hero')}
      className={styles.hero}
      style={{
        transform: `translateY(${-lift / 2}px)`,
        transition: KEYBOARD_TRANSITION,
      }}
    >
      <Avatar size={88} mark={mark} probeName="hero.avatar" />
      <text {...probe('hero.title')} className={`t-display ${styles.title}`}>
        {title}
      </text>
      {lead ? (
        <text {...probe('hero.lead')} className={styles.lead}>
          {lead}
        </text>
      ) : null}
    </view>
  );
}
