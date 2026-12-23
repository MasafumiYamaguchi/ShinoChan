import { useEffect } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { useLink } from '../state/link.js';
import {
  loadThreads,
  NO_SELF,
  pausedLine,
  rowSub,
  SECTIONS,
  sectionOf,
  setSelfEnabled,
  useSelf,
} from '../state/self.js';
import { Blank } from '../ui/Blank.js';
import { IconButton } from '../ui/IconButton.js';
import { Group, GroupLabel, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { Switch } from '../ui/Switch.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Apps.module.css';

// Her errands (docs/connection.md, 「用事」): the switch, then what she is on, what comes,
// what is stopped and what is finished. Read again while she is on one.
const REFRESH_MS = 5_000;

export function Self() {
  const back = useBack('/');
  const nav = useNavigate();
  const self = useSelf((s) => s.self);
  const list = useSelf((s) => s.list);
  const load = useSelf((s) => s.load);
  const switchSays = useSelf((s) => s.switchSays);
  const doing = useLink((s) => s.doing);
  const live = doing !== null || list.some((t) => t.doing);

  useEffect(() => {
    void loadThreads();
  }, [doing?.id]);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void loadThreads(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [live]);

  const shown = list.filter((t) => sectionOf(t) !== null);
  const sub = self ? (switchSays ?? pausedLine(self)) : null;
  return (
    <Screen bottom={0}>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="しのの用事"
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        {load === 'none' ? (
          <Blank
            load="ready"
            empty={NO_SELF}
            onRetry={() => void loadThreads()}
          />
        ) : (
          <>
            {self ? (
              <Group>
                <Row
                  label="自分から動く"
                  {...(sub ? { sub } : {})}
                  trailing={
                    <Switch
                      checked={self.enabled}
                      label="自分から動く"
                      onChange={(on) => void setSelfEnabled(on)}
                    />
                  }
                />
              </Group>
            ) : null}
            {SECTIONS.map(([section, label]) => {
              const rows = shown.filter((t) => sectionOf(t) === section);
              return rows.length === 0 ? null : (
                <view key={section} className={styles.section}>
                  <GroupLabel label={label} />
                  <Group>
                    {rows.map((t, i) => (
                      <Row
                        key={t.id}
                        label={t.title}
                        lines={1}
                        sub={rowSub(
                          t,
                          doing?.id === t.id ? doing.since : t.updatedAt,
                        )}
                        subLines={1}
                        unread={t.unread}
                        chevron
                        divider={i > 0}
                        onTap={() => nav(`/self/${t.id}`)}
                      />
                    ))}
                  </Group>
                </view>
              );
            })}
            {shown.length === 0 ? (
              <Blank
                load={load}
                empty="用事はありません"
                onRetry={() => void loadThreads()}
              />
            ) : null}
          </>
        )}
        <view className={styles.end} />
      </scroll-view>
    </Screen>
  );
}
