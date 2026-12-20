import { useEffect } from '@lynx-js/react';

import { loadTrash, restoreTrash, useTrash } from '../state/trash.js';
import { dayLabel, dayOf } from '../state/words.js';
import { Blank } from '../ui/Blank.js';
import { Button } from '../ui/Button.js';
import { IconButton } from '../ui/IconButton.js';
import { Group, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Apps.module.css';

// The tool box's trash: what was deleted stays 7 days, and is put back from here
// (docs/connection.md, 「道具箱のごみ箱」).
export function Trash() {
  const back = useBack('/apps');
  const list = useTrash((s) => s.list);
  const load = useTrash((s) => s.load);
  const busy = useTrash((s) => s.busy);
  const why = useTrash((s) => s.why);

  useEffect(() => {
    void loadTrash();
  }, []);

  return (
    <Screen bottom={0}>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="ごみ箱"
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        {why ? <text className={styles.off}>{why}</text> : null}
        {list.length === 0 ? (
          <Blank
            load={load}
            empty="ごみ箱は空です"
            onRetry={() => void loadTrash()}
          />
        ) : (
          <>
            <view className={styles.all}>
              <Button
                small
                variant="soft"
                label={busy === 'all' ? '戻しています…' : 'すべて戻す'}
                disabled={busy !== null}
                onTap={() => void restoreTrash('all')}
              />
            </view>
            <Group probeName="trash">
              {list.map((a, i) => (
                <Row
                  key={a.id}
                  probeName={i === 0 ? 'trash.row0' : undefined}
                  label={a.name}
                  sub={`${dayLabel(dayOf(a.trashed))}に削除`}
                  lines={1}
                  divider={i > 0}
                  dividerInset={16}
                  trailing={
                    <Button
                      small
                      variant="soft"
                      label={
                        Array.isArray(busy) && busy.includes(a.id)
                          ? '戻しています…'
                          : '戻す'
                      }
                      disabled={busy !== null}
                      onTap={() => void restoreTrash([a.id])}
                    />
                  }
                />
              ))}
            </Group>
          </>
        )}
        <view className={styles.end} />
      </scroll-view>
    </Screen>
  );
}
