"""
SH STOCK 종목별 대차잔고 체크 (lending 워크플로가 평일 14:20·17:00 실행 → live/lend.json)
  python tools/fetch_lending.py [출력파일]      → 기본: lend.json

출처: 공공데이터포털 '금융위원회_주식대차거래정보'(한국예탁결제원 자료, 공공누리 4유형: 출처표시·상업적 이용금지·변경금지)
  - 인증키: 환경변수 DATA_GO_KR_KEY (GitHub Secrets) 또는 프로젝트 폴더의 datagokr_key.txt (저장소에 올라가지 않음)
  - 기준일 다음 영업일 13시 이후 공개 → 최근 공개일과 1·5·20·60 영업일 전 잔고를 받아 변화율 계산
  - 대상: SH STOCK 분석 대상 국내 종목 (app/data.js, 없으면 배포된 사이트의 data.js)
  - 상장주식 대비 비율 ≈ 잔고금액 ÷ 시가총액
"""
import json, os, re, sys, time, urllib.parse, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_heatmap import ROOT, SITE_DATA, UA
from fetch_feargreed import naver_index

API = "https://apis.data.go.kr/1160100/service/GetCMStckLnbInfoService/getStckLnbDetail"
BACK = [1, 5, 20, 60]


def key():
    k = os.environ.get("DATA_GO_KR_KEY", "").strip()
    f = ROOT / "datagokr_key.txt"
    if not k and f.exists():
        k = f.read_text(encoding="utf-8-sig").strip()
    if not k:
        sys.exit("인증키 없음 — DATA_GO_KR_KEY 환경변수 또는 datagokr_key.txt 필요")
    return urllib.parse.unquote(k)   # Encoding 키를 넣어도 되도록 한 번 풀어서 사용


def day(k, d):
    """그날 전 종목 대차잔고 {종목코드: (잔고주수, 잔고금액)} — 자료가 없으면 빈 dict"""
    q = urllib.parse.urlencode({"serviceKey": k, "pageNo": 1, "numOfRows": 5000, "resultType": "json", "basDt": d})
    for i in range(3):
        try:
            raw = urllib.request.urlopen(urllib.request.Request(API + "?" + q, headers={"User-Agent": UA}), timeout=60).read()
            break
        except Exception as e:
            if i == 2:
                raise
            time.sleep(4 * (i + 1))
    try:
        js = json.loads(raw)
    except ValueError:
        sys.exit("공공데이터포털 응답 오류: " + raw[:300].decode("utf-8", "replace"))   # 키 미등록·트래픽 초과 등은 XML로 옴
    hd = js["response"]["header"]
    if hd.get("resultCode") not in ("00", "0"):
        sys.exit(f"공공데이터포털 오류 {hd.get('resultCode')}: {hd.get('resultMsg')}")
    items = (js["response"]["body"].get("items") or {}).get("item") or []
    if isinstance(items, dict):
        items = [items]
    out = {}
    for it in items:
        c = str(it.get("stckItmsCd", "")).strip()
        c = c[-6:] if len(c) > 6 else c   # 'A005930' 같은 형식 대비
        try:
            out[c] = (float(it["balnStckCnt"]), float(it["balnStckAmt"]))
        except (KeyError, TypeError, ValueError):
            pass
    return out


def stocks():
    local = ROOT / "app" / "data.js"
    text = local.read_text(encoding="utf-8") if local.exists() else \
        urllib.request.urlopen(urllib.request.Request(SITE_DATA + "?t=" + str(int(time.time())), headers={"User-Agent": UA}), timeout=30).read().decode("utf-8")
    S = json.loads(re.search(r"^const STOCKS = (\[.*?\]);\s*$", text, re.M).group(1))
    return {s["code"]: s for s in S if s.get("market") == "KR"}


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "lend.json"
    k, univ = key(), stocks()
    days = sorted(naver_index("KOSPI", 120))           # 거래일 목록 (YYYYMMDD)
    today = time.strftime("%Y%m%d", time.gmtime(time.time() + 9 * 3600))
    days = [d for d in days if d <= today]
    # 가장 최근 공개일 찾기 (오늘·어제 자료는 아직 없을 수 있음)
    base = None
    for idx in range(len(days) - 1, max(len(days) - 6, 0), -1):
        cur = day(k, days[idx])
        if len(cur) > 500:
            base = idx
            break
    if base is None:
        sys.exit("최근 5거래일 안에 공개된 대차 자료가 없음")
    snaps = {0: cur}
    for n in BACK:
        if base - n >= 0:
            snaps[n] = day(k, days[base - n])
    D = lambda i: f"{days[i][:4]}-{days[i][4:6]}-{days[i][6:]}"
    rows = []
    for c, (sh, amt) in cur.items():
        s = univ.get(c)
        if not s or not s.get("mcap"):
            continue
        chg = []
        for n in BACK:
            prev = snaps.get(n, {}).get(c)
            chg.append(None if not prev or prev[0] <= 0 else round((sh / prev[0] - 1) * 100, 1))
        new = [n for n in BACK if snaps.get(n) and (snaps[n].get(c) is None or snaps[n][c][0] <= 0) and sh > 0]
        rows.append([c, s["name"], s.get("exch"), int(sh), round(amt / 1e8, 1), round(amt / (s["mcap"] * 1e8) * 100, 2)] + chg
                    + [1 if new else 0])
    rows.sort(key=lambda r: -r[4])
    data = {"fetched": time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + 9 * 3600)), "asof": D(base),
            "dates": {str(n): D(base - n) for n in BACK if base - n >= 0},
            "cols": ["code", "name", "exch", "shares", "amt억", "pctCap", "c1", "c5", "c20", "c60", "new"],
            "src": "공공데이터포털 금융위원회_주식대차거래정보 (한국예탁결제원)", "rows": rows}
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tot = sum(r[4] for r in rows)
    print(f"기준 {data['asof']} · 대상 {len(rows)}종목 · 대차잔고 합계 {tot / 1e4:.1f}조 · 비교일 {data['dates']} → {out}")


if __name__ == "__main__":
    main()
