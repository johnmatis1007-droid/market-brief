// Symbols the relay will fetch. Keep this list fixed on the server so the
// public endpoints can't be used to spend your Finnhub quota on other symbols.
// Finnhub free tier: 60 REST calls/min and 50 WebSocket symbols, so stay under ~45.
export const BENCHMARKS = ['SPY', 'QQQ', 'XLV', 'REZ'];

export const HEALTHCARE = [
  'LLY', 'JNJ', 'ABBV', 'MRK', 'PFE', 'BMY', 'AMGN', 'GILD', 'VRTX',
  'UNH', 'ELV', 'CI', 'CVS', 'HUM', 'CNC', 'MOH', 'HCA',
  'TMO', 'DHR', 'ABT', 'ISRG', 'BSX', 'SYK', 'MDT', 'ARWR',
];

export const RESIDENTIAL = ['VMRK', 'MAA', 'CPT', 'ESS', 'UDR', 'INVH', 'AMH', 'SUI', 'ELS'];

export const SYMBOLS = [...BENCHMARKS, ...HEALTHCARE, ...RESIDENTIAL];
