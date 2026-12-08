// 谷歌搜索去广告（QX / Loon / Stash 通用版）
// 原版：qsoyq/stash script/ad/google-search-rewrite.js（Stash 写法）
// 改写说明：只翻运行环境，注入的去广告代码（runtimeCode）照原版一字未改
//   - 原版用 new DOMParser().parseFromString 解析 HTML 再往 body 里插脚本；
//     DOMParser 不是 QX / Loon / Stash 脚本引擎的公开 API，改成字符串拼接注入，
//     效果一样（原版解析后也只做插脚本，不在服务端删节点，删节点靠注入后在浏览器里每 100ms 跑的 runtimeCode）
//   - 原版用 $script.type 判断是不是 response 脚本；QX 没有 $script，改成有 $script 才判断、没有就直接按 response 处理
//   - 原版文件里还有大量没被 main() 调用的工具函数（$httpClient 封装、Cookie 读写、$notification、第三方推送服务等），本文件只保留 main() 用到的部分
//   - 原版 response.body 是对象时用 TextDecoder 解码，保留这个处理
// 匹配与 MITM 以配套模块为准（QX：module/quantumultx/GoogleSearch.qx.conf；Loon：module/loon/GoogleSearch.plugin；Stash：module/stash/GoogleSearch.stoverride）

function runtimeCode() {
    console.log("runtimeCode")
    setInterval(() => {
        const queryList = [
            "#bottomads", // 赞助商广告
        ]
        queryList.forEach(query => {
            let tag = document.querySelector(query)
            if (tag) {
                tag.remove()
                console.log(`remove ${query}`)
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
    }, 100)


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
        var ct = headers["Content-Type"] || headers["content-type"] || "";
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
