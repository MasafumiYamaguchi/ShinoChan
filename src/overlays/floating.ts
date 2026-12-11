import { useSheetSurface } from '@lynx-js/lynx-ui';

// Bottom sheets float 8px off the left, right and bottom edges with every corner
// round. Placed by the surface (a margin on the content would push it off screen
// on the right).
const FRAME = { insets: { left: 8, right: 8, bottom: 8 } };
const RADIUS = 36;

export const FIT = ['fit'];

export function useFloatingSurface() {
  return useSheetSurface({ frame: FRAME, cornerRadius: RADIUS });
}
