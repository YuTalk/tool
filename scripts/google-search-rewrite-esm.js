// 谷歌搜索去广告（Egern ESM 版）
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
