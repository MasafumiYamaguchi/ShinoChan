import { networkInterfaces } from 'node:os';

// Virtual adapters a phone cannot reach (WSL / Hyper-V, Docker, VM software).
const VIRTUAL_ADAPTER =
  /vEthernet|WSL|Hyper-V|Docker|VirtualBox|VMware|Loopback/i;

function isTailscale(ip) {
  // Tailscale hands out addresses from 100.64.0.0/10.
  const [a, b] = ip.split('.').map(Number);
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}

function isPrivateLan(ip) {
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
export function devHost() {
  const fromEnv = process.env.SHINOCHAN_DEV_HOST;
  if (fromEnv) return fromEnv;
  const ipv4 = Object.entries(networkInterfaces())
    .filter(([name]) => !VIRTUAL_ADAPTER.test(name))
    .flatMap(([, addrs]) => addrs ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
  return ipv4.find(isTailscale) ?? ipv4.find(isPrivateLan);
}

// Fixed, so the layout probe's URL (baked into the dev bundle) and the Maestro flows agree.
export const DEV_PORT = 3100;
