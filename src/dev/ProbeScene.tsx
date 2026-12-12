import { useEffect } from '@lynx-js/react';
import { useLocation } from 'react-router';

import { SEED, useChat } from '../state/chat.js';
import { useUi } from '../state/ui.js';
import { PROBE_ON, setProbeScene } from './probe.js';

const ROUTE_SCENE: Record<string, string> = {
  '/': 'home',
  '/chat': 'chat',
  '/voice': 'voice',
  '/companion': 'companion',
  '/settings': 'settings',
};

// Names the scene the layout probe reports: the screen, plus an overlay if one is up
// ("chat+drawer", "chat+sheet", "settings+picker-length"). A chat that is no longer the
// opening conversation (the mock's) is "chat+thread". Renders nothing.
export function ProbeScene() {
  const { pathname } = useLocation();
  const drawer = useUi((s) => s.drawer);
  const sheet = useUi((s) => s.sheet);
  const picker = useUi((s) => s.picker);
  const seeded = useChat((s) => s.messages === SEED);
  const route = ROUTE_SCENE[pathname] ?? pathname.replace(/\W+/g, '_');
  const base = route === 'chat' && !seeded ? 'chat+thread' : route;
  const scene = drawer
    ? `${base}+drawer`
    : sheet
      ? `${base}+sheet`
      : picker
        ? `${base}+picker-${picker}`
        : base;
  useEffect(() => {
    if (PROBE_ON) setProbeScene(scene);
  }, [scene]);
  return null;
}
