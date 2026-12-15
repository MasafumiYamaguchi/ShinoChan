// The shino-1 catalog's Chart, as an SVG string for <svg content> (docs/connection.md,
// 「画面の拡張 shino-1」). The string is made here from numbers and escaped words only: the
// elements and attributes are this file's own, nothing of the model's is put in as markup.

import { oneLine } from '../door/client.js';
import { formatNumber, toNumber } from './functions.js';

export const MAX_CHART_ITEMS = 200;
export const MAX_CHART_VALUE = 1e12;
// Words under the bars only when there are so few that they can be read.
const LABELED = 8;

export type ChartKind = 'bar' | 'line' | 'pie';
export type ChartItem = { label: string; value: number; color: string };
export type Chart = {
  kind: ChartKind;
  svg: string;
  // For the legend (the pie's), in the order drawn.
  items: ChartItem[];
  width: number;
  height: number;
};
export type Palette = {
  ink: string;
  muted: string;
  line: string;
  series: string[];
};

const COLOR = /^#[0-9a-fA-F]{6}$/;
const W = 300;
const H = 170;

// What goes into XML as words.
export const escapeXml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// A label: one line, short, no control or direction marks.
const labelOf = (v: unknown, max: number) => {
  const s =
    typeof v === 'string'
      ? v
      : typeof v === 'number' && Number.isFinite(v)
        ? String(v)
        : '';
  const flat = oneLine(s, 200);
  const chars = [...flat];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : flat;
};
const n = (x: number) => String(Math.round(x * 100) / 100);

// The items a chart can draw: a label and a finite value no larger than 1e12 each; what is
// not is left out.
export function chartItems(list: unknown, palette: Palette): ChartItem[] {
  if (!Array.isArray(list)) return [];
  const out: ChartItem[] = [];
  for (const x of list.slice(0, MAX_CHART_ITEMS)) {
    const o =
      typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {};
    const value = toNumber(o.value);
    if (value === undefined || Math.abs(value) > MAX_CHART_VALUE) continue;
    const series = palette.series.filter((c) => COLOR.test(c));
    out.push({
      label: labelOf(o.label, 20),
      value,
      color: series[out.length % Math.max(1, series.length)] ?? '#888888',
    });
  }
  return out;
}

export function chartSvg(
  kind: unknown,
  list: unknown,
  palette: Palette,
  max?: unknown,
): Chart | null {
  const k: ChartKind =
    kind === 'line' ? 'line' : kind === 'pie' ? 'pie' : 'bar';
  const items = chartItems(list, palette);
  if (!items.length) return null;
  const ink = COLOR.test(palette.ink) ? palette.ink : '#000000';
  const muted = COLOR.test(palette.muted) ? palette.muted : ink;
  const line = COLOR.test(palette.line) ? palette.line : muted;
  const body =
    k === 'pie'
      ? pie(items)
      : axes(k, items, { ink, muted, line }, toNumber(max));
  if (body === null) return null;
  return {
    kind: k,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">${body}</svg>`,
    items,
    width: W,
    height: H,
  };
}

const text = (x: number, y: number, words: string, color: string, size = 10) =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${color}" text-anchor="middle">${escapeXml(words)}</text>`;

function axes(
  kind: 'bar' | 'line',
  items: ChartItem[],
  c: { ink: string; muted: string; line: string },
  max: number | undefined,
): string {
  const values = items.map((i) => i.value);
  const top = Math.max(
    max !== undefined && Math.abs(max) <= MAX_CHART_VALUE ? max : 0,
    ...values,
    0,
  );
  const bottom = Math.min(0, ...values);
  const span = top - bottom || 1;
  const labeled = items.length <= LABELED;
  const left = 8;
  const right = W - 8;
  const up = 16;
  const down = H - (labeled ? 22 : 8);
  const y = (v: number) => down - ((v - bottom) / span) * (down - up);
  const step = (right - left) / items.length;
  const parts: string[] = [
    `<line x1="${left}" y1="${n(y(0))}" x2="${right}" y2="${n(y(0))}" stroke="${c.line}" stroke-width="1"/>`,
  ];
  if (kind === 'bar') {
    const w = Math.max(1, step * 0.6);
    items.forEach((it, i) => {
      const x = left + step * i + (step - w) / 2;
      const a = y(Math.max(0, it.value));
      const b = y(Math.min(0, it.value));
      parts.push(
        `<rect x="${n(x)}" y="${n(a)}" width="${n(w)}" height="${n(Math.max(0.5, b - a))}" rx="2" fill="${it.color}"/>`,
      );
    });
  } else {
    const points = items.map(
      (it, i) => `${n(left + step * i + step / 2)},${n(y(it.value))}`,
    );
    parts.push(
      `<polyline points="${points.join(' ')}" fill="none" stroke="${items[0]?.color}" stroke-width="2" stroke-linejoin="round"/>`,
    );
    if (labeled)
      items.forEach((it, i) => {
        parts.push(
          `<circle cx="${n(left + step * i + step / 2)}" cy="${n(y(it.value))}" r="3" fill="${it.color}"/>`,
        );
      });
  }
  if (labeled)
    items.forEach((it, i) => {
      const x = left + step * i + step / 2;
      parts.push(
        text(x, H - 6, labelOf(it.label, 6), c.muted),
        text(
          x,
          Math.max(10, y(Math.max(0, it.value)) - 4),
          formatNumber(it.value, undefined, true),
          c.ink,
          9,
        ),
      );
    });
  return parts.join('');
}

// Slices of what is more than 0; none, when nothing is.
function pie(items: ChartItem[]): string | null {
  const total = items.reduce((s, it) => s + Math.max(0, it.value), 0);
  if (!(total > 0)) return null;
  const cx = W / 2;
  const cy = H / 2;
  const r = H / 2 - 6;
  const shown = items.filter((it) => it.value > 0);
  if (shown.length === 1)
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${shown[0]?.color}"/>`;
  let angle = -Math.PI / 2;
  return shown
    .map((it) => {
      const sweep = (it.value / total) * Math.PI * 2;
      const a = angle;
      angle += sweep;
      const x1 = cx + r * Math.cos(a);
      const y1 = cy + r * Math.sin(a);
      const x2 = cx + r * Math.cos(angle);
      const y2 = cy + r * Math.sin(angle);
      const large = sweep > Math.PI ? 1 : 0;
      return `<path d="M${n(cx)} ${n(cy)} L${n(x1)} ${n(y1)} A${n(r)} ${n(r)} 0 ${large} 1 ${n(x2)} ${n(y2)} Z" fill="${it.color}"/>`;
    })
    .join('');
}
