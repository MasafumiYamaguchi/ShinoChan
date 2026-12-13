import {
  SheetBackdrop,
  SheetContent,
  SheetHandle,
  SheetRoot,
  SheetView,
} from '@lynx-js/lynx-ui';
import { useState } from '@lynx-js/react';

import { clip } from '../native/clip.js';
import { type ForgetAnswer, forget } from '../state/book.js';
import { Button } from '../ui/Button.js';
import styles from './AskSheet.module.css';
import { FIT, useFloatingSurface } from './floating.js';

// The line that was pressed.
export type ToForget = { id: string; text: string };

const WHY: Record<Exclude<ForgetAnswer, 'done'>, string> = {
  busy: '返事の途中です。終わってから、もう一度押してください。',
  sleeping: 'おやすみ中は忘れられません。起きてから、もう一度押してください。',
  starting: 'PC が支度中です。少し待って、もう一度押してください。',
  unknown: 'もう消えています。',
  none: 'PC の側で、記憶が使えません。',
  lost: 'PC から返事がありません。消えたかどうかは、一覧で確かめてください。',
};

// What to do with a line of the history: copy it, or have her forget it. Asked here, as it
// cannot be undone.
export function ForgetSheet({
  open,
  asked,
  onClose,
}: {
  open: boolean;
  // Kept by the screen while the sheet goes down.
  asked: ToForget | null;
  onClose: () => void;
}) {
  const surface = useFloatingSurface();
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);

  const close = () => {
    setWhy(null);
    onClose();
  };
  const go = async () => {
    if (!asked || busy) return;
    setBusy(true);
    setWhy(null);
    const answer = await forget(asked.id);
    setBusy(false);
    if (answer === 'done') close();
    else setWhy(WHY[answer]);
  };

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
          <text className={`t-headline ${styles.title}`}>
            これを忘れさせますか？
          </text>
          <text className={styles.quote} text-maxline="3">
            {asked ? `「${asked.text}」` : ''}
          </text>
          <text className={styles.sub}>
            この言葉と、その相手の言葉が、しのの記憶から消えます。元には戻せません。この日の会話から覚えたことは、夜に作り直します。
          </text>
          {why ? <text className={styles.error}>{why}</text> : null}
          <view className={styles.acts}>
            {clip.available ? (
              <>
                <Button
                  label="写す"
                  icon="copy"
                  variant="soft"
                  grow
                  onTap={() => {
                    if (asked) void clip.copy(asked.text);
                    close();
                  }}
                />
                <view className={styles.gap} />
              </>
            ) : null}
            <Button label="やめる" variant="soft" grow onTap={close} />
            <view className={styles.gap} />
            <Button
              label={busy ? '消しています' : '忘れる'}
              grow
              disabled={busy}
              onTap={go}
            />
          </view>
        </SheetContent>
      </SheetView>
    </SheetRoot>
  );
}
