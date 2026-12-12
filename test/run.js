// Local test: runs both relay functions against a fake Finnhub (no key, no network).
import http from 'node:http';
import { WebSocketServer } from 'ws';
import assert from 'node:assert/strict';
import { SYMBOLS } from '../lib/watchlist.js';

let throttle = false, marketOpen = true, quoteCalls = 0;
const rest = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  assert.equal(u.searchParams.get('token'), 'test-key');
  res.setHeader('Content-Type', 'application/json');
  if (u.pathname.endsWith('/stock/market-status')) return res.end(JSON.stringify({ isOpen: marketOpen, session: marketOpen ? 'regular' : null }));
  quoteCalls++;
  if (throttle) { res.statusCode = 429; return res.end('{}'); }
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
process.env.QUOTE_GAP_MS = '0';
process.env.QUOTE_MAX_CALLS = '100';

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

// 2b. Rate limited on refresh: keeps last good prices, marked stale
throttle = true; quotes.__test.expire();
const r2 = await (await quotes.GET()).json();
assert.equal(r2.rateLimited, SYMBOLS.length);
assert.ok(SYMBOLS.every((s) => typeof r2.quotes[s].price === 'number' && r2.quotes[s].stale));
throttle = false;
console.log('rate-limit fallback ok');

// 2c. Market closed: longer cache
marketOpen = false; quotes.__test.expire(); quoteCalls = 0;
const r3 = await quotes.GET();
assert.match(r3.headers.get('cache-control'), /s-maxage=600/);
assert.equal(quoteCalls, 0, 'closed market reuses cached quotes');
assert.equal(Object.keys((await r3.json()).quotes).length, SYMBOLS.length);
marketOpen = true;
console.log('closed-market cache ok');

// 3. Stream: trades arrive, then it closes itself for reconnect
const sr = await stream.GET(new Request('http://x/api/stream'));
assert.match(sr.headers.get('content-type'), /text\/event-stream/);
const out = await sr.text();
assert.ok(out.includes('event: status\ndata: {"state":"live"}'));
assert.ok(out.includes('event: trades'));
assert.ok(out.includes('"reconnect"'));
assert.ok(!out.includes('test-key'));
console.log('stream ok:', (out.match(/event: trades/g) || []).length, 'trade batches');

// 4. Call cap: a refresh makes at most QUOTE_MAX_CALLS calls; the next one fills in
process.env.QUOTE_MAX_CALLS = '20';
const q2 = await import('../api/quotes.js?cap');
quoteCalls = 0;
const c1 = await (await q2.GET()).json();
assert.equal(quoteCalls, 20);
assert.equal(SYMBOLS.filter((s) => c1.quotes[s].price != null).length, 20);
q2.__test.expire(); quoteCalls = 0;
const c2 = await (await q2.GET()).json();
assert.equal(quoteCalls, 20);
assert.ok(SYMBOLS.every((s) => c2.quotes[s].price != null));
console.log('call cap ok');

rest.close(); wss.close();
console.log('all tests passed');
