import { create } from 'zustand';

import { hostProps } from '../native/host.js';

// What the phone's bars cover at the top and the bottom. In Lynx Explorer the page cannot
// know: the design's own 40px at the top, and nothing more at the bottom.
const read = () => {
  const props = hostProps();
  return props
    ? {
        top: props.safeAreaTop + 4,
        bottom: Math.max(0, props.safeAreaBottom - 16),
      }
    : { top: 40, bottom: 0 };
};

export const useInsets = create(read);
export const readInsets = () => {
  useInsets.setState(read());
  useSheetScreen.setState(readScreen(), true);
};

// The sheets (lynx-ui) size themselves by the screen's size, which in a PC's window is the
// monitor's: the host says the window's. Nothing on a phone.
const readScreen = (): { screenWidth?: number; screenHeight?: number } => {
  const props = hostProps();
  return props?.windowWidth && props.windowHeight
    ? { screenWidth: props.windowWidth, screenHeight: props.windowHeight }
    : {};
};
export const useSheetScreen = create(readScreen);
