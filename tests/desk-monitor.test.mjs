import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../app/desk-monitor.js', import.meta.url), 'utf8');
const { deskMonitorPeers, deskMonitorSignals } = runInNewContext(`${source}\n({ deskMonitorPeers, deskMonitorSignals });`);
const stock = { market: 'KR', sector: '기술', code: '005930', chg: -4 };
const peers = [stock, ...['000660', '003530', '100001'].map(code => ({ ...stock, code, chg: 1 }))];
const time = '2026-12-04T00:02:00Z';
const live = { source: 'Test Feed', mode: 'realtime', status: 'OPEN', time, stale: false, chg: -3.5 };

test('collected price and peer differences remain available without a live feed', () => {
  const groups = deskMonitorPeers(peers, peers, () => null);
  const result = deskMonitorSignals(stock, null, groups);
  assert.equal(result.chg, -4);
  assert.equal(result.gap, -5);
  assert.equal(result.peerCount, 3);
  assert.equal(result.ratio, null);
  assert.equal(result.eventsSupported, false);
  assert.equal(result.signals.length, 2);
});

test('the live comparison does not mix delayed, missing, or non-simultaneous quotes', () => {
  const byCode = new Map([[stock.code, live], ['000660', { ...live, chg: 1 }],
    ['003530', { ...live, mode: 'delayed', chg: 1 }], ['100001', { ...live, time: '2026-12-03T23:50:00Z', chg: 1 }]]);
  const group = deskMonitorPeers(peers, peers, s => byCode.get(s.code));
  const result = deskMonitorSignals(stock, live, group);
  assert.equal(result.peerCount, 1);
  assert.equal(result.gap, null);
  assert.equal(result.chg, -3.5);
});

test('current volume and exchange events qualify individually and stale events are withheld', () => {
  const q = { ...live, volume: 320, averageVolume: 100, marketEvent: { kind: 'VI', time }, marketEventStale: false };
  const result = deskMonitorSignals(stock, q, new Map());
  assert.equal(result.ratio, 3.2);
  assert.equal(result.signals[0].name, 'VI 발동');
  assert.equal(result.signals[1].name, '거래량 3.2배');

  const halted = deskMonitorSignals(stock, { ...q, stale: true, marketEvent: { kind: 'HALT', time } }, new Map());
  assert.equal(halted.signals[0].name, '거래정지');
  assert.equal(halted.ratio, null);

  const expired = deskMonitorSignals(stock, { ...q, stale: true, marketEventStale: true }, new Map());
  assert.equal(expired.event, null);
  assert.equal(expired.eventsSupported, false);
  assert.equal(expired.ratio, null);
});
