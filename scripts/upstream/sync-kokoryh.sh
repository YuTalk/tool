#!/bin/bash
# 对接上游更新：拉 kokoryh Sparkle 最新脚本 + chronos 资源包、devchristian1337 YouTube 去广告脚本，覆盖本目录副本
# 原作者：kokoryh https://github.com/kokoryh/Sparkle；devchristian1337 https://github.com/devchristian1337/loon-plugins
# 用法：在仓库根目录或任意目录执行 bash scripts/upstream/sync-kokoryh.sh
# 同步后需推送仓库，再跑 rules-mirror/sync.sh 重新打包部署镜像
set -u
cd "$(dirname "$0")" || exit 1
python3 - <<'PYEOF' || echo "警告：上游 kokoryh 拉取失败（可能限流），用仓库现有副本继续部署"
import json, hashlib, urllib.request, os, sys

AUTHOR = "// 原作者：kokoryh https://github.com/kokoryh/Sparkle\n"
MIRROR_CHRONOS = "https://rules.ousyea.com/scripts/upstream/chronos/"
# protobuf 请求/响应两脚本为本地整理版（已删第三方片段查询功能），不自动覆盖；
# 上游更新时手动合并并复查，确认无第三方片段查询代码后再替换 clean 版
FILES = {
    "dist/bilibili.json.js": "bilibili.json.js",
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

# 3. YouTube 去广告脚本：拉 devchristian1337 最新版复制进本目录，正式版插件只走自有镜像本地运行；
# 只换脚本副本，不动正式版插件选项与功能。两处本地补丁每次同步重打，补丁对不上只警告不硬改：
# 后台播放默认开、隐藏 Shorts 按钮选项同时管底部按钮
import re
from datetime import datetime, timezone, timedelta
YT_HEADER = ("/*\n * 原作者：devchristian1337（https://github.com/devchristian1337/loon-plugins）\n"
             " * 许可证：MIT License，Copyright (c) 2025-2026 devchristian1337\n"
             " * 本文件为原仓库脚本副本，保留原作者署名与 MIT 许可，同步更新时以原仓库为准。\n */\n")
YT_FILES = {
    "Scripts/YouTube/request.min.js": "youtube-request.min.js",
    "Scripts/YouTube/response.min.js": "youtube-response.min.js",
}
YT_PATCHES = [
    ('u=!0===i.background_playback||"true"===i.background_playback',
     'u=!1!==i.background_playback&&"false"!==i.background_playback'),
    ('i(o.hide_shorts_tab)&&s.push("pivot-shorts")',
     'i(o.hide_shorts_tab||o.hide_shorts_everywhere)&&s.push("pivot-shorts")'),
]
yt_sha = json.loads(get("https://api.github.com/repos/devchristian1337/loon-plugins/commits/main"))["sha"]
print(f"YouTube 上游最新提交：{yt_sha}")
yt_changed = False
for src, dst in YT_FILES.items():
    data = get(f"https://cdn.jsdelivr.net/gh/devchristian1337/loon-plugins@{yt_sha}/{src}").decode("utf-8")
    if dst == "youtube-response.min.js":
        for old_patch, new_patch in YT_PATCHES:
            if data.count(old_patch) == 1:
                data = data.replace(old_patch, new_patch)
            else:
                print(f"警告：YouTube 本地补丁对不上（{old_patch[:40]}...），上游可能改了写法，请人工核对，未硬改")
    new = YT_HEADER + data
    old = open(dst, encoding="utf-8").read() if os.path.exists(dst) else ""
    if new != old:
        open(dst, "w", encoding="utf-8").write(new)
        changed.append(dst)
        yt_changed = True
        print(f"已更新：{dst}")
    else:
        print(f"无变化：{dst}")
if yt_changed:
    # 脚本变了就刷新插件里的缓存版本号与更新时间，选项与功能一字不动
    now = datetime.now(timezone(timedelta(hours=8)))
    ts, human = now.strftime("%Y%m%d%H%M%S"), now.strftime("%Y-%m-%d %H:%M:%S")
    for plugin in ("../../module/loon/YouTube/YouTube.plugin",
                   "../../module/quantumultx/YouTube/YouTube.qx.conf"):
        if not os.path.exists(plugin):
            print(f"警告：找不到 {plugin}，未刷新缓存版本号")
            continue
        text = open(plugin, encoding="utf-8").read()
        text = re.sub(r"(youtube-(?:request|response)\.min\.js\?v=)\d+", r"\g<1>" + ts, text)
        text = re.sub(r"更新时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}", f"更新时间：{human}", text, count=1)
        open(plugin, "w", encoding="utf-8").write(text)
        changed.append(plugin.replace("../../", ""))
        print(f"已刷新缓存版本号：{plugin}")

print("同步完成，变更文件：" + (", ".join(changed) if changed else "无"))
sys.exit(0)
PYEOF
