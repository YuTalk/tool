// 节点详情 IPPure（Loon 通用脚本，长按节点运行）
// 参考 ddgksf2013 server-info-pure.js（QX 版），上游副本 scripts/upstream/server-info-pure.js
// Loon $httpClient timeout 单位毫秒
const params = (typeof $environment !== "undefined" && $environment.params) || {};
const node = params.node || params.policyGroup || "";
const opts = { url: "https://my.ippure.com/v1/info", timeout: 5000, headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15" } };
if (node) opts.node = node;
$httpClient.get(opts, (error, response, data) => {
  if (error || !data) { $done({ title: "🔎 IPPure 节点详情", content: (node ? node + "\n" : "") + "查询超时或失败" }); return; }
  try {
    const d = JSON.parse(data);
    const flag = d.countryCode ? String.fromCodePoint(...[...d.countryCode.toUpperCase()].map(c => 127397 + c.charCodeAt(0))) : "";
    const loc = [flag + " " + (d.countryCode || ""), d.region, d.city].filter(Boolean).join(" - ");
    const lines = [
      "IP：" + (d.ip || "N/A"),
      "ISP：" + (d.asOrganization || "N/A"),
      "ASN：" + (d.asn ? "AS" + d.asn : "N/A"),
      "位置：" + loc,
      "类型：" + (d.isResidential ? "住宅网络 🏠" : "数据中心 🏢"),
      "欺诈分数：" + (d.fraudScore != null ? d.fraudScore : "N/A")
    ];
    $done({ title: "🔎 IPPure 节点详情", content: (node ? node + "\n" : "") + lines.join("\n") });
  } catch (e) { $done({ title: "🔎 IPPure 节点详情", content: (node ? node + "\n" : "") + "解析失败" }); }
});
