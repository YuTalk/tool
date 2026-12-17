// google-search-qx-header：删 www.google.com/search 响应的 content-security-policy 头
// 删 CSP 是为了让注入的去广告脚本能在谷歌搜索页里跑（谷歌的 CSP 会拦内联脚本）
// 头名大小写不敏感，循环里按小写比对再删，避免只删一种写法漏掉另一种
try {
    var headers = ($response && $response.headers) || {};
    for (var k in headers) {
        if (k.toLowerCase() === "content-security-policy") delete headers[k];
    }
    $done({ headers: headers });
} catch (e) {
    $done({});
}
