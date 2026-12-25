// YouTube 播放广告请求拦截（QX 版，YuTalk 整理；原 Loon 版 reject_video 等价替代）
// 仅拦截 iOS YouTube/Music 的 initplayback POST 请求，返回空 200
(function () {
  var method = ($request && $request.method) || "";
  var headers = ($request && $request.headers) || {};
  var ua = headers["User-Agent"] || headers["user-agent"] || "";
  if (method === "POST" && /(?:^|\s)com\.google\.ios\.youtube(?:music)?\//i.test(ua)) {
    $done({ status: "HTTP/1.1 200 OK", headers: { "content-type": "text/plain" }, body: "" });
  } else {
    $done({});
  }
})();
