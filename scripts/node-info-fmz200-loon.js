// 节点详情 fmz200（Loon 通用脚本，长按节点运行）
// 参考 fmz200/wool_scripts server_info.js（QX 版），上游副本 scripts/upstream/server_info.js
// 借长按节点查 ip-api.com，再查 cz88 判断网络类型；Loon timeout 单位毫秒
const params = (typeof $environment !== "undefined" && $environment.params) || {};
const node = params.node || params.policyGroup || "";
function get(url, useNode) {
  return new Promise(resolve => {
    const o = { url, timeout: 8000 };
    if (useNode && node) o.node = node;
    $httpClient.get(o, (error, response, data) => resolve(error ? null : data));
  });
}
(async () => {
  const a = await get("http://ip-api.com/json?lang=zh-CN", true);
  if (!a) { $done({ title: "📍 节点详情查询", content: (node ? node + "\n" : "") + "查询超时" }); return; }
  let d; try { d = JSON.parse(a); } catch (e) { $done({ title: "📍 节点详情查询", content: (node ? node + "\n" : "") + "解析失败" }); return; }
  let extra = "";
  const b = await get("https://www.cz88.net/api/cz88/ip/base?ip=" + d.query, false);
  if (b) { try { const c = JSON.parse(b).data; if (c) extra = "\n网络类型：" + (c.netWorkType || "N/A") + "\n真人概率：" + (c.score != null ? c.score : "N/A"); } catch (e) {} }
  const lines = [
    "IP：" + (d.query || "N/A"),
    "运营商：" + (d.isp || "N/A"),
    "组织：" + (d.org || "N/A"),
    "位置：" + [d.country, d.regionName, d.city].filter(Boolean).join(" - "),
    "时区：" + (d.timezone || "N/A")
  ];
  $done({ title: "📍 节点详情查询", content: (node ? node + "\n" : "") + lines.join("\n") + extra });
})();
