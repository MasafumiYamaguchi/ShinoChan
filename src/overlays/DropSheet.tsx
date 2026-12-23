import {
  SheetBackdrop,
  SheetContent,
  SheetHandle,
  SheetRoot,
  SheetView,
} from '@lynx-js/lynx-ui';

import { useSheetScreen } from '../state/insets.js';
import { Button } from '../ui/Button.js';
import styles from './AskSheet.module.css';
import { FIT, useFloatingSurface } from './floating.js';

// 削除 of an errand, asked once.
export function DropSheet({
  open,
  title,
  onDrop,
  onClose,
}: {
  open: boolean;
  title: string;
  onDrop: () => void;
  onClose: () => void;
}) {
  const screen = useSheetScreen();
  const surface = useFloatingSurface();
  return (
    <SheetRoot
      {...screen}
      snapPoints={FIT}
      initialSnap={0}
      show={open}
      onShowChange={(show) => {
        if (!show) onClose();
      }}
    >
      <SheetView className={styles.viewport}>
        <SheetBackdrop className={styles.scrim} clickToClose={true} />
        <SheetContent
          className={styles.sheet}
          innerClassName={styles.inner}
          surface={surface}
        >
          <SheetHandle className={styles.handle} />
          <text className={`t-headline ${styles.title}`}>
            この用事を削除しますか？
          </text>
          <text className={styles.quote} text-maxline="3">
            {`「${title}」`}
          </text>
          <view className={styles.acts}>
            <Button label="キャンセル" variant="soft" grow onTap={onClose} />
            <view className={styles.gap} />
            <Button label="削除" grow onTap={onDrop} />
          </view>
        </SheetContent>
      </SheetView>
    </SheetRoot>
  );
}
