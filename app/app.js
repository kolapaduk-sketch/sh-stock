// ─────────────────────────────────────────────────────────────
// SH STOCK · UI
// ─────────────────────────────────────────────────────────────
const $ = s => document.querySelector(s);
const byCode = Object.fromEntries(STOCKS.map(s => [s.code, s]));
// Keep collection-time values available for desk comparisons after live overlays update the main views.
const DESK_BASE_STOCKS = STOCKS.map(s => Object.freeze({ ...s }));
const DESK_BASE_MARKET = MARKET.map(m => Object.freeze({ ...m }));
const SNAPSHOT_PREVIEW = window.SH_STOCK_PREVIEW || window.location?.protocol === "file:";
const SECTORS = [...new Set(STOCKS.map(s => s.sector))].sort();
window.NEWS = window.NEWS || {};
const hasNews = code => !!NEWS[code];
// 종목별 상세 파일(app/detail/<코드>.js: 1년 주가·뉴스·공시)은 종목을 열 때만 불러온다
const DETAIL_STATE = {};
const detailFile = code => "detail/" + code.replace(/[^A-Za-z0-9_-]/g, "_") + ".js";
function loadDetail(code) {
  if (DETAIL_STATE[code]) return DETAIL_STATE[code];
  return (DETAIL_STATE[code] = new Promise(res => {
    const sc = document.createElement("script");
    sc.src = detailFile(code) + "?v=" + encodeURIComponent(DATA_ASOF);
    sc.onload = () => {
      const d = window.DETAIL && window.DETAIL[code], s = byCode[code];
      if (d && s) { s.hist = d.hist; NEWS[code] = { news: d.news || [], disc: d.disc || [] }; }
      res(!!d);
    };
    sc.onerror = () => res(false);
    document.body.appendChild(sc);
  }));
}
function neededDetails() {
  if (state.view === "buy") return [state.buy];
  if (state.view === "sell") return [state.sell];
  if (state.view === "my" && state.myTab === "cmp") return state.cmp;
  return [];
}
function ensureDetails() {
  const miss = neededDetails().filter(c => c && byCode[c] && !byCode[c].hist && !DETAIL_STATE[c]);
  if (miss.length) Promise.all(miss.map(loadDetail)).then(() => render());
}

const store = {
  get(k, d) { try { const v = localStorage.getItem("sh_" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("sh_" + k, JSON.stringify(v)); } catch {} },
};
const SCR_DEFAULT = { market: "all", sector: "", perMax: "", roeMin: "", divMin: "", scoreMin: "", capMin: "", upMin: "" };
const state = {
  view: "home", buy: null, sell: null, mode: "similar", period: "3M",
  homeMkt: "all", altMkt: "all", briefMkt: "KR", scr: { ...SCR_DEFAULT },
  myTab: "desk", calScope: "mine", perfMkt: "all", perfBase: null,
  watch: new Set(store.get("watch", [])),
  cmp: store.get("cmp", []).filter(c => byCode[c]),
};

/* ── formatters ── */
const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const won = n => Math.round(n).toLocaleString("ko-KR");
const cap = eok => eok >= 10000 ? (eok / 10000).toLocaleString("ko-KR", { maximumFractionDigits: eok >= 1e6 ? 0 : 1 }) + "조" : won(eok) + "억";
const pc = (v, d = 1) => v == null ? "-" : (v > 0 ? "+" : "") + v.toFixed(d) + "%";
const ud = v => v > 0 ? "up" : v < 0 ? "down" : "flat";
const arrow = v => v > 0 ? "▲" : v < 0 ? "▼" : "";
const x = (v, unit = "", d = 1) => v == null ? "-" : v.toFixed(d) + unit;
const money = Engine.money;
const krwHint = s => s.cur === "USD" ? `≈ ${won(s.price * USDKRW)}원` : "";
const mktBadge = s => `<span class="badge ${s.market === "US" ? "b-us" : "b-kr"}">${s.market === "US" ? "미국" : "국내"}</span>`;
const perTxt = s => s.per > 0 ? s.per.toFixed(1) + "배" : "적자";
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
function scoreColor(t) { return t >= 68 ? ["var(--up-soft)", "var(--up)"] : t >= 58 ? ["var(--brand-soft)", "var(--brand)"] : t >= 45 ? ["var(--line-2)", "var(--t2)"] : ["var(--down-soft)", "var(--down)"]; }
const sbadge = t => { const [bg, fg] = scoreColor(t); return `<div class="sbadge num" style="background:${bg};color:${fg}">${t}</div>`; };
const riskBadge = s => `<span class="badge risk r${Engine.riskTier(s)}">위험 ${Engine.riskLabel(s)}</span>`;
const seg = (items, cur, act, cls = "") => `<div class="seg ${cls}">${items.map(([v, l]) => `<button data-act="${act}" data-arg="${v}" class="${cur === v ? "on" : ""}">${l}</button>`).join("")}</div>`;
const CMP_COLORS = ["#F37321", "#1E64D8", "#12A26B", "#8B5CF6"];
const ICON = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  swap: '<path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3"/>',
  star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  print: '<path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M6 14h12v7H6z"/>',
  cmp: '<rect x="3" y="4" width="7" height="16" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/>',
  note: '<path d="M4 4h12l4 4v12H4z"/><path d="M8 12h8M8 16h5"/>',
};
const ic = (k, sz = 18) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;

let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 1800); }
async function copyText(t, msg) {
  try { await navigator.clipboard.writeText(t); }
  catch { const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
  toast(msg);
}

/* ── components ── */
function series(s, period) {
  if (period === "1D") period = "1M";
  if (!s.hist) return [s.price, s.price];
  const len = Math.min({ "1M": 21, "3M": 63, "6M": 126, "1Y": 250 }[period], s.hist.length);
  const d = s.hist.slice(-len);
  d[d.length - 1] = s.price;
  return d;
}
const MA_COLORS = { 20: "#F5A623", 60: "#12A26B", 120: "#8B5CF6" };
function chartSVG(s, period) {
  const d = series(s, period);
  const t = Engine.tech(s), off = s.hist.length - d.length;
  const mas = t ? [[20, t.m20], [60, t.m60], [120, t.m120]].map(([n, a]) => [n, a.slice(off)]) : [];
  const allV = d.concat(...mas.map(([, a]) => a.filter(v => v != null)));
  const lo = Math.min(...allV), hi = Math.max(...allV), W = 400, H = 150, pad = 8;
  const X = i => (i / (d.length - 1)) * W, Y = v => pad + (1 - (v - lo) / (hi - lo || 1)) * (H - pad * 2);
  const line = d.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  const r = (d[d.length - 1] / d[0] - 1) * 100;
  const col = r >= 0 ? "#E5322D" : "#1E64D8";
  const yb = Y(d[0]).toFixed(1);
  return {
    r, lo, hi,
    svg: `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs><linearGradient id="ga" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".18"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
      <line x1="0" x2="${W}" y1="${yb}" y2="${yb}" stroke="#C3CBD6" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
      <path d="${line}L${W},${H}L0,${H}Z" fill="url(#ga)"/>
      ${mas.map(([n, a]) => { let p = "", st = false; a.forEach((v, i) => { if (v == null) return; p += `${st ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; st = true; }); return p ? `<path d="${p}" fill="none" stroke="${MA_COLORS[n]}" stroke-width="1.2" stroke-opacity=".9" vector-effect="non-scaling-stroke"/>` : ""; }).join("")}
      <path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg>`
  };
}
// 여러 종목 수익률 비교 (시작점 = 100)
function overlaySVG(list, period) {
  const ds = list.map(s => { const d = series(s, period); return d.map(v => v / d[0] * 100); });
  const all = ds.flat(), lo = Math.min(...all), hi = Math.max(...all), W = 400, H = 160, pad = 8;
  const Y = v => pad + (1 - (v - lo) / (hi - lo || 1)) * (H - pad * 2);
  const paths = ds.map((d, k) => `<path d="${d.map((v, i) => `${i ? "L" : "M"}${(i / (d.length - 1) * W).toFixed(1)},${Y(v).toFixed(1)}`).join("")}" fill="none" stroke="${CMP_COLORS[k]}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${Y(100)}" y2="${Y(100)}" stroke="#C3CBD6" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>${paths}</svg>`;
}

function gauge(t) {
  const C = 2 * Math.PI * 46, [, fg] = scoreColor(t);
  return `<div class="gauge"><svg viewBox="0 0 108 108"><circle cx="54" cy="54" r="46" fill="none" stroke="#EEF1F5" stroke-width="10"/>
    <circle cx="54" cy="54" r="46" fill="none" stroke="${fg}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C * t / 100} ${C}"/></svg>
    <div class="gauge-n"><div><b class="num" style="color:${fg}">${t}</b><span>종합점수</span></div></div></div>`;
}

function radar(fs) {
  const keys = Object.keys(Engine.WEIGHTS), cx = 120, cy = 98, R = 70;
  const pt = (i, v) => { const a = -Math.PI / 2 + i * 2 * Math.PI / keys.length; return [cx + Math.cos(a) * R * v / 100, cy + Math.sin(a) * R * v / 100]; };
  const poly = vals => keys.map((k, i) => pt(i, vals[k]).map(n => n.toFixed(1)).join(",")).join(" ");
  let g = "";
  for (const lv of [25, 50, 75, 100]) g += `<polygon points="${poly(Object.fromEntries(keys.map(k => [k, lv])))}" fill="none" stroke="#E6EAF0"/>`;
  keys.forEach((k, i) => { const [ex, ey] = pt(i, 100), [lx, ly] = pt(i, 124); g += `<line x1="${cx}" y1="${cy}" x2="${ex}" y2="${ey}" stroke="#E6EAF0"/><text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11" font-weight="600" fill="#4B5563">${Engine.FACTOR_LABEL[k]}</text>`; });
  [].concat(fs).forEach((f, j, arr) => {
    const col = arr.length > 1 ? CMP_COLORS[j] : "#F37321";
    g += `<polygon points="${poly(f)}" fill="${col}" fill-opacity="${arr.length > 1 ? .08 : .18}" stroke="${col}" stroke-width="2"/>`;
    if (arr.length === 1) keys.forEach((k, i) => { const [px, py] = pt(i, f[k]); g += `<circle cx="${px}" cy="${py}" r="3" fill="${col}"/>`; });
  });
  return `<svg width="240" height="196" viewBox="0 0 240 196">${g}</svg>`;
}

function searchBox(id, ph, chips = true) {
  const popular = ["005930", "000660", "NVDA", "AAPL", "TSLA", "012450", "PLTR", "105560"].filter(c => byCode[c]);
  return `<div class="search noprint"><div class="search-box">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8A94A3" stroke-width="2.2" stroke-linecap="round">${ICON.search}</svg>
      <input id="${id}" placeholder="${ph}" autocomplete="off"></div>
      <div class="sugg" id="${id}-sg"></div></div>
    ${chips ? `<div class="chips noprint">${popular.map(c => `<button class="chip" data-act="pick" data-arg="${c}" data-target="${id}">${byCode[c].name}</button>`).join("")}</div>` : ""}`;
}

function bindSearch(id, onPick) {
  const inp = $("#" + id), sg = $("#" + id + "-sg");
  if (!inp) return;
  let list = [], act = 0;
  const draw = () => {
    sg.innerHTML = list.length ? list.map((s, i) => `<div class="sugg-i ${i === act ? "act" : ""}" data-code="${s.code}"><div><b>${s.name}</b><small>${s.code} · ${s.exch} · ${s.sector}</small></div><span class="num ${ud(s.chg)}">${money(s, s.price)}</span></div>`).join("")
      : `<div class="sugg-i" style="cursor:default;color:var(--t3)">검색 결과가 없습니다 (국내·미국 ${STOCKS.length}종목)</div>`;
    sg.classList.toggle("on", inp.value.trim().length > 0);
  };
  inp.addEventListener("input", () => {
    const q = inp.value.trim().toLowerCase();
    if (!q) { list = []; return draw(); }
    const hit = s => s.name.toLowerCase().includes(q) || s.code.toLowerCase().startsWith(q) || s.en.toLowerCase().includes(q) || s.industry.toLowerCase().includes(q);
    const exact = s => s.name.toLowerCase() === q || s.code.toLowerCase() === q;
    list = STOCKS.filter(hit).sort((a, b) => exact(b) - exact(a) || b.mcap - a.mcap).slice(0, 8);
    act = 0; draw();
  });
  inp.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { act = Math.min(act + 1, list.length - 1); draw(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { act = Math.max(act - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === "Enter" && list[act]) onPick(list[act].code);
    else if (e.key === "Escape") sg.classList.remove("on");
  });
  inp.addEventListener("blur", () => setTimeout(() => sg.classList.remove("on"), 150));
  sg.addEventListener("mousedown", e => { const it = e.target.closest("[data-code]"); if (it) onPick(it.dataset.code); });
}
const PICKERS = {
  "q-buy": c => { state.buy = c; render(); window.scrollTo(0, 0); },
  "q-sell": c => { state.sell = c; render(); window.scrollTo(0, 0); },
  "q-cmp": c => addCompare(c),
  "q-desk-scenario": c => { if (deskScenarioAdd(c)) render(); },
};

const disclaimer = `<div class="disc"><b>투자 유의사항</b> · 본 화면의 점수·추천·뉴스 요약은 공개 데이터(Yahoo Finance·네이버 증권, ${DATA_ASOF} 수집)에 룰 기반 지표를 적용한 참고 정보이며 투자 권유가 아닙니다. 시세 시각과 갱신 방식은 화면에 표시되며 데이터에 오류가 있을 수 있습니다. 투자 판단과 결과의 책임은 투자자 본인에게 있습니다.</div>`;

function stockRow(s, i) {
  return `<div class="row" data-act="buy" data-arg="${s.code}">
    ${i != null ? `<div class="rank">${i + 1}</div>` : ""}
    <div class="row-main"><b>${s.name}</b><span>${s.market === "US" ? "미국" : "국내"} · ${s.sector} · 시총 ${cap(s.mcap)} · PER ${perTxt(s)}</span></div>
    <div class="row-r"><b class="num" data-lp="${s.code}">${money(s, s.price)}</b><span class="num ${ud(s.chg)}" data-lc="${s.code}">${pc(s.chg)}</span>${PUBLIC_LIVE ? `<div data-lmeta="${s.code}"></div>` : ""}</div>
    ${Engine.isThin(s) ? `<div class="sbadge thin" title="데이터 부족">부족</div>` : sbadge(Engine.score(s).total)}</div>`;
}

/* ── 데이터 검증 결과 ── */
function verifyCard() {
  if (typeof VERIFY === "undefined") return `<div class="vcard warn"><b>데이터 교차검증 기록 없음</b><span>tools/verify_data.py 를 실행하세요</span></div>`;
  const v = VERIFY, stale = v.asof !== DATA_ASOF, ok = !stale && v.issues === 0;
  return `<div class="vcard ${ok ? "" : "warn"}">
    <b>${stale ? "검증이 최신 데이터와 다릅니다" : ok ? "✓ 데이터 교차검증 통과" : `데이터 교차검증 경고 ${v.issues}건`}</b>
    <span>현재가 ${v.n}종목을 다른 출처와 대조 · 오차 중앙값 ${v.median}% · 최대 ${v.max}% · ${v.checked} 검증</span>
    ${v.items.length ? `<details><summary>경고 내용 보기</summary>${v.items.map(t => `<div>${esc(t)}</div>`).join("")}</details>` : ""}
  </div>`;
}

/* ── 지수 표시 (헤더 티커 · 브리핑 박스 공용) ── */
const idxCell = m => {
  const q = PUBLIC_LIVE?.quote(PUBLIC_INDICES[m.name]);
  const value = q?.price ?? m.value, chg = q ? q.chg : m.chg;
  return `<span>${m.name === "USD/KRW" ? "원/달러" : m.name}</span><b class="num">${value.toLocaleString("ko-KR", { maximumFractionDigits: m.name === "USD/KRW" ? 1 : 2 })}</b><em class="num ${ud(chg)}">${pc(chg, 2)}</em>${PUBLIC_LIVE ? quoteMeta(q, "quote-meta", m.fallbackAt) : ""}`;
};
function renderTicker() {
  $("#ticker").innerHTML = MARKET.map(m => {
    const q = PUBLIC_LIVE?.quote(PUBLIC_INDICES[m.name]);
    const value = q?.price ?? m.value, chg = q ? q.chg : m.chg;
    return `<div class="tk"><b>${m.name}</b><span class="v num">${value.toLocaleString("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span><span class="c num ${ud(chg)}">${pc(chg, 2)}</span>${PUBLIC_LIVE ? quoteMeta(q, "quote-meta", m.fallbackAt) : ""}</div>`;
  }).join("");
  document.querySelectorAll("[data-idx]").forEach(e => { const m = MARKET.find(x => x.name === e.dataset.idx); if (m) e.innerHTML = idxCell(m); });
}

/* ── 전일 시장 분석 ── */
function briefCard() {
  const mk = state.briefMkt, b = Engine.marketBrief(mk);
  const idx = MARKET.filter(m => mk === "KR" ? /KOSPI|KOSDAQ/.test(m.name) : /S&P|NASDAQ/.test(m.name));
  const fx = MARKET.find(m => m.name === "USD/KRW");
  const moodCls = b.mood === "강세" ? "up" : b.mood === "약세" ? "down" : "flat";
  return `<section class="brief">
    <div class="brief-h"><div><b>전일 시장 분석</b><span>${mk === "KR" ? "국내 정규장 마감" : "미국 정규장 마감"} · ${DATA_ASOF} 수집</span></div>
      ${seg([["KR", "국내"], ["US", "미국"]], mk, "briefmkt", "seg-dark")}</div>
    <div class="idx">${idx.concat(fx ? [fx] : []).map(m => `<div data-idx="${m.name}">${idxCell(m)}</div>`).join("")}</div>
    <p class="brief-sum">${mk === "KR" ? "국내" : "미국"} 시장은 <b class="${moodCls}">${b.mood}</b>. 분석 대상 ${b.n}종목 중 상승 <b class="up">${b.up}</b> · 하락 <b class="down">${b.dn}</b>, 평균 <b class="${ud(b.avgChg)}">${pc(b.avgChg)}</b>.
      가장 강한 업종은 <b>${b.best.sector}</b>(${pc(b.best.d1)}), 가장 약한 업종은 <b>${b.worst.sector}</b>(${pc(b.worst.d1)})입니다.</p>
    <div class="brief-t">매수 가망 업종 TOP 3</div>
    ${b.top.map((o, i) => `<div class="sec-card">
      <div class="sec-card-h"><i>${i + 1}</i><b>${o.sector}</b>
        <span class="chipline"><em class="${ud(o.d1)}">전일 ${pc(o.d1)}</em><em class="${ud(o.m1)}">1개월 ${pc(o.m1)}</em><em>평균 ${o.sc.toFixed(0)}점</em></span></div>
      <ul>${o.why.map(w => `<li>${w}</li>`).join("")}</ul>
      <div class="picks">${o.picks.map(s => `<div class="pick" data-act="buy" data-arg="${s.code}"><b>${s.name}</b><span class="num"><i class="lp" data-lp="${s.code}">${money(s, s.price)}</i> <em class="${ud(s.chg)}" data-lc="${s.code}">${pc(s.chg)}</em></span>${sbadge(Engine.score(s).total)}</div>`).join("")}</div>
    </div>`).join("")}
    <p class="note" style="color:rgba(255,255,255,.55)">업종 선정: 전일 등락 25% · 상승 종목 비율 15% · 1개월 추세 20% · 평균 종합점수 40% (룰 기반, 투자 권유 아님)</p>
  </section>`;
}

/* ── 홈 ── */
function viewHome() {
  const pool = Engine.ranked().filter(o => state.homeMkt === "all" || o.s.market === state.homeMkt);
  const secs = [...new Set(pool.map(o => o.s.sector))].map(sec => {
    const g = pool.filter(o => o.s.sector === sec).map(o => o.s);
    return { sec, n: g.length, r: g.reduce((a, s) => a + s.r1m, 0) / g.length };
  }).sort((a, b) => b.r - a.r);
  const heatCol = r => { const a = Math.min(Math.abs(r) / 10, 1) * .75 + .25; return r >= 0 ? `rgba(229,50,45,${a})` : `rgba(30,100,216,${a})`; };
  return `
  <button type="button" class="desk-entry noprint" data-act="myt" data-arg="desk"><span><b>오늘 대응</b><small>관심종목 일정·등락·수급</small></span><span aria-hidden="true">›</span></button>
  ${briefCard()}
  <div class="hero hero-sm">
    <div class="hero-btns" style="margin-top:0">
      <button class="hero-btn pri" data-act="go" data-arg="buy"><b>매수 분석</b><span>종목 추천 사유 보기</span></button>
      <button class="hero-btn" data-act="go" data-arg="sell"><b>매도·교체</b><span>대체 매수 종목 추천</span></button>
    </div>
  </div>
  ${seg([["all", "전체"], ["KR", "국내"], ["US", "미국"]], state.homeMkt, "homemkt")}
  <div class="card" style="margin-top:12px">
    <div class="card-h"><div class="card-t">종합점수 TOP 10</div><div class="card-s">${pool.length}종목 중</div></div>
    ${pool.slice(0, 10).map((o, i) => stockRow(o.s, i)).join("")}
  </div>
  ${homeEventsCard()}
  ${perfHomeCard()}
  ${verifyCard()}
  <div class="card">
    <div class="card-h"><div class="card-t">섹터 1개월 수익률</div><div class="card-s">종목 단순평균</div></div>
    <div class="heat">${secs.map(o => `<div style="background:${heatCol(o.r)}"><b>${o.sec} <em>${o.n}</em></b><span class="num">${pc(o.r)}</span></div>`).join("")}</div>
  </div>
  ${disclaimer}`;
}

/* ── 매수 분석 ── */
function headPrice(s) {
  const q = publicStockQuote(s);
  const price = q?.price ?? s.price, chg = q ? q.chg : s.chg;
  const diff = q?.diff ?? (chg != null && chg > -100 ? price - price / (1 + chg / 100) : null);
  const change = diff == null ? "–" : s.cur === "USD" ? "$" + Math.abs(diff).toFixed(2) : won(Math.abs(diff));
  const live = PUBLIC_LIVE ? quoteMeta(q, "live-tag", s.fallbackAt) : LIVE && s.liveAt ? `<span class="live-tag ${s.liveStatus === "OPEN" ? "on" : ""}">${s.liveStatus === "OPEN" ? "실시간" : "장 마감"} ${s.liveAt.slice(11, 16)}</span>` : "";
  return `<div class="price num ${ud(chg)}">${s.cur === "USD" ? "$" + price.toLocaleString("en-US", { minimumFractionDigits: 2 }) : won(price) + "<small>원</small>"}${live}</div>
    <div class="pchg num ${ud(chg)}">${arrow(chg)} ${change} (${pc(chg, 2)}) <span class="flat" style="font-weight:500">${krwHint({ ...s, price })}</span></div>`;
}

/* ── 오늘 분봉 차트 (실시간 서버 사용 시) ── */
const INTRA = {};
function loadIntraday(code, force) {
  const it = INTRA[code];
  if (it && (it.loading || (!force && Date.now() - it.at < 60000))) return;
  INTRA[code] = { ...(it || {}), loading: true };
  const source = PUBLIC_LIVE ? PUBLIC_LIVE.intraday(publicStockId(byCode[code]))
    : fetch("api/intraday?code=" + encodeURIComponent(code), { cache: "no-store" }).then(r => r.json());
  source.then(d => {
    INTRA[code] = { at: Date.now(), data: d.points ? d : { points: [] } };
  }).catch(() => { INTRA[code] = { at: Date.now(), data: it?.data?.points?.length ? { ...it.data, stale: true } : { points: [] } }; })
    .then(() => { if (state.view === "buy" && state.buy === code && state.period === "1D") render(); });
}
function intradayChart(s) {
  const it = INTRA[s.code];
  if (!it || !it.data) { loadIntraday(s.code); return `<div class="chart chart-loading">오늘 시세 불러오는 중…</div>`; }
  const pts = it.data.points || [];
  if (pts.length < 2) return `<div class="chart chart-loading">${PUBLIC_LIVE ? "분봉을 가져올 수 없습니다. 다른 기간의 차트를 볼 수 있습니다." : "오늘 분봉 데이터가 없습니다 (장 시작 전이거나 휴장)"}</div>`;
  const d = pts.map(p => p[1]), hasPrev = Boolean(it.data.prev || !PUBLIC_LIVE);
  const prev = it.data.prev || (PUBLIC_LIVE ? d[0] : s.price / (1 + s.chg / 100));
  const lo = Math.min(...d, prev), hi = Math.max(...d, prev), W = 400, H = 150, pad = 8;
  const X = i => (i / (d.length - 1)) * W, Y = v => pad + (1 - (v - lo) / (hi - lo || 1)) * (H - pad * 2);
  const line = d.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  const col = d[d.length - 1] >= prev ? "#E5322D" : "#1E64D8", yb = Y(prev).toFixed(1);
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs><linearGradient id="gi" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".18"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
      ${hasPrev ? `<line x1="0" x2="${W}" y1="${yb}" y2="${yb}" stroke="#C3CBD6" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>` : ""}
      <path d="${line}L${W},${H}L0,${H}Z" fill="url(#gi)"/>
      <path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg></div>
    <div class="chart-foot num"><span>${PUBLIC_LIVE ? esc(it.data.day) + " " : ""}${pts[0][0]} ~ ${pts[pts.length - 1][0]}${PUBLIC_LIVE ? ` (거래소 시간) · ${esc(quoteStatus(it.data))}` : s.market === "US" ? " (한국시간)" : ""}${hasPrev ? " · 점선 = 전일 종가" : ""}</span><span>고가 ${money(s, Math.max(...d))} · 저가 ${money(s, Math.min(...d))}</span></div>`;
}

function stockHead(s) {
  const c = s.hist && state.period !== "1D" ? chartSVG(s, state.period) : null, on = state.watch.has(s.code);
  return `<div class="card">
    <div class="sh"><div><div class="sh-name">${s.name}</div>
      <div class="sh-meta"><span>${s.code}</span>${mktBadge(s)}<span class="badge">${s.exch}</span><span class="badge">${s.sector}</span>${riskBadge(s)}</div>
      <div class="sh-sub">${esc(s.en)}${s.industry ? " · " + s.industry : ""}</div>
      ${evChips(s)}</div>
      <button class="star noprint ${on ? "on" : ""}" data-act="star" data-arg="${s.code}" aria-label="관심종목"><svg width="18" height="18" viewBox="0 0 24 24" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round">${ICON.star}</svg></button></div>
    <div data-lph="${s.code}">${headPrice(s)}</div>
    <div style="margin-top:14px" class="noprint">${seg((LIVE || PUBLIC_LIVE ? [["1D", "오늘"]] : []).concat([["1M", "1개월"], ["3M", "3개월"], ["6M", "6개월"], ["1Y", "1년"]]), state.period, "period")}</div>
    ${state.period === "1D" ? intradayChart(s) : c ? `<div class="chart">${c.svg}</div>
    <div class="ma-legend"><span><i style="background:${c.r >= 0 ? "#E5322D" : "#1E64D8"}"></i>주가</span>${[20, 60, 120].map(n => `<span><i style="background:${MA_COLORS[n]}"></i>${n}일선</span>`).join("")}</div>
    <div class="chart-foot num"><span>기간 수익률 <b class="${ud(c.r)}">${pc(c.r)}</b></span><span>최고 ${money(s, Math.max(...series(s, state.period)))} · 최저 ${money(s, Math.min(...series(s, state.period)))}</span></div>`
      : `<div class="chart chart-loading">차트 불러오는 중…</div>`}
  </div>`;
}

function newsCard(s) {
  if (!hasNews(s.code)) return `<div class="card"><div class="card-h"><div class="card-t">공시 · 뉴스</div></div><div class="empty-note">불러오는 중…</div></div>`;
  const d = Engine.newsDigest(s.code);
  const toneCls = { "긍정 우세": "g-buy", "부정 우세": "g-caution", "중립": "g-neutral" }[d.tone];
  const allLink = s.market === "KR" ? `https://finance.naver.com/item/news.naver?code=${s.code}` : `https://finance.yahoo.com/quote/${encodeURIComponent(s.yf)}/news`;
  const discLink = s.market === "KR" ? `https://finance.naver.com/item/news_notice.naver?code=${s.code}` : `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(s.code)}&owner=include&count=40`;
  return `<div class="card">
    <div class="card-h"><div class="card-t">공시 · 뉴스</div><div class="card-s">${NEWS_ASOF} 수집</div></div>
    ${d.n ? `<div class="digest"><span class="grade ${toneCls}">${d.tone}</span><div><b>${d.topics.length ? "주요 이슈: " + d.topics.join(" · ") : "특정 이슈 키워드 없음"}</b><span>뉴스·공시 ${d.n}건 키워드 분석 · 긍정 ${d.pos} / 부정 ${d.neg}</span></div></div>` : `<div class="empty-note">수집된 뉴스·공시가 없습니다</div>`}
    ${d.news.length ? `<div class="rs-group">뉴스</div>${d.news.map(n => `<a class="news" href="${esc(n.url)}" target="_blank" rel="noopener noreferrer"><b>${esc(n.t)}</b><span>${esc(n.src)} · ${esc(n.dt)}</span></a>`).join("")}` : ""}
    ${s.market === "KR" && d.disc.length ? `<div class="rs-group">공시</div>${d.disc.map(n => `<div class="news"><b><i class="dtag">${Engine.discTag(n.t)}</i>${esc(n.t)}</b><span>${esc(n.dt)}</span></div>`).join("")}` : ""}
    <div class="news-links noprint"><a href="${allLink}" target="_blank" rel="noopener noreferrer">뉴스 더보기 ›</a><a href="${discLink}" target="_blank" rel="noopener noreferrer">${s.market === "KR" ? "전체 공시" : "SEC 공시(EDGAR)"} ›</a></div>
    <p class="note">요약은 제목·본문 키워드 분류이며 기사 내용의 정확한 해석이 아닙니다. 원문을 확인하세요.</p>
  </div>`;
}

function viewBuy() {
  let h = `<div class="sec-title noprint">매수 분석</div><div class="sec-sub noprint">종목명·코드·영문명으로 검색하면 추천 사유와 리스크를 분석합니다</div>${searchBox("q-buy", "예: 삼성전자, 005930, NVDA, 애플")}`;
  const s = byCode[state.buy];
  if (!s) return h + `<div class="empty"><div class="ic">${ic("search", 26)}</div><b>분석할 종목을 검색하세요</b><p>국내·미국 ${STOCKS.length}종목의 핵심 지표와<br>5개 팩터 점수로 매수 근거를 제시합니다</p></div>` + disclaimer;

  const { f, total } = Engine.score(s), g = Engine.grade(total), rs = Engine.buyReasons(s);
  const up = Engine.upsideOf(s), pos = Engine.rangePos(s), sp = Engine.sectorPer(s);
  const item = (cls, ico, r) => `<div class="rs"><div class="rs-ic ${cls}">${ico}</div><div><b>${r.t}</b><p>${r.d}</p></div></div>`;
  const inCmp = state.cmp.includes(s.code);
  const consultOpen = state.deskConsultCode === s.code;

  h += stockHead(s);
  h += `<div class="actions desk-stock-actions noprint">
    <button data-act="copy" data-arg="${s.code}">${ic("copy")}<span>요약 복사</span></button>
    <button data-act="desk-consult" data-arg="${s.code}" aria-expanded="${consultOpen}" class="${consultOpen ? "on" : ""}">${ic("note")}<span>30초 상담</span></button>
    <button data-act="cmpadd" data-arg="${s.code}" class="${inCmp ? "on" : ""}">${ic("cmp")}<span>${inCmp ? "비교 중" : "비교 담기"}</span></button>
    <button data-act="print">${ic("print")}<span>인쇄·PDF</span></button>
    <button data-act="sell" data-arg="${s.code}">${ic("swap")}<span>교체 추천</span></button>
  </div>
  ${consultOpen ? viewDeskConsult(s) : ""}
  <div class="card">
    <div class="card-h"><div class="card-t">AI 투자의견</div><div class="card-s">${Engine.rankOf(s) ? `${Engine.ranked().length}종목 중 ${Engine.rankOf(s)}위` : "순위 제외 · 데이터 부족"}</div></div>
    ${Engine.isThin(s) ? `<div class="thin-note">재무·컨센서스 데이터가 부족해(PBR·ROE·성장률·목표가·선행PER 중 3개 미만) 점수 신뢰도가 낮습니다. 추천 순위·업종 대표 종목에서 제외됩니다.</div>` : ""}
    <div class="score-wrap">${gauge(total)}<div><span class="grade ${g.cls}">${g.label}</span><div class="grade-desc">${g.desc}</div></div></div>
    <div class="radar">${radar(f)}</div>
    ${Object.keys(Engine.WEIGHTS).map(k => `<div class="fbar"><span class="lbl">${Engine.FACTOR_LABEL[k]}</span><div class="trk"><div class="fil" style="width:${f[k]}%"></div></div><span class="v num">${Math.round(f[k])}</span></div>`).join("")}
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">추천 사유</div><div class="card-s">지표 기반 자동 생성</div></div>
    <div class="rs-group">강점 ${rs.pros.length}</div>
    ${rs.pros.length ? rs.pros.map(r => item("p", "✓", r)).join("") : `<div class="empty-note">뚜렷한 강점 요인이 확인되지 않습니다</div>`}
    <div class="rs-group">리스크 ${rs.cons.length}</div>
    ${rs.cons.length ? rs.cons.map(r => item("c", "!", r)).join("") : `<div class="empty-note">주요 리스크 요인이 확인되지 않습니다</div>`}
  </div>
  ${techCard(s)}
  ${flowCard(s)}
  ${newsCard(s)}
  <div class="card">
    <div class="card-h"><div class="card-t">투자 지표</div><div class="card-s">${DATA_ASOF}</div></div>
    <div class="mgrid num">
      <div class="m"><span>시가총액</span><b>${cap(s.mcap)}</b>${s.cur === "USD" ? "<em>원화 환산</em>" : ""}</div>
      <div class="m"><span>현재 PER</span><b>${perTxt(s)}</b><em>섹터 ${sp.toFixed(1)}배</em></div>
      <div class="m"><span>선행 PER</span><b>${x(s.fper, "배")}</b></div>
      <div class="m"><span>PBR</span><b>${x(s.pbr, "배", 2)}</b></div>
      <div class="m"><span>ROE</span><b>${x(s.roe, "%")}</b></div>
      <div class="m"><span>EPS 증가율</span><b class="${ud(s.epsG)}">${pc(s.epsG)}</b><em>분기 YoY</em></div>
      <div class="m"><span>매출 증가율</span><b class="${ud(s.revG)}">${pc(s.revG)}</b><em>분기 YoY</em></div>
      <div class="m"><span>영업이익률</span><b>${x(s.opm, "%")}</b>${s.opm == null && s.sector === "금융" ? "<em>금융업</em>" : ""}</div>
      <div class="m"><span>부채/자본(D/E)</span><b>${x(s.debt, "%", 0)}</b></div>
      <div class="m"><span>배당수익률</span><b>${x(s.div, "%", 2)}</b></div>
      ${s.market === "KR" ? `<div class="m"><span>외국인 소진율</span><b>${x(s.foreign, "%")}</b></div>` : `<div class="m"><span>베타</span><b>${x(s.beta, "", 2)}</b></div>`}
      <div class="m"><span>연 변동성</span><b>${x(s.vol, "%")}</b><em>위험 ${Engine.riskLabel(s)}</em></div>
    </div>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">애널리스트 컨센서스</div><div class="card-s">${s.nAnalyst}명 커버</div></div>
    <div class="cons">
      <div><span>평균 목표주가</span><b class="num">${s.target ? money(s, s.target) : "-"}</b><em class="num ${ud(up)}">${up == null ? "" : "현재가 대비 " + pc(up)}</em></div>
      <div><span>투자의견</span><b>${Engine.recLabel(s.rec)}</b><em class="num">${s.rec ? s.rec.toFixed(2) + " / 5 (1=강력매수)" : ""}</em></div>
    </div>
    ${s.rec ? `<div class="recbar"><div class="recbar-dot" style="left:${(s.rec - 1) / 4 * 100}%"></div></div><div class="recbar-l"><span>강력매수</span><span>매수</span><span>중립</span><span>매도</span><span>강력매도</span></div>` : ""}
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">최근 수익률</div></div>
    <div class="ret num">${[["1개월", s.r1m], ["3개월", s.r3m], ["6개월", s.r6m], ["1년", s.r1y]].map(([l, v]) => `<div><span>${l}</span><b class="${ud(v)}">${pc(v)}</b></div>`).join("")}</div>
    <div class="range"><div class="range-h"><span>52주 가격 범위</span><span>현재 위치 ${(pos * 100).toFixed(0)}%</span></div>
      <div class="range-trk"><div class="range-dot" style="left:${Math.max(0, Math.min(100, pos * 100))}%"></div></div>
      <div class="range-f num"><span class="down">${money(s, s.lo52)}</span><span class="up">${money(s, s.hi52)}</span></div></div>
  </div>
  ${disclaimer}`;
  return h;
}

/* ── 매도·교체 ── */
function viewSell() {
  let h = `<div class="sec-title">매도 · 교체 추천</div><div class="sec-sub">매도할 종목을 입력하면 매도 점검과 대체 매수 종목을 추천합니다</div>${searchBox("q-sell", "매도할 종목명 또는 코드")}`;
  const s = byCode[state.sell];
  if (!s) return h + `<div class="empty"><div class="ic">${ic("swap", 26)}</div><b>매도할 종목을 검색하세요</b><p>매도 근거를 점검하고, 같은 섹터 또는<br>분산 관점의 대체 매수 종목을 제안합니다</p></div>` + disclaimer;

  const base = Engine.score(s), chk = Engine.sellCheck(s);
  const alts = Engine.alternatives(s, state.mode, { market: state.altMkt });
  const vcol = { "g-buy": "var(--up-soft)", "g-neutral": "var(--line-2)", "g-caution": "var(--down-soft)" }[chk.verdict.cls];
  h += `<div class="card">
    <div class="mini"><div><div class="sh-name" style="font-size:17px">${s.name} ${mktBadge(s)} <span class="badge">${s.sector}</span></div>
      <div class="sh-meta num">${money(s, s.price)} <span class="${ud(s.chg)}">${pc(s.chg)}</span> · 시총 ${cap(s.mcap)} · PER ${perTxt(s)}</div></div>${sbadge(base.total)}</div>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">매도 점검</div><div class="card-s">종합점수 ${base.total}점 · ${Engine.rankOf(s) ? Engine.rankOf(s) + "위" : "순위 제외(데이터 부족)"}</div></div>
    <div class="verdict ${chk.verdict.cls}" style="background:${vcol}"><b>${chk.verdict.t}</b><span style="font-size:12px">매도 근거 ${chk.sell.length} · 보유 근거 ${chk.hold.length}</span></div>
    ${chk.sell.map(t => `<div class="chk"><i class="s">↓</i><span>${t}</span></div>`).join("")}
    ${chk.hold.map(t => `<div class="chk"><i class="h">↑</i><span>${t}</span></div>`).join("")}
    ${!chk.sell.length && !chk.hold.length ? `<div class="empty-note">특이 신호 없음 — 포트폴리오 비중 기준으로 판단하세요</div>` : ""}
  </div>
  <div class="card-h" style="margin:18px 2px 10px"><div class="card-t">대체 매수 추천</div><div class="card-s">탭하면 상세 분석</div></div>
  ${seg([["similar", "동일 섹터"], ["diversify", "분산 투자"], ["best", "전체 상위"]], state.mode, "mode", "seg-navy")}
  <div style="margin-top:8px">${seg([["all", "국내+미국"], ["KR", "국내"], ["US", "미국"]], state.altMkt, "altmkt")}</div>
  <div class="sec-sub" style="margin:10px 2px">${{ similar: `${s.sector} 섹터에서 지표가 더 나은 종목 (동일 업종·시장 우선)`, diversify: `${s.sector} 외 섹터에서 변동성이 낮고 점수가 높은 종목`, best: "섹터와 무관하게 종합점수가 높은 종목" }[state.mode]}</div>`;

  if (!alts.length) h += `<div class="card empty-note">조건에 맞는 대체 종목이 없습니다. 시장 필터를 조정하세요.</div>`;
  alts.forEach((a, i) => {
    const t = a.s, up = Engine.upsideOf(t), su = Engine.upsideOf(s);
    const cell = (l, from, to, fmt, better) => `<div><span>${l}</span><b class="${better ? "better" : ""}">${fmt(to)}</b><em>${fmt(from)}→</em></div>`;
    const perF = v => v > 0 ? v.toFixed(1) : "적자";
    h += `<div class="alt ${i === 0 ? "top" : ""}" data-act="buy" data-arg="${t.code}">
      <div class="alt-h"><div class="alt-rank">${i + 1}</div>
        <div class="row-main"><b>${t.name}</b><span>${t.market === "US" ? "미국" : "국내"} · ${t.industry || t.sector} · <span data-lp="${t.code}">${money(t, t.price)}</span> <span class="${ud(t.chg)}" data-lc="${t.code}">${pc(t.chg)}</span></span></div>
        ${sbadge(a.sc.total)}</div>
      <div class="alt-tags">
        <span class="tag ${a.delta < 0 ? "n" : ""}">매도 종목 대비 ${a.delta >= 0 ? "+" : ""}${a.delta}점</span>
        ${a.why.map(w => `<span class="tag">${w}</span>`).join("")}
        <span class="tag n">위험 ${Engine.riskLabel(t)}</span>
      </div>
      <div class="cmp num">
        ${cell("PER", s.per, t.per, perF, t.per > 0 && (!(s.per > 0) || t.per < s.per))}
        ${cell("ROE", s.roe, t.roe, v => v == null ? "-" : v.toFixed(1), t.roe > s.roe)}
        ${cell("3M 수익률", s.r3m, t.r3m, v => pc(v, 0), t.r3m > s.r3m)}
        ${cell("업사이드", su, up, v => v == null ? "-" : pc(v, 0), up != null && (su == null || up > su))}
      </div>
      ${a.reasons.length ? `<div class="alt-why">${a.reasons.map(r => `<div><b>${r.t}</b> — ${r.d}</div>`).join("")}</div>` : ""}
    </div>`;
  });
  return h + disclaimer;
}

/* ── 조건검색 ── */
const PRESETS = [
  ["저평가 우량", { perMax: 15, roeMin: 12 }],
  ["고배당", { divMin: 3.5 }],
  ["컨센서스 상향여력", { upMin: 20, scoreMin: 55 }],
  ["대형 우량", { capMin: 50, scoreMin: 60 }],
  ["고득점", { scoreMin: 68 }],
];
function viewScreener() {
  const c = state.scr;
  const num = (k, l, ph) => `<label class="fld"><span>${l}</span><input type="number" inputmode="decimal" data-scr="${k}" value="${c[k]}" placeholder="${ph}"></label>`;
  return `<div class="sec-title">조건검색</div><div class="sec-sub">지표 조건으로 ${STOCKS.length}종목을 걸러 종합점수 순으로 보여줍니다</div>
  <div class="chips">${PRESETS.map(([l], i) => `<button class="chip" data-act="preset" data-arg="${i}">${l}</button>`).join("")}<button class="chip" data-act="preset" data-arg="reset">초기화</button></div>
  <div class="card">
    ${seg([["all", "전체"], ["KR", "국내"], ["US", "미국"]], c.market, "scrmkt")}
    <label class="fld" style="margin-top:12px"><span>섹터</span><select data-scr="sector"><option value="">전체 섹터</option>${SECTORS.map(v => `<option ${c.sector === v ? "selected" : ""}>${v}</option>`).join("")}</select></label>
    <div class="fgrid">
      ${num("perMax", "PER 이하", "예: 15")}${num("roeMin", "ROE 이상(%)", "예: 10")}${num("divMin", "배당 이상(%)", "예: 3")}
      ${num("upMin", "업사이드 이상(%)", "예: 15")}${num("capMin", "시총 이상(조)", "예: 10")}${num("scoreMin", "점수 이상", "예: 60")}
    </div>
  </div>
  <div id="scr-res"></div>`;
}
function renderScreenerResults() {
  const c = state.scr, n = k => c[k] === "" ? 0 : +c[k];
  const res = Engine.screen({ market: c.market, sector: c.sector, perMax: n("perMax"), roeMin: n("roeMin"), divMin: n("divMin"),
    scoreMin: n("scoreMin"), capMin: n("capMin"), upMin: n("upMin") });
  $("#scr-res").innerHTML = `<div class="card">
    <div class="card-h"><div class="card-t">검색 결과 ${res.length}종목</div><div class="card-s">${res.length > 50 ? "상위 50개 표시" : "종합점수 순"}</div></div>
    ${res.length ? res.slice(0, 50).map((o, i) => stockRow(o.s, i)).join("") : `<div class="empty-note">조건에 맞는 종목이 없습니다</div>`}
  </div>${disclaimer}`;
  if (PUBLIC_LIVE) { applyLive(); publicSubscribe(); }
}

/* ── MY: 종목 비교 ── */
function addCompare(code) {
  if (state.cmp.includes(code)) { toast(`${byCode[code].name}은(는) 이미 비교함에 있습니다`); return; }
  if (state.cmp.length >= 4) { toast("비교는 최대 4종목까지 가능합니다"); return; }
  state.cmp.push(code); store.set("cmp", state.cmp);
  toast(`${byCode[code].name} 비교함에 추가 (${state.cmp.length}/4)`);
  render();
}
const CMP_ROWS = [
  ["가격·규모"],
  ["현재가", s => s.price, (v, s) => money(s, v)],
  ["등락률", s => s.chg, v => pc(v, 2), null, true],
  ["시가총액", s => s.mcap, cap, "high"],
  ["AI 평가"],
  ["종합점수", s => Engine.score(s).total, v => v + "점", "high"],
  ["투자의견", s => Engine.score(s).total, v => Engine.grade(v).label],
  ...Object.keys(Engine.WEIGHTS).map(k => [Engine.FACTOR_LABEL[k], s => Math.round(Engine.score(s).f[k]), v => v, "high"]),
  ["밸류에이션"],
  ["PER", s => s.per > 0 ? s.per : null, v => v.toFixed(1) + "배", "low"],
  ["선행 PER", s => s.fper, v => v.toFixed(1) + "배", "low"],
  ["PBR", s => s.pbr, v => v.toFixed(2) + "배", "low"],
  ["배당수익률", s => s.div, v => v.toFixed(2) + "%", "high"],
  ["수익성·성장"],
  ["ROE", s => s.roe, v => v.toFixed(1) + "%", "high"],
  ["영업이익률", s => s.opm, v => v.toFixed(1) + "%", "high"],
  ["EPS 증가율", s => s.epsG, v => pc(v), "high"],
  ["매출 증가율", s => s.revG, v => pc(v), "high"],
  ["부채/자본", s => s.debt, v => v.toFixed(0) + "%", "low"],
  ["주가·위험"],
  ["1개월", s => s.r1m, v => pc(v), "high", true],
  ["3개월", s => s.r3m, v => pc(v), "high", true],
  ["1년", s => s.r1y, v => pc(v), "high", true],
  ["연 변동성", s => s.vol, v => v.toFixed(1) + "%", "low"],
  ["위험등급", s => Engine.riskTier(s), (v, s) => Engine.riskLabel(s), "low"],
  ["컨센서스"],
  ["목표가 업사이드", s => Engine.upsideOf(s), v => pc(v), "high", true],
  ["투자의견(1~5)", s => s.rec, v => v.toFixed(2) + " " + Engine.recLabel(v), "low"],
  ["뉴스 톤", s => hasNews(s.code) ? Engine.newsDigest(s.code).tone : null, v => v],
];
function compareConclusion(list) {
  const best = (fn, dir = "high") => { const v = list.map(s => [s, fn(s)]).filter(([, v]) => v != null && isFinite(v)); if (v.length < 2) return null; v.sort((a, b) => dir === "high" ? b[1] - a[1] : a[1] - b[1]); return v[0][0]; };
  const lines = [];
  const top = best(s => Engine.score(s).total);
  if (top) lines.push(`종합점수는 <b>${top.name}</b>(${Engine.score(top).total}점)가 가장 높습니다.`);
  const fac = Object.keys(Engine.WEIGHTS).map(k => { const b = best(s => Engine.score(s).f[k]); return b ? `${Engine.FACTOR_LABEL[k]} ${b.name}` : null; }).filter(Boolean);
  if (fac.length) lines.push(`팩터별 우위: ${fac.join(" · ")}`);
  const cheap = best(s => s.per > 0 ? s.per : null, "low"), safe = best(s => s.vol, "low"), up = best(s => Engine.upsideOf(s));
  if (cheap) lines.push(`PER 기준 가장 저평가: ${cheap.name}(${cheap.per.toFixed(1)}배)`);
  if (safe) lines.push(`변동성이 가장 낮은 종목: ${safe.name}(연 ${safe.vol}%)`);
  if (up) lines.push(`목표가 상승여력 최대: ${up.name}(${pc(Engine.upsideOf(up))})`);
  return lines;
}
function viewCompare() {
  const list = state.cmp.map(c => byCode[c]);
  let h = searchBox("q-cmp", `비교할 종목 추가 (${list.length}/4)`, false);
  if (list.length) h += `<div class="chips">${list.map((s, i) => `<span class="chip cchip" style="border-color:${CMP_COLORS[i]};color:${CMP_COLORS[i]}"><i style="background:${CMP_COLORS[i]}"></i>${s.name}<button data-act="cmpdel" data-arg="${s.code}" aria-label="삭제">✕</button></span>`).join("")}<button class="chip" data-act="cmpclear">전체 비우기</button></div>`;
  if (list.length < 2) return h + `<div class="empty"><div class="ic">${ic("cmp", 26)}</div><b>${list.length ? "1종목 더 추가하세요" : "비교할 종목을 담으세요"}</b><p>위 검색창이나 매수 분석 화면의 '비교 담기'로<br>2~4종목을 나란히 비교할 수 있습니다</p></div>`;

  const cols = `grid-template-columns:88px repeat(${list.length},1fr)`;
  const table = CMP_ROWS.map(([label, fn, fmt, dir, colored]) => {
    if (!fn) return `<div class="ct-sec">${label}</div>`;
    const vals = list.map(fn);
    const nums = vals.filter(v => typeof v === "number" && isFinite(v));
    const bestV = dir && nums.length > 1 && new Set(nums).size > 1 ? (dir === "high" ? Math.max(...nums) : Math.min(...nums)) : null;
    return `<div class="ct-row" style="${cols}"><span class="ct-l">${label}</span>${vals.map((v, i) => {
      const txt = v == null || (typeof v === "number" && !isFinite(v)) ? "-" : fmt(v, list[i]);
      return `<b class="num ${v === bestV ? "best" : ""} ${colored && typeof v === "number" ? ud(v) : ""}">${txt}</b>`;
    }).join("")}</div>`;
  }).join("");

  h += `<div class="card">
    <div class="card-h"><div class="card-t">비교 결론</div><button class="card-s link noprint" data-act="cmpcopy">요약 복사</button></div>
    <ul class="concl">${compareConclusion(list).map(l => `<li>${l}</li>`).join("")}</ul>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">수익률 비교</div><div class="card-s">시작점 = 100</div></div>
    <div class="noprint">${seg([["1M", "1개월"], ["3M", "3개월"], ["6M", "6개월"], ["1Y", "1년"]], state.period, "period")}</div>
    ${list.every(s => s.hist) ? `<div class="chart" style="height:160px">${overlaySVG(list, state.period)}</div>` : `<div class="chart chart-loading" style="height:160px">차트 불러오는 중…</div>`}
    <div class="legend">${list.map((s, i) => { const d = series(s, state.period); const r = (d[d.length - 1] / d[0] - 1) * 100; return `<span><i style="background:${CMP_COLORS[i]}"></i>${s.name} <b class="num ${ud(r)}">${pc(r)}</b></span>`; }).join("")}</div>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">팩터 비교</div></div>
    <div class="radar">${radar(list.map(s => Engine.score(s).f))}</div>
  </div>
  <div class="card ctab">
    <div class="ct-row ct-head" style="${cols}"><span></span>${list.map((s, i) => `<b data-act="buy" data-arg="${s.code}" style="color:${CMP_COLORS[i]}">${s.name}<em>${s.market === "US" ? "미국" : "국내"}·${s.sector}</em></b>`).join("")}</div>
    ${table}
    <p class="note">주황색 굵은 글씨 = 해당 항목 우위 종목</p>
  </div>${disclaimer}`;
  return h;
}
function compareText() {
  const list = state.cmp.map(c => byCode[c]);
  const L = [`[종목 비교] ${DATA_ASOF} 기준`, ...list.map(s => `- ${s.name}: ${money(s, s.price)} | 점수 ${Engine.score(s).total} | PER ${perTxt(s)} | ROE ${x(s.roe, "%")} | 1Y ${pc(s.r1y)} | 업사이드 ${pc(Engine.upsideOf(s))}`),
    "", ...compareConclusion(list).map(l => "· " + l.replace(/<\/?b>/g, "")), "", "※ 공개 데이터 기반 참고자료이며 투자 권유가 아닙니다."];
  return L.join("\n");
}

/* ── MY ── */
function viewWatch() {
  const list = [...state.watch].map(c => byCode[c]).filter(Boolean);
  if (!list.length) return `<div class="empty"><div class="ic">${ic("star", 26)}</div><b>관심종목이 없습니다</b><p>매수 분석에서 종목을 검색한 뒤<br>☆ 버튼으로 추가할 수 있어요</p></div>`;
  return `<div class="card">${list.map(s => stockRow(s)).join("")}</div>`;
}
function viewMy() {
  const n = v => v ? " " + v : "";
  const tabs = [["desk", "오늘 대응"], ["scenario", "모의 영향도"], ["cmp", "종목 비교" + n(state.cmp.length)],
    ["cal", "일정"], ["perf", "추천 성과"], ["watch", "관심종목" + n(state.watch.size)]];
  if (!tabs.some(([v]) => v === state.myTab)) state.myTab = "desk";
  const body = { desk: viewDeskToday, scenario: viewDeskScenario, cmp: viewCompare, cal: viewCalendar, perf: viewPerf, watch: viewWatch }[state.myTab]();
  return `<div class="sec-title noprint">MY 업무</div><div class="tabs noprint">${tabs.map(([v, l]) => `<button data-act="myt" data-arg="${v}" class="${state.myTab === v ? "on" : ""}">${l}</button>`).join("")}</div>${body}`;
}

/* ── 일정 (실적 발표·배당락) ── */
function evChips(s) {
  const ev = Engine.events([s], 60);
  return ev.length ? `<div class="ev-chips">${ev.map(e => `<span class="evc ${e.dday <= 7 ? "soon" : ""}">${e.type} ${e.date.slice(5).replace("-", "/")}${e.est ? "(추정)" : ""} · D-${e.dday}</span>`).join("")}</div>` : "";
}
function myCodes() {
  return [...state.watch].filter(c => byCode[c]);
}
function evRow(e) {
  return `<div class="row" data-act="buy" data-arg="${e.s.code}"><div class="ev-d ${e.dday <= 7 ? "soon" : ""}"><b>${e.dday ? "D-" + e.dday : "오늘"}</b><span>${e.date.slice(5).replace("-", "/")}</span></div>
    <div class="row-main"><b>${e.s.name}</b><span>${e.type}${e.est ? " (예정일 추정)" : ""} · ${e.s.market === "US" ? "미국" : "국내"} · ${e.s.sector}</span></div>${sbadge(Engine.score(e.s).total)}</div>`;
}
function homeEventsCard() {
  const mine = myCodes().map(c => byCode[c]);
  const ev = mine.length ? Engine.events(mine, 14) : Engine.events([...STOCKS].sort((a, b) => b.mcap - a.mcap).slice(0, 60), 7);
  if (!ev.length) return "";
  return `<div class="card"><div class="card-h"><div class="card-t">다가오는 일정</div><button class="card-s link" data-act="myt" data-arg="cal">전체 보기 ›</button></div>
    <div class="card-s" style="margin:-6px 0 4px">${mine.length ? "관심종목 · 14일 이내" : "시총 상위 60종목 · 7일 이내 (관심종목을 추가하면 관심종목 기준)"}</div>
    ${ev.slice(0, 5).map(evRow).join("")}</div>`;
}
function viewCalendar() {
  const list = state.calScope === "mine" ? myCodes().map(c => byCode[c]) : STOCKS;
  const ev = Engine.events(list, 30).slice(0, 200);
  const groups = {};
  ev.forEach(e => (groups[e.date] = groups[e.date] || []).push(e));
  return `${seg([["mine", "관심종목"], ["all", `전체 ${STOCKS.length}종목`]], state.calScope, "calscope")}
    <div class="sec-sub" style="margin:10px 2px">향후 30일 실적 발표·배당락 일정 · 출처 Yahoo Finance (회사 확정 공시 전에는 추정일일 수 있음)</div>
    ${!ev.length ? `<div class="card empty-note">${state.calScope === "mine" && !list.length ? "관심종목이 없습니다. '전체'를 선택하거나 매수 분석에서 ☆로 종목을 추가하세요." : "30일 이내 일정이 없습니다."}</div>`
      : Object.entries(groups).map(([d, es]) => `<div class="card"><div class="card-h"><div class="card-t">${d} (${"일월화수목금토"[new Date(d + "T00:00:00").getDay()]})</div><div class="card-s">${es[0].dday ? "D-" + es[0].dday : "오늘"} · ${es.length}건</div></div>${es.map(evRow).join("")}</div>`).join("")}`;
}

/* ── 기술적 분석 · 수급 ── */
function techCard(s) {
  const t = Engine.tech(s);
  if (!t) return "";
  const cls = v => /정배열|상승|골든/.test(v) ? "up" : /역배열|하락|데드/.test(v) ? "down" : "";
  const maCell = n => { const v = t.ma[n]; return v ? `<div><span>${n}일선</span><b class="num">${money(s, v)}</b><em class="num ${ud(s.price - v)}">현재가 ${pc((s.price / v - 1) * 100)}</em></div>` : `<div><span>${n}일선</span><b>-</b></div>`; };
  return `<div class="card"><div class="card-h"><div class="card-t">기술적 분석</div><div class="card-s">일봉 · 최근 1년</div></div>
    <div class="tech-grid">
      <div><span>이동평균 배열</span><b class="${cls(t.align)}">${t.align}</b></div>
      <div><span>크로스 신호</span><b class="${t.cross ? cls(t.cross.type) : ""}">${t.cross ? t.cross.type : "없음"}</b><em>${t.cross ? (t.cross.ago ? t.cross.ago + "거래일 전" : "오늘") : "최근 15거래일"}</em></div>
      <div><span>RSI(14)</span><b class="${t.rsi >= 70 ? "up" : t.rsi <= 30 ? "down" : ""}">${t.rsi.toFixed(0)}</b><em>${t.rsi >= 70 ? "과매수" : t.rsi <= 30 ? "과매도" : "중립"}</em></div>
    </div>
    <div class="rsi"><div class="rsi-trk"><i style="left:${Math.max(0, Math.min(100, t.rsi))}%"></i></div>
      <div class="rsi-l"><span style="left:0">0</span><span style="left:30%">30 과매도</span><span style="left:70%">과매수 70</span><span style="left:100%">100</span></div></div>
    <div class="ma-grid">${[20, 60, 120].map(maCell).join("")}</div>
    <p class="note">골든크로스 = 20일선이 60일선을 위로 돌파(데드크로스는 반대). 정배열 = 주가 > 20일 > 60일 > 120일선. 기술적 신호는 후행 지표입니다.</p></div>`;
}
function flowCard(s) {
  const f = s.flow;
  if (!f) return "";
  const c = v => `<b class="num ${ud(v)}">${Engine.flowTxt(v)}</b>`;
  const fp = Engine.flowPct(s);
  return `<div class="card"><div class="card-h"><div class="card-t">수급 · 외국인/기관</div><div class="card-s">${f.date ? `${f.date.slice(0, 4)}-${f.date.slice(4, 6)}-${f.date.slice(6)}` : ""} 기준 순매수</div></div>
    <div class="ftab"><span></span><span>1일</span><span>5일</span><span>20일</span>
      <span class="fl">외국인</span>${c(f.f1)}${c(f.f5)}${c(f.f20)}
      <span class="fl">기관</span>${c(f.o1)}${c(f.o5)}${c(f.o20)}</div>
    <div class="fsum">${f.fstreak ? `<span class="${f.fstreak > 0 ? "up" : "down"}">외국인 ${Math.abs(f.fstreak)}일 연속 ${f.fstreak > 0 ? "순매수" : "순매도"}</span>` : ""}
      <span>20일 외국인+기관 = 시총의 <b class="${ud(fp)}">${fp == null ? "-" : (fp > 0 ? "+" : "") + fp.toFixed(2) + "%"}</b></span>
      ${s.foreign != null ? `<span>외국인 소진율 ${s.foreign}%</span>` : ""}</div>
    <p class="note">금액 = 일별 순매수 수량 × 당일 종가(근사치) · 출처 네이버 증권 · 종합점수 모멘텀에 20% 반영</p></div>`;
}
function techSummary(s) {
  const t = Engine.tech(s), f = s.flow, out = [];
  if (t) out.push(`기술: ${t.align}${t.cross ? ` · ${t.cross.type}(${t.cross.ago}거래일 전)` : ""} · RSI ${t.rsi.toFixed(0)}`);
  if (f) out.push(`수급(5일): 외국인 ${Engine.flowTxt(f.f5)} · 기관 ${Engine.flowTxt(f.o5)}${f.fstreak ? ` · 외국인 ${Math.abs(f.fstreak)}일 연속 ${f.fstreak > 0 ? "순매수" : "순매도"}` : ""}`);
  const ev = Engine.events([s], 30);
  if (ev.length) out.push(`일정: ${ev.map(e => `${e.type} ${e.date}`).join(", ")}`);
  return out.length ? ["", "■ 기술·수급·일정", ...out.map(l => "- " + l)] : [];
}

/* ── 추천 성과 추적 ── */
// 매일 저장한 스냅샷(app/history/날짜.js)을 같은 규칙으로 다시 채점 → 그때 추천 종목의 이후 수익률을 계산
const PERF = { loaded: {}, loading: false };
const perfCache = {};
const snapDates = () => typeof SNAP_DATES !== "undefined" ? SNAP_DATES : [];
const baseCandidates = () => snapDates().filter(d => d < DATA_ASOF.slice(0, 10));
function loadSnap(d) {
  return new Promise(res => {
    if (window.SNAPS && window.SNAPS[d]) return res(window.SNAPS[d]);
    const sc = document.createElement("script");
    sc.src = `history/${d}.js?t=${Date.now()}`;
    sc.onload = () => res(window.SNAPS && window.SNAPS[d]);
    sc.onerror = () => res(null);
    document.body.appendChild(sc);
  });
}
function defaultBase() {
  const c = baseCandidates();
  if (!c.length) return null;
  const target = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);  // 약 1개월 전
  const older = c.filter(d => d <= target);
  return older.length ? older[older.length - 1] : c[0];
}
async function loadPerfSnaps() {
  const d = defaultBase();
  if (!d || PERF.loaded[d] || PERF.loading) return;
  PERF.loading = true;
  await loadSnap(d);
  PERF.loaded[d] = true; PERF.loading = false;
  if (state.view === "home" || (state.view === "my" && state.myTab === "perf")) render();
}
function perfCompute(d, mkt) {
  const key = d + "|" + mkt;
  if (perfCache[key]) return perfCache[key];
  const snap = window.SNAPS && window.SNAPS[d];
  if (!snap) return null;
  const snapStocks = snap.stocks || (snap._rows = snap._rows || snap.rows.map(r => Object.fromEntries(snap.keys.map((k, i) => [k, r[i]]))));
  const E = makeEngine(snapStocks);
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const rows = E.ranked().filter(o => (mkt === "all" || o.s.market === mkt) && byCode[o.s.code] && o.s.price > 0)
    .map(o => ({ code: o.s.code, name: o.s.name, score: o.sc.total, sector: o.s.sector, market: o.s.market, ret: (byCode[o.s.code].price / o.s.price - 1) * 100 }));
  if (rows.length < 10) return null;
  const top = rows.slice(0, 10), univ = mean(rows.map(r => r.ret)), size = Math.ceil(rows.length / 5);
  const quint = [0, 1, 2, 3, 4].map(i => { const g = rows.slice(i * size, (i + 1) * size); return { lo: Math.min(...g.map(r => r.score)), hi: Math.max(...g.map(r => r.score)), ret: mean(g.map(r => r.ret)) }; });
  const idx = {};
  for (const m of snap.market || []) { const cur = MARKET.find(x => x.name === m.name); if (cur && m.name !== "USD/KRW" && (mkt === "all" || (mkt === "KR") === /KOS/.test(m.name))) idx[m.name] = (cur.value / m.value - 1) * 100; }
  const sectors = (mkt === "all" ? ["KR", "US"] : [mkt]).map(mk => {
    const mrows = rows.filter(r => r.market === mk);
    return { mk, avg: mean(mrows.map(r => r.ret)), top: E.marketBrief(mk).top.map(o => ({ sector: o.sector, ret: mean(mrows.filter(r => r.sector === o.sector).map(r => r.ret)) })) };
  });
  const days = Math.round((new Date(DATA_ASOF.slice(0, 10)) - new Date(d)) / 864e5);
  return (perfCache[key] = { d, days, top, topAvg: mean(top.map(r => r.ret)), univ, hit: top.filter(r => r.ret > univ).length, quint, idx, sectors, n: rows.length });
}
function perfHomeCard() {
  const dates = snapDates(), base = defaultBase();
  if (!dates.length) return "";
  const head = `<div class="card-h"><div class="card-t">추천 성과 추적</div><span class="card-s link">자세히 ›</span></div>`;
  if (!base) return `<div class="card perf-mini" data-act="myt" data-arg="perf">${head}<p class="pm-txt">기록 ${dates.length}일차 (${dates[0]} 시작). 다음 갱신부터 "그때 추천한 종목이 실제로 올랐는지"를 집계합니다.</p></div>`;
  const r = perfCompute(base, "all");
  if (!r) return `<div class="card perf-mini">${head}<p class="pm-txt">기록 불러오는 중…</p></div>`;
  const ex = r.topAvg - r.univ;
  return `<div class="card perf-mini" data-act="myt" data-arg="perf">${head}
    <p class="pm-txt">${r.d} (${r.days}일 전) 종합점수 TOP 10의 이후 수익률</p>
    <div class="pm-grid"><div><span>TOP 10 평균</span><b class="num ${ud(r.topAvg)}">${pc(r.topAvg)}</b></div><div><span>전체 ${r.n}종목</span><b class="num ${ud(r.univ)}">${pc(r.univ)}</b></div><div><span>초과 수익</span><b class="num ${ud(ex)}">${ex > 0 ? "+" : ""}${ex.toFixed(1)}%p</b></div></div></div>`;
}
function viewPerf() {
  const dates = snapDates(), cands = baseCandidates();
  const intro = `<div class="sec-sub" style="margin:0 2px 12px">매일 자동 갱신 때 저장한 그날의 데이터로 <b>그날의 점수를 다시 계산</b>하고, 그때 추천한 종목이 지금까지 실제로 얼마나 움직였는지 비교합니다.</div>`;
  if (!cands.length) return intro + `<div class="card"><div class="card-h"><div class="card-t">기록 ${dates.length}일차</div><div class="card-s">${dates[0] || "-"} 시작</div></div>
    <p class="pm-txt">아직 비교할 과거 기록이 없습니다. 자동 갱신이 하루 이상 쌓이면 이 화면에 다음이 표시됩니다.</p>
    <ul class="concl"><li>종합점수 TOP 10의 이후 수익률 — 전체 평균·지수 대비</li><li>점수 구간(5분위)별 수익률 — 점수가 높을수록 실제로 더 올랐는지</li><li>그날 '매수 가망 업종 TOP 3'의 이후 성과</li></ul>
    <p class="note">기간이 짧을수록 우연의 영향이 큽니다. 최소 1~3개월 이상 쌓인 뒤 판단하세요.</p></div>`;
  const base = state.perfBase && cands.includes(state.perfBase) ? state.perfBase : defaultBase();
  if (!(window.SNAPS && window.SNAPS[base])) {
    loadSnap(base).then(() => { PERF.loaded[base] = true; if (state.myTab === "perf") render(); });
    return intro + `<div class="card empty-note">${base} 기록 불러오는 중…</div>`;
  }
  const r = perfCompute(base, state.perfMkt);
  if (!r) return intro + `<div class="card empty-note">비교 가능한 종목이 부족합니다.</div>`;
  const ex = r.topAvg - r.univ, qmax = Math.max(...r.quint.map(q => Math.abs(q.ret)), 0.1);
  const qlabel = i => ["상위 20%", "20~40%", "40~60%", "60~80%", "하위 20%"][i];
  return intro + `
  <div class="perf-ctl"><label class="fld"><span>기준일 (그날의 추천)</span><select data-perfbase>${[...cands].reverse().map(d => `<option ${d === base ? "selected" : ""}>${d}</option>`).join("")}</select></label>
    ${seg([["all", "전체"], ["KR", "국내"], ["US", "미국"]], state.perfMkt, "perfmkt")}</div>
  <div class="card">
    <div class="card-h"><div class="card-t">종합점수 TOP 10 성과</div><div class="card-s">${r.d} → ${DATA_ASOF.slice(0, 10)} (${r.days}일)</div></div>
    <div class="pm-grid"><div><span>TOP 10 평균</span><b class="num ${ud(r.topAvg)}">${pc(r.topAvg)}</b></div><div><span>전체 ${r.n}종목</span><b class="num ${ud(r.univ)}">${pc(r.univ)}</b></div><div><span>초과 수익</span><b class="num ${ud(ex)}">${ex > 0 ? "+" : ""}${ex.toFixed(1)}%p</b></div></div>
    <div class="pm-sub">전체 평균을 이긴 종목 <b>${r.hit}/10</b>${Object.keys(r.idx).length ? " · 지수 " + Object.entries(r.idx).map(([k, v]) => `${k} <b class="${ud(v)}">${pc(v)}</b>`).join(" · ") : ""}</div>
    ${r.top.map((t, i) => `<div class="row" data-act="buy" data-arg="${t.code}"><div class="rank">${i + 1}</div><div class="row-main"><b>${t.name}</b><span>${t.market === "US" ? "미국" : "국내"} · ${t.sector} · 당시 ${t.score}점</span></div><div class="row-r"><b class="num ${ud(t.ret)}">${pc(t.ret)}</b></div></div>`).join("")}
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">점수 구간별 수익률</div><div class="card-s">5분위 · 동일가중</div></div>
    <div class="quint">${r.quint.map((q, i) => `<div class="qrow"><span>${qlabel(i)}<em>${q.lo}~${q.hi}점</em></span><div class="qbar"><i class="${q.ret >= 0 ? "pos" : "neg"}" style="width:${Math.abs(q.ret) / qmax * 50}%"></i></div><b class="num ${ud(q.ret)}">${pc(q.ret)}</b></div>`).join("")}</div>
    <p class="note">${r.quint[0].ret > r.quint[4].ret ? "현재까지는 점수가 높은 구간의 수익률이 더 높습니다." : "현재까지는 점수가 높은 구간이 더 높은 수익을 내지 못했습니다."} 기간이 짧으면 우연의 영향이 큽니다.</p>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">그날의 매수 가망 업종 성과</div></div>
    ${r.sectors.map(g => `<div class="rs-group">${g.mk === "KR" ? "국내" : "미국"} · 시장 평균 ${pc(g.avg)}</div>${g.top.map((t, i) => `<div class="row" style="cursor:default"><div class="rank">${i + 1}</div><div class="row-main"><b>${t.sector}</b></div><div class="row-r"><b class="num ${ud(t.ret)}">${pc(t.ret)}</b><span class="num ${ud(t.ret - g.avg)}">평균 대비 ${t.ret - g.avg > 0 ? "+" : ""}${(t.ret - g.avg).toFixed(1)}%p</span></div></div>`).join("")}`).join("")}
  </div>
  <p class="note" style="padding:0 4px">수익률 = 기준일 종가 → 최신 종가, 현지 통화 기준, 배당·수수료·세금 미반영. 점수 규칙을 바꾸면 과거 기록도 새 규칙으로 다시 계산됩니다. 과거 성과가 미래 수익을 보장하지 않습니다.</p>`;
}

/* ── 상담 요약 ── */
function summaryText(s) {
  const { total } = Engine.score(s), g = Engine.grade(total), rs = Engine.buyReasons(s), up = Engine.upsideOf(s);
  const nd = hasNews(s.code) ? Engine.newsDigest(s.code) : null;
  const L = [
    `[종목 상담 요약] ${DATA_ASOF} 기준`,
    `${s.name}(${s.code}·${s.exch}) ${money(s, s.price)} (${pc(s.chg, 2)})`,
    `종합점수 ${total}점 · ${g.label} · 위험 ${Engine.riskLabel(s)}`,
    ``,
    `■ 핵심지표`,
    `시총 ${cap(s.mcap)} | PER ${perTxt(s)} | PBR ${x(s.pbr, "배", 2)} | ROE ${x(s.roe, "%")} | 배당 ${x(s.div, "%", 2)}${s.foreign != null ? ` | 외국인 ${s.foreign}%` : ""}`,
    `수익률 1M ${pc(s.r1m)} · 3M ${pc(s.r3m)} · 1Y ${pc(s.r1y)}`,
    s.target ? `목표가 ${money(s, s.target)} (${pc(up)}) · 의견 ${Engine.recLabel(s.rec)} (${s.nAnalyst}명)` : "",
    ``,
    `■ 투자 포인트`, ...(rs.pros.length ? rs.pros.map(r => `- ${r.t}: ${r.d}`) : ["- 뚜렷한 강점 없음"]),
    ``,
    `■ 리스크`, ...(rs.cons.length ? rs.cons.map(r => `- ${r.t}: ${r.d}`) : ["- 특이 리스크 없음"]),
    ...techSummary(s),
    ...(nd && nd.n ? [``, `■ 최근 뉴스·공시 (${nd.tone}${nd.topics.length ? ", " + nd.topics.join("·") : ""})`, ...nd.news.slice(0, 3).map(n => `- ${n.t}`)] : []),
    ``,
    `※ 본 자료는 공개 데이터 기반 참고자료로 투자 권유가 아니며, 투자 결과의 책임은 투자자 본인에게 있습니다. 과거 수익률이 미래 수익을 보장하지 않습니다.`,
  ];
  return L.filter((l, i) => l !== "" || L[i - 1] !== "").join("\n");
}

/* ── 공개 Worker 시세와 PC/LAN 시세 ── */
const PUBLIC_INDICES = { KOSPI: "INDEX:KOSPI", KOSDAQ: "INDEX:KOSDAQ", "S&P500": "INDEX:SP500", NASDAQ: "INDEX:NASDAQ", "USD/KRW": "FX:USDKRW" };
const quoteClock = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const PUBLIC_LIVE = window.createPublicQuotes?.(publicUpdate) || null;
const publicStockId = s => s ? `${s.market}:${s.code}` : "";
const publicStockQuote = s => PUBLIC_LIVE?.quote(publicStockId(s));

function quoteStatus(q) {
  const mode = q.mode === "delayed" ? (q.delayMinutes > 0 ? `${q.delayMinutes}분 지연` : "지연 시세")
    : q.mode === "eod" ? "일마감" : q.mode === "realtime" ? "실시간" : "갱신 주기 미확인";
  if (q.stale) return q.mode === "delayed" ? `마지막 시세 · ${mode}` : "마지막 시세";
  if (q.status === "CLOSE" && q.mode !== "eod") return q.mode === "delayed" ? `장 마감 · ${mode}` : "장 마감";
  return mode;
}

function quoteMeta(q, cls = "quote-meta", fallback = DATA_ASOF) {
  const time = q ? `${quoteClock.format(new Date(q.time))} KST` : `${fallback.slice(5)} 수집`;
  const status = q ? quoteStatus(q) : "수집 시세";
  return `<small class="${cls}${q?.mode === "realtime" && q.status === "OPEN" && !q.stale ? " on" : ""}" title="${esc(q ? `${q.source} · ${status} · ${time}` : time)}">${esc(q ? `${status} ${time}` : time)}</small>`;
}

function publicSubscribe() {
  if (!PUBLIC_LIVE || document.hidden) return;
  const visible = [], remaining = [];
  document.querySelectorAll(`#v-${state.view} [data-lp], #v-${state.view} [data-lph]`).forEach(node => {
    const id = publicStockId(byCode[node.dataset.lp || node.dataset.lph]);
    if (!id) return;
    const rect = node.getBoundingClientRect();
    (rect.bottom >= 0 && rect.top <= innerHeight ? visible : remaining).push(id);
  });
  const monitoring = state.view === "flow" && state.flowTab === "desk-monitor" ? deskMonitorStocks().map(publicStockId) : [];
  PUBLIC_LIVE.setSymbols([...Object.values(PUBLIC_INDICES), ...monitoring, ...visible, ...remaining]);
}

function publicUpdate() {
  applyLive();
  renderTicker();
  refreshDeskMonitor();
  const mode = PUBLIC_LIVE.status();
  const label = { connected: "시세 제공 중", offline: "시세 재연결 중", connecting: "시세 연결 중", unavailable: "수집 시세" }[mode];
  $("#asof").innerHTML = `<b class="${mode === "connected" ? "live-dot" : "stale"}">${label}</b><br>점수 ${DATA_ASOF.slice(5)} 기준`;
  if (mode === "connected" && state.view === "buy" && state.period === "1D" && state.buy) loadIntraday(state.buy);
}

let LIVE = false, liveTime = null;
async function liveInit() {
  if (SNAPSHOT_PREVIEW) return;
  if (PUBLIC_LIVE) {
    let timer;
    window.addEventListener("scroll", () => { clearTimeout(timer); timer = setTimeout(publicSubscribe, 250); }, { passive: true });
    window.addEventListener("resize", publicSubscribe);
    document.addEventListener("visibilitychange", publicSubscribe);
    publicSubscribe();
    publicUpdate();
    return;
  }
  try {
    const r = await fetch("api/ping", { cache: "no-store" });
    if (!r.ok || !(await r.json()).ok) return;
  } catch { return; }
  LIVE = true;
  render();
  liveTick();
  setInterval(() => { if (!document.hidden) liveTick(); }, 15000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) liveTick(); });
}
async function liveTick(force = false) {
  const codes = new Set();
  document.querySelectorAll(`#v-${state.view} [data-lp], #v-${state.view} [data-lph]`).forEach(e => codes.add(e.dataset.lp || e.dataset.lph));
  if (state.view === "sell" && state.sell) codes.add(state.sell);
  let list = [...codes].filter(c => byCode[c]).slice(0, 100);
  if (hmOn() && hmReg() === "KR") list = [...new Set(list.concat(hmPool().map(s => s.code)))];   // 히트맵: 국내 전 종목
  let result = "unavailable";
  if (list.length) {
    try {
      const response = await fetch("api/quotes?codes=" + encodeURIComponent(list.join(",")), { cache: "no-store" });
      if (!response.ok) throw new Error("시세 조회 실패");
      const d = await response.json();
      for (const [c, q] of Object.entries(d.quotes || {})) {
        const s = byCode[c];
        if (!s || q.price == null) continue;
        s.price = q.price;
        if (q.chg != null) s.chg = q.chg;
        s.liveAt = q.time; s.liveStatus = q.status;
        result = "received";
      }
      liveTime = result === "received" ? d.time : null;
      applyLive();
      if (hmOn()) updateHeatmap();
      void liveIndices(force);
      liveFlows();
      if (state.view === "buy" && state.period === "1D" && state.buy) loadIntraday(state.buy, true);
    } catch { liveTime = null; result = "error"; }
  } else {
    result = await liveIndices(force) ? "received" : "unavailable";
  }
  liveBadge();
  return result;
}
let idxAt = 0;
async function liveIndices(force = false) {
  if (!force && Date.now() - idxAt < 14000) return false;   // 지수는 15초에 한 번
  idxAt = Date.now();
  try {
    const d = await (await fetch("api/indices", { cache: "no-store" })).json();
    for (const n of d.indices || []) {
      const m = MARKET.find(x => x.name === n.name);
      if (m && n.value != null) { m.value = n.value; m.chg = n.chg; } else if (!m && n.value != null) MARKET.push(n);
    }
    renderTicker();
    return (d.indices || []).some(n => n.value != null);
  } catch { return false; }
}
let flowAt = 0;
async function liveFlows() {
  if (Date.now() - flowAt < 55000 || typeof FLOWS === "undefined") return;   // 시장 수급은 1분에 한 번
  flowAt = Date.now();
  try {
    const d = await (await fetch("api/flows", { cache: "no-store" })).json();
    for (const [mk, v] of Object.entries(d.flows || {})) if (v && v.personal != null) FLOWS[mk] = v;
    document.querySelectorAll("[data-flowbox]").forEach(e => { const f = FLOWS[e.dataset.flowbox]; if (f) e.innerHTML = invBars(f); });
  } catch {}
}
function applyLive() {
  document.querySelectorAll("[data-lp]").forEach(e => {
    const s = byCode[e.dataset.lp];
    if (s) {
      const q = publicStockQuote(s);
      e.textContent = money(s, q?.price ?? s.price);
      if (PUBLIC_LIVE) e.title = q ? `${q.source} · ${quoteStatus(q)} · ${quoteClock.format(new Date(q.time))} KST` : `${s.fallbackAt || DATA_ASOF} 수집`;
    }
  });
  document.querySelectorAll("[data-lc]").forEach(e => {
    const s = byCode[e.dataset.lc];
    if (!s) return;
    const q = publicStockQuote(s), chg = q ? q.chg : s.chg;
    e.textContent = pc(chg);
    e.classList.remove("up", "down", "flat");
    e.classList.add(ud(chg));
  });
  document.querySelectorAll("[data-lmeta]").forEach(e => {
    const s = byCode[e.dataset.lmeta];
    if (s) e.innerHTML = quoteMeta(publicStockQuote(s), "quote-meta", s.fallbackAt);
  });
  document.querySelectorAll("[data-lph]").forEach(e => { const s = byCode[e.dataset.lph]; if (s) e.innerHTML = headPrice(s); });
}
function liveBadge() {
  const el = $("#asof");
  el.innerHTML = `${liveTime ? `<b class="live-dot">● 실시간 ${liveTime}</b>` : `<b class="stale">시세 연결 끊김</b>`}<br>점수 ${DATA_ASOF.slice(5)} 기준`;
}

/* ── 새로고침 버튼: 실시간 시세 즉시 갱신 + 새 데이터가 올라왔으면 바로 교체 ── */
let refreshing = false;
async function refreshAll() {
  if (refreshing) return;
  if (SNAPSHOT_PREVIEW) {
    toast("수집본 미리보기입니다 · 실시간 시세는 공개 사이트에 연결해야 합니다");
    return;
  }
  refreshing = true;
  const btn = $("#refresh");
  btn.classList.add("spin");
  btn.setAttribute("aria-busy", "true");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    if (PUBLIC_LIVE) publicSubscribe();
    const [quote, snapshot] = await Promise.allSettled([
      PUBLIC_LIVE ? PUBLIC_LIVE.refresh() : LIVE ? liveTick(true) : "disabled",
      fetch("data.js?refresh=" + Date.now(), { cache: "no-store", signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error("수집본 조회 실패");
        const version = (await response.text()).match(/DATA_ASOF = "([^"]+)"/)?.[1];
        if (!version) throw new Error("수집 시각 없음");
        return version;
      }),
    ]);
    const version = snapshot.status === "fulfilled" ? snapshot.value : null;
    if (version && version > DATA_ASOF) {
      toast(`새 수집본(${version.slice(5)} 기준)으로 바꿉니다`);
      setTimeout(() => location.reload(), 600);
      return;
    }
    const result = quote.status === "fulfilled" ? quote.value : "error";
    if (result === "received") {
      if (PUBLIC_LIVE && state.view === "buy" && state.period === "1D" && state.buy) loadIntraday(state.buy, true);
      toast("시세 조회 완료 · 종목별 기준 시각을 확인하세요");
    } else if (result === "disabled") {
      toast(version ? `실시간 시세 미연결 · 수집본 ${DATA_ASOF.slice(5)} 기준` : "실시간 시세 미연결 · 수집본 조회 실패");
    } else {
      toast(result === "cached" ? "마지막 시세 표시 중 · 공급자 갱신 대기" : "시세를 받아오지 못했습니다 · 기존 데이터 표시 중");
    }
  } finally {
    clearTimeout(timeout);
    btn.classList.remove("spin");
    btn.removeAttribute("aria-busy");
    refreshing = false;
  }
}

/* ── 국내 히트맵 (시가총액 크기 · 등락률 색) ── */
// squarified treemap: items [{v,...}] 를 (x,y,w,h) 사각형에 배치
function squarify(items, x, y, w, h) {
  const out = [], total = items.reduce((a, b) => a + b.v, 0);
  if (!total || w <= 0 || h <= 0) return out;
  const scale = w * h / total;
  const rest = items.map(it => ({ it, a: it.v * scale }));
  let row = [];
  const worst = (r, side) => {
    const s = r.reduce((a, b) => a + b.a, 0); let mx = 0, mn = Infinity;
    for (const q of r) { mx = Math.max(mx, q.a); mn = Math.min(mn, q.a); }
    return Math.max(side * side * mx / (s * s), (s * s) / (side * side * mn));
  };
  const lay = r => {
    const s = r.reduce((a, b) => a + b.a, 0);
    if (w >= h) { const cw = s / h; let cy = y; for (const q of r) { const ch = q.a / cw; out.push({ ...q.it, x, y: cy, w: cw, h: ch }); cy += ch; } x += cw; w -= cw; }
    else { const ch = s / w; let cx = x; for (const q of r) { const cw = q.a / ch; out.push({ ...q.it, x: cx, y, w: cw, h: ch }); cx += cw; } y += ch; h -= ch; }
  };
  while (rest.length) {
    const side = Math.min(w, h), q = rest[0];
    if (!row.length || worst(row.concat(q), side) <= worst(row, side)) { row.push(q); rest.shift(); }
    else { lay(row); row = []; }
  }
  if (row.length) lay(row);
  return out;
}
const HM_RANGE = 3;   // ±3% 이상이면 가장 진한 색
function hmColor(chg) {
  const base = [58, 69, 86];
  if (chg == null || !chg) return `rgb(${base.join(",")})`;
  const t = Math.min(Math.abs(chg) / HM_RANGE, 1), to = chg > 0 ? [229, 50, 45] : [30, 100, 216];
  return `rgb(${base.map((b, i) => Math.round(b + (to[i] - b) * t)).join(",")})`;
}
const hmReg = () => state.hmReg || "KR";
// 히트맵 색에 쓰는 등락률: 국내는 현재 등락률, 미국은 정규장(전일 종가 대비) 또는 시간외(정규장 종가 대비)
function hmC(s) {
  if (s.market !== "US") return s.chg;
  if ((state.hmSess || "reg") === "ext") return s.usExt ? s.usExt[1] : null;
  return s.usReg ? s.usReg[1] : s.chg;
}
const hmLabel = s => s.market === "US" ? s.code : s.name;
function hmPool() {
  if (hmReg() === "US") return STOCKS.filter(s => s.market === "US" && s.mcap > 0).sort((a, b) => b.mcap - a.mcap).slice(0, 500);
  const mk = state.hmMkt || "all";
  return STOCKS.filter(s => s.market === "KR" && s.mcap > 0 && (mk === "all" || s.exch === mk));
}
function hmStats(pool) {
  const has = pool.filter(s => hmC(s) != null);
  const up = has.filter(s => hmC(s) > 0).length, dn = has.filter(s => hmC(s) < 0).length;
  const capSum = has.reduce((a, s) => a + s.mcap, 0);
  const avg = capSum ? has.reduce((a, s) => a + s.mcap * hmC(s), 0) / capSum : 0;
  return { up, dn, flat: has.length - up - dn, avg, none: pool.length - has.length };
}
function hmSectors(pool) {
  const g = {};
  for (const s of pool) (g[s.sector || "기타"] = g[s.sector || "기타"] || []).push(s);
  return Object.entries(g).map(([name, list]) => {
    const v = list.reduce((a, s) => a + s.mcap, 0);
    const has = list.filter(s => hmC(s) != null), hv = has.reduce((a, s) => a + s.mcap, 0);
    return { name, v, list: list.sort((a, b) => b.mcap - a.mcap), chg: hv ? has.reduce((a, s) => a + s.mcap * hmC(s), 0) / hv : 0 };
  }).sort((a, b) => b.v - a.v);
}
const hmWhen = () => LIVE ? (liveTime ? `● 실시간 ${liveTime} · 15초마다 자동 갱신` : "실시간 시세 불러오는 중…")
  : hmRemoteAt ? `${hmRemoteOpen ? "● 장중 " : ""}${hmRemoteAt.slice(5)} 시세 기준 · 장중 10분마다 자동 갱신` : `${DATA_ASOF.slice(5)} 수집 기준 · 장중에는 10분마다 자동 갱신`;
// GitHub 버전: 장중 시세는 클라우드(Actions)가 10분마다 'live' 브랜치에 올리는 heatmap.json 을 읽는다
const HM_REMOTE = "https://raw.githubusercontent.com/kolapaduk-sketch/sh-stock/live/heatmap.json";
let hmRemoteAt = null, hmRemoteOpen = false, hmRemoteTry = 0;
async function hmRemote(force) {
  if (LIVE || document.hidden || (!force && Date.now() - hmRemoteTry < 110000)) return;
  hmRemoteTry = Date.now();
  try {
    const d = await (await fetch(HM_REMOTE + "?t=" + Math.floor(Date.now() / 60000), { cache: "no-store" })).json();
    if (!d.asof || d.asof <= DATA_ASOF || d.asof === hmRemoteAt) return;   // 하루 수집(data.js)보다 오래된 시세면 쓰지 않음
    for (const [c, [price, chg]] of Object.entries(d.quotes || {})) {
      const s = byCode[c];
      if (!s || price == null) continue;
      s.price = price; if (chg != null) s.chg = chg;
      s.fallbackAt = d.asof;
    }
    for (const n of d.indices || []) { const m = MARKET.find(x => x.name === n.name); if (m) { m.value = n.value; m.chg = n.chg; m.fallbackAt = d.asof; } }
    hmRemoteAt = d.asof; hmRemoteOpen = d.status === "OPEN";
    applyLive(); renderTicker();
    if (hmOn()) updateHeatmap();
  } catch {}
}
setInterval(() => { if (hmOn()) hmReg() === "US" ? usRemote() : hmRemote(); }, 30000);

// 미국: 클라우드가 15분마다 올리는 live/us.json (정규장 + 애프터·프리마켓)
const US_REMOTE = "https://raw.githubusercontent.com/kolapaduk-sketch/sh-stock/live/us.json";
let US = null, usTry = 0;
async function usRemote(force) {
  if (document.hidden || (!force && Date.now() - usTry < 110000)) return;
  usTry = Date.now();
  try {
    const d = await (await fetch(US_REMOTE + "?t=" + Math.floor(Date.now() / 60000), { cache: "no-store" })).json();
    if (US && US.fetched === d.fetched) return;
    US = d;
    for (const [c, q] of Object.entries(d.quotes || {})) {
      const s = byCode[c];
      if (!s) continue;
      s.usReg = q[0] != null ? [q[0], q[1]] : null;
      s.usExt = q[2] != null ? [q[2], q[3], q[4]] : null;
    }
    if (hmOn() && hmReg() === "US") updateHeatmap();
  } catch {}
}
const US_STATE = { REGULAR: "● 정규장 거래 중", PRE: "● 프리마켓 거래 중", POST: "● 애프터마켓 거래 중", POSTPOST: "애프터마켓 종료", PREPRE: "장 마감", CLOSED: "휴장" };
function usWhen() {
  if (!US) return "미국 시세 불러오는 중…";
  const st = US_STATE[US.state] || "";
  if ((state.hmSess || "reg") === "ext")
    return US.extAt ? `시간외(애프터·프리마켓) ${US.extAt.slice(5)} KST 기준 · 정규장 종가 대비 · ${st} · 15분마다 갱신` : "아직 시간외 거래 시세가 없습니다";
  return `정규장 ${US.state === "REGULAR" ? "현재가" : "종가"} ${US.regAt.slice(5)} KST 기준 · 전일 종가 대비 · ${st} · 15분마다 갱신`;
}
function viewHeatmap() {
  const reg = hmReg(), mk = state.hmMkt || "all", pool = hmPool();
  if (reg === "US" && !US) usRemote(true);
  return `<div style="margin-bottom:10px">${seg([["KR", "국내"], ["US", "미국"]], reg, "hmreg")}</div>
  <div class="sec-title">${reg === "US" ? "미국 증시 히트맵" : "국내 증시 히트맵"}</div>
  <div class="sec-sub" id="hm-when">${reg === "US" ? usWhen() : hmWhen()}</div>
  ${reg === "US" ? seg([["reg", "정규장"], ["ext", "시간외 (애프터·프리마켓)"]], state.hmSess || "reg", "hmsess") : seg([["all", "전체"], ["KOSPI", "코스피"], ["KOSDAQ", "코스닥"]], mk, "hmmkt")}
  <div class="hm-sum" id="hm-sum">${hmSumHtml(hmStats(pool))}</div>
  <div class="hm-box" id="hm"></div>
  <div class="hm-legend"><span>-${HM_RANGE}%</span><i style="background:linear-gradient(90deg,${hmColor(-HM_RANGE)},${hmColor(0)},${hmColor(HM_RANGE)})"></i><span>+${HM_RANGE}%</span></div>
  <div class="card" style="margin-top:12px">
    <div class="card-h"><div class="card-t">업종별 등락</div><div class="card-s">시가총액 가중 평균</div></div>
    <div id="hm-sec">${hmSecHtml(pool)}</div>
  </div>
  <p class="note" style="padding:0 4px">${reg === "US"
    ? `사각형 크기는 시가총액, 색은 등락률입니다(빨강 상승 · 파랑 하락 · 회색은 해당 시간대 거래 없음). 미국 시가총액 상위 ${pool.length}종목 기준(S&P 500과 구성이 조금 다름), 출처 Yahoo Finance. 시간외는 정규장 종가 대비 등락이며 국내 증권사 주간거래(데이마켓) 가격과는 다를 수 있습니다(데이마켓 시세는 무료 공개 출처가 없어 제외). 칸을 누르면 종목 분석으로 이동합니다.`
    : `사각형 크기는 시가총액, 색은 당일 등락률입니다(빨강 상승 · 파랑 하락). SH STOCK 분석 대상 국내 ${pool.length}종목(시가총액 1,000억 원 이상) 기준이라 시장 전체 지수와 다를 수 있습니다. 칸을 누르면 종목 분석으로 이동합니다.`}</p>
  ${disclaimer}`;
}
const hmSumHtml = st => `<div><span>시총가중 평균${st.none ? ` <small>(시세 없음 ${st.none})</small>` : ""}</span><b class="num ${ud(st.avg)}">${pc(st.avg, 2)}</b></div>
  <div><span>상승</span><b class="num up">${st.up}</b></div><div><span>보합</span><b class="num">${st.flat}</b></div><div><span>하락</span><b class="num down">${st.dn}</b></div>`;
function hmSecHtml(pool) {
  const secs = hmSectors(pool), mx = Math.max(...secs.map(g => Math.abs(g.chg)), 0.5);
  return secs.map(g => `<div class="inv"><span>${esc(g.name)}</span><div class="bar"><i class="${g.chg >= 0 ? "pos" : "neg"}" style="width:${Math.abs(g.chg) / mx * 50}%"></i></div><b class="num ${ud(g.chg)}">${pc(g.chg, 2)}</b></div>`).join("");
}
function drawHeatmap() {
  const box = document.getElementById("hm");
  if (!box) return;
  const W = box.clientWidth, H = Math.round(Math.min(Math.max(W * 1.45, 420), 720));
  box.style.height = H + "px";
  let html = "";
  for (const g of squarify(hmSectors(hmPool()), 0, 0, W, H)) {
    const head = g.w > 44 && g.h > 40 ? 15 : 0;
    html += `<div class="hm-sec" style="left:${g.x}px;top:${g.y}px;width:${g.w}px;height:${g.h}px">${head ? `<em>${esc(g.name)}</em>` : ""}</div>`;
    for (const t of squarify(g.list.map(s => ({ v: s.mcap, s })), g.x + 1, g.y + 1 + head, g.w - 2, g.h - 2 - head)) {
      // 글자 크기: 칸 면적과 이름 길이에 맞춤, 8px 미만이면 이름 생략(누르거나 마우스를 올리면 확인)
      const s = t.s, lb = hmLabel(s), c = hmC(s), fs = Math.min(16, Math.sqrt(t.w * t.h) / 4.3, (t.w - 4) / Math.min(lb.length * (s.market === "US" ? 0.7 : 0.95), 4), t.h / 2.4), big = fs >= 8;
      html += `<div class="hm-t" data-act="buy" data-arg="${s.code}" data-hm="${s.code}" title="${esc(hmTip(s))}" style="left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;background:${hmColor(c)};font-size:${fs.toFixed(1)}px">${big ? `<b>${esc(lb)}</b>${t.h >= fs * 2.6 ? `<span>${c == null ? "–" : pc(c, 2)}</span>` : ""}` : ""}</div>`;
    }
  }
  box.innerHTML = html;
}
// 실시간 시세가 들어오면 배치는 그대로 두고 색·숫자만 바꾼다 (화면이 흔들리지 않게)
function updateHeatmap() {
  const box = document.getElementById("hm");
  if (!box) return;
  box.querySelectorAll("[data-hm]").forEach(e => {
    const s = byCode[e.dataset.hm], c = hmC(s);
    e.style.background = hmColor(c);
    e.title = hmTip(s);
    const sp = e.querySelector("span"); if (sp) sp.textContent = c == null ? "–" : pc(c, 2);
  });
  const pool = hmPool();
  $("#hm-sum").innerHTML = hmSumHtml(hmStats(pool));
  $("#hm-sec").innerHTML = hmSecHtml(pool);
  $("#hm-when").textContent = hmReg() === "US" ? usWhen() : hmWhen();
}
function hmTip(s) {
  if (s.market !== "US") return `${s.name} ${pc(s.chg, 2)}`;
  const r = s.usReg, x = s.usExt;
  return `${s.code} ${s.name} · 정규장 ${r ? `$${r[0]} (${pc(r[1], 2)})` : "-"} · ${x ? `${x[2] === "pre" ? "프리마켓" : "애프터마켓"} $${x[0]} (${pc(x[1], 2)})` : "시간외 거래 없음"}`;
}
const hmOn = () => state.view === "flow" && (state.flowTab || "map") === "map";
let hmW = 0;
window.addEventListener("resize", () => { if (fgOn()) drawFg(); if (crOn()) drawCredit(); });
window.addEventListener("resize", () => { const b = document.getElementById("hm"); if (hmOn() && b && b.clientWidth !== hmW) { hmW = b.clientWidth; drawHeatmap(); } });

/* ── 오늘의 수급 (국내) ── */
const won억 = v => v == null ? "-" : (v > 0 ? "+" : "") + Math.round(v).toLocaleString("ko-KR") + "억";
const flowDate = d => d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : "-";
function flowRank(mk, key, side, n = 10) {
  const pool = STOCKS.filter(s => s.market === "KR" && s.flow && s.exch === mk && s.flow[key] != null);
  const latest = pool.reduce((m, s) => s.flow.date > m ? s.flow.date : m, "");
  return pool.filter(s => s.flow.date === latest && (side === "buy" ? s.flow[key] > 0 : s.flow[key] < 0))
    .sort((a, b) => side === "buy" ? b.flow[key] - a.flow[key] : a.flow[key] - b.flow[key]).slice(0, n);
}
function rankRows(list, key, streakKey) {
  if (!list.length) return `<div class="empty-note">해당 종목이 없습니다</div>`;
  return list.map((s, i) => {
    const st = s.flow[streakKey];
    return `<div class="rk" data-act="buy" data-arg="${s.code}"><div class="rank">${i + 1}</div>
      <div class="row-main"><b>${s.name}</b>${Math.abs(st) >= 2 ? `<i class="streak ${st > 0 ? "up" : "down"}">${Math.abs(st)}일 연속</i>` : ""}<span>${s.industry || s.sector} · <span data-lp="${s.code}">${money(s, s.price)}</span> <span class="${ud(s.chg)}" data-lc="${s.code}">${pc(s.chg)}</span></span></div>
      <div class="amt"><b class="num ${ud(s.flow[key])}">${won억(s.flow[key])}</b><span class="num ${ud(key === "f1" ? s.flow.f5 : s.flow.o5)}">5일 ${won억(key === "f1" ? s.flow.f5 : s.flow.o5)}</span></div></div>`;
  }).join("");
}
function invBars(f) {
  const rows = [["개인", f.personal], ["외국인", f.foreign], ["기관", f.institutional]];
  const max = Math.max(...rows.map(r => Math.abs(r[1] || 0)), 1);
  return rows.map(([l, v]) => `<div class="inv"><span>${l}</span><div class="bar"><i class="${v >= 0 ? "pos" : "neg"}" style="width:${Math.abs(v || 0) / max * 50}%"></i></div><b class="num ${ud(v)}">${won억(v)}</b></div>`).join("");
}
function viewMarket() {
  const tab = state.flowTab || "map";
  const tabs = [["map", "히트맵"], ["desk-monitor", "장중 점검"], ["index-alerts", "지수 알림"], ["tg", "시황"], ["fg", "심리"], ["cr", "신용"], ["flow", "수급"]];
  const views = { map: viewHeatmap, "desk-monitor": viewDeskMonitor, "index-alerts": () => viewIndexAlerts(), tg: viewTg, fg: viewFg, cr: viewCredit, flow: viewFlow };
  return `<div class="desk-market-tabs">${seg(tabs, tab, "flowtab", "seg-navy")}</div>${(views[tab] || viewHeatmap)()}`;
}

/* ── 신용·증시자금 (금융투자협회, 클라우드가 하루 2번 live/credit.json 갱신) ── */
const CR_URL = "https://raw.githubusercontent.com/kolapaduk-sketch/sh-stock/live/credit.json";
let CR = null, crTry = 0, crErr = false;
const crOn = () => state.view === "flow" && state.flowTab === "cr";
async function crLoad(force) {
  if (document.hidden || (!force && Date.now() - crTry < 600000)) return;
  crTry = Date.now();
  try {
    const d = await (await fetch(CR_URL + "?t=" + Math.floor(Date.now() / 600000), { cache: "no-store" })).json();
    crErr = false;
    if (CR && CR.fetched === d.fetched) return;
    CR = d;
  } catch { crErr = !CR; }
  if (crOn()) render();
}
setInterval(() => { if (crOn()) crLoad(); }, 60000);
const CR_C = ["#2F6FDB", "#E0661A"];   // 코스피 · 코스닥 (색약 검사 통과)
const 조 = v => v == null ? "-" : (v / 1e6).toFixed(2) + "조";
const 억 = v => v == null ? "-" : Math.round(v / 100).toLocaleString("ko-KR") + "억";
const crCol = k => CR.cols.indexOf(k);
function crChg(k, n) {
  const r = CR.rows, i = crCol(k), a = r[r.length - 1][i], b = r.length > n ? r[r.length - 1 - n][i] : null;
  return a != null && b ? (a / b - 1) * 100 : null;
}
// 신용·대주 잔고 증가 = 파랑(하락 압력), 감소 = 빨강(상승 여건). 예탁금은 반대(늘면 매수 대기 자금 증가)
const crCls = v => v == null || Math.abs(v) < 0.005 ? "flat" : v > 0 ? "down" : "up";
function viewCredit() {
  if (!CR) {
    crLoad(true);
    return `<div class="sec-title">신용·증시자금</div><div class="empty"><b>${crErr ? "자료를 불러오지 못했습니다" : "불러오는 중…"}</b><p>${crErr ? "인터넷 연결을 확인한 뒤 새로고침 버튼을 눌러 주세요." : ""}</p></div>`;
  }
  const L = CR.rows[CR.rows.length - 1], g = k => L[crCol(k)];
  const lev = g("credit") / g("deposit") * 100;
  const levs = CR.rows.map(r => r[crCol("credit")] / r[crCol("deposit")] * 100), levRank = Math.round(100 * levs.filter(v => v < lev).length / levs.length);
  const tile = (t, v, k) => `<div><span>${t}</span><b class="num">${v}</b>${k ? `<small class="num ${crCls(crChg(k, 1))}">${crChg(k, 1) == null ? "" : `전일 ${pc(crChg(k, 1), 2)}`}</small>` : ""}</div>`;
  const rows = [["신용융자 합계", "credit"], ["  코스피", "creditKospi"], ["  코스닥", "creditKosdaq"], ["신용대주", "short"], ["투자자예탁금", "deposit"]];
  return `<div class="sec-title">신용·증시자금</div>
  <div class="sec-sub">금융투자협회 · ${L[0]} 기준(다음 영업일 공개) · 매일 자동 갱신</div>
  <div class="card cr-read">
    <b>읽는 법</b> 신용융자는 개인이 증권사 돈을 빌려 산 주식입니다. <span class="down">늘면</span> 빚투 과열·주가 하락 시 반대매매 매물 위험, <span class="up">줄면</span> 매물 부담이 줄어듭니다. 예탁금은 주식을 사려고 맡겨 둔 대기 자금입니다. 일반적인 해석이며 확정 신호가 아닙니다.
  </div>
  <div class="cr-tiles">
    ${tile("신용융자 잔고", 조(g("credit")), "credit")}
    ${tile("투자자예탁금", 조(g("deposit")), "deposit")}
    <div><span>신용 ÷ 예탁금</span><b class="num">${lev.toFixed(1)}%</b><small>최근 1년 중 ${levRank}% 위치</small></div>
    <div><span>반대매매</span><b class="num">${억(g("forced"))}</b><small>미수금 대비 ${g("forcedPct")}%</small></div>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">잔고 변화율</div><div class="card-s">파랑 = 하락 쪽 · 빨강 = 상승 쪽 신호</div></div>
    <table class="cr-tbl"><tr><th></th><th>잔고</th><th>1일</th><th>5일</th><th>20일</th><th>60일</th></tr>
    ${rows.map(([t, k]) => `<tr><td>${t.trim() === t ? t : `<span class="sub">${t.trim()}</span>`}</td><td class="num">${k === "short" ? 억(g(k)) : 조(g(k))}</td>${[1, 5, 20, 60].map(n => { const v = crChg(k, n); return `<td class="num ${crCls(k === "deposit" && v != null ? -v : v)}">${v == null ? "-" : pc(v, 1)}</td>`; }).join("")}</tr>`).join("")}
    </table>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">신용융자 잔고 추이</div><div class="card-s">최근 1년 · 조원</div></div>
    <div class="cr-leg"><span><i style="background:${CR_C[0]}"></i>코스피</span><span><i style="background:${CR_C[1]}"></i>코스닥</span></div>
    <div class="fg-chart" id="cr-line"></div>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">반대매매 금액</div><div class="card-s">최근 60영업일 · 억원</div></div>
    <div class="fg-chart" id="cr-bar"></div>
    <p class="note">증권사가 담보 부족·미수금 미납 계좌의 주식을 강제로 파는 금액입니다. 급증하면 투매 신호로 봅니다.</p>
  </div>
  <div class="card cr-soon">
    <div class="card-t">종목별 대차·공매도 잔고</div>
    <p>준비 중 — 공공데이터포털 '금융위원회_주식대차거래정보' 인증키를 받으면 종목별 대차잔고 증가·감소 순위를 추가합니다. (공매도 종목별 잔고는 한국거래소 로그인이 필요해 제외)</p>
  </div>
  <p class="note" style="padding:0 4px">출처: 금융투자협회 종합통계(freesis.kofia.or.kr). 신용융자는 유가증권·코스닥 시장 전체 합계이며 종목별 수치가 아닙니다.</p>
  ${disclaimer}`;
}
// 공통 선 그래프: series [{name,color,i}] 는 CR.rows 의 열 번호, 마우스·터치로 날짜별 값
function drawCredit() {
  if (!CR) return;
  const rows = CR.rows;
  // 1) 신용융자 코스피·코스닥 선
  (() => {
    const box = document.getElementById("cr-line"); if (!box) return;
    const ser = [{ name: "코스피", c: CR_C[0], i: crCol("creditKospi") }, { name: "코스닥", c: CR_C[1], i: crCol("creditKosdaq") }];
    const W = box.clientWidth, H = 190, L = 34, R = 8, T = 10, B = 22;
    const all = rows.flatMap(r => ser.map(s => r[s.i] / 1e6)), mx = Math.ceil(Math.max(...all) / 5) * 5 || 5;
    const x = i => L + (W - L - R) * i / (rows.length - 1), y = v => T + (H - T - B) * (1 - v / mx);
    const ticks = [0, mx / 2, mx].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 5}" y="${y(v) + 3.5}" text-anchor="end">${v}조</text>`).join("");
    const months = [];
    rows.forEach((r, i) => { if (i && r[0].slice(5, 7) !== rows[i - 1][0].slice(5, 7) && +r[0].slice(5, 7) % 3 === 1) months.push(`<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${r[0].slice(2, 4)}.${r[0].slice(5, 7)}</text>`); });
    const paths = ser.map(s => `<path d="${rows.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(r[s.i] / 1e6).toFixed(1)}`).join("")}" fill="none" stroke="${s.c}" stroke-width="2" stroke-linejoin="round"/>`).join("");
    box.innerHTML = `<svg width="${W}" height="${H}" class="fg-svg">${ticks}${months.join("")}${paths}
      <g id="cr-hov" style="display:none"><line y1="${T}" y2="${H - B}" stroke="var(--t3)" stroke-dasharray="3 3"/>${ser.map(s => `<circle r="4" fill="${s.c}" stroke="var(--card)" stroke-width="2"/>`).join("")}</g>
      <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" class="hit"/></svg><div class="fg-tip"></div>`;
    hover(box, rows.length, i => {
      const g = box.querySelector("#cr-hov"); g.style.display = "";
      g.querySelectorAll("line").forEach(l => { l.setAttribute("x1", x(i)); l.setAttribute("x2", x(i)); });
      g.querySelectorAll("circle").forEach((c, k) => { c.setAttribute("cx", x(i)); c.setAttribute("cy", y(rows[i][ser[k].i] / 1e6)); });
      return [x(i), `${rows[i][0]}<br>${ser.map(s => `${s.name} <b>${조(rows[i][s.i])}</b>`).join("<br>")}`];
    }, () => { box.querySelector("#cr-hov").style.display = "none"; }, W);
  })();
  // 2) 반대매매 막대 (최근 60영업일)
  (() => {
    const box = document.getElementById("cr-bar"); if (!box) return;
    const rs = rows.slice(-60), fi = crCol("forced"), pi = crCol("forcedPct");
    const W = box.clientWidth, H = 150, L = 34, R = 8, T = 10, B = 22, mx = Math.max(...rs.map(r => r[fi] / 100), 1);
    const bw = (W - L - R) / rs.length, y = v => T + (H - T - B) * (1 - v / mx);
    const nice = Math.ceil(mx / 50) * 50;
    const ticks = [0, Math.round(nice / 2), nice].filter(v => v <= mx * 1.05 || v === 0).map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 5}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`).join("");
    const bars = rs.map((r, i) => { const v = r[fi] / 100, h = Math.max(y(0) - y(v), 1); return `<rect x="${(L + i * bw + 1).toFixed(1)}" y="${(y(0) - h).toFixed(1)}" width="${Math.max(bw - 2, 1).toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(2, bw / 4)}" fill="var(--navy)" class="b"/>`; }).join("");
    const lab = [0, Math.floor(rs.length / 2), rs.length - 1].map(i => `<text x="${L + (i + 0.5) * bw}" y="${H - 6}" text-anchor="middle">${rs[i][0].slice(5).replace("-", "/")}</text>`).join("");
    box.innerHTML = `<svg width="${W}" height="${H}" class="fg-svg">${ticks}${bars}${lab}<rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" class="hit"/></svg><div class="fg-tip"></div>`;
    const bs = box.querySelectorAll(".b");
    hover(box, rs.length, i => {
      bs.forEach((b, k) => b.setAttribute("opacity", k === i ? 1 : .45));
      return [L + (i + 0.5) * bw, `${rs[i][0]}<br>반대매매 <b>${억(rs[i][fi])}</b><br>미수금 대비 ${rs[i][pi]}%`];
    }, () => bs.forEach(b => b.removeAttribute("opacity")), W, true);
  })();
}
// 차트 공통 hover: 포인터 위치 → 인덱스 → (x, 툴팁 html)
function hover(box, n, on, off, W, bars) {
  const hit = box.querySelector(".hit"), tip = box.querySelector(".fg-tip");
  const move = e => {
    const r = hit.getBoundingClientRect(), cx = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    const i = Math.max(0, Math.min(n - 1, bars ? Math.floor(cx / r.width * n) : Math.round(cx / r.width * (n - 1))));
    const [px, html] = on(i);
    tip.style.display = "block"; tip.innerHTML = html; tip.style.left = Math.min(Math.max(px - 60, 0), W - 124) + "px";
  };
  const out = () => { tip.style.display = "none"; off(); };
  hit.addEventListener("mousemove", move); hit.addEventListener("touchmove", move, { passive: true }); hit.addEventListener("touchstart", move, { passive: true });
  hit.addEventListener("mouseleave", out); hit.addEventListener("touchend", out);
}

/* ── 공포·탐욕 지수 (클라우드가 하루 2번 live/fg.json 갱신) ── */
const FG_URL = "https://raw.githubusercontent.com/kolapaduk-sketch/sh-stock/live/fg.json";
let FG = null, fgTry = 0, fgErr = false;
const fgOn = () => state.view === "flow" && state.flowTab === "fg";
async function fgLoad(force) {
  if (document.hidden || (!force && Date.now() - fgTry < 600000)) return;
  fgTry = Date.now();
  try {
    const d = await (await fetch(FG_URL + "?t=" + Math.floor(Date.now() / 600000), { cache: "no-store" })).json();
    fgErr = false;
    if (FG && FG.fetched === d.fetched) return;
    FG = d;
  } catch { fgErr = !FG; }
  if (fgOn()) render();
}
setInterval(() => { if (fgOn()) fgLoad(); }, 60000);
const fgColor = v => v == null ? hmColor(null) : hmColor((v - 50) / 50 * HM_RANGE);   // 공포 파랑 · 중립 회색 · 탐욕 빨강
const fgRate = v => v == null ? "-" : v < 25 ? "극단적 공포" : v < 45 ? "공포" : v <= 55 ? "중립" : v <= 75 ? "탐욕" : "극단적 탐욕";
const fgN = v => v == null ? "-" : Math.round(v);
function viewFg() {
  if (!FG) {
    fgLoad(true);
    return `<div class="sec-title">공포·탐욕 지수</div><div class="empty"><b>${fgErr ? "지수를 불러오지 못했습니다" : "불러오는 중…"}</b><p>${fgErr ? "인터넷 연결을 확인한 뒤 새로고침 버튼을 눌러 주세요." : ""}</p></div>`;
  }
  const reg = state.fgReg || "kr", X = FG[reg];
  const head = `<div class="sec-title">공포·탐욕 지수</div>
  <div class="sec-sub">${reg === "kr" ? "한국: SH STOCK 자체 산출 · 매일 장 마감 후 갱신" : "미국: CNN Fear & Greed Index · 매일 미국장 마감 후 갱신"}</div>
  ${seg([["kr", "한국"], ["us", "미국"]], reg, "fgreg")}`;
  if (!X) return head + `<div class="empty"><b>${reg === "kr" ? "한국" : "미국"} 지수를 아직 받지 못했습니다</b></div>`;
  const ticks = [[0, ""], [25, ""], [45, ""], [55, ""], [75, ""], [100, ""]];
  return head + `
  <div class="card fg-hero">
    <div class="fg-top"><div><b class="fg-score" style="color:${fgColor(X.score)}">${fgN(X.score)}</b><span class="fg-rate">${X.rating || fgRate(X.score)}</span></div><span class="card-s">${X.asof} 기준</span></div>
    <div class="fg-scale"><i style="background:linear-gradient(90deg,${fgColor(0)},${fgColor(50)},${fgColor(100)})"></i><em style="left:${X.score}%"></em></div>
    <div class="fg-lab"><span>극단적 공포</span><span>공포</span><span>중립</span><span>탐욕</span><span>극단적 탐욕</span></div>
    <div class="fg-prev">${Object.entries(X.prev || {}).map(([k, v]) => `<div><span>${k}</span><b class="num">${fgN(v)}</b><small>${fgRate(v)}</small></div>`).join("")}</div>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">최근 1년 추이</div><div class="card-s">25 미만 극단적 공포 · 75 초과 극단적 탐욕</div></div>
    <div class="fg-chart" id="fg-chart"></div>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">구성 지표</div><div class="card-s">각 0~100점${reg === "kr" ? " · 평균이 지수" : ""}</div></div>
    ${X.components.map(c => `<div class="fg-comp">
      <div class="fg-ch"><b>${esc(c.name)}</b><span class="num">${fgN(c.score)} · ${c.rating || fgRate(c.score)}</span></div>
      <div class="fg-bar"><i style="width:${c.score ?? 0}%;background:${fgColor(c.score)}"></i></div>
      ${c.desc ? `<small>${esc(c.desc)}${c.value != null && c.key !== "breadth" ? ` · 현재 ${c.value > 0 && c.key !== "vol" ? "+" : ""}${c.value}${c.unit}` : ""}</small>` : ""}
    </div>`).join("")}
  </div>
  <p class="note" style="padding:0 4px">${reg === "kr"
    ? "한국 지수는 공식 지수가 아니라 SH STOCK이 공개 데이터(네이버 지수·Yahoo 환율·분석 대상 종목 종가)로 계산한 참고 지표입니다. 각 지표를 최근 1년 중 위치(백분위)로 0~100점으로 바꿔 평균했으며, 과거 수익률로 검증한 적은 없습니다."
    : "미국 지수는 CNN Business의 Fear & Greed Index를 그대로 옮긴 것입니다(출처 CNN). 7개 지표의 평균입니다."} 시장 심리를 보여줄 뿐 매수·매도 시점을 알려주지 않습니다.</p>
  ${disclaimer}`;
}
// 1년 추이 선 그래프 (구간 배경 + 마우스·터치로 날짜별 값 확인)
function drawFg() {
  const box = document.getElementById("fg-chart"), X = FG && FG[state.fgReg || "kr"];
  if (!box || !X) return;
  const pts = X.hist.filter(h => h[1] != null), W = box.clientWidth, H = 190, L = 26, R = 8, T = 8, B = 22;
  if (pts.length < 2) { box.innerHTML = `<div class="empty-note">추이 데이터가 없습니다</div>`; return; }
  const x = i => L + (W - L - R) * i / (pts.length - 1), y = v => T + (H - T - B) * (1 - v / 100);
  const band = [[0, 25], [25, 45], [45, 55], [55, 75], [75, 100]].map(([a, b]) => `<rect x="${L}" y="${y(b)}" width="${W - L - R}" height="${y(a) - y(b)}" fill="${fgColor((a + b) / 2)}" opacity=".1"/>`).join("");
  const grid = [0, 25, 50, 75, 100].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 5}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`).join("");
  const months = [];
  pts.forEach((p, i) => { if (i && p[0].slice(5, 7) !== pts[i - 1][0].slice(5, 7) && +p[0].slice(5, 7) % 3 === 1) months.push(`<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${p[0].slice(2, 4)}.${p[0].slice(5, 7)}</text>`); });
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  const last = pts[pts.length - 1];
  box.innerHTML = `<svg width="${W}" height="${H}" class="fg-svg">${band}${grid}${months.join("")}
    <path d="${line}" fill="none" stroke="var(--navy)" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="${x(pts.length - 1)}" cy="${y(last[1])}" r="4" fill="${fgColor(last[1])}" stroke="var(--card)" stroke-width="2"/>
    <g id="fg-hov" style="display:none"><line y1="${T}" y2="${H - B}" stroke="var(--t3)" stroke-dasharray="3 3"/><circle r="4" stroke="var(--card)" stroke-width="2"/></g>
    <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" id="fg-hit"/></svg><div class="fg-tip" id="fg-tip"></div>`;
  const hit = $("#fg-hit"), hov = $("#fg-hov"), tip = $("#fg-tip");
  const move = e => {
    const r = hit.getBoundingClientRect(), cx = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(cx / r.width * (pts.length - 1)))), p = pts[i];
    hov.style.display = ""; hov.querySelector("line").setAttribute("x1", x(i)); hov.querySelector("line").setAttribute("x2", x(i));
    const c = hov.querySelector("circle"); c.setAttribute("cx", x(i)); c.setAttribute("cy", y(p[1])); c.setAttribute("fill", fgColor(p[1]));
    tip.style.display = "block"; tip.innerHTML = `${p[0]}<br><b>${fgN(p[1])}</b> ${fgRate(p[1])}`;
    tip.style.left = Math.min(Math.max(x(i) - 50, 0), W - 104) + "px";
  };
  const out = () => { hov.style.display = "none"; tip.style.display = "none"; };
  hit.addEventListener("mousemove", move); hit.addEventListener("touchmove", move, { passive: true }); hit.addEventListener("touchstart", move, { passive: true });
  hit.addEventListener("mouseleave", out); hit.addEventListener("touchend", out);
}

/* ── 텔레그램 시황 모아보기 (클라우드가 06~24시 10분마다 live/brief.json 갱신) ── */
const TG_URL = "https://raw.githubusercontent.com/kolapaduk-sketch/sh-stock/live/brief.json";
let TG = null, tgTry = 0, tgErr = false;
const tgOn = () => state.view === "flow" && state.flowTab === "tg";
async function tgLoad(force) {
  if (document.hidden || (!force && Date.now() - tgTry < 110000)) return;
  tgTry = Date.now();
  try {
    const d = await (await fetch(TG_URL + "?t=" + Math.floor(Date.now() / 60000), { cache: "no-store" })).json();
    tgErr = false;
    if (TG && TG.updated === d.updated) return;
    TG = d;
  } catch { tgErr = !TG; }
  if (tgOn()) render();
}
setInterval(() => { if (tgOn()) tgLoad(); }, 30000);
const tgName = ch => ((TG && TG.channels.find(c => c.ch === ch)) || {}).name || ch;
const tgTitle = ch => (TG && TG.titles[ch]) || ch;
const tgWhen = t => { const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); return t.startsWith(today) ? t.slice(11) : t.slice(5).replace("-", "/"); };
// 본문: 글자 이스케이프 후 주소만 링크로
const tgText = t => esc(t).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.length > 48 ? u.slice(0, 45) + "…" : u}</a>`);
function viewTg() {
  if (!TG) {
    tgLoad(true);
    return `<div class="sec-title">텔레그램 시황</div><div class="empty"><b>${tgErr ? "시황을 불러오지 못했습니다" : "시황 불러오는 중…"}</b><p>${tgErr ? "인터넷 연결을 확인한 뒤 새로고침 버튼을 눌러 주세요." : ""}</p></div>`;
  }
  const ch = state.tgCh || "all", q = (state.tgQ || "").trim().toLowerCase();
  let list = TG.posts.filter(p => (ch === "all" || p.ch === ch) && (!q || p.text.toLowerCase().includes(q)));
  const more = list.length > (state.tgN || 30);
  list = list.slice(0, state.tgN || 30);
  return `<div class="sec-title">텔레그램 시황</div>
  <div class="sec-sub">미래에셋증권 리서치 공개 채널 · ${TG.updated.slice(5)} 갱신 · 06~24시 10분마다 자동</div>
  <div class="tg-chs">${[["all", "전체"]].concat(TG.channels.map(c => [c.ch, c.name])).map(([v, l]) => `<button class="chip ${ch === v ? "on" : ""}" data-act="tgch" data-arg="${v}">${esc(l)}</button>`).join("")}</div>
  <input class="tg-q" id="tg-q" type="search" placeholder="글 검색 (예: 반도체, FOMC)" value="${esc(state.tgQ || "")}">
  ${list.length ? list.map(tgCard).join("") : `<div class="empty"><b>해당하는 글이 없습니다</b></div>`}
  ${more ? `<button class="btn-pri" data-act="tgmore">이전 글 더 보기</button>` : ""}
  <p class="note" style="padding:0 4px">공개 텔레그램 채널(t.me/s) 글을 그대로 모은 것이며 SH STOCK이 작성·검토한 내용이 아닙니다. 사진·첨부 자료는 '원문'에서 확인하세요. 공유 시 출처를 함께 남겨 주세요.</p>`;
}
function tgCard(p) {
  const key = p.ch + "/" + p.id, open = state.tgOpen && state.tgOpen[key], long = p.text.length > 420 || p.text.split("\n").length > 12;
  return `<div class="card tg-post">
    <div class="tg-h"><em>${esc(tgName(p.ch))}</em><span>${tgWhen(p.t)}</span>${p.photo ? `<span class="tg-ph">사진</span>` : ""}</div>
    <div class="tg-body ${long && !open ? "clip" : ""}">${tgText(p.text) || `<i style="color:var(--t3)">(사진·파일만 있는 글)</i>`}</div>
    ${long ? `<button class="tg-more" data-act="tgopen" data-arg="${key}">${open ? "접기" : "더 보기"}</button>` : ""}
    ${(p.links || []).map(u => `<a class="tg-link" href="${esc(u)}" target="_blank" rel="noopener">🔗 ${esc(u.replace(/^https?:\/\//, "").slice(0, 60))}</a>`).join("")}
    <div class="tg-act"><a href="https://t.me/${p.ch}/${p.id}" target="_blank" rel="noopener">원문</a><button data-act="tgshare" data-arg="${key}">공유 (카톡)</button><button data-act="tgcopy" data-arg="${key}">복사</button></div>
  </div>`;
}
const tgPost = key => TG.posts.find(p => p.ch + "/" + p.id === key);
const tgShareText = p => `${tgTitle(p.ch).startsWith("[") ? tgTitle(p.ch) : `[${tgTitle(p.ch)}]`} ${p.t}\n\n${p.text}${(p.links || []).length ? "\n\n" + p.links.join("\n") : ""}\n\n원문: https://t.me/${p.ch}/${p.id}`;
async function tgShare(key) {
  const p = tgPost(key); if (!p) return;
  const text = tgShareText(p);
  if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === "AbortError") return; } }
  copyText(text, "복사했습니다 · 카톡 대화방에 붙여넣기 하세요");
}
function viewFlow() {
  const mk = state.flowMkt || "KOSPI";
  const F = typeof FLOWS !== "undefined" ? FLOWS[mk] : null;
  const both = STOCKS.filter(s => s.market === "KR" && s.exch === mk && s.flow && s.flow.f1 > 0 && s.flow.o1 > 0)
    .sort((a, b) => (b.flow.f1 + b.flow.o1) - (a.flow.f1 + a.flow.o1)).slice(0, 10);
  const hist = typeof FLOW_HISTORY !== "undefined" ? Object.entries(FLOW_HISTORY).filter(([, v]) => v[mk]).slice(-10).reverse() : [];
  const nK = STOCKS.filter(s => s.market === "KR" && s.exch === mk && s.flow).length;
  const fs = state.fSide || "buy", os = state.oSide || "buy";
  return `<div class="sec-title">오늘의 수급</div>
  <div class="sec-sub">${F ? flowDate(F.date) : "-"} 기준 · 금액 단위 억원 · 장중에는 잠정치${LIVE ? " · 실시간 갱신 중" : ""}</div>
  ${seg([["KOSPI", "코스피"], ["KOSDAQ", "코스닥"]], mk, "flowmkt")}
  <div class="card" style="margin-top:12px">
    <div class="card-h"><div class="card-t">투자자별 순매수</div><div class="card-s">${mk === "KOSPI" ? "코스피" : "코스닥"} 시장 전체</div></div>
    <div data-flowbox="${mk}">${F ? invBars(F) : `<div class="empty-note">수급 데이터가 없습니다</div>`}</div>
    ${F ? `<div class="mini-grid">
      <div><span>프로그램 매매</span><b class="num">차익 <em class="${ud(F.program.arb)}" style="font-style:normal">${won억(F.program.arb)}</em><br>비차익 <em class="${ud(F.program.nonarb)}" style="font-style:normal">${won억(F.program.nonarb)}</em><br>합계 <em class="${ud(F.program.total)}" style="font-style:normal">${won억(F.program.total)}</em></b></div>
      <div><span>상승 · 하락 종목</span><b class="num"><em class="up" style="font-style:normal">상승 ${F.updown.up}</em>${F.updown.upper ? ` (상한 ${F.updown.upper})` : ""}<br>보합 ${F.updown.steady}<br><em class="down" style="font-style:normal">하락 ${F.updown.down}</em>${F.updown.lower ? ` (하한 ${F.updown.lower})` : ""}</b></div>
    </div>` : ""}
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">외국인 ${fs === "buy" ? "순매수" : "순매도"} 상위</div><div class="card-s">당일 금액순</div></div>
    ${seg([["buy", "순매수"], ["sell", "순매도"]], fs, "fside")}
    <div style="margin-top:6px">${rankRows(flowRank(mk, "f1", fs), "f1", "fstreak")}</div>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">기관 ${os === "buy" ? "순매수" : "순매도"} 상위</div><div class="card-s">당일 금액순</div></div>
    ${seg([["buy", "순매수"], ["sell", "순매도"]], os, "oside")}
    <div style="margin-top:6px">${rankRows(flowRank(mk, "o1", os), "o1", "ostreak")}</div>
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">외국인·기관 동반 순매수</div><div class="card-s">쌍끌이 · 합계순</div></div>
    ${both.length ? both.map((s, i) => `<div class="rk" data-act="buy" data-arg="${s.code}"><div class="rank">${i + 1}</div>
      <div class="row-main"><b>${s.name}</b><span>외국인 ${won억(s.flow.f1)} · 기관 ${won억(s.flow.o1)}</span></div>
      <div class="amt"><b class="num up">${won억(s.flow.f1 + s.flow.o1)}</b><span class="num ${ud(s.chg)}" data-lc="${s.code}">${pc(s.chg)}</span></div></div>`).join("") : `<div class="empty-note">해당 종목이 없습니다</div>`}
  </div>
  <div class="card">
    <div class="card-h"><div class="card-t">최근 시장 수급 추이</div><div class="card-s">${hist.length ? `기록 ${Object.keys(FLOW_HISTORY).length}일` : ""}</div></div>
    ${hist.length ? `<div class="fh head"><span>날짜</span><span>개인</span><span>외국인</span><span>기관</span></div>` + hist.map(([d, v]) => `<div class="fh"><span>${d.slice(4, 6)}/${d.slice(6, 8)}</span><b class="num ${ud(v[mk].personal)}">${won억(v[mk].personal)}</b><b class="num ${ud(v[mk].foreign)}">${won억(v[mk].foreign)}</b><b class="num ${ud(v[mk].institutional)}">${won억(v[mk].institutional)}</b></div>`).join("")
      : `<div class="empty-note">매일 자동 갱신 때마다 기록이 쌓입니다</div>`}
  </div>
  <p class="note" style="padding:0 4px">시장 전체 수급·프로그램 매매·상승/하락 수는 네이버 증권(거래소 집계) 값입니다. 순위는 SH STOCK 분석 대상 ${mk === "KOSPI" ? "코스피" : "코스닥"} ${nK}종목(시가총액 1,000억 원 이상) 안에서 계산했고, 종목별 금액은 순매수 수량 × 당일 종가 근사치입니다.</p>
  ${disclaimer}`;
}

/* ── router / render ── */
const VIEWS = { home: viewHome, buy: viewBuy, sell: viewSell, flow: viewMarket, screen: viewScreener, my: viewMy };
function render() {
  $("#v-" + state.view).innerHTML = VIEWS[state.view]();
  for (const id of Object.keys(PICKERS)) bindSearch(id, PICKERS[id]);
  if (state.view === "screen") renderScreenerResults();
  if (fgOn()) drawFg();
  if (crOn()) drawCredit();
  if (hmOn()) { drawHeatmap(); hmW = ($("#hm") || {}).clientWidth || 0; hmReg() === "US" ? usRemote() : hmRemote(); }
  ensureDetails();
  if (state.view === "my" && state.myTab === "desk") void ensureDeskToday();
  if (LIVE) { applyLive(); clearTimeout(window._liveSoon); window._liveSoon = setTimeout(liveTick, 300); }
  if (PUBLIC_LIVE) { applyLive(); publicSubscribe(); }
  const tray = $("#tray");
  tray.innerHTML = state.cmp.length && state.view !== "my" ? `<button data-act="myt" data-arg="cmp">${ic("cmp", 16)} 비교함 ${state.cmp.length}/4 · 비교하기 ›</button>` : "";
}
function go(v) {
  if (window.location.hash === "#index-alerts" && (v !== "flow" || state.flowTab !== "index-alerts")) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  state.view = v;
  document.querySelectorAll(".view").forEach(e => e.classList.toggle("on", e.id === "v-" + v));
  document.querySelectorAll("#nav button").forEach(b => b.classList.toggle("on", b.dataset.arg === v));
  render(); window.scrollTo(0, 0);
}

const ACTIONS = {
  go: a => go(a),
  buy: a => { state.buy = a; go("buy"); },
  sell: a => { state.sell = a; go("sell"); },
  star: a => {
    state.watch.has(a) ? state.watch.delete(a) : state.watch.add(a);
    store.set("watch", [...state.watch]);
    toast(state.watch.has(a) ? `${byCode[a].name} 관심종목 추가` : `${byCode[a].name} 관심종목 해제`);
    render();
  },
  period: a => { state.period = a; render(); },
  mode: a => { state.mode = a; render(); },
  homemkt: a => { state.homeMkt = a; render(); },
  flowmkt: a => { state.flowMkt = a; render(); },
  flowtab: a => {
    state.flowTab = a;
    if (window.location.hash === "#index-alerts" && a !== "index-alerts") go("flow");
    else render();
  },
  hmmkt: a => { state.hmMkt = a; render(); },
  hmreg: a => { state.hmReg = a; render(); },
  fgreg: a => { state.fgReg = a; render(); },
  hmsess: a => { state.hmSess = a; render(); },
  fside: a => { state.fSide = a; render(); },
  oside: a => { state.oSide = a; render(); },
  briefmkt: a => { state.briefMkt = a; render(); },
  altmkt: a => { state.altMkt = a; render(); },
  scrmkt: a => { state.scr.market = a; render(); },
  preset: a => { state.scr = a === "reset" ? { ...SCR_DEFAULT } : { ...SCR_DEFAULT, market: state.scr.market, ...PRESETS[+a][1] }; render(); },
  pick: (a, el) => PICKERS[el.dataset.target](a),
  copy: a => copyText(summaryText(byCode[a]), "상담 요약을 복사했습니다"),
  print: () => window.print(),
  cmpadd: a => state.cmp.includes(a) ? (state.myTab = "cmp", go("my")) : addCompare(a),
  cmpdel: a => { state.cmp = state.cmp.filter(c => c !== a); store.set("cmp", state.cmp); render(); },
  cmpclear: () => { state.cmp = []; store.set("cmp", state.cmp); render(); },
  cmpcopy: () => copyText(compareText(), "비교 요약을 복사했습니다"),
  deskfilter: a => { deskTodayFilter(a); render(); },
  desktoggle: a => { deskTodayToggle(a); render(); },
  "desk-scenario": (a, el) => { if (deskScenarioClick(a, el)) render(); },
  "desk-monitor": a => { deskMonitorFilter(a); render(); },
  "index-alert": a => { void indexAlertAction(a); },
  "desk-consult": a => { state.deskConsultCode = state.deskConsultCode === a ? null : a; render(); },
  "desk-consult-copy": a => { if (byCode[a]) copyText(deskConsultText(byCode[a]), "상담 카드 내용을 복사했습니다"); },
  myt: a => { state.myTab = a; state.view === "my" ? render() : go("my"); },
  calscope: a => { state.calScope = a; render(); },
  perfmkt: a => { state.perfMkt = a; render(); },
  perfbase: a => { state.perfBase = a; render(); },
  refresh: () => refreshAll(),
  tgch: a => { state.tgCh = a; state.tgN = 30; render(); },
  tgmore: () => { state.tgN = (state.tgN || 30) + 30; render(); },
  tgopen: a => { state.tgOpen = state.tgOpen || {}; state.tgOpen[a] = !state.tgOpen[a]; render(); },
  tgshare: a => tgShare(a),
  tgcopy: a => { const p = tgPost(a); if (p) copyText(tgShareText(p), "복사했습니다"); },
  sheetclose: () => $("#sheet").classList.remove("on"),
};
document.addEventListener("click", e => {
  const el = e.target.closest("[data-act]");
  if (!el || !ACTIONS[el.dataset.act]) return;
  e.stopPropagation();
  ACTIONS[el.dataset.act](el.dataset.arg, el);
});
document.addEventListener("change", e => {
  const t = e.target;
  if (deskScenarioChange(t)) return;
  if (t.dataset.perfbase !== undefined) { state.perfBase = t.value; render(); return; }
  if (t.dataset.scr) { state.scr[t.dataset.scr] = t.value; renderScreenerResults(); }
});
document.addEventListener("input", e => {
  const t = e.target;
  if (t.dataset.scr && t.type === "number") { state.scr[t.dataset.scr] = t.value; renderScreenerResults(); }
  if (t.id === "tg-q") { state.tgQ = t.value; state.tgN = 30; clearTimeout(window._tgq); window._tgq = setTimeout(() => { render(); const i = $("#tg-q"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 300); }
});

// 데이터 신선도: 마지막 수집 후 36시간 이상이면 경고
(() => {
  const age = (Date.now() - new Date(DATA_ASOF.replace(" ", "T"))) / 36e5;
  $("#asof").innerHTML = `${DATA_ASOF.slice(5)} 기준${age > 36 ? ` <b class="stale">· ${Math.floor(age / 24)}일 전 데이터</b>` : ""}`;
})();
renderTicker();
function openIndexAlertLink() {
  if (window.location.hash === "#index-alerts") {
    state.flowTab = "index-alerts";
    go("flow");
  }
}
window.addEventListener("hashchange", openIndexAlertLink);
if (window.location.hash === "#index-alerts") openIndexAlertLink();
else render();
loadPerfSnaps();
liveInit();
