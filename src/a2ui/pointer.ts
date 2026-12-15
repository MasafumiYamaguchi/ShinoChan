// JSON Pointer (RFC 6901) over a surface's data model, and the own keys of an object.

// Lynx's engine has no Object.hasOwn (es2020).
export const own = (o: object, key: string) =>
  // biome-ignore lint/suspicious/noPrototypeBuiltins: no Object.hasOwn here
  Object.prototype.hasOwnProperty.call(o, key);

const unescapeToken = (t: string) => t.replace(/~1/g, '/').replace(/~0/g, '~');

// "/a/b~1c" -> ['a', 'b/c']. "" and "/" are the whole model.
export function pointer(path: string): string[] {
  if (path === '' || path === '/') return [];
  return path.replace(/^\//, '').split('/').map(unescapeToken);
}

// A path as written in a component: absolute ("/x"), or relative to the item a template
// is drawing (base).
export function resolvePath(path: string, base: string[]): string[] {
  if (path.startsWith('/')) return pointer(path);
  if (path === '' || path === '.') return base;
  return [...base, ...path.split('/').map(unescapeToken)];
}

export function getAt(data: unknown, tokens: string[]): unknown {
  let at = data;
  for (const t of tokens) {
    if (Array.isArray(at)) {
      if (!/^\d+$/.test(t)) return undefined;
      at = at[Number(t)];
    } else if (typeof at === 'object' && at !== null && own(at, t))
      at = (at as Record<string, unknown>)[t];
    else return undefined;
  }
  return at;
}
