/* ── 30초 상담 카드 ── */
function deskConsultBenchmark(stock) {
  if (stock.market === "KR") return ["KOSPI", "KOSDAQ"].includes(stock.exch) ? stock.exch : null;
  if (stock.market === "US") return stock.exch === "NASDAQ" ? "NASDAQ" : "S&P500";
  return null;
}

function deskConsultComparison(stock, stocks, market) {
  const index = market.find(row => row.name === deskConsultBenchmark(stock));
  const date = typeof index?.time === "string" ? index.time.match(/^\d{4}-\d{2}-\d{2}/)?.[0] : null;
  // 장중 시세를 섞지 않는다. 지수 정규장 종료 여부를 확인할 수 있는 수집본만 비교한다.
  const closingSnapshot = date && (index.status === "CLOSE" || index.status === "CLOSED" || index.prevDay === true);
  if (!closingSnapshot || !Number.isFinite(stock.chg)) return [];

  const comparisons = [];
  if (Number.isFinite(index.chg)) {
    comparisons.push({ name: index.name, change: index.chg, gap: stock.chg - index.chg, source: index.src, date });
  }
  const peers = stock.sector && stock.sector !== "기타" ? stocks.filter(peer => peer.market === stock.market &&
    peer.sector === stock.sector && peer.code !== stock.code && Number.isFinite(peer.chg)) : [];
  if (peers.length >= 3) {
    const change = peers.reduce((sum, peer) => sum + peer.chg, 0) / peers.length;
    comparisons.push({ name: `${stock.sector} 업종 평균`, change, gap: stock.chg - change, count: peers.length });
  }
  return comparisons;
}

function deskConsultFilingOrigin(url) {
  if (typeof url !== "string" || !url) return null;
  try {
    const link = new URL(url);
    if (link.protocol !== "https:" || link.port || link.username || link.password) return null;
    const dart = link.hostname === "dart.fss.or.kr" && link.pathname === "/dsaf001/main.do" && /^\d{14}$/.test(link.searchParams.get("rcpNo") || "");
    const kind = link.hostname === "kind.krx.co.kr" && link.pathname === "/common/disclsviewer.do" && /^\d+$/.test(link.searchParams.get("acptno") || "");
    const edgar = ["www.sec.gov", "sec.gov"].includes(link.hostname) && /^\/Archives\/edgar\/data\/\d+\//i.test(link.pathname);
    return dart || kind || edgar ? link.href : null;
  } catch {
    return null;
  }
}

function deskConsultData(stock) {
  const base = DESK_BASE_STOCKS.find(row => row.code === stock.code && row.market === stock.market);
  const priceSource = base?.src === "Yahoo" ? "Yahoo Finance" : base?.src || (stock.market === "KR" ? "네이버 증권" : "Yahoo Finance");
  const filingAsOf = typeof NEWS_ASOF === "string" ? NEWS_ASOF : DATA_ASOF;
  const filings = Array.isArray(NEWS[stock.code]?.disc) ? NEWS[stock.code].disc.filter(item => typeof item?.t === "string" && item.t.trim()) : [];
  const documents = filings.slice().sort((a, b) => String(b.dt || "").localeCompare(String(a.dt || ""))).slice(0, 3)
    .map(item => ({ title: item.t, date: typeof item.dt === "string" ? item.dt : "", link: deskConsultFilingOrigin(item.url) }));
  const events = Engine.events([stock], 30).slice(0, 2);
  const comparisons = base ? deskConsultComparison(base, DESK_BASE_STOCKS, DESK_BASE_MARKET) : [];
  const lookup = stock.market === "KR"
    ? { label: "종목별 공시 목록 · 네이버 증권", href: `https://finance.naver.com/item/news_notice.naver?code=${encodeURIComponent(stock.code)}` }
    : { label: "공시 검색 · SEC EDGAR", href: "https://www.sec.gov/edgar/search/" };
  const question = events[0]?.dday <= 3 ? "가까운 발표 일정과 확정 여부를 확인하세요."
    : comparisons.some(row => Math.abs(row.gap) >= 2) ? "업종·지수와 차이가 난 구간의 공시 시각과 거래 흐름을 함께 확인하세요."
    : "공시 시각과 가격이 움직인 시점을 대조해 추가로 확인할 내용을 정리하세요.";
  return { base, priceSource, filingAsOf, documents, events, comparisons, lookup, question };
}

function deskConsultGap(value) {
  if (Math.abs(value) < 0.005) return "0.00%p";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%p`;
}

function viewDeskConsult(stock) {
  const { base, priceSource, filingAsOf, documents, events, comparisons, lookup, question } = deskConsultData(stock);
  const eventLabel = e => `${e.date} · ${e.type}${e.est ? " (추정)" : ""}`;
  return `<section class="card desk-card desk-consult" aria-labelledby="desk-consult-title">
    <div class="card-h"><div id="desk-consult-title" class="card-t">30초 상담 카드</div>
      <button class="card-s link noprint" data-act="desk-consult" data-arg="${esc(stock.code)}" aria-label="상담 카드 닫기">닫기</button></div>
    <div class="desk-metrics">
      <div class="desk-metric"><span>종목 등락률 · 수집본</span><b class="num ${ud(base?.chg)}">${pc(base?.chg, 2)}</b><small>${esc(priceSource)} · ${esc(DATA_ASOF)} KST 수집</small></div>
      ${comparisons.map(row => `<div class="desk-metric"><span>${esc(row.name)} ${pc(row.change, 2)}</span><b class="num ${ud(row.gap)}">${deskConsultGap(row.gap)}</b><small>종목 − 비교값${row.count ? ` · 비교 종목 ${row.count}개` : ` · ${esc(row.source || "지수 수집본")} ${esc(row.date)}`}</small></div>`).join("")}
    </div>
    <p class="note">${comparisons.length ? "동일 수집본의 일간 등락률 비교입니다. 종목별 거래 시각은 수집본에서 제공되지 않습니다." : "정규장 종료 기준을 확인할 수 있는 비교자료가 있으면 등락률 차이를 표시합니다."}</p>
    <div class="desk-panel"><h3>공시 확인</h3>
      ${documents.length ? `<ul class="desk-list">${documents.map(item => `<li>${item.link ? `<a href="${esc(item.link)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a>` : `<span>${esc(item.title)}</span>`}${item.date ? `<small>${esc(item.date)}</small>` : ""}</li>`).join("")}</ul><p class="note">${esc(filingAsOf)} KST 수집</p>` : `<p class="note">${NEWS[stock.code] ? "수집된 공시가 없습니다." : "공시 자료를 불러오는 중이거나 수집본이 없습니다."}</p>`}
      <a class="link" href="${esc(lookup.href)}" target="_blank" rel="noopener noreferrer">${esc(lookup.label)} ›</a>
    </div>
    <div class="desk-panel"><h3>다음 일정</h3>
      ${events.length ? `<ul class="desk-list">${events.map(e => `<li>${esc(eventLabel(e))}</li>`).join("")}</ul><p class="note">출처 Yahoo Finance · 확정 일정은 회사 발표에서 확인</p>` : '<p class="note">수집본에 30일 이내 일정이 없습니다.</p>'}
    </div>
    <div class="desk-panel"><h3>상담 전 확인할 점</h3><p>${esc(question)}</p></div>
    <button class="desk-chip noprint" data-act="desk-consult-copy" data-arg="${esc(stock.code)}">이 카드 내용 복사</button>
  </section>`;
}

function deskConsultText(stock) {
  const { base, priceSource, filingAsOf, documents, events, comparisons, lookup, question } = deskConsultData(stock);
  return [
    `[30초 상담 카드] ${stock.name} (${stock.code})`,
    `${DATA_ASOF} KST 수집 · 종목 등락률 ${pc(base?.chg, 2)} · ${priceSource}`,
    ...comparisons.map(row => `${row.name} ${pc(row.change, 2)} · 종목 − 비교값 ${deskConsultGap(row.gap)}${row.count ? ` · 비교 ${row.count}종목` : ` · ${row.date} ${row.source || "지수 수집본"}`}`),
    ...(comparisons.length ? ["동일 수집본의 일간 등락률 비교. 종목별 거래 시각은 수집본에서 제공되지 않습니다."] : []),
    "", documents.length ? `공시 확인 · ${filingAsOf} KST 수집` : "공시 확인", ...documents.map(item => `- ${item.title}${item.date ? ` · ${item.date}` : ""}${item.link ? ` · ${item.link}` : ""}`),
    `${lookup.label} ${lookup.href}`,
    "", "다음 일정 · Yahoo Finance", ...(events.length ? events.map(e => `- ${e.date} ${e.type}${e.est ? " (추정)" : ""}`) : ["수집본에 30일 이내 일정이 없습니다."]),
    "", "상담 전 확인할 점", question,
  ].join("\n");
}
