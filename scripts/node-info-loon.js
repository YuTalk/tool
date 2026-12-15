// 节点详情合并版（Loon 通用脚本，长按节点运行）v3
// 合并 IPPure（ddgksf2013 server-info-pure.js）+ fmz200（ip-api.com + cz88）两套信息
// 入口/中转取 Loon 官方 $environment.params：node、nodeInfo（不含密码）、policyGroup、proxyChainInfo（存在时提供）
// Loon $httpClient timeout 单位毫秒；结果 $done({title,content})
const params = (typeof $environment!== "undefined" && $environment.params) || {};
const node = params.node || params.policyGroup || "";
function flag(cc) {
if (!cc || cc.length!== 2) return "";
cc = cc.toUpperCase();
return cc === "TW"? "🇹🇼": String.fromCodePoint(...[...cc].map(c => 127397 + c.charCodeAt(0)));
}
function get(url, useNode, headers) {
return new Promise(resolve => {
const o = { url, timeout: 8000, headers: headers || {}};
if (useNode && node) o.node = node;
$httpClient.get(o, (error, response, data) => resolve(error? null: data));
});
}
function pick(obj, keys) { for (const k of keys) if (obj && obj[k]) return obj[k]; return "";}
function entryHost() {
const ni = params.nodeInfo;
if (ni && typeof ni === "object") {
const h = pick(ni, ["server", "host", "hostname", "address", "ip", "domain"]);
if (h) return String(h);
}
const s = typeof ni === "string"? ni: JSON.stringify(ni || "");
const m = s.match(/(?:server|host|hostname|address)["'=:\s]+([A-Za-z0-9._-]+)/i);
return m? m[1]: "";
}
function chainText() {
const c = params.proxyChainInfo;
if (!c) return "无中转（直连节点）";
if (typeof c === "string") return c;
try {
const arr = Array.isArray(c)? c: (c.chain || c.nodes || c.proxies);
if (arr && arr.length) return arr.map(x => typeof x === "string"? x: (x.name || x.node || JSON.stringify(x))).join(" ➟ ");
return JSON.stringify(c);
} catch (e) { return String(c);}
}
function risk(score) {
if (score == null) return "";
if (score <= 20) return "低风险";
if (score <= 50) return "中风险";
if (score <= 80) return "高风险";
return "极高风险";
}
(async () => {
const host = entryHost();
const [pureRaw, apiRaw, entryRaw] = await Promise.all([
get("https://my.ippure.com/v1/info", true, { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15"}),
get("http://ip-api.com/json?lang=zh-CN&fields=status,country,countryCode,regionName,city,zip,lat,lon,timezone,isp,org,as,query", true),
host? get("http://ip-api.com/json/" + encodeURIComponent(host) + "?lang=zh-CN&fields=status,country,countryCode,regionName,city,isp,org,query", false): Promise.resolve(null)
]);
let pure = null, api = null, entry = null;
try { pure = pureRaw && JSON.parse(pureRaw);} catch (e) {}
try { api = apiRaw && JSON.parse(apiRaw);} catch (e) {}
try { entry = entryRaw && JSON.parse(entryRaw);} catch (e) {}
let cz = null;
const exitIp = (pure && pure.ip) || (api && api.query);
if (exitIp) {
const b = await get("https://www.cz88.net/api/cz88/ip/base?ip=" + exitIp, false);
try { cz = b && JSON.parse(b).data;} catch (e) {}
}
const line = "--------------------------------------";
const L = [line, "<b>\u3010\u5165\u53e3\u3011</b>"];
L.push("节点: " + (node || "当前路由"));
if (params.policyGroup) L.push("策略组: " + params.policyGroup);
if (host) L.push("入口地址: " + host);
else L.push("入口地址: Loon 未提供（nodeInfo 无服务器字段）");
if (entry && entry.status === "success") {
L.push("入口 IP: " + (entry.query || "N/A"));
L.push("入口位置: " + flag(entry.countryCode) + " " + [entry.country, entry.regionName, entry.city].filter(Boolean).join(" - "));
if (entry.isp) L.push("入口运营商: " + entry.isp);
}
L.push("", "<b>\u3010\u4e2d\u8f6c\u3011</b>", "代理链: " + chainText(), "", "<b>\u3010\u51fa\u53e3\u3011</b>");
if (!pure &&!api) L.push("出口查询超时或失败");
else {
L.push("出口 IP: " + (exitIp || "N/A"));
const cc = (pure && pure.countryCode) || (api && api.countryCode);
const loc = api && api.country? [api.country, api.regionName, api.city].filter(Boolean).join(" - ")
: [cc, pure && pure.region, pure && pure.city].filter(Boolean).join(" - ");
L.push("出口位置: " + flag(cc) + " " + loc);
const isp = (api && api.isp) || (pure && pure.asOrganization);
if (isp) L.push("运营商 ISP: " + isp);
const org = (api && api.org) || (pure && pure.asOrganization);
if (org && org!== isp) L.push("组织: " + org);
const asn = (pure && pure.asn)? "AS" + pure.asn: (api && api.as);
if (asn) L.push("ASN: " + asn);
if (api && api.timezone) L.push("时区: " + api.timezone);
if (api && api.lat!= null) L.push("坐标: " + api.lat + ", " + api.lon);
if (pure && pure.isResidential!= null) L.push("类型: " + (pure.isResidential? "住宅网络 🏠": "数据中心 🏢") + "（IPPure）");
if (cz && cz.netWorkType) L.push("网络类型: " + cz.netWorkType + "（cz88）");
}
L.push("", "<b>\u3010\u7eaf\u51c0\u5ea6\u3011</b>");
let hasPurity = false;
if (pure && pure.fraudScore!= null) {
hasPurity = true;
L.push("欺诈分数: " + pure.fraudScore + " / 100（IPPure，越低越干净）");
L.push("纯净度: " + (100 - pure.fraudScore) + " / 100（按 100-欺诈分数换算）");
L.push("风险等级: " + risk(pure.fraudScore));
}
if (cz && cz.score!= null) { hasPurity = true; L.push("真人概率: " + cz.score + "（cz88 口径）");}
if (!hasPurity) L.push("纯净度数据未拿到（IPPure/cz88 无返回）");
L.push(line, "<font color=#CD5C5C><b>节点</b> \u279f " + (node || "当前路由") + "</font>");
const content = `<p style="text-align: center; font-family: -apple-system; font-size: large; font-weight: thin">` + L.join("</br>") + "</p>";
$done({ title: "节点详情", content });
})();
