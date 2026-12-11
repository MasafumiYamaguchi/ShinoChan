import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { useChat } from '../state/chat.js';
import { useUi } from '../state/ui.js';
import { Avatar } from '../ui/Avatar.js';
import { CompanionPill } from '../ui/CompanionPill.js';
import { Composer } from '../ui/Composer.js';
import { Dock, useDockLift } from '../ui/Dock.js';
import { IconButton } from '../ui/IconButton.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import styles from './Home.module.css';

const SUGGESTIONS = [
  { title: '今日の話を聞いて', sub: '仕事でちょっと疲れた' },
  { title: '明日の予定', sub: '一緒に考えてほしい' },
  { title: 'しりとりしよう', sub: '5分だけ' },
];

// Room for the absolute dock: 26px home-bar inset + suggestions 80px + composer 90px.
const DOCK_SPACE = 196;

export function Home() {
  const nav = useNavigate();
  const send = useChat((s) => s.send);
  const reset = useChat((s) => s.reset);
  const openDrawer = useUi((s) => s.setDrawer);
  const lift = useDockLift();

  const start = (text: string) => {
    reset();
    send(text);
    nav('/chat');
  };

  return (
    <Screen bottom={DOCK_SPACE}>
      <TopBar
        left={
          <IconButton
            icon="menu"
            label="メニュー"
            onTap={() => openDrawer(true)}
          />
        }
        right={<IconButton icon="edit" label="新しい会話" onTap={reset} />}
      >
        <CompanionPill onTap={() => nav('/companion')} />
      </TopBar>

      <view {...probe('hero')} className={styles.hero}>
        <Avatar size={88} online probeName="hero.avatar" />
        <text
          {...probe('hero.title')}
          className={`t-display ${styles.greeting}`}
        >
          {'おかえりなさい。\n今日はどうでしたか？'}
        </text>
        <text {...probe('hero.lead')} className={styles.lead}>
          声でも文字でも、お話しください。
        </text>
      </view>

      <Dock lift={lift}>
        <scroll-view
          {...probe('suggs')}
          scroll-orientation="horizontal"
          className={styles.suggs}
        >
          {SUGGESTIONS.map((s, i) => (
            <view
              key={s.title}
              {...probe(i === 0 ? 'sugg0' : undefined)}
              className={styles.sugg}
              accessibility-element
              accessibility-label={s.title}
              bindtap={() => start(`${s.title}。${s.sub}`)}
            >
              <text className={styles.suggTitle}>{s.title}</text>
              <text className={styles.suggSub}>{s.sub}</text>
            </view>
          ))}
        </scroll-view>
        <Composer onSend={start} onVoice={() => nav('/voice')} />
      </Dock>
    </Screen>
  );
}
