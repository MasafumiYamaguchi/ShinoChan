import { hasModule, nativeModule } from './host.js';

type KeepModule = {
  get(key: string): string | null;
  set(key: string, value: string): boolean;
  remove(key: string): void;
};
const keepModule = () => nativeModule<KeepModule>('ShinoKeep');

// Small values that outlive the app (the door's token), encrypted with a key that never
// leaves the phone. Without the host nothing is kept: get says null and set says false.
export const keep = {
  get available() {
    return hasModule('ShinoKeep');
  },
  // null: never set, or it can no longer be read.
  async get(key: string): Promise<string | null> {
    // Lynx hands a null string of the host's over as ''.
    return keepModule()?.get(key) || null;
  },
  // false: it was not kept, and will be gone when the app closes. Say so where it matters.
  async set(key: string, value: string): Promise<boolean> {
    return keepModule()?.set(key, value) ?? false;
  },
  async remove(key: string): Promise<void> {
    keepModule()?.remove(key);
  },
};
