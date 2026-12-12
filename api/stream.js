// GET /api/stream : live trade prices as Server-Sent Events.
// The function holds one Finnhub WebSocket and forwards the latest price per
// symbol once a second. Vercel's Hobby plan ends a function after 300s, so the
// stream closes itself at ~285s and the browser's EventSource reconnects.
import { SYMBOLS } from '../lib/watchlist.js';
import { json } from '../lib/http.js';

const WS_URL = process.env.FINNHUB_WS_URL || 'wss://ws.finnhub.io';
const LIFETIME_MS = Number(process.env.STREAM_LIFETIME_MS || 285_000);
const SET = new Set(SYMBOLS);

export async function GET(request) {
  const key = process.env.FINNHUB_API_KEY;
  if (!key) return json({ error: 'missing_key' }, 503);
  const enc = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(ctrl) {
      let closed = false;
      const latest = new Map();
      const write = (text) => { if (!closed) { try { ctrl.enqueue(enc.encode(text)); } catch { /* gone */ } } };
      const send = (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

      const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(key)}`);
      const flush = setInterval(() => {
        if (latest.size) { send('trades', Object.fromEntries(latest)); latest.clear(); }
      }, 1000);
      const ping = setInterval(() => write(': ping\n\n'), 15_000);
      const end = setTimeout(() => { send('status', { state: 'reconnect' }); cleanup(); }, LIFETIME_MS);

      cleanup = () => {
        if (closed) return;
        clearInterval(flush); clearInterval(ping); clearTimeout(end);
        try { ws.close(); } catch { /* ignore */ }
        closed = true;
        try { ctrl.close(); } catch { /* ignore */ }
      };

      write('retry: 3000\n\n');
      ws.addEventListener('open', () => {
        for (const s of SYMBOLS) ws.send(JSON.stringify({ type: 'subscribe', symbol: s }));
        send('status', { state: 'live' });
      });
      ws.addEventListener('message', (e) => {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.type === 'trade' && Array.isArray(m.data)) {
          for (const t of m.data) if (SET.has(t.s) && typeof t.p === 'number') latest.set(t.s, { price: t.p, time: t.t });
        } else if (m.type === 'error') {
          send('status', { state: 'error', message: String(m.msg || 'Finnhub error').slice(0, 200) });
        }
      });
      ws.addEventListener('error', () => { send('status', { state: 'error', message: 'Price feed connection failed' }); cleanup(); });
      ws.addEventListener('close', () => { send('status', { state: 'closed' }); cleanup(); });
      request.signal?.addEventListener('abort', () => cleanup());
    },
    cancel() { cleanup(); },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
