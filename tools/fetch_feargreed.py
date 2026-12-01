"""
SH STOCK 공포·탐욕 지수 (update-data 워크플로가 하루 2번 실행 → live/fg.json)
  python tools/fetch_feargreed.py [출력파일]      → 기본: fg.json

한국: SH STOCK 자체 산출 (공식 지수 아님, 백테스트 검증 안 됨). 5개 지표를 0~100 점으로 바꿔 평균.
  1) 주가 모멘텀   : 코스피 ÷ 125일 이동평균 − 1           → 최근 1년 중 백분위 (높을수록 탐욕)
  2) 변동성        : 코스피 20일 변동성(연율)               → 최근 1년 중 백분위를 뒤집음 (낮을수록 탐욕)
  3) 시장 폭       : 분석 대상 국내 종목 중 50일 이동평균 위에 있는 비율(%) 그대로
  4) 위험 선호     : 코스닥 20일 수익률 − 코스피 20일 수익률 → 최근 1년 중 백분위
  5) 환율          : 원/달러 20일 변화율                    → 최근 1년 중 백분위를 뒤집음 (원화 강세 = 탐욕)
미국: CNN Fear & Greed Index 를 그대로 가져옴.
외부 패키지 없이 표준 라이브러리만 사용. app/detail/ (종목별 1년 종가)이 있어야 시장 폭을 계산.
"""
import json, re, sys, time, math, statistics, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"
DAYS = 250   # 화면에 보일 기간(거래일)


def get(url, headers=None):
    r = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
    for i in range(3):
        try:
            return urllib.request.urlopen(r, timeout=20).read()
        except Exception:
            if i == 2:
                raise
            time.sleep(2 * (i + 1))


def naver_index(sym, n=700):
    body = get(f"https://fchart.stock.naver.com/sise.nhn?symbol={sym}&timeframe=day&count={n}&requestType=0").decode("euc-kr", "replace")
    rows = [x.split("|") for x in re.findall(r'<item data="([^"]+)"', body)]
    return {r[0]: float(r[4]) for r in rows if r[4] not in ("", "0")}


def yahoo_daily(sym):
    r = json.loads(get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=3y&interval=1d"))["chart"]["result"][0]
    out = {}
    for t, c in zip(r["timestamp"], r["indicators"]["quote"][0]["close"]):
        if c:
            out[time.strftime("%Y%m%d", time.gmtime(t + 9 * 3600))] = c
    return out


def pct_rank(window, v):
    w = [x for x in window if x is not None]
    if len(w) < 60 or v is None:
        return None
    return round(100 * sum(1 for x in w if x < v) / len(w) + 50 * sum(1 for x in w if x == v) / len(w), 1)


def breadth_series(n_days):
    """분석 대상 국내 종목 중 50일 이동평균 위 비율 — 마지막 날 기준으로 끝을 맞춰 계산"""
    det = ROOT / "app" / "detail"
    data = (ROOT / "app" / "data.js").read_text(encoding="utf-8")
    kr = [s["code"] for s in json.loads(re.search(r"^const STOCKS = (\[.*?\]);\s*$", data, re.M).group(1)) if s.get("market") == "KR"]
    hists = []
    for c in kr:
        f = det / f"{c}.js"
        if not f.exists():
            continue
        m = re.search(r'"hist":\[([^\]]*)\]', f.read_text(encoding="utf-8"))
        if m:
            h = [float(x) for x in m.group(1).split(",") if x]
            if len(h) >= 60:
                hists.append(h)
    out = []
    for back in range(n_days - 1, -1, -1):   # back=0 이 마지막 날
        above = tot = 0
        for h in hists:
            end = len(h) - back
            if end < 50:
                continue
            ma = sum(h[end - 50:end]) / 50
            tot += 1
            above += h[end - 1] > ma
        out.append(round(100 * above / tot, 1) if tot >= 100 else None)
    return out, len(hists)


def rating(v):
    if v is None:
        return None
    return "극단적 공포" if v < 25 else "공포" if v < 45 else "중립" if v <= 55 else "탐욕" if v <= 75 else "극단적 탐욕"


def korea():
    kospi, kosdaq = naver_index("KOSPI"), naver_index("KOSDAQ")
    fx = yahoo_daily("KRW=X")
    days = sorted(set(kospi) & set(kosdaq))
    px = [kospi[d] for d in days]
    qx = [kosdaq[d] for d in days]
    # 환율은 그날(또는 직전) 값
    fxd, last = [], None
    fx_keys = sorted(fx)
    j = 0
    for d in days:
        while j < len(fx_keys) and fx_keys[j] <= d:
            last = fx[fx_keys[j]]; j += 1
        fxd.append(last)
    n = len(days)
    mom = [px[i] / (sum(px[i - 124:i + 1]) / 125) - 1 if i >= 124 else None for i in range(n)]
    vol = []
    for i in range(n):
        if i < 21:
            vol.append(None); continue
        r = [math.log(px[k] / px[k - 1]) for k in range(i - 19, i + 1)]
        vol.append(statistics.pstdev(r) * math.sqrt(252) * 100)
    risk = [(qx[i] / qx[i - 20] - px[i] / px[i - 20]) * 100 if i >= 20 else None for i in range(n)]
    fxc = [(fxd[i] / fxd[i - 20] - 1) * 100 if i >= 20 and fxd[i] and fxd[i - 20] else None for i in range(n)]
    br, nstk = breadth_series(min(DAYS, n))
    br = [None] * (n - len(br)) + br
    hist, comps = [], None
    for i in range(n - min(DAYS, n), n):
        win = lambda arr: arr[max(0, i - 251):i + 1]
        s_mom = pct_rank(win(mom), mom[i])
        s_vol = pct_rank(win(vol), vol[i]); s_vol = None if s_vol is None else round(100 - s_vol, 1)
        s_risk = pct_rank(win(risk), risk[i])
        s_fx = pct_rank(win(fxc), fxc[i]); s_fx = None if s_fx is None else round(100 - s_fx, 1)
        s_br = br[i]
        parts = [x for x in (s_mom, s_vol, s_br, s_risk, s_fx) if x is not None]
        score = round(sum(parts) / len(parts), 1) if len(parts) >= 4 else None
        d = days[i]
        hist.append([f"{d[:4]}-{d[4:6]}-{d[6:]}", score])
        comps = [
            {"key": "mom", "name": "주가 모멘텀", "score": s_mom, "value": None if mom[i] is None else round(mom[i] * 100, 2),
             "desc": "코스피가 125일 이동평균보다 몇 % 위·아래인지", "unit": "%"},
            {"key": "vol", "name": "변동성", "score": s_vol, "value": None if vol[i] is None else round(vol[i], 1),
             "desc": "코스피 20일 변동성(연율). 높을수록 공포", "unit": "%"},
            {"key": "breadth", "name": "시장 폭", "score": s_br, "value": s_br,
             "desc": f"국내 {nstk}종목 중 50일 이동평균 위에 있는 비율", "unit": "%"},
            {"key": "risk", "name": "위험 선호", "score": s_risk, "value": None if risk[i] is None else round(risk[i], 2),
             "desc": "코스닥 20일 수익률 − 코스피 20일 수익률 (중소형주 선호)", "unit": "%p"},
            {"key": "fx", "name": "환율", "score": s_fx, "value": None if fxc[i] is None else round(fxc[i], 2),
             "desc": "원/달러 20일 변화율. 원화 약세(상승)일수록 공포", "unit": "%"},
        ]
    sc = [h[1] for h in hist]
    def ago(k):
        return sc[-1 - k] if len(sc) > k else None
    return {"asof": hist[-1][0], "score": sc[-1], "rating": rating(sc[-1]),
            "prev": {"전일": ago(1), "1주 전": ago(5), "1개월 전": ago(21), "3개월 전": ago(63)},
            "components": comps, "hist": hist}


CNN_NAMES = {"market_momentum_sp500": "주가 모멘텀 (S&P500 vs 125일선)", "stock_price_strength": "주가 강도 (52주 신고가−신저가)",
             "stock_price_breadth": "시장 폭 (상승·하락 거래량)", "put_call_options": "풋/콜 옵션 비율",
             "market_volatility_vix": "변동성 (VIX)", "junk_bond_demand": "정크본드 수요",
             "safe_haven_demand": "안전자산 수요 (주식 vs 국채)"}


def usa():
    d = json.loads(get("https://production.dataviz.cnn.io/index/fearandgreed/graphdata",
                       {"Referer": "https://edition.cnn.com/", "Accept": "application/json"}))
    fg = d["fear_and_greed"]
    rate = lambda r: {"extreme fear": "극단적 공포", "fear": "공포", "neutral": "중립", "greed": "탐욕", "extreme greed": "극단적 탐욕"}.get((r or "").lower(), r)
    by_day = {time.strftime("%Y-%m-%d", time.gmtime(p["x"] / 1000)): round(p["y"], 1) for p in d["fear_and_greed_historical"]["data"]}
    hist = [[k, by_day[k]] for k in sorted(by_day)]   # 같은 날짜가 여러 번 오면 마지막 값
    comps = []
    for k, name in CNN_NAMES.items():
        c = d.get(k) or {}
        if c.get("score") is not None:
            comps.append({"key": k, "name": name, "score": round(c["score"], 1), "rating": rate(c.get("rating"))})
    r1 = lambda v: None if v is None else round(v, 1)
    return {"asof": fg["timestamp"][:10], "score": r1(fg["score"]), "rating": rate(fg.get("rating")),
            "prev": {"전일": r1(fg.get("previous_close")), "1주 전": r1(fg.get("previous_1_week")),
                     "1개월 전": r1(fg.get("previous_1_month")), "1년 전": r1(fg.get("previous_1_year"))},
            "components": comps, "hist": hist[-DAYS:]}


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "fg.json"
    data = {"fetched": time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + 9 * 3600))}
    for key, fn in (("kr", korea), ("us", usa)):
        try:
            data[key] = fn()
            print(f"{key}: {data[key]['score']} ({data[key]['rating']}) · {data[key]['asof']}")
        except Exception as e:
            print(f"{key}: 실패 {e!r}")
    if "kr" not in data and "us" not in data:
        sys.exit("한국·미국 모두 실패 — 올리지 않음")
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("→", out)


if __name__ == "__main__":
    main()
