import { useSheetSurface } from '@lynx-js/lynx-ui';

import { useInsets } from '../state/insets.js';

// Bottom sheets float 8px off the left, right and bottom edges with every corner
// round. Placed by the surface (a margin on the content would push it off screen
// on the right).
const RADIUS = 36;

export const FIT = ['fit'];

export function useFloatingSurface() {
  const { bottom } = useInsets();
  return useSheetSurface({
    frame: { insets: { left: 8, right: 8, bottom: 8 + bottom } },
    cornerRadius: RADIUS,
  });
}
