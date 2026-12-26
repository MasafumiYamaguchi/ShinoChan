// The desktop shell around the app's own page: it gives the app its host (globalProps and
// native modules) and turns the PC's keys and window into what a phone would say.
import { defineRoom, roomShown } from './room.js';

const config = JSON.parse(document.getElementById('config').textContent);
// Properties set before the element is defined would be lost.
await customElements.whenDefined('lynx-view');
const view = document.createElement('lynx-view');
// The window's size too: the sheets would take the monitor's (src/state/insets.ts).
// Her room takes the whole width while it is up; the rest is at most 760px (shell.css).
let roomUp = false;
const size = () => ({
  windowWidth: roomUp ? window.innerWidth : Math.min(window.innerWidth, 760),
  windowHeight: window.innerHeight,
});
// Defined before the app is there, whose page makes the element.
defineRoom((up) => {
  if (up === roomUp) return;
  roomUp = up;
  view.style.maxWidth = up ? 'none' : '';
  change(size());
});
let props = { ...config.props, ...size() };
view.globalProps = props;
const modules = [
  'LynxSetModule',
  'ShinoHost',
  'ShinoKeep',
  'ShinoClip',
  'ShinoPick',
  'ShinoUndo',
  'ShinoCost',
  'ShinoHold',
  'ShinoJob',
  'ShinoRoom',
];
view.nativeModulesMap = Object.fromEntries(
  modules.map((m) => [m, `${location.origin}/desk/modules.js?m=${m}`]),
);
view.nativeModulesInitData = Object.fromEntries(
  modules.map((m) => [m, config.key]),
);
// As on the phone: a text area as tall as its text, not two lines. The rest is for a mouse:
// words that can be selected, and bars that show where one is.
view.injectStyleRules = [
  'x-textarea::part(textarea){field-sizing:content}',
  'x-text,raw-text,x-markdown,inline-text{user-select:text!important;-webkit-user-select:text!important}',
  'x-scroll-view::-webkit-scrollbar,x-list::part(content)::-webkit-scrollbar{display:block;width:6px;height:6px}',
  'x-scroll-view::-webkit-scrollbar-thumb,x-list::part(content)::-webkit-scrollbar-thumb{background:var(--line-strong);border-radius:3px}',
];
view.setAttribute('url', `${location.origin}/desk/app/main.web.bundle`);
document.body.append(view);

const paint = (theme) => {
  document.body.className = `theme-${theme}`;
};
paint(props.theme);

let back = 0;
const change = (more) => {
  props = { ...props, ...more };
  view.updateGlobalProps(props);
};
let resized;
window.addEventListener('resize', () => {
  clearTimeout(resized);
  resized = setTimeout(() => change(size()), 150);
});
const shell = {
  // The PC's theme changed.
  theme: (theme) => change({ theme }),
  // The app's own choice, for the sides of a wide window.
  bars: paint,
  shown(on) {
    roomShown(on);
    view.sendGlobalEvent('shinoShown', [on]);
  },
  focused: () => focusBox(),
};
window.__desk = shell;

const deep = (root, selector) => {
  if (!root) return null;
  const found = root.querySelector(selector);
  if (found) return found;
  for (const node of root.querySelectorAll('*')) {
    const inside = node.shadowRoot && deep(node.shadowRoot, selector);
    if (inside) return inside;
  }
  return null;
};
const composer = () =>
  deep(view.shadowRoot, 'x-textarea#composer')?.shadowRoot?.querySelector(
    'textarea',
  );
const focused = () => {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
};
// The message box, when nothing else has the keys.
function focusBox() {
  const at = focused();
  if (!at || at === document.body || at === view) composer()?.focus();
}
window.addEventListener('focus', focusBox);
window.addEventListener(
  'keydown',
  (e) => {
    // An IME's Enter and Escape are its own.
    if (e.isComposing || e.keyCode === 229) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      view.sendGlobalEvent('shinoBack', [++back]);
    } else if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      e.composedPath().some((n) => n.id === 'composer')
    ) {
      e.preventDefault();
      e.stopPropagation();
      view.sendGlobalEvent('shinoEnter', []);
    }
  },
  true,
);

// The app is there once it has drawn something: say so, and give the box the keys.
const drawn = setInterval(() => {
  if (!view.shadowRoot?.querySelector('x-text')) return;
  clearInterval(drawn);
  fetch('/desk/api/Shell/ready', {
    method: 'POST',
    headers: { 'x-desk-key': config.key },
    body: '[]',
  });
  setTimeout(focusBox, 100);
}, 50);
