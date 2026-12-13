// Her pictures as data URIs, put in by rsbuild.config.ts from src/assets/art/ (git-ignored):
// shino-icon.jpg (352px) and shino-icon-small.jpg (132px, for the 28 and 40 avatars, which
// repeat along a conversation). Empty where the files are not there.
declare const __SHINO_ICON__: string | undefined;
declare const __SHINO_ICON_SMALL__: string | undefined;

export const SHINO_ICON =
  typeof __SHINO_ICON__ === 'string' ? __SHINO_ICON__ : '';
export const SHINO_ICON_SMALL =
  typeof __SHINO_ICON_SMALL__ === 'string' ? __SHINO_ICON_SMALL__ : '';
