// The lines to and from the tray that started the app (docs/desktop-host.md). Nothing of a
// conversation ever goes on them.
import { Socket } from 'node:net';
import { createInterface } from 'node:readline';

export function createTray({ input, output } = {}) {
  let waiting = null;
  const say = (line) => {
    try {
      (output ?? process.stdout).write(`${JSON.stringify(line)}\n`);
    } catch {
      // Nobody is reading.
    }
  };
  const heard = (line) => {
    let said;
    try {
      said = JSON.parse(line);
    } catch {
      return;
    }
    if (said?.kind !== 'desk-code' || !/^\d{8}$/.test(said.code)) return;
    waiting?.(said.code);
  };
  try {
    // process.stdin is a stub in Electron on Windows: fd 0 itself. As a socket, not a file
    // stream: a file read waits on a thread that quitting would wait for too.
    const from =
      input ?? new Socket({ fd: 0, readable: true, writable: false });
    from.on('error', () => {});
    createInterface({ input: from }).on('line', heard);
  } catch {
    // Started by hand, with no stdin.
  }
  return {
    say,
    askCode: (ms) =>
      new Promise((resolve) => {
        const done = (code) => {
          clearTimeout(timer);
          waiting = null;
          resolve(code);
        };
        const timer = setTimeout(() => done(null), ms);
        waiting = done;
        say({ kind: 'desk-pair' });
      }),
  };
}
