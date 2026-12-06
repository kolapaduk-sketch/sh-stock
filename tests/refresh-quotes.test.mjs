import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../app/live-quotes.js', import.meta.url), 'utf8');
const time = '2026-12-05T08:00:00Z';
const symbol = 'KR:005930';

function client(fetch) {
  const window = { SH_LIVE_API: 'https://quotes.example', addEventListener() {} };
  const location = { hostname: 'site.example' };
  const document = { hidden: false, addEventListener() {} };
  runInNewContext(source, { window, location, document, fetch, URL, AbortController,
    setTimeout() {}, clearTimeout() {} });
  return window.createPublicQuotes(() => {});
}

test('manual refresh waits for the REST reply and joins the initial in-flight request', async () => {
  let resolveResponse;
  let requests = 0;
  const live = client(url => {
    requests++;
    assert.equal(url.pathname, '/v1/quotes');
    assert.equal(url.searchParams.get('symbols'), symbol);
    return new Promise(resolve => { resolveResponse = resolve; });
  });
  live.setSymbols([symbol]);
  const manual = live.refresh();
  assert.equal(live.refresh(), manual);
  assert.equal(requests, 1);
  assert.equal(live.quote(symbol), null);
  resolveResponse(Response.json({ asOf: time, quotes: { [symbol]: { time, price: 100, stale: false } } }));
  assert.equal(await manual, 'received');
  assert.equal(live.quote(symbol).price, 100);
});

test('manual refresh distinguishes an unavailable feed, a stale result and a network failure', async () => {
  const responses = [
    Response.json({ asOf: time, quotes: {}, unavailable: [symbol] }),
    Response.json({ asOf: time, quotes: { [symbol]: { time, price: 100, stale: true } } }),
    new Response('', { status: 503 }),
  ];
  const live = client(async () => responses.shift());
  live.setSymbols([symbol]);
  assert.equal(await live.refresh(), 'unavailable');
  assert.equal(await live.refresh(), 'cached');
  assert.equal(await live.refresh(), 'error');
});
