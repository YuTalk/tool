// 原作者：app2smile https://github.com/app2smile/rules
let headers = $request.headers;
delete headers['If-None-Match'];
console.log('2025.03.20-qx-spotify删除请求头')
$done({headers});
