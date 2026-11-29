import { createServer, request } from 'node:http';
import { connect, type Socket } from 'node:net';

// Reproduce a preview proxy: the browser uses a random local port while Next
// receives Host: localhost:3000 and the browser's original Origin header.
export async function localPreview(upstream: string) {
  const target = new URL(upstream);
  const sockets = new Set<Socket>();
  const server = createServer((incoming, outgoing) => {
    const forwarded = request({ hostname: target.hostname, port: target.port, path: incoming.url,
      method: incoming.method, headers: { ...incoming.headers, host: target.host } }, response => {
      outgoing.writeHead(response.statusCode || 502, response.headers);
      response.pipe(outgoing);
    });
    forwarded.on('error', () => { outgoing.writeHead(502); outgoing.end(); });
    incoming.pipe(forwarded);
  });
  server.on('connection', socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
  });
  // Turbopack waits for its development WebSocket before hydrating the UI.
  server.on('upgrade', (incoming, browser, head) => {
    const socket = connect({ host: target.hostname, port: Number(target.port) }, () => {
      const headers = { ...incoming.headers, host: target.host };
      socket.write(`${incoming.method} ${incoming.url} HTTP/${incoming.httpVersion}\r\n${Object.entries(headers).map(([key, value]) => `${key}: ${value}`).join('\r\n')}\r\n\r\n`);
      if (head.length) socket.write(head);
      browser.pipe(socket); socket.pipe(browser);
    });
    socket.on('error', () => browser.destroy());
    browser.on('error', () => socket.destroy());
    browser.on('close', () => socket.destroy());
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Preview did not start');
  return { url: `http://localhost:${address.port}`, close: () => new Promise<void>((resolve, reject) => {
    for (const socket of sockets) socket.destroy();
    server.close(error => error ? reject(error) : resolve());
  }) };
}
