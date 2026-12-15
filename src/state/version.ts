// This build, for the settings screen (scripts/version.mjs defines both in a build; tests
// and other tools that load the source without it see the fallbacks).
declare const __APP_VERSION__: string | undefined;
declare const __APP_BUILD__: string | undefined;

export const APP_VERSION =
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '?';
export const APP_BUILD = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : '';
