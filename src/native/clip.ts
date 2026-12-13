import { hasModule, nativeModule } from './host.js';

type ClipModule = { copy(text: string): boolean };

export const clip = {
  get available() {
    return hasModule('ShinoClip');
  },
  // Android 13 and later say "copied" by themselves.
  async copy(text: string): Promise<boolean> {
    return nativeModule<ClipModule>('ShinoClip')?.copy(text) ?? false;
  },
};
