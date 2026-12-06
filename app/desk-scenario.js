/* ── 모의 보유종목 영향도 ── */
const DESK_SCENARIO_LIMIT = 12;
let deskScenarioDraft;

function deskScenarioUnits(value, min, max) {
  const raw = String(value ?? "").trim();
  if (!/^[+-]?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(raw)) return null;
  const number = Number(raw);
  return Number.isFinite(number) && number >= min && number <= max
    ? Math.round(number * 100) : null;
}

function deskScenarioStock(catalog, code) {
  return typeof code === "string" && Object.hasOwn(catalog, code) ? catalog[code] : null;
}

function deskScenarioState() {
  if (deskScenarioDraft) return deskScenarioDraft;
  const saved = store.get("desk_scenario", {}) || {};
  const rows = Array.isArray(saved.positions) ? saved.positions : [];
  const added = new Set();
  const positions = [];
  for (const row of rows) {
    if (!row || !deskScenarioStock(byCode, row.code) || added.has(row.code)) continue;
    const weight = typeof row.weight === "string" || typeof row.weight === "number" ? String(row.weight) : "0";
    added.add(row.code);
    positions.push({ code: row.code, weight });
    if (positions.length === DESK_SCENARIO_LIMIT) break;
  }
  deskScenarioDraft = {
    positions,
    target: added.has(saved.target) ? saved.target : positions[0]?.code || "",
    stockShock: typeof saved.stockShock === "string" ? saved.stockShock : "-5",
    fxShock: typeof saved.fxShock === "string" ? saved.fxShock : "1",
  };
  return deskScenarioDraft;
}

function deskScenarioSave() {
  store.set("desk_scenario", deskScenarioState());
}

function calculateDeskScenario(draft, catalog) {
  if (!draft.positions.length) return { empty: true };
  const seen = new Set(), rows = [], sectors = new Map();
  let total = 0, usd = 0;
  for (const position of draft.positions) {
    const stock = deskScenarioStock(catalog, position.code);
    const weight = deskScenarioUnits(position.weight, 0, 100);
    if (!stock || seen.has(position.code)) return { error: "보유 종목은 종목당 한 번씩 담아주세요." };
    if (weight === null) return { error: "모든 비중을 0~100% 사이의 숫자로 입력해 주세요 (소수 둘째 자리까지)." };
    const isUSD = stock.cur === "USD" || (!stock.cur && stock.market === "US");
    const sector = stock.sector || "기타";
    seen.add(position.code);
    total += weight;
    if (isUSD) usd += weight;
    if (weight) sectors.set(sector, (sectors.get(sector) || 0) + weight);
    rows.push({ stock, weight: weight / 100, isUSD });
  }
  if (total > 10000) return { error: `비중 합계가 ${(total / 100).toFixed(2)}%입니다. 100% 이하로 조정해 주세요.` };
  if (!total) return { error: "영향도를 계산하려면 종목 한 개 이상에 0%보다 큰 비중을 입력해 주세요." };
  const stockShock = deskScenarioUnits(draft.stockShock, -100, 200);
  const fxShock = deskScenarioUnits(draft.fxShock, -99.99, 100);
  if (!seen.has(draft.target)) return { error: "주가 변동을 적용할 종목을 선택해 주세요." };
  if (stockShock === null || fxShock === null) {
    return { error: "변동률을 종목 −100~+200%, 환율 −99.99~+100% 범위로 입력해 주세요 (소수 둘째 자리까지)." };
  }
  let localTotal = 0, wonTotal = 0;
  for (const row of rows) {
    const local = row.stock.code === draft.target ? stockShock / 10000 : 0;
    const fx = row.isUSD ? fxShock / 10000 : 0;
    row.local = row.weight * local;
    row.won = row.weight * (local + fx + local * fx);
    localTotal += row.local;
    wonTotal += row.won;
  }
  const sectorWeights = [...sectors].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], "ko"));
  return {
    rows, total: total / 100, cash: (10000 - total) / 100, usd: usd / 100,
    sectors: sectorWeights.map(([name, value]) => [name, value / 100]), localTotal, wonTotal,
  };
}

function deskScenarioResults() {
  const result = calculateDeskScenario(deskScenarioState(), byCode);
  if (result.empty) return '<div class="empty-note">종목을 담으면 업종 비중과 영향도를 계산합니다.</div>';
  if (result.error) return `<div class="empty-note" role="status">${esc(result.error)}</div>`;
  const change = value => pc(Number(value.toFixed(2)), 2);
  const weight = value => value.toLocaleString("ko-KR", { maximumFractionDigits: 2 }) + "%";
  const amount = Math.round(result.wonTotal * 100000);
  return `
    <div class="desk-scenario-metrics">
      <div><span>환율 제외 평가 변화</span><b class="num ${ud(result.localTotal)}">${change(result.localTotal)}</b></div>
      <div><span>원화 평가 변화</span><b class="num ${ud(result.wonTotal)}">${change(result.wonTotal)}</b><small>가상 1,000만원당 ${amount > 0 ? "+" : ""}${amount.toLocaleString("ko-KR")}원</small></div>
      <div><span>미국 달러 비중</span><b class="num">${weight(result.usd)}</b></div>
    </div>
    <p class="note">주식 ${weight(result.total)} · 원화 현금 ${weight(result.cash)} · 비중은 초기 원화 평가액 기준</p>
    <h3 class="desk-scenario-subtitle">업종 비중</h3>
    <div class="desk-scenario-sectors">
      ${result.sectors.map(([sector, value]) => `<div class="desk-scenario-sector"><span>${esc(sector)}</span><progress max="100" value="${value}" aria-label="${esc(sector)} 비중"></progress><b class="num">${weight(value)}</b></div>`).join("")}
    </div>
    <h3 class="desk-scenario-subtitle">종목별 전체 평가액 기여도 (%p)</h3>
    <div class="desk-scenario-table">
      <table><thead><tr><th scope="col">종목</th><th scope="col">환율 제외</th><th scope="col">원화 기준</th></tr></thead><tbody>
        ${result.rows.filter(row => row.weight > 0).map(row => `<tr><th scope="row">${esc(row.stock.name)}</th><td class="num ${ud(row.local)}">${change(row.local).replace("%", "")}</td><td class="num ${ud(row.won)}">${change(row.won).replace("%", "")}</td></tr>`).join("")}
      </tbody></table>
    </div>`;
}

function viewDeskScenario() {
  const draft = deskScenarioState();
  const hasExample = ["005930", "AAPL", "NVDA"].filter(code => deskScenarioStock(byCode, code)).length >= 2;
  return `<section class="desk-scenario" aria-labelledby="desk-scenario-title">
    <div class="card desk-panel">
      <div class="card-h"><div class="card-t" id="desk-scenario-title">모의 보유종목 영향도</div>${!draft.positions.length && hasExample ? '<button type="button" class="card-s link" data-act="desk-scenario" data-arg="example">예시 담기</button>' : ""}</div>
      <p class="note">가상 종목과 비중을 넣고 주가·환율 변동의 영향을 계산합니다. 100%까지 남은 비중은 원화 현금으로 봅니다.</p>
      ${draft.positions.length < DESK_SCENARIO_LIMIT ? searchBox("q-desk-scenario", "모의 종목 추가 · 종목명 또는 코드", false) : '<p class="note">종목은 최대 12개까지 담을 수 있습니다.</p>'}
      <div class="desk-scenario-positions">
        ${draft.positions.map(position => {
          const stock = byCode[position.code];
          return `<div class="desk-scenario-position">
            <div class="row-main"><b>${esc(stock.name)}</b><span>${esc(stock.code)} · ${stock.market === "US" ? "미국" : "국내"} · ${esc(stock.sector || "기타")}</span></div>
            <label class="fld"><span>비중 (%)</span><input type="number" inputmode="decimal" data-desk-weight="${esc(position.code)}" min="0" max="100" step="0.01" aria-label="${esc(stock.name)} 비중 (%)" value="${esc(position.weight)}"></label>
            <button type="button" class="chip" data-act="desk-scenario" data-arg="remove:${esc(position.code)}" aria-label="${esc(stock.name)} 삭제">삭제</button>
          </div>`;
        }).join("")}
      </div>
    </div>
    ${draft.positions.length ? `<div class="card desk-panel">
      <div class="card-h"><div class="card-t">가정 설정</div></div>
      <div class="desk-scenario-fields">
        <label class="fld"><span>주가 변동을 적용할 종목</span><select data-desk-scenario-field="target">${draft.positions.map(({ code }) => `<option value="${esc(code)}"${draft.target === code ? " selected" : ""}>${esc(byCode[code].name)}</option>`).join("")}</select></label>
        <label class="fld"><span>선택 종목 변동 (%)</span><input type="number" inputmode="decimal" min="-100" max="200" step="0.01" data-desk-scenario-field="stockShock" value="${esc(draft.stockShock)}"></label>
        <label class="fld"><span>USD/KRW 변동 (%)</span><input type="number" inputmode="decimal" min="-99.99" max="100" step="0.01" data-desk-scenario-field="fxShock" value="${esc(draft.fxShock)}"></label>
      </div>
      <p class="note">USD/KRW 상승은 원화 약세입니다. 미국 달러 종목의 원화 변화는 현지 주가와 환율 변동을 곱해 계산합니다. 다른 종목 주가와 원화 현금은 고정하며, 금액은 수수료·세금 반영 전입니다.</p>
    </div>` : ""}
    <div class="card desk-panel"><div class="card-h"><div class="card-t">모의 결과</div><span class="card-s">입력한 가정 기준</span></div>
      <div id="desk-scenario-result" class="desk-scenario-result">${deskScenarioResults()}</div>
    </div>
  </section>`;
}

function deskScenarioAdd(code) {
  const draft = deskScenarioState();
  if (!deskScenarioStock(byCode, code) || draft.positions.length >= DESK_SCENARIO_LIMIT) return false;
  if (draft.positions.some(position => position.code === code)) {
    toast("이미 담은 종목입니다");
    return false;
  }
  const used = draft.positions.reduce((sum, position) => sum + (deskScenarioUnits(position.weight, 0, 100) || 0), 0);
  const weight = Math.max(0, Math.min(2500, 10000 - used)) / 100;
  draft.positions.push({ code, weight: String(weight) });
  if (!draft.target) draft.target = code;
  deskScenarioSave();
  return true;
}

function deskScenarioClick(arg) {
  const draft = deskScenarioState();
  if (arg === "example" && !draft.positions.length) {
    const stocks = ["005930", "AAPL", "NVDA"].filter(code => deskScenarioStock(byCode, code)).slice(0, 2);
    if (stocks.length < 2) return false;
    draft.positions = stocks.map((code, index) => ({ code, weight: index === 0 ? "50" : "30" }));
    draft.target = stocks[1];
  } else if (arg?.startsWith("remove:")) {
    const code = arg.slice(7);
    if (!draft.positions.some(position => position.code === code)) return false;
    draft.positions = draft.positions.filter(position => position.code !== code);
    if (draft.target === code) draft.target = draft.positions[0]?.code || "";
  } else return false;
  deskScenarioSave();
  return true;
}

function deskScenarioChange(el) {
  const code = el.dataset.deskWeight, field = el.dataset.deskScenarioField;
  if (code === undefined && field === undefined) return false;
  const draft = deskScenarioState();
  if (code !== undefined) {
    const position = draft.positions.find(row => row.code === code);
    if (position) position.weight = el.value;
  } else if (field === "target" && draft.positions.some(row => row.code === el.value)) {
    draft.target = el.value;
  } else if (field === "stockShock" || field === "fxShock") {
    draft[field] = el.value;
  }
  deskScenarioSave();
  const result = document.getElementById("desk-scenario-result");
  if (result) result.innerHTML = deskScenarioResults();
  return true;
}
