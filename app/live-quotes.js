/* 공개 시세는 화면에서 요청한 종목만 연결하고, SSE 오류 시 REST로 이어 받는다. */
window.createPublicQuotes = function createPublicQuotes(onUpdate) {
  let origin;
  try {
    const url = new URL(window.SH_LIVE_API);
    const loopback = ['localhost', '127.0.0.1'].includes(location.hostname) && ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) return null;
    origin = url.origin;
  } catch { return null; }

  let ids = [], stream = null, fallbackTimer = null, retryTimer = null, watchdog = null;
  let revision = 0, retryMs = 3000, lastFrame = 0, newest = 0, rest = null;
  let status = 'connecting';
  const values = new Map();
  const now = () => Date.now();

  function api(path, name, value) {
    const url = new URL(`/v1/${path}`, origin);
    url.searchParams.set(name, value);
    return url;
  }

  async function read(url, signal) {
    const result = await fetch(url, { cache: 'no-store', credentials: 'omit', signal });
    if (!result.ok) throw new Error(`시세 응답 ${result.status}`);
    return result.json();
  }

  function accept(payload) {
    const received = Date.parse(payload?.asOf);
    if (!Number.isFinite(received) || !payload.quotes || typeof payload.quotes !== 'object') return false;
    if (received < newest) return true;
    newest = received;
    for (const id of ids) {
      const quote = payload.quotes[id];
      if (quote && typeof quote.price === 'number' && quote.price > 0 && Number.isFinite(Date.parse(quote.time))) {
        const previous = values.get(id);
        if (!previous || Date.parse(quote.time) >= Date.parse(previous.quote.time)) values.set(id, { quote, seen: now() });
      } else if (Array.isArray(payload.unavailable) && payload.unavailable.includes(id)) values.delete(id);
    }
    status = Object.keys(payload.quotes).length ? 'connected' : 'unavailable';
    onUpdate();
    return true;
  }

  function stop() {
    revision++;
    stream?.close();
    stream = null;
    rest?.controller.abort();
    rest = null;
    clearTimeout(fallbackTimer);
    clearTimeout(retryTimer);
    clearTimeout(watchdog);
  }

  function delayedReconnect() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, retryMs);
    retryMs = Math.min(60_000, Math.round(retryMs * 1.7));
  }

  function poll() {
    if (rest) return rest.promise;
    if (document.hidden || !ids.length) return Promise.resolve('unavailable');
    clearTimeout(fallbackTimer);
    const current = revision;
    const controller = new AbortController();
    const request = { controller };
    rest = request;
    const timeout = setTimeout(() => controller.abort(), 8000);
    request.promise = (async () => {
      try {
        const data = await read(api('quotes', 'symbols', ids.join(',')), controller.signal);
        if (current !== revision) return 'unavailable';
        if (!accept(data)) return 'error';
        const received = ids.map(id => data.quotes[id]).filter(q => q?.price > 0 && Number.isFinite(Date.parse(q.time)));
        return received.some(q => !q.stale) ? 'received' : received.length ? 'cached' : 'unavailable';
      } catch {
        if (current === revision && !lastFrame) { status = 'offline'; onUpdate(); }
        return current === revision ? 'error' : 'unavailable';
      } finally {
        clearTimeout(timeout);
        if (rest === request) rest = null;
        if (current === revision && !lastFrame) fallbackTimer = setTimeout(poll, 12_000);
      }
    })();
    return request.promise;
  }

  function disconnected() {
    stream?.close();
    stream = null;
    clearTimeout(watchdog);
    lastFrame = 0;
    if (document.hidden || !ids.length) return;
    status = 'offline';
    onUpdate();
    clearTimeout(fallbackTimer);
    void poll();
    if (typeof EventSource === 'function') delayedReconnect();
  }

  function connect() {
    if (document.hidden || !ids.length) return;
    if (typeof EventSource !== 'function') { void poll(); return; }
    stream?.close();
    const opened = new EventSource(api('stream', 'symbols', ids.join(',')));
    stream = opened;
    const check = () => { if (stream === opened) disconnected(); };
    watchdog = setTimeout(check, 25_000);
    opened.onerror = check;
    opened.addEventListener('quotes', event => {
      if (stream !== opened) return;
      try { if (!accept(JSON.parse(event.data))) return; } catch { return; }
      lastFrame = now();
      retryMs = 3000;
      clearTimeout(fallbackTimer);
      clearTimeout(watchdog);
      watchdog = setTimeout(check, 32_000);
    });
  }

  function start() { lastFrame = 0; connect(); void poll(); }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); });
  window.addEventListener('online', () => { stop(); start(); });
  window.addEventListener('offline', () => { stop(); status = 'offline'; onUpdate(); });

  return {
    setSymbols(list) {
      const unique = [...new Set(list)].slice(0, 60).sort();
      if (unique.join(',') === ids.join(',')) return;
      stop();
      ids = unique;
      newest = 0;
      start();
    },
    refresh() { return poll(); },
    status() { return status; },
    quote(id) {
      const value = values.get(id);
      if (!value || now() - value.seen > 300_000) return null;
      const quote = { ...value.quote, stale: value.quote.stale || status === 'offline' };
      if (Object.hasOwn(quote, 'marketEvent')) quote.marketEventStale = quote.marketEventStale || status === 'offline';
      return quote;
    },
    async intraday(id) {
      return read(api('intraday', 'symbol', id), AbortSignal.timeout(8000));
    },
  };
};
