// Local test: runs both relay functions against a fake Finnhub (no key, no network).
import http from 'node:http';
import { WebSocketServer } from 'ws';
import assert from 'node:assert/strict';
import { SYMBOLS } from '../lib/watchlist.js';

const rest = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  assert.equal(u.searchParams.get('token'), 'test-key');
  res.setHeader('Content-Type', 'application/json');
  if (u.pathname.endsWith('/stock/market-status')) return res.end(JSON.stringify({ isOpen: true, session: 'regular' }));
  const s = u.searchParams.get('symbol');
  res.end(JSON.stringify({ c: 100 + s.length, d: 1, dp: 1, pc: 99 + s.length, h: 0, l: 0, t: 1765500000 }));
}).listen(0);
const wss = new WebSocketServer({ port: 0 });
wss.on('connection', (ws, req) => {
  assert.ok(req.url.includes('token=test-key'));
  const subs = [];
  ws.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'subscribe') subs.push(x.symbol); });
  const t = setInterval(() => ws.send(JSON.stringify({ type: 'trade', data: subs.slice(0, 5).map((s) => ({ s, p: 123.45, t: Date.now(), v: 1 })) })), 300);
  ws.on('close', () => clearInterval(t));
});
await new Promise((r) => setTimeout(r, 100));
process.env.FINNHUB_REST_URL = `http://127.0.0.1:${rest.address().port}`;
process.env.FINNHUB_WS_URL = `ws://127.0.0.1:${wss.address().port}`;
process.env.STREAM_LIFETIME_MS = '2500';

const quotes = await import('../api/quotes.js');
const stream = await import('../api/stream.js');

// 1. No key: refuses cleanly
delete process.env.FINNHUB_API_KEY;
assert.equal((await quotes.GET()).status, 503);
assert.equal((await stream.GET(new Request('http://x/api/stream'))).status, 503);

// 2. Quotes snapshot
process.env.FINNHUB_API_KEY = 'test-key';
const r = await quotes.GET();
const text = await r.text();
assert.equal(r.status, 200);
assert.ok(!text.includes('test-key'), 'key must not leak');
const body = JSON.parse(text);
assert.equal(Object.keys(body.quotes).length, SYMBOLS.length);
assert.ok(SYMBOLS.every((s) => typeof body.quotes[s].price === 'number'));
assert.equal(body.market.isOpen, true);
assert.match(r.headers.get('cache-control'), /s-maxage=60/);
console.log(`quotes ok: ${SYMBOLS.length} symbols`);

// 3. Stream: trades arrive, then it closes itself for reconnect
const sr = await stream.GET(new Request('http://x/api/stream'));
assert.match(sr.headers.get('content-type'), /text\/event-stream/);
const out = await sr.text();
assert.ok(out.includes('event: status\ndata: {"state":"live"}'));
assert.ok(out.includes('event: trades'));
assert.ok(out.includes('"reconnect"'));
assert.ok(!out.includes('test-key'));
console.log('stream ok:', (out.match(/event: trades/g) || []).length, 'trade batches');

rest.close(); wss.close();
console.log('all tests passed');
