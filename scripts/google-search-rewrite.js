// 谷歌搜索去广告（QX / Loon / Stash 通用版）
// 匹配与 MITM 以配套模块为准（QX：module/quantumultx/GoogleSearch.qx.conf；Loon：module/loon/GoogleSearch.plugin；Stash：module/stash/GoogleSearch.stoverride）

function runtimeCode() {
    var headings = { "相关问题": 3, "视频": 3, "短视频": 3, "用户还搜索了": 3, "图书": 5, "参演电视剧": 5 };
    function clean() {
        var t;
        if ((t = document.querySelector("#tads"))) t.remove();
        if ((t = document.querySelector("#bottomads"))) t.remove();
        Array.from(document.querySelectorAll("span")).forEach(e => {
            var up = e.textContent === "图片" ? 7 : headings[e.textContent];
            if (!up) return;
            var n = e;
            for (var i = 0; i < up && n; i++) n = n.parentElement;
            if (n) n.remove();
        });
    }
    clean();
    // 用 MutationObserver 代替 500ms 轮询扫全页：页面有变化才扫，10 秒后停
    var obs = new MutationObserver(clean);
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => obs.disconnect(), 10000);
}

// 把一段 <script> 插进 HTML：优先插到 </body> 前（原版是往 body 里 appendChild，最接近），
// 其次 </head> 前，最后实在没有就直接放最前面。
function injectScript(html, code) {
    var idx = html.toLowerCase().lastIndexOf("</body>");
    if (idx !== -1) return html.slice(0, idx) + code + html.slice(idx);
    idx = html.toLowerCase().lastIndexOf("</head>");
    if (idx !== -1) return html.slice(0, idx) + code + html.slice(idx);
    return code + html;
}

(function () {
    try {
        // 有 $script 才判断类型（Stash / Loon 有，QX 没有）；不是 response 脚本就原样放行
        if (typeof $script !== "undefined" && $script && $script.type && $script.type !== "response") {
            $done({});
            return;
        }
        var headers = $response.headers || {};
        var ct = ""; for (var hk in headers) { if (hk.toLowerCase() === "content-type") { ct = headers[hk]; break; } }
        if (!/text\/html/i.test(ct)) {
            $done({});
            return;
        }
        var body = $response.body;
        if (typeof body !== "string") {
            if (body && typeof TextDecoder !== "undefined") {
                try {
                    body = new TextDecoder("utf-8").decode(new Uint8Array(body));
                } catch (e) {
                    $done({});
                    return;
                }
            } else {
                $done({});
                return;
            }
        }
        if (!body) {
            $done({});
            return;
        }
        var code = "<script>" + runtimeCode.toString() + ";runtimeCode();</script>";
        $done({ body: injectScript(body, code) });
    } catch (e) {
        console.log("[GoogleSearch] error: " + e);
        $done({});
    }
})();
