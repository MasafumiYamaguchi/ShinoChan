import {
  SheetBackdrop,
  SheetContent,
  SheetHandle,
  SheetRoot,
  SheetView,
} from '@lynx-js/lynx-ui';

import { useEffect } from '@lynx-js/react';

import { type PickRefusal, pick } from '../native/pick.js';
import { attach, showPhoto } from '../state/chat.js';
import { useSheetScreen } from '../state/insets.js';
import { tellMe, useUi } from '../state/ui.js';
import { Row } from '../ui/Row.js';
import { FIT, useFloatingSurface } from './floating.js';
import styles from './OptionSheet.module.css';

const TOO_LONG = '文字数の上限（2,000 文字）を超えています';
const REFUSED: Record<PickRefusal, string> = {
  'too-big': 'ファイルサイズの上限（64 KiB）を超えています',
  'not-text': 'テキストファイルではありません（UTF-8 のみ）',
  unreadable: 'ファイルを読み込めません',
};

// A text file's words, into the message box.
export async function addFile() {
  const file = await pick.pickText((why) => tellMe(REFUSED[why]));
  if (file && !attach(file.name, file.text)) tellMe(TOO_LONG);
}

async function addPhoto() {
  const image = await pick.pickImage(() => tellMe('画像を読み込めません'));
  if (image) showPhoto(image);
}

// What to add to the message: a picture for her to see, or a text file's words.
export function AddSheet() {
  const screen = useSheetScreen();
  const open = useUi((s) => s.sheet === 'add');
  const setSheet = useUi((s) => s.setSheet);
  const surface = useFloatingSurface();
  const close = () => setSheet(null);
  // It goes with the screen it belongs to.
  useEffect(
    () => () => {
      if (useUi.getState().sheet === 'add') useUi.getState().setSheet(null);
    },
    [],
  );
  return (
    <SheetRoot
      {...screen}
      snapPoints={FIT}
      initialSnap={0}
      show={open}
      onShowChange={(show) => {
        if (!show) close();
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
          <Row
            icon="image"
            label="写真を添付"
            compact
            onTap={() => {
              close();
              void addPhoto();
            }}
          />
          <Row
            icon="file"
            label="テキストファイルを挿入"
            compact
            divider
            onTap={() => {
              close();
              void addFile();
            }}
          />
        </SheetContent>
      </SheetView>
    </SheetRoot>
  );
}
