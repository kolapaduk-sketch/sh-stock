import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IndexAlerts, indexAlertReading, nextIndexAlert } from '../server/index-alerts.mjs';
import worker from '../server/worker.mjs';

const KOSPI = 'INDEX:KOSPI';
const KOSDAQ = 'INDEX:KOSDAQ';
const origin = 'https://kolapaduk-sketch.github.io';
const monday = Date.parse('2026-12-07T09:30:00+09:00');
const quote = (price, time, extra) => ({ price, time: new Date(time).toISOString(), status: 'OPEN', mode: 'realtime', ...extra });
const readings = (id, values) => {
  let reading;
  return values.map((price, i) => {
    const now = monday + i * 10_000;
    const result = indexAlertReading(id, reading, quote(price, now), now);
    reading = result.reading;
    return result.events.map(({ level, direction }) => [level, direction]);
  });
};

test('reports grid crossings and the additional KOSDAQ 660 in traversal order', () => {
  assert.deepEqual(readings(KOSPI, [5501, 5498, 5499, 5503, 5290]), [
    [], [[5500, '하회']], [], [[5500, '상회']], [[5500, '하회'], [5400, '하회'], [5300, '하회']],
  ]);
  assert.deepEqual(readings(KOSDAQ, [649, 661, 659]), [
    [], [[650, '상회'], [660, '상회']], [[660, '하회']],
  ]);
});

test('touching a line does not alert, but going through after sitting on it does', () => {
  assert.deepEqual(readings(KOSPI, [5499, 5500, 5500, 5498, 5500, 5501]), [
    [], [], [], [], [], [[5500, '상회']],
  ]);
  assert.deepEqual(readings(KOSDAQ, [660, 661]), [[], []]);
});

test('delayed, cached, closed and old quotes cannot create events or bridge a gap', () => {
  const previous = indexAlertReading(KOSPI, null, quote(5501, monday), monday).reading;
  for (const flags of [{ mode: 'delayed' }, { stale: true }, { status: 'CLOSE' }]) {
    assert.deepEqual(indexAlertReading(KOSPI, previous, quote(5490, monday + 1000, flags), monday + 1000), { reading: null, events: [] });
  }
  assert.deepEqual(indexAlertReading(KOSPI, previous, quote(5490, monday), monday + 1), { reading: previous, events: [] });
  assert.equal(indexAlertReading(KOSPI, previous, quote(5490, monday + 100_000), monday + 100_000).events.length, 0);
  const nextDay = monday + 86_400_000;
  assert.equal(indexAlertReading(KOSPI, previous, quote(5490, nextDay), nextDay).events.length, 0);
  const fridayNight = Date.parse('2026-12-04T19:00:00+09:00');
  assert.equal(nextIndexAlert(fridayNight, 10_000), Date.parse('2026-12-07T08:45:00+09:00'));
});

test('server delivers a test and a crossing in the background and retries a transient failure', async t => {
  let now = monday;
  let snapshot = quote(659, now);
  let alarm = null;
  let sendStatus = 201;
  const sent = [];
  const records = new Map();
  t.mock.method(Date, 'now', () => now);
  const storage = {
    get: async key => structuredClone(records.get(key)),
    put: async (key, value) => records.set(key, structuredClone(value)),
    list: async ({ prefix }) => new Map([...records].filter(([key]) => key.startsWith(prefix))),
    delete: async key => records.delete(key),
    transaction: async callback => callback(storage),
    getAlarm: async () => alarm,
    setAlarm: async time => { alarm = time; },
  };
  const relay = {
    providers: { supportsRealtime: id => id === KOSDAQ },
    refreshMs: 10_000,
    refresh: async ids => assert.deepEqual(ids, [KOSDAQ]),
    snapshot: () => ({ quotes: { [KOSDAQ]: snapshot } }),
  };
  const alerts = new IndexAlerts(storage, {
    INDEX_PUSH_SUBJECT: 'mailto:alerts@example.test', INDEX_PUSH_PUBLIC_KEY: 'public', INDEX_PUSH_PRIVATE_KEY: 'private',
  }, relay, async (subscription, message) => {
    sent.push({ subscription, message });
    return sendStatus;
  });
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/device', keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) } };
  const env = { QUOTE_RELAY: { getByName: () => ({
    fetch: request => alerts.fetch(request, new URL(request.url).pathname),
  }) } };
  const call = (action, body = subscription, from = origin) => worker.fetch(new Request(`https://example.test/v1/index-alerts/${action}`, {
    method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  assert.equal((await call('enable', subscription, 'https://wrong.test')).status, 403);
  assert.equal((await call('enable', { ...subscription, endpoint: 'https://example.test/device' })).status, 400);
  assert.equal((await call('enable')).status, 200);
  assert.equal(alarm, now + 10_000);
  assert.deepEqual(await (await call('status')).json(), { enabled: true });
  assert.equal((await call('test')).status, 200);
  assert.equal((await call('test')).status, 429);
  assert.match(sent[0].message.title, /테스트/);
  await alerts.alarm();
  assert.equal(sent.length, 1);
  now += 10_000;
  snapshot = quote(661, now);
  sendStatus = 503;
  await alerts.alarm();
  assert.equal(sent[1].message.title, '코스닥 660선 상회');
  sendStatus = 201;
  await alerts.alarm();
  assert.equal(sent[1].message.tag, sent[2].message.tag);
  await alerts.alarm();
  assert.equal(sent.length, 3);
  assert.equal((await call('disable')).status, 200);
  await alerts.alarm();
  assert.deepEqual(await (await call('status')).json(), { enabled: false });
});
