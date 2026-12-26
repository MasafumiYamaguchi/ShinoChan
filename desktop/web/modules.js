// The native modules of the desktop host, as Lynx's background worker loads them: one URL a
// module (?m=ShinoKeep). Each asks the main process under /desk/api. The contracts are the
// Android host's (src/native/*.ts).
const name = new URL(import.meta.url).searchParams.get('m');

const lost = [499, 'host'];

function api(key) {
  const url = (method) => `/desk/api/${name}/${method}`;
  const headers = { 'x-desk-key': key };
  return {
    // For the calls that answer at once: the worker waits.
    now(method, args, otherwise) {
      try {
        const x = new XMLHttpRequest();
        x.open('POST', url(method), false);
        x.setRequestHeader('x-desk-key', key);
        x.send(JSON.stringify(args));
        return x.status === 200 ? JSON.parse(x.responseText) : otherwise;
      } catch {
        return otherwise;
      }
    },
    later(method, args, done, otherwise) {
      fetch(url(method), {
        method: 'POST',
        headers,
        body: JSON.stringify(args),
      })
        .then((r) => (r.ok ? r.json() : otherwise))
        .catch(() => otherwise)
        .then((answer) => done(...answer));
    },
  };
}

const MODULES = {
  // Asked for by the keyboard's events; a PC has no such keyboard.
  LynxSetModule: () => ({ switchKeyBoardDetect() {} }),
  ShinoHost: (host) => ({
    // Escape sends shinoBack either way, and a PC has no background to step back to.
    listenBack() {},
    answerBack() {},
    setBars(theme) {
      host.later('setBars', [theme], () => {}, []);
    },
    pair() {
      host.later('pair', [], () => {}, []);
    },
  }),
  ShinoKeep: (host) => ({
    get: (key) => host.now('get', [key], null),
    set: (key, value) => host.now('set', [key, value], false),
    remove: (key) => {
      host.now('remove', [key], null);
    },
  }),
  ShinoClip: (host) => ({ copy: (text) => host.now('copy', [text], false) }),
  ShinoPick: (host) => ({
    pickText: (done) =>
      host.later('pickText', [], done, [null, null, 'unreadable']),
    pickImage: (done) =>
      host.later('pickImage', [], done, [null, 'unreadable']),
  }),
  ShinoUndo: (host) => ({
    press: (id, done) => host.later('press', [id], done, lost),
  }),
  ShinoCost: (host) => ({
    press: (requestId, done) => host.later('press', [requestId], done, lost),
  }),
  ShinoHold: (host) => ({
    answer: (id, answer, hash, done) =>
      host.later('answer', [id, answer, hash], done, lost),
    batch: (answer, items, done) =>
      host.later('batch', [answer, items], done, lost),
  }),
  ShinoJob: (host) => ({
    press: (id, what, done) => host.later('press', [id, what], done, lost),
  }),
  // The window itself draws the room (room.js).
  ShinoRoom: (host) => ({
    open(theme) {
      host.later('open', [theme], () => {}, []);
    },
    close() {
      host.later('close', [], () => {}, []);
    },
  }),
};

export default (_modules, _call, { initData }) => MODULES[name](api(initData));
