// The page's kept values (src/native/keep.ts) and the door's token, each encrypted with the
// OS's key (electron safeStorage, DPAPI on Windows). No electron here.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

import { STAND_IN } from './door.mjs';

const TOKEN = 'token';
// The page's key for its link (src/state/link.ts).
const LINK = 'door';
const MAX_KEY = 64;
const MAX_VALUE = 16 * 1024;

/** crypt: {encryptString(text) -> Buffer, decryptString(Buffer) -> text} */
export function createKeep({ file, crypt }) {
  let kept = {};
  try {
    kept = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // Not there yet, or unreadable: the same.
  }
  const write = () => {
    writeFileSync(`${file}.tmp`, JSON.stringify(kept));
    renameSync(`${file}.tmp`, file);
  };
  const read = (name) => {
    if (typeof kept[name] !== 'string') return null;
    try {
      return crypt.decryptString(Buffer.from(kept[name], 'base64'));
    } catch {
      return null;
    }
  };
  const put = (name, value) => {
    try {
      kept[name] = crypt.encryptString(value).toString('base64');
      write();
      return true;
    } catch {
      delete kept[name];
      return false;
    }
  };
  const drop = (name) => {
    if (!(name in kept)) return;
    delete kept[name];
    write();
  };
  const named = (key) =>
    typeof key === 'string' && key.length > 0 && key.length <= MAX_KEY;

  const tokens = {
    get: () => read(TOKEN),
    set: (token) => put(TOKEN, token),
    // Only the one the PC refused: a newer one stays.
    drop: (token) => {
      if (token === undefined || read(TOKEN) === token) drop(TOKEN);
    },
  };
  return {
    tokens,
    // The link the page is given: a stand-in, while there is a token.
    get(key, port) {
      if (!named(key)) return null;
      if (key !== LINK) return read(`page:${key}`);
      return tokens.get()
        ? JSON.stringify({
            place: `http://127.0.0.1:${port}`,
            token: STAND_IN,
          })
        : null;
    },
    set(key, value) {
      if (!named(key) || typeof value !== 'string') return false;
      // The page never pairs, so it never has a link of its own to keep.
      if (key === LINK || value.length > MAX_VALUE) return false;
      return put(`page:${key}`, value);
    },
    remove(key) {
      if (!named(key)) return;
      // The page was told 401: the next start pairs again.
      if (key === LINK) tokens.drop();
      else drop(`page:${key}`);
    },
  };
}
