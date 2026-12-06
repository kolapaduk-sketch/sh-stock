const ORDER = ['realtime', 'delayed', 'eod'];
const indexIds = new Set(['INDEX:KOSPI', 'INDEX:KOSDAQ', 'INDEX:SP500', 'INDEX:NASDAQ']);
const number = value => value == null || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);

function rules(raw) {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

function declaredMode(value) {
  return ORDER.includes(value) ? value : null;
}

function httpsOrigin(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url;
  } catch { /* invalid or missing configuration */ }
  return null;
}

async function read(request, url, headers) {
  const response = await request(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(4500) });
  if (!response.ok) {
    const error = new Error('Market data unavailable');
    if (response.status === 429) error.retryAfterMs = 60_000;
    throw error;
  }
  return response.json();
}

export function createProviders(env, request = fetch) {
  const tdKey = env.TWELVE_DATA_API_KEY?.trim();
  const tdLicensed = env.TWELVE_DATA_REDISTRIBUTION === 'true' && Boolean(tdKey);
  const tdConfig = rules(env.TWELVE_DATA_MARKETS);
  const tdSymbols = rules(env.TWELVE_DATA_SYMBOLS);
  const tdSource = env.TWELVE_DATA_SOURCE?.trim() || 'Twelve Data';
  const bridge = httpsOrigin(env.LICENSED_FEED_URL);
  const bridgeToken = env.LICENSED_FEED_TOKEN?.trim();
  const bridgeLicensed = env.LICENSED_FEED_REDISTRIBUTION === 'true' && bridge && bridgeToken;
  const bridgeMarkets = new Set(String(env.LICENSED_FEED_MARKETS || '').split(',').map(value => value.trim()));
  function twelve(id) {
    const group = id.split(':')[0];
    const mode = declaredMode(tdConfig[id]?.mode ?? tdConfig[group]?.mode);
    if (!tdLicensed || !mode) return null;
    const delayMinutes = mode === 'realtime' ? 0 : (mode === 'delayed' ? number(tdConfig[id]?.delayMinutes ?? tdConfig[group]?.delayMinutes) : null);
    if (mode === 'delayed' && !(delayMinutes > 0)) return null;
    const ticker = group === 'US' ? id.slice(3) : id === 'FX:USDKRW' ? 'USD/KRW' : null;
    const symbol = tdSymbols[id] ?? ticker;
    return (ticker || indexIds.has(id)) && typeof symbol === 'string' && /^[A-Za-z0-9.^/:-]{1,40}$/.test(symbol) ? { symbol, mode, delayMinutes } : null;
  }
  function marketFor(id) {
    const group = id.split(':')[0];
    if (bridgeLicensed && (bridgeMarkets.has(id) || bridgeMarkets.has(group))) return 'licensed-feed';
    return twelve(id) ? 'twelve-data' : null;
  }
  function supportsRealtime(id) {
    return marketFor(id) === 'licensed-feed' || twelve(id)?.mode === 'realtime';
  }
  async function twelveRequest(endpoint, params) {
    const url = new URL(`https://api.twelvedata.com/${endpoint}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const body = await read(request, url, { Authorization: `apikey ${tdKey}`, Accept: 'application/json' });
    if (body?.status === 'error') {
      const error = new Error('Twelve Data unavailable');
      if (String(body.code) === '429') error.retryAfterMs = 60_000;
      throw error;
    }
    return body;
  }
  async function bridgeRequest(endpoint, name, value) {
    const url = new URL(`${bridge.pathname.replace(/\/$/, '')}/${endpoint}`, bridge.origin);
    url.searchParams.set(name, value);
    return read(request, url, { Authorization: `Bearer ${bridgeToken}`, Accept: 'application/json' });
  }
  async function getQuotes(ids) {
    const fromBridge = ids.filter(id => marketFor(id) === 'licensed-feed');
    if (fromBridge.length) return (await bridgeRequest('quotes', 'symbols', fromBridge.join(',')))?.quotes || {};
    const requests = ids.map(id => [id, twelve(id)]).filter(([, meta]) => meta);
    if (!requests.length) return {};
    // The daily quote compares with the prior daily close. last_quote_at supplies the current bar's update time.
    const payload = await twelveRequest('quote', { symbol: requests.map(([, meta]) => meta.symbol).join(','), interval: '1day', volume_time_period: 20 });
    const quotes = {};
    for (const [id, meta] of requests) {
      const found = requests.length === 1 ? (payload[meta.symbol] || payload) : payload[meta.symbol];
      if (id.startsWith('US:') && found?.currency !== 'USD') continue;
      const price = number(found?.close);
      const last = number(found?.last_quote_at);
      const start = number(found?.timestamp);
      const seconds = last || start;
      if (!(price > 0) || !(seconds > 0 && seconds < 10_000_000_000)) continue;
      const status = found.is_market_open === true ? 'OPEN' : found.is_market_open === false ? 'CLOSE' : 'UNKNOWN';
      const mode = meta.mode === 'eod' || last > 0 ? meta.mode : 'unknown';
      quotes[id] = {
        price, chg: number(found.percent_change), diff: number(found.change), time: new Date(seconds * 1000).toISOString(),
        status, mode, delayMinutes: mode === 'unknown' ? null : meta.delayMinutes, source: tdSource,
      };
      const volume = number(found.volume), averageVolume = number(found.average_volume);
      if (id.startsWith('US:') && volume != null && volume >= 0 && averageVolume > 0) {
        Object.assign(quotes[id], { volume, averageVolume });
      }
    }
    return quotes;
  }
  async function getIntraday(id) {
    if (marketFor(id) === 'licensed-feed') return bridgeRequest('intraday', 'symbol', id);
    const meta = twelve(id);
    if (!meta || meta.mode === 'eod') return null;
    const body = await twelveRequest('time_series', { symbol: meta.symbol, interval: '1min', outputsize: 400, previous_close: 'true' });
    const rows = Array.isArray(body?.values) ? body.values : [];
    const day = typeof rows[0]?.datetime === 'string' ? rows[0].datetime.slice(0, 10) : null;
    if (!day || (id.startsWith('US:') && body.meta?.currency !== 'USD')) return null;
    const session = rows.filter(row => typeof row?.datetime === 'string' && row.datetime.startsWith(day)).reverse();
    const points = session.map(row => [row.datetime.slice(11, 16), number(row.close)]);
    const prev = points[0]?.[0] === '09:30' ? number(session[0]?.previous_close) : null;
    return { day, points, prev, mode: meta.mode, delayMinutes: meta.delayMinutes, source: tdSource };
  }
  return { marketFor, supportsRealtime, getQuotes, getIntraday };
}
