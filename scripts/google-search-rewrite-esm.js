// 谷歌搜索去广告（Egern ESM 版）
// 原版：qsoyq/stash script/ad/google-search-rewrite.js（Stash 写法：$response / $done 全局）
// 改写：只翻运行环境，注入的去广告代码（runtimeCode）照原版一字未改
//   - 入口改成 export default async function(ctx)
//   - 原版 $response.body -> await ctx.response.text()
//   - 原版 $response.headers['Content-Type'] -> ctx.response.headers.get("content-type")
//   - 原版 $done({}) -> return undefined（原样放行）；$done({ body }) -> return { body }
//   - 原版用 new DOMParser().parseFromString 解析 HTML 再往 body 里插脚本；
//     DOMParser 不在 Egern 官方 JS API 里（见模块官方核查报告 E5），改成字符串拼接注入，
//     效果一样（原版解析后也只做插脚本，删节点靠注入后在浏览器里每 100ms 跑的 runtimeCode）；
//     做法照仓库 scripts/webpage.bilibili.js（Egern 下跳过 DOM 节点删除、只做脚本注入）
//   - 原版文件里大量没被 main() 调用的工具函数（$httpClient 封装、Cookie 读写、$notification、第三方推送服务等），本文件只保留 main() 用到的部分
// 匹配与 MITM 以配套 Egern 模块 module/egern/GoogleSearch.yaml 为准。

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

export default async function (ctx) {
    try {
        var ct = "";
        try {
            ct = ctx.response.headers.get("content-type") || "";
        } catch (e) {}
        if (!/text\/html/i.test(ct)) return undefined;
        var body = await ctx.response.text();
        if (!body) return undefined;
        var code = "<script>" + runtimeCode.toString() + ";runtimeCode();</script>";
        return { body: injectScript(body, code) };
    } catch (e) {
        console.log("[GoogleSearch] error: " + (e && e.message ? e.message : e));
        return undefined;
    }
}
