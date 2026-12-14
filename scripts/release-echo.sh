#!/usr/bin/env bash
# 把 GitHub Actions「Build Windows」产出的安装包发布到 ECHO（https://echo.voee.de/nexo/）。
# 只在 OVH 上以 weerp 运行（ssh 别名 echo-nexo，见 ~/.ssh/config）。
# 用法：scripts/release-echo.sh <run-id|latest> [更新说明]
#   run-id：smart_core 分支上成功的 Build Windows (x64) 运行；latest = 最近一次成功的运行。
# 规则：只发布 CI 产物，禁止发布本地构建或手工文件。
# DRY_RUN=1：只做下载与校验，不上传。重发与线上相同的版本需 FORCE=1。
# 先上传安装包，再原子替换 latest.json，客户端不会读到指向半个文件的清单。
set -euo pipefail

HOST="${ECHO_HOST:-echo-nexo}"
REPO=mozisen/Mihomo
WORKFLOW=build-windows.yml
BRANCH=smart_core
REMOTE_DIR=/srv/nexo-updates/nexo
KEEP=3

run="${1:?usage: release-echo.sh <run-id|latest> [notes]}"
notes="${2:-}"

if [[ "$run" == latest ]]; then
  run=$(gh run list -R "$REPO" --workflow "$WORKFLOW" --branch "$BRANCH" --status success --limit 1 \
    --json databaseId --jq '.[0].databaseId')
  [[ -n "$run" ]] || { echo "no successful $WORKFLOW run on $BRANCH" >&2; exit 1; }
fi
read -r wf branch concl sha < <(gh run view "$run" -R "$REPO" \
  --json workflowName,headBranch,conclusion,headSha --jq '"\(.workflowName) \(.headBranch) \(.conclusion) \(.headSha)"' \
  | sed 's/^Build Windows /Build_Windows /')
[[ "$wf" == Build_Windows && "$branch" == "$BRANCH" && "$concl" == success ]] \
  || { echo "run $run is not a successful Build Windows run on $BRANCH ($wf $branch $concl)" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
gh run download "$run" -R "$REPO" -n "Windows x64" -D "$work"

exe=$(ls "$work"/nexo-windows-*-x64-setup.exe | head -1)
name=$(basename "$exe")
version=$(echo "$name" | sed -E 's/^nexo-windows-([0-9]+\.[0-9]+\.[0-9]+)-x64-setup\.exe$/\1/')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "cannot read version from $name" >&2; exit 1; }
pkg_version=$(gh api "repos/$REPO/contents/package.json?ref=$sha" --jq .content | base64 -d \
  | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])')
[[ "$pkg_version" == "$version" ]] || { echo "installer $version != package.json $pkg_version at $sha" >&2; exit 1; }

hash=$(sha256sum "$exe" | awk '{print $1}')
expected=$(awk '{print $1}' "$exe.sha256")
[[ "$hash" == "$expected" ]] || { echo "sha256 mismatch for $name" >&2; exit 1; }
size=$(stat -c%s "$exe")

remote_version=$(curl -fsS https://echo.voee.de/nexo/latest.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])' || echo none)
echo "run $run ($sha) → nexo $version (online: $remote_version)"
if [[ "$remote_version" == "$version" && "${FORCE:-}" != 1 ]]; then
  echo "version $version is already online; set FORCE=1 to republish" >&2; exit 1
fi
if [[ "${DRY_RUN:-}" == 1 ]]; then echo "dry run: checks passed, nothing uploaded"; exit 0; fi

python3 - "$version" "$notes" "$name" "$hash" "$size" > "$work/latest.json" <<'PY'
import json, sys
from datetime import datetime, timezone
version, notes, name, sha, size = sys.argv[1:]
print(json.dumps({
    "version": version,
    "notes": notes,
    "releasedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "assets": {"win32": {"x64": {"file": name, "sha256": sha, "size": int(size)}}},
}, ensure_ascii=False, indent=2))
PY

scp -q "$exe" "$HOST:$REMOTE_DIR/$name.part"
scp -q "$work/latest.json" "$HOST:$REMOTE_DIR/latest.json.part"
ssh "$HOST" "set -e; cd $REMOTE_DIR
echo '$hash  $name.part' | sha256sum -c --quiet
mv -f '$name.part' '$name'
chmod 644 '$name' latest.json.part
mv -f latest.json.part latest.json
ls -1t nexo-windows-*-setup.exe | tail -n +$((KEEP + 1)) | xargs -r rm -f
ls -l"

code=$(curl -sS -o /dev/null -w '%{http_code}' "https://echo.voee.de/nexo/$name" -r 0-0)
remote=$(curl -sS https://echo.voee.de/nexo/latest.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])')
[[ "$code" =~ ^20[06]$ && "$remote" == "$version" ]] || { echo "verification failed ($code, $remote)" >&2; exit 1; }
echo "published nexo $version (run $run, $sha) → https://echo.voee.de/nexo/$name"
