import { useEffect } from '@lynx-js/react';
import { useLocation } from 'react-router';

import { useUi } from '../state/ui.js';
import { PROBE_ON, setProbeScene } from './probe.js';
import { requestedScene, sceneRoute } from './startScene.js';

// Names the scene the layout probe reports: the start scene while the app is still on
// its route (its overlay counts once it is up), else the route. Renders nothing.
export function ProbeScene() {
  const { pathname } = useLocation();
  const overlay = useUi((s) =>
    s.drawer ? 'drawer' : s.sheet ? 'sheet' : s.picker ? 'picker-theme' : '',
  );
  const wanted = requestedScene();
  const [screen = '', part = ''] = wanted.split('+');
  const isOverlay = /^(drawer|sheet|picker-theme)$/.test(part);
  const route = pathname.replace(/\W+/g, '_');
  const base =
    wanted && sceneRoute(wanted) === pathname
      ? isOverlay
        ? screen
        : wanted
      : `at${route}`;
  const scene = overlay ? `${base}+${overlay}` : base;
  useEffect(() => {
    if (PROBE_ON) setProbeScene(scene);
  }, [scene]);
  return null;
}
