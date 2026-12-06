import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker, { QuoteRelay } from '../server/worker.mjs';

const origin = 'https://kolapaduk-sketch.github.io';
const base = 'https://example.test';
const stamp = '2026-12-01T04:20:00.000Z';
const realtime = { price: 160, chg: 1.25, diff: 2, time: stamp,
  status: 'OPEN', mode: 'realtime', delayMinutes: 0, source: 'US Test Feed' };
const delayed = { ...realtime, price: 111400, mode: 'delayed', delayMinutes: 15,
  status: 'CLOSE', source: 'KR Test Feed' };

function harness(provider, settings = {}) {
  const stored = new Map();
  const wait = [];
  const state = {
    storage: {
      async get(key) { return stored.get(key); },
      async put(key, value) { stored.set(key, structuredClone(value)); },
      async getAlarm() { return null; },
      async setAlarm() {},
      async deleteAlarm() {},
    },
    blockConcurrencyWhile(callback) { const promise = callback(); wait.push(promise); return promise; },
    waitUntil(promise) { wait.push(promise); },
  };
  const env = { LIVE_ALLOWED_ORIGINS: origin, ...settings };
  const relay = new QuoteRelay(state, env, provider);
  env.QUOTE_RELAY = { getByName(name) {
    assert.equal(name, 'public-v1');
    return { async fetch(request) { await Promise.all(wait.slice()); return relay.fetch(request); } };
  } };
  const fetch = (path, headers = { Origin: origin }) => worker.fetch(new Request(base + path, { headers }), env, state);
  return { fetch, relay };
}

function sampleProvider() {
  return {
    marketFor(id) { return id.startsWith('US:') ? 'equities' : id.startsWith('KR:') ? 'korea' : null; },
    async getQuotes(ids) { return Object.fromEntries(ids.map(id => [id, id.startsWith('KR:') ? delayed : realtime])); },
    async getIntraday() { return null; },
  };
}

test('public API rejects disallowed origins and unsupported symbols', async () => {
  const service = harness(sampleProvider());
  const disallowed = await service.fetch('/v1/quotes?symbols=US:AAPL', { Origin: 'https://another.test' });
  assert.equal(disallowed.status, 403);
  assert.equal(disallowed.headers.get('Access-Control-Allow-Origin'), null);
  const unknown = await service.fetch('/v1/quotes?symbols=US:AAPL,US:ZZZZZZZZZZ');
  assert.equal(unknown.status, 200);
  assert.equal(unknown.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual((await unknown.json()).unavailable, ['US:ZZZZZZZZZZ']);
  assert.equal((await service.fetch('/v1/intraday?symbol=US:ZZZZZZZZZZ')).status, 404);
  for (const path of ['/v1/quotes', '/v1/quotes?symbols=US%3AAAPL%2Fanything', '/v1/intraday?symbol=INDEX:KOSPI']) {
    assert.equal((await service.fetch(path)).status, 400, path);
  }
});

test('mixed markets return quote timestamps, provenance, entitlement and partial availability', async t => {
  t.mock.method(Date, 'now', () => Date.parse(stamp));
  const service = harness(sampleProvider());
  const response = await service.fetch('/v1/quotes?symbols=KR:005930,US:AAPL,INDEX:KOSPI');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.match(response.headers.get('Content-Type'), /application\/json/);
  const body = await response.json();
  assert.deepEqual(body.quotes['US:AAPL'], { ...realtime, stale: false });
  assert.deepEqual(body.quotes['KR:005930'], { ...delayed, stale: false });
  assert.deepEqual(body.unavailable, ['INDEX:KOSPI']);
  assert.ok(Number.isFinite(Date.parse(body.asOf)));
});

test('overlapping requests coalesce then reuse the cached symbol independently', async t => {
  t.mock.method(Date, 'now', () => Date.parse(stamp));
  const provider = sampleProvider();
  const calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const previous = provider.getQuotes;
  provider.getQuotes = async ids => {
    calls.push([...ids]);
    await gate;
    return previous(ids);
  };
  const service = harness(provider);
  const first = service.fetch('/v1/quotes?symbols=US:AAPL');
  const overlap = service.fetch('/v1/quotes?symbols=US:AAPL,KR:005930');
  await new Promise(resolve => setImmediate(resolve));
  release();
  for (const promise of [first, overlap, service.fetch('/v1/quotes?symbols=US:AAPL')]) {
    const response = await promise;
    assert.equal(response.status, 200);
    assert.equal((await response.json()).quotes['US:AAPL'].price, realtime.price);
  }
  assert.equal(calls.flat().filter(id => id === 'US:AAPL').length, 1);
  assert.equal(calls.flat().filter(id => id === 'KR:005930').length, 1);
});

test('after an upstream failure a cached result is marked stale then expires', async t => {
  let now = Date.parse(stamp);
  t.mock.method(Date, 'now', () => now);
  const provider = sampleProvider();
  const original = provider.getQuotes;
  let online = true;
  provider.getQuotes = async ids => {
    if (!online) throw new Error('credentials and diagnostics are server-only');
    return original(ids);
  };
  const service = harness(provider, { QUOTE_REFRESH_MS: '2000' });
  const path = '/v1/quotes?symbols=US:AAPL';
  assert.equal((await (await service.fetch(path)).json()).quotes['US:AAPL'].stale, false);
  online = false;
  now += 120_000;
  const fallback = await (await service.fetch(path)).json();
  assert.equal(fallback.quotes['US:AAPL'].price, realtime.price);
  assert.equal(fallback.quotes['US:AAPL'].time, stamp);
  assert.equal(fallback.quotes['US:AAPL'].stale, true);
  assert.doesNotMatch(JSON.stringify(fallback), /credentials/);
  now += 7 * 3600_000;
  const expired = await (await service.fetch(path)).json();
  assert.equal(expired.quotes['US:AAPL'], undefined);
  assert.deepEqual(expired.unavailable, ['US:AAPL']);
});

test('halt information remains current when the last trade is old and expires on an upstream failure', async t => {
  let now = Date.parse(stamp) + 600_000;
  t.mock.method(Date, 'now', () => now);
  const provider = sampleProvider();
  let available = true;
  provider.getQuotes = async () => {
    if (!available) throw new Error('upstream unavailable');
    return { 'US:AAPL': { ...realtime, volume: 300, averageVolume: 90,
      marketEvent: { kind: 'HALT', time: stamp } } };
  };
  const service = harness(provider, { QUOTE_REFRESH_MS: '2000' });
  const path = '/v1/quotes?symbols=US:AAPL';
  const current = (await (await service.fetch(path)).json()).quotes['US:AAPL'];
  assert.equal(current.stale, true);
  assert.equal(current.marketEventStale, false);
  assert.deepEqual(current.marketEvent, { kind: 'HALT', time: stamp });
  assert.equal(current.volume, 300);
  assert.equal(current.averageVolume, 90);
  available = false;
  now += 15_000;
  const fallback = (await (await service.fetch(path)).json()).quotes['US:AAPL'];
  assert.equal(fallback.marketEventStale, true);
  assert.equal(fallback.marketEventAsOf, current.marketEventAsOf);
});

test('SSE emits the same normalized payload as the quote API', { timeout: 5000 }, async t => {
  t.mock.method(Date, 'now', () => Date.parse(stamp));
  const service = harness(sampleProvider());
  const response = await service.fetch('/v1/stream?symbols=US:AAPL');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Type'), /text\/event-stream/);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  const reader = response.body.getReader();
  t.after(() => reader.cancel());
  const decoder = new TextDecoder();
  let events = '';
  while (!/(?:^|\n)data: .*\n\n/.test(events)) {
    const frame = await reader.read();
    assert.equal(frame.done, false, 'stream ended before receiving a quote event');
    events += decoder.decode(frame.value, { stream: true });
  }
  assert.match(events, /event: quotes\n/);
  const message = JSON.parse(events.match(/(?:^|\n)data: (.*)\n/)[1]);
  assert.deepEqual(message.quotes['US:AAPL'], { ...realtime, stale: false });
});

test('intraday API validates symbol and returns provider data or a clean unavailable response', async () => {
  const provider = sampleProvider();
  const chart = { day: '2026-12-01', points: [['09:01', 110000], ['09:02', 111400]], prev: 109000,
    mode: 'delayed', delayMinutes: 15, source: 'KR Test Feed' };
  provider.getIntraday = async id => id === 'KR:005930' ? chart : null;
  const service = harness(provider);
  const response = await service.fetch('/v1/intraday?symbol=KR:005930');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...chart, stale: false });
  assert.equal((await service.fetch('/v1/intraday?symbol=US:AAPL')).status, 503);
});
