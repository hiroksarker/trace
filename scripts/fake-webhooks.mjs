// A stand-in for Slack, Teams and any webhook receiver, used by smoke.sh and CI.
// POST /<anything> records the request and answers 200; /fail answers 500 and /gone 410.
// GET /received?path=/x lists what arrived there, newest last. DELETE /received clears it.
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4060);
let received = [];

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === '/received') {
    if (req.method === 'DELETE') received = [];
    const path = url.searchParams.get('path');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(received.filter((r) => !path || r.path === path)));
    return;
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    received.push({ path: url.pathname, headers: req.headers, body, at: new Date().toISOString() });
    if (received.length > 500) received.shift();
    if (url.pathname === '/fail') return res.writeHead(500).end('receiver is down');
    if (url.pathname === '/gone') return res.writeHead(410).end('this webhook was deleted');
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
  });
}).listen(port, () => console.log(`fake webhooks on :${port}`));
