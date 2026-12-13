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
import { tellMe, useUi } from '../state/ui.js';
import { Row } from '../ui/Row.js';
import { FIT, useFloatingSurface } from './floating.js';
import styles from './OptionSheet.module.css';

const TOO_LONG = '長すぎて入りません（2,000 文字まで）';
const REFUSED: Record<PickRefusal, string> = {
  'too-big': TOO_LONG,
  'not-text': '文字のファイルだけ足せます',
  unreadable: 'ファイルを開けませんでした',
};

// A text file's words, into the message box.
export async function addFile() {
  const file = await pick.pickText((why) => tellMe(REFUSED[why]));
  if (file && !attach(file.name, file.text)) tellMe(TOO_LONG);
}

async function addPhoto() {
  const image = await pick.pickImage(() => tellMe('写真を開けませんでした'));
  if (image) showPhoto(image);
}

// What to add to the message: a picture for her to see, or a text file's words.
export function AddSheet() {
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
            label="写真を見せる"
            sub="1 枚だけ。中身を読むために Claude へ送り、PC には残しません"
            compact
            onTap={() => {
              close();
              void addPhoto();
            }}
          />
          <Row
            icon="file"
            label="ファイルの文字を入れる"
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
