import { useState } from '@lynx-js/react';

import { Avatar } from '../ui/Avatar.js';
import { Icon } from '../ui/Icon.js';
import { useKeyboardHeight } from '../ui/useKeyboardHeight.js';
import styles from './Home.module.css';

const DOCK_BOTTOM = 26;

// Follow the keyboard's own motion. Lynx sends only the start and end of it (no per-frame
// progress), so the dock runs the same curve: Android's IME animation is 285ms on
// PathInterpolator(0.2, 0, 0, 1) (AOSP InsetsController, SYNC_IME). Frame-exact sync needs
// a native WindowInsetsAnimation callback in our own host app.
const KEYBOARD_TRANSITION = 'transform 285ms cubic-bezier(0.2, 0, 0, 1)';

const SUGGESTIONS = [
  { title: '今日の話を聞いて', sub: '仕事でちょっと疲れた' },
  { title: '明日の予定', sub: '一緒に考えてほしい' },
  { title: 'しりとりしよう', sub: '5分だけ' },
];

export function Home() {
  const [text, setText] = useState('');
  const typing = text.length > 0;
  const keyboard = useKeyboardHeight();
  // The dock (suggestions + composer) is absolute at the bottom, so the keyboard moves
  // only the dock and the rest of the screen stays where it is. It sits 26px above the
  // bottom (home-bar inset); with the keyboard up, 8px above the keyboard.
  // Always set (never removed): dropping an inline style does not reset it in Lynx.
  const lift = keyboard > 0 ? keyboard + 8 - DOCK_BOTTOM : 0;

  return (
    <view className={styles.screen}>
      <view className={styles.top}>
        <view
          className={styles.icbtn}
          accessibility-element
          accessibility-label="メニュー"
        >
          <Icon name="menu" />
        </view>
        <view className={styles.mid}>
          <view className={styles.pillsel}>
            <Avatar size={28} online />
            <text className={styles.pillName}>しの</text>
            <Icon name="chevron-down" size="xs" color="ink-muted" />
          </view>
        </view>
        <view
          className={styles.icbtn}
          accessibility-element
          accessibility-label="新しい会話"
        >
          <Icon name="edit" />
        </view>
      </view>

      <view className={styles.hero}>
        <Avatar size={88} online />
        <text className={`t-display ${styles.greeting}`}>
          {'おかえりなさい。\n今日はどうでしたか？'}
        </text>
        <text className={styles.lead}>声でも文字でも、お話しください。</text>
      </view>

      <view
        className={styles.dock}
        style={{
          transform: `translateY(${-lift}px)`,
          transition: KEYBOARD_TRANSITION,
        }}
      >
        <scroll-view scroll-orientation="horizontal" className={styles.suggs}>
          {SUGGESTIONS.map((s) => (
            <view key={s.title} className={styles.sugg}>
              <text className={styles.suggTitle}>{s.title}</text>
              <text className={styles.suggSub}>{s.sub}</text>
            </view>
          ))}
        </scroll-view>

        <view className={styles.composer}>
          <input
            className={styles.field}
            placeholder="しのにメッセージ"
            bindinput={(e) => setText(e.detail.value)}
          />
          <view className={styles.bar}>
            <view
              className={`${styles.icbtnSm} ${styles.soft}`}
              accessibility-element
              accessibility-label="添付"
            >
              <Icon name="plus" size="sm" />
            </view>
            <view className={styles.chipLine}>
              <Icon name="sparkle" size="xs" />
              <text className={styles.chipText}>考えて</text>
            </view>
            <view className={styles.sp} />
            {typing ? (
              <view
                className={`${styles.icbtnSm} ${styles.ink}`}
                accessibility-element
                accessibility-label="送信"
              >
                <Icon name="arrow-up" size="sm" color="on-primary" />
              </view>
            ) : (
              <>
                <view
                  className={styles.icbtnSm}
                  accessibility-element
                  accessibility-label="音声入力"
                >
                  <Icon name="mic" size="sm" />
                </view>
                <view
                  className={`${styles.icbtnSm} ${styles.ink}`}
                  accessibility-element
                  accessibility-label="音声モード"
                >
                  <Icon name="wave" size="sm" color="on-primary" />
                </view>
              </>
            )}
          </view>
        </view>
      </view>
    </view>
  );
}
