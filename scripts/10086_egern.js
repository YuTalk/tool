/**
 * 中国移动 · Egern 原生主动查询桥接版
 *
 * 保留能力：
 * 1. 捕获中国移动 App 登录请求中的加密参数、x-qen、Cookie 和登录请求头；
 * 2. 捕获登录响应 Set-Cookie，并合并/删除过期 Cookie；
 * 3. 使用从现有 Surge 版本移植的 AES-CBC、x-token、x-sign 逻辑，主动查询话费和套餐；
 * 4. 每 20 分钟主动查询一次，并把成功结果写入 Egern 本机持久化存储；
 * 5. Scriptable 请求 /10086/query 时读取已保存的数据，缓存过旧时可按间隔补查；
 * 6. 保留 App 被动响应捕获作为备用数据源。
 *
 * 运行环境：Egern 原生 JavaScript API（ctx.http / ctx.storage / ctx.request / ctx.response）。
 * 不使用 Surge $httpClient、$persistentStore、$done 等 API。
 *
 * 注意：主动接口使用你现有 Surge 版本中的协议参数。运营商可能随时调整登录、签名或加密协议；
 * 若中国移动要求短信、人脸、设备验证等交互，本脚本不会绕过验证，仍需在 App 内完成。
 */

const STORE = {
  session: "cm10086_v2_session", // 兼容旧版按 host 保存的 Cookie
  fee: "cm10086_v2_fee",
  plan: "cm10086_v2_plan",
  feePassive: "cm10086_v3_fee_passive",
  planPassive: "cm10086_v3_plan_passive",
  health: "cm10086_v2_health",
  auth: "cm10086_v3_auth",
};

const API_FEE = "https://app.10086.cn/biz-orange/BN/realFeeQuery/getRealFee";
const API_PLAN = "https://app.10086.cn/biz-orange/BH/newPlanRemainQry/getNewPlanRemainQry";
const UA_WAP = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/9.2.5/CMCCIT";

const REQ_KEY = {
  "2": "bAIgvwAuA4tbDr9d",
  "12": "V0dSUFZtS1NWRnJa",
  "14": "tVkdaRWRY0ZkV1Vr",
};
const REQ_IV = {
  "2": "9791027341711819",
  "12": "UkdWMVpWTVVWaGVq",
  "14": "VjFSQ1ZtVkQxRTlQ",
};
const REQ1_KEY = "foorettD7vcBawt3";
const TOK_KEY = "bAIgvwAuA4tbDr9d";
const RESP1_KEY = "UVic06tpXgMNiApm";
const RESP2_KEY = "GS7VelkJl5IT1uwQ";
const RESP14_KEY = "RYV0hCV1lV25KYVJ";
const RESP14_IV = "VjFSQ1ZtVkQxRTlQ";
const DEFAULT_IV = "9791027341711819";

const QUERY_FEE_RE = /\/realFeeQuery\/getRealFee(?:[/?#]|$)/i;
const QUERY_PLAN_RE = /\/newPlanRemainQry\/getNewPlanRemainQry(?:[/?#]|$)/i;

function now() { return Date.now(); }

function env(ctx, key, fallback) {
  const value = ctx && ctx.env ? ctx.env[key] : undefined;
  return value === undefined || value === null || value === "" ? fallback : value;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  const v = String(value).toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

function numberEnv(ctx, key, fallback, min = 1, max = 1000000) {
  const parsed = Number.parseInt(String(env(ctx, key, fallback)), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function debugEnabled(ctx) { return bool(env(ctx, "CM_DEBUG", "false"), false); }
function log(ctx, message) {
  if (debugEnabled(ctx) && typeof console !== "undefined" && console.log) {
    console.log("[CM-Egern] " + String(message));
  }
}

function readJSON(ctx, key, fallback = null) {
  try {
    if (ctx.storage && typeof ctx.storage.getJSON === "function") {
      const value = ctx.storage.getJSON(key);
      if (value !== null && value !== undefined) return value;
    }
  } catch (_) {}
  try {
    const raw = ctx.storage.get(key);
    if (raw === null || raw === undefined || raw === "") return fallback;
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function writeJSON(ctx, key, value) {
  if (ctx.storage && typeof ctx.storage.setJSON === "function") {
    ctx.storage.setJSON(key, value);
  } else {
    ctx.storage.set(key, JSON.stringify(value));
  }
}

function readText(ctx, key, fallback = "") {
  try {
    const value = ctx.storage.get(key);
    return value === null || value === undefined ? fallback : String(value);
  } catch (_) { return fallback; }
}

function writeText(ctx, key, value) {
  ctx.storage.set(key, String(value == null ? "" : value));
}

function notify(ctx, title, body) {
  try {
    if (ctx && typeof ctx.notify === "function") {
      ctx.notify({ title, body, sound: false });
    }
  } catch (_) {}
}

function getHeader(headers, name) {
  try {
    if (headers && typeof headers.get === "function") return headers.get(name) || "";
    if (!headers) return "";
    const target = String(name).toLowerCase();
    for (const key of Object.keys(headers)) {
      if (String(key).toLowerCase() === target) {
        const value = headers[key];
        return Array.isArray(value) ? value.join(", ") : String(value || "");
      }
    }
  } catch (_) {}
  return "";
}

function getHeaderAll(headers, name) {
  try {
    if (headers && typeof headers.getAll === "function") return headers.getAll(name) || [];
    if (!headers) return [];
    const target = String(name).toLowerCase();
    for (const key of Object.keys(headers)) {
      if (String(key).toLowerCase() === target) {
        const value = headers[key];
        return (Array.isArray(value) ? value : [value]).map(v => String(v || "")).filter(Boolean);
      }
    }
  } catch (_) {}
  const one = getHeader(headers, name);
  return one ? [one] : [];
}

function getHost(url) {
  const match = String(url || "").match(/^https?:\/\/([^/:?#]+)/i);
  return match ? match[1].toLowerCase() : "unknown";
}

function isAutoLogin(url) {
  const value = String(url || "").split("?")[0];
  if (!/(?:autoLogin|refreshSession|\/login)/i.test(value)) return false;
  return /(?:app\.10086\.cn|clientaccess\.10086\.cn|client\.app\.coc\.10086\.cn|10086\.online-cmcc\.cn)/i.test(value);
}

function readAuth(ctx) {
  const value = readJSON(ctx, STORE.auth, {}) || {};
  return typeof value === "object" ? value : {};
}

function writeAuth(ctx, auth) { writeJSON(ctx, STORE.auth, auth || {}); }

function parseCookieHeader(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  for (const segment of String(cookieHeader).split(";")) {
    const item = segment.trim();
    const index = item.indexOf("=");
    if (index <= 0) continue;
    const name = item.slice(0, index).trim();
    const value = item.slice(index + 1).trim();
    if (name) result[name] = value;
  }
  return result;
}

function cookieMapToString(map) {
  return Object.keys(map || {}).filter(k => map[k] !== undefined && map[k] !== null)
    .map(k => k + "=" + String(map[k])).join("; ");
}

function mergeCookieHeader(current, incoming) {
  const map = parseCookieHeader(current);
  const next = parseCookieHeader(incoming);
  Object.keys(next).forEach(key => { map[key] = next[key]; });
  return cookieMapToString(map);
}

function applySetCookie(cookieJar, setCookieLine) {
  if (!setCookieLine) return;
  const parts = String(setCookieLine).split(";");
  const first = (parts.shift() || "").trim();
  const index = first.indexOf("=");
  if (index <= 0) return;
  const name = first.slice(0, index).trim();
  const value = first.slice(index + 1).trim();
  if (!name) return;

  let remove = false;
  for (const part of parts) {
    const attr = part.trim();
    const separator = attr.indexOf("=");
    const attrName = (separator >= 0 ? attr.slice(0, separator) : attr).trim().toLowerCase();
    const attrValue = separator >= 0 ? attr.slice(separator + 1).trim() : "";
    if (attrName === "max-age") {
      const seconds = Number.parseInt(attrValue, 10);
      if (Number.isFinite(seconds) && seconds <= 0) remove = true;
    }
    if (attrName === "expires") {
      const expiresAt = Date.parse(attrValue);
      if (Number.isFinite(expiresAt) && expiresAt <= now()) remove = true;
    }
  }
  if (remove) delete cookieJar[name];
  else cookieJar[name] = value;
}

function legacyCookie(ctx) {
  const session = readJSON(ctx, STORE.session, null);
  if (!session || !session.hosts || typeof session.hosts !== "object") return "";
  const merged = {};
  for (const host of Object.keys(session.hosts)) {
    const cookies = session.hosts[host] && session.hosts[host].cookies;
    if (cookies && typeof cookies === "object") Object.assign(merged, cookies);
  }
  return cookieMapToString(merged);
}

function getCookie(ctx) {
  const auth = readAuth(ctx);
  if (auth.cookie) return String(auth.cookie);
  const migrated = legacyCookie(ctx);
  if (migrated) {
    auth.cookie = migrated;
    writeAuth(ctx, auth);
  }
  return migrated;
}

function absorbSetCookie(ctx, headers) {
  const lines = getHeaderAll(headers, "set-cookie");
  if (!lines.length) return false;
  const auth = readAuth(ctx);
  const jar = parseCookieHeader(auth.cookie || getCookie(ctx));
  for (const line of lines) applySetCookie(jar, line);
  const next = cookieMapToString(jar);
  const changed = next !== String(auth.cookie || "");
  auth.cookie = next;
  auth.cookieUpdatedAt = now();
  writeAuth(ctx, auth);
  return changed;
}

function setCookieFromRequest(ctx, cookieHeader) {
  if (!cookieHeader) return;
  const auth = readAuth(ctx);
  auth.cookie = mergeCookieHeader(auth.cookie || getCookie(ctx), cookieHeader);
  auth.cookieCapturedAt = now();
  writeAuth(ctx, auth);
}

function getPhone(ctx) {
  return String(env(ctx, "CM_PHONE", "") || "").replace(/\D/g, "");
}

function parseJSON(text) {
  try { return { parsed: true, value: JSON.parse(text) }; }
  catch (_) { return { parsed: false, value: text }; }
}

// ---------------------------------------------------------------------------
// 捕获登录参数：必须使用 body_required=true，并在读取后原样回传请求正文。
// ---------------------------------------------------------------------------
async function captureLoginRequest(ctx) {
  if (!bool(env(ctx, "CM_CAPTURE", "true"), true)) return;
  const request = ctx.request;
  if (!request || !request.url || !isAutoLogin(request.url)) return;

  const headers = request.headers;
  const cookieHeader = getHeader(headers, "cookie");
  if (cookieHeader) setCookieFromRequest(ctx, cookieHeader);

  let bodyText = "";
  try { bodyText = await request.text(); }
  catch (_) { log(ctx, "登录请求正文读取失败"); return; }

  const xqen = String(getHeader(headers, "x-qen") || "").trim();
  let matchedQen = "";
  if (bodyText && bodyText.length >= 16) {
    const candidates = [xqen, "2", "12", "14"].filter((v, i, arr) => v && arr.indexOf(v) === i);
    for (const candidate of candidates) {
      if (!REQ_KEY[candidate]) continue;
      try {
        JSON.parse(await aesDecrypt(bodyText, REQ_KEY[candidate], REQ_IV[candidate]));
        matchedQen = candidate;
        break;
      } catch (_) {}
    }
  }

  const auth = readAuth(ctx);
  if (matchedQen) {
    auth.loginBody = bodyText;
    auth.xqen = matchedQen;
    auth.loginUrl = String(request.url);
    auth.loginCapturedAt = now();
    auth.expireFails = 0;

    const headersToKeep = {};
    const candidates = [
      "accept", "accept-language", "content-type", "user-agent", "origin", "referer",
      "x-qen", "x-requested-with", "sec-fetch-mode", "sec-fetch-site", "sec-fetch-dest",
      "appversion", "app-version", "channel", "version"
    ];
    for (const name of candidates) {
      const value = getHeader(headers, name);
      if (value) headersToKeep[name] = value;
    }
    auth.loginHeaders = headersToKeep;
    writeAuth(ctx, auth);
    log(ctx, "已捕获并验证登录加密参数（不记录参数正文）");
  } else {
    log(ctx, "捕获到登录请求，但加密参数无法识别；保留原请求透传");
  }

  // Egern Request 脚本读取 body 后必须返回 body，确保 App 原请求继续发送。
  return { body: bodyText };
}

function captureLoginCookie(ctx) {
  if (!bool(env(ctx, "CM_CAPTURE", "true"), true)) return;
  const request = ctx.request;
  const response = ctx.response;
  if (!request || !response || !isAutoLogin(request.url || "")) return;
  const changed = absorbSetCookie(ctx, response.headers);
  const auth = readAuth(ctx);
  auth.lastLoginResponseAt = now();
  auth.lastLoginResponseStatus = Number(response.status || 0);
  writeAuth(ctx, auth);
  if (changed) log(ctx, "登录响应 Set-Cookie 已更新");
}

function savePassiveQueryResponse(ctx, kind, bodyText) {
  const parsed = parseJSON(bodyText);
  const response = ctx.response;
  const request = ctx.request;
  const httpStatus = Number(response && response.status ? response.status : 0);

  // 只接受成功 HTTP 响应和 JSON 对象；错误响应不得覆盖旧数据。
  if (httpStatus < 200 || httpStatus >= 300 || !parsed.parsed || !parsed.value || typeof parsed.value !== "object") {
    return false;
  }

  const retCode = String(
    parsed.value.retCode ||
    (parsed.value.body && parsed.value.body.retCode) ||
    (parsed.value.rspBody && parsed.value.rspBody.retCode) || ""
  );
  if (retCode && !["0", "000000", "200"].includes(retCode)) return false;

  const entry = {
    data: parsed.value,
    isJSON: true,
    httpStatus,
    contentType: getHeader(response && response.headers, "content-type") || "",
    capturedAt: now(),
    source: "Egern 捕获的中国移动 App 实际响应（被动备用）",
    sourceURL: request && request.url ? String(request.url).split("?")[0] : "",
  };

  // 被动响应单独保存，不允许覆盖主动查询结果。
  writeJSON(ctx, kind === "fee" ? STORE.feePassive : STORE.planPassive, entry);

  const health = readJSON(ctx, STORE.health, {}) || {};
  health.lastQueryCaptureAt = entry.capturedAt;
  health[kind + "PassiveCapturedAt"] = entry.capturedAt;
  health[kind + "PassiveHttpStatus"] = entry.httpStatus;
  writeJSON(ctx, STORE.health, health);

  if (bool(env(ctx, "CM_CAPTURE_NOTIFY", "false"), false)) {
    notify(ctx, "中国移动数据已捕获", kind === "fee" ? "已更新话费备用缓存。" : "已更新套餐备用缓存。");
  }
  return true;
}

async function captureAppQueryResponse(ctx) {
  if (!bool(env(ctx, "CM_CAPTURE", "true"), true)) return;
  const response = ctx.response;
  const request = ctx.request;
  if (!response || !request) return;
  const url = String(request.url || "");
  const kind = QUERY_FEE_RE.test(url) ? "fee" : (QUERY_PLAN_RE.test(url) ? "plan" : "");
  if (!kind) return;

  let bodyText;
  try { bodyText = await response.text(); }
  catch (_) { return; }

  try {
    savePassiveQueryResponse(ctx, kind, bodyText);
    absorbSetCookie(ctx, response.headers);
  } catch (_) {
    // 捕获失败不能影响中国移动 App 原始响应。
  }

  try {
    if (response.headers && typeof response.headers.delete === "function") {
      response.headers.delete("content-encoding");
      response.headers.delete("content-length");
    }
  } catch (_) {}
  return { body: bodyText, headers: response.headers };
}

// ---------------------------------------------------------------------------
// Web Crypto AES-CBC 与 Base64。需要 Egern JS runtime 提供 crypto.subtle。
// ---------------------------------------------------------------------------
function utf8(value) { return new TextEncoder().encode(String(value)); }
function fromUtf8(bytes) { return new TextDecoder().decode(bytes); }

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1] : 0;
    const c = hasC ? bytes[i + 2] : 0;
    out += B64[(a >> 2) & 63];
    out += B64[((a & 3) << 4) | ((b >> 4) & 15)];
    out += hasB ? B64[((b & 15) << 2) | ((c >> 6) & 3)] : "=";
    out += hasC ? B64[c & 63] : "=";
  }
  return out;
}
function base64ToBytes(text) {
  const clean = String(text).replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (typeof atob === "function") {
    const binary = atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  const out = [];
  let buffer = 0, bits = 0;
  for (const ch of clean.replace(/=+$/, "")) {
    const value = B64.indexOf(ch);
    if (value < 0) throw new Error("Base64 格式无效");
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((buffer >> bits) & 255); }
  }
  return new Uint8Array(out);
}

async function aesEncrypt(plain, key, iv) {
  if (typeof crypto === "undefined" || !crypto.subtle) throw new Error("当前 Egern JS 环境不支持 crypto.subtle，无法执行 AES 查询");
  const cryptoKey = await crypto.subtle.importKey("raw", utf8(key), { name: "AES-CBC" }, false, ["encrypt"]);
  const result = await crypto.subtle.encrypt({ name: "AES-CBC", iv: utf8(iv) }, cryptoKey, utf8(plain));
  return bytesToBase64(new Uint8Array(result));
}

async function aesDecrypt(cipher, key, iv) {
  if (typeof crypto === "undefined" || !crypto.subtle) throw new Error("当前 Egern JS 环境不支持 crypto.subtle，无法解密登录参数");
  const cryptoKey = await crypto.subtle.importKey("raw", utf8(key), { name: "AES-CBC" }, false, ["decrypt"]);
  const result = await crypto.subtle.decrypt({ name: "AES-CBC", iv: utf8(iv) }, cryptoKey, base64ToBytes(cipher));
  return fromUtf8(new Uint8Array(result));
}

// MD5：用于中国移动接口 x-sign；仅处理 UTF-8 字符串。
function md5Hex(input) {
  const bytes = Array.from(utf8(input));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const low = bitLen >>> 0;
  const high = Math.floor(bitLen / 0x100000000) >>> 0;
  for (let i = 0; i < 4; i++) bytes.push((low >>> (8 * i)) & 255);
  for (let i = 0; i < 4; i++) bytes.push((high >>> (8 * i)) & 255);
  const shifts = [
    7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
    5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
    4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
    6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21
  ];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const add = (x, y) => (x + y) >>> 0;
  const rol = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
  for (let off = 0; off < bytes.length; off += 64) {
    const M = [];
    for (let i = 0; i < 16; i++) {
      const p = off + i * 4;
      M[i] = (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0;
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      const next = add(B, rol(add(add(add(A, F >>> 0), K[i]), M[g]), shifts[i]));
      A = D; D = C; C = B; B = next;
    }
    a0 = add(a0, A); b0 = add(b0, B); c0 = add(c0, C); d0 = add(d0, D);
  }
  const wordHex = x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255]
    .map(v => v.toString(16).padStart(2, "0")).join("");
  return wordHex(a0) + wordHex(b0) + wordHex(c0) + wordHex(d0);
}

function randomDigits(length) {
  let value = "";
  for (let i = 0; i < length; i++) value += Math.floor(Math.random() * 10);
  return value;
}

function jsessionId(cookie) {
  const match = String(cookie || "").match(/(?:^|;\s*)JSESSIONID=([^;]+)/i);
  return match ? match[1] : "null";
}

async function decryptParams(ctx) {
  const auth = readAuth(ctx);
  const body = String(auth.loginBody || "");
  const xqen = String(auth.xqen || "").trim();
  if (!body || !REQ_KEY[xqen]) {
    const error = new Error("尚未捕获有效的中国移动登录加密参数；请打开中国移动 App 并完成登录");
    error.stage = "capture";
    throw error;
  }
  try { return JSON.parse(await aesDecrypt(body, REQ_KEY[xqen], REQ_IV[xqen])); }
  catch (cause) {
    const error = new Error("登录参数解密失败，请重新打开中国移动 App 登录并捕获");
    error.stage = "capture";
    throw error;
  }
}

function responseHeader(response, name) {
  try { return response && response.headers ? response.headers.get(name) || "" : ""; }
  catch (_) { return ""; }
}

async function queryKind(ctx, params, kind) {
  const phone = getPhone(ctx);
  if (!/^\d{11}$/.test(phone)) {
    const error = new Error("请在 Egern 模块设置中填写 11 位中国移动手机号（CM_PHONE）");
    error.stage = "phone";
    throw error;
  }

  const cookie = getCookie(ctx);
  if (!cookie) {
    const error = new Error("尚未捕获中国移动 Cookie，请先打开中国移动 App 登录");
    error.stage = "capture";
    throw error;
  }

  const timestamp = Date.now();
  const nonce = randomDigits(8);
  const pathname = kind === "fee"
    ? "/biz-orange/BN/realFeeQuery/getRealFee"
    : "/biz-orange/BH/newPlanRemainQry/getNewPlanRemainQry";
  const bodyObject = Object.assign({}, params, { reqBody: { cellNum: phone }, t: cookie });
  if (kind === "fee") bodyObject.nt = "5";

  const encryptedBody = await aesEncrypt(JSON.stringify(bodyObject), REQ1_KEY, DEFAULT_IV);
  const token = await aesEncrypt(`${params.xk || ""}_${pathname}_${timestamp}_${nonce}`, REQ1_KEY, DEFAULT_IV);
  const sign = md5Hex(`${token}_${timestamp}_${nonce}_${jsessionId(cookie)}`);
  const headers = {
    Host: "app.10086.cn",
    "x-qen": "1",
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
    "x-sign": sign,
    "x-nonce": nonce,
    "x-token": token,
    "Sec-Fetch-Mode": "cors",
    Origin: "https://h.app.coc.10086.cn",
    "User-Agent": UA_WAP,
    "x-time": String(timestamp),
    "Sec-Fetch-Des": "empty",
    Cookie: cookie,
  };

  const base = kind === "fee" ? API_FEE : API_PLAN;
  // 与现有 Surge 版本保持一致：中国移动接口将 Cookie 字符串放在 URL 查询部分。
  const url = base + "?" + encodeURI(cookie);
  let response;
  try {
    response = await ctx.http.post(url, {
      headers,
      body: encryptedBody,
      timeout: 20000,
      credentials: "omit",
    });
  } catch (cause) {
    const error = new Error("中国移动接口请求失败：" + String(cause && cause.message || cause));
    error.stage = "network";
    throw error;
  }

  if (!response || Number(response.status || 0) !== 200) {
    const error = new Error("中国移动接口 HTTP " + String(response ? response.status : "无响应"));
    error.stage = "network";
    throw error;
  }

  absorbSetCookie(ctx, response.headers);
  const text = await response.text();
  const xpen = String(responseHeader(response, "x-pen")).trim();
  let data;
  try {
    if (xpen === "1") {
      const inner = JSON.parse(text);
      data = JSON.parse(await aesDecrypt(inner.body, RESP1_KEY, DEFAULT_IV));
    } else if (xpen === "2") {
      data = JSON.parse(await aesDecrypt(text, RESP2_KEY, DEFAULT_IV));
    } else if (xpen === "14") {
      data = JSON.parse(await aesDecrypt(text, RESP14_KEY, RESP14_IV));
    } else {
      data = JSON.parse(text);
    }
  } catch (cause) {
    const error = new Error("中国移动接口响应解密/解析失败（x-pen=" + (xpen || "空") + "）");
    error.stage = "decode";
    throw error;
  }
  return data;
}

function responseBody(data) {
  return (data && (data.rspBody || (data.body && data.body.rspBody))) || {};
}

function planValid(planData) {
  const body = responseBody(planData);
  const plan = body.newPlanRemainQryRes || body;
  const flows = Array.isArray(plan.planRemianFlowListRes) ? plan.planRemianFlowListRes
    : (Array.isArray(plan.planRemianFlowRes) ? plan.planRemianFlowRes : []);
  const voices = Array.isArray(plan.planRemianVoiceListRes) ? plan.planRemianVoiceListRes : [];
  return flows.some(item => item && item.flowtype == 0) || voices.some(item => item && item.voicetype == 0);
}

function decodeRetCode(data) {
  return String((data && (data.retCode || (data.body && data.body.retCode))) || "");
}

async function fetchBoth(ctx) {
  const params = await decryptParams(ctx);
  const fee = await queryKind(ctx, params, "fee");
  const plan = await queryKind(ctx, params, "plan");
  if (!planValid(plan)) {
    const error = new Error("中国移动接口返回空套餐数据，可能登录态已失效（" + decodeRetCode(plan) + "）");
    error.stage = "session";
    throw error;
  }
  return { fee, plan };
}

function saveActiveResults(ctx, result, trigger) {
  const capturedAt = now();
  const feeEntry = {
    data: result.fee,
    isJSON: true,
    httpStatus: 200,
    contentType: "application/json",
    capturedAt,
    source: "Egern 后台主动查询中国移动接口",
    trigger: trigger || "schedule",
    sourceURL: API_FEE,
  };
  const planEntry = {
    data: result.plan,
    isJSON: true,
    httpStatus: 200,
    contentType: "application/json",
    capturedAt,
    source: "Egern 后台主动查询中国移动接口",
    trigger: trigger || "schedule",
    sourceURL: API_PLAN,
  };
  writeJSON(ctx, STORE.fee, feeEntry);
  writeJSON(ctx, STORE.plan, planEntry);

  const health = readJSON(ctx, STORE.health, {}) || {};
  health.lastActiveQueryAt = capturedAt;
  health.lastActiveQuerySuccessAt = capturedAt;
  health.lastActiveQueryStatus = "ok";
  health.lastActiveQueryError = "";
  health.activeQuerySuccessCount = Number(health.activeQuerySuccessCount || 0) + 1;
  health.lastQueryCaptureAt = capturedAt;
  health.feeCapturedAt = capturedAt;
  health.planCapturedAt = capturedAt;
  health.feeHttpStatus = 200;
  health.planHttpStatus = 200;
  writeJSON(ctx, STORE.health, health);
}

function makeCookieHeader(headers) {
  const out = {};
  const candidates = [
    "accept", "accept-language", "content-type", "user-agent", "origin", "referer",
    "x-qen", "x-requested-with", "sec-fetch-mode", "sec-fetch-site", "sec-fetch-dest",
    "appversion", "app-version", "channel", "version"
  ];
  for (const name of candidates) {
    const value = getHeader(headers, name);
    if (value) out[name] = value;
  }
  return out;
}

async function resignHeaders(base, url, xk, jsid, cookie) {
  const timestamp = Date.now();
  const nonce = randomDigits(8);
  const pathname = String(url).replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "");
  const out = {};
  Object.keys(base || {}).forEach(key => {
    if (!/^(x-sign|x-nonce|x-time|x-token|content-length|connection|accept-encoding|cookie)$/i.test(key)) {
      out[key] = base[key];
    }
  });
  const token = await aesEncrypt(`${xk}_${pathname}_${timestamp}_${nonce}`, TOK_KEY, DEFAULT_IV);
  out["x-token"] = token;
  out["x-nonce"] = nonce;
  out["x-time"] = String(timestamp);
  out["x-sign"] = md5Hex(`${token}_${timestamp}_${nonce}_${jsid}`);
  if (cookie) out.Cookie = cookie;
  return out;
}

async function decodeLoginResponse(text, headers) {
  const xpen = String(getHeader(headers, "x-pen") || "").trim();
  if (xpen === "1") return JSON.parse(await aesDecrypt(JSON.parse(text).body, RESP1_KEY, DEFAULT_IV));
  if (xpen === "2") return JSON.parse(await aesDecrypt(text, RESP2_KEY, DEFAULT_IV));
  if (xpen === "14") return JSON.parse(await aesDecrypt(text, RESP14_KEY, RESP14_IV));
  return JSON.parse(text);
}

async function autoRefreshSession(ctx) {
  const auth = readAuth(ctx);
  const url = String(auth.loginUrl || "");
  const body = String(auth.loginBody || "");
  const xqen = String(auth.xqen || "").trim();
  if (!url || !body || !REQ_KEY[xqen]) return false;

  const lastAttempt = Number(auth.refreshTs || 0);
  if (now() - lastAttempt < 5 * 60 * 1000) return false;
  auth.refreshTs = now();
  writeAuth(ctx, auth);

  const oldCookie = getCookie(ctx);
  const baseHeaders = auth.loginHeaders && typeof auth.loginHeaders === "object" ? auth.loginHeaders : {};
  if (!Object.keys(baseHeaders).some(key => /^x-qen$/i.test(key))) baseHeaders["x-qen"] = xqen;
  if (!Object.keys(baseHeaders).some(key => /^content-type$/i.test(key))) baseHeaders["content-type"] = "application/json";
  if (!Object.keys(baseHeaders).some(key => /^user-agent$/i.test(key))) baseHeaders["user-agent"] = UA_WAP;

  let params;
  try { params = await decryptParams(ctx); }
  catch (_) { return false; }
  const xk = params.xk || "";
  const jsid = jsessionId(oldCookie);
  const variants = [
    { name: "captured-body", body, jsid },
    { name: "null-jsession", body, jsid: "null" },
  ];
  if (oldCookie) {
    try {
      const renewedBody = await aesEncrypt(JSON.stringify(Object.assign({}, params, { t: oldCookie })), REQ_KEY[xqen], REQ_IV[xqen]);
      variants.push({ name: "re-encrypted-cookie", body: renewedBody, jsid });
    } catch (_) {}
  }

  for (const variant of variants) {
    try {
      const headers = await resignHeaders(baseHeaders, url, xk, variant.jsid, oldCookie);
      const response = await ctx.http.post(url, {
        headers,
        body: variant.body,
        timeout: 20000,
        credentials: "omit",
      });
      const gotCookie = absorbSetCookie(ctx, response && response.headers);
      let retCode = "";
      try {
        const text = await response.text();
        const decoded = await decodeLoginResponse(text, response.headers);
        retCode = decodeRetCode(decoded);
      } catch (_) {}

      if (response && Number(response.status) === 200 && (gotCookie || ["0", "000000", "200"].includes(retCode))) {
        const fresh = readAuth(ctx);
        fresh.renewOkTs = now();
        fresh.expireFails = 0;
        writeAuth(ctx, fresh);
        log(ctx, "会话续期请求被接受，尝试方式：" + variant.name);
        return true;
      }
      log(ctx, "会话续期未成功：" + variant.name + " HTTP=" + (response ? response.status : 0) + " ret=" + (retCode || "-"));
      if (retCode && !["950102", "950202", "-9999", "-"].includes(retCode) && !/sign|token|解密/i.test(retCode)) break;
    } catch (error) {
      log(ctx, "会话续期请求异常：" + String(error && error.message || error).slice(0, 90));
    }
  }
  return false;
}

async function maybeProactiveRenew(ctx) {
  const auth = readAuth(ctx);
  const lastOk = Number(auth.renewOkTs || 0);
  const loginAt = Number(auth.loginCapturedAt || 0);
  if (now() - Math.max(lastOk, loginAt) < 8 * 3600 * 1000) return;
  await autoRefreshSession(ctx);
}

async function runActiveQuery(ctx, trigger) {
  const health = readJSON(ctx, STORE.health, {}) || {};
  health.lastActiveQueryAttemptAt = now();
  health.lastActiveQueryTrigger = trigger || "schedule";
  writeJSON(ctx, STORE.health, health);

  if (!bool(env(ctx, "CM_AUTO_QUERY", "true"), true)) {
    const error = new Error("后台主动查询已在模块设置中关闭");
    error.stage = "disabled";
    throw error;
  }

  try {
    const result = await fetchBoth(ctx);
    saveActiveResults(ctx, result, trigger);
    await maybeProactiveRenew(ctx);
    log(ctx, "主动查询成功，话费和套餐数据已持久化");
    return true;
  } catch (error) {
    let finalError = error;
    if (error && error.stage === "session") {
      const auth = readAuth(ctx);
      auth.expireFails = Number(auth.expireFails || 0) + 1;
      writeAuth(ctx, auth);
      const renewed = await autoRefreshSession(ctx);
      if (renewed) {
        try {
          const retry = await fetchBoth(ctx);
          saveActiveResults(ctx, retry, trigger + "_after_renew");
          const freshAuth = readAuth(ctx);
          freshAuth.expireFails = 0;
          writeAuth(ctx, freshAuth);
          log(ctx, "会话续期后重新查询成功");
          return true;
        } catch (retryError) { finalError = retryError; }
      }
      const latestAuth = readAuth(ctx);
      const failures = Number(latestAuth.expireFails || 0);
      if (failures >= 3) {
        const lastNotice = Number(latestAuth.expireNotifyAt || 0);
        if (now() - lastNotice > 6 * 3600 * 1000) {
          notify(ctx, "中国移动登录状态可能失效", "后台连续查询未通过登录态验证。请打开中国移动 App 完成登录或必要验证。");
          latestAuth.expireNotifyAt = now();
          writeAuth(ctx, latestAuth);
        }
      }
    }

    const latestHealth = readJSON(ctx, STORE.health, {}) || {};
    latestHealth.lastActiveQueryStatus = "error";
    latestHealth.lastActiveQueryError = String(finalError && finalError.message || finalError).slice(0, 240);
    latestHealth.lastActiveQueryErrorStage = finalError && finalError.stage ? finalError.stage : "unknown";
    latestHealth.activeQueryFailureCount = Number(latestHealth.activeQueryFailureCount || 0) + 1;
    writeJSON(ctx, STORE.health, latestHealth);
    log(ctx, "主动查询失败，阶段=" + (finalError && finalError.stage || "unknown") + "；" + String(finalError && finalError.message || finalError).slice(0, 120));
    throw finalError;
  }
}

function cacheEntry(ctx, key) {
  const value = readJSON(ctx, key, null);
  if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, "data")) return null;
  return value;
}

function preferredCacheEntry(ctx, kind) {
  const activeKey = kind === "fee" ? STORE.fee : STORE.plan;
  const passiveKey = kind === "fee" ? STORE.feePassive : STORE.planPassive;
  const activeOrLegacy = cacheEntry(ctx, activeKey);
  const passive = cacheEntry(ctx, passiveKey);
  const isActive = entry => !!(entry && /主动查询/.test(String(entry.source || "")));

  if (isActive(activeOrLegacy)) return activeOrLegacy;
  if (!activeOrLegacy) return passive;
  if (!passive) return activeOrLegacy;
  // 兼容旧版本把被动数据写在主键中的情况。
  return Number(passive.capturedAt || 0) > Number(activeOrLegacy.capturedAt || 0)
    ? passive : activeOrLegacy;
}

function isStale(entry, staleMs) {
  if (!entry || !entry.capturedAt) return true;
  return now() - Number(entry.capturedAt) > staleMs;
}

function respondJSON(ctx, payload, status = 200) {
  return ctx.respond({
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      Pragma: "no-cache",
    },
    body: JSON.stringify(payload),
  });
}

async function bridge(ctx) {
  const staleMinutes = numberEnv(ctx, "CM_STALE_MINUTES", 120, 1, 10080);
  const staleMs = staleMinutes * 60 * 1000;
  let feeEntry = preferredCacheEntry(ctx, "fee");
  let planEntry = preferredCacheEntry(ctx, "plan");
  const oldestAt = feeEntry && planEntry
    ? Math.min(Number(feeEntry.capturedAt || 0), Number(planEntry.capturedAt || 0))
    : 0;
  const onDemandMinutes = numberEnv(ctx, "CM_ONDEMAND_MINUTES", 20, 5, 1440);
  const health = readJSON(ctx, STORE.health, {}) || {};
  const lastAttempt = Number(health.lastActiveQueryAttemptAt || 0);
  const shouldTry = bool(env(ctx, "CM_ONDEMAND_QUERY", "true"), true)
    && bool(env(ctx, "CM_AUTO_QUERY", "true"), true)
    && (!feeEntry || !planEntry || now() - oldestAt >= onDemandMinutes * 60 * 1000)
    && (now() - lastAttempt >= 5 * 60 * 1000);

  if (shouldTry) {
    try { await runActiveQuery(ctx, "scriptable_bridge"); }
    catch (_) { /* 补查失败继续返回最近一次成功缓存 */ }
    feeEntry = preferredCacheEntry(ctx, "fee");
    planEntry = preferredCacheEntry(ctx, "plan");
  }

  const hasFee = !!feeEntry;
  const hasPlan = !!planEntry;
  const feeStale = isStale(feeEntry, staleMs);
  const planStale = isStale(planEntry, staleMs);
  const newestAt = Math.max(
    feeEntry ? Number(feeEntry.capturedAt || 0) : 0,
    planEntry ? Number(planEntry.capturedAt || 0) : 0,
  ) || null;
  const latestHealth = readJSON(ctx, STORE.health, {}) || {};
  const auth = readAuth(ctx);

  let message;
  if (!hasFee && !hasPlan) {
    message = "尚无成功查询数据。请在 Egern 模块设置中填写 CM_PHONE，然后打开中国移动 App 登录一次以捕获登录参数和 Cookie。完成后等待后台查询，或刷新 Scriptable 触发补查。";
  } else if (feeStale || planStale) {
    message = "返回最近一次成功保存的数据；至少一项数据已超过过期判定时间。后台主动查询可能暂时失败，请查看 lastActiveQueryError。";
  } else {
    message = "返回 Egern 最近一次成功的主动查询结果；若主动查询暂不可用，则保留并返回 App 被动捕获的最后一次响应。";
  }

  return respondJSON(ctx, {
    ok: hasFee && hasPlan,
    code: !hasFee && !hasPlan ? "NO_QUERY_DATA" : (hasFee && hasPlan ? "OK" : "PARTIAL_DATA"),
    message,
    fee: hasFee ? feeEntry.data : null,
    plan: hasPlan ? planEntry.data : null,
    meta: {
      source: "Egern 本机持久化缓存（主动查询优先，被动捕获补充）",
      feeSource: hasFee ? (feeEntry.source || "unknown") : null,
      planSource: hasPlan ? (planEntry.source || "unknown") : null,
      feeCapturedAt: hasFee ? feeEntry.capturedAt : null,
      planCapturedAt: hasPlan ? planEntry.capturedAt : null,
      feeHttpStatus: hasFee ? feeEntry.httpStatus : null,
      planHttpStatus: hasPlan ? planEntry.httpStatus : null,
      feeIsStale: feeStale,
      planIsStale: planStale,
      staleAfterMinutes: staleMinutes,
      latestCapturedAt: newestAt,
      lastActiveQueryAttemptAt: latestHealth.lastActiveQueryAttemptAt || null,
      lastActiveQuerySuccessAt: latestHealth.lastActiveQuerySuccessAt || null,
      lastActiveQueryStatus: latestHealth.lastActiveQueryStatus || "never",
      lastActiveQueryError: latestHealth.lastActiveQueryError || "",
      lastSessionActivityAt: auth.loginCapturedAt || null,
      phoneConfigured: /^\d{11}$/.test(getPhone(ctx)),
      loginParamsCaptured: !!(auth.loginBody && auth.xqen && auth.loginUrl),
    },
  });
}

async function scheduledQuery(ctx) {
  if (!bool(env(ctx, "CM_AUTO_QUERY", "true"), true)) {
    log(ctx, "后台主动查询已关闭，跳过定时任务");
    return;
  }
  try {
    await runActiveQuery(ctx, "schedule_20m");
  } catch (error) {
    const alertAfterMinutes = numberEnv(ctx, "CM_ALERT_AFTER_MINUTES", 240, 20, 10080);
    const health = readJSON(ctx, STORE.health, {}) || {};
    const lastSuccess = Number(health.lastActiveQuerySuccessAt || 0);
    const ageMinutes = lastSuccess ? Math.floor((now() - lastSuccess) / 60000) : Number.POSITIVE_INFINITY;
    const lastNotice = Number(health.lastStaleNoticeAt || 0);
    if (ageMinutes >= alertAfterMinutes && now() - lastNotice > 12 * 3600 * 1000) {
      notify(ctx, "中国移动数据更新失败", lastSuccess
        ? `已超过 ${alertAfterMinutes} 分钟没有成功主动查询。旧数据仍保留；请检查手机号、登录状态或接口响应。`
        : "尚未取得主动查询数据。请检查手机号，并先打开中国移动 App 登录一次。");
      health.lastStaleNoticeAt = now();
      writeJSON(ctx, STORE.health, health);
    }
  }
}

export default async function (ctx) {
  const action = String(env(ctx, "CM_ACTION", "") || "").toLowerCase();
  try {
    if (action === "bridge") return await bridge(ctx);
    if (action === "capture_login") return await captureLoginRequest(ctx);
    if (action === "capture_cookie") {
      captureLoginCookie(ctx);
      return;
    }
    if (action === "capture_data") return await captureAppQueryResponse(ctx);
    if (action === "scheduled_query") return await scheduledQuery(ctx);
    log(ctx, "未知 CM_ACTION：" + action);
  } catch (error) {
    log(ctx, "脚本异常 action=" + action + "；" + String(error && error.message || error).slice(0, 140));
    if (action === "bridge") {
      return respondJSON(ctx, {
        ok: false,
        code: "BRIDGE_ERROR",
        message: "Egern 桥接脚本执行失败：" + String(error && error.message || error),
        fee: null,
        plan: null,
      });
    }
    // 捕获、响应与定时任务均 fail-open：不阻断中国移动 App 原始请求。
  }
}
