/** SDD 5.6.1, 6.1.2: the session cookie and its path (the API only, never the web pages). */
export const SESSION_COOKIE = 'vz_session';

/** The flags of vz_session, the same when it is set (login) and cleared (logout). */
export const SESSION_COOKIE_FLAGS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/api',
} as const;

/**
 * The value of one cookie in a Cookie request header, or undefined. Only the first cookie with that
 * name counts; a value that is not valid percent-encoding counts as missing.
 */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    const value =
      raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2 ? raw.slice(1, -1) : raw;
    try {
      return decodeURIComponent(value) || undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
