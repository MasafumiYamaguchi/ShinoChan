import { useEffect } from '@lynx-js/react';

import {
  expired,
  loadUndos,
  moreUndos,
  pressUndo,
  useUndo,
  verbOf,
} from '../state/undo.js';
import { dateLabel } from '../state/words.js';
import { Blank } from '../ui/Blank.js';
import { Button } from '../ui/Button.js';
import { IconButton } from '../ui/IconButton.js';
import { Group, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Apps.module.css';

// What she did on her own that can still be taken back, newest first (docs/connection.md,
// 「取り消し」). Each is pressed from here as it is under her reply.
export function Undos() {
  const back = useBack('/settings');
  const list = useUndo((s) => s.list);
  const load = useUndo((s) => s.load);
  const entries = useUndo((s) => s.entries);
  const before = useUndo((s) => s.before);
  const more = useUndo((s) => s.more);

  useEffect(() => {
    void loadUndos();
  }, []);

  return (
    <Screen bottom={0}>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="取り消せること"
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        {list.length === 0 ? (
          <Blank
            load={load}
            empty="取り消せることはありません"
            onRetry={() => void loadUndos()}
          />
        ) : (
          <Group probeName="undos">
            {list.map((r, i) => {
              const e = entries[r.id];
              const ready = !e || e.phase === 'ready';
              const verb = verbOf(r.label);
              return (
                <Row
                  key={r.id}
                  probeName={i === 0 ? 'undos.row0' : undefined}
                  label={e?.phase === 'done' && e.says ? e.says : r.label}
                  sub={e?.says && e.phase !== 'done' ? e.says : dateLabel(r.at)}
                  divider={i > 0}
                  dividerInset={16}
                  trailing={
                    e?.phase === 'working' ? (
                      <Button small variant="soft" label="実行中…" disabled />
                    ) : ready && !expired(r) ? (
                      <Button
                        small
                        variant="soft"
                        label={verb}
                        onTap={() => void pressUndo(r.id)}
                      />
                    ) : null
                  }
                />
              );
            })}
          </Group>
        )}
        {before ? (
          <view className={styles.more}>
            <Button
              small
              variant="soft"
              label={more ? '読み込み中…' : 'もっと見る'}
              disabled={more}
              onTap={() => void moreUndos()}
            />
          </view>
        ) : null}
        <view className={styles.end} />
      </scroll-view>
    </Screen>
  );
}
