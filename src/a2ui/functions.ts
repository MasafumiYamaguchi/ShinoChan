// The functions of the shino-1 catalog (docs/connection.md, 「画面の拡張 shino-1」): values worked
// out from the data model as it is drawn. All of them pure: nothing reads the clock or chance,
// nothing loops but over a list it is given, and each drawing has so many steps at most.
// What cannot be worked out is undefined, drawn as nothing; nothing here throws.

import { getAt, own, resolvePath } from './pointer.js';

// Steps in one drawing of a surface (each value's node is one, each item of a list one).
export const MAX_STEPS = 10_000;
// Nodes in one value: each @call and @path.
export const MAX_NODES = 64;
// Items of a list a function goes over.
export const MAX_LIST = 1_000;

export type Steps = { left: number };
export const freshSteps = (): Steps => ({ left: MAX_STEPS });

// Thrown inside, caught at the top: the whole value is nothing.
class Over {}
const OVER = new Over();

type At = { data: unknown; base: string[]; steps: Steps; nodes: number };

const record = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

// A value of a component as the shino-1 catalog reads it.
export function evaluate(
  v: unknown,
  data: unknown,
  base: string[],
  steps: Steps,
): unknown {
  try {
    return value(v, { data, base, steps, nodes: MAX_NODES });
  } catch (e) {
    if (e === OVER) return undefined;
    throw e;
  }
}

function spend(at: At, n = 1) {
  at.steps.left -= n;
  if (at.steps.left < 0) throw OVER;
}

function value(v: unknown, at: At): unknown {
  const o = record(v);
  if (!o) return v;
  const path = o['@path'];
  if (typeof path === 'string') {
    node(at);
    return getAt(at.data, resolvePath(path, at.base));
  }
  const call = o['@call'];
  if (call === undefined) return v;
  node(at);
  const fn =
    typeof call === 'string' && own(FUNCTIONS, call) && FUNCTIONS[call];
  if (!fn) return undefined;
  return fn(record(o.args) ?? {}, at);
}

function node(at: At) {
  at.nodes--;
  if (at.nodes < 0) throw OVER;
  spend(at);
}

// --- What the arguments are --------------------------------------------------------------

const arg = (args: Record<string, unknown>, key: string, at: At) =>
  own(args, key) ? value(args[key], at) : undefined;

export const toNumber = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};
const finite = (n: number) => (Number.isFinite(n) ? n : undefined);
const num = (args: Record<string, unknown>, key: string, at: At) =>
  toNumber(arg(args, key, at));

// The operands of a function that takes many: values: [...], or a and b.
function operands(args: Record<string, unknown>, at: At): unknown[] {
  const list = own(args, 'values') ? args.values : undefined;
  if (Array.isArray(list)) {
    if (list.length > MAX_LIST) return [];
    spend(at, list.length);
    return list.map((x) => value(x, at));
  }
  return ['a', 'b'].filter((k) => own(args, k)).map((k) => arg(args, k, at));
}
const numbers = (
  args: Record<string, unknown>,
  at: At,
): number[] | undefined => {
  const all = operands(args, at).map(toNumber);
  return all.length && all.every((n) => n !== undefined)
    ? (all as number[])
    : undefined;
};
// Two of them: a and b, or the first two values.
function pair(args: Record<string, unknown>, at: At): [unknown, unknown] {
  const all = operands(args, at);
  return [all[0], all[1]];
}
const numberPair = (args: Record<string, unknown>, at: At) => {
  const [a, b] = pair(args, at).map(toNumber);
  return a === undefined || b === undefined ? undefined : [a, b];
};

export const truthy = (v: unknown): boolean =>
  v === true ||
  (typeof v === 'number' && Number.isFinite(v) && v !== 0) ||
  (typeof v === 'string' && v !== '') ||
  (Array.isArray(v) && v.length > 0) ||
  record(v) !== null;

// The items of a list, or the field of each.
function items(args: Record<string, unknown>, at: At): unknown[] | undefined {
  const list = arg(args, 'list', at);
  if (!Array.isArray(list) || list.length > MAX_LIST) return undefined;
  spend(at, list.length);
  const field = arg(args, 'field', at);
  if (field === undefined) return list;
  if (typeof field !== 'string') return undefined;
  return list.map((x) => {
    const o = record(x);
    return o && own(o, field) ? o[field] : undefined;
  });
}

const same = (a: unknown, b: unknown) =>
  (a === null || ['string', 'number', 'boolean'].includes(typeof a)) && a === b;

// --- Words ---------------------------------------------------------------------------------

const asText = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean'
      ? String(v)
      : '';

export function formatNumber(
  n: number,
  decimals: number | undefined,
  grouping: boolean,
): string {
  const d =
    decimals === undefined
      ? undefined
      : Math.min(10, Math.max(0, Math.round(decimals)));
  // Without decimals given: as it is, at most 6 places.
  let text =
    d === undefined
      ? String(Math.round(n * 1e6) / 1e6)
      : (Math.round(n * 10 ** d) / 10 ** d).toFixed(d);
  if (/e/i.test(text)) return text;
  if (grouping) {
    const minus = text.startsWith('-') ? '-' : '';
    const [whole = '', part] = text.replace(/^-/, '').split('.');
    text = `${minus}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${part === undefined ? '' : `.${part}`}`;
  }
  return text;
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const two = (n: number) => (n < 10 ? `0${n}` : String(n));

// A time as the phone shows it, in its own zone: 12月17日(木), 15:00, or both.
export function formatDate(
  v: unknown,
  style: 'date' | 'time' | 'datetime',
): string | undefined {
  const at =
    typeof v === 'number'
      ? v
      : typeof v === 'string' && v.trim()
        ? Date.parse(v)
        : Number.NaN;
  if (!Number.isFinite(at)) return undefined;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return undefined;
  const date = `${d.getMonth() + 1}月${d.getDate()}日(${WEEK[d.getDay()]})`;
  const time = `${d.getHours()}:${two(d.getMinutes())}`;
  return style === 'date' ? date : style === 'time' ? time : `${date} ${time}`;
}

// --- The functions -------------------------------------------------------------------------

type Fn = (args: Record<string, unknown>, at: At) => unknown;

const reduce =
  (f: (a: number, b: number) => number): Fn =>
  (args, at) => {
    const all = numbers(args, at);
    return all ? finite(all.reduce(f)) : undefined;
  };
const binary =
  (f: (a: number, b: number) => number | undefined): Fn =>
  (args, at) => {
    const ab = numberPair(args, at);
    if (!ab) return undefined;
    const n = f(ab[0], ab[1]);
    return n === undefined ? undefined : finite(n);
  };
const compare =
  (f: (a: number | string, b: number | string) => boolean): Fn =>
  (args, at) => {
    const [a, b] = pair(args, at);
    const na = toNumber(a);
    const nb = toNumber(b);
    if (na !== undefined && nb !== undefined) return f(na, nb);
    if (typeof a === 'string' && typeof b === 'string') return f(a, b);
    return undefined;
  };

const FUNCTIONS: Record<string, Fn> = {
  formatString: (args, at) => {
    const template = arg(args, 'value', at);
    if (typeof template !== 'string') return '';
    return template.replace(/\$\{([^}]*)\}/g, (_, path: string) => {
      spend(at);
      return asText(getAt(at.data, resolvePath(path.trim(), at.base)));
    });
  },
  formatNumber: (args, at) => {
    const n = num(args, 'value', at);
    if (n === undefined) return undefined;
    const decimals = num(args, 'decimals', at);
    return formatNumber(n, decimals, arg(args, 'grouping', at) !== false);
  },
  formatDate: (args, at) => {
    const style = arg(args, 'style', at);
    return formatDate(
      arg(args, 'value', at),
      style === 'date' || style === 'time' ? style : 'datetime',
    );
  },
  add: reduce((a, b) => a + b),
  mul: reduce((a, b) => a * b),
  min: reduce((a, b) => Math.min(a, b)),
  max: reduce((a, b) => Math.max(a, b)),
  sub: binary((a, b) => a - b),
  // Nothing from 0.
  div: binary((a, b) => (b === 0 ? undefined : a / b)),
  mod: binary((a, b) => (b === 0 ? undefined : a % b)),
  abs: (args, at) => {
    const n = num(args, 'value', at);
    return n === undefined ? undefined : Math.abs(n);
  },
  round: (args, at) => {
    const n = num(args, 'value', at);
    if (n === undefined) return undefined;
    const digits = Math.min(
      10,
      Math.max(-10, Math.round(num(args, 'digits', at) ?? 0)),
    );
    return finite(Math.round(n * 10 ** digits) / 10 ** digits);
  },
  sum: (args, at) => {
    const list = items(args, at);
    if (!list) return undefined;
    let total = 0;
    for (const x of list) total += toNumber(x) ?? 0;
    return finite(total);
  },
  avg: (args, at) => {
    const list = items(args, at);
    if (!list) return undefined;
    const all = list.map(toNumber).filter((n): n is number => n !== undefined);
    return all.length
      ? finite(all.reduce((a, b) => a + b, 0) / all.length)
      : undefined;
  },
  count: (args, at) => {
    const list = items(args, at);
    if (!list) return undefined;
    if (own(args, 'equals')) {
      const want = arg(args, 'equals', at);
      return list.filter((x) => same(x, want)).length;
    }
    return own(args, 'field') ? list.filter(truthy).length : list.length;
  },
  eq: (args, at) => {
    const [a, b] = pair(args, at);
    return same(a, b);
  },
  ne: (args, at) => {
    const [a, b] = pair(args, at);
    return !same(a, b);
  },
  lt: compare((a, b) => a < b),
  le: compare((a, b) => a <= b),
  gt: compare((a, b) => a > b),
  ge: compare((a, b) => a >= b),
  and: (args, at) => {
    const all = operands(args, at);
    return all.length > 0 && all.every(truthy);
  },
  or: (args, at) => operands(args, at).some(truthy),
  not: (args, at) => !truthy(arg(args, 'value', at)),
  // Only the branch taken is worked out.
  if: (args, at) =>
    truthy(arg(args, 'cond', at))
      ? arg(args, 'then', at)
      : arg(args, 'else', at),
  length: (args, at) => {
    const v = arg(args, 'value', at);
    if (typeof v === 'string') return [...v].length;
    if (Array.isArray(v)) return v.length;
    return undefined;
  },
};

export const FUNCTION_NAMES = Object.keys(FUNCTIONS);
