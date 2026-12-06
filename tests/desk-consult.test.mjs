import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../app/desk-consult.js', import.meta.url), 'utf8');
const picked = { code: '005930', name: '삼성전자', market: 'KR', exch: 'KOSPI', sector: '기술', chg: 2, src: '네이버' };
const peers = [1, -2, 4].map((chg, i) => ({ ...picked, code: String(i), chg }));
const index = { name: 'KOSPI', status: 'CLOSE', time: '2026-12-04T15:30', chg: 1.25, src: '네이버' };

function loadConsult(overrides = {}) {
  return runInNewContext(`${source}\n({ deskConsultComparison, deskConsultFilingOrigin, deskConsultText, viewDeskConsult })`, {
    URL, DESK_BASE_STOCKS: [picked, ...peers, { ...picked, code: 'AAPL', market: 'US', chg: 40 }],
    DESK_BASE_MARKET: [index], DATA_ASOF: '2026-12-05 08:00', NEWS_ASOF: '2026-12-05 08:01', NEWS: {},
    Engine: { events: () => [] },
    pc: (value, digits) => value == null ? '-' : `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`,
    ud: value => value > 0 ? 'up' : value < 0 ? 'down' : 'flat',
    esc: value => String(value).replace(/[&<>"']/g, part => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[part])),
    ...overrides,
  });
}

test('consultation compares only the snapshot with same-market peers and a closing benchmark', () => {
  const { deskConsultComparison, deskConsultText } = loadConsult();
  const open = { ...index, status: 'OPEN' };
  assert.equal(deskConsultComparison(picked, peers, [open]).length, 0);
  assert.equal(deskConsultComparison(picked, peers, [{ ...index, time: null }]).length, 0);
  assert.equal(deskConsultComparison(picked, peers.slice(1), [index]).length, 1);
  const output = deskConsultText({ ...picked, chg: 45 });
  assert.match(output, /종목 등락률 \+2\.00%/);
  assert.match(output, /KOSPI \+1\.25% · 종목 − 비교값 \+0\.75%p/);
  assert.match(output, /기술 업종 평균 \+1\.00% · 종목 − 비교값 \+1\.00%p · 비교 3종목/);
  assert.doesNotMatch(output, /45\.00/);
});

test('consultation preserves filing provenance and estimated dates without inserting arbitrary links or markup', () => {
  const original = 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261204000001';
  const { deskConsultFilingOrigin, viewDeskConsult, deskConsultText } = loadConsult({
    NEWS: { [picked.code]: { disc: [
      { t: '<img src=x> 첫 공시', dt: '2026-12-04 15:15', url: 'javascript:alert(1)' },
      { t: '둘째 공시', dt: '2026-12-04 15:30', url: original },
    ] } },
    Engine: { events: () => [{ type: '실적 발표', date: '2026-12-08', dday: 3, est: true }] },
  });
  assert.equal(deskConsultFilingOrigin(original), original);
  assert.equal(deskConsultFilingOrigin('https://dart.fss.or.kr.attacker.invalid/dsaf001/main.do?rcpNo=20261204000001'), null);
  assert.equal(deskConsultFilingOrigin('https://attacker@www.sec.gov/Archives/edgar/data/123/doc.htm'), null);
  const html = viewDeskConsult(picked);
  assert.ok(html.includes(original));
  assert.ok(html.includes('&lt;img src=x&gt;'));
  assert.doesNotMatch(html, /javascript:|<img src=x>/);
  assert.match(html, /종목별 공시 목록/);
  assert.match(html, /2026-12-08 · 실적 발표 \(추정\)/);
  assert.match(deskConsultText(picked), /공시 확인 · 2026-12-05 08:01 KST 수집/);
});
