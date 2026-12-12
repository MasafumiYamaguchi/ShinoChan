import { useEffect, useRef } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { useChat } from '../state/chat.js';
import { useUi } from '../state/ui.js';
import { PROBE_ON } from './probe.js';

// Dev builds only: open the app straight at a scene given in the bundle URL
// (…main.lynx.bundle?scene=chat%2Bdrawer). Lynx Explorer passes URL query items in
// lynx.__globalProps. The Maestro tour uses this instead of tapping through the app:
// Lynx's accessibility labels are not in the tree Maestro sees.

const ROUTES = new Map<string, string>([
  ['home', '/'],
  ['chat', '/chat'],
  ['voice', '/voice'],
  ['companion', '/companion'],
  ['settings', '/settings'],
]);

function requestedScene(): string | null {
  if (!PROBE_ON) return null;
  const raw = (lynx.__globalProps as { scene?: unknown } | undefined)?.scene;
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// The route to start at ("/" without a scene).
function startPath(): string {
  const scene = requestedScene();
  return (scene && ROUTES.get(scene.split('+')[0] ?? '')) || '/';
}

// The overlay to open once the screen is up, if the scene names one.
function openStartOverlay() {
  const [screen, overlay] = requestedScene()?.split('+') ?? [];
  const ui = useUi.getState();
  if (screen === 'chat' && overlay === 'thread') sendTwo();
  else if (overlay === 'drawer') ui.setDrawer(true);
  else if (overlay === 'sheet') ui.setSheet(true);
  else if (screen === 'settings' && overlay === 'picker-length')
    ui.setPicker('length');
  else if (screen === 'settings' && overlay === 'picker-theme')
    ui.setPicker('theme');
}

// chat+thread: two more exchanges through the real send path (her reply streams in and
// is committed into the same cell), so the spacing between messages can be measured.
function sendTwo() {
  const chat = useChat.getState();
  chat.send('ただいま');
  const again = () => {
    if (useChat.getState().streaming) setTimeout(again, 200);
    else useChat.getState().send('ありがとう');
  };
  setTimeout(again, 200);
}

// Goes to the requested scene once, after the first render (in an effect, so the first
// screen is the same on both of Lynx's threads). Renders nothing.
export function StartScene() {
  const nav = useNavigate();
  // Once per app start: nav changes identity with every route change, and a rerun
  // would pull the app back to the start scene.
  const navRef = useRef(nav);
  navRef.current = nav;
  useEffect(() => {
    // Not in this effect directly: react-router ignores navigate() until its own layout
    // effect has run, which on Lynx comes after this one.
    const go = setTimeout(() => {
      const path = startPath();
      if (path !== '/') navRef.current(path, { replace: true });
    }, 0);
    // Let the screen mount before a sheet opens over it.
    const open = setTimeout(openStartOverlay, 300);
    return () => {
      clearTimeout(go);
      clearTimeout(open);
    };
  }, []);
  return null;
}
