/* Market Sniper relay. Kalshi doesn't let web pages read its public prices, so this passes them along to one page.
   It is read-only: no login, no keys, nothing stored, and it can only ask Kalshi the five questions below. */
const API = 'https://api.elections.kalshi.com/trade-api/v2/markets', PAGE = 'https://demonfuel14-prog.github.io';
const COINS = ['BTC', 'ETH', 'XRP', 'BNB', 'ZEC'], saved = new Map();
const sec = s => Date.parse(s) / 1e3, cents = v => Math.round((+v || 0) * 1000) / 10;
async function kalshi(path, keep, part = 'markets') {
  const o = saved.get(path); if (o && Date.now() - o.at < keep * 1e3) return o.val;
  let r; for (let k = 0; k < 3; k++) { r = await fetch(API + path, { headers: { accept: 'application/json', 'user-agent': 'fifteen-personal' }, signal: AbortSignal.timeout(6000) }); if (r.status !== 429) break; await new Promise(d => setTimeout(d, 300 + 500 * k)) } // busy: ask again shortly
  if (!r.ok) throw Error('kalshi ' + r.status);
  const val = (async () => (await r.json())[part] || [])(); if (saved.size > 100) saved.clear(); saved.set(path, { at: Date.now(), val }); return val;
}
async function current(coin) { const L = (await kalshi(`?series_ticker=KX${coin}15M&limit=5&status=open`, 1.2)).filter(m => sec(m.close_time) * 1e3 > Date.now()); return L.sort((a, b) => sec(a.close_time) - sec(b.close_time))[0] }
const routes = {
  async '/kalshi'(coin) { const m = await current(coin); return m ? { close: sec(m.close_time), line: m.floor_strike, up: cents(m.yes_ask_dollars), down: cents(m.no_ask_dollars) } : {} },
  async '/odds'(coin) { const m = await current(coin); if (!m) return []; const e = sec(m.close_time), g = await kalshi(`/candlesticks?market_tickers=${m.ticker}&start_ts=${e - 900}&end_ts=${e}&period_interval=1`, 20); return (g[0]?.candlesticks || []).filter(c => c.end_period_ts * 1e3 <= Date.now()).map(c => [c.end_period_ts, Math.round(50 * (+c.yes_bid.close_dollars + +c.yes_ask.close_dollars))]) },
  async '/result'(coin, q) { const t = +q.get('close'); if (!Number.isInteger(t) || t < 17e8) return { result: '' }; const g = (await kalshi(`?series_ticker=KX${coin}15M&limit=5&min_close_ts=${t - 1}&max_close_ts=${t + 1}`, 5)).find(m => sec(m.close_time) === t); return { result: g?.result || '' } },
  async '/results'(coin, q) { const a = +q.get('from'), b = +q.get('to'); if (!Number.isInteger(a) || !Number.isInteger(b) || a < 17e8 || b < a || b - a > 172800) return []; const g = await kalshi(`?series_ticker=KX${coin}15M&limit=200&min_close_ts=${a - 1}&max_close_ts=${b + 1}`, 10); return g.filter(m => m.result === 'yes' || m.result === 'no').map(m => [sec(m.close_time), m.result === 'yes' ? 1 : 0]) },
  async '/big'(coin) {
    const m = await current(coin); if (!m) return []; const G = new Map;
    for (const t of await kalshi(`/trades?ticker=${m.ticker}&limit=1000`, 8, 'trades')) { const up = (t.taker_outcome_side || t.taker_side) === 'yes', k = t.created_time.slice(0, 21) + up, g = G.get(k) || { n: 0, usd: 0, up, at: t.created_time }; g.n += +t.count_fp; g.usd += t.count_fp * (up ? t.yes_price_dollars : t.no_price_dollars); G.set(k, g) }
    return [...G].map(([k, g]) => ({ id: m.ticker + k, t: Date.parse(g.at.slice(0, 19) + 'Z'), up: g.up, usd: Math.round(g.usd), c: Math.round(100 * g.usd / g.n) })).filter(b => b.usd >= (coin === 'BTC' ? 5000 : 2000) && b.c >= 20 && b.c <= 80);
  }
};
export default {
  async fetch(req) {
    const u = new URL(req.url), from = req.headers.get('Origin'), h = { 'content-type': 'application/json', 'cache-control': 'no-store', vary: 'Origin', ...(from === PAGE ? { 'access-control-allow-origin': PAGE } : {}) };
    if (req.method !== 'GET' || !Object.hasOwn(routes, u.pathname)) return new Response('Market Sniper relay', { status: 404 }); if (from && from !== PAGE) return new Response('Not from here', { status: 403 });
    const c = (u.searchParams.get('coin') || 'BTC').toUpperCase(); try { return new Response(JSON.stringify(await routes[u.pathname](COINS.includes(c) ? c : 'BTC', u.searchParams)), { headers: h }) } catch (e) { return new Response(JSON.stringify({ error: String(e.message || e).slice(0, 80) }), { status: 502, headers: h }) }
  }
};
