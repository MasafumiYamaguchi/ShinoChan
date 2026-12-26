import {
  SheetBackdrop,
  SheetContent,
  SheetRoot,
  SheetView,
} from '@lynx-js/lynx-ui';
import { useEffect } from '@lynx-js/react';
import { useLocation, useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { hostProps } from '../native/host.js';
import { roomHost } from '../native/room.js';
import { loadDays, useBook } from '../state/book.js';
import { useInsets, useSheetScreen } from '../state/insets.js';
import { useLink } from '../state/link.js';
import { useUi } from '../state/ui.js';
import { dayLabel, isHere } from '../state/words.js';
import { useTheme } from '../theme/store.js';
import { Avatar } from '../ui/Avatar.js';
import { Blank } from '../ui/Blank.js';
import { Icon } from '../ui/Icon.js';
import type { IconName } from '../ui/icons.js';
import styles from './Drawer.module.css';

const FIT = ['fit'];

// Left drawer: search, her, what she remembers, the days there were conversations, and
// the settings. There is one conversation, so there is no "new" one and no titles: the
// past goes by its days. Without a link there is only her and the settings.
export function Drawer() {
  const screen = useSheetScreen();
  // The desktop host cannot open them.
  const hosted = hostProps()?.pairs === true;
  const open = useUi((s) => s.drawer);
  const setOpen = useUi((s) => s.setDrawer);
  const status = useLink((s) => s.status);
  const presence = useLink((s) => s.presence);
  // The PC has mini-apps (and her memory is on).
  const hasApps = useLink((s) => s.apps !== null);
  // The PC offers her room's screen.
  const hasRoom = useLink((s) => s.room !== null);
  const theme = useTheme((s) => s.theme);
  const insets = useInsets();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const linked = status === 'linked';

  useEffect(() => {
    if (open && linked) void loadDays();
  }, [open, linked]);

  const go = (path: string) => {
    setOpen(false);
    if (path !== pathname) nav(path);
  };

  return (
    <SheetRoot
      {...screen}
      side="left"
      snapPoints={FIT}
      initialSnap={0}
      show={open}
      onShowChange={setOpen}
    >
      <SheetView className={styles.viewport}>
        <SheetBackdrop className={styles.scrim} clickToClose={true} />
        <SheetContent className={styles.drawer} innerClassName={styles.inner}>
          <view
            {...probe('drawer')}
            className={styles.body}
            style={{
              paddingTop: `${insets.top + 4}px`,
              paddingBottom: `${insets.bottom + 22}px`,
            }}
          >
            {linked ? (
              <view className={styles.head}>
                <view
                  {...probe('drawer.search')}
                  className={styles.search}
                  accessibility-element
                  accessibility-label="会話を検索"
                  accessibility-traits="button"
                  bindtap={() => go('/search')}
                >
                  <Icon name="search" size="sm" color="ink-muted" />
                  <text className={styles.searchText}>会話を検索</text>
                </view>
              </view>
            ) : null}

            <scroll-view scroll-orientation="vertical" className={styles.list}>
              <view
                {...probe('drawer.row0')}
                className={`${styles.row} ${pathname === '/' ? styles.active : ''}`}
                accessibility-element
                accessibility-label="しのと話す"
                bindtap={() => go('/')}
              >
                <Avatar
                  size={28}
                  mark={isHere({ status, presence }) ? 'here' : 'away'}
                />
                <text className={`${styles.rowText} ${styles.bold}`}>しの</text>
              </view>
              {linked ? (
                <NavRow
                  icon="tasks"
                  label="しのの用事"
                  onTap={() => go('/self')}
                />
              ) : null}
              {linked && hasRoom ? (
                <NavRow
                  icon="monitor"
                  label="しのの部屋"
                  onTap={() => {
                    setOpen(false);
                    roomHost.open(theme);
                  }}
                />
              ) : null}
              {linked ? (
                <NavRow
                  icon="bookmark"
                  label="覚えていること"
                  onTap={() => go('/companion')}
                />
              ) : null}
              {linked && hasApps && !hosted ? (
                <NavRow
                  icon="sparkle"
                  label="道具箱"
                  onTap={() => go('/apps')}
                />
              ) : null}
              {linked ? <Days go={go} /> : null}
            </scroll-view>

            <view {...probe('drawer.foot')} className={styles.foot}>
              <view
                className={`${styles.row} ${styles.footRow}`}
                accessibility-element
                accessibility-label="設定"
                bindtap={() => go('/settings')}
              >
                <Icon name="sliders" size="md" color="ink-muted" />
                <text className={styles.rowText}>設定</text>
              </view>
            </view>
          </view>
        </SheetContent>
      </SheetView>
    </SheetRoot>
  );
}

function Days({ go }: { go: (path: string) => void }) {
  const days = useBook((s) => s.days);
  const load = useBook((s) => s.daysLoad);
  return (
    <>
      <text {...probe('drawer.sec0')} className={styles.sec}>
        これまでの会話
      </text>
      {days.length === 0 ? (
        <Blank
          load={load}
          empty="まだ会話がありません"
          onRetry={() => void loadDays()}
        />
      ) : null}
      {days.map(({ day, first }) => (
        <view
          key={day}
          className={styles.day}
          accessibility-element
          accessibility-label={`${dayLabel(day)}の会話`}
          bindtap={() => go(`/history/${day}`)}
        >
          <text className={styles.dayName}>{dayLabel(day)}</text>
          {first ? (
            <text className={styles.first} text-maxline="1">
              {first}
            </text>
          ) : null}
        </view>
      ))}
    </>
  );
}

function NavRow({
  icon,
  label,
  onTap,
}: {
  icon: IconName;
  label: string;
  onTap: () => void;
}) {
  return (
    <view
      className={styles.row}
      accessibility-element
      accessibility-label={label}
      bindtap={onTap}
    >
      <Icon name={icon} size="md" color="ink-muted" />
      <text className={styles.rowText}>{label}</text>
    </view>
  );
}
