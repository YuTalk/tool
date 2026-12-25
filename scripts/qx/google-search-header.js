// 谷歌搜索去广告：删除 CSP 响应头，让注入脚本能运行（QX 版，YuTalk 整理）
(function () {
  var headers = {};
  try { headers = Object.assign({}, ($response && $response.headers) || {}); } catch (e) {}
  Object.keys(headers).forEach(function (k) {
    if (k.toLowerCase() === "content-security-policy") delete headers[k];
  });
  $done({ headers: headers });
})();
