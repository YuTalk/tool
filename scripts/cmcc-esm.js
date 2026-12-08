// 中国移动签到（Egern ESM 版）
// 原版：MaYIHEI/paperclip app/cmcc/cmcc.js 2026-10-28.r12（Surge/Loon/Stash/QX 写法）
// 改写：只翻运行环境，抓登录、续登、查积分、签到逻辑照原版；整段 Env 兼容层已删，
//   存取改走 ctx.storage，通知改走 ctx.notify，网络请求改走 ctx.http，
//   入口改成 export default async function(ctx)。
// 定时签到由模块里的 schedule 条目触发（cron 20 8 * * *，见 module/egern/ChinaMobile.yaml）；
// 补签入口 http://1.1.1.1/checkin/cmcc 跑完签到后把状态当响应返回，与原版一致。
// 注意：本脚本与仓库已有的 10086 话费查询模块
//   module/stash/china-mobile-hark-stash-all-in-one.stoverride 抓同一批登录凭证、
//   命中同一批 autoLogin / getScoreQuery / doPrize 请求，两边不要同时启用。
/**
 * 中国移动 · 中国移动 APP「签到赢好礼」每日签到
 *
 * 抓取:先划掉后台的「中国移动」APP 再重新打开 → 进「签到赢好礼」点一次签到,自动抓登录凭证 + 积分信封 + 签到标识
 * 签到:cron 每天自动用登录凭证静默续登并签到,顺带查积分;凭证长期有效,免短信
 *
 * @Author: MaYIHEI <https://github.com/MaYIHEI/paperclip>
 * @Channel: Telegram 频道 https://t.me/mayihei
 * @Version: 2026-10-28.r12
 * @Updated: 2026-10-28
 *
 * ===== Loon =====
 * [MITM]
 * hostname = client.app.coc.10086.cn, clientaccess.10086.cn, h5.bj.10086.cn
 * [Script]
 * request if ${url} ~= /^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/[LD]N\/uam(onekey|randcode)login\/autoLogin/i then script("https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js") with tag="中国移动 Cookie", img_url="https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/cmcc.png", requires_body=true
 * request if ${url} ~= /^https:\/\/clientaccess\.10086\.cn\/biz-orange\/BN\/scoreQueryService\/getScoreQuery/i then script("https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js") with tag="中国移动 Cookie", img_url="https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/cmcc.png", requires_body=true
 * request if ${url} ~= /^https:\/\/h5\.bj\.10086\.cn\/ActSignIn2023\/doPrize/i then script("https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js") with tag="中国移动 Cookie", img_url="https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/cmcc.png"
 * cron "20 8 * * *" then script("https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js") with tag="中国移动签到", img_url="https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/cmcc.png"
 *
 * ===== Surge =====
 * [MITM]
 * hostname = %APPEND% client.app.coc.10086.cn, clientaccess.10086.cn, h5.bj.10086.cn
 * [Script]
 * 中国移动 Cookie = type=http-request,pattern=^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/[LD]N\/uam(onekey|randcode)login\/autoLogin,requires-body=true,max-size=0,script-path=https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js,img-url=https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/cmcc.png
 * 中国移动 Cookie 2 = type=http-request,pattern=^https:\/\/clientaccess\.10086\.cn\/biz-orange\/BN\/scoreQueryService\/getScoreQuery,requires-body=true,max-size=0,script-path=https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js,img-url=https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/cmcc.png
 * 中国移动 Cookie 3 = type=http-request,pattern=^https:\/\/h5\.bj\.10086\.cn\/ActSignIn2023\/doPrize,requires-body=false,max-size=0,script-path=https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js,img-url=https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/cmcc.png
 * 中国移动签到 = type=cron,cronexp=20 8 * * *,timeout=60,script-path=https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js,img-url=https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/cmcc.png
 *
 * ===== Quantumult X =====
 * [MITM]
 * hostname = client.app.coc.10086.cn, clientaccess.10086.cn, h5.bj.10086.cn
 * [rewrite_local]
 * ^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/[LD]N\/uam(onekey|randcode)login\/autoLogin url script-request-body https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js
 * ^https:\/\/clientaccess\.10086\.cn\/biz-orange\/BN\/scoreQueryService\/getScoreQuery url script-request-body https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js
 * ^https:\/\/h5\.bj\.10086\.cn\/ActSignIn2023\/doPrize url script-request-header https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js
 * [task_local]
 * 20 8 * * * https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/cmcc/cmcc.js, tag=中国移动签到, img-url=https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/cmcc.png, enabled=true
 *
 * ===== Stash =====
 * cron:
 *   script:
 *     - name: 中国移动签到
 *       cron: '20 8 * * *'
 *       timeout: 60
 * http:
 *   mitm:
 *     - "client.app.coc.10086.cn"
 *     - "clientaccess.10086.cn"
 *     - "h5.bj.10086.cn"
 *   script:
 *     - match: ^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/[LD]N\/uam(onekey|randcode)login\/autoLogin
 *       name: 中国移动 Cookie
 *       type: request
 *       require-body: true
 *     - match: ^https:\/\/clientaccess\.10086\.cn\/biz-orange\/BN\/scoreQueryService\/getScoreQuery
 *       name: 中国移动 Cookie 2
 *       type: request
 *       require-body: true
 *     - match: ^https:\/\/h5\.bj\.10086\.cn\/ActSignIn2023\/doPrize
 *       name: 中国移动 Cookie 3
 *       type: request
 *       require-body: false
 */

// ---- Egern 运行环境小助手（只用 ctx.*）----
// 原 Env 兼容层（持久化存储、HTTP 客户端、通知、结束回调等多客户端分支）已删。
function getdata(ctx, key) { try { const v = ctx.storage.get(key); return v == null ? null : v; } catch (e) { return null; } }
function setdata(ctx, key, value) { try { ctx.storage.set(key, String(value)); } catch (e) {} }
function isMerge(ctx) { const e = (ctx && ctx.env) || {}; return e.merge === true || e.merge === "true"; }
function notify(ctx, title, subtitle, body) {
  if (isMerge(ctx)) { console.log([title, subtitle, body].filter((x) => typeof x === "string" && x).join("\n")); return; }
  try { ctx.notify({ title: title || "", subtitle: subtitle || "", body: body || "" }); } catch (e) {}
}
function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function post(ctx, opt) {
  try {
    const resp = await ctx.http.post(opt.url, { headers: opt.headers || {}, body: opt.body });
    const data = await resp.text();
    return { err: null, status: resp.status, headers: resp.headers, data };
  } catch (e) { return { err: e, status: 0, headers: {}, data: "" }; }
}
async function httpGet(ctx, opt) {
  try {
    const resp = await ctx.http.get(opt.url, { headers: opt.headers || {} });
    const data = await resp.text();
    return { err: null, status: resp.status, headers: resp.headers, data };
  } catch (e) { return { err: e, status: 0, headers: {}, data: "" }; }
}
function isDebug(ctx) { const e = (ctx && ctx.env) || {}; return e.debug === true || e.debug === "true" || getdata(ctx, "cmcc_debug") === "true"; }


const SCRIPT_VERSION = "2026-10-28.r12"; // 改一次 +1,确认拉到最新版


const K_LOGIN = "cmcc_login";    // 登录信封数组(JSON 数组,每元素一个账号;单一数据源)
const K_SCORE = "cmcc_score";
const K_CONSTID = "cmcc_constid";
const K_STATUS = "cmcc_status";

const HOST_LOGIN = "client.app.coc.10086.cn";
const HOST_BIZ = "clientaccess.10086.cn";
const P_AUTOLOGIN = "/biz-orange/LN/uamrandcodelogin/autoLogin";
const P_SCORE = "/biz-orange/BN/scoreQueryService/getScoreQuery";
const P_BIGNET = "/leadeon-abilityopen-biz/BN/obtainToken/getBigNetToken";
const H5_HOST = "h5.bj.10086.cn";
const P_UNITOKEN = "/ActivityUnifyLogin/uniTokenValidateH5";
const P_DOPRIZE = "/ActSignIn2023/doPrize/JT/ActSignIn2023JT";
const SIGN_SRCID = "026033";
const SIGN_H5URL = "https://h5.bj.10086.cn/cmcc_app/checkin/index.html#/index";
const H5_REFERER = "https://h5.bj.10086.cn/cmcc_app/checkin/index.html";
const H5_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const SALT = "Leadeon/SecurityOrganization";
const LK = "tVkdaRWRY0ZkV1Vr", LSK = "RYV0hCV1lV25KYVJ", LIV = "VjFSQ1ZtVkQxRTlQ";
const BK = "bAIgvwAuA4tbDr9d", BSK = "GS7VelkJl5IT1uwQ", BIV = "9791027341711819";
const TK = "bAIgvwAuA4tbDr9d", TIV = "9791027341711819";





const decBiz = (data) => { for (const kv of [[BSK, BIV], [LSK, LIV]]) { try { const x = decStr(data || "", kv[0], kv[1]); if (/^\s*[{[]/.test(x)) return x; } catch (e) {} } return ""; };
const peelJson = (s) => { s = String(s || ""); if (/^\s*[{[]/.test(s)) return s; try { const p = u8s(b64dec(s)); if (/^\s*[{[]/.test(p)) return p; } catch (e) {} return s; };
const maskPhone = (p) => (p && p.length === 11 ? p.slice(0, 3) + "****" + p.slice(7) : p || "");
const saveStatus = (ctx, s, msg, asset) => checkinReport(ctx, K_STATUS, { s, msg, asset }, { name: "中国移动", author: "MaYIHEI", run: "http://1.1.1.1/checkin/cmcc", open: "https://apps.apple.com/app/id583700738" });

// 转发会话 cookie
function pickCookie(headers) {
  let raws = [];
  if (headers && typeof headers.getAll === "function") raws = headers.getAll("set-cookie") || [];
  else if (headers && typeof headers.get === "function") { const v = headers.get("set-cookie"); if (v) raws = [v]; }
  else if (headers) { for (const k in headers) if (k.toLowerCase() === "set-cookie") raws = Array.isArray(headers[k]) ? headers[k] : [String(headers[k])]; }
  const raw = raws.join("; ");
  const pick = (name) => { const m = raw.match(new RegExp(name + "=([^;,\\s]+)")); return m ? name + "=" + m[1] : ""; };
  return ["JSESSIONID", "UID", "ticketID"].map(pick).filter(Boolean).join("; ");
}

function headersFor(host, path, J, sid, qen) {
  const t = String(Date.now()), n = nonce8();
  const o = JSON.parse(J);
  const xk = o.xk || "";
  const ua = "ChinaMobile/" + (o.cv || "12.5.6") + " (iPhone; iOS " + (o.sv || "26.1") + "; Scale/3.00)"; // 跟随抓取时的 App 版本
  const xs = md5hex("https://" + host + path + "_" + J + "_" + SALT);
  const xtoken = encB64(xk + "_" + path + "_" + t + "_" + n, TK, TIV);
  const xsign = md5hex(xtoken + "_" + t + "_" + n + "_" + sid);
  return { "Content-Type": "application/Json", "User-Agent": ua, "x-qen": qen, "x-time": t, "x-nonce": n, "xs": xs, "x-token": xtoken, "x-sign": xsign };
}

// cmcc_login 存 JSON 数组;兼容旧的单对象字符串(当 1 个账号)
function loadAccounts(ctx) {
  const raw = getdata(ctx, K_LOGIN);
  if (!raw) return [];
  try { const p = JSON.parse(raw); if (Array.isArray(p)) return p.filter(Boolean); } catch (e) {}
  return [raw];
}
const telOf = (J) => { try { return JSON.parse(J).tel || ""; } catch (e) { return ""; } };
const bizFromLogin = (J) => { const lo = JSON.parse(J); return JSON.stringify(Object.assign({}, lo, { reqBody: { cellNum: lo.tel } })); };

// ---------- 抓取(http-request)----------
async function capture(ctx) {
  if (ctx.request.method === "OPTIONS") { return undefined; }
  try {
    const url = ctx.request.url, body = ctx.request.body == null ? "" : await ctx.request.text();
    if (/uam(onekey|randcode)login\/autoLogin/.test(url)) {
      const J = decStr(body, LK, LIV);
      const obj = JSON.parse(J);
      if (!obj.xk) throw new Error("登录信封缺 xk");
      const tel = obj.tel || "";
      const old = loadAccounts(ctx).find((x) => telOf(x) === tel);
      // 同账号凭证没变(小组件等续登请求也会命中),不覆盖、不清签到记录、不弹通知
      if (old && JSON.parse(old).xk === obj.xk) { console.log("[INFO] 登录凭证未变化,跳过"); return undefined; }
      const arr = loadAccounts(ctx).filter((x) => telOf(x) !== tel);
      arr.push(J);
      setdata(ctx, K_LOGIN, JSON.stringify(arr));
      setdata(ctx, K_STATUS, "");
      notify(ctx, "中国移动", "✅ 中国移动 Cookie 获取成功", `账号 ${maskPhone(tel)}(共 ${arr.length} 个)`);
      console.log("[INFO] 登录信封已保存,共 " + arr.length + " 个账号");
    } else if (/ActSignIn2023\/doPrize/.test(url)) {
      const m = url.match(/[?&]constid=([^&]+)/);
      if (m) { setdata(ctx, K_CONSTID, decodeURIComponent(m[1])); notify(ctx, "中国移动", "✅ 中国移动 Cookie 获取成功", "签到标识已保存"); console.log("[INFO] 签到设备标识已保存"); }
    }
  } catch (e) {
    console.log("[ERROR] 抓取失败: " + (e.message || e));
    if (isDebug(ctx)) notify(ctx, "中国移动", "⚠️ Cookie 抓取失败", String(e.message || e));
  }
  return undefined;
}

// ---------- 续登,返回会话 cookie ----------
async function refresh(ctx, saved) {
  const lo = JSON.parse(saved);
  lo.reqBody = Object.assign({}, lo.reqBody, { cellNum: cellNumFor(lo.tel), sysTime: String(Math.floor(Date.now() / 1000)) });
  const loginJ = JSON.stringify(lo);
  // 显式带会话 cookie 并按它签名,避免客户端自动回带上次的会话导致签名不符
  const sid = [8, 4, 4, 4, 12].map((n) => Array.from({ length: n }, () => ((Math.random() * 16) | 0).toString(16)).join("")).join("-");
  const h = headersFor(HOST_LOGIN, P_AUTOLOGIN, loginJ, sid, "14");
  h["Cookie"] = "JSESSIONID=" + sid;
  const r = await post(ctx, { url: "https://" + HOST_LOGIN + P_AUTOLOGIN, headers: h, body: encB64(loginJ, LK, LIV) });
  const out = JSON.parse(decStr(r.data || "", LSK, LIV) || "{}");
  if (isDebug(ctx)) console.log("[DEBUG] autoLogin " + (out.retCode || r.status) + " " + (out.retDesc || ""), "[DEBUG] req " + JSON.stringify(h), "[DEBUG] resp " + r.status + " " + JSON.stringify(r.headers));
  if (out.retCode !== "000000") throw new Error(`续登失败 ${out.retDesc || ""} [${out.retCode || r.status}]`);
  const cookie = pickCookie(r.headers);
  if (!cookie) throw new Error("续登未返回会话");
  return cookie;
}

// ---------- 查积分 ----------
async function queryPoints(ctx, cookie, loginJ) {
  const J = bizFromLogin(loginJ);
  const sid = (cookie.match(/JSESSIONID=([^;]+)/) || [, ""])[1];
  const h = headersFor(HOST_BIZ, P_SCORE, J, sid, "2");
  h["Cookie"] = cookie;
  const r = await post(ctx, { url: "https://" + HOST_BIZ + P_SCORE, headers: h, body: encB64(J, BK, BIV) });
  const out = JSON.parse(decStr(r.data || "", BSK, BIV) || "{}");
  if (isDebug(ctx)) console.log("[DEBUG] getScoreQuery " + (out.retCode || r.status) + " " + (out.retDesc || ""));
  if (out.retCode !== "000000") return { err: `${out.retDesc || ""} [${out.retCode || r.status}]` };
  return { point: out.rspBody && out.rspBody.pointValue };
}

// ---------- 签到赢好礼 ----------
async function sign(ctx, cookie, loginJ) {
  const constid = getdata(ctx, K_CONSTID);
  if (!constid) return { skip: true };
  const jsid = (cookie.match(/JSESSIONID=([^;]+)/) || [, ""])[1];
  const lo = JSON.parse(loginJ);
  const gJ = JSON.stringify(Object.assign({}, lo, { reqBody: { sourceid: SIGN_SRCID, appId: "", url: SIGN_H5URL, cellNum: lo.tel } }));
  const gh = headersFor(HOST_LOGIN, P_BIGNET, gJ, jsid, "14"); gh["Cookie"] = cookie;
  const gr = await post(ctx, { url: "https://" + HOST_LOGIN + P_BIGNET, headers: gh, body: encB64(gJ, LK, LIV) });
  const gout = JSON.parse(decBiz(gr.data) || "{}");
  if (isDebug(ctx)) console.log("[DEBUG] getBigNetToken " + (gout.retCode || gr.status));
  const sso = gout.rspBody && gout.rspBody.token;
  if (!sso) throw new Error(`取签到令牌失败 [${gout.retCode || gr.status}]`);
  const ur = await httpGet(ctx, { url: "https://" + H5_HOST + P_UNITOKEN + "?token=" + encodeURIComponent(sso), headers: { "User-Agent": H5_UA, "Referer": H5_REFERER } });
  const uout = JSON.parse(peelJson(ur.data) || "{}");
  const h5tok = uout.token;
  if (!h5tok) throw new Error("H5 登录失败");
  const q = "?token=" + encodeURIComponent(h5tok) + "&type=sign&constid=" + encodeURIComponent(constid) + "&transactionid=" + Date.now();
  const dr = await post(ctx, { url: "https://" + H5_HOST + P_DOPRIZE + q, headers: { "User-Agent": H5_UA, "Referer": H5_REFERER, "Content-Type": "application/json" }, body: "" });
  const dout = JSON.parse(peelJson(dr.data) || "{}");
  if (isDebug(ctx)) console.log("[DEBUG] doPrize " + JSON.stringify(dout).slice(0, 140));
  if (dout.result === 0) {
    const p0 = (dout.prizelist && dout.prizelist[0]) || {};
    return { ok: true, prize: p0.prizeName || p0.prizeDesc || "" };
  }
  if (dout.result === -114 || /已经?签到|已签到|重复签到/.test(dout.errmsg || "")) return { ok: true, already: true };
  return { ok: false, msg: dout.errmsg || dout.resultDesc || ("result=" + dout.result) };
}

// 单账号一行结果文案
function lineFor(r) {
  const who = r.tel ? maskPhone(r.tel) : "账号";
  if (r.err) return `${who}: 异常 ${r.err}`;
  let s;
  if (r.sg.skip) s = "签到待配置";
  else if (r.sg.already) s = "今日已签到";
  else if (r.sg.ok) s = r.sg.prize ? `签到成功 获得 ${r.sg.prize}` : "签到成功";
  else s = `签到失败 ${r.sg.msg}`;
  const pt = (r.pts && !r.pts.err && r.pts.point != null) ? ` · 积分 ${r.pts.point}` : "";
  return `${who}: ${s}${pt}`;
}

async function main(ctx) {
  if ((ctx.env && (ctx.env.clear === "true" || ctx.env.clear === true)) || getdata(ctx, "cmcc_clear") === "true" || getdata(ctx, "cmcc_clear") === true) {
    setdata(ctx, K_LOGIN, ""); setdata(ctx, K_SCORE, ""); setdata(ctx, K_CONSTID, ""); setdata(ctx, K_STATUS, ""); setdata(ctx, "cmcc_clear", "false");
    notify(ctx, "中国移动", "", "✅ 已清除登录凭证"); return;
  }
  const accounts = loadAccounts(ctx);
  if (!accounts.length) { saveStatus(ctx, "none", "缺登录凭证"); notify(ctx, "⚠️ 中国移动", "缺少登录凭证", "划掉后台的中国移动 APP 重新打开,触发抓取后再运行"); return; }

  const results = [];
  for (let i = 0; i < accounts.length; i++) {
    const loginJ = accounts[i], tel = telOf(loginJ);
    if (i > 0) await await wait(2000); // 多账号间隔,避免频繁登录触发风控
    try {
      const cookie = await refresh(ctx, loginJ);
      const sg = await sign(ctx, cookie, loginJ);
      const pts = await queryPoints(ctx, cookie, loginJ);
      results.push({ tel, sg, pts });
    } catch (e) {
      results.push({ tel, err: String(e.message || e) });
    }
  }

  const lines = results.map(lineFor);
  const allOk = results.every((r) => !r.err && r.sg && r.sg.ok);
  const state = allOk ? "ok" : (results.some((r) => r.err || (r.sg && !r.sg.ok && !r.sg.skip)) ? "fail" : "cookie");
  const title = allOk ? "✅ 中国移动签到" : "⚠️ 中国移动签到";
  const pts = results.length === 1 && results[0].pts; // 多账号的积分不合并,只在单账号时记
  saveStatus(ctx, state, lines.join(" | "), pts && !pts.err && pts.point != null ? `积分 ${pts.point}` : undefined);
  notify(ctx, title, results.length > 1 ? `${results.length} 个账号` : "", lines.join("\n"));
}

// ==================== 工具函数 ====================
function u8(s){if(s instanceof Uint8Array)return s;const o=[];for(let i=0;i<s.length;i++){let c=s.charCodeAt(i);if(c>=0xd800&&c<0xdc00&&i+1<s.length){const d=s.charCodeAt(i+1);if(d>=0xdc00&&d<0xe000){c=0x10000+((c-0xd800)<<10)+(d-0xdc00);i++;}}if(c<0x80)o.push(c);else if(c<0x800)o.push(0xc0|(c>>6),0x80|(c&63));else if(c<0x10000)o.push(0xe0|(c>>12),0x80|((c>>6)&63),0x80|(c&63));else o.push(0xf0|(c>>18),0x80|((c>>12)&63),0x80|((c>>6)&63),0x80|(c&63));}return new Uint8Array(o);}
function u8s(b){let s='';for(let i=0;i<b.length;){const c=b[i++];let cp;if(c<0x80)cp=c;else if(c<0xe0)cp=((c&31)<<6)|(b[i++]&63);else if(c<0xf0)cp=((c&15)<<12)|((b[i++]&63)<<6)|(b[i++]&63);else cp=((c&7)<<18)|((b[i++]&63)<<12)|((b[i++]&63)<<6)|(b[i++]&63);if(cp>0xffff){cp-=0x10000;s+=String.fromCharCode(0xd800+(cp>>10),0xdc00+(cp&1023));}else s+=String.fromCharCode(cp);}return s;}
function toHex(b){let s='';for(let i=0;i<b.length;i++)s+=b[i].toString(16).padStart(2,'0');return s;}
const B64A='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function b64(b){let s='',i=0;for(;i+2<b.length;i+=3){const n=(b[i]<<16)|(b[i+1]<<8)|b[i+2];s+=B64A[(n>>18)&63]+B64A[(n>>12)&63]+B64A[(n>>6)&63]+B64A[n&63];}if(i<b.length){const n=(b[i]<<16)|((i+1<b.length?b[i+1]:0)<<8);s+=B64A[(n>>18)&63]+B64A[(n>>12)&63]+(i+1<b.length?B64A[(n>>6)&63]:'=')+'=';}return s;}
function b64dec(s){s=String(s).replace(/[^A-Za-z0-9+/]/g,'');const out=[];let buf=0,bits=0;for(const ch of s){buf=(buf<<6)|B64A.indexOf(ch);bits+=6;if(bits>=8){bits-=8;out.push((buf>>bits)&0xff);}}return new Uint8Array(out);}
function md5(input){const msg=u8(input);const S=[7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];const K=[];for(let i=0;i<64;i++)K[i]=Math.floor(Math.abs(Math.sin(i+1))*4294967296)>>>0;let a0=0x67452301,b0=0xefcdab89,c0=0x98badcfe,d0=0x10325476;const ml=msg.length,withOne=ml+1,total=withOne+((56-withOne%64+64)%64)+8,m=new Uint8Array(total);m.set(msg);m[ml]=0x80;const bitLen=ml*8,dv=new DataView(m.buffer);dv.setUint32(total-8,bitLen>>>0,true);dv.setUint32(total-4,Math.floor(bitLen/4294967296)>>>0,true);for(let off=0;off<total;off+=64){const M=[];for(let i=0;i<16;i++)M[i]=dv.getUint32(off+i*4,true);let A=a0,B=b0,C=c0,D=d0;for(let i=0;i<64;i++){let F,g;if(i<16){F=(B&C)|(~B&D);g=i;}else if(i<32){F=(D&B)|(~D&C);g=(5*i+1)%16;}else if(i<48){F=B^C^D;g=(3*i+5)%16;}else{F=C^(B|~D);g=(7*i)%16;}F=(F+A+K[i]+M[g])>>>0;A=D;D=C;C=B;const rot=(F<<S[i])|(F>>>(32-S[i]));B=(B+rot)>>>0;}a0=(a0+A)>>>0;b0=(b0+B)>>>0;c0=(c0+C)>>>0;d0=(d0+D)>>>0;}const out=new Uint8Array(16),o=new DataView(out.buffer);o.setUint32(0,a0,true);o.setUint32(4,b0,true);o.setUint32(8,c0,true);o.setUint32(12,d0,true);return out;}
const md5hex=x=>toHex(md5(x));
const ASB=(()=>{const s=new Uint8Array(256);let p=1,q=1;do{p=p^(p<<1)^((p&0x80)?0x11b:0);p&=0xff;q^=q<<1;q^=q<<2;q^=q<<4;q&=0xff;if(q&0x80)q^=0x09;const x=q^((q<<1)|(q>>>7))^((q<<2)|(q>>>6))^((q<<3)|(q>>>5))^((q<<4)|(q>>>4));s[p]=(x^0x63)&0xff;}while(p!==1);s[0]=0x63;return s;})();
const AISB=(()=>{const inv=new Uint8Array(256);for(let i=0;i<256;i++)inv[ASB[i]]=i;return inv;})();
function xt(a){return ((a<<1)^((a&0x80)?0x11b:0))&0xff;}
function mul(a,b){let r=0;for(let i=0;i<8;i++){if(b&1)r^=a;const hi=a&0x80;a=(a<<1)&0xff;if(hi)a^=0x1b;b>>=1;}return r&0xff;}
function expand128(key){const Nk=4,Nr=10,w=new Uint8Array(16*(Nr+1));w.set(key);const rcon=[0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];let i=Nk;const t=new Uint8Array(4);while(i<4*(Nr+1)){for(let k=0;k<4;k++)t[k]=w[(i-1)*4+k];if(i%Nk===0){const tmp=t[0];t[0]=ASB[t[1]]^rcon[i/Nk-1];t[1]=ASB[t[2]];t[2]=ASB[t[3]];t[3]=ASB[tmp];}for(let k=0;k<4;k++)w[i*4+k]=w[(i-Nk)*4+k]^t[k];i++;}return {w,Nr};}
function encBlock(st,w,Nr){const s=st.slice();for(let k=0;k<16;k++)s[k]^=w[k];for(let r=1;r<Nr;r++){for(let k=0;k<16;k++)s[k]=ASB[s[k]];shiftRows(s);mixCols(s);for(let k=0;k<16;k++)s[k]^=w[r*16+k];}for(let k=0;k<16;k++)s[k]=ASB[s[k]];shiftRows(s);for(let k=0;k<16;k++)s[k]^=w[Nr*16+k];return s;}
function decBlock(st,w,Nr){const s=st.slice();for(let k=0;k<16;k++)s[k]^=w[Nr*16+k];for(let r=Nr-1;r>=1;r--){invShiftRows(s);for(let k=0;k<16;k++)s[k]=AISB[s[k]];for(let k=0;k<16;k++)s[k]^=w[r*16+k];invMixCols(s);}invShiftRows(s);for(let k=0;k<16;k++)s[k]=AISB[s[k]];for(let k=0;k<16;k++)s[k]^=w[k];return s;}
function shiftRows(s){const t=[s[0],s[5],s[10],s[15],s[4],s[9],s[14],s[3],s[8],s[13],s[2],s[7],s[12],s[1],s[6],s[11]];for(let i=0;i<16;i++)s[i]=t[i];}
function invShiftRows(s){const t=[s[0],s[13],s[10],s[7],s[4],s[1],s[14],s[11],s[8],s[5],s[2],s[15],s[12],s[9],s[6],s[3]];for(let i=0;i<16;i++)s[i]=t[i];}
function mixCols(s){for(let c=0;c<4;c++){const o=c*4,a0=s[o],a1=s[o+1],a2=s[o+2],a3=s[o+3];s[o]=xt(a0)^(xt(a1)^a1)^a2^a3;s[o+1]=a0^xt(a1)^(xt(a2)^a2)^a3;s[o+2]=a0^a1^xt(a2)^(xt(a3)^a3);s[o+3]=(xt(a0)^a0)^a1^a2^xt(a3);}}
function invMixCols(s){for(let c=0;c<4;c++){const o=c*4,a0=s[o],a1=s[o+1],a2=s[o+2],a3=s[o+3];s[o]=mul(a0,14)^mul(a1,11)^mul(a2,13)^mul(a3,9);s[o+1]=mul(a0,9)^mul(a1,14)^mul(a2,11)^mul(a3,13);s[o+2]=mul(a0,13)^mul(a1,9)^mul(a2,14)^mul(a3,11);s[o+3]=mul(a0,11)^mul(a1,13)^mul(a2,9)^mul(a3,14);}}
function aesCbcEnc(plainBytes,keyText,ivText){const {w,Nr}=expand128(u8(keyText)),iv=u8(ivText),pad=16-(plainBytes.length%16),buf=new Uint8Array(plainBytes.length+pad);buf.set(plainBytes);for(let i=plainBytes.length;i<buf.length;i++)buf[i]=pad;const out=new Uint8Array(buf.length);let prev=iv;for(let i=0;i<buf.length;i+=16){const blk=buf.subarray(i,i+16).slice();for(let k=0;k<16;k++)blk[k]^=prev[k];const ct=encBlock(blk,w,Nr);out.set(ct,i);prev=ct;}return out;}
function aesCbcDec(cipherBytes,keyText,ivText){const {w,Nr}=expand128(u8(keyText)),iv=u8(ivText),out=new Uint8Array(cipherBytes.length);let prev=iv;for(let i=0;i<cipherBytes.length;i+=16){const blk=cipherBytes.subarray(i,i+16),pt=decBlock(blk.slice(),w,Nr);for(let k=0;k<16;k++)pt[k]^=prev[k];out.set(pt,i);prev=blk;}const pad=out[out.length-1];return out.slice(0,out.length-(pad>0&&pad<=16?pad:0));}
const encB64=(plainStr,keyText,ivText)=>b64(aesCbcEnc(u8(plainStr),keyText,ivText));
const decStr=(b64str,keyText,ivText)=>u8s(aesCbcDec(b64dec(b64str),keyText,ivText));
const RSA_N=BigInt("0x968e9acf9e59b4e2e1bb24266ee39043788a45f788ecdc5c971f4964c3267cf20afd3b7f029b68a9a9b65d77d0306b8319df0c174f3dd82ef3894a6c38e23634f6095a81901ad7e6650911c0910f12c7de50a6fcee3ae3563cc5985c46a965db2af49e94f69b62f67ff3d5c0f79782572375e5f8b44aa43c0ca6d48e8a969beb");
function modpow(b,e,m){let r=1n;b%=m;while(e>0n){if(e&1n)r=(r*b)%m;e>>=1n;b=(b*b)%m;}return r;}
function cellNumFor(tel){const d=new Date(),p=x=>String(x).padStart(2,'0');const m=u8('leadeon'+tel+d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+p(d.getHours())+p(d.getMinutes())+p(d.getSeconds()));const eb=[0,2];while(eb.length<128-m.length-1)eb.push(1+Math.floor(Math.random()*255));eb.push(0,...m);const h=modpow(BigInt('0x'+toHex(eb)),65537n,RSA_N).toString(16).padStart(256,'0');const o=new Uint8Array(128);for(let i=0;i<128;i++)o[i]=parseInt(h.substr(i*2,2),16);return b64(o);}
function nonce8(){let s='';for(let i=0;i<8;i++)s+=Math.floor(Math.random()*10);return s;}

// 签到状态协议 v1:写本次结果,并把自己登记进公共索引 checkin_registry(Loon/Surge/QX/Stash 通用,不依赖 Env)
function checkinReport(ctx, key, rec, info) {
  const read = (k) => getdata(ctx, k);
  const write = (v, k) => setdata(ctx, k, v);
  const registry = () => { try { return JSON.parse(read("checkin_registry") || "{}") || {}; } catch (e) { return {}; } };
  write(JSON.stringify(Object.assign({ v: 1, t: Date.now(), name: info.name, author: info.author }, rec)), key);
  const reg = registry();
  if (JSON.stringify(reg[key]) === JSON.stringify(info)) return;
  reg[key] = info;
  write(JSON.stringify(reg), "checkin_registry");
  if (!registry()[key]) console.log(`[checkin] ${key} 登记没写上,下次运行再补`);
}

// ==================== 入口 ====================
export default async function(ctx) {
  console.log(`[INFO] 脚本版本 ${SCRIPT_VERSION}`);
  const isCheckinRun = !!(ctx.request && /^http:\/\/1\.1\.1\.1\/checkin\//.test(ctx.request.url || ""));
  if (ctx.request && !isCheckinRun) {
    await capture(ctx);
    return undefined;
  }
  try {
    await main(ctx);
  } catch (e) {
    console.log("[ERROR] " + (e.message || e));
    if (e.message === "NO_COOKIE") { saveStatus(ctx, "none", "缺登录凭证"); notify(ctx, "⚠️ 中国移动", "缺少登录凭证", "划掉后台的中国移动 APP 重新打开,触发抓取后再运行"); }
    else { saveStatus(ctx, "fail", String(e.message || e)); notify(ctx, "⚠️ 中国移动", "续登/查询异常", String(e.message || e)); }
  }
  if (isCheckinRun) {
    return ctx.respond({ status: 200, headers: { "Content-Type": "application/json; charset=utf-8" }, body: getdata(ctx, K_STATUS) || "{}" });
  }
  return undefined;
}
