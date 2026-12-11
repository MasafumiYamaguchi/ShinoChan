import { useEffect } from '@lynx-js/react';
import { useLocation } from 'react-router';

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
// ("chat+drawer", "chat+sheet", "settings+picker-length"). Renders nothing.
export function ProbeScene() {
  const { pathname } = useLocation();
  const drawer = useUi((s) => s.drawer);
  const sheet = useUi((s) => s.sheet);
  const picker = useUi((s) => s.picker);
  const base = ROUTE_SCENE[pathname] ?? pathname.replace(/\W+/g, '_');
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
