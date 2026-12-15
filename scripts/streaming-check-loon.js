// 节点解锁查询（Loon 通用脚本，长按节点运行）v3
// 上游 KOP-XIAO streaming-ui-check.js（QX 版）完整查法移植：Dazn/Discovery+/Paramount+/Disney+/Netflix/ChatGPT/YouTube Premium
// 另加 Spotify/TikTok/Gemini/Claude/Prime Video/Hulu/Max/BBC iPlayer/巴哈姆特动画疯/AbemaTV，判定依据各服务公开页面地区字段/状态码/trace
// Loon $httpClient timeout 单位毫秒；结果 $done({title,content}) content 支持 HTML 排版（真机日志证实）
const params = (typeof $environment !== "undefined" && $environment.params) || {};
const node = params.node || params.policyGroup || "";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.61 Safari/537.36";
const arrow = " ➟ ";
function flag(cc) {
  if (!cc || cc.length !== 2) return "";
  cc = cc.toUpperCase();
  if (cc === "TW") return "🇹🇼";
  return String.fromCodePoint(...[...cc].map(c => 127397 + c.charCodeAt(0)));
}
function req(o) {
  return new Promise(resolve => {
    const opt = { url: o.url, timeout: o.timeout || 8000, headers: Object.assign({ "User-Agent": UA }, o.headers || {}) };
    if (node) opt.node = node;
    if (o.body) opt.body = o.body;
    if (o.noRedirect) opt["auto-redirect"] = false;
    $httpClient[o.method || "get"](opt, (error, response, data) => {
      if (error) resolve(null);
      else resolve({ status: response && response.status, headers: (response && response.headers) || {}, data: data || "" });
    });
  });
}
const ok = (name, cc) => "<b>" + name + ":</b> 支持" + (cc ? arrow + "⟦" + flag(cc) + "⟧" : "") + " 🎉";
const no = name => "<b>" + name + ":</b> 未支持 🚫";
const to = name => "<b>" + name + ":</b> 检测超时 🚦";
const fail = name => "<b>" + name + ":</b> 检测失败 ❗️";

// ---- 上游七项（判定照 KOP-XIAO）----
async function dazn() {
  const r = await req({ url: "https://startup.core.indazn.com/misl/v5/Startup", method: "post", timeout: 8000,
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/80.0.3987.87 Safari/537.36" },
    body: JSON.stringify({ LandingPageKey: "generic", Platform: "web", PlatformAttributes: {}, Manufacturer: "", PromoCode: "", Version: "2" }) });
  if (!r) return to("Dazn");
  if (r.status !== 200) return fail("Dazn");
  const m = r.data.match(/"GeolocatedCountry":"(.*?)"/);
  return m ? ok("Dazn", m[1]) : no("Dazn");
}
async function discovery() {
  const h = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/80.0.3987.87 Safari/537.36" };
  const t = await req({ url: "https://us1-prod-direct.discoveryplus.com/token?deviceId=dummy&realm=dplay&shortlived=true", headers: h, noRedirect: true });
  if (!t || t.status !== 200) return t ? fail("Discovery⁺") : to("Discovery⁺");
  let token; try { token = JSON.parse(t.data).data.attributes.token; } catch (e) { return fail("Discovery⁺"); }
  const r = await req({ url: "https://us1-prod-direct.discoveryplus.com/users/me", headers: Object.assign({}, h, { Cookie: "st=" + token }), noRedirect: true });
  if (!r) return to("Discovery⁺");
  try {
    const loc = JSON.parse(r.data).data.attributes.currentLocationTerritory;
    return loc === "us" ? ok("Discovery⁺", "US") : no("Discovery⁺");
  } catch (e) { return fail("Discovery⁺"); }
}
async function paramount() {
  const r = await req({ url: "https://www.paramountplus.com/", noRedirect: true });
  if (!r) return to("Paramount⁺");
  if (r.status === 200) return ok("Paramount⁺");
  if (r.status === 302) return no("Paramount⁺");
  return fail("Paramount⁺");
}
async function disney() {
  const home = await req({ url: "https://www.disneyplus.com/", headers: { "Accept-Language": "en" } });
  if (!home) return to("Disney⁺");
  if (home.status !== 200 || home.data.indexOf("not available in your region") !== -1) return no("Disney⁺");
  let region = (home.data.match(/Region: ([A-Za-z]{2})[\s\S]*?CNBL: ([12])/) || [])[1] || "";
  const r = await req({ url: "https://disney.api.edge.bamgrid.com/graph/v1/device/graphql", method: "post",
    headers: { "Accept-Language": "en", "Authorization": "ZGlzbmV5JmJyb3dzZXImMS4wLjA.Cu56AgSfBTDag5NiRA81oLHkDZfu5L3CKadnefEAY84", "Content-Type": "application/json" },
    body: JSON.stringify({ query: "mutation registerDevice($input: RegisterDeviceInput!) { registerDevice(registerDevice: $input) { grant { grantType assertion } } }",
      variables: { input: { applicationRuntime: "chrome", attributes: { browserName: "chrome", browserVersion: "94.0.4606", manufacturer: "apple", model: null, operatingSystem: "macintosh", operatingSystemVersion: "10.15.7", osDeviceIds: [] }, deviceFamily: "browser", deviceLanguage: "en", deviceProfile: "macosx" } } }) });
  if (!r) return to("Disney⁺");
  if (r.status !== 200) return no("Disney⁺");
  try {
    const sdk = JSON.parse(r.data).extensions.sdk;
    region = (sdk.session.location && sdk.session.location.countryCode) || region;
    if (sdk.session.inSupportedLocation === false || sdk.session.inSupportedLocation === "false")
      return "<b>Disney⁺:</b> 即将登陆" + arrow + "⟦" + flag(region) + "⟧ ⚠️";
    return ok("Disney⁺", region);
  } catch (e) { return region ? ok("Disney⁺", region) : fail("Disney⁺"); }
}
async function netflix() {
  const r = await req({ url: "https://www.netflix.com/title/81280792", timeout: 10000 });
  if (!r) return to("Netflix");
  if (r.status === 404) return "<b>Netflix:</b> 支持自制剧集 ⚠️";
  if (r.status === 403) return no("Netflix");
  if (r.status === 200) {
    const u = r.headers["X-Originating-URL"] || r.headers["x-originating-url"] || "";
    let region = u ? (u.split("/")[3] || "").split("-")[0] : "";
    if (!region || region === "title") region = "us";
    return "<b>Netflix:</b> 完整支持" + arrow + "⟦" + flag(region) + "⟧ 🎉";
  }
  return fail("Netflix");
}
const GPT_OK = ["AL","DZ","AD","AO","AG","AR","AM","AU","AT","AZ","BS","BD","BB","BE","BZ","BJ","BT","BA","BW","BR","BG","BF","CV","CA","CL","CO","KM","CR","HR","CY","DK","DJ","DM","DO","EC","SV","EE","FJ","FI","FR","GA","GM","GE","DE","GH","GR","GD","GT","GN","GW","GY","HT","HN","HU","IS","IN","ID","IQ","IE","IL","IT","JM","JP","JO","KZ","KE","KI","KW","KG","LV","LB","LS","LR","LI","LT","LU","MG","MW","MY","MV","ML","MT","MH","MR","MU","MX","MC","MN","ME","MA","MZ","MM","NA","NR","NP","NL","NZ","NI","NE","NG","MK","NO","OM","PK","PW","PA","PG","PE","PH","PL","PT","QA","RO","RW","KN","LC","VC","WS","SM","ST","SN","RS","SC","SL","SG","SK","SI","SB","ZA","ES","LK","SR","SE","CH","TH","TG","TO","TT","TN","TR","TV","UG","AE","US","UY","VU","ZM","BO","BN","CG","CZ","VA","FM","MD","PS","KR","TW","TZ","TL","GB"];
async function traceLoc() {
  const t = await req({ url: "https://chat.openai.com/cdn-cgi/trace", noRedirect: true });
  return t ? (t.data.match(/loc=([A-Z]{2})/) || [])[1] || "" : "";
}
async function chatgpt(loc) {
  const r = await req({ url: "https://chat.openai.com/", noRedirect: true });
  if (!r) return to("ChatGPT");
  if (JSON.stringify(r).indexOf("text/plain") !== -1 && r.status !== 200) return no("ChatGPT");
  if (!loc) loc = await traceLoc();
  return GPT_OK.indexOf(loc) !== -1 ? ok("ChatGPT", loc) : no("ChatGPT");
}
async function youtube() {
  const r = await req({ url: "https://www.youtube.com/premium" });
  if (!r) return to("YouTube Premium");
  if (r.status !== 200) return fail("YouTube Premium");
  if (r.data.indexOf("Premium is not available in your country") !== -1) return no("YouTube Premium");
  let region = (r.data.match(/"GL":"(.*?)"/) || [])[1] || (r.data.indexOf("www.google.cn") !== -1 ? "CN" : "US");
  return ok("YouTube Premium", region);
}
// ---- 扩充项 ----
async function spotify() {
  const r = await req({ url: "https://spclient.wg.spotify.com/signup/public/v1/account?validate=1&email=test@example.com" });
  if (!r) return to("Spotify");
  try { const cc = JSON.parse(r.data).country; return cc ? ok("Spotify", cc) : fail("Spotify"); }
  catch (e) { return fail("Spotify"); }
}
async function tiktok() {
  const r = await req({ url: "https://www.tiktok.com/" });
  if (!r) return to("TikTok");
  const m = r.data.match(/data-region="([a-z]{2})-/) || r.data.match(/"region":"([A-Z]{2})"/);
  if (r.status === 200 && m) return ok("TikTok", m[1]);
  return r.status === 200 ? ok("TikTok") : no("TikTok");
}
async function gemini(loc) {
  const r = await req({ url: "https://gemini.google.com/" });
  if (!r) return to("Gemini");
  if (/isn't currently supported|not available in your country|is not available/i.test(r.data)) return no("Gemini");
  return r.status === 200 ? ok("Gemini", loc) : fail("Gemini");
}
async function claude(loc) {
  const r = await req({ url: "https://claude.ai/" });
  if (!r) return to("Claude");
  if (/not available in your country|App unavailable/i.test(r.data)) return no("Claude");
  if (/Just a moment/i.test(r.data)) return "<b>Claude:</b> 无法判定（人机验证）" + (loc ? arrow + "⟦" + flag(loc) + "⟧" : "");
  return r.status === 200 ? ok("Claude", loc) : fail("Claude");
}
async function prime() {
  const r = await req({ url: "https://www.primevideo.com/" });
  if (!r) return to("Prime Video");
  if (/not available in your location|isn't available/i.test(r.data)) return no("Prime Video");
  const m = r.data.match(/"countryCode":"([A-Z]{2})"/);
  return r.status === 200 ? ok("Prime Video", m && m[1]) : fail("Prime Video");
}
async function hulu(loc) {
  const r = await req({ url: "https://www.hulu.com/" });
  if (!r) return to("Hulu");
  if (/not available in your region|only available in the/i.test(r.data)) return no("Hulu");
  return (loc === "US" || loc === "JP") && r.status === 200 ? ok("Hulu", loc) : no("Hulu");
}
async function max() {
  const r = await req({ url: "https://www.max.com/" });
  if (!r) return to("Max");
  const m = r.data.match(/"country":"([a-z]{2})"/);
  return r.status === 200 && m ? ok("Max", m[1]) : fail("Max");
}
async function bbc(loc) {
  const r = await req({ url: "https://www.bbc.co.uk/iplayer" });
  if (!r) return to("BBC iPlayer");
  return loc === "GB" && r.status === 200 ? ok("BBC iPlayer", "GB") : no("BBC iPlayer");
}
async function bahamut() {
  const r = await req({ url: "https://ani.gamer.com.tw/" });
  if (!r) return to("巴哈姆特动画疯");
  if (/動畫瘋|动画疯/.test(r.data) && !/系統異常|仅限|僅限/.test(r.data)) return ok("巴哈姆特动画疯", "TW");
  return no("巴哈姆特动画疯");
}
async function abema() {
  const r = await req({ url: "https://api.abema.io/v1/ip/check?device=android" });
  if (!r) return to("AbemaTV");
  try { const cc = JSON.parse(r.data).isoCountryCode; return cc === "JP" ? ok("AbemaTV", "JP") : no("AbemaTV") + (cc ? arrow + "⟦" + flag(cc) + "⟧" : ""); }
  catch (e) { return fail("AbemaTV"); }
}
(async () => {
  const loc = await traceLoc();
  const [dz, dc, pm, dn, nf, gpt, yt, sp, tt, gm, cl, pv, hu, mx, bb, ba, ab] = await Promise.all([
    dazn(), discovery(), paramount(), disney(), netflix(), chatgpt(loc), youtube(),
    spotify(), tiktok(), gemini(loc), claude(loc), prime(), hulu(loc), max(), bbc(loc), bahamut(), abema()
  ]);
  const line = "--------------------------------------";
  const rows = [dz, dc, pm, dn, nf, gpt, yt, sp, tt, gm, cl, pv, hu, mx, bb, ba, ab];
  const content = `<p style="text-align: center; font-family: -apple-system; font-size: large; font-weight: thin">` + line + "</br>" + rows.join("</br></br>") + "</br>" + line + "</br>" + `<font color=#CD5C5C><b>节点</b> ➟ ` + (node || "当前路由") + "</font></p>";
  $done({ title: "节点解锁查询", content });
})();
