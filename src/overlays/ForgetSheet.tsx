import {
  SheetBackdrop,
  SheetContent,
  SheetHandle,
  SheetRoot,
  SheetView,
} from '@lynx-js/lynx-ui';
import { useRef, useState } from '@lynx-js/react';

import { clip } from '../native/clip.js';
import { type ForgetAnswer, forget } from '../state/book.js';
import { useSheetScreen } from '../state/insets.js';
import { lostWords } from '../state/words.js';
import { Button } from '../ui/Button.js';
import styles from './AskSheet.module.css';
import { FIT, useFloatingSurface } from './floating.js';

// What was pressed: a line of the history, or one of the things she keeps.
export type Pressed = {
  kind: 'line' | 'memory' | 'notice';
  id: string;
  text: string;
};

const WHY: Record<Exclude<ForgetAnswer, 'done' | 'lost'>, string> = {
  busy: '応答の生成中は削除できません（HTTP 409 busy）',
  sleeping: '夜間の記憶整理中は削除できません（HTTP 423 sleeping）',
  starting: 'PC が起動処理中です（HTTP 503 starting）',
  unsure: '削除しました。PC 側の削除確認は未完了です（done: false）',
  unknown: '削除済みです（HTTP 404 unknown）',
  none: 'PC 側で記憶機能が無効です（HTTP 404）',
};

const WHAT = {
  line: {
    title: 'この発言を記憶から削除しますか？',
    sub: 'この言葉と、その相手の言葉が、しのの記憶から消えます。元には戻せません。同じ回の会話から覚えたことも一度全部消え、次の夜に、残りの会話から作り直します。',
  },
  notice: {
    title: 'このお知らせを削除しますか？',
    sub: 'PC に置いてあるお知らせから、この 1 件が消えます。元には戻せません。',
  },
  memory: {
    title: 'この記憶を削除しますか？',
    sub: 'しのの覚え書きから、この 1 件だけが消えます。元には戻せません。元になった会話は残ります。言い方を変えて、また覚えることがあります。',
  },
};

// What to do with it: copy it, or have her forget it. Asked here, as it cannot be undone.
export function ForgetSheet({
  open,
  asked,
  onClose,
}: {
  open: boolean;
  // Kept by the screen while the sheet goes down.
  asked: Pressed | null;
  onClose: () => void;
}) {
  const screen = useSheetScreen();
  const surface = useFloatingSurface();
  // How it went with the one it is about: a late answer is not the next one's.
  const [went, setWent] = useState<{
    id: string;
    answer: ForgetAnswer | null;
  } | null>(null);
  const now = useRef(asked);
  now.current = open ? asked : null;
  const mine = went && went.id === asked?.id ? went : null;
  const busy = mine?.answer === null;
  const why =
    mine?.answer === 'none' && asked?.kind === 'notice'
      ? 'PC がお知らせの削除に未対応です（HTTP 400）'
      : mine?.answer === 'lost'
        ? `${lostWords()}。削除されたかは不明です`
        : mine?.answer && mine.answer !== 'done'
          ? WHY[mine.answer]
          : null;
  // Pressing again would change nothing.
  const over = mine?.answer === 'unsure' || mine?.answer === 'unknown';
  const what = WHAT[asked?.kind ?? 'line'];

  const close = () => {
    setWent(null);
    onClose();
  };
  const go = async () => {
    if (!asked || busy || over) return;
    const { id, kind } = asked;
    setWent({ id, answer: null });
    const answer = await forget(
      kind === 'line'
        ? { line: id }
        : kind === 'notice'
          ? { notice: id }
          : { memory: id },
    );
    if (now.current?.id !== id) return;
    if (answer === 'done') close();
    else setWent({ id, answer });
  };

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
          <text className={`t-headline ${styles.title}`}>{what.title}</text>
          <text className={styles.quote} text-maxline="3">
            {asked ? `「${asked.text}」` : ''}
          </text>
          <text className={styles.sub}>{what.sub}</text>
          {why ? <text className={styles.error}>{why}</text> : null}
          <view className={styles.acts}>
            {clip.available ? (
              <>
                <Button
                  label="コピー"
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
            <Button
              label={over ? '閉じる' : 'キャンセル'}
              variant="soft"
              grow
              onTap={close}
            />
            <view className={styles.gap} />
            <Button
              label={busy ? '削除中…' : '削除'}
              grow
              disabled={busy || over}
              onTap={go}
            />
          </view>
        </SheetContent>
      </SheetView>
    </SheetRoot>
  );
}
