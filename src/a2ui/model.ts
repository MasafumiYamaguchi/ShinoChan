// A2UI v1.0 (agent_to_renderer), the part this app draws: surfaces made of a flat list of
// components and a data model they read from and write to (docs/connection.md, 「画面の部品」).
// Nothing here throws: what is not understood is left out.

import { SHINO_CATALOG_1 } from '../door/client.js';
import { evaluate, type Steps } from './functions.js';
import { getAt, own, pointer, resolvePath } from './pointer.js';

export { getAt, own, pointer, resolvePath };

export type Component = {
  id: string;
  component: string;
  [prop: string]: unknown;
};

export type Surface = {
  id: string;
  // The turn whose event made it, and the message it is shown under (her reply's id).
  turnId: string;
  anchor: string;
  components: Map<string, Component>;
  data: unknown;
  // One more for each change the PC makes (not for what is typed into it).
  version: number;
  // Made with the shino-1 catalog: its functions, its buttons that do something here, its
  // Chart and Timer.
  ext?: boolean;
};

// What made the surface: the turn, and her reply's id in it.
export type Origin = { turnId: string; anchor: string };

export const MAX_MESSAGES = 50;
export const MAX_COMPONENTS = 300;
export const MAX_SURFACES = 20;
export const MAX_DEPTH = 30;

// Permissive: letters, digits and _ - . :, as ids are written in the samples.
const ID = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,63}$/;
export const isId = (v: unknown): v is string =>
  typeof v === 'string' && ID.test(v);

const record = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

// A copy of data with value at tokens; null or undefined deletes. Missing objects on the
// way are made. An unsafe key leaves data as it is.
export function setAt(
  data: unknown,
  tokens: string[],
  value: unknown,
): unknown {
  if (tokens.some((t) => UNSAFE.has(t))) return data;
  if (!tokens.length) return value === null ? {} : value;
  const [head, ...rest] = tokens;
  if (Array.isArray(data) && (/^\d+$/.test(head) || head === '-')) {
    // '-': past the last item (RFC 6901), so a new one at the end.
    const i = head === '-' ? data.length : Number(head);
    const copy = [...data];
    if (!rest.length && (value === null || value === undefined)) {
      if (i < copy.length) copy.splice(i, 1);
      return copy;
    }
    // No holes: an index past the end is written at the end.
    copy[Math.min(i, copy.length)] = setAt(copy[i], rest, value);
    return copy;
  }
  const obj = record(data) ? { ...(data as Record<string, unknown>) } : {};
  if (!rest.length) {
    if (value === null || value === undefined) delete obj[head];
    else obj[head] = value;
    return obj;
  }
  obj[head] = setAt(obj[head], rest, value);
  return obj;
}

// --- Dynamic values -------------------------------------------------------------------

// A value as the component gave it, against the data model and the item being drawn. steps:
// the drawing's, for a surface of the shino-1 catalog, whose functions are more.
export function resolve(
  v: unknown,
  data: unknown,
  base: string[],
  steps?: Steps,
): unknown {
  if (steps) return evaluate(v, data, base, steps);
  const o = record(v);
  if (!o) return v;
  const path = o['@path'];
  if (typeof path === 'string') return getAt(data, resolvePath(path, base));
  // formatString is the only function.
  const call = o['@call'];
  if (call === 'formatString') {
    const args = record(o.args);
    const template = args?.value;
    return typeof template === 'string'
      ? formatString(template, data, base)
      : '';
  }
  // Another function, or an object of no known shape.
  if (call !== undefined) return undefined;
  return v;
}

// The path a value is bound to, for an input that writes back.
export function boundPath(v: unknown, base: string[]): string[] | null {
  const o = record(v);
  const path = o?.['@path'];
  return typeof path === 'string' ? resolvePath(path, base) : null;
}

export function formatString(
  template: string,
  data: unknown,
  base: string[],
): string {
  return template.replace(/\$\{([^}]*)\}/g, (_, path: string) =>
    asText(getAt(data, resolvePath(path.trim(), base))),
  );
}

export const asText = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' && Number.isFinite(v)
      ? String(v)
      : typeof v === 'boolean'
        ? String(v)
        : '';
export const asNumber = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
};
export const asBool = (v: unknown): boolean => v === true;
export const asTextList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

// --- Messages -------------------------------------------------------------------------

function readComponent(v: unknown): Component | null {
  const o = record(v);
  if (!o || !isId(o.id) || typeof o.component !== 'string') return null;
  return o as Component;
}

function readComponents(v: unknown): Component[] {
  return (Array.isArray(v) ? v : [])
    .map(readComponent)
    .filter((c): c is Component => c !== null);
}

const countComponents = (messages: unknown[]) =>
  messages.reduce<number>((sum, m) => {
    const o = record(m);
    const body = record(o?.createSurface) ?? record(o?.updateComponents);
    return sum + (Array.isArray(body?.components) ? body.components.length : 0);
  }, 0);

function upsert(
  components: Map<string, Component>,
  list: Component[],
): Map<string, Component> | null {
  const next = new Map(components);
  for (const c of list) next.set(c.id, c);
  return next.size > MAX_COMPONENTS ? null : next;
}

// The surfaces after one 'ui' event: its messages in order. An event that is too big is
// left out whole; a message that is not understood is left out alone.
export function applyMessages(
  surfaces: Surface[],
  messages: unknown,
  origin: Origin,
): Surface[] {
  if (
    !Array.isArray(messages) ||
    messages.length > MAX_MESSAGES ||
    countComponents(messages) > MAX_COMPONENTS
  )
    return surfaces;
  let now = surfaces;
  for (const m of messages) now = applyMessage(now, m, origin);
  return now;
}

function applyMessage(
  surfaces: Surface[],
  message: unknown,
  origin: Origin,
): Surface[] {
  const m = record(message);
  if (!m) return surfaces;
  const find = (body: Record<string, unknown> | null) =>
    body && isId(body.surfaceId)
      ? surfaces.find((s) => s.id === body.surfaceId)
      : undefined;
  const replace = (s: Surface, next: Surface | null) =>
    surfaces.flatMap((x) => (x === s ? (next ? [next] : []) : [x]));

  const create = record(m.createSurface);
  if (create) {
    if (!isId(create.surfaceId) || find(create)) return surfaces;
    let data: unknown = {};
    if (create.dataModel !== undefined) data = create.dataModel;
    const components = upsert(new Map(), readComponents(create.components));
    if (!components) return surfaces;
    const made: Surface = {
      id: create.surfaceId,
      turnId: origin.turnId,
      anchor: origin.anchor,
      components,
      data,
      version: 0,
      ...(create.catalogId === SHINO_CATALOG_1 ? { ext: true } : {}),
    };
    return [...surfaces, made].slice(-MAX_SURFACES);
  }
  const update = record(m.updateComponents);
  if (update) {
    const s = find(update);
    if (!s) return surfaces;
    const components = upsert(s.components, readComponents(update.components));
    return components
      ? replace(s, { ...s, components, version: s.version + 1 })
      : surfaces;
  }
  const model = record(m.updateDataModel);
  if (model) {
    const s = find(model);
    if (!s) return surfaces;
    const path = typeof model.path === 'string' ? model.path : '/';
    const value = own(model, 'value') ? model.value : null;
    return replace(s, {
      ...s,
      data: setAt(s.data, pointer(path), value),
      version: s.version + 1,
    });
  }
  const del = record(m.deleteSurface);
  if (del) {
    const s = find(del);
    return s ? replace(s, null) : surfaces;
  }
  // callRendererFunction, agentFunctionResponse, and kinds from later versions.
  return surfaces;
}

// --- A button's action ----------------------------------------------------------------

export type Action = {
  name: string;
  surfaceId: string;
  sourceComponentId: string;
  timestamp: string;
  context: Record<string, unknown>;
};

// What a button sends: the line the chat shows, and the action. null: nothing to send
// (no event, a function call, no name).
export function actionOf(
  surface: Surface,
  button: Component,
  base: string[],
  label: string,
  at = new Date(),
  steps?: Steps,
): { text: string; action: Action } | null {
  const event = record(record(button.action)?.event);
  if (!event || typeof event.name !== 'string' || !event.name) return null;
  const context: Record<string, unknown> = {};
  const given = record(event.context);
  if (given)
    for (const key of Object.keys(given)) {
      if (UNSAFE.has(key)) continue;
      const v = resolve(given[key], surface.data, base, steps);
      context[key] = v === undefined ? null : v;
    }
  const said = asText(
    resolve(event.userMessage, surface.data, base, steps),
  ).trim();
  return {
    text: said || label.trim() || event.name,
    action: {
      name: event.name,
      surfaceId: surface.id,
      sourceComponentId: button.id,
      timestamp: at.toISOString(),
      context,
    },
  };
}

// --- A shino-1 button that does something here -----------------------------------------

export const MAX_SET_MANY = 8;
export type Write = { path: string[]; value: unknown };
export type Press =
  // Written into the surface's data model at once; the PC is not told.
  | { kind: 'set'; writes: Write[] }
  // A reminder, once the phone's own question is answered yes (src/state/remind.ts).
  | { kind: 'remind'; text: string; at: string };

// The function call of a shino-1 button: set, setMany or remind. null: none of those, or a
// surface of another catalog (its function calls do nothing, as before).
export function callOf(surface: Surface, button: Component): string | null {
  if (!surface.ext) return null;
  const call = record(record(button.action)?.functionCall)?.call;
  return call === 'set' || call === 'setMany' || call === 'remind'
    ? call
    : null;
}

// What pressing it does, worked out against the data as it is now. null: nothing.
export function pressOf(
  surface: Surface,
  button: Component,
  base: string[],
  steps?: Steps,
): Press | null {
  const call = callOf(surface, button);
  if (!call) return null;
  const args = record(record(record(button.action)?.functionCall)?.args) ?? {};
  // All of them are worked out before any is written.
  const write = (o: Record<string, unknown> | null): Write | null => {
    if (!o || typeof o.path !== 'string') return null;
    const value = resolve(o.value, surface.data, base, steps);
    // What could not be worked out is not written (null is: it deletes).
    return value === undefined
      ? null
      : { path: resolvePath(o.path, base), value };
  };
  if (call === 'remind')
    return {
      kind: 'remind',
      text: asText(resolve(args.text, surface.data, base, steps)),
      at: asText(resolve(args.at, surface.data, base, steps)),
    };
  const list = call === 'set' ? [args] : args.items;
  if (!Array.isArray(list) || !list.length || list.length > MAX_SET_MANY)
    return null;
  const writes = list
    .map((x) => write(record(x)))
    .filter((w): w is Write => w !== null);
  return writes.length ? { kind: 'set', writes } : null;
}

// The words a component shows, for a button's label: its own Text, or the first one
// under it.
// Each component is looked at once, and only so many: a graph that names the same ones
// over and over does not make it long.
export function labelOf(
  surface: Surface,
  id: unknown,
  base: string[],
  steps?: Steps,
): string {
  const seen = new Set<string>();
  let left = LABEL_BUDGET;
  const walk = (id: unknown, depth: number): string => {
    if (!isId(id) || depth > MAX_DEPTH || seen.has(id) || left <= 0) return '';
    seen.add(id);
    left--;
    const c = surface.components.get(id);
    if (!c) return '';
    if (c.component === 'Text')
      return plainText(asText(resolve(c.text, surface.data, base, steps)));
    for (const child of childIds(c)) {
      const words = walk(child, depth + 1);
      if (words) return words;
    }
    return '';
  };
  return walk(id, 0);
}
const LABEL_BUDGET = 100;

// What a button is called when it has no words: its action's name.
export function actionName(button: Component): string {
  const name = record(record(button.action)?.event)?.name;
  return typeof name === 'string' ? name.trim() : '';
}

// A key of a map, only if it is the map's own (not 'constructor', 'toString'…).
export function lookUp<T>(map: Record<string, T>, key: unknown): T | undefined {
  return typeof key === 'string' && own(map, key) ? map[key] : undefined;
}

// A string as given, else nothing (never String() of something that is not one).
export const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// The ids a component names as its own (not a template's items).
export function childIds(c: Component): string[] {
  const ids: unknown[] = [c.child, c.trigger, c.content];
  if (Array.isArray(c.children)) ids.push(...c.children);
  if (Array.isArray(c.tabs)) for (const t of c.tabs) ids.push(record(t)?.child);
  return ids.filter(isId);
}

// No markdown: its marks are taken out, not drawn.
export const plainText = (s: string) =>
  s
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*`]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
