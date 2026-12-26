import { memo, useEffect, useRef } from '@lynx-js/react';

import {
  answerHold,
  answerHolds,
  askable,
  groupHolds,
  type HoldEntry,
  useHold,
} from '../../state/hold.js';
import { Icon } from '../../ui/Icon.js';
import styles from './AppCard.module.css';

// 承認待ち: what she cannot do without her yes (docs/connection.md, 「承認待ち」). The PC's
// own title and lines for each one, and 承認 / やめる; the same kind together, with 「N 件を
// すべて承認」 / 「すべてやめる」. After an answer the PC's line stands in its place. Nothing
// else is written on it: what it says is the PC's.

// Over the message box one card comes in another's place: a second press meant for the one
// before must not answer it. As long as the trust screen's own wait.
const ARM_MS = 700;

const Button = ({
  label,
  working,
  primary,
  onTap,
}: {
  label: string;
  working: boolean;
  primary?: boolean;
  onTap: () => void;
}) => (
  <view
    className={primary ? styles.btnPrimary : styles.btn}
    accessibility-element
    accessibility-label={working ? `${label}、実行中` : label}
    accessibility-traits="button"
    bindtap={working ? undefined : onTap}
  >
    <text className={primary ? styles.btnPrimaryText : styles.btnText}>
      {working ? '実行中…' : label}
    </text>
  </view>
);

function Item({
  entry,
  first,
  over,
}: {
  entry: HoldEntry;
  first: boolean;
  over: boolean;
}) {
  const { phase, says } = entry;
  const done = phase === 'done' || phase === 'declined';
  const working = phase === 'working';
  const armed = useRef(!over);
  useEffect(() => {
    if (armed.current) return;
    const at = setTimeout(() => {
      armed.current = true;
    }, ARM_MS);
    return () => clearTimeout(at);
  }, []);
  const answer = (say: 'yes' | 'no') => {
    if (armed.current) void answerHold(entry.id, say);
  };
  const lines = (
    <view className={styles.lines}>
      {entry.lines.map((l, i) => (
        // The PC's lines, in its order (two can be the same words).
        <text key={i} className={styles.lineText}>
          {l}
        </text>
      ))}
    </view>
  );
  return (
    <view className={first ? styles.blockFirst : styles.block}>
      <view className={styles.head}>
        <Icon name={done ? 'check' : 'shield'} size="sm" color="accent" />
        <view className={styles.words}>
          <text className={styles.title}>{entry.title}</text>
          {done ? null : over ? (
            // The buttons stay in sight below long ones.
            <scroll-view
              scroll-orientation="vertical"
              className={styles.linesOver}
            >
              {lines}
            </scroll-view>
          ) : (
            lines
          )}
          {says ? <text className={styles.sub}>{says}</text> : null}
        </view>
      </view>
      {askable(entry) || working ? (
        <view className={styles.acts}>
          <Button
            primary
            label="承認"
            working={working}
            onTap={() => answer('yes')}
          />
          {working ? null : (
            <view className={styles.half}>
              <Button
                label="やめる"
                working={false}
                onTap={() => answer('no')}
              />
            </view>
          )}
        </view>
      ) : null}
    </view>
  );
}

// A kind's: one card. The group's buttons are there when two or more can be answered.
const Group = memo(function Group({
  ids,
  wide,
  over,
}: {
  ids: string[];
  wide: boolean;
  over: boolean;
}) {
  const entries = useHold((s) => s.entries);
  const shown = ids
    .map((id) => entries[id])
    .filter((e): e is HoldEntry => !!e)
    // An old one nobody can answer any more, and nothing was said of it, is not shown.
    .filter((e) => e.phase !== 'ready' || askable(e) || e.says);
  if (!shown.length) return null;
  const open = shown.filter((e) => askable(e));
  const some = shown.some((e) => e.phase === 'working');
  // Two or more that can be answered, and none being answered now.
  const all = open.length >= 2 && !some;
  const ids2 = open.map((e) => e.id);
  return (
    <view
      className={over ? styles.rowOver : wide ? styles.rowWide : styles.row}
    >
      <view className={styles.card}>
        {all ? (
          <view className={styles.acts}>
            <Button
              primary
              label={`${open.length} 件をすべて承認`}
              working={false}
              onTap={() => void answerHolds(ids2, 'yes')}
            />
            <view className={styles.half}>
              <Button
                label="すべてやめる"
                working={false}
                onTap={() => void answerHolds(ids2, 'no')}
              />
            </view>
          </view>
        ) : null}
        {shown.map((e, i) => (
          <Item key={e.id} entry={e} first={i === 0 && !all} over={over} />
        ))}
      </view>
    </view>
  );
});

// Under a reply (or a notice): its holds, one card for each kind. In the list (wide) and
// over the message box of her room (over), the same.
export const HoldCardsView = memo(function HoldCardsView({
  ids,
  wide = false,
  over = false,
}: {
  ids: string[];
  wide?: boolean;
  over?: boolean;
}) {
  const entries = useHold((s) => s.entries);
  return (
    <view className={styles.stack}>
      {groupHolds(ids, entries).map((g) => (
        <Group
          key={`${g.kind}-${g.ids[0]}`}
          ids={g.ids}
          wide={wide}
          over={over}
        />
      ))}
    </view>
  );
});
