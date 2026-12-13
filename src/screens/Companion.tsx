import { useEffect, useState } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { ForgetSheet, type Pressed } from '../overlays/ForgetSheet.js';
import { loadMemories, useBook } from '../state/book.js';
import { useUi } from '../state/ui.js';
import { dayLabel, dayOf } from '../state/words.js';
import { Blank } from '../ui/Blank.js';
import { Button } from '../ui/Button.js';
import { Chip } from '../ui/Chip.js';
import { IconButton } from '../ui/IconButton.js';
import { Portrait } from '../ui/Portrait.js';
import { Group, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Companion.module.css';

// Her profile and what she remembers: what the PC makes of the conversations at night. A
// tap on one asks whether she should forget it; what was said is in the history.
export function Companion() {
  const nav = useNavigate();
  const back = useBack('/');
  const memories = useBook((s) => s.memories);
  const load = useBook((s) => s.memoriesLoad);

  const sheet = useUi((s) => s.sheet);
  const setSheet = useUi((s) => s.setSheet);
  const [asked, setAsked] = useState<Pressed | null>(null);

  useEffect(() => {
    void loadMemories();
    return () => useUi.getState().setSheet(null);
  }, []);

  return (
    // The sheet covers the whole screen: not inside its padding.
    <>
      <Screen bottom={0}>
        <TopBar
          left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        />
        <scroll-view scroll-orientation="vertical" className={styles.scroll}>
          <view {...probe('profile')} className={styles.profile}>
            <Portrait probeName="profile.portrait" />
            <text
              {...probe('profile.name')}
              className={`t-title ${styles.name}`}
            >
              しの
            </text>
            <text className={styles.role}>あなた付きのメイド</text>
            <view {...probe('profile.tags')} className={styles.tags}>
              <Chip label="物静か" />
              <view className={styles.tagGap} />
              <Chip label="ていねい" />
              <view className={styles.tagGap} />
              <Chip label="丸眼鏡" />
            </view>
            <view {...probe('profile.acts')} className={styles.acts}>
              <Button label="話す" icon="chat" grow onTap={() => nav('/')} />
            </view>
          </view>

          <view {...probe('head2')} className={styles.head2}>
            <text className="t-headline">覚えていること</text>
            {memories.length ? (
              <text className={styles.count}>{`${memories.length} 件`}</text>
            ) : null}
          </view>
          <view className={styles.mem}>
            {memories.length === 0 ? (
              <Blank
                load={load}
                empty={
                  'まだ何も覚えていません。\n話したことは、夜のあいだに整理します。'
                }
                onRetry={() => void loadMemories()}
              />
            ) : (
              <Group probeName="mem">
                {memories.map((m, i) => (
                  <Row
                    key={m.id}
                    probeName={i === 0 ? 'mem.row0' : undefined}
                    label={m.text}
                    sub={
                      m.at === null
                        ? undefined
                        : `${dayLabel(dayOf(m.at))}の会話から`
                    }
                    divider={i > 0}
                    dividerInset={16}
                    onTap={() => {
                      setAsked({ kind: 'memory', id: m.id, text: m.text });
                      setSheet('forget');
                    }}
                  />
                ))}
              </Group>
            )}
          </view>
          <view className={styles.end} />
        </scroll-view>
      </Screen>
      <ForgetSheet
        open={sheet === 'forget'}
        asked={asked}
        onClose={() => setSheet(null)}
      />
    </>
  );
}
