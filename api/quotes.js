// GET /api/quotes : a snapshot of the latest quote for every watchlist symbol.
// The Finnhub key stays on the server. Finnhub's free plan allows 60 calls a
// minute and one snapshot costs ~39, so this function:
//  - caches the snapshot (1 min while the market is open, 10 min when closed),
//  - keeps the last good quote for a symbol if a refresh gets rate limited,
//  - paces its calls instead of firing them all at once.
import { SYMBOLS } from '../lib/watchlist.js';
import { json } from '../lib/http.js';

const REST = process.env.FINNHUB_REST_URL || 'https://finnhub.io/api/v1';
const OPEN_TTL_S = 60;
const CLOSED_TTL_S = 600;
const BATCH = 8;
const GAP_MS = Number(process.env.QUOTE_GAP_MS ?? 300);

let cache = { at: 0, ttl: 0, body: null };
const lastGood = {};
let inflight = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function finnhub(path, key) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${REST}${path}${sep}token=${encodeURIComponent(key)}`);
  if (r.status === 429) throw Object.assign(new Error('rate_limited'), { code: 'rate_limited' });
  if (!r.ok) throw Object.assign(new Error('bad_status'), { code: 'http_' + r.status });
  return r.json();
}

async function refresh(key) {
  let market = cache.body?.market ?? null;
  try {
    const m = await finnhub('/stock/market-status?exchange=US', key);
    market = { isOpen: !!m.isOpen, session: m.session || null };
  } catch { /* keep the previous status */ }

  const quotes = {};
  let limited = 0;
  for (let i = 0; i < SYMBOLS.length; i += BATCH) {
    if (i) await sleep(GAP_MS);
    await Promise.all(SYMBOLS.slice(i, i + BATCH).map(async (s) => {
      try {
        const q = await finnhub(`/quote?symbol=${encodeURIComponent(s)}`, key);
        if (q && typeof q.c === 'number' && q.t) {
          lastGood[s] = { price: q.c, change: q.d, pct: q.dp, prevClose: q.pc, high: q.h, low: q.l, time: q.t * 1000 };
          quotes[s] = lastGood[s];
        } else {
          quotes[s] = lastGood[s] ?? { error: 'no_data' };
        }
      } catch (e) {
        if (e.code === 'rate_limited') limited++;
        quotes[s] = lastGood[s] ? { ...lastGood[s], stale: true } : { error: e.code || 'fetch_failed' };
      }
    }));
  }

  const ttl = market && !market.isOpen && !market.session ? CLOSED_TTL_S : OPEN_TTL_S;
  const body = { asOf: Date.now(), market, quotes, rateLimited: limited };
  // If Finnhub throttled us, try again sooner than a full TTL but not right away.
  cache = { at: Date.now(), ttl: limited ? Math.min(ttl, 90) : ttl, body };
  return cache;
}

export async function GET() {
  const key = process.env.FINNHUB_API_KEY;
  if (!key) return json({ error: 'missing_key', message: 'FINNHUB_API_KEY is not set in Vercel.' }, 503);

  if (!cache.body || Date.now() - cache.at >= cache.ttl * 1000) {
    // One refresh at a time per instance, so simultaneous visitors share it.
    inflight ??= refresh(key).finally(() => { inflight = null; });
    await inflight;
  }
  const ttl = cache.ttl;
  return json(cache.body, 200, `public, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}`);
}

// Used by test/run.js only.
export const __test = { expire() { cache.at = 0; } };
