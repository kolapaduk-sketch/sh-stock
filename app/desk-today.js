/* MY → 오늘 대응 */
const deskTodayState = { market: 'all', unseen: true, history: [], loading: false, loaded: false };
const deskTodayIndex = { KR: ['KOSPI', 'KOSDAQ'], US: ['S&P500', 'NASDAQ'] };
const deskTodayFormatDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
const deskTodayFormatAmount = new Intl.NumberFormat('ko-KR', { signDisplay: 'always', maximumFractionDigits: 1 });
const deskTodayMoveThreshold = 3;
const deskTodayTargetThreshold = 5;
let deskTodaySeen;

function deskTodayDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : '';
}

function deskTodaySession(indices, market) {
  const names = deskTodayIndex[market] || [];
  return (indices || []).filter(index => names.includes(index.name)).map(index => deskTodayDate(index.time)).sort().at(-1) || '';
}

function deskTodaySnapshot(snap) {
  const byId = new Map();
  if (Array.isArray(snap.stocks)) {
    for (const row of snap.stocks) if (row?.market && row.code) byId.set(`${row.market}:${row.code}`, row);
  } else if (Array.isArray(snap.rows) && Array.isArray(snap.keys)) {
    const fields = ['market', 'code', 'flow', 'target', 'cur', 'nAnalyst'];
    const indices = Object.fromEntries(fields.map(key => [key, snap.keys.indexOf(key)]));
    for (const row of snap.rows) {
      const stock = Object.fromEntries(fields.map(key => [key, row[indices[key]]]));
      if (stock.market && stock.code) byId.set(`${stock.market}:${stock.code}`, stock);
    }
  }
  return { asof: snap.asof, sessions: { KR: deskTodaySession(snap.market, 'KR'), US: deskTodaySession(snap.market, 'US') }, byId };
}

function deskTodayFlowDay(stock) {
  const date = stock?.flow?.date;
  return typeof date === 'string' && /^\d{8}$/.test(date) ? date : '';
}

function deskTodayPreviousFlow(stock, history) {
  const date = deskTodayFlowDay(stock);
  if (!date) return null;
  const id = `${stock.market}:${stock.code}`;
  return history.map(snapshot => snapshot.byId.get(id))
    .filter(row => deskTodayFlowDay(row) && deskTodayFlowDay(row) < date)
    .sort((a, b) => deskTodayFlowDay(b).localeCompare(deskTodayFlowDay(a)))[0] || null;
}

function deskTodayPreviousTarget(stock, history, session, currentAsof) {
  const id = `${stock.market}:${stock.code}`;
  for (const snap of history) {
    const previousSession = snap.sessions[stock.market];
    const previousAsof = deskTodayDate(snap.asof);
    const earlier = session && previousSession ? previousSession < session : previousAsof && previousAsof < deskTodayDate(currentAsof);
    if (!earlier) continue;
    const row = snap.byId.get(id);
    if (row?.cur && row.cur === stock.cur && Number.isFinite(row.target) && row.target > 0) return { row, asof: snap.asof };
  }
  return null;
}

function deskTodayItems(stocks, indices, events, history, asof) {
  const sessions = { KR: deskTodaySession(indices, 'KR'), US: deskTodaySession(indices, 'US') };
  const eventsById = new Map();
  for (const e of events) {
    const id = `${e.s.market}:${e.s.code}`;
    if (!eventsById.has(id)) eventsById.set(id, []);
    eventsById.get(id).push(e);
  }
  const items = [];
  for (const s of stocks) {
    const id = `${s.market}:${s.code}`;
    const reasons = [];
    for (const event of eventsById.get(id) || []) {
      reasons.push({ kind: 'event', weight: event.dday === 0 ? 100 : 88, key: `${event.type}:${event.date}:${event.dday}`, event });
    }

    if (Number.isFinite(s.chg) && Math.abs(s.chg) >= deskTodayMoveThreshold) {
      reasons.push({ kind: 'move', weight: 48 + Math.min(Math.abs(s.chg) * 3, 36),
        key: `${sessions[s.market] || deskTodayDate(asof)}:${s.chg}`, value: s.chg });
    }

    const previousFlow = deskTodayPreviousFlow(s, history);
    if (previousFlow) {
      for (const [field, name] of [['f1', '외국인'], ['o1', '기관']]) {
        const before = previousFlow.flow[field], after = s.flow[field];
        if (Number.isFinite(before) && Number.isFinite(after) && before * after < 0) {
          reasons.push({ kind: 'flow', weight: 58, key: `${field}:${s.flow.date}:${before}:${after}`,
            name, before, after, previousDate: previousFlow.flow.date, date: s.flow.date });
        }
      }
    }

    if (Number.isFinite(s.target) && s.target > 0) {
      const previousTarget = deskTodayPreviousTarget(s, history, sessions[s.market], asof);
      if (previousTarget) {
        const change = (s.target / previousTarget.row.target - 1) * 100;
        if (Math.abs(change) + 1e-8 >= deskTodayTargetThreshold) {
          reasons.push({ kind: 'target', weight: 52, key: `${sessions[s.market] || deskTodayDate(asof)}:${s.target}:${s.nAnalyst}`,
            before: previousTarget.row.target, after: s.target, previousCount: previousTarget.row.nAnalyst,
            count: s.nAnalyst, change, previousAsof: previousTarget.asof });
        }
      }
    }

    if (reasons.length) {
      reasons.sort((a, b) => b.weight - a.weight);
      items.push({ s, reasons, id: [id, ...reasons.map(reason => `${reason.kind}:${reason.key}`).sort()].join('|') });
    }
  }
  return items.sort((a, b) => b.reasons[0].weight - a.reasons[0].weight || b.reasons.length - a.reasons.length || (b.s.mcap || 0) - (a.s.mcap || 0));
}

function deskTodayFilter(value) {
  if (['all', 'KR', 'US'].includes(value)) deskTodayState.market = value;
  if (value === 'unseen' || value === 'everything') deskTodayState.unseen = value === 'unseen';
}

function deskTodayConfirmed() {
  if (!deskTodaySeen) {
    const saved = store.get('desk_today_seen', []);
    deskTodaySeen = new Set(Array.isArray(saved) ? saved.filter(id => typeof id === 'string').slice(-600) : []);
  }
  return deskTodaySeen;
}

function deskTodayToggle(id) {
  if (typeof id !== 'string' || !id || id.length > 800) return;
  const seen = deskTodayConfirmed();
  if (seen.has(id)) seen.delete(id);
  else seen.add(id);
  if (seen.size > 600) seen.delete(seen.values().next().value);
  store.set('desk_today_seen', [...seen]);
}

function deskTodayScope() {
  const markets = ['KR', 'US'];
  const watch = DESK_BASE_STOCKS.filter(stock => state.watch.has(stock.code));
  if (watch.length) return { stocks: watch, personal: true };
  const stocks = markets.flatMap(market => DESK_BASE_STOCKS.filter(stock => stock.market === market && stock.mcap > 0)
    .sort((a, b) => b.mcap - a.mcap).slice(0, 15));
  return { stocks, personal: false };
}

function deskTodayEvents(stocks, now = new Date()) {
  const today = Date.parse(deskTodayFormatDay.format(now) + 'T00:00:00Z');
  const events = [];
  for (const s of stocks) {
    for (const [type, day] of [['실적 발표', s.earn], ['배당락', s.exdiv]]) {
      if (!deskTodayDate(day)) continue;
      const dday = (Date.parse(deskTodayDate(day) + 'T00:00:00Z') - today) / 864e5;
      if (dday === 0 || dday === 1) events.push({ s, type, date: deskTodayDate(day), dday, est: type === '실적 발표' && s.earnEst });
    }
  }
  return events;
}

async function ensureDeskToday() {
  if (deskTodayState.loading || deskTodayState.loaded) return;
  deskTodayState.loading = true;
  try {
    const dates = [...baseCandidates()].sort().reverse().slice(0, 4);
    const loads = await Promise.all(dates.slice(0, 2).map(loadSnap));
    deskTodayState.history = loads.filter(Boolean).map(deskTodaySnapshot);
    const currentSessions = ['KR', 'US'].map(market => deskTodaySession(DESK_BASE_MARKET, market));
    const hasPriorSession = ['KR', 'US'].every((market, index) => !currentSessions[index] ||
      deskTodayState.history.some(snap => snap.sessions[market] && snap.sessions[market] < currentSessions[index]));
    if ((!hasPriorSession || !deskTodayState.history.length) && dates.length > 2) {
      const older = await Promise.all(dates.slice(2).map(loadSnap));
      deskTodayState.history.push(...older.filter(Boolean).map(deskTodaySnapshot));
    }
  } finally {
    deskTodayState.loading = false;
    deskTodayState.loaded = true;
    if (state.view === 'my' && state.myTab === 'desk') render();
  }
}

function deskTodayDisplayDate(date) {
  return date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
}

function deskTodayReasonText(reason, stock) {
  if (reason.kind === 'event') {
    const event = reason.event;
    return [event.type, `${event.dday === 0 ? '오늘' : '내일'} · ${event.date}${event.est ? ' (추정)' : ' (예정)'}`, 'Yahoo Finance 일정'];
  }
  if (reason.kind === 'move') return ['큰 등락', `${pc(reason.value, 2)} · 전 거래일 종가 대비`, stock.market === 'KR' ? '네이버 증권 수집 시세' : 'Yahoo Finance 수집 시세'];
  if (reason.kind === 'flow') {
    return [`${reason.name} ${reason.after > 0 ? '순매수' : '순매도'} 전환`,
      `${deskTodayDisplayDate(reason.previousDate)} ${deskTodayFormatAmount.format(reason.before)}억 → ${deskTodayDisplayDate(reason.date)} ${deskTodayFormatAmount.format(reason.after)}억`,
      '네이버 증권 수급 · 금액 근사치'];
  }
  const coverage = Number.isFinite(reason.previousCount) && Number.isFinite(reason.count) && reason.previousCount !== reason.count
    ? ` · 집계 ${reason.previousCount}→${reason.count}명` : '';
  return ['평균 목표가 변경', `${money(stock, reason.before)} → ${money(stock, reason.after)} (${pc(reason.change, 1)})${coverage}`,
    `Yahoo Finance · ${reason.previousAsof} 수집본 비교`];
}

function deskTodayItemHtml(item, seen) {
  const { s, reasons, id } = item;
  return `<article class="desk-item${seen ? ' desk-reviewed' : ''}">
    <div class="desk-row-head"><button class="desk-stock" data-act="buy" data-arg="${esc(s.code)}"><b>${esc(s.name)}</b> <small>${esc(s.market === 'KR' ? '국내' : '미국')} · ${esc(s.code)}</small></button>
      <button class="desk-check" data-act="desktoggle" data-arg="${esc(id)}" aria-pressed="${seen}">${seen ? '확인됨' : '확인함'}</button></div>
    <ul class="desk-reasons">${reasons.map(reason => {
      const [title, detail, source] = deskTodayReasonText(reason, s);
      return `<li><b>${esc(title)}</b><span class="num">${esc(detail)}</span><small>${esc(source)}</small></li>`;
    }).join('')}</ul></article>`;
}

function viewDeskToday() {
  const scope = deskTodayScope();
  const items = deskTodayItems(scope.stocks, DESK_BASE_MARKET, deskTodayEvents(scope.stocks), deskTodayState.history, DATA_ASOF);
  const confirmed = deskTodayConfirmed();
  const marketItems = items.filter(item => deskTodayState.market === 'all' || item.s.market === deskTodayState.market);
  const unread = marketItems.filter(item => !confirmed.has(item.id));
  const shown = deskTodayState.unseen ? unread : marketItems;
  const note = deskTodayState.loading || !deskTodayState.loaded ? '이전 수집본을 불러오는 중입니다.'
    : !deskTodayState.history.length ? '비교할 이전 수집본이 없어 일정과 수집 등락률을 표시합니다.' : '';
  return `<section class="desk-workspace" aria-label="오늘 대응">
    <div class="desk-intro"><div><div class="sec-title">오늘 대응</div><p class="sec-sub">${scope.personal ? `관심종목 ${scope.stocks.length}개` : '관심종목 추가 전 · 국내·미국 시총 상위 각 15개'} · ${esc(DATA_ASOF)} 수집</p></div>
      ${scope.personal ? '<button class="desk-link" data-act="myt" data-arg="cal">전체 일정</button>' : '<button class="desk-link" data-act="go" data-arg="buy">관심종목 추가</button>'}</div>
    <div class="desk-summary">${marketItems.length}종목 중 <strong>${unread.length}</strong>종목 확인 대기</div>
    <div class="desk-filters">${seg([['unseen', '미확인'], ['everything', '전체 보기']], deskTodayState.unseen ? 'unseen' : 'everything', 'deskfilter')}
      ${seg([['all', '전 시장'], ['KR', '국내'], ['US', '미국']], deskTodayState.market, 'deskfilter')}</div>
    ${note ? `<p class="note" role="status">${esc(note)}</p>` : ''}
    <div class="desk-list">${shown.length ? shown.map(item => deskTodayItemHtml(item, confirmed.has(item.id))).join('')
      : `<div class="card empty-note">${marketItems.length ? '이 시장의 모든 항목을 확인했습니다.' : '선택한 종목에서 표시 기준에 해당하는 변화가 없습니다.'}</div>`}</div>
    <p class="note">직전 수집 시세 기준 등락률 ±${deskTodayMoveThreshold}% 이상, 평균 목표가 비교 ±${deskTodayTargetThreshold}% 이상을 표시합니다. 일정은 변경될 수 있습니다.</p>
  </section>`;
}
