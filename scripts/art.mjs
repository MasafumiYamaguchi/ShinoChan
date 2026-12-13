// Her pictures are not in this public repository: src/assets/art/ is git-ignored. What is
// there goes into the bundle as a data URI; without it the app shows her initial.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(import.meta.dirname, '..', 'src', 'assets', 'art');

function dataUri(name) {
  const file = join(DIR, name);
  return existsSync(file)
    ? `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`
    : '';
}

// The constants src/ui/art.ts reads.
export function artDefine() {
  return {
    __SHINO_ICON__: JSON.stringify(dataUri('shino-icon.jpg')),
    __SHINO_ICON_SMALL__: JSON.stringify(dataUri('shino-icon-small.jpg')),
  };
}
