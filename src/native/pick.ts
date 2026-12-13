import { hasModule, nativeModule } from './host.js';

export type PickedText = { name: string; text: string };

// Small enough to send: the long side at most 1280 px and at most 600 KB before base64. For
// <image>: `data:${mime};base64,${base64}`. Drawn anew by the phone, so nothing else that was
// in the file (where it was taken) is in it.
export type PickedImage = {
  name: string;
  mime: 'image/jpeg';
  width: number;
  height: number;
  base64: string;
};

// Why a chosen file was not taken: over 64 KB, not a text file (or not UTF-8), or it
// could not be opened. A picture is only ever 'unreadable'.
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
  // (image, null), (null, why), or both null when nothing was chosen.
  pickImage(
    callback: (
      image: Omit<PickedImage, 'mime'> | null,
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
  // One picture, chosen in the phone's own photo picker, without seeing the others.
  // null: as above.
  pickImage(
    onRefused?: (why: PickRefusal) => void,
  ): Promise<PickedImage | null> {
    const m = nativeModule<PickModule>('ShinoPick');
    if (!m) return Promise.resolve(null);
    return new Promise((resolve) =>
      m.pickImage((image, refusal) => {
        if (refusal) onRefused?.(refusal);
        resolve(image ? { ...image, mime: 'image/jpeg' } : null);
      }),
    );
  },
};
