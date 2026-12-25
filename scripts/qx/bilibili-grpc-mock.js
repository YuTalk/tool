// 哔哩哔哩 gRPC 接口模拟响应（QX 版，YuTalk 整理；原 Loon 版 response.body.mock 等价替代）
// 按请求路径返回与 Loon 版相同的固定内容，并带 grpc-status: 0 响应头
(function () {
  var url = ($request && $request.url) || "";
  var b64 = "AAAAAAA=";
  if (url.indexOf("Teenagers/ModeStatus") !== -1) b64 = "AAAAABMKEQgCEgl0ZWVuYWdlcnMgAioA";
  else if (url.indexOf("Search/DefaultWords") !== -1) b64 = "AAAAACEaHeaQnOe0ouinhumikeOAgeeVquWJp+aIlnVw5Li7KAE=";
  var bin = "";
  try { bin = atob(b64); } catch (e) { bin = ""; }
  var headers = {};
  try { headers = Object.assign({}, ($response && $response.headers) || {}); } catch (e) {}
  headers["grpc-status"] = "0";
  headers["content-type"] = "application/grpc";
  delete headers["content-length"];
  delete headers["Content-Length"];
  $done({ status: "HTTP/1.1 200 OK", headers: headers, body: bin });
})();
