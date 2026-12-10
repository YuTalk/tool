// bilibili-qx-grpc-header：给 gRPC 响应加 grpc-status: 0
let headers = $response.headers;
headers['grpc-status'] = '0';
$done({headers});
