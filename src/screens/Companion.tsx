import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { useMemories } from '../state/memories.js';
import { Button } from '../ui/Button.js';
import { Chip } from '../ui/Chip.js';
import { IconButton } from '../ui/IconButton.js';
import { Portrait } from '../ui/Portrait.js';
import { Group, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Companion.module.css';

// Her profile and what she remembers.
export function Companion() {
  const nav = useNavigate();
  const back = useBack('/');
  const memories = useMemories((s) => s.memories);
  const remove = useMemories((s) => s.remove);

  return (
    <Screen>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        right={<IconButton icon="more" label="その他" />}
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        <view {...probe('profile')} className={styles.profile}>
          <Portrait probeName="profile.portrait" />
          <text {...probe('profile.name')} className={`t-title ${styles.name}`}>
            しの
          </text>
          <text className={styles.role}>あなた付きのメイド・3か月目</text>
          <view {...probe('profile.tags')} className={styles.tags}>
            <Chip label="物静か" />
            <view className={styles.tagGap} />
            <Chip label="ていねい" />
            <view className={styles.tagGap} />
            <Chip label="丸眼鏡" />
          </view>
          <view {...probe('profile.acts')} className={styles.acts}>
            <Button label="話す" icon="chat" grow onTap={() => nav('/chat')} />
            <view className={styles.actGap} />
            <Button
              label="声で"
              icon="wave"
              variant="soft"
              grow
              onTap={() => nav('/voice')}
            />
          </view>
        </view>

        <view {...probe('head2')} className={styles.head2}>
          <text className="t-headline">覚えていること</text>
          <text className={styles.link}>すべて見る</text>
        </view>
        <view className={styles.mem}>
          <Group probeName="mem">
            {memories.length === 0 ? (
              <Row label="まだ何も覚えていません" />
            ) : (
              memories.map((m, i) => (
                <Row
                  key={m.id}
                  probeName={i === 0 ? 'mem.row0' : undefined}
                  label={m.text}
                  sub={m.from}
                  divider={i > 0}
                  dividerInset={16}
                  trailing={
                    <IconButton
                      icon="trash"
                      label={`「${m.text}」を忘れる`}
                      variant="muted"
                      size="sm"
                      onTap={() => remove(m.id)}
                    />
                  }
                />
              ))
            )}
          </Group>
        </view>
      </scroll-view>
    </Screen>
  );
}
