// The shell's two pages, made per load: the app's, and the plain one while it is not paired.

const WEIGHTS = {
  400: 'Regular',
  500: 'Medium',
  700: 'Bold',
  800: 'ExtraBold',
};
// The bundle's own font URLs do not load in a browser: give the families to the page.
export const fontFaces = (base) =>
  Object.entries(WEIGHTS)
    .map(
      ([weight, name]) =>
        `@font-face{font-family:"ShinoRounded-${weight}";src:url("${base}MPLUSRounded1c-${name}.subset.ttf")}`,
    )
    .join('');

// Everything from here only: no other origin, no plugins, no frames of others. Lynx's web
// platform needs blob: scripts, inline styles, new Function in its worker, and wasm.
export const csp = (nonce) =>
  [
    "default-src 'none'",
    `script-src 'self' blob: 'nonce-${nonce}' 'unsafe-eval' 'wasm-unsafe-eval'`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' blob:",
    "img-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "connect-src 'self' data: blob:",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

const asText = (s) =>
  String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const json = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

const page = ({ nonce, config, head, body, theme }) =>
  `<!doctype html>
<html lang="ja"><meta charset="utf-8"><title>しの</title>
<link rel="stylesheet" href="/desk/tokens.css">
<style>${fontFaces('/desk/fonts/')}</style>
<link rel="stylesheet" href="/desk/shell.css">
<link rel="stylesheet" href="/desk/room.css">
${head}
<body class="theme-${theme}">${body}
<script type="application/json" id="config">${json(config)}</script>
</body></html>`.replace(/<script(?![^>]*json)/g, `<script nonce="${nonce}"`);

export const appPage = ({ nonce, key, props }) =>
  page({
    nonce,
    theme: props.theme,
    config: { key, props },
    head: `<link rel="stylesheet" href="/static/css/client.css">
<script type="module" src="/static/js/client.js"></script>`,
    body: '<script type="module" src="/desk/app.js"></script>',
  });

export const connectPage = ({ nonce, key, theme, state }) =>
  page({
    nonce,
    theme,
    config: { key },
    head: '',
    body: `<main class="connect"><img class="face" src="/desk/icon.jpg" alt="">${
      state.kind === 'failed'
        ? `<p class="big">しのにつながりませんでした</p><p class="cause">${asText(state.cause)}</p><button id="again" type="button">再試行</button>`
        : '<p class="big">しのにつないでいます…</p>'
    }</main><script type="module" src="/desk/connect.js"></script>`,
  });
