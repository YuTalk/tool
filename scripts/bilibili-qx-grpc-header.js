// bilibili-qx-grpc-header：给 gRPC 响应加 grpc-status: 0
try {
    let headers = ($response && $response.headers) || {};
    headers['grpc-status'] = '0';
    $done({ headers });
} catch (e) {
    $done({});
}
