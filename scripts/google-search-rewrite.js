// 谷歌搜索去广告（QX / Loon / Stash 通用版）
// 匹配与 MITM 以配套模块为准（QX：module/quantumultx/GoogleSearch.qx.conf；Loon：module/loon/GoogleSearch.plugin；Stash：module/stash/GoogleSearch.stoverride）

function runtimeCode() {
    var runs = 0;
    var timer = setInterval(() => {
        if (++runs > 20) { clearInterval(timer); return; }
        const queryList = [
            "#bottomads", "#tads", // 赞助商广告（底部+顶部）
        ]
        queryList.forEach(query => {
            let tag = document.querySelector(query)
            if (tag) {
                tag.remove()
            }
        })

        // 图片块
        Array.from(document.querySelectorAll("span")).forEach(e => {
            if (e.textContent === '图片') {
                e.parentElement?.parentElement?.parentElement?.parentElement?.parentElement?.parentElement?.parentElement?.remove()
            }
        })

        Array.from(document.querySelectorAll("span[role='heading']")).forEach(e => {

            if (e.textContent === '相关问题') {
                e.parentElement?.parentElement?.parentElement?.remove()
            }
            if (e.textContent === '视频') {
                e.parentElement?.parentElement?.parentElement?.remove()
            }
            if (e.textContent === '短视频') {
                e.parentElement?.parentElement?.parentElement?.remove()
            }
            if (e.textContent === '用户还搜索了') {
                e.parentElement?.parentElement?.parentElement?.remove()
            }
            if (e.textContent === '图书') {
                e.parentElement?.parentElement?.parentElement?.parentElement?.parentElement?.remove()
            }
            if (e.textContent === '参演电视剧') {
                e.parentElement?.parentElement?.parentElement?.parentElement?.parentElement?.remove()
            }
        })
    }, 500)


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
