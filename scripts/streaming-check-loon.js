// 流媒体解锁查询（Loon 通用脚本，长按节点运行）
// 参考 KOP-XIAO streaming-ui-check.js（QX 版），上游副本 scripts/upstream/streaming-ui-check.js
// 借长按节点查 Netflix / Disney+ / YouTube Premium / ChatGPT；Loon timeout 单位毫秒
const params = (typeof $environment !== "undefined" && $environment.params) || {};
const node = params.node || params.policyGroup || "";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.61 Safari/537.36";
function req(url, method, body, headers) {
  return new Promise(resolve => {
    const o = { url, timeout: 7000, headers: Object.assign({ "User-Agent": UA }, headers || {}) };
    if (node) o.node = node;
    if (body) o.body = body;
    $httpClient[method || "get"](o, (error, response, data) => resolve(error ? null : { status: response && response.status, data: data || "" }));
  });
}
function flag(cc) { return cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 127397 + c.charCodeAt(0))) + " " + cc.toUpperCase() : ""; }
async function netflix() {
  const r = await req("https://www.netflix.com/title/81280792");
  if (!r) return "Netflix：检测超时 🚦";
  if (r.status === 200) { const m = r.data.match(/"currentCountry"\s*:\s*"([A-Z]{2})"/); return "Netflix：支持 ➟ " + (m ? flag(m[1]) : "") + " 🎉"; }
  if (r.status === 404) return "Netflix：仅自制剧 ⚠️";
  return "Netflix：未支持 🚫";
}
async function disney() {
  const r = await req("https://www.disneyplus.com");
  if (!r) return "Disney+：检测超时 🚦";
  const m = r.data.match(/"countryCode"\s*:\s*"([A-Z]{2})"/) || r.data.match(/disneyplus\.com\/([a-z]{2})-/);
  if (r.status === 200 && m) return "Disney+：支持 ➟ " + flag(m[1]) + " 🎉";
  if (/not available|unavailable/i.test(r.data)) return "Disney+：未支持 🚫";
  return "Disney+：" + (r.status === 200 ? "支持 🎉" : "未支持 🚫");
}
async function youtube() {
  const r = await req("https://www.youtube.com/premium");
  if (!r) return "YouTube：检测超时 🚦";
  const m = r.data.match(/"GL"\s*:\s*"([A-Z]{2})"/) || r.data.match(/"countryCode"\s*:\s*"([A-Z]{2})"/);
  if (/Premium is not available|not available in your country/i.test(r.data)) return "YouTube：Premium 未支持 🚫";
  return "YouTube：支持 ➟ " + (m ? flag(m[1]) : "") + " 🎉";
}
async function chatgpt() {
  const t = await req("https://chat.openai.com/cdn-cgi/trace");
  const loc = t && (t.data.match(/loc=([A-Z]{2})/) || [])[1];
  const r = await req("https://chat.openai.com/");
  if (!r) return "ChatGPT：检测超时 🚦";
  if (r.status === 403 || /unsupported_country/i.test(r.data)) return "ChatGPT：未支持 🚫 " + flag(loc || "");
  return "ChatGPT：支持 ➟ " + flag(loc || "") + " 🎉";
}
(async () => {
  const out = await Promise.all([netflix(), disney(), youtube(), chatgpt()]);
  $done({ title: "📺 流媒体解锁查询", content: (node ? node + "\n" : "") + out.join("\n") });
})();
