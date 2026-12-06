import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProviders } from '../server/providers.mjs';

test('credentials alone do not activate either public feed', async () => {
  const providers = createProviders({
    TWELVE_DATA_API_KEY: 'demo-secret', TWELVE_DATA_MARKETS: '{"US":{"mode":"realtime"}}',
    LICENSED_FEED_URL: 'https://licensed.example/data', LICENSED_FEED_TOKEN: 'licensed-secret', LICENSED_FEED_MARKETS: 'KR',
  }, () => assert.fail('unlicensed upstream must never be contacted'));
  assert.equal(providers.marketFor('KR:005930'), null);
  assert.equal(providers.marketFor('US:AAPL'), null);
  assert.deepEqual(await providers.getQuotes(['KR:005930', 'US:AAPL']), {});
  assert.equal(await providers.getIntraday('KR:005930'), null);
});

test('Twelve Data uses daily comparison and the latest bar timestamp, keeping the key in the header', async () => {
  const providers = createProviders({
    TWELVE_DATA_API_KEY: 'demo-secret', TWELVE_DATA_REDISTRIBUTION: 'true',
    TWELVE_DATA_MARKETS: '{"US":{"mode":"delayed","delayMinutes":15}}',
  }, async (url, options) => {
    assert.equal(url.origin, 'https://api.twelvedata.com');
    assert.equal(url.pathname, '/quote');
    assert.equal(url.searchParams.get('symbol'), 'AAPL');
    assert.equal(url.searchParams.get('interval'), '1day');
    assert.equal(url.searchParams.get('volume_time_period'), '20');
    assert.equal(options.headers.Authorization, 'apikey demo-secret');
    assert.doesNotMatch(url.href, /demo-secret/);
    assert.equal(options.redirect, 'manual');
    return Response.json({ close: '101', currency: 'USD', previous_close: '100', change: '1', percent_change: '1',
      volume: '300', average_volume: '120',
      timestamp: 1764772800, last_quote_at: 1764792100, is_market_open: true });
  });
  assert.equal(providers.marketFor('US:AAPL'), 'twelve-data');
  assert.equal(providers.marketFor('INDEX:NASDAQ'), null);
  assert.deepEqual((await providers.getQuotes(['US:AAPL']))['US:AAPL'], {
    price: 101, chg: 1, diff: 1, status: 'OPEN', mode: 'delayed', delayMinutes: 15,
    source: 'Twelve Data', time: new Date(1764792100 * 1000).toISOString(), volume: 300, averageVolume: 120,
  });
});

test('licensed domestic bridge uses its configured path and Bearer token for quotes and intraday', async () => {
  const providers = createProviders({
    LICENSED_FEED_URL: 'https://licensed.example/data/v2/', LICENSED_FEED_TOKEN: 'licensed-secret',
    LICENSED_FEED_REDISTRIBUTION: 'true', LICENSED_FEED_MARKETS: 'KR,INDEX:KOSPI',
  }, async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer licensed-secret');
    assert.doesNotMatch(url.href, /licensed-secret/);
    if (url.pathname === '/data/v2/quotes') {
      assert.equal(url.searchParams.get('symbols'), 'KR:005930,INDEX:KOSPI');
      return Response.json({ quotes: { 'KR:005930': { price: 123000 } } });
    }
    assert.equal(url.pathname, '/data/v2/intraday');
    assert.equal(url.searchParams.get('symbol'), 'KR:005930');
    return Response.json({ day: '2026-12-04', points: [['09:05', 123000]] });
  });
  assert.equal(providers.marketFor('KR:005930'), 'licensed-feed');
  assert.equal(providers.marketFor('INDEX:KOSPI'), 'licensed-feed');
  assert.equal(providers.marketFor('INDEX:NASDAQ'), null);
  assert.equal((await providers.getQuotes(['KR:005930', 'INDEX:KOSPI']))['KR:005930'].price, 123000);
  assert.deepEqual((await providers.getIntraday('KR:005930')).points, [['09:05', 123000]]);
});
