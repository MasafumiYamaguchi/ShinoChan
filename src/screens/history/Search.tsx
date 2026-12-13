import { useEffect, useRef, useState } from '@lynx-js/react';
import type { NodesRef } from '@lynx-js/types';
import { useNavigate } from 'react-router';

import { search, useBook } from '../../state/book.js';
import { dateLabel, dayOf } from '../../state/words.js';
import { Blank } from '../../ui/Blank.js';
import { Icon } from '../../ui/Icon.js';
import { IconButton } from '../../ui/IconButton.js';
import { Group, Row } from '../../ui/Row.js';
import { Screen } from '../../ui/Screen.js';
import { TopBar } from '../../ui/TopBar.js';
import { useBack } from '../../ui/useBack.js';
import { writeInputSoon } from '../../ui/writeInput.js';
import styles from './History.module.css';

// The contract's limit.
const WORDS_MAX = 100;

// Finds what was said by a few of its letters.
export function Search() {
  const back = useBack('/');
  const nav = useNavigate();
  const sought = useBook((s) => s.sought);
  const found = useBook((s) => s.found);
  const load = useBook((s) => s.foundLoad);
  const [words, setWords] = useState(sought);
  const input = useRef<NodesRef>(null);
  // Back from a day, the words are still there.
  useEffect(() => writeInputSoon(input, useBook.getState().sought), []);

  return (
    <Screen bottom={0}>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="会話をさがす"
      />
      <view className={styles.search}>
        <Icon name="search" size="sm" color="ink-muted" />
        <input
          ref={input}
          className={styles.words}
          placeholder="話した言葉"
          maxlength={WORDS_MAX}
          confirm-type="search"
          accessibility-label="さがす言葉"
          bindinput={(e) => setWords(e.detail.value)}
          bindconfirm={() => void search(words)}
        />
        <IconButton
          icon="chevron-right"
          label="さがす"
          size="sm"
          variant={words.trim() ? 'ink' : 'off'}
          onTap={() => void search(words)}
        />
      </view>
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        {found.length === 0 ? (
          <Blank
            load={load}
            empty="見つかりませんでした"
            onRetry={() => void search(words)}
          />
        ) : (
          <Group>
            {found.map((l, i) => (
              <Row
                key={l.id}
                label={l.text}
                lines={2}
                sub={`${l.from === 'me' ? 'あなた' : 'しの'}・${dateLabel(l.at)}`}
                divider={i > 0}
                dividerInset={16}
                chevron
                onTap={() => nav(`/history/${dayOf(l.at)}`)}
              />
            ))}
          </Group>
        )}
      </scroll-view>
    </Screen>
  );
}
