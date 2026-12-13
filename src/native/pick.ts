import { hasModule, nativeModule } from './host.js';

export type PickedText = { name: string; text: string };

// Why a chosen file was not taken: over 64 KB, not a text file (or not UTF-8), or it
// could not be opened.
export type PickRefusal = 'too-big' | 'not-text' | 'unreadable';

type PickModule = {
  // (name, text, null) for a file, (null, null, why) for a refused one, all null when
  // nothing was chosen.
  pickText(
    callback: (
      name: string | null,
      text: string | null,
      refusal: PickRefusal | null,
    ) => void,
  ): void;
};

export const pick = {
  get available() {
    return hasModule('ShinoPick');
  },
  // One text file, chosen in the system's own picker; the app can read nothing else.
  // null: none was chosen, or it was refused (onRefused says why).
  pickText(onRefused?: (why: PickRefusal) => void): Promise<PickedText | null> {
    const m = nativeModule<PickModule>('ShinoPick');
    if (!m) return Promise.resolve(null);
    return new Promise((resolve) =>
      m.pickText((name, text, refusal) => {
        if (refusal) onRefused?.(refusal);
        resolve(
          typeof name === 'string' && typeof text === 'string'
            ? { name, text }
            : null,
        );
      }),
    );
  },
};
