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
const BATCH = 4;
// Finnhub's limit in practice is lower than 60/min, so one refresh makes at most
// this many quote calls, oldest first; the rest fill in on the next refresh.
const MAX_CALLS = Number(process.env.QUOTE_MAX_CALLS ?? 20);
const GAP_MS = Number(process.env.QUOTE_GAP_MS ?? 500);

let cache = { at: 0, ttl: 0, body: null };
const lastGood = {};
const lastFetched = {};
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

  const closed = market && !market.isOpen && !market.session;
  const quotes = {};
  // While the market is closed, prices don't move: reuse what we have and only
  // fetch symbols we're missing. Missing symbols go first either way.
  const todo = SYMBOLS.filter((s) => !(closed && lastGood[s]))
    .sort((a, b) => (lastFetched[a] || 0) - (lastFetched[b] || 0))
    .slice(0, MAX_CALLS);
  for (const s of SYMBOLS) if (!todo.includes(s)) quotes[s] = lastGood[s] ?? { error: 'pending' };
  let limited = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    if (i) await sleep(GAP_MS);
    await Promise.all(todo.slice(i, i + BATCH).map(async (s) => {
      try {
        lastFetched[s] = Date.now();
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

  const ttl = closed ? CLOSED_TTL_S : OPEN_TTL_S;
  const body = { asOf: Date.now(), market, quotes: Object.fromEntries(SYMBOLS.map((s) => [s, quotes[s]])), rateLimited: limited };
  // If Finnhub throttled us, try again sooner than a full TTL but not right away.
  const incomplete = limited || SYMBOLS.some((s) => !lastGood[s]);
  cache = { at: Date.now(), ttl: incomplete ? Math.min(ttl, 60) : ttl, body };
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
