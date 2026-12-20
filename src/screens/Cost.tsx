import { useEffect } from '@lynx-js/react';

import type { CostBar, CostKind, CostSide } from '../door/client.js';
import { loadUsage, useBook } from '../state/book.js';
import {
  loadCost,
  loadSearches,
  pressCost,
  SCREEN,
  useCost,
} from '../state/cost.js';
import { useLink } from '../state/link.js';
import {
  costAmount,
  costKindWords,
  dateLabel,
  dayShort,
  dollars,
  yen,
} from '../state/words.js';
import { Blank } from '../ui/Blank.js';
import { Button } from '../ui/Button.js';
import { IconButton } from '../ui/IconButton.js';
import { Group, GroupLabel, Row } from '../ui/Row.js';
import { Screen } from '../ui/Screen.js';
import { TopBar } from '../ui/TopBar.js';
import { useBack } from '../ui/useBack.js';
import styles from './Cost.module.css';
import { cost } from './Settings.js';

// What the day and the month have cost (docs/connection.md, 「費用と暴走止め」): the dollars
// (Claude's credit) and the yen (the app's own budget) as two blocks, never added. A PC
// without these numbers (404) gives the month's two lines of GET /v1/usage as before.
export function Cost() {
  const back = useBack('/settings');
  const status = useLink((s) => s.status);
  const load = useCost((s) => s.load);
  const detail = useCost((s) => s.detail);

  useEffect(() => {
    if (status === 'linked') {
      void loadCost();
      void loadSearches();
    }
  }, [status]);
  useEffect(() => {
    if (load === 'none') void loadUsage();
  }, [load]);

  return (
    <Screen bottom={0}>
      <TopBar
        left={<IconButton icon="chevron-left" label="戻る" onTap={back} />}
        title="費用"
      />
      <scroll-view scroll-orientation="vertical" className={styles.scroll}>
        {load === 'none' ? (
          <Simple />
        ) : detail ? (
          <Detail />
        ) : (
          <Blank load={load} empty="" onRetry={() => void loadCost()} />
        )}
        <view className={styles.end} />
      </scroll-view>
    </Screen>
  );
}

// The old PC's: the month's two lines.
function Simple() {
  const usage = useBook((b) => b.usage);
  const load = useBook((b) => b.usageLoad);
  return (
    <>
      <GroupLabel label="今月" />
      <Group>
        <Row label="会話と声" value={cost(load, usage?.app, yen)} />
        <Row
          label="考えごとなど"
          value={cost(load, usage?.credit, dollars)}
          divider
          dividerInset={16}
        />
      </Group>
    </>
  );
}

function Detail() {
  const detail = useCost((s) => s.detail);
  if (!detail) return null;
  const { usd, yen: jpy, runaway } = detail;
  return (
    <>
      <Block title="ドル" side={usd} money={dollars} today={detail.day} />
      <Block title="円" side={jpy} money={yen} today={detail.day} />

      <GroupLabel label="見張りと時刻の頼み" />
      <Group>
        {usd.byName.length === 0 ? (
          <Row label="ありません" />
        ) : (
          usd.byName.map((n, i) => (
            <Row
              key={`${n.kind}-${n.name ?? i}-${i}`}
              label={n.name ?? '名前を開けませんでした'}
              sub={`${costKindWords(n.kind, '')}・今月 ${costAmount(n.month.amount, n.month.count, dollars)}`}
              value={costAmount(n.today.amount, n.today.count, dollars)}
              divider={i > 0}
              dividerInset={16}
            />
          ))
        )}
      </Group>

      <Searches />

      <GroupLabel label="暴走止め" />
      <Group>
        <Row
          label="本人のいない仕事の今日"
          value={`${dollars(runaway.unattended)} / ${dollars(runaway.line)}`}
        />
        <Row
          label={runaway.stopped ? '止めています' : '動いています'}
          warn={runaway.stopped}
          divider
          dividerInset={16}
        />
        <Continue stopped={runaway.stopped} />
      </Group>
    </>
  );
}

// The last 7 days' search queries (the PC's, newest first). Nothing from a PC without them.
function Searches() {
  const searches = useCost((s) => s.searches);
  const load = useCost((s) => s.searchLoad);
  if (load !== 'ready' || !searches) return null;
  return (
    <>
      <GroupLabel label="検索" />
      <Group>
        {searches.length === 0 ? (
          <Row label="ありません" />
        ) : (
          searches.map((q, i) => (
            <Row
              key={`${q.at}-${i}`}
              label={q.query}
              sub={`${dateLabel(q.at)}・${q.label || costKindWords(q.kind, '')}`}
              divider={i > 0}
              dividerInset={16}
            />
          ))
        )}
      </Group>
    </>
  );
}

function Continue({ stopped }: { stopped: boolean }) {
  const entry = useCost((s) => s.entries[SCREEN]);
  const working = entry?.phase === 'working';
  // What the press came to stays when the line is up and it is not stopped any more.
  if (!stopped && !entry?.says) return null;
  return (
    <>
      {stopped ? (
        <view className={styles.act}>
          <Button
            small
            variant="soft"
            label={working ? '実行中…' : '今日は続ける'}
            disabled={working}
            onTap={() => void pressCost(SCREEN)}
          />
        </view>
      ) : null}
      {entry?.says ? <text className={styles.says}>{entry.says}</text> : null}
    </>
  );
}

// One budget: today, the month and what is left, the kinds, and the thirty days.
function Block({
  title,
  side,
  money,
  today,
}: {
  title: string;
  side: CostSide;
  money: (n: number) => string;
  today: string;
}) {
  return (
    <>
      <GroupLabel label={title} />
      <Group>
        <Row label="今日" value={money(side.today)} />
        <Row
          label="今月"
          value={`${money(side.month)} / ${money(side.limit)}`}
          divider
          dividerInset={16}
        />
        <Row
          label="残り"
          value={money(side.remaining)}
          divider
          dividerInset={16}
        />
      </Group>
      {side.byKind.length ? (
        <>
          <GroupLabel label={`${title}の内訳`} />
          <Group>
            {side.byKind.map((k, i) => (
              <KindRow key={k.kind} k={k} money={money} first={i === 0} />
            ))}
          </Group>
        </>
      ) : null}
      {side.bars.length ? (
        <>
          <GroupLabel label={`${title}の 30 日`} />
          <Group>
            <Bars bars={side.bars} today={today} />
          </Group>
        </>
      ) : null}
    </>
  );
}

function KindRow({
  k,
  money,
  first,
}: {
  k: CostKind;
  money: (n: number) => string;
  first: boolean;
}) {
  const name = costKindWords(k.kind, k.label);
  return (
    <Row
      label={k.estimate ? `${name}（見込み）` : name}
      sub={`今月 ${costAmount(k.month.amount, k.month.count, money)}`}
      value={costAmount(k.today.amount, k.today.count, money)}
      divider={!first}
      dividerInset={16}
    />
  );
}

const BAR_PX = 56;

function Bars({ bars, today }: { bars: CostBar[]; today: string }) {
  const top = Math.max(...bars.map((b) => b.amount), 0);
  const first = bars[0];
  const last = bars[bars.length - 1];
  return (
    <>
      <view className={styles.bars}>
        {bars.map((b) => (
          <view key={b.day} className={styles.slot}>
            <view
              className={`${styles.bar} ${b.day === today ? styles.today : ''}`}
              style={{
                height: `${b.amount > 0 && top > 0 ? Math.max(2, Math.round((b.amount / top) * BAR_PX)) : 0}px`,
              }}
            />
          </view>
        ))}
      </view>
      {first && last ? (
        <view className={styles.days}>
          <text className={styles.day}>{dayShort(first.day)}</text>
          <text className={styles.day}>{dayShort(last.day)}</text>
        </view>
      ) : null}
    </>
  );
}
