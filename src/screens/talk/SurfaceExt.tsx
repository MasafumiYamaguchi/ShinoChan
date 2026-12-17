import { useEffect, useState } from '@lynx-js/react';

import { chartSvg } from '../../a2ui/chart.js';
import { formatNumber } from '../../a2ui/functions.js';
import { isShown } from '../../state/link.js';
import { COLORS } from '../../theme/colors.js';
import { useTheme } from '../../theme/store.js';
import styles from './Surface.module.css';

// The shino-1 catalog's Chart and Timer (docs/connection.md, 「画面の拡張 shino-1」).

const SERIES = [
  'accent',
  'blush-ink',
  'line-strong',
  'blush',
  'primary',
] as const;

export function ChartView({
  kind,
  items,
  unit,
  max,
}: {
  kind: unknown;
  items: unknown;
  unit: string;
  max: unknown;
}) {
  const theme = useTheme((s) => s.theme);
  const c = COLORS[theme];
  const chart = chartSvg(
    kind,
    items,
    {
      ink: c.ink,
      muted: c['ink-muted'],
      line: c.line,
      series: SERIES.map((t) => c[t]),
    },
    max,
  );
  if (!chart) return null;
  return (
    <view className={styles.chart}>
      <svg
        content={chart.svg}
        style={{ width: '100%', height: `${chart.height}px` }}
      />
      {chart.kind === 'pie'
        ? chart.items.map((it, i) => (
            <view key={i} className={styles.legend}>
              <view
                className={styles.legendDot}
                style={{ backgroundColor: it.color }}
              />
              <text className={`${styles.caption} ${styles.legendText}`}>
                {it.label}
              </text>
              <text className={styles.caption}>
                {`${formatNumber(it.value, undefined, true)}${unit}`}
              </text>
            </view>
          ))
        : null}
      {unit && chart.kind !== 'pie' ? (
        <text className={styles.caption}>{`単位: ${unit}`}</text>
      ) : null}
    </view>
  );
}

// Up to 99:59:59.
const MAX_SECONDS = 359_999;
const TICK_MS = 250;

export const clock = (ms: number) => {
  const all = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(all / 3600);
  const m = Math.floor((all % 3600) / 60);
  const s = all % 60;
  const two = (n: number) => (n < 10 ? `0${n}` : String(n));
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
};

// Counts only while it is drawn and the app is on the screen; it makes no sound (a
// reminder does that).
export function TimerView({
  mode,
  seconds,
  label,
}: {
  mode: 'countdown' | 'stopwatch';
  seconds: number;
  label: string;
}) {
  const total = Math.min(MAX_SECONDS, Math.max(0, Math.round(seconds))) * 1000;
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const left = mode === 'countdown' ? Math.max(0, total - elapsed) : elapsed;
  const over = mode === 'countdown' && left <= 0;

  useEffect(() => {
    if (!running) return;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const step = now - last;
      last = now;
      if (!isShown()) return;
      setElapsed((e) => Math.min(e + step, MAX_SECONDS * 1000));
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [running]);
  useEffect(() => {
    if (over && running) setRunning(false);
  }, [over, running]);

  const reset = () => {
    setRunning(false);
    setElapsed(0);
  };
  return (
    <view className={styles.timer}>
      {label ? <text className={styles.label}>{label}</text> : null}
      <text
        className={`${styles.timerFace} ${over ? styles.muted : ''}`}
        accessibility-label={`${label ? `${label}、` : ''}${clock(left)}`}
      >
        {clock(left)}
      </text>
      <view className={styles.rowStack}>
        <view
          className={`${styles.btn} ${over ? styles.btnOff : running ? styles.btnDefault : styles.btnPrimary}`}
          accessibility-element
          accessibility-label={running ? '一時停止' : '開始'}
          accessibility-traits="button"
          bindtap={over ? undefined : () => setRunning(!running)}
        >
          <text
            className={`${styles.body} ${running || over ? '' : styles.onPrimary}`}
          >
            {running ? '一時停止' : '開始'}
          </text>
        </view>
        <view
          className={`${styles.btn} ${styles.btnDefault} ${styles.rowGap}`}
          accessibility-element
          accessibility-label="リセット"
          accessibility-traits="button"
          bindtap={reset}
        >
          <text className={styles.body}>リセット</text>
        </view>
      </view>
    </view>
  );
}
