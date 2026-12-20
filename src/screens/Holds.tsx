import { useEffect } from '@lynx-js/react';

import { loadHolds, moreHolds, useHold } from '../state/hold.js';
import { Blank } from '../ui/Blank.js';
import { Button } from '../ui/Button.js';
import { IconButton } from '../ui/IconButton.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Apps.module.css';
import { HoldCardsView } from './talk/HoldCard.js';

// What waits for her yes, newest first (docs/connection.md, 「承認待ち」). Each is answered
// from here as it is under her reply, and the same kind together.
export function Holds() {
  const back = useBack('/settings');
  const list = useHold((s) => s.list);
  const load = useHold((s) => s.load);
  const before = useHold((s) => s.before);
  const more = useHold((s) => s.more);

  useEffect(() => {
    void loadHolds();
  }, []);

  return (
    <Screen bottom={0}>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="承認待ち"
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        {list.length === 0 ? (
          <Blank
            load={load}
            empty="承認待ちはありません"
            onRetry={() => void loadHolds()}
          />
        ) : (
          <view style={{ paddingTop: '12px' }}>
            <HoldCardsView ids={list.map((h) => h.id)} wide />
          </view>
        )}
        {before ? (
          <view className={styles.more}>
            <Button
              small
              variant="soft"
              label={more ? '読み込み中…' : 'もっと見る'}
              disabled={more}
              onTap={() => void moreHolds()}
            />
          </view>
        ) : null}
        <view className={styles.end} />
      </scroll-view>
    </Screen>
  );
}
