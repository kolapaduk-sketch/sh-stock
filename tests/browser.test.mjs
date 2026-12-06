import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const appDir = fileURLToPath(new URL('../app/', import.meta.url));
const chrome = [process.env.SH_STOCK_CHROME_BIN,
  process.platform === 'win32' && `${process.env.ProgramFiles}/Google/Chrome/Application/chrome.exe`,
  '/usr/bin/chromium', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(file => file && existsSync(file));
const fixtureTime = '2026-12-01T04:20:00.000Z';
const coverage = { mime: { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json' } };

function staticData() {
  const historyPath = path.join(appDir, 'history');
  const date = readdirSync(historyPath).filter(name => /^\d{4}-\d{2}-\d{2}\.js$/.test(name)).sort().at(-1);
  const context = { window: {} };
  runInNewContext(readFileSync(path.join(historyPath, date), 'utf8'), context);
  const snapshot = Object.values(context.window.SNAPS)[0];
  const stocks = snapshot.rows.map(row => Object.fromEntries(snapshot.keys.map((key, index) => [key, row[index]])));
  for (const stock of stocks) stock.yf = stock.code;
  const globals = { DATA_ASOF: snapshot.asof, NEWS_ASOF: snapshot.asof, USDKRW: 1400,
    MARKET: snapshot.market, FLOWS: {}, STOCKS: stocks };
  return Object.entries(globals).map(([key, value]) => `const ${key} = ${JSON.stringify(value)};`).join('\n');
}

async function startServer(handle) {
  const server = http.createServer(handle);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { origin: `http://127.0.0.1:${server.address().port}`,
    shutdown() { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); } };
}

async function startSite(apiBase = '') {
  const data = staticData();
  const dynamic = new Map([
    ['data.js', data], ['verify.js', '// Fixture has no verification output.'],
    ['live-config.js', `window.SH_LIVE_API = ${JSON.stringify(apiBase)};`],
  ]);
  return startServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const file = url.pathname.replace(/^\/sh-stock\//, '') || 'index.html';
    const disk = path.resolve(appDir, file);
    if (!disk.startsWith(path.resolve(appDir) + path.sep)) return res.writeHead(404).end();
    try {
      const body = dynamic.has(file) ? dynamic.get(file) : await readFile(disk);
      res.writeHead(200, { 'Content-Type': coverage.mime[path.extname(file)] || 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
}

async function eventually(probe, description, timeout = 9000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(60);
  } while (Date.now() < deadline);
  assert.fail(description);
}

async function launchBrowser() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sh-stock-chrome-'));
  const args = ['--headless', '--disable-gpu', '--disable-background-networking',
    '--disable-component-update', '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0', `--user-data-dir=${root}`];
  // The hosted Linux runner already isolates the job and disables Chrome's user namespace.
  if (process.platform === 'linux' && process.env.RUNNER_ENVIRONMENT === 'github-hosted') {
    args.push('--no-sandbox', '--disable-dev-shm-usage');
  }
  const browser = spawn(chrome, [...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let diagnostics = '';
  browser.stderr.on('data', bytes => { diagnostics += bytes.toString(); });
  const closed = once(browser, 'exit');
  const shutdown = async () => {
    browser.kill();
    await closed.catch(() => {});
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  };
  let debuggerSocket;
  try {
    const debugUrl = await eventually(async () => {
      if (browser.exitCode !== null || browser.signalCode !== null) throw new Error('Chrome exited before its debugger was ready');
      try {
        const port = (await readFile(path.join(root, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim();
        const response = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1500) });
        const pages = await response.json();
        return pages.find(page => page.type === 'page')?.webSocketDebuggerUrl;
      }
      catch { return null; }
    }, 'Chrome did not start its debugger', 45_000);
    debuggerSocket = new WebSocket(debugUrl);
    await once(debuggerSocket, 'open');
  } catch (error) {
    await shutdown();
    throw new Error(`Chrome test setup failed${diagnostics ? `\n${diagnostics.trim()}` : ''}`, { cause: error });
  }
  let serial = 0;
  const pending = new Map();
  const errors = [];
  debuggerSocket.addEventListener('message', event => {
    const packet = JSON.parse(event.data);
    if (packet.method === 'Runtime.exceptionThrown') errors.push(packet.params.exceptionDetails.exception?.description || packet.params.exceptionDetails.text);
    const request = pending.get(packet.id);
    if (!request) return;
    pending.delete(packet.id);
    if (packet.error) request.reject(new Error(packet.error.message));
    else request.resolve(packet.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    pending.set(id, { resolve, reject });
    debuggerSocket.send(JSON.stringify({ method, params, id }));
  });
  await send('Runtime.enable');
  return {
    errors,
    navigate: url => send('Page.navigate', { url }),
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    },
    async close() {
      debuggerSocket.close();
      await shutdown();
    },
  };
}

let browser;
after(async () => { if (browser) await browser.close(); });

test('GitHub Pages-style URL renders the original app with no Worker configured', { skip: !chrome, timeout: 90_000 }, async t => {
  browser ||= await launchBrowser();
  const site = await startSite();
  t.after(site.shutdown);
  await browser.navigate(`${site.origin}/sh-stock/`);
  await eventually(() => browser.evaluate('document.querySelector("#v-home")?.textContent.includes("종합점수 TOP 10")'),
    'Scheduled data did not render the original home view');
  assert.equal(await browser.evaluate('document.querySelectorAll("#nav button").length'), 6);
  assert.equal(await browser.evaluate('document.querySelectorAll("#ticker .tk").length'), 5);
  await browser.evaluate('document.querySelector("#nav [data-arg=screen]").click()');
  assert.equal(await browser.evaluate('document.querySelector("#v-screen").classList.contains("on")'), true);
  await browser.evaluate('location.hash = "index-alerts"');
  await eventually(() => browser.evaluate('document.querySelector("#v-flow.on #index-alert-controls")?.closest("section").textContent.includes("660선 추가")'),
    'The index alert link did not open the configured alert rules');
  assert.equal(await browser.evaluate('document.querySelector("#index-alert-controls button").disabled'), true);
  assert.deepEqual(browser.errors, []);
});

test('GitHub Pages-style URL updates through SSE, retains a separate market label and loads detail bars',
  { skip: !chrome, timeout: 90_000 }, async t => {
    browser ||= await launchBrowser();
    const observed = { stream: [], intraday: [] };
    const streams = new Set();
    let streamAvailable = true;
    const forcedStockPrice = 432198.52;
    const forcedIndexPrice = 9876.54;
    let restPrice = forcedStockPrice;
    let streamPrice = forcedStockPrice;
    const mode = id => id.startsWith('KR:') || id === 'INDEX:KOSPI' ? 'delayed' : 'realtime';
    const quote = (id, basePrice) => ({ price: basePrice, chg: 1.25, diff: 0.18,
      status: 'OPEN', time: fixtureTime, delayMinutes: mode(id) === 'delayed' ? 15 : 0, mode: mode(id), source: 'Test Feed', stale: false });
    const response = url => {
      const ids = (url.searchParams.get('symbols') || '').split(',').filter(Boolean);
      const price = url.pathname === '/v1/stream' ? streamPrice : restPrice;
      return { quotes: Object.fromEntries(ids.map(id => [id, quote(id, id === 'INDEX:KOSPI' ? forcedIndexPrice : price)])),
        asOf: new Date().toISOString(), unavailable: [] };
    };
    const api = await startServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (url.pathname === '/v1/stream') {
        if (!streamAvailable) { res.writeHead(503).end(); return; }
        const body = response(url);
        observed.stream.push(Object.keys(body.quotes));
        streams.add(res);
        res.on('close', () => streams.delete(res));
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`event: quotes\ndata: ${JSON.stringify(body)}\n\n`);
      } else if (url.pathname === '/v1/quotes') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(response(url)));
      } else if (url.pathname === '/v1/intraday') {
        const symbol = url.searchParams.get('symbol');
        observed.intraday.push(symbol);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ day: '2026-12-01',
          points: [['09:12', 431200], ['09:13', 432100], ['09:14', 432200]], prev: 431000,
          mode: mode(symbol), delayMinutes: 15, source: 'Test Feed' }));
      } else res.writeHead(404).end();
    });
    t.after(api.shutdown);
    const site = await startSite(api.origin);
    t.after(site.shutdown);
    await browser.navigate(`${site.origin}/sh-stock/`);
    await eventually(() => browser.evaluate('document.querySelector("#ticker")?.textContent.includes("9,876.54")'),
      'The live index was not displayed');
    await eventually(() => observed.stream.some(ids => ids.includes('INDEX:KOSPI') && ids.some(id => id.startsWith('KR:'))),
      'The browser did not subscribe to the current market and stocks');
    const ticker = await browser.evaluate('document.querySelector("#ticker").innerText');
    assert.match(ticker, /지연/);
    const stock = await browser.evaluate(`(() => {
      const node = [...document.querySelectorAll('#v-home [data-lp]')].find(item => /^[0-9]/.test(item.dataset.lp));
      const id = node?.dataset.lp;
      node?.closest('[data-act=buy]').click();
      return id;
    })()`);
    assert(stock, 'Fixture should include a Korean candidate');
    await eventually(() => browser.evaluate('document.querySelector("#v-buy .price")?.textContent.includes("432,199")'),
      'Stock details did not show the same quote as the live home view');
    await browser.evaluate('document.querySelector("#v-buy [data-act=period][data-arg=\\"1D\\"]").click()');
    await eventually(() => observed.intraday.includes(`KR:${stock}`) && browser.evaluate('document.querySelector("#v-buy .chart svg") != null'),
      'The chart did not render live-provider intraday data');
    streamAvailable = false;
    restPrice = 444100;
    for (const stream of streams) stream.end();
    await eventually(() => browser.evaluate('document.querySelector("#v-buy .price")?.textContent.includes("444,100")'),
      'REST did not refresh the quote after disconnecting SSE');
    streamPrice = 445200;
    streamAvailable = true;
    await eventually(() => browser.evaluate('document.querySelector("#v-buy .price")?.textContent.includes("445,200")'),
      'SSE did not reconnect and resume publishing');
    assert.deepEqual(browser.errors, []);
  });

test('the four new desk features work from their normal navigation without a quote server',
  { skip: !chrome, timeout: 90_000 }, async t => {
    browser ||= await launchBrowser();
    const site = await startSite();
    t.after(site.shutdown);
    await browser.navigate(`${site.origin}/sh-stock/`);
    const click = selector => browser.evaluate(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    const has = (selector, text) => browser.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`);

    await eventually(() => has('.desk-entry', '오늘 대응'), 'The premarket shortcut did not render');
    await click('.desk-entry');
    assert.equal(await has('.desk-workspace', '확인 대기'), true);
    await eventually(() => has('.desk-workspace', '확인함'), 'The desk did not list an item from the collection fixture');
    const first = await browser.evaluate('document.querySelector(".desk-item .desk-stock").dataset.arg');
    await click('.desk-item .desk-check');
    assert.equal(await browser.evaluate(`Boolean(document.querySelector('.desk-item .desk-stock[data-arg="${first}"]'))`), false);
    await click('.desk-workspace [data-arg="everything"]');
    assert.equal(await browser.evaluate(`document.querySelector('.desk-item .desk-stock[data-arg="${first}"]').closest('.desk-item').querySelector('.desk-check').getAttribute('aria-pressed')`), 'true');

    await click('#v-my [data-arg="scenario"]');
    assert.equal(await has('.desk-scenario', '모의 보유종목 영향도'), true);
    await click('.desk-scenario [data-arg="example"]');
    assert.equal(await has('#desk-scenario-result', '원화 평가 변화'), true);
    await browser.evaluate(`(() => {
      const input = document.querySelector('[data-desk-scenario-field="fxShock"]');
      input.value = '5';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    assert.equal(await browser.evaluate('document.querySelector("[data-desk-scenario-field=fxShock]").value'), '5');

    await click('#nav [data-arg="buy"]');
    await click('#v-buy [data-target="q-buy"][data-arg="005930"]');
    await click('#v-buy .desk-stock-actions [data-act="desk-consult"]');
    assert.equal(await has('.desk-consult', '공시 확인'), true);
    assert.equal(await has('.desk-consult', '다음 일정'), true);

    await click('#nav [data-arg="flow"]');
    await click('#v-flow [data-act="flowtab"][data-arg="desk-monitor"]');
    assert.equal(await has('#v-flow .sec-title', '장중 점검'), true);
    assert.equal(await has('#desk-monitor-content', 'VI·거래정지 상태 수신 대기'), true);
    await click('#v-flow [data-act="desk-monitor"][data-arg="all"]');
    assert.equal(await has('#desk-monitor-content', '점검 목록'), true);
    assert.deepEqual(browser.errors, []);
  });
