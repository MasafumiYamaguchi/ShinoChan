import type { ReactNode } from '@lynx-js/react';

import { probe } from '../dev/probe.js';
import { Icon } from './Icon.js';
import type { IconName } from './icons.js';
import styles from './Row.module.css';
import { Tile, type TileTone } from './Tile.js';

type Props = {
  label: string;
  sub?: string;
  icon?: IconName;
  tone?: TileTone;
  value?: string;
  chevron?: boolean;
  trailing?: ReactNode;
  warn?: boolean;
  // At most this many lines of label.
  lines?: number;
  divider?: boolean;
  dividerInset?: number;
  // Tighter side padding (4px), for rows inside a sheet.
  compact?: boolean;
  // Layout probe name (dev builds; see src/dev/probe.ts).
  probeName?: string;
  // Bold label (the chosen option in a picker).
  strong?: boolean;
  // Announced as selected by screen readers.
  selected?: boolean;
  onTap?: () => void;
};

// A settings / list row: tile, label (+ sub line), and a value, chevron or control.
// Rows separate with a 1px line inset past the tile (CSS sibling selectors are not
// relied on in Lynx, so the line is an element. An absolute box is not sized from
// left + right in Lynx: the line is 100% wide from its inset, and the group's
// overflow: hidden cuts what runs past the right edge).
export function Row({
  label,
  sub,
  icon,
  tone,
  value,
  chevron = false,
  trailing,
  warn = false,
  lines,
  divider = false,
  dividerInset = 64,
  compact = false,
  probeName,
  strong = false,
  selected,
  onTap,
}: Props) {
  return (
    <view
      {...probe(probeName)}
      className={`${styles.row} ${compact ? styles.compact : ''}`}
      accessibility-element={onTap ? true : undefined}
      accessibility-label={
        onTap ? (selected ? `${label}、選択中` : label) : undefined
      }
      bindtap={onTap}
    >
      {divider ? (
        <view
          className={styles.divider}
          style={{ left: `${dividerInset}px` }}
        />
      ) : null}
      {icon ? <Tile icon={icon} tone={warn ? 'warn' : tone} /> : null}
      <view className={`${styles.text} ${icon ? styles.afterTile : ''}`}>
        <text
          text-maxline={lines ? String(lines) : undefined}
          className={`${styles.label} ${warn ? styles.warn : ''} ${strong ? styles.strong : ''}`}
        >
          {label}
        </text>
        {sub ? <text className={styles.sub}>{sub}</text> : null}
      </view>
      {value || chevron ? (
        <view className={styles.value}>
          {value ? <text className={styles.valueText}>{value}</text> : null}
          {chevron ? (
            <Icon name="chevron-right" size="sm" color="ink-muted" />
          ) : null}
        </view>
      ) : null}
      {trailing}
    </view>
  );
}

// The rounded white box that groups rows.
export function Group({
  children,
  probeName,
}: {
  children: ReactNode;
  probeName?: string;
}) {
  return (
    <view {...probe(probeName)} className={styles.group}>
      {children}
    </view>
  );
}

export function GroupLabel({
  label,
  probeName,
}: {
  label: string;
  probeName?: string;
}) {
  return (
    <text {...probe(probeName)} className={styles.glabel}>
      {label}
    </text>
  );
}
