#!/usr/bin/env bash
# 'live' 브랜치에 파일을 덮어써 올린다 (커밋 1개만 유지 → 저장소가 커지지 않음)
#   bash tools/push_live.sh heatmap.json [brief.json ...]
# 다른 작업(히트맵·시황)이 올린 파일은 그대로 두고, 지정한 파일만 바꾼다.
# 두 작업이 동시에 올리면 --force-with-lease 로 충돌을 감지해 최신 상태로 다시 시도.
set -u
for try in 1 2 3 4; do
  git fetch -q origin +refs/heads/live:refs/remotes/origin/live 2>/dev/null
  old=$(git rev-parse -q --verify refs/remotes/origin/live || true)
  entries=""
  if [ -n "$old" ]; then entries=$(git ls-tree "$old"); fi
  for f in "$@"; do
    name=$(basename "$f")
    blob=$(git hash-object -w "$f")
    entries=$(printf "%s\n" "$entries" | grep -v -P "\t\Q$name\E$" || true)
    entries=$(printf "%s\n100644 blob %s\t%s" "$entries" "$blob" "$name")
  done
  tree=$(printf "%s\n" "$entries" | sed '/^$/d' | git mktree)
  commit=$(git commit-tree "$tree" -m "live $(TZ=Asia/Seoul date '+%Y-%m-%d %H:%M') $*")
  if git push -q --force-with-lease="refs/heads/live:$old" origin "$commit:refs/heads/live"; then
    echo "live 브랜치 갱신: $*"; exit 0
  fi
  echo "충돌 — 다시 시도 ($try)"; sleep 5
done
echo "live 브랜치 올리기 실패"; exit 1
