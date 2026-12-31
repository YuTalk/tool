// 原作者：app2smile https://github.com/app2smile/rules
// YuTalk 魔改：大小写都删，防 304 缓存
let headers = $request.headers;
for (const k of Object.keys(headers)) { if (k.toLowerCase() === 'if-none-match') delete headers[k]; }
$done({headers});
