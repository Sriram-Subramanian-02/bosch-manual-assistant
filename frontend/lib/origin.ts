// Next's internal request URL can use localhost behind a reverse proxy.
// Match the browser Origin against the HTTP Host actually requested instead.
export function sameOrigin(origin: string | null, host: string | null): boolean {
  if (!origin || !host) return false;
  try {
    const url = new URL(origin);
    return ['http:', 'https:'].includes(url.protocol) && url.origin === origin && url.host === host;
  } catch { return false; }
}
