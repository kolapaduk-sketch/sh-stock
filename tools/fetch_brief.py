"""
SH STOCK 텔레그램 시황 모아보기 수집 (GitHub Actions 'telegram-brief' 가 06~24시 10분마다 실행)
  python tools/fetch_brief.py [기존·출력파일]      → 기본: brief.json

하는 일
  - 공개 텔레그램 채널의 웹 미리보기(t.me/s/채널)에서 최근 글을 읽어
  - 기존 brief.json 에 새 글을 합쳐(채널당 최근 KEEP 개) 다시 저장
  - 이 파일은 저장소 'live' 브랜치에 올라가고, 앱 '시장 > 시황' 화면이 몇 분마다 읽는다
외부 패키지 없이 표준 라이브러리만 사용.
"""
import json, re, sys, time, html, urllib.request
from html.parser import HTMLParser
from pathlib import Path

# ▼ 채널 추가: (t.me/ 뒤 이름, 앱 탭에 보일 짧은 이름)
CHANNELS = [
    ("globalmktinsight", "시황"),
    ("ehdwl", "서상영"),
    ("miraebond", "채권·경제"),
    ("eqmirae", "전략·퀀트"),
    ("bioksm", "제약·바이오"),
]
KEEP = 120
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"


class PageParser(HTMLParser):
    """t.me/s 페이지에서 글 번호·작성 시각·본문·사진 여부·채널 제목을 뽑는다"""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.posts, self.title = [], None
        self.cur, self.depth, self.text_depth, self.in_title = None, 0, None, False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = a.get("class") or ""
        if tag == "div":
            self.depth += 1
            if "data-post" in a and "tgme_widget_message " in cls + " ":
                self.cur = {"post": a["data-post"], "text": [], "time": None, "photo": False, "service": "service_message" in cls}
                self.posts.append(self.cur)
            elif self.cur is not None and "js-message_text" in cls and self.text_depth is None:   # 답글 인용(js-message_reply_text)은 제외
                self.text_depth = self.depth
            elif "tgme_channel_info_header_title" in cls:
                self.in_title = True
        if self.cur is None:
            return
        if self.text_depth is not None and tag == "br":
            self.cur["text"].append("\n")
        if tag == "time" and a.get("datetime") and not self.cur["time"]:
            self.cur["time"] = a["datetime"]
        if tag == "a" and ("photo_wrap" in cls or "video_player" in cls):
            self.cur["photo"] = True
        if tag == "a" and self.text_depth is not None and a.get("href", "").startswith("http"):
            self.cur.setdefault("links", []).append(a["href"])

    def handle_endtag(self, tag):
        if tag == "div":
            if self.text_depth is not None and self.depth == self.text_depth:
                self.text_depth = None
            self.depth -= 1
            self.in_title = False

    def handle_data(self, data):
        if self.in_title and not self.title and data.strip():
            self.title = data.strip()
        if self.cur is not None and self.text_depth is not None:
            self.cur["text"].append(data)


def kst(iso):
    # "2026-12-01T05:37:12+00:00" → KST "2026-12-01 14:37"
    t = time.strptime(iso[:19], "%Y-%m-%dT%H:%M:%S")
    return time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.mktime(t) - time.timezone + 9 * 3600))


def fetch_channel(ch):
    req = urllib.request.Request(f"https://t.me/s/{ch}", headers={"User-Agent": UA, "Accept-Language": "ko"})
    p = PageParser()
    p.feed(urllib.request.urlopen(req, timeout=20).read().decode("utf-8", "replace"))
    out = []
    for x in p.posts:
        text = re.sub(r"\n{3,}", "\n\n", "".join(x["text"])).strip()
        if not x["time"] or x["service"] or (not text and not x["photo"]):   # 고정·입장 같은 알림 글 제외
            continue
        pid = int(x["post"].split("/")[-1])
        links = [u for u in dict.fromkeys(x.get("links", [])) if u not in text][:3]   # 본문에 주소가 안 보이는 링크(보고서 등)
        out.append({"ch": ch, "id": pid, "t": kst(x["time"]), "text": text, "photo": x["photo"], "links": links})
    return p.title, out


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("brief.json")
    old = {}
    if path.exists():
        try:
            old = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            old = {}
    titles = old.get("titles", {})
    posts = {(p["ch"], p["id"]): p for p in old.get("posts", [])}
    ok = 0
    for ch, _ in CHANNELS:
        try:
            title, new = fetch_channel(ch)
        except Exception as e:
            print(f"{ch}: 실패 {e}")
            continue
        ok += 1
        if title:
            titles[ch] = title
        for p in new:
            posts[(ch, p["id"])] = p          # 수정된 글은 새 내용으로 교체
        print(f"{ch}: {len(new)}개")
    if not ok:
        sys.exit("모든 채널 수집 실패 — 이번 회차는 올리지 않음")
    keep = []
    for ch, _ in CHANNELS:
        mine = sorted((p for p in posts.values() if p["ch"] == ch), key=lambda p: -p["id"])
        keep += mine[:KEEP]
    keep.sort(key=lambda p: (p["t"], p["id"]), reverse=True)
    data = {"updated": time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + 9 * 3600)),
            "channels": [{"ch": ch, "name": name, "title": titles.get(ch, ch)} for ch, name in CHANNELS],
            "titles": titles, "posts": keep}
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"총 {len(keep)}개 저장 → {path}")


if __name__ == "__main__":
    main()
