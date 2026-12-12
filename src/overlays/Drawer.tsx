import {
  SheetBackdrop,
  SheetContent,
  SheetRoot,
  SheetView,
} from '@lynx-js/lynx-ui';
import { useLocation, useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { resetChat } from '../state/chat.js';
import { useUi } from '../state/ui.js';
import { Avatar } from '../ui/Avatar.js';
import { Icon } from '../ui/Icon.js';
import { IconButton } from '../ui/IconButton.js';
import type { IconName } from '../ui/icons.js';
import styles from './Drawer.module.css';

const FIT = ['fit'];

// MOCK until the PC gives the history.
const HISTORY: { section: string; titles: string[] }[] = [
  { section: '今日', titles: ['寒かった帰り道', '明日のプレゼンの準備'] },
  { section: '昨日', titles: ['カレーの隠し味', '寝る前のしりとり'] },
  { section: '12月', titles: ['年末どこ行く？'] },
];

// Left drawer: search, her, what she remembers, history by date, and me (settings).
export function Drawer() {
  const open = useUi((s) => s.drawer);
  const setOpen = useUi((s) => s.setDrawer);
  const nav = useNavigate();
  const { pathname } = useLocation();

  const go = (path: string) => {
    setOpen(false);
    nav(path);
  };

  return (
    <SheetRoot
      side="left"
      snapPoints={FIT}
      initialSnap={0}
      show={open}
      onShowChange={setOpen}
    >
      <SheetView className={styles.viewport}>
        <SheetBackdrop className={styles.scrim} clickToClose={true} />
        <SheetContent className={styles.drawer} innerClassName={styles.inner}>
          <view {...probe('drawer')} className={styles.body}>
            <view className={styles.head}>
              <view {...probe('drawer.search')} className={styles.search}>
                <Icon name="search" size="sm" color="ink-muted" />
                <text className={styles.searchText}>会話をさがす</text>
              </view>
              <IconButton
                icon="edit"
                label="新しい会話"
                onTap={() => {
                  resetChat();
                  go('/');
                }}
              />
            </view>

            <scroll-view scroll-orientation="vertical" className={styles.list}>
              <view
                {...probe('drawer.row0')}
                className={`${styles.row} ${pathname === '/' ? styles.active : ''}`}
                accessibility-element
                accessibility-label="しの"
                bindtap={() => go('/')}
              >
                <Avatar size={28} mark="here" />
                <text className={`${styles.rowText} ${styles.bold}`}>しの</text>
              </view>
              <NavRow
                icon="bookmark"
                label="覚えていること"
                onTap={() => go('/companion')}
              />
              <NavRow
                icon="sparkle"
                label="話題をさがす"
                onTap={() => go('/')}
              />

              {HISTORY.map((h, i) => (
                <view key={h.section} className={styles.section}>
                  <text
                    {...probe(i === 0 ? 'drawer.sec0' : undefined)}
                    className={styles.sec}
                  >
                    {h.section}
                  </text>
                  {h.titles.map((title) => (
                    <view
                      key={title}
                      className={styles.row}
                      accessibility-element
                      accessibility-label={title}
                      bindtap={() => go('/')}
                    >
                      <text
                        className={`${styles.rowText} ${styles.flush}`}
                        text-maxline="1"
                      >
                        {title}
                      </text>
                    </view>
                  ))}
                </view>
              ))}
            </scroll-view>

            <view {...probe('drawer.foot')} className={styles.foot}>
              <view
                className={`${styles.row} ${styles.footRow}`}
                accessibility-element
                accessibility-label="設定"
                bindtap={() => go('/settings')}
              >
                <Avatar size={28} me="あ" />
                <text className={styles.rowText}>あなた</text>
                <view className={styles.sp} />
                <Icon name="sliders" size="sm" color="ink-muted" />
              </view>
            </view>
          </view>
        </SheetContent>
      </SheetView>
    </SheetRoot>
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
