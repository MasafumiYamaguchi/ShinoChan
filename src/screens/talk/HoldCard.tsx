import { memo } from '@lynx-js/react';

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

function Item({ entry, first }: { entry: HoldEntry; first: boolean }) {
  const { phase, says } = entry;
  const done = phase === 'done' || phase === 'declined';
  const working = phase === 'working';
  return (
    <view className={first ? styles.blockFirst : styles.block}>
      <view className={styles.head}>
        <Icon name={done ? 'check' : 'shield'} size="sm" color="accent" />
        <view className={styles.words}>
          <text className={styles.title}>{entry.title}</text>
          {done ? null : (
            <view className={styles.lines}>
              {entry.lines.map((l, i) => (
                // The PC's lines, in its order (two can be the same words).
                <text key={i} className={styles.lineText}>
                  {l}
                </text>
              ))}
            </view>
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
            onTap={() => void answerHold(entry.id, 'yes')}
          />
          {working ? null : (
            <view className={styles.next} style={{ flex: 1 }}>
              <Button
                label="やめる"
                working={false}
                onTap={() => void answerHold(entry.id, 'no')}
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
}: {
  ids: string[];
  wide: boolean;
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
    <view className={wide ? styles.rowWide : styles.row}>
      <view className={styles.card}>
        {all ? (
          <view className={styles.acts}>
            <Button
              primary
              label={`${open.length} 件をすべて承認`}
              working={false}
              onTap={() => void answerHolds(ids2, 'yes')}
            />
            <view className={styles.next} style={{ flex: 1 }}>
              <Button
                label="すべてやめる"
                working={false}
                onTap={() => void answerHolds(ids2, 'no')}
              />
            </view>
          </view>
        ) : null}
        {shown.map((e, i) => (
          <Item key={e.id} entry={e} first={i === 0 && !all} />
        ))}
      </view>
    </view>
  );
});

// Under a reply (or a notice): its holds, one card for each kind. In the list (wide), the
// same.
export const HoldCardsView = memo(function HoldCardsView({
  ids,
  wide = false,
}: {
  ids: string[];
  wide?: boolean;
}) {
  const entries = useHold((s) => s.entries);
  return (
    <>
      {groupHolds(ids, entries).map((g) => (
        <Group key={`${g.kind}-${g.ids[0]}`} ids={g.ids} wide={wide} />
      ))}
    </>
  );
});
