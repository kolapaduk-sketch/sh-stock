import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../app/desk-today.js', import.meta.url), 'utf8');
const createDesk = (extra = {}) => {
  const state = vm.createContext(extra);
  vm.runInContext(source, state);
  return state;
};

function parse(value) {
  return JSON.parse(JSON.stringify(value));
}

test('the morning list prioritizes imminent events and compares against a distinct trading session', () => {
  const desk = createDesk();
  const stocks = [{ market: 'KR', code: '005930', cur: 'KRW', mcap: 20, chg: -4, target: 105, nAnalyst: 11,
    flow: { date: '20261204', f1: 80, o1: -8 } }, { market: 'US', code: 'AAPL', cur: 'USD', mcap: 200, chg: 9 }];
  const repeated = desk.deskTodaySnapshot({ asof: '2026-12-04 17:00', market: [{ name: 'KOSPI', time: '2026-12-04T16:30' }],
    stocks: [{ market: 'KR', code: '005930', cur: 'KRW', target: 105, flow: { date: '20261204', f1: -100, o1: 8 } }] });
  const prior = desk.deskTodaySnapshot({ asof: '2026-12-03 17:00', market: [{ name: 'KOSPI', time: '2026-12-03T16:30' }],
    keys: ['market', 'code', 'cur', 'target', 'nAnalyst', 'flow'], rows: [['KR', '005930', 'KRW', 100, 12, { date: '20261203', f1: -120, o1: -1 }]] });
  const events = [{ s: stocks[0], type: '실적 발표', date: '2026-12-05', dday: 0, est: true }];
  const ranked = parse(desk.deskTodayItems(stocks, [{ name: 'KOSPI', time: '2026-12-04T20:15' }], events, [repeated, prior], '2026-12-05 08:00'));
  assert.deepEqual(ranked.map(item => item.s.code), ['005930', 'AAPL']);
  const reasons = ranked[0].reasons;
  assert.equal(reasons[0].kind, 'event');
  assert.equal(reasons.filter(reason => reason.kind === 'flow').length, 1);
  assert.equal(reasons.find(reason => reason.kind === 'flow').before, -120);
  assert.equal(reasons.find(reason => reason.kind === 'target').before, 100);
  assert.equal(reasons.find(reason => reason.kind === 'target').previousCount, 12);
});

test('without comparable history the morning list still shows only qualifying events and collected moves', () => {
  const desk = createDesk();
  const s = { market: 'KR', code: '005930', cur: 'KRW', chg: -3, target: 100, mcap: 50,
    earn: '2026-12-06', earnEst: true, exdiv: '2026-12-05' };
  const events = desk.deskTodayEvents([s], new Date('2026-12-04T15:05:00Z'));
  assert.deepEqual(parse(events).map(event => [event.type, event.dday, Boolean(event.est)]), [['실적 발표', 1, true], ['배당락', 0, false]]);
  const items = desk.deskTodayItems([s, { market: 'US', code: 'B', chg: 2 }], [], events, [], '2026-12-05 08:00');
  assert.deepEqual(parse(items[0].reasons).map(reason => reason.kind), ['event', 'event', 'move']);
  assert.equal(items.length, 1);
});

test('acknowledgement is scoped to each evidence set and can be undone', () => {
  const storage = {};
  const desk = createDesk({ store: { get: (key, fallback) => storage[key] ?? fallback, set: (key, value) => { storage[key] = value; } } });
  const stock = { market: 'KR', code: '005930', chg: -4 };
  const [yesterday] = desk.deskTodayItems([stock], [], [], [], '2026-12-04 17:00');
  const [today] = desk.deskTodayItems([stock], [], [], [], '2026-12-05 09:00');
  desk.deskTodayToggle(yesterday.id);
  assert.equal(desk.deskTodayConfirmed().has(yesterday.id), true);
  assert.equal(desk.deskTodayConfirmed().has(today.id), false);
  desk.deskTodayToggle(yesterday.id);
  assert.equal(desk.deskTodayConfirmed().has(yesterday.id), false);
  assert.equal(storage.desk_today_seen.length, 0);
});
