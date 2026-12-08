// bilibili-qx-grpc-header：给 gRPC 响应加 grpc-status: 0
// 写法照 app2smile 的 spotify-qx-header.js：读响应头、改头、$done({headers})
let headers = $response.headers;
headers['grpc-status'] = '0';
$done({headers});
