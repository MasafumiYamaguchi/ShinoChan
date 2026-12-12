import type { NodesRef } from '@lynx-js/types';

// Sets what is in an <input> / <textarea>: Lynx's hold their own text (there is no value
// attribute).
export function writeInput(input: { current: NodesRef | null }, value: string) {
  input.current?.invoke({ method: 'setValue', params: { value } }).exec();
}

// The same for a box that is just coming up: in an effect of the first render it may not
// be on the native side yet. Returns the effect's cleanup.
export function writeInputSoon(
  input: { current: NodesRef | null },
  value: string,
): () => void {
  const timer = setTimeout(() => writeInput(input, value), 0);
  return () => clearTimeout(timer);
}
