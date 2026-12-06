import { buildPushPayload } from '@block65/webcrypto-web-push';

const markets = {
  'INDEX:KOSPI': { name: '코스피', step: 100, extra: [] },
  'INDEX:KOSDAQ': { name: '코스닥', step: 50, extra: [660] },
};
export const alertSymbols = Object.keys(markets);
const maxDevices = 24;
const freshMs = 90_000;
const pushTtl = 120_000;
const alertStateKey = 'index-alert-state';
const subscriptionPrefix = 'index-alert-device:';
const kstOffset = 9 * 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;
const minuteMs = 60_000;
const firstMinute = 8 * 60 + 45;
const lastMinute = 18 * 60 + 30;
const formatter = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
const tradeTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

function kstDay(time) {
  return Math.floor((time + kstOffset) / dayMs);
}

export function nextIndexAlert(time, interval) {
  const day = kstDay(time);
  for (let offset = 0; offset <= 3; offset++) {
    const weekDay = (day + offset + 4) % 7;
    if (weekDay === 0 || weekDay === 6) continue;
    const midnight = (day + offset) * dayMs - kstOffset;
    const next = Math.max(midnight + firstMinute * minuteMs, time + interval);
    if (next < midnight + lastMinute * minuteMs) return next;
  }
  return time + dayMs;
}

export function indexLevels(id, from, to) {
  const { step, extra } = markets[id];
  if (from === to) return [];
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  const levels = new Set(extra.filter(level => low < level && level < high));
  for (let level = (Math.floor(low / step) + 1) * step; level < high; level += step) levels.add(level);
  return [...levels].sort((a, b) => from < to ? a - b : b - a);
}

export function indexAlertReading(id, previous, quote, now) {
  const time = Date.parse(quote?.time);
  if (quote?.status !== 'OPEN' || quote.mode !== 'realtime' || quote.stale ||
    !Number.isFinite(quote.price) || quote.price <= 0 || quote.price > 100_000 ||
    !Number.isFinite(time) || time > now + 10_000 || now - time > freshMs ||
    kstDay(time) !== kstDay(now)) return { reading: null, events: [] };

  if (previous && time <= previous.time) return { reading: previous, events: [] };
  const price = quote.price;
  const reading = { price, time, beforeTouch: null };
  if (!previous || kstDay(previous.time) !== kstDay(time) || time - previous.time > freshMs) return { reading, events: [] };
  if (price === previous.price) return { reading: { ...reading, beforeTouch: previous.beforeTouch }, events: [] };

  const { step, extra } = markets[id];
  if (price % step === 0 || extra.includes(price)) reading.beforeTouch = previous.price;
  const direction = price > previous.price ? '상회' : '하회';
  const crossed = indexLevels(id, previous.price, price);
  const before = previous.beforeTouch;
  if (Number.isFinite(before) && (before - previous.price) * (price - previous.price) < 0) crossed.unshift(previous.price);
  return { reading, events: crossed.map(level => ({ id, level, direction, price, time })) };
}

function subscriptionFrom(value) {
  if (typeof value?.endpoint !== 'string' || value.endpoint.length > 2000 ||
    !/^[A-Za-z0-9_-]{87}$/.test(value.keys?.p256dh || '') ||
    !/^[A-Za-z0-9_-]{22}$/.test(value.keys?.auth || '')) return null;
  let url;
  try { url = new URL(value.endpoint); } catch { return null; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return null;
  const host = url.hostname;
  const validEndpoint =
    (host === 'fcm.googleapis.com' && url.pathname.startsWith('/fcm/send/')) ||
    (host === 'updates.push.services.mozilla.com' && url.pathname.startsWith('/wpush/')) ||
    ((host === 'web.push.apple.com' || host.endsWith('.push.apple.com')) && url.pathname.length > 1) ||
    host.endsWith('.notify.windows.com') || host.endsWith('.wns.windows.com');
  if (!validEndpoint) return null;
  return { endpoint: url.href, keys: { auth: value.keys.auth, p256dh: value.keys.p256dh }, expirationTime: null };
}

async function deviceKey(subscription) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subscription.endpoint));
  return subscriptionPrefix + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function messageFor(events) {
  const first = events[0];
  const title = `${markets[first.id].name} ${formatter.format(first.level)}선 ${first.direction}`;
  const more = events.slice(1, 7).map(e => `${markets[e.id].name} ${formatter.format(e.level)}선 ${e.direction}`);
  if (events.length > 7) more.push(`외 ${events.length - 7}개 기준선`);
  const prices = [...new Map(events.map(e => [e.id, e])).values()].map(e => `${markets[e.id].name} ${formatter.format(e.price)} · ${tradeTime.format(e.time)}`);
  return { title, body: [...more, ...prices].join(' / '), tag: `index-${first.id}-${first.time}` };
}

export class IndexAlerts {
  constructor(storage, env, relay, send = sendPush) {
    this.storage = storage;
    this.relay = relay;
    this.send = send;
    this.vapid = {
      subject: env.INDEX_PUSH_SUBJECT,
      publicKey: env.INDEX_PUSH_PUBLIC_KEY,
      privateKey: env.INDEX_PUSH_PRIVATE_KEY,
    };
  }

  get pushReady() {
    return Boolean(this.vapid.subject && this.vapid.publicKey && this.vapid.privateKey);
  }

  get configured() {
    return alertSymbols.filter(id => this.relay.providers.supportsRealtime(id));
  }

  async fetch(request, path) {
    if (path === '/v1/index-alerts') {
      return Response.json({ publicKey: this.pushReady ? this.vapid.publicKey : null, configured: this.configured });
    }
    if (!this.pushReady) return Response.json({ error: 'push_unavailable' }, { status: 503 });
    let subscription;
    try { subscription = subscriptionFrom(await request.json()); } catch { /* invalid body */ }
    if (!subscription) return Response.json({ error: 'invalid_subscription' }, { status: 400 });
    const key = await deviceKey(subscription);
    const action = path.split('/').at(-1);
    const answer = await this.storage.transaction(async tx => {
      const stored = await tx.get(key);
      if (stored && (stored.subscription.keys.auth !== subscription.keys.auth ||
        stored.subscription.keys.p256dh !== subscription.keys.p256dh)) return { error: 'device_mismatch', status: 403 };
      if (action === 'disable') {
        await tx.delete(key);
        return { enabled: false };
      }
      if (action === 'status') return { enabled: Boolean(stored) };
      if (action === 'enable') {
        if (!stored && (await tx.list({ prefix: subscriptionPrefix, limit: maxDevices })).size >= maxDevices) {
          return { error: 'device_capacity', status: 429 };
        }
        if (!stored) await tx.put(key, { subscription, addedAt: Date.now(), testAt: 0 });
        return { enabled: true };
      }
      if (!stored) return { error: 'device_not_enabled', status: 404 };
      if (Date.now() - stored.testAt < minuteMs) return { error: 'test_rate_limit', status: 429 };
      await tx.put(key, { ...stored, testAt: Date.now() });
      return { enabled: true };
    });
    if (answer.error) return Response.json({ error: answer.error }, { status: answer.status });
    if (action === 'enable') await this.schedule();
    if (action === 'test') {
      const result = await this.deliver(key, subscription, {
        title: 'SH STOCK 지수 알림 테스트',
        body: '이 기기에서 기준선 상회·하회 알림을 받을 수 있습니다.',
        tag: 'sh-stock-index-test',
      });
      if (result !== 'sent') return Response.json({ error: 'push_delivery_failed' }, { status: 502 });
    }
    return Response.json(answer);
  }

  async schedule() {
    if (!this.pushReady || await this.storage.getAlarm() !== null) return;
    const interval = this.configured.length ? this.relay.refreshMs : 15 * minuteMs;
    await this.storage.setAlarm(nextIndexAlert(Date.now(), interval));
  }

  async deliver(key, subscription, message) {
    let status;
    try { status = await this.send(subscription, message, this.vapid); } catch { return 'retry'; }
    if (status >= 200 && status < 300) return 'sent';
    if (status === 404 || status === 410) {
      await this.storage.delete(key);
      return 'expired';
    }
    return 'retry';
  }

  async alarm() {
    if (!this.pushReady) return;
    const devices = await this.storage.list({ prefix: subscriptionPrefix, limit: maxDevices });
    if (!devices.size) {
      await this.storage.delete(alertStateKey);
      return;
    }
    const now = Date.now();
    const configured = this.configured;
    const interval = configured.length ? this.relay.refreshMs : 15 * minuteMs;
    await this.storage.setAlarm(nextIndexAlert(now, interval));
    if (!configured.length) return;
    await this.relay.refresh(configured);
    const { quotes } = this.relay.snapshot(configured);
    const saved = await this.storage.get(alertStateKey) || {};
    const pending = (saved.pending || []).filter(event => now - event.createdAt < pushTtl);
    const readings = {};
    const events = [];
    for (const id of configured) {
      const result = indexAlertReading(id, saved.readings?.[id], quotes[id], Date.now());
      readings[id] = result.reading;
      events.push(...result.events);
    }
    if (events.length) pending.push({ createdAt: now, message: messageFor(events), devices: [...devices.keys()] });
    await this.storage.put(alertStateKey, { readings, pending });
    if (!pending.length) return;

    // At most one delivery per device per alarm. Failed deliveries expire quickly.
    const jobs = new Set();
    for (const event of pending) {
      const results = await Promise.all(event.devices.map(async key => {
        const device = devices.get(key);
        if (!device) return null;
        if (jobs.has(key)) return key;
        jobs.add(key);
        return await this.deliver(key, device.subscription, event.message) === 'retry' ? key : null;
      }));
      event.devices = results.filter(Boolean);
    }
    await this.storage.put(alertStateKey, { readings, pending: pending.filter(event => event.devices.length) });
  }
}

async function sendPush(subscription, message, vapid) {
  const payload = await buildPushPayload({ data: message, options: { ttl: 120, urgency: 'high' } }, subscription, vapid);
  const response = await fetch(subscription.endpoint, {
    ...payload,
    redirect: 'error',
    signal: AbortSignal.timeout(6_000),
  });
  await response.body?.cancel();
  return response.status;
}
