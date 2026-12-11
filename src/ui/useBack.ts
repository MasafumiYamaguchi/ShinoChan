import { useLocation, useNavigate } from 'react-router';

// Back, or to a fallback when this screen is the first entry (MemoryRouter clamps
// nav(-1) there, so the button would do nothing: deep links, tests).
export function useBack(fallback = '/'): () => void {
  const nav = useNavigate();
  const { key } = useLocation();
  return () => {
    if (key === 'default') nav(fallback, { replace: true });
    else nav(-1);
  };
}
