"""
SH STOCK 신용·증시자금 체크 (update-data 워크플로가 하루 2번 실행 → live/credit.json)
  python tools/fetch_credit.py [출력파일]      → 기본: credit.json

출처: 금융투자협회 종합통계(freesis.kofia.or.kr) — 로그인·키 없이 공개
  - 신용공여 잔고 추이: 신용거래융자(코스피·코스닥), 신용거래대주, 예탁증권담보융자
  - 증시자금 추이: 투자자예탁금, 위탁매매 미수금, 반대매매 금액, 미수금 대비 반대매매 비중
금액 단위: 백만원 (앱에서 조·억원으로 표시). 기준일 다음 영업일에 공개되므로 하루 늦다.
"""
import json, sys, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"


def kofia(obj, start, end):
    body = json.dumps({"dmSearch": {"tmpV40": "1000000", "tmpV41": "1", "tmpV1": "D", "tmpV45": start, "tmpV46": end, "OBJ_NM": obj}}).encode()
    r = urllib.request.Request("https://freesis.kofia.or.kr/meta/getMetaDataList.do", data=body,
                               headers={"User-Agent": UA, "Content-Type": "application/json"})
    for i in range(3):
        try:
            return json.loads(urllib.request.urlopen(r, timeout=30).read())["ds1"]
        except Exception:
            if i == 2:
                raise
            time.sleep(3 * (i + 1))


def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "credit.json"
    end = time.strftime("%Y%m%d", time.gmtime(time.time() + 9 * 3600))
    start = time.strftime("%Y%m%d", time.gmtime(time.time() + 9 * 3600 - 400 * 86400))   # 약 1년 + 여유
    cr = {r["TMPV1"]: r for r in kofia("STATSCU0100000070BO", start, end)}   # 신용공여 잔고
    fu = {r["TMPV1"]: r for r in kofia("STATSCU0100000060BO", start, end)}   # 증시자금
    days = sorted(set(cr) & set(fu))
    if len(days) < 30:
        sys.exit(f"금투협 자료가 너무 적음 ({len(days)}일) — 올리지 않음")
    # 열 순서: 날짜, 신용융자 합계, 코스피, 코스닥, 대주 합계, 예탁증권담보융자, 투자자예탁금, 미수금, 반대매매, 반대매매 비중(%)
    rows = []
    for d in days:
        c, f = cr[d], fu[d]
        rows.append([f"{d[:4]}-{d[4:6]}-{d[6:]}", c["TMPV2"], c["TMPV3"], c["TMPV4"], c["TMPV5"], c["TMPV9"],
                     f["TMPV2"], f["TMPV5"], f["TMPV6"], f["TMPV7"]])
    data = {"fetched": time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + 9 * 3600)), "asof": rows[-1][0],
            "cols": ["date", "credit", "creditKospi", "creditKosdaq", "short", "pledge", "deposit", "unpaid", "forced", "forcedPct"],
            "unit": "백만원", "src": "금융투자협회 종합통계", "rows": rows[-260:]}
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    last = rows[-1]
    print(f"{len(rows)}일 · 기준 {last[0]} · 신용융자 {last[1] / 1e6:.2f}조 (코스피 {last[2] / 1e6:.2f} / 코스닥 {last[3] / 1e6:.2f}) · 예탁금 {last[6] / 1e6:.1f}조 · 반대매매 {last[8] / 100:.0f}억 → {out}")


if __name__ == "__main__":
    main()
