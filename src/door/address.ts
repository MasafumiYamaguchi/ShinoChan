// Where the PC is, as typed: a host name, with or without https:// and a port.
// Returns the base URL, or null when it is not one. Always https, except for this very
// device (a stand-in server behind `adb reverse`, the tests): the token goes in every request.
export function parsePlace(typed: string): string | null {
  const m =
    /^(?:(https?):\/\/)?([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?\/*$/i.exec(
      typed.trim(),
    );
  if (!m) return null;
  const host = (m[2] ?? '').toLowerCase();
  const here = host === '127.0.0.1' || host === 'localhost';
  const scheme = m[1]?.toLowerCase() ?? 'https';
  if (scheme === 'http' && !here) return null;
  if (!here && !host.includes('.')) return null;
  if (m[3] && Number(m[3]) > 65535) return null;
  return `${scheme}://${host}${m[3] ? `:${Number(m[3])}` : ''}`;
}

// The digits of a pairing code, whatever came with them (spaces, full-width digits).
export function codeDigits(typed: string): string {
  return typed
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\D/g, '')
    .slice(0, 8);
}

// 48291706 -> "4829 1706", as the PC shows it.
export const groupCode = (digits: string) =>
  digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits;
