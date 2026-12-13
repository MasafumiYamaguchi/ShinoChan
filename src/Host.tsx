import { useEffect, useRef } from '@lynx-js/react';
import { useLocation, useNavigate } from 'react-router';

import { onBack, onHostProps, onShown } from './native/host.js';
import { follow, resume } from './state/chat.js';
import { readInsets } from './state/insets.js';
import { restoreLink, setShown, useLink } from './state/link.js';
import { useUi } from './state/ui.js';
import { followPhone, restoreTheme } from './theme/store.js';

// What ties the app to the phone it runs on: what was kept from the last time, its theme
// and bars, and its back gesture. Renders nothing.
export function Host() {
  const nav = useNavigate();
  const { pathname, key } = useLocation();
  const here = useRef({ nav, pathname, key });
  here.current = { nav, pathname, key };
  const nth = useLink((s) => s.nth);
  const status = useLink((s) => s.status);
  const state = useLink((s) => s.presence.state);
  const stray = useLink((s) => s.strayTurn);

  useEffect(() => {
    void restoreTheme();
    void restoreLink();
    const stops = [
      onShown(setShown),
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

  // Connected, or she is back: what was said lately is on the screen again. An answer that
  // was still coming when the app was closed is followed to its end.
  useEffect(() => {
    if (status !== 'linked') return;
    if (stray) follow(stray);
    else if (state !== 'unreachable' && state !== 'starting') void resume();
  }, [status, nth, state, stray]);
  return null;
}
