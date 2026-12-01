"""
SH STOCK 미국 히트맵 시세 수집 — 정규장 + 시간외(애프터마켓·프리마켓)
(GitHub Actions 'us-heatmap' 가 미국 거래가 있는 동안 15분마다 실행)
  python tools/fetch_us_heatmap.py [출력파일]      → 기본: us.json

- 분석 대상 미국 종목 중 시가총액 상위 TOP 개를 Yahoo Finance 시세(한 번에 150종목)로 받는다
- 정규장: 정규장 현재가(장중) 또는 종가, 전일 종가 대비
- 시간외: 가장 최근 시간외 거래(애프터마켓 또는 프리마켓) 가격, 정규장 종가 대비
  (국내 '주간거래(데이마켓)' 시세는 무료 공개 출처가 없어 넣지 않음)
"""
import json, re, sys, time, urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_data as fd                       # Yahoo 쿠키·crumb·재시도 요청을 그대로 사용
from fetch_heatmap import ROOT, SITE_DATA, UA
import urllib.request

TOP = 500


def us_stocks():
    local = ROOT / "app" / "data.js"
    if local.exists():
        text = local.read_text(encoding="utf-8")
    else:
        req = urllib.request.Request(SITE_DATA + "?t=" + str(int(time.time())), headers={"User-Agent": UA})
        text = urllib.request.urlopen(req, timeout=30).read().decode("utf-8")
    stocks = json.loads(re.search(r"^const STOCKS = (\[.*?\]);\s*$", text, re.M).group(1))
    us = [s for s in stocks if s.get("market") == "US" and (s.get("mcap") or 0) > 0]
    return sorted(us, key=lambda s: -s["mcap"])[:TOP]


def kst(ts):
    return time.strftime("%Y-%m-%d %H:%M", time.gmtime(ts + 9 * 3600)) if ts else None


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "us.json"
    stocks = us_stocks()
    sym = {s.get("yf") or s["code"]: s["code"] for s in stocks}
    crumb = fd.crumb()
    rows, syms = [], list(sym)
    for i in range(0, len(syms), 150):
        url = ("https://query1.finance.yahoo.com/v7/finance/quote?crumb=" + urllib.parse.quote(crumb)
               + "&symbols=" + urllib.parse.quote(",".join(syms[i:i + 150])))
        rows += fd.get(url)["quoteResponse"]["result"]
    quotes, states, reg_t, ext_t = {}, {}, [], []
    for q in rows:
        code = sym.get(q.get("symbol"))
        p, chg = q.get("regularMarketPrice"), q.get("regularMarketChangePercent")
        if not code or p is None:
            continue
        # 시간외: 애프터·프리 중 더 최근 거래 (정규장 시각보다 뒤인 것만)
        ext = None
        for kind in ("post", "pre"):
            ep, et = q.get(kind + "MarketPrice"), q.get(kind + "MarketTime") or 0
            if ep and et > (q.get("regularMarketTime") or 0) and (not ext or et > ext[3]):
                ext = (round(ep, 4), round((ep / p - 1) * 100, 2), kind, et)
        quotes[code] = [round(p, 4), round(chg, 2) if chg is not None else None] + (list(ext[:3]) if ext else [None, None, None])
        states[q.get("marketState")] = states.get(q.get("marketState"), 0) + 1
        reg_t.append(q.get("regularMarketTime") or 0)
        if ext:
            ext_t.append(ext[3])
    if len(quotes) < len(stocks) * 0.8:
        sys.exit(f"시세를 너무 적게 받음 ({len(quotes)}/{len(stocks)}) — 이번 회차는 올리지 않음")
    state = max(states, key=states.get)       # REGULAR / PRE / POST / PREPRE / POSTPOST / CLOSED
    data = {"fetched": kst(time.time()), "state": state,
            "regAt": kst(max(reg_t)), "extAt": kst(max(ext_t)) if ext_t else None,
            "nExt": len(ext_t), "quotes": quotes}
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(quotes)}/{len(stocks)}종목 · 상태 {state} · 정규장 {data['regAt']} · 시간외 {data['extAt']}({len(ext_t)}종목) → {out}")


if __name__ == "__main__":
    main()
