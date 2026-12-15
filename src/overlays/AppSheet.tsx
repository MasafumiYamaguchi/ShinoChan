import {
  SheetBackdrop,
  SheetContent,
  SheetHandle,
  SheetRoot,
  SheetView,
} from '@lynx-js/lynx-ui';
import { useState } from '@lynx-js/react';

import type { AppInfo } from '../door/client.js';
import { openApp, previousApp, removeApp } from '../state/apps.js';
import { Button } from '../ui/Button.js';
import styles from './AskSheet.module.css';
import { FIT, useFloatingSurface } from './floating.js';

// What to do with an app of the tool box: open it, go back to its version before, or take
// it away (asked again here, as that cannot be undone).
export function AppSheet({
  open,
  app,
  onClose,
}: {
  open: boolean;
  // Kept by the screen while the sheet goes down.
  app: AppInfo | null;
  onClose: () => void;
}) {
  const surface = useFloatingSurface();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);

  const close = () => {
    setAsking(false);
    setWhy(null);
    onClose();
  };
  const run = async (act: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    const failed = await act();
    setBusy(false);
    if (failed) setWhy(failed);
    else close();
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
            {asking ? 'この道具を消しますか？' : (app?.name ?? '')}
          </text>
          {/* The app's own line about itself: its words, quoted. */}
          {app?.summary && !asking ? (
            <text className={styles.quote} text-maxline="3">
              {`説明（道具の書いた文）: 「${app.summary}」`}
            </text>
          ) : null}
          <text className={styles.sub}>
            {asking
              ? '版も、道具に保存したものも、全部 PC から消えます。元には戻せません。'
              : app
                ? `版 ${app.version}${app.previous ? `（前の版 ${app.previous} もあります）` : ''}`
                : ''}
          </text>
          {why ? <text className={styles.error}>{why}</text> : null}
          <view className={styles.acts}>
            {asking ? (
              <>
                <Button label="やめる" variant="soft" grow onTap={close} />
                <view className={styles.gap} />
                <Button
                  label={busy ? '消しています' : '消す'}
                  grow
                  disabled={busy}
                  onTap={() =>
                    void run(async () =>
                      app && (await removeApp(app.id)) === 'failed'
                        ? 'いまは PC に届きません。もう一度押してください。'
                        : null,
                    )
                  }
                />
              </>
            ) : (
              <>
                <Button
                  label="消す"
                  variant="soft"
                  grow
                  onTap={() => {
                    setWhy(null);
                    setAsking(true);
                  }}
                />
                {app?.previous ? (
                  <>
                    <view className={styles.gap} />
                    <Button
                      label="前の版へ"
                      variant="soft"
                      grow
                      disabled={busy}
                      onTap={() =>
                        void run(async () =>
                          app && !(await previousApp(app.id))
                            ? '前の版に戻せませんでした。'
                            : null,
                        )
                      }
                    />
                  </>
                ) : null}
                <view className={styles.gap} />
                <Button
                  label="開く"
                  grow
                  onTap={() => {
                    if (app) void openApp(app.id, app.name);
                    close();
                  }}
                />
              </>
            )}
          </view>
        </SheetContent>
      </SheetView>
    </SheetRoot>
  );
}
