import { networkInterfaces } from 'node:os';

import { pluginQRCode } from '@lynx-js/qrcode-rsbuild-plugin';
import { pluginReactLynx } from '@lynx-js/react-rsbuild-plugin';
import { defineConfig } from '@rsbuild/core';
import { pluginTypeCheck } from '@rsbuild/plugin-type-check';

// Virtual adapters a phone cannot reach (WSL / Hyper-V, Docker, VM software).
const VIRTUAL_ADAPTER =
  /vEthernet|WSL|Hyper-V|Docker|VirtualBox|VMware|Loopback/i;

function isTailscale(ip: string): boolean {
  // Tailscale hands out addresses from 100.64.0.0/10.
  const [a, b] = ip.split('.').map(Number);
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}

function isPrivateLan(ip: string): boolean {
  return (
    ip.startsWith('192.168.') ||
    ip.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
  );
}

// The address the dev server binds to and puts in the QR code.
// The dev tooling picks the first non-loopback IPv4 when unset, which on Windows is often
// the WSL adapter (172.x) that a phone cannot reach.
// Order: SHINOCHAN_DEV_HOST, then Tailscale (reachable from the phone anywhere),
// then the home LAN.
function devHost(): string | undefined {
  const fromEnv = process.env['SHINOCHAN_DEV_HOST'];
  if (fromEnv) return fromEnv;
  const ipv4 = Object.entries(networkInterfaces())
    .filter(([name]) => !VIRTUAL_ADAPTER.test(name))
    .flatMap(([, addrs]) => addrs ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
  return ipv4.find(isTailscale) ?? ipv4.find(isPrivateLan);
}

export default defineConfig({
  source: {
    entry: {
      main: './src/index.tsx',
    },
  },
  server: {
    host: devHost(),
  },
  plugins: [
    pluginQRCode({
      schema(url) {
        // We use `?fullscreen=true` to open the page in LynxExplorer in full screen mode
        return `${url}?fullscreen=true`;
      },
    }),
    pluginReactLynx({
      // Web-like defaults: flex layout and inherited text styles (font, color, line-height).
      defaultDisplayLinear: false,
      enableCSSInheritance: true,
      // lynx-ui (Sheet, Switch, ...) runs its gestures on the new gesture system.
      enableNewGesture: true,
    }),
    pluginTypeCheck(),
  ],
});
