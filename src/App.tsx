import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';

import { Home } from './screens/Home.js';
import { useTheme } from './theme/store.js';

export function App() {
  const theme = useTheme((s) => s.theme);
  return (
    <view className={`theme-${theme} app`}>
      <Home />
    </view>
  );
}
