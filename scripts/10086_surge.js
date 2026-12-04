/*
 * 中国移动 Scriptable 桥接增强版 · Surge 专用
 * 功能：登录请求捕获、Set-Cookie 捕获、/10086/query 虚拟查询、20 分钟保活、条件自动续期。
 * 运行环境：Surge JavaScript WebView engine（使用 Web Crypto AES-CBC）。
 *
 * 注意：本文件只使用 Surge API，不使用 Egern 的 ctx.* 接口。
 * Surge 持久化存储与 BoxJS / Egern ctx.storage 相互独立；首次启用需重新登录捕获。
 */
'use strict';

const KEY = {
  params: 'cm_params_enc',
  xqen: 'cm_x_qen',
  loginUrl: 'cm_login_url',
  cookie: 'cm_cookie',
  loginTs: 'cm_login_ts',
  loginHeaders: 'cm_login_headers',
  refreshTs: 'cm_refresh_ts',
  renewOkTs: 'cm_renew_ok_ts',
  expireFails: 'cm_expire_fails',
  expireNotify: 'cm_expire_notify',
  phone: 'cm_phone_backup',
  lastKeepalive: 'cm_last_keepalive',
  lastStatus: 'cm_last_status',
  captureNotified: 'cm_surge_capture_notified',
  fee: 'cm_fee_cache',
  plan: 'cm_plan_cache',
  health: 'cm_query_health'
};

const REQ_KEY = {
  '2': 'bAIgvwAuA4tbDr9d',
  '12': 'V0dSUFZtS1NWRnJa',
  '14': 'tVkdaRWRY0ZkV1Vr'
};
const REQ_IV = {
  '2': '9791027341711819',
  '12': 'UkdWMVpWTVVWaGVq',
  '14': 'VjFSQ1ZtVkQxRTlQ'
};
const REQ1_KEY = 'foorettD7vcBawt3';
const TOK_KEY = 'bAIgvwAuA4tbDr9d';
const RESP1_KEY = 'UVic06tpXgMNiApm';
const RESP2_KEY = 'GS7VelkJl5IT1uwQ';
const RESP14_KEY = 'RYV0hCV1lV25KYVJ';
const RESP14_IV = 'VjFSQ1ZtVkQxRTlQ';
const DEFAULT_IV = '9791027341711819';
const API_FEE = 'https://app.10086.cn/biz-orange/BN/realFeeQuery/getRealFee';
const API_PLAN = 'https://app.10086.cn/biz-orange/BH/newPlanRemainQry/getNewPlanRemainQry';
const UA_WAP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/9.2.5/CMCCIT';

function parseArgs(raw) {
  const out = {};
  String(raw || '').split('&').forEach(part => {
    if (!part) return;
    const i = part.indexOf('=');
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? '' : part.slice(i + 1);
    try { out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, '%20')); }
    catch (_) { out[k] = v; }
  });
  return out;
}
const ARGS = parseArgs(typeof $argument === 'undefined' ? '' : $argument);
const DEBUG = ARGS.debug === 'true';
const CAPTURE_ENABLED = ARGS.capture !== 'false';

function log(message) {
  if (DEBUG && typeof console !== 'undefined' && console.log) console.log('[CM-Surge] ' + message);
}
function read(key) {
  try { return $persistentStore.read(key) || ''; } catch (_) { return ''; }
}
function write(key, value) {
  try { return $persistentStore.write(String(value == null ? '' : value), key); }
  catch (_) { return false; }
}
function readJSON(key, fallback) {
  try { const v = read(key); return v ? JSON.parse(v) : fallback; }
  catch (_) { return fallback; }
}
function writeJSON(key, value) { return write(key, JSON.stringify(value)); }
function notify(title, body) {
  try {
    if (typeof $notification !== 'undefined' && $notification.post) {
      $notification.post(title, '', body);
    }
  } catch (_) {}
}
function getPhone() {
  const p = String(ARGS.phone || '').trim();
  if (/^\d{11}$/.test(p)) {
    write(KEY.phone, p);
    return p;
  }
  const saved = read(KEY.phone).trim();
  return /^\d{11}$/.test(saved) ? saved : '';
}

function headerValues(headers, name) {
  if (!headers) return [];
  const want = String(name).toLowerCase();
  if (Array.isArray(headers)) {
    return headers.filter(x => x && String(x.field || '').toLowerCase() === want)
      .map(x => String(x.value || '')).filter(Boolean);
  }
  for (const k of Object.keys(headers)) {
    if (String(k).toLowerCase() === want) {
      const v = headers[k];
      return (Array.isArray(v) ? v : [v]).map(x => String(x || '')).filter(Boolean);
    }
  }
  return [];
}
function getHeader(headers, name) { return headerValues(headers, name).join(', '); }
function normalizeHeaders(headers) {
  const out = {};
  if (Array.isArray(headers)) {
    headers.forEach(x => { if (x && x.field) out[x.field] = x.value; });
  } else if (headers && typeof headers === 'object') {
    Object.keys(headers).forEach(k => { out[k] = Array.isArray(headers[k]) ? headers[k].join(', ') : headers[k]; });
  }
  return out;
}
function parseSetCookieLine(line) {
  const parts = String(line).split(';');
  const first = parts[0].trim();
  const i = first.indexOf('=');
  if (i <= 0) return null;
  const name = first.slice(0, i).trim();
  const value = first.slice(i + 1).trim();
  let expired = false;
  for (let j = 1; j < parts.length; j++) {
    const attr = parts[j].trim();
    const eq = attr.indexOf('=');
    const aName = (eq < 0 ? attr : attr.slice(0, eq)).trim().toLowerCase();
    const aVal = eq < 0 ? '' : attr.slice(eq + 1).trim();
    if (aName === 'max-age') {
      const n = parseInt(aVal, 10);
      if (!isNaN(n) && n <= 0) expired = true;
    } else if (aName === 'expires') {
      const t = Date.parse(aVal);
      if (!isNaN(t) && t <= Date.now()) expired = true;
    }
  }
  return { name, value, expired };
}
function mergeCookie(current, setCookieHeaders) {
  const map = {};
  String(current || '').split(';').forEach(item => {
    const p = item.trim(), i = p.indexOf('=');
    if (i > 0) map[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  });
  setCookieHeaders.forEach(line => {
    const parsed = parseSetCookieLine(line);
    if (!parsed) return;
    if (parsed.expired) delete map[parsed.name];
    else map[parsed.name] = parsed.value;
  });
  return Object.keys(map).map(k => k + '=' + map[k]).join('; ');
}
function absorbSetCookie(headers) {
  const lines = headerValues(headers, 'set-cookie');
  if (!lines.length) return false;
  const before = read(KEY.cookie);
  const after = mergeCookie(before, lines);
  if (after !== before) {
    write(KEY.cookie, after);
    return true;
  }
  return false;
}
function isAutoLogin(url) {
  const u = String(url || '').split('?')[0];
  if (/10086\.online-cmcc\.cn/i.test(u)) return /(autoLogin|refreshSession|\/login)/i.test(u);
  return /client\.app\.coc\.10086\.cn/i.test(u) && /\/biz-orange\/[A-Z]{2}\/.*(autoLogin|refreshSession)/i.test(u);
}

function utf8(str) { return new TextEncoder().encode(String(str)); }
function fromUtf8(bytes) { return new TextDecoder().decode(bytes); }
function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  }
  return btoa(bin);
}
function base64ToBytes(text) {
  const bin = atob(String(text).replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function aesEncrypt(plain, key, iv) {
  const k = await crypto.subtle.importKey('raw', utf8(key), { name: 'AES-CBC' }, false, ['encrypt']);
  const result = await crypto.subtle.encrypt({ name: 'AES-CBC', iv: utf8(iv) }, k, utf8(plain));
  return bytesToBase64(new Uint8Array(result));
}
async function aesDecrypt(cipher, key, iv) {
  const k = await crypto.subtle.importKey('raw', utf8(key), { name: 'AES-CBC' }, false, ['decrypt']);
  const result = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: utf8(iv) }, k, base64ToBytes(cipher));
  return fromUtf8(new Uint8Array(result));
}

// MD5：用于中国移动接口 x-sign；仅处理 UTF-8 字符串。
function md5Hex(input) {
  const bytes = Array.from(utf8(input));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const low = bitLen >>> 0, high = Math.floor(bitLen / 0x100000000) >>> 0;
  for (let i = 0; i < 4; i++) bytes.push((low >>> (8 * i)) & 255);
  for (let i = 0; i < 4; i++) bytes.push((high >>> (8 * i)) & 255);
  const shifts = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
    5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
    4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
    6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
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
    .map(v => v.toString(16).padStart(2, '0')).join('');
  return wordHex(a0) + wordHex(b0) + wordHex(c0) + wordHex(d0);
}
function randomDigits(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 10);
  return s;
}
function jsessionId(cookie) {
  const m = String(cookie || '').match(/(?:^|;\s*)JSESSIONID=([^;]+)/i);
  return m ? m[1] : 'null';
}
function setCookieFromResponse(headers) { return absorbSetCookie(headers); }

function httpPost(url, headers, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const opts = {
      url,
      headers: headers || {},
      body: body == null ? '' : body,
      timeout: Math.max(5, Math.ceil((timeoutMs || 15000) / 1000)),
      'auto-cookie': false,
      'full-header-mode': true
    };
    $httpClient.post(opts, (error, response, data) => {
      if (error) return reject(new Error(String(error)));
      resolve({
        status: response ? response.status : 0,
        headers: response ? response.headers : {},
        body: data == null ? '' : String(data),
        text: async function () { return data == null ? '' : String(data); }
      });
    });
  });
}

async function decryptParams() {
  const enc = read(KEY.params);
  const xqen = read(KEY.xqen).trim();
  if (!enc || !REQ_KEY[xqen]) {
    const e = new Error('尚未捕获登录参数'); e.stage = 'capture'; throw e;
  }
  return JSON.parse(await aesDecrypt(enc, REQ_KEY[xqen], REQ_IV[xqen]));
}
async function queryKind(params, kind) {
  const phone = getPhone();
  if (!/^\d{11}$/.test(phone)) { const e = new Error('请在模块参数中填写 11 位移动手机号'); e.stage = 'phone'; throw e; }
  const cookie = read(KEY.cookie);
  const ts = Date.now();
  const nonce = randomDigits(8);
  const pathname = kind === 'fee'
    ? '/biz-orange/BN/realFeeQuery/getRealFee'
    : '/biz-orange/BH/newPlanRemainQry/getNewPlanRemainQry';
  const bodyObj = Object.assign({}, params, { reqBody: { cellNum: phone }, t: cookie });
  if (kind === 'fee') bodyObj.nt = '5';
  const encryptedBody = await aesEncrypt(JSON.stringify(bodyObj), REQ1_KEY, DEFAULT_IV);
  const token = await aesEncrypt(`${params.xk || ''}_${pathname}_${ts}_${nonce}`, REQ1_KEY, DEFAULT_IV);
  const sign = md5Hex(`${token}_${ts}_${nonce}_${jsessionId(cookie)}`);
  const headers = {
    Host: 'app.10086.cn',
    'x-qen': '1',
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
    'x-sign': sign,
    'x-nonce': nonce,
    'x-token': token,
    'Sec-Fetch-Mode': 'cors',
    Origin: 'https://h.app.coc.10086.cn',
    'User-Agent': UA_WAP,
    'x-time': String(ts),
    'Sec-Fetch-Des': 'empty'
  };
  const base = kind === 'fee' ? API_FEE : API_PLAN;
  const url = base + '?' + encodeURI(cookie);
  const resp = await httpPost(url, headers, encryptedBody, 20000);
  if (!resp || resp.status !== 200) {
    const e = new Error('中国移动接口 HTTP ' + (resp ? resp.status : '无响应'));
    e.stage = 'network'; throw e;
  }
  setCookieFromResponse(resp.headers);
  const text = await resp.text();
  const xpen = String(getHeader(resp.headers, 'x-pen') || '').trim();
  let data;
  if (xpen === '1') {
    const inner = JSON.parse(text);
    data = JSON.parse(await aesDecrypt(inner.body, RESP1_KEY, DEFAULT_IV));
  } else if (xpen === '2') {
    data = JSON.parse(await aesDecrypt(text, RESP2_KEY, DEFAULT_IV));
  } else if (xpen === '14') {
    data = JSON.parse(await aesDecrypt(text, RESP14_KEY, RESP14_IV));
  } else {
    data = JSON.parse(text);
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
  return flows.some(x => x && x.flowtype == 0) || voices.some(x => x && x.voicetype == 0);
}
function decodeRetCode(data) {
  return String((data && (data.retCode || (data.body && data.body.retCode))) || '');
}
async function fetchBoth() {
  const params = await decryptParams();
  const fee = await queryKind(params, 'fee');
  const plan = await queryKind(params, 'plan');
  if (!planValid(plan)) {
    const e = new Error('中国移动接口返回空套餐数据，可能登录态已失效（' + decodeRetCode(plan) + '）');
    e.stage = 'session'; throw e;
  }
  return { fee, plan };
}

function saveActiveResults(result, trigger) {
  const capturedAt = Date.now();
  writeJSON(KEY.fee, {
    data: result.fee, capturedAt, httpStatus: 200,
    source: 'Surge 后台主动查询', trigger: trigger || 'cron'
  });
  writeJSON(KEY.plan, {
    data: result.plan, capturedAt, httpStatus: 200,
    source: 'Surge 后台主动查询', trigger: trigger || 'cron'
  });
  const health = readJSON(KEY.health, {}) || {};
  health.lastSuccessAt = capturedAt;
  health.lastStatus = 'ok';
  health.lastError = '';
  health.successCount = Number(health.successCount || 0) + 1;
  writeJSON(KEY.health, health);
}

function cacheEntry(key) {
  const entry = readJSON(key, null);
  return entry && entry.data !== undefined && entry.capturedAt ? entry : null;
}

function responseFromCache(feeEntry, planEntry, health) {
  const updatedAt = feeEntry && planEntry
    ? Math.min(Number(feeEntry.capturedAt), Number(planEntry.capturedAt)) : 0;
  return {
    fee: feeEntry ? feeEntry.data : null,
    plan: planEntry ? planEntry.data : null,
    updatedAt: updatedAt || null,
    meta: {
      source: 'Surge 本机 $persistentStore 持久化缓存',
      feeCapturedAt: feeEntry ? feeEntry.capturedAt : null,
      planCapturedAt: planEntry ? planEntry.capturedAt : null,
      stale: !updatedAt || Date.now() - updatedAt > 120 * 60 * 1000,
      lastQueryStatus: health.lastStatus || 'unknown',
      lastQueryError: health.lastError || ''
    }
  };
}

async function resignHeaders(base, url, xk, jsid) {
  const ts = Date.now();
  const nonce = randomDigits(8);
  const pathname = String(url).replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
  const out = {};
  Object.keys(base || {}).forEach(k => {
    if (!/^(x-sign|x-nonce|x-time|x-token|content-length|connection|accept-encoding)$/i.test(k)) out[k] = base[k];
  });
  const token = await aesEncrypt(`${xk}_${pathname}_${ts}_${nonce}`, TOK_KEY, DEFAULT_IV);
  out['x-token'] = token;
  out['x-nonce'] = nonce;
  out['x-time'] = String(ts);
  out['x-sign'] = md5Hex(`${token}_${ts}_${nonce}_${jsid}`);
  const ck = read(KEY.cookie);
  if (ck) out.Cookie = ck;
  return out;
}
function decodeLoginResponse(text, headers) {
  const xpen = String(getHeader(headers, 'x-pen') || '').trim();
  if (xpen === '1') return aesDecrypt(JSON.parse(text).body, RESP1_KEY, DEFAULT_IV).then(JSON.parse);
  if (xpen === '2') return aesDecrypt(text, RESP2_KEY, DEFAULT_IV).then(JSON.parse);
  if (xpen === '14') return aesDecrypt(text, RESP14_KEY, RESP14_IV).then(JSON.parse);
  return Promise.resolve(JSON.parse(text));
}
async function autoRefreshSession() {
  const url = read(KEY.loginUrl);
  const body = read(KEY.params);
  if (!url || !body) return false;
  const last = parseInt(read(KEY.refreshTs) || '0', 10);
  if (Date.now() - last < 5 * 60 * 1000) return false;
  write(KEY.refreshTs, String(Date.now()));
  const xqen = read(KEY.xqen).trim();
  if (!REQ_KEY[xqen]) return false;
  const oldCookie = read(KEY.cookie);
  const base = readJSON(KEY.loginHeaders, {});
  if (!Object.keys(base).some(k => /^x-qen$/i.test(k))) base['x-qen'] = xqen;
  if (!Object.keys(base).some(k => /^content-type$/i.test(k))) base['Content-Type'] = 'application/json';
  if (!Object.keys(base).some(k => /^user-agent$/i.test(k))) base['User-Agent'] = UA_WAP;
  const params = await decryptParams();
  const xk = params.xk || '';
  const jsid = jsessionId(oldCookie);
  const variants = [
    { name: 'captured-body', body, jsid },
    { name: 'null-jsession', body, jsid: 'null' }
  ];
  if (oldCookie) {
    try {
      const rebody = await aesEncrypt(JSON.stringify(Object.assign({}, params, { t: oldCookie })), REQ_KEY[xqen], REQ_IV[xqen]);
      variants.push({ name: 're-encrypted-cookie', body: rebody, jsid });
    } catch (_) {}
  }
  for (const v of variants) {
    try {
      const headers = await resignHeaders(base, url, xk, v.jsid);
      const resp = await httpPost(url, headers, v.body, 20000);
      const gotCookie = !!resp && absorbSetCookie(resp.headers);
      let rc = '';
      try {
        const decoded = await decodeLoginResponse(await resp.text(), resp.headers);
        rc = decodeRetCode(decoded);
      } catch (_) {}
      if (resp && resp.status === 200 && (gotCookie || rc === '0' || rc === '000000' || rc === '200')) {
        write(KEY.renewOkTs, String(Date.now()));
        log('会话续期成功，尝试方式：' + v.name);
        return true;
      }
      log('续期尝试未成功：' + v.name + ' HTTP=' + (resp ? resp.status : 0) + ' ret=' + (rc || '-'));
      if (rc && rc !== '950102' && rc !== '950202' && rc !== '-9999' && !/sign|token|解密/i.test(rc)) break;
    } catch (e) { log('续期请求异常：' + String(e.message || e).slice(0, 80)); }
  }
  return false;
}
async function maybeProactiveRenew() {
  const lastOk = parseInt(read(KEY.renewOkTs) || '0', 10);
  const loginTs = parseInt(read(KEY.loginTs) || '0', 10);
  if (Date.now() - Math.max(lastOk, loginTs) < 8 * 3600 * 1000) return;
  await autoRefreshSession();
}

async function handleCapture() {
  if (!CAPTURE_ENABLED) return;
  const req = typeof $request !== 'undefined' ? $request : {};
  const url = req.url || '';
  if (!isAutoLogin(url)) return;
  const headers = req.headers || {};
  const xqen = String(getHeader(headers, 'x-qen') || '').trim();
  if (!REQ_KEY[xqen]) { log('登录捕获跳过：x-qen 不支持'); return; }
  const body = typeof req.body === 'string' ? req.body : '';
  if (!body || body.length < 16) { log('登录捕获跳过：请求正文为空'); return; }
  let valid = false;
  for (const q of [xqen, '2', '12', '14']) {
    if (!REQ_KEY[q]) continue;
    try { JSON.parse(await aesDecrypt(body, REQ_KEY[q], REQ_IV[q])); write(KEY.xqen, q); valid = true; break; }
    catch (_) {}
  }
  if (!valid) { log('登录捕获失败：加密参数无法解密'); return; }
  const changed = read(KEY.params) !== body;
  write(KEY.params, body);
  write(KEY.loginUrl, url);
  write(KEY.loginTs, String(Date.now()));
  const cookie = String(getHeader(headers, 'cookie') || '').trim();
  if (cookie) write(KEY.cookie, cookie);
  const savedHeaders = {};
  Object.keys(headers).forEach(k => {
    if (!/^(cookie|content-length|connection|accept-encoding)$/i.test(k)) savedHeaders[k] = String(headers[k]);
  });
  writeJSON(KEY.loginHeaders, savedHeaders);
  write(KEY.expireFails, '0');
  const notifyMode = ARGS.notify || 'first';
  if (changed && notifyMode !== 'off' && (notifyMode === 'all' || !read(KEY.captureNotified))) {
    notify('中国移动', '登录参数捕获成功，后台桥接已更新');
    write(KEY.captureNotified, '1');
  }
  log('已捕获登录参数；未记录手机号、Cookie 或请求正文。');
}
async function handleResponseCapture() {
  if (!CAPTURE_ENABLED) return;
  const req = typeof $request !== 'undefined' ? $request : {};
  if (!isAutoLogin(req.url || '')) return;
  const resp = typeof $response !== 'undefined' ? $response : {};
  const changed = absorbSetCookie(resp.headers || {});
  if (changed) log('登录响应 Set-Cookie 已更新。');
}

async function handleBridge() {
  let feeEntry = cacheEntry(KEY.fee);
  let planEntry = cacheEntry(KEY.plan);
  let health = readJSON(KEY.health, {}) || {};
  const oldestAt = feeEntry && planEntry
    ? Math.min(Number(feeEntry.capturedAt), Number(planEntry.capturedAt)) : 0;
  const lastAttempt = Number(health.lastAttemptAt || 0);
  const needsRefresh = !feeEntry || !planEntry || Date.now() - oldestAt >= 20 * 60 * 1000;

  if (needsRefresh && Date.now() - lastAttempt >= 5 * 60 * 1000) {
    health.lastAttemptAt = Date.now();
    health.lastStatus = 'querying';
    writeJSON(KEY.health, health);
    try {
      const result = await fetchBoth();
      saveActiveResults(result, 'scriptable_bridge');
    } catch (error) {
      health = readJSON(KEY.health, {}) || {};
      health.lastStatus = 'error';
      health.lastError = String(error && error.message || error).slice(0, 240);
      health.lastErrorAt = Date.now();
      writeJSON(KEY.health, health);
    }
    feeEntry = cacheEntry(KEY.fee);
    planEntry = cacheEntry(KEY.plan);
    health = readJSON(KEY.health, {}) || {};
  }

  if (feeEntry && planEntry) {
    $done({ response: {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      body: JSON.stringify(responseFromCache(feeEntry, planEntry, health))
    }});
    return;
  }

  const status = health.lastStatus === 'error' ? 502 : 401;
  $done({ response: {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    body: JSON.stringify({
      error: health.lastError || '尚无成功的中国移动查询缓存；请填写手机号并先在中国移动 App 登录一次。',
      stage: health.lastStatus || 'not_ready', updatedAt: Date.now()
    })
  }});
}
async function handleKeepAlive() {
  write(KEY.lastKeepalive, String(Date.now()));
  try {
    const result = await fetchBoth();
    saveActiveResults(result, 'cron_20m');
    write(KEY.expireFails, '0');
    write(KEY.expireNotify, '0');
    write(KEY.lastStatus, 'ok');
    log('20 分钟保活成功。');
    await maybeProactiveRenew();
  } catch (e) {
    const stage = e && e.stage ? e.stage : 'unknown';
    write(KEY.lastStatus, stage);
    const health = readJSON(KEY.health, {}) || {};
    health.lastStatus = 'error';
    health.lastError = String(e && e.message || e).slice(0, 240);
    health.lastErrorAt = Date.now();
    writeJSON(KEY.health, health);
    if (stage === 'session') {
      const fails = parseInt(read(KEY.expireFails) || '0', 10) + 1;
      write(KEY.expireFails, String(fails));
      const lastNotice = parseInt(read(KEY.expireNotify) || '0', 10);
      if (fails >= 3 && Date.now() - lastNotice > 6 * 3600 * 1000) {
        write(KEY.expireNotify, String(Date.now()));
        notify('中国移动', '连续检测到登录态失效。请打开中国移动 App 完成登录/验证。');
      }
      log('保活检测到会话失效，连续次数：' + fails);
      const ok = await autoRefreshSession();
      if (ok) {
        try { const retryResult = await fetchBoth(); saveActiveResults(retryResult, 'cron_20m_renew'); write(KEY.expireFails, '0'); write(KEY.lastStatus, 'ok'); log('自动续期后复查成功。'); }
        catch (retryError) { log('续期后复查仍失败：' + String(retryError.message || retryError).slice(0, 80)); }
      }
    } else {
      // 网络错误、解密错误不计入“登录过期”次数，避免错误通知。
      log('保活暂未成功，阶段：' + stage + '；' + String(e && e.message || e).slice(0, 100));
    }
  }
  $done();
}

(async function main() {
  const action = ARGS.action || '';
  try {
    if (action === 'capture') {
      await handleCapture();
      $done();
    } else if (action === 'response') {
      await handleResponseCapture();
      $done();
    } else if (action === 'bridge') {
      await handleBridge();
    } else if (action === 'keepalive') {
      await handleKeepAlive();
    } else {
      log('未知 action：' + action);
      $done();
    }
  } catch (e) {
    log('脚本异常：' + String(e && e.message || e).slice(0, 120));
    try { $done(); } catch (_) {}
  }
})();
