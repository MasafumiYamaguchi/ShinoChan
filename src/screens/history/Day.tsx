import { List } from '@lynx-js/lynx-ui';
import { useEffect, useState } from '@lynx-js/react';
import { useParams } from 'react-router';

import { ForgetSheet, type Pressed } from '../../overlays/ForgetSheet.js';
import { openDay, useBook } from '../../state/book.js';
import { fromLine } from '../../state/chat.js';
import { useUi } from '../../state/ui.js';
import { clockOf, dayLabel } from '../../state/words.js';
import { Blank } from '../../ui/Blank.js';
import { IconButton } from '../../ui/IconButton.js';
import { Screen } from '../../ui/Screen.js';
import { TopBar } from '../../ui/TopBar.js';
import { useBack } from '../../ui/useBack.js';
import { DateChip, MyMessage, ShinoMessage } from '../talk/Messages.js';
import styles from './History.module.css';

// A new time is shown after a pause this long.
const NEW_TIME_MS = 30 * 60_000;

// One day of the conversation, from its morning on.
export function DayScreen() {
  const back = useBack('/');
  const { day = '' } = useParams();
  const open = useBook((s) => s.day === day);
  const lines = useBook((s) => s.lines);
  const load = useBook((s) => s.dayLoad);
  const sheet = useUi((s) => s.sheet);
  const setSheet = useUi((s) => s.setSheet);
  const [asked, setAsked] = useState<Pressed | null>(null);

  useEffect(() => {
    void openDay(day);
    return () => useUi.getState().setSheet(null);
  }, [day]);

  const shown = open ? lines : [];
  const ask = (id: string, text: string) => {
    setAsked({ kind: 'line', id, text });
    setSheet('forget');
  };

  return (
    // The sheet covers the whole screen: not inside its padding.
    <>
      <Screen bottom={0}>
        <TopBar
          left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
          title={dayLabel(day)}
          subtitle={
            shown.length ? '吹き出しを押すと、忘れてもらえます' : undefined
          }
        />
        {shown.length === 0 ? (
          <Blank
            load={open ? load : 'loading'}
            empty="この日の会話はありません"
            onRetry={() => void openDay(day)}
          />
        ) : (
          <List
            className={styles.list}
            listId="day"
            listType="single"
            spanCount={1}
            scrollOrientation="vertical"
            useRefactorList={true}
          >
            {shown.map((l, i) => {
              const m = fromLine(l);
              const before = shown[i - 1];
              return (
                <list-item key={l.id} item-key={l.id}>
                  <view className={styles.cell}>
                    {!before || l.at - before.at >= NEW_TIME_MS ? (
                      <DateChip label={clockOf(l.at)} first={i === 0} />
                    ) : null}
                    {m.role === 'me' ? (
                      <MyMessage
                        message={m}
                        plain
                        onTap={() => ask(l.id, l.text)}
                      />
                    ) : (
                      <ShinoMessage
                        text={m.text}
                        stopped={false}
                        onTap={() => ask(l.id, l.text)}
                      />
                    )}
                  </view>
                </list-item>
              );
            })}
          </List>
        )}
      </Screen>
      <ForgetSheet
        open={sheet === 'forget'}
        asked={asked}
        onClose={() => setSheet(null)}
      />
    </>
  );
}
