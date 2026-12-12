// GET /api/quotes : a snapshot of the latest quote for every watchlist symbol.
// The Finnhub key stays on the server. The CDN caches the answer for 60 seconds,
// so many page views share one round of Finnhub calls.
import { SYMBOLS } from '../lib/watchlist.js';
import { json } from '../lib/http.js';

const REST = process.env.FINNHUB_REST_URL || 'https://finnhub.io/api/v1';
const TTL_MS = 55_000;
let cache = { at: 0, body: null };

async function finnhub(path, key) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${REST}${path}${sep}token=${encodeURIComponent(key)}`);
  if (r.status === 429) throw Object.assign(new Error('rate_limited'), { code: 'rate_limited' });
  if (!r.ok) throw Object.assign(new Error('bad_status'), { code: 'http_' + r.status });
  return r.json();
}

export async function GET() {
  const key = process.env.FINNHUB_API_KEY;
  if (!key) return json({ error: 'missing_key', message: 'FINNHUB_API_KEY is not set in Vercel.' }, 503);
  if (cache.body && Date.now() - cache.at < TTL_MS) {
    return json(cache.body, 200, 'public, s-maxage=60, stale-while-revalidate=120');
  }

  const quotes = {};
  // Batches of 10 keep the burst well under the 60 calls/min limit.
  for (let i = 0; i < SYMBOLS.length; i += 10) {
    await Promise.all(SYMBOLS.slice(i, i + 10).map(async (s) => {
      try {
        const q = await finnhub(`/quote?symbol=${encodeURIComponent(s)}`, key);
        quotes[s] = q && typeof q.c === 'number' && q.t
          ? { price: q.c, change: q.d, pct: q.dp, prevClose: q.pc, high: q.h, low: q.l, time: q.t * 1000 }
          : { error: 'no_data' };
      } catch (e) {
        quotes[s] = { error: e.code || 'fetch_failed' };
      }
    }));
  }

  let market = null;
  try {
    const m = await finnhub('/stock/market-status?exchange=US', key);
    market = { isOpen: !!m.isOpen, session: m.session || null };
  } catch { /* optional */ }

  const body = { asOf: Date.now(), market, quotes };
  cache = { at: Date.now(), body };
  return json(body, 200, 'public, s-maxage=60, stale-while-revalidate=120');
}
