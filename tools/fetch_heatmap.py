"""
SH STOCK 장중 히트맵 시세 수집 (GitHub Actions 'intraday-heatmap' 가 장중 10분마다 실행)
  python tools/fetch_heatmap.py [출력파일]      → 기본 출력: heatmap.json

하는 일
  - 분석 대상 국내 종목 코드(app/data.js, 없으면 배포된 사이트의 data.js)를 읽어
  - 네이버 실시간 시세(현재가·등락률)와 코스피·코스닥 지수를 받아 작은 JSON 으로 저장
  - 이 파일은 저장소의 'live' 브랜치에 덮어써 올라가고, 앱(GitHub 버전)이 몇 분마다 읽어 히트맵 색을 바꾼다
외부 패키지 없이 표준 라이브러리만 사용.
"""
import json, re, sys, time, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from live_server import kr_quotes, KR_CODE, UA          # 실시간 서버와 같은 수집 코드 재사용
from market_index import fetch_indices

ROOT = Path(__file__).resolve().parent.parent
SITE_DATA = "https://kolapaduk-sketch.github.io/sh-stock/data.js"


def kr_codes():
    local = ROOT / "app" / "data.js"
    if local.exists():
        text = local.read_text(encoding="utf-8")
    else:
        req = urllib.request.Request(SITE_DATA + "?t=" + str(int(time.time())), headers={"User-Agent": UA})
        text = urllib.request.urlopen(req, timeout=30).read().decode("utf-8")
    m = re.search(r"^const STOCKS = (\[.*?\]);\s*$", text, re.M)
    stocks = json.loads(m.group(1))
    return [s["code"] for s in stocks if s.get("market") == "KR" and KR_CODE.match(s.get("code", ""))]


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "heatmap.json"
    codes = kr_codes()
    q = kr_quotes(codes)
    quotes = {c: [v["price"], v["chg"]] for c, v in q.items() if v.get("price") is not None}
    if len(quotes) < len(codes) * 0.8:
        sys.exit(f"시세를 너무 적게 받음 ({len(quotes)}/{len(codes)}) — 이번 회차는 올리지 않음")
    # 기준 시각 = 가장 최근 체결 시각 (휴장일이면 직전 거래일 시각이 그대로 남는다)
    traded = max((v.get("time") or "" for v in q.values()), default="")
    status = "OPEN" if any(v.get("status") == "OPEN" for v in q.values()) else "CLOSE"
    try:
        idx = [i for i in fetch_indices() if i.get("name") in ("KOSPI", "KOSDAQ") and i.get("value") is not None]
    except Exception:
        idx = []
    data = {"asof": traded.replace("T", " ")[:16], "status": status, "fetched": time.strftime("%Y-%m-%d %H:%M"),
            "indices": [{"name": i["name"], "value": i["value"], "chg": i["chg"]} for i in idx], "quotes": quotes}
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(quotes)}/{len(codes)}종목 · 기준 {data['asof']} · {status} → {out}")


if __name__ == "__main__":
    main()
