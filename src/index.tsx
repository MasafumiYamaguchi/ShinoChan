import '@lynx-js/preact-devtools';
import '@lynx-js/react/debug';
import { root } from '@lynx-js/react';
import { MemoryRouter } from 'react-router';

import { App } from './App.js';

root.render(
  <MemoryRouter>
    <App />
  </MemoryRouter>,
);

if (import.meta.webpackHot) {
  import.meta.webpackHot.accept();
}
