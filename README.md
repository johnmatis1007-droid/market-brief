# Market brief

A personal market intelligence app: weekly healthcare and multifamily briefs built from
primary sources, with live prices from Finnhub through a small relay on Vercel.

## How it fits together

- `public/index.html` — the app page.
- `public/brief.json` — the brief's content (events, sources, coverage). Updating the brief means editing this file.
- `api/quotes.js` — returns the latest quote for every watchlist symbol. Cached for 60 seconds so many page views share one round of Finnhub calls.
- `api/stream.js` — streams live trades (Server-Sent Events) from Finnhub's WebSocket during market hours. It ends itself after ~285 s (the Vercel Hobby limit is 300 s) and the browser reconnects.
- `lib/watchlist.js` — the fixed list of symbols the relay will fetch (38 today; Finnhub's free plan allows 60 calls/min and 50 streaming symbols).

The Finnhub key lives only in Vercel's environment variables. The browser never sees it, and the endpoints only serve the fixed watchlist.

## Setup (about 10 minutes, free, no card needed)

1. **Finnhub key.** Sign up at https://finnhub.io (free plan). Copy the API key from your dashboard. Keep it private; it goes only into Vercel in step 3.
2. **Code on GitHub.** The code goes in a private GitHub repository in your account.
3. **Vercel.** Sign up at https://vercel.com with your GitHub account and choose the free Hobby plan.
   - Click **Add New → Project** and import the `market-brief` repository.
   - Framework preset: **Other**. Leave the build and output settings empty.
   - Under **Environment Variables**, add `FINNHUB_API_KEY` with your key.
   - Click **Deploy**. Your app is at the URL Vercel shows, such as `market-brief-yourname.vercel.app`.
4. Open the app. The header shows "Live prices" during market hours, or "Market closed · quotes as of …" otherwise.

## Things to know

- Vercel Hobby is for personal, non-commercial use. Finnhub's self-serve plans are for personal use too, so check the terms before sharing live prices with friends.
- Finnhub allows one streaming connection per key, so keep the app open in one tab at a time for live updates. Other tabs still get minute-by-minute quotes.
- The stream pauses when the tab is hidden, to save function time.

## Local test

```
npm install
npm test
```

The test runs both relay functions against a fake Finnhub. It needs no key and no network.
