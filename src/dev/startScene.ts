import { useEffect, useRef } from '@lynx-js/react';
import { useNavigate } from 'react-router';

import { useUi } from '../state/ui.js';
import { useTheme } from '../theme/store.js';
import { PROBE_ON } from './probe.js';
import { SAMPLE_DAY, SAMPLE_THREAD, SAMPLES, showSample } from './samples.js';

// Dev builds only: open the app straight at a scene given in the bundle URL
// (…main.lynx.bundle?scene=chat%2Bthinking). Lynx Explorer passes URL query items in
// lynx.__globalProps. The Maestro tour uses this instead of tapping through the app:
// Lynx's accessibility labels are not in the tree Maestro sees.
// …&dark=1 opens it in the dark theme.
// The scenes of the conversation are in samples.ts; the others are below.

const ROUTES = new Map<string, string>([
  ['companion', '/companion'],
  ['settings', '/settings'],
  ['undos', '/undos'],
  ['holds', '/holds'],
  ['jobs', '/jobs'],
  ['self', '/self'],
  ['selfpaused', '/self'],
  ['selfoff', '/self'],
  ['selfempty', '/self'],
  ['thread', `/self/${SAMPLE_THREAD}`],
  ['threaddone', `/self/${SAMPLE_THREAD}`],
  ['cost', '/cost'],
  ['cost+stopped', '/cost'],
  ['trash', '/apps/trash'],
  ['search', '/search'],
  ['history', `/history/${SAMPLE_DAY}`],
]);

function query(name: string): string {
  if (!PROBE_ON) return '';
  const raw = (
    lynx.__globalProps as unknown as Record<string, unknown> | undefined
  )?.[name];
  if (typeof raw !== 'string') return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// The PC's address to start with (…?door=http%3A%2F%2F127.0.0.1%3A47100), so it need not
// be typed on the phone at every try.
export const startPlace = () => query('door');

export const requestedScene = () => query('scene');

// The route a scene is at.
export const sceneRoute = (scene: string) =>
  ROUTES.get(scene.split('+')[0] ?? '') ?? '/';

// The overlay to open once the screen is up, if the scene names one.
function openStartOverlay() {
  const overlay = requestedScene().split('+')[1];
  const ui = useUi.getState();
  if (overlay === 'drawer') ui.setDrawer(true);
  else if (overlay === 'picker-theme') ui.setSheet('theme');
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
    if (query('dark')) useTheme.getState().setMode('dark');
    const scene = requestedScene();
    if (!scene) return;
    // Not in this effect directly: react-router ignores navigate() until its own layout
    // effect has run, which on Lynx comes after this one.
    const go = setTimeout(() => {
      showSample(scene in SAMPLES ? scene : (scene.split('+')[0] ?? ''));
      const path = sceneRoute(scene);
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
