import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../app/desk-scenario.js', import.meta.url), 'utf8');
const catalog = {
  '005930': { code: '005930', name: '삼성전자', cur: 'KRW', market: 'KR', sector: '기술' },
  AAPL: { code: 'AAPL', name: '애플', cur: 'USD', market: 'US', sector: '기술' },
  JPM: { code: 'JPM', name: 'JPMorgan', cur: 'USD', market: 'US', sector: '금융' },
};
const initial = {
  positions: [{ code: '005930', weight: '50' }, { code: 'AAPL', weight: '30' }, { code: 'JPM', weight: '10' }],
  target: 'AAPL',
  stockShock: '-5',
  fxShock: '1',
};

function scenarioFunctions(globals = {}) {
  return runInNewContext(script + '\n({ calculateDeskScenario, deskScenarioAdd, deskScenarioClick, deskScenarioState });',
    { byCode: catalog, ...globals });
}

function approximately(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `expected ${expected}, got ${actual}`);
}

test('a US stock price movement compounds with FX while cash and domestic holdings remain fixed', () => {
  const { calculateDeskScenario } = scenarioFunctions();
  const result = calculateDeskScenario(initial, catalog);
  assert.equal(result.cash, 10);
  assert.equal(result.usd, 40);
  assert.deepEqual(Array.from(result.sectors, row => Array.from(row)), [['기술', 80], ['금융', 10]]);
  approximately(result.rows[0].won, 0);
  approximately(result.rows[1].local, -1.5);
  approximately(result.rows[1].won, -1.215);
  approximately(result.rows[2].won, 0.1);
  approximately(result.localTotal, -1.5);
  approximately(result.wonTotal, -1.115);
});

test('decimal weights and a full allocation are accepted while invalid shock and excess weight are rejected', () => {
  const { calculateDeskScenario } = scenarioFunctions();
  const positions = [{ code: '005930', weight: '99.50' }, { code: 'AAPL', weight: '.5' }];
  const valid = calculateDeskScenario({ ...initial, positions, fxShock: '+1' }, catalog);
  assert.equal(valid.total, 100);
  assert.equal(valid.cash, 0);
  assert.match(calculateDeskScenario({ ...initial, positions: [...positions, { code: 'JPM', weight: '.01' }] }, catalog).error, /100\.01/);
  assert.match(calculateDeskScenario({ ...initial, fxShock: '-100' }, catalog).error, /변동률/);
  assert.match(calculateDeskScenario({ ...initial, positions: [positions[0], positions[0]] }, catalog).error, /한 번씩/);
});

test('the editor preserves other entries and selects a new target when its current target is removed', () => {
  const { deskScenarioAdd, deskScenarioClick, deskScenarioState } = scenarioFunctions({
    store: { get: () => initial, set: () => {} },
    toast: () => {},
  });
  assert.equal(deskScenarioAdd('AAPL'), false);
  assert.equal(deskScenarioAdd('__proto__'), false);
  assert.equal(deskScenarioClick('remove:AAPL'), true);
  assert.equal(deskScenarioState().target, '005930');
  assert.deepEqual(Array.from(deskScenarioState().positions, row => row.code), ['005930', 'JPM']);
});
