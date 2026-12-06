/* ── 장중 점검 ── */
const DESK_MONITOR_LIMIT = 45;
const DESK_SWING = 3;
const DESK_SECTOR_GAP = 2;
const DESK_VOLUME_RATIO = 2;

function deskMonitorStocks() {
  const market = state.deskMonitorMarket || "KR";
  const scope = state.deskMonitorScope || (state.watch.size ? "watch" : "leaders");
  return DESK_BASE_STOCKS.filter(s => s.market === market && (scope !== "watch" || state.watch.has(s.code)))
    .sort((a, b) => b.mcap - a.mcap).slice(0, DESK_MONITOR_LIMIT);
}

function deskMonitorPeers(stocks, stocksToMonitor, quoteFor) {
  const groups = new Map();
  const record = (key, code, chg, time = 0) => {
    if (!Number.isFinite(chg)) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ code, chg, time });
  };
  for (const s of stocks) {
    if (s.sector) record(`${s.market}:${s.sector}:daily`, s.code, s.chg);
  }
  for (const s of stocksToMonitor) {
    const q = quoteFor(s);
    if (s.sector && deskMonitorTrade(q)) {
      record(deskMonitorPeerKey(s, q), s.code, q.chg, Date.parse(q.time));
    }
  }
  return groups;
}

function deskMonitorTrade(q) {
  return q && !q.stale && q.status === "OPEN" && ["realtime", "delayed"].includes(q.mode) &&
    Number.isFinite(Date.parse(q.time));
}

function deskMonitorPeerKey(s, q) {
  return q ? `${s.market}:${s.sector}:${q.mode}:${q.delayMinutes ?? "?"}:${q.source}` : `${s.market}:${s.sector}:daily`;
}

function deskMonitorSignals(s, quote, groups) {
  const trade = deskMonitorTrade(quote) ? quote : null;
  const chg = trade ? trade.chg : s.chg;
  const peerTime = trade ? Date.parse(trade.time) : 0;
  const peers = (groups.get(deskMonitorPeerKey(s, trade)) || []).filter(peer =>
    peer.code !== s.code && (!trade || Math.abs(peer.time - peerTime) <= 300_000));
  const gap = peers.length >= 3 && Number.isFinite(chg)
    ? chg - peers.reduce((sum, peer) => sum + peer.chg, 0) / peers.length : null;
  const ratio = trade && Number.isFinite(trade.volume) && trade.averageVolume > 0 ? trade.volume / trade.averageVolume : null;
  const eventsSupported = Boolean(quote && Object.hasOwn(quote, "marketEvent") && !quote.marketEventStale &&
    ["realtime", "delayed"].includes(quote.mode));
  const event = eventsSupported ? quote.marketEvent : null;
  const signals = [];
  if (event) signals.push({ name: event.kind === "HALT" ? "거래정지" : "VI 발동", rank: 4 });
  if (ratio >= DESK_VOLUME_RATIO) signals.push({ name: `거래량 ${ratio.toFixed(1)}배`, rank: 3 });
  if (Number.isFinite(gap) && Math.abs(gap) >= DESK_SECTOR_GAP) signals.push({ name: "업종 대비 괴리", rank: 2 });
  if (Number.isFinite(chg) && Math.abs(chg) >= DESK_SWING) signals.push({ name: "등락폭 확대", rank: 1 });
  return { stock: s, trade, event, eventQuote: quote, chg, gap, peerCount: peers.length, ratio, eventsSupported, signals };
}

function deskMonitorRow(row) {
  const { stock: s, trade, event, eventQuote, chg, gap, peerCount, signals } = row;
  const diff = Number.isFinite(gap) ? `${gap > 0 ? "+" : ""}${gap.toFixed(1)}%p` : null;
  const eventTime = event && Number.isFinite(Date.parse(event.time)) ? `${quoteClock.format(new Date(event.time))} KST` : null;
  const signalText = signals.map(signal => `<span class="desk-chip ${signal.rank === 4 ? "desk-chip-strong" : ""}">${esc(signal.name)}</span>`).join("");
  return `<article class="desk-row desk-monitor-row">
    <div class="desk-row-main"><button type="button" class="desk-stock" data-act="buy" data-arg="${esc(s.code)}">${esc(s.name)}</button>
      <small>${esc(s.code)} · ${esc(s.sector)}</small><div class="desk-tags">${signalText}</div>
      ${eventTime ? `<small>${eventTime} · ${esc(eventQuote.source)}${eventQuote.mode === "delayed" ? ` · ${eventQuote.delayMinutes != null ? `${eventQuote.delayMinutes}분 지연` : "지연 시세"}` : ""}</small>` : ""}
    </div>
    <div class="desk-row-number"><b class="num ${ud(chg)}">${pc(chg, 2)}</b>
      ${diff ? `<small title="${trade ? "같은 시세 구분의 화면 내 업종 종목" : "같은 시장·업종의 수집 종목"} ${peerCount}개">업종 대비 ${diff}</small>` : ""}
      ${trade ? quoteMeta(trade) : `<small>${esc(DATA_ASOF.slice(5))} 수집</small>`}
    </div></article>`;
}

function deskMonitorContent() {
  const stocks = deskMonitorStocks();
  const quotes = new Map(stocks.map(s => [s.code, publicStockQuote(s)]));
  const quoteFor = s => quotes.get(s.code);
  const groups = deskMonitorPeers(DESK_BASE_STOCKS, stocks, quoteFor);
  const rows = stocks.map(s => deskMonitorSignals(s, quoteFor(s), groups));
  const available = rows.filter(row => row.trade).length;
  const volumeAvailable = rows.filter(row => row.ratio != null).length;
  const eventsAvailable = rows.filter(row => row.eventsSupported).length;
  const alerts = rows.filter(row => row.signals.length).length;
  const filtered = (state.deskMonitorAll ? rows : rows.filter(row => row.signals.length)).sort((a, b) =>
    (b.signals[0]?.rank || 0) - (a.signals[0]?.rank || 0) || Math.abs(b.chg || 0) - Math.abs(a.chg || 0));
  return `<div class="desk-summary desk-metrics">
    <div class="desk-metric"><span>점검 종목</span><b class="num">${stocks.length}개</b></div>
    <div class="desk-metric"><span>조건 해당</span><b class="num">${alerts}개</b></div>
    <div class="desk-metric"><span>장중 시세 수신</span><b class="num">${available}개</b></div>
  </div>
  <div class="card desk-card"><div class="card-h"><div class="card-t">${state.deskMonitorAll ? "점검 목록" : "먼저 볼 종목"}</div><span class="card-s">${filtered.length}개</span></div>
    ${filtered.length ? filtered.map(deskMonitorRow).join("") : `<p class="empty-note">${!stocks.length ? "이 시장에 등록한 관심종목이 없습니다. 시총 상위를 선택해 보세요." : "현재 기준에 해당하는 종목이 없습니다."}</p>`}
  </div>
  <p class="note">등락폭 ${DESK_SWING}% 이상, 동종업종 평균과 ${DESK_SECTOR_GAP}%p 이상 차이, 일평균 거래량 대비 ${DESK_VOLUME_RATIO}배 이상을 표시합니다. 업종 비교에는 같은 시장의 비교 종목이 3개 이상 필요합니다.</p>
  <p class="note">${volumeAvailable ? `장중 거래량 수신 ${volumeAvailable}개` : "장중 거래량 수신 대기"} · ${eventsAvailable ? `VI·거래정지 상태 수신 ${eventsAvailable}개` : "VI·거래정지 상태 수신 대기"}. 장중 시세가 없는 종목에는 마지막 수집 데이터를 표시합니다.</p>`;
}

function viewDeskMonitor() {
  const scope = state.deskMonitorScope || (state.watch.size ? "watch" : "leaders");
  return `<div class="sec-title">장중 점검</div>
    <div class="desk-controls">
      ${seg([["kr", "국내"], ["us", "미국"]], (state.deskMonitorMarket || "KR").toLowerCase(), "desk-monitor")}
      ${seg([["watch", "관심종목"], ["leaders", "시총 상위"]], scope, "desk-monitor")}
      ${seg([["signals", "조건 해당"], ["all", "전체"]], state.deskMonitorAll ? "all" : "signals", "desk-monitor")}
    </div><div id="desk-monitor-content">${deskMonitorContent()}</div>`;
}

function deskMonitorFilter(value) {
  if (["kr", "us"].includes(value)) state.deskMonitorMarket = value.toUpperCase();
  if (["watch", "leaders"].includes(value)) state.deskMonitorScope = value;
  if (["signals", "all"].includes(value)) state.deskMonitorAll = value === "all";
}

function refreshDeskMonitor() {
  if (state.view !== "flow" || state.flowTab !== "desk-monitor") return;
  const target = $("#desk-monitor-content");
  // Preserve focus on a keyboard-operated stock row while a stream update arrives.
  if (target && !target.contains(document.activeElement)) target.innerHTML = deskMonitorContent();
}
