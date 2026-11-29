// Next's internal request URL can use localhost behind a reverse proxy.
// Match the browser Origin against the HTTP Host actually requested instead.
export function isLoopbackOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    return ['http:', 'https:'].includes(url.protocol) && url.origin === origin &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch { return false; }
}

export function sameOrigin(origin: string | null, host: string | null, development = process.env.NODE_ENV === 'development'): boolean {
  if (!origin || !host) return false;
  try {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) return false;
    return url.host === host || (development && isLoopbackOrigin(origin) && isLoopbackOrigin(`http://${host}`));
  } catch { return false; }
}
