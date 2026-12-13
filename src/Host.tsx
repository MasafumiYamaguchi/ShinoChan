import { useEffect, useRef } from '@lynx-js/react';
import { useLocation, useNavigate } from 'react-router';

import { onBack, onHostProps } from './native/host.js';
import { resume } from './state/chat.js';
import { readInsets } from './state/insets.js';
import { restoreLink, useLink } from './state/link.js';
import { useUi } from './state/ui.js';
import { followPhone, restoreTheme } from './theme/store.js';

// What ties the app to the phone it runs on: what was kept from the last time, its theme
// and bars, and its back gesture. Renders nothing.
export function Host() {
  const nav = useNavigate();
  const { pathname, key } = useLocation();
  const here = useRef({ nav, pathname, key });
  here.current = { nav, pathname, key };
  const status = useLink((s) => s.status);

  useEffect(() => {
    void restoreTheme();
    void restoreLink();
    const stops = [
      onHostProps(() => {
        readInsets();
        followPhone();
      }),
      onBack(() => {
        const ui = useUi.getState();
        const { nav, pathname, key } = here.current;
        if (ui.sheet) ui.setSheet(null);
        else if (ui.drawer) ui.setDrawer(false);
        else if (pathname === '/') return false;
        else if (key === 'default') nav('/', { replace: true });
        else nav(-1);
        return true;
      }),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, []);

  // Connected: what was said lately is on the screen again.
  useEffect(() => {
    if (status === 'linked') void resume();
  }, [status]);
  return null;
}
