import { createProviders } from './providers.mjs';
import { INDEX_SYMBOLS, stockSymbol } from './symbol-catalog.mjs';
import { symbols } from './symbols.mjs';
import { IndexAlerts } from './index-alerts.mjs';

const PAGE_ORIGIN = 'https://kolapaduk-sketch.github.io';
const MAX_SYMBOLS = 60;
const MAX_CLIENTS = 120;
const MAX_CLIENTS_PER_IP = 6;
const MAX_CHART_CACHE = 160;
const MAX_QUOTE_CACHE_AGE = 6 * 60 * 60 * 1000;
const HEARTBEAT_MS = 20_000;
const encoder = new TextEncoder();
const routes = new Set(['/v1/health', '/v1/quotes', '/v1/stream', '/v1/intraday']);
const alertConfig = '/v1/index-alerts';
const alertActions = new Set(['status', 'enable', 'disable', 'test'].map(action => `${alertConfig}/${action}`));

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function subscriptionBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '') || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return body + decoder.decode();
    size += value.byteLength;
    if (size > 4096) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
}

function selectedSymbols(url) {
  const chart = url.pathname === '/v1/intraday';
  const param = url.searchParams.getAll(chart ? 'symbol' : 'symbols');
  if (param.length !== 1 || param[0].length > 1_100) return null;
  const ids = param[0].split(',');
  const max = chart ? 1 : MAX_SYMBOLS;
  if (ids.length > max || ids.some(id => {
    if (!chart && INDEX_SYMBOLS.includes(id)) return false;
    const [market, code] = id.split(':');
    return id !== stockSymbol(code, market);
  })) return null;
  return [...new Set(ids)];
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowed = String(env.LIVE_ALLOWED_ORIGINS || PAGE_ORIGIN).split(',').map(value => value.trim());
    const isAlertAction = alertActions.has(url.pathname);
    const isAlertRoute = url.pathname === alertConfig || isAlertAction;
    let response;
    if (origin && !allowed.includes(origin)) response = json({ error: 'origin_not_allowed' }, 403);
    else if (!routes.has(url.pathname) && !isAlertRoute) response = json({ error: 'not_found' }, 404);
    else if (request.method === 'OPTIONS') response = new Response(null, { status: 204 });
    else if (request.method !== (isAlertAction ? 'POST' : 'GET')) response = json({ error: 'method_not_allowed' }, 405);
    else if (isAlertAction && !origin) response = json({ error: 'origin_required' }, 403);
    else if (!isAlertRoute && url.pathname !== '/v1/health' && !selectedSymbols(url)) response = json({ error: 'invalid_symbols' }, 400);
    else {
      try {
        const headers = new Headers({ 'X-Relay-IP': request.headers.get('CF-Connecting-IP') || '' });
        const relay = env.QUOTE_RELAY.getByName('public-v1');
        const body = isAlertAction ? await subscriptionBody(request) : undefined;
        response = body === null ? json({ error: 'invalid_body' }, 400)
          : await relay.fetch(new Request(url, { method: request.method, headers, body, signal: request.signal }));
      } catch {
        response = json({ error: 'relay_unavailable' }, 503);
      }
    }
    const headers = new Headers(response.headers);
    headers.set('Vary', 'Origin');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (isAlertRoute) headers.set('Cache-Control', 'no-store');
    if (origin && allowed.includes(origin)) headers.set('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS' && response.ok) {
      headers.set('Access-Control-Allow-Methods', isAlertAction ? 'POST, OPTIONS' : 'GET, OPTIONS');
      if (isAlertAction) headers.set('Access-Control-Allow-Headers', 'Content-Type');
      headers.set('Access-Control-Max-Age', '600');
    }
    return new Response(response.body, { status: response.status, headers });
  },
};

function bounded(value, fallback, min, max) {
  const parsed = Number(value);
  return value && Number.isInteger(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
}

function validNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizedQuote(quote, now) {
  if (!quote || !validNumber(quote.price) || quote.price <= 0 || typeof quote.time !== 'string' ||
    !/(?:Z|[+-]\d{2}:\d{2})$/.test(quote.time) || typeof quote.source !== 'string' || !quote.source.trim()) return null;
  const timestamp = Date.parse(quote.time);
  if (!Number.isFinite(timestamp) || timestamp > now + 60_000) return null;
  const status = ['OPEN', 'CLOSE'].includes(quote.status) ? quote.status : 'UNKNOWN';
  const mode = ['realtime', 'delayed', 'eod'].includes(quote.mode) ? quote.mode : 'unknown';
  const delay = mode === 'realtime' ? 0 : quote.delayMinutes;
  const delayMinutes = validNumber(delay) && delay >= 0 ? delay : null;
  const result = {
    price: quote.price,
    chg: validNumber(quote.chg) ? quote.chg : null,
    diff: validNumber(quote.diff) ? quote.diff : null,
    time: new Date(timestamp).toISOString(),
    status, mode, delayMinutes,
    source: quote.source.trim().slice(0, 80),
  };
  if (validNumber(quote.volume) && quote.volume >= 0 && validNumber(quote.averageVolume) && quote.averageVolume > 0) {
    result.volume = quote.volume;
    result.averageVolume = quote.averageVolume;
  }
  if (quote.marketEvent === null) result.marketEvent = null;
  else {
    const event = quote.marketEvent;
    if (event && ['VI', 'HALT'].includes(event.kind) && typeof event.time === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(event.time)) {
      const eventAt = Date.parse(event.time);
      if (Number.isFinite(eventAt) && eventAt <= now + 60_000) {
        result.marketEvent = { kind: event.kind, time: new Date(eventAt).toISOString() };
      }
    }
  }
  return result;
}

function normalizedIntraday(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value.day) || !Array.isArray(value.points)) return null;
  const points = value.points.filter(point => Array.isArray(point) &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(point[0]) && validNumber(point[1]) && point[1] > 0);
  if (!points.length) return null;
  const mode = ['realtime', 'delayed', 'eod'].includes(value.mode) ? value.mode : 'unknown';
  const delay = mode === 'realtime' ? 0 : value.delayMinutes;
  return {
    day: value.day,
    points: points.slice(-600).map(([time, price]) => [time, price]),
    prev: validNumber(value.prev) && value.prev > 0 ? value.prev : null,
    mode, delayMinutes: validNumber(delay) && delay >= 0 ? delay : null,
    source: typeof value.source === 'string' ? value.source.trim().slice(0, 80) : '',
  };
}

export class QuoteRelay {
  constructor(state, env, providers = createProviders(env)) {
    this.storage = state?.storage;
    this.providers = providers;
    this.refreshMs = bounded(env.QUOTE_REFRESH_MS, 10_000, 2_000, 60_000);
    this.quoteBudget = bounded(env.QUOTE_SYMBOLS_PER_MINUTE, 360, 1, 10_000);
    this.intradayBudget = bounded(env.INTRADAY_REQUESTS_PER_MINUTE, 20, 1, 300);
    this.usage = {};
    this.loaded = Promise.resolve(this.storage?.get('provider-usage')).then(usage => { this.usage = usage || {}; });
    this.quotes = new Map();
    this.charts = new Map();
    this.clients = new Set();
    this.timer = null;
    this.publishing = false;
    this.alerts = new IndexAlerts(this.storage, env, this);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === alertConfig || alertActions.has(url.pathname)) return this.alerts.fetch(request, url.pathname);
    if (url.pathname === '/v1/health') {
      const sample = ['KR:005930', 'US:AAPL', 'INDEX:KOSPI', 'INDEX:KOSDAQ', 'INDEX:SP500', 'INDEX:NASDAQ', 'FX:USDKRW'];
      const configured = sample.filter(id => this.providers.marketFor(id));
      return json({ ok: true, configured, refreshMs: this.refreshMs, maxSymbols: MAX_SYMBOLS });
    }
    const ids = selectedSymbols(url);
    if (!ids) return json({ error: 'invalid_symbols' }, 400);
    if (url.pathname === '/v1/stream') return this.stream(ids, request);
    if (url.pathname === '/v1/quotes') {
      await this.refresh(ids);
      return json(this.snapshot(ids));
    }
    if (url.pathname === '/v1/intraday') return this.intraday(ids[0]);
    return json({ error: 'not_found' }, 404);
  }

  async reserve(key, requested, limit) {
    await this.loaded;
    const minute = Math.floor(Date.now() / 60_000);
    const current = this.usage[key];
    const used = current?.minute === minute ? current.used : 0;
    const count = Math.min(requested, Math.max(0, limit - used));
    if (count) {
      this.usage[key] = { minute, used: used + count };
      if (this.storage) await this.storage.put('provider-usage', this.usage);
    }
    return count;
  }

  nextRefresh(quote) {
    if (quote.mode === 'eod') return Math.max(this.refreshMs, 300_000);
    if (quote.mode === 'delayed' || quote.status === 'CLOSE') return Math.max(this.refreshMs, 30_000);
    return this.refreshMs;
  }

  async refresh(ids) {
    const started = Date.now();
    const pending = new Set();
    const groups = new Map();
    for (const id of ids) {
      if (!symbols.has(id)) continue;
      const provider = this.providers.marketFor(id);
      if (!provider) continue;
      const entry = this.quotes.get(id) || { next: 0 };
      this.quotes.set(id, entry);
      if (entry.pending) pending.add(entry.pending);
      else if (entry.next <= started) {
        if (!groups.has(provider)) groups.set(provider, []);
        groups.get(provider).push([id, entry]);
      }
    }
    for (const [provider, due] of groups) {
      const batch = due.sort((a, b) => a[1].next - b[1].next).slice(0, MAX_SYMBOLS);
      const task = this.refreshBatch(provider, batch, started);
      for (const [, entry] of batch) entry.pending = task;
      pending.add(task);
    }
    await Promise.all(pending);
  }

  async refreshBatch(provider, batch, started) {
    let reserved = [];
    try {
      reserved = batch.slice(0, await this.reserve(`quote:${provider}`, batch.length, this.quoteBudget));
      if (!reserved.length) return;
      const fresh = await this.providers.getQuotes(reserved.map(([id]) => id));
      for (const [id, entry] of reserved) {
        const quote = normalizedQuote(fresh?.[id], Date.now());
        if (!quote || (entry.quote && quote.time < entry.quote.time)) {
          this.deferQuote(entry, started);
          continue;
        }
        entry.quote = quote;
        entry.received = Date.now();
        entry.failures = 0;
        entry.next = started + this.nextRefresh(quote);
      }
    } catch (error) {
      for (const [, entry] of reserved) this.deferQuote(entry, started, error?.retryAfterMs);
    } finally {
      for (const [, entry] of batch) entry.pending = null;
    }
  }

  deferQuote(entry, started, retryAfter) {
    entry.failures = (entry.failures || 0) + 1;
    const backoff = Math.min(120_000, this.refreshMs * 2 ** Math.min(4, entry.failures));
    const wait = bounded(retryAfter, backoff, backoff, 300_000);
    entry.next = started + wait;
  }

  snapshot(ids) {
    const now = Date.now();
    const quotes = {};
    const unavailable = [];
    for (const id of ids) {
      const entry = this.quotes.get(id);
      if (!entry?.quote || now - entry.received > MAX_QUOTE_CACHE_AGE) {
        unavailable.push(id);
        continue;
      }
      const quote = entry.quote;
      const age = now - Date.parse(quote.time);
      const tradeExpired = quote.status === 'OPEN' && ['realtime', 'delayed'].includes(quote.mode) &&
        (quote.delayMinutes !== null && age > quote.delayMinutes * 60_000 + 180_000);
      const transportExpired = now - entry.received > Math.max(60_000, this.nextRefresh(quote) * 2);
      quotes[id] = { ...quote, stale: Boolean(entry.failures || tradeExpired || transportExpired) };
      if (Object.hasOwn(quote, 'marketEvent')) {
        quotes[id].marketEventAsOf = new Date(entry.received).toISOString();
        quotes[id].marketEventStale = Boolean(entry.failures || transportExpired);
      }
    }
    return { asOf: new Date(now).toISOString(), quotes, unavailable };
  }

  stream(ids, request) {
    if (!ids.some(id => symbols.has(id) && this.providers.marketFor(id))) return json({ error: 'feed_unavailable' }, 503);
    const ip = request.headers.get('X-Relay-IP');
    const sameIP = ip ? [...this.clients].filter(client => client.ip === ip).length : 0;
    if (this.clients.size >= MAX_CLIENTS || sameIP >= MAX_CLIENTS_PER_IP) {
      return json({ error: 'stream_capacity' }, 429);
    }
    const client = { ids, ip, joinedAt: Date.now(), sentAt: 0, fingerprint: null };
    const disconnect = () => {
      this.clients.delete(client);
      request.signal.removeEventListener('abort', disconnect);
      try { client.controller.close(); } catch { /* already closed */ }
      if (!this.clients.size && this.timer !== null) {
        clearTimeout(this.timer);
        this.timer = null;
      }
    };
    const body = new ReadableStream({
      start: controller => {
        client.controller = controller;
        client.disconnect = disconnect;
        controller.enqueue(encoder.encode('retry: 3000\n: connected\n\n'));
        this.clients.add(client);
        request.signal.addEventListener('abort', disconnect, { once: true });
        if (request.signal.aborted) disconnect();
        else if (!this.publishing && this.timer === null) void this.publish();
      },
      cancel: disconnect,
    }, { highWaterMark: 2 });
    return new Response(body, { headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
    } });
  }

  async publish() {
    this.timer = null;
    if (!this.clients.size) return;
    this.publishing = true;
    const started = Date.now();
    try {
      const ids = new Set([...this.clients].flatMap(client => client.ids));
      await this.refresh(ids);
      const now = Date.now();
      for (const client of this.clients) {
        const snapshot = this.snapshot(client.ids);
        const fingerprint = JSON.stringify(snapshot.quotes);
        if (client.fingerprint === fingerprint && now - client.sentAt < HEARTBEAT_MS) continue;
        if (client.controller.desiredSize <= 0) {
          if (now - (client.sentAt || client.joinedAt) > HEARTBEAT_MS * 2) client.disconnect();
          continue;
        }
        try {
          client.controller.enqueue(encoder.encode(`: heartbeat\nevent: quotes\ndata: ${JSON.stringify(snapshot)}\n\n`));
          client.fingerprint = fingerprint;
          client.sentAt = now;
        } catch {
          client.disconnect();
        }
      }
    } finally {
      this.publishing = false;
      if (this.clients.size) {
        const cadence = Math.min(this.refreshMs, HEARTBEAT_MS);
        this.timer = setTimeout(() => { void this.publish(); }, Math.max(10, started + cadence - Date.now()));
      }
    }
  }

  async intraday(id) {
    if (!symbols.has(id)) return json({ error: 'symbol_not_listed' }, 404);
    const provider = this.providers.marketFor(id);
    if (!provider) return json({ error: 'intraday_unavailable' }, 503);
    let entry = this.charts.get(id);
    if (entry) this.charts.delete(id);
    else if (this.charts.size >= MAX_CHART_CACHE) {
      const oldest = [...this.charts].find(([, chart]) => !chart.pending);
      if (!oldest) return json({ error: 'intraday_capacity' }, 429);
      this.charts.delete(oldest[0]);
    }
    entry ||= { next: 0 };
    this.charts.set(id, entry);
    if (!entry.pending && entry.next <= Date.now()) {
      entry.pending = this.refreshChart(id, provider, entry);
    }
    await entry.pending;
    if (entry.chart && Date.now() - entry.received <= 900_000) {
      return json({ ...entry.chart, stale: Boolean(entry.failed || Date.now() - entry.received > 120_000) });
    }
    return json({ error: 'intraday_unavailable' }, 503);
  }

  async refreshChart(id, provider, entry) {
    entry.next = Date.now() + 45_000;
    try {
      if (!await this.reserve(`intraday:${provider}`, 1, this.intradayBudget)) return;
      const chart = normalizedIntraday(await this.providers.getIntraday(id));
      if (!chart || (entry.chart && chart.day < entry.chart.day)) {
        entry.failed = true;
        return;
      }
      entry.chart = chart;
      entry.received = Date.now();
      entry.failed = false;
    } catch {
      entry.failed = true;
    } finally {
      entry.pending = null;
    }
  }
}
