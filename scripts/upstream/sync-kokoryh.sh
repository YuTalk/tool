#!/bin/bash
# 对接原作者 kokoryh 更新：拉 Sparkle 最新脚本 + chronos 资源包覆盖本目录副本
# 原作者：kokoryh https://github.com/kokoryh/Sparkle
# 用法：在仓库根目录或任意目录执行 bash scripts/upstream/sync-kokoryh.sh
# 同步后需推送仓库，再跑 rules-mirror/sync.sh 重新打包部署镜像
set -u
cd "$(dirname "$0")" || exit 1
python3 - <<'PYEOF' || echo "警告：上游 kokoryh 拉取失败（可能限流），用仓库现有副本继续部署"
import json, hashlib, urllib.request, os, sys

AUTHOR = "// 原作者：kokoryh https://github.com/kokoryh/Sparkle\n"
MIRROR_CHRONOS = "https://rules.ousyea.com/scripts/upstream/chronos/"
FILES = {
    "dist/bilibili.json.js": "bilibili.json.js",
    "dist/bilibili.protobuf.request.js": "bilibili.protobuf.request.js",
    "dist/bilibili.protobuf.response.js": "bilibili.protobuf.response.js",
    "dist/webpage.bilibili.js": "webpage.bilibili.js",
    "jq/bilibili.mine.jq": "bilibili.mine.jq",
    "jq/bilibili.tab.jq": "bilibili.tab.jq",
}

def get(url):
    # 重试 3 次；jsDelivr 失败时换 GitHub raw 直连互为备份
    urls = [url]
    if "cdn.jsdelivr.net/gh/" in url:
        urls.append(url.replace("https://cdn.jsdelivr.net/gh/", "https://raw.githubusercontent.com/").replace("@", "/", 1))
    last = None
    for u in urls:
        for attempt in range(3):
            try:
                headers = {"User-Agent": "sync-kokoryh"}
                token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
                if token and "api.github.com" in u:
                    headers["Authorization"] = "Bearer " + token
                req = urllib.request.Request(u, headers=headers)
                with urllib.request.urlopen(req, timeout=60) as r:
                    return r.read()
            except Exception as e:
                last = e
                print(f"拉取失败（第 {attempt + 1} 次）：{u} {e}")
    raise last

changed = []
# 1. Sparkle 脚本：先取 master 最新提交 SHA，按 SHA 拉取防 CDN 缓存
sha = json.loads(get("https://api.github.com/repos/kokoryh/Sparkle/commits/master"))["sha"]
print(f"Sparkle 最新提交：{sha}")
for src, dst in FILES.items():
    data = get(f"https://cdn.jsdelivr.net/gh/kokoryh/Sparkle@{sha}/{src}").decode("utf-8")
    # chronos 资源包改走自有镜像，避免手机出口拉 raw 被限流
    data = data.replace(
        "https://raw.githubusercontent.com/kokoryh/chronos/refs/heads/master/",
        MIRROR_CHRONOS,
    )
    if "raw.githubusercontent.com/kokoryh" in data:
        print(f"警告：{dst} 仍含 kokoryh raw 引用，原作者可能改了路径，请人工核对")
    new = (AUTHOR.replace("//", "#", 1) if dst.endswith(".jq") else AUTHOR) + data
    old = open(dst, encoding="utf-8").read() if os.path.exists(dst) else ""
    if new != old:
        open(dst, "w", encoding="utf-8").write(new)
        changed.append(dst)
        print(f"已更新：{dst}")
    else:
        print(f"无变化：{dst}")

# 2. chronos 资源包：列原作者仓库全部 zip，新增的拉进来，消失的只汇报不自动删
tree = json.loads(get("https://api.github.com/repos/kokoryh/chronos/git/trees/master?recursive=1"))["tree"]
remote = {t["path"]: t.get("size", 0) for t in tree if t["path"].endswith(".zip")}
os.makedirs("chronos", exist_ok=True)
local = {f for f in os.listdir("chronos") if f.endswith(".zip")}
for name, size in sorted(remote.items()):
    path = os.path.join("chronos", name)
    if not os.path.exists(path) or os.path.getsize(path) != size:
        data = get(f"https://cdn.jsdelivr.net/gh/kokoryh/chronos@master/{name}")
        if len(data) != size:
            print(f"警告：{name} 大小对不上（期望 {size}，实际 {len(data)}），未写入")
            continue
        open(path, "wb").write(data)
        changed.append(f"chronos/{name}")
        print(f"已同步资源包：chronos/{name}")
for name in sorted(local - set(remote)):
    print(f"注意：本地 chronos/{name} 原作者仓库已无此文件，未自动删除，请人工确认")

print("同步完成，变更文件：" + (", ".join(changed) if changed else "无"))
sys.exit(0)
PYEOF

# 图标入库解码（2026-12-27 老大批准 164 个新图标）：连接器推不了 PNG 二进制，
# 图标以 base64 分片存 icon-import/，部署组装镜像前在此解码覆盖 icon/QureColor，
# 旧图标先清掉只留新 164 个。仓库 icon/QureColor 里的 PNG 本体仍是旧版，
# 以后手动替换本体后可删本段与 icon-import/ 分片。
ICON_ROOT="$(cd ../.. && pwd)"
if ls "$ICON_ROOT"/icon-import/icons.zip.b64.part* >/dev/null 2>&1; then
  cat "$ICON_ROOT"/icon-import/icons.zip.b64.part* | base64 -d > /tmp/icons-import.zip
  rm -f "$ICON_ROOT"/icon/QureColor/*.png
  python3 -c "import zipfile,sys; zipfile.ZipFile('/tmp/icons-import.zip').extractall(sys.argv[1])" "$ICON_ROOT/icon"
  echo "图标解码完成：$(ls "$ICON_ROOT"/icon/QureColor/*.png | wc -l) 个"
fi
