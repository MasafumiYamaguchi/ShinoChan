import {
  SheetBackdrop,
  SheetContent,
  SheetHandle,
  SheetRoot,
  SheetView,
} from '@lynx-js/lynx-ui';
import { useNavigate } from 'react-router';

import { probe } from '../dev/probe.js';
import { useSettings } from '../state/settings.js';
import { useUi } from '../state/ui.js';
import { Icon } from '../ui/Icon.js';
import type { IconName } from '../ui/icons.js';
import { Row } from '../ui/Row.js';
import { Switch } from '../ui/Switch.js';
import styles from './AttachSheet.module.css';
import { FIT, useFloatingSurface } from './floating.js';

// The "+" sheet: camera / photos / files, think-before-answering, voice, remember this.
export function AttachSheet() {
  const open = useUi((s) => s.sheet);
  const setOpen = useUi((s) => s.setSheet);
  const thinking = useSettings((s) => s.thinking);
  const setSettings = useSettings((s) => s.set);
  const nav = useNavigate();
  const surface = useFloatingSurface();

  return (
    <SheetRoot
      snapPoints={FIT}
      initialSnap={0}
      show={open}
      onShowChange={setOpen}
    >
      <SheetView className={styles.viewport}>
        <SheetBackdrop className={styles.scrim} clickToClose={true} />
        <SheetContent
          className={styles.sheet}
          innerClassName={styles.inner}
          surface={surface}
        >
          <view {...probe('sheet')} className={styles.body}>
            <SheetHandle className={styles.handle} />
            <view {...probe('sheet.tiles')} className={styles.tiles}>
              <BigTile icon="camera" label="カメラ" probeName="sheet.tile0" />
              <view className={styles.tileGap} />
              <BigTile icon="image" label="写真" />
              <view className={styles.tileGap} />
              <BigTile icon="file" label="ファイル" />
            </view>
            <Row
              icon="sparkle"
              tone="ink"
              label="考えてから答える"
              probeName="sheet.srow0"
              sub="少し時間をかけて丁寧に"
              dividerInset={52}
              compact
              trailing={
                <Switch
                  label="考えてから答える"
                  probeName="sheet.switch0"
                  checked={thinking}
                  onChange={(on) => setSettings({ thinking: on })}
                />
              }
            />
            <Row
              icon="wave"
              tone="slate"
              label="声で話す"
              sub="音声モードに切り替える"
              chevron
              divider
              dividerInset={52}
              compact
              onTap={() => {
                setOpen(false);
                nav('/voice');
              }}
            />
            <Row
              icon="bookmark"
              tone="blush"
              label="覚えておいて"
              sub="この会話を記憶に残す"
              chevron
              divider
              dividerInset={52}
              compact
              onTap={() => setOpen(false)}
            />
          </view>
        </SheetContent>
      </SheetView>
    </SheetRoot>
  );
}

function BigTile({
  icon,
  label,
  probeName,
}: {
  icon: IconName;
  label: string;
  probeName?: string;
}) {
  return (
    <view
      {...probe(probeName)}
      className={styles.tile}
      accessibility-element
      accessibility-label={label}
    >
      <Icon name={icon} />
      <text className={styles.tileLabel}>{label}</text>
    </view>
  );
}
