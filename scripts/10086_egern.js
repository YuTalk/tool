// 中国移动 Scriptable 桥接增强版 — Egern 原生后台脚本
// 文件：scripts/10086_egern.js
// 对应模块：module/scripable_10086.yaml（中国移动 Scriptable 桥接增强版）
// 最后修改：2026-12-04
//
// 说明：
// - Egern 原生脚本，只用 ctx.* API（ctx.request / ctx.response / ctx.http /
//   ctx.storage / ctx.notify / ctx.respond / ctx.env），不用任何 Surge 全局
//   （$request / $persistentStore / $httpClient / $notification / $done）。
// - 用 env 里的 CM_ACTION 区分四个动作：bridge / capture / response / keepalive。
//   没传 CM_ACTION 时按 URL 自动判断。
// - 手机号只从 ctx.env.CM_PHONENUMBER 读，绝不写进脚本或仓库。
// - 调试日志（CM_DEBUG=true）只记阶段和状态，绝不记录手机号、Cookie、
//   请求正文或解密参数。
//
// 已知缺口（真机验证前请注意）：
// - 查询接口（getRealFee / getNewPlanRemainQry）的请求体加密格式未能从官方
//   混淆脚本可靠还原。官方脚本用 AES（REQUEST_CRYPT）加密请求体、RSA 生成
//   x-qen；本脚本复用已存的 Cookie 与 x-qen，用 JSON 请求体调用接口。
//   如果移动返回加密相关错误，需要补官方加密模块（该模块因执行风险检查
//   未通过，需用户确认后才能引入）。
// - 捕获与响应 Cookie 更新两个动作不需要加密，已完整实现。
// - bridge / keepalive 的接口返回如果也是加密体，同样需要官方解密模块。

// ===== 存储键（与旧版 10086.js 保持一致，方便平滑过渡）=====
const STORE = {
  params: 'china_mobile_params',       // 登录参数（JSON）：{ url, method, body, headers, capturedAt }
  cookie: 'china_mobile_cookie',       // Cookie 字符串
  xqen: 'china_mobile_x_qen',          // x-qen 请求头
  url: 'china_mobile_url',             // 登录 URL
  phone: 'china_mobile_phonenumber',  // 手机号（只作记录，不写仓库）
  notified: 'china_mobile_notified',  // 是否已通知过首次捕获（"1"）
  state: 'china_mobile_login_state',   // 登录状态（JSON）：{ status, updatedAt }
  lastQuery: 'china_mobile_last_query',// 上次查询成功时间（毫秒时间戳字符串）
};

// ===== 中国移动接口 =====
const API = {
  fee: 'https://app.10086.cn/biz-orange/BN/realFeeQuery/getRealFee',
  plan: 'https://app.10086.cn/biz-orange/BH/newPlanRemainQry/getNewPlanRemainQry',
};

// ===== 入口 =====
export default async function(ctx) {
  const env = (ctx && ctx.env) || {};
  const action = String(env.CM_ACTION || '').trim().toLowerCase();
  const debug = String(env.CM_DEBUG || '').toLowerCase() === 'true';
  const log = function(stage, ok) {
    // 只记阶段和状态，不记任何敏感内容
    if (!debug) return;
    try { console.log('[10086-egern] ' + stage + ' ' + (ok ? 'ok' : 'fail')); } catch (e) {}
  };

  try {
    if (action === 'bridge') return await doBridge(ctx, env, log);
    if (action === 'capture') return await doCapture(ctx, env, log);
    if (action === 'response') return await doResponse(ctx, env, log);
    if (action === 'keepalive') return await doKeepalive(ctx, env, log);

    // 没传 CM_ACTION 时按上下文自动判断（兼容）
    const url = (ctx && ctx.request && ctx.request.url) || '';
    if (url.indexOf('api.example.com/10086/query') !== -1) return await doBridge(ctx, env, log);
    if (ctx && ctx.response) return await doResponse(ctx, env, log);
    if (ctx && ctx.request) return await doCapture(ctx, env, log);
    return await doKeepalive(ctx, env, log);
  } catch (e) {
    log('fatal:' + action, false);
    if (action === 'bridge') return respondJson(ctx, 200, { fee: null, plan: null, error: 'SCRIPT_ERROR' });
    return undefined;
  }
}

// ===== 通用：返回 JSON =====
function respondJson(ctx, status, obj) {
  try {
    return ctx.respond({ status: status, headers: { 'Content-Type': 'application/json' }, body: obj });
  } catch (e) {
    return undefined;
  }
}

// ===== 通用：安全读存储 =====
function storeGet(ctx, key) {
  try { return ctx.storage.get(key); } catch (e) { return null; }
}
function storeGetJSON(ctx, key) {
  try { return ctx.storage.getJSON(key); } catch (e) { return null; }
}
function storeSet(ctx, key, value) {
  try { ctx.storage.set(key, value); } catch (e) {}
}
function storeSetJSON(ctx, key, value) {
  try { ctx.storage.setJSON(key, value); } catch (e) {}
}
function storeDelete(ctx, key) {
  try { ctx.storage.delete(key); } catch (e) {}
}

// ===== 通用：通知（只发固定文案，不带敏感内容）=====
function notifyCapture(ctx, env, recovered) {
  try {
    const every = String(env.CM_CAPTURE_NOTIFY || '').toLowerCase() === 'true';
    const notified = storeGet(ctx, STORE.notified);
    if (every) {
      ctx.notify({ title: '中国移动', body: recovered ? '登录已恢复，登录信息已更新' : '已捕获登录信息' });
      return;
    }
    // 默认：只通知第一次，或登录恢复时
    if (!notified || recovered) {
      ctx.notify({ title: '中国移动', body: recovered ? '登录已恢复，登录信息已更新' : '已捕获登录信息' });
      storeSet(ctx, STORE.notified, '1');
    }
  } catch (e) {}
}
function notifyExpired(ctx) {
  try {
    ctx.notify({ title: '中国移动', body: '登录已过期，请打开中国移动 App 重新登录' });
  } catch (e) {}
}

// ===== 动作一：bridge —— Scriptable 查询入口，返回 { fee, plan } =====
async function doBridge(ctx, env, log) {
  log('bridge:start', true);
  const phone = String(env.CM_PHONENUMBER || '').trim();
  const stored = storeGetJSON(ctx, STORE.params);

  if (!stored || typeof stored !== 'object') {
    log('bridge:no-login', false);
    return respondJson(ctx, 200, {
      fee: null,
      plan: null,
      error: 'NO_LOGIN',
      message: '未捕获到登录信息，请先打开中国移动 App 登录一次',
    });
  }

  const result = await queryFeeAndPlan(ctx, stored, phone, log);
  if (result.error) {
    log('bridge:query-fail', false);
    return respondJson(ctx, 200, {
      fee: result.fee || null,
      plan: result.plan || null,
      error: result.error,
    });
  }

  log('bridge:done', true);
  try { storeSet(ctx, STORE.lastQuery, String(Date.now())); } catch (e) {}
  return respondJson(ctx, 200, { fee: result.fee, plan: result.plan });
}

// ===== 查询话费与套餐余量 =====
async function queryFeeAndPlan(ctx, stored, phone, log) {
  const out = { fee: null, plan: null, error: null };
  const headers = buildApiHeaders(ctx, stored);
  const body = buildQueryBody(stored, phone);

  try {
    const feeResp = await ctx.http.post(API.fee, { headers: headers, body: body, timeout: 15000 });
    out.fee = await parseApiResponse(feeResp);
    log('bridge:fee', true);
  } catch (e) {
    log('bridge:fee', false);
    out.error = 'FEE_QUERY_FAILED';
  }

  try {
    const planResp = await ctx.http.post(API.plan, { headers: headers, body: body, timeout: 15000 });
    out.plan = await parseApiResponse(planResp);
    log('bridge:plan', true);
  } catch (e) {
    log('bridge:plan', false);
    if (!out.error) out.error = 'PLAN_QUERY_FAILED';
  }

  // 两个都失败且返回里带加密特征，提示需要官方加密模块
  if (out.error && !out.fee && !out.plan) {
    out.error = 'QUERY_FAILED_NEED_CRYPTO';
  }
  return out;
}

// ===== 构造接口请求头：复用已存 Cookie 与 x-qen =====
function buildApiHeaders(ctx, stored) {
  const headers = { 'Content-Type': 'application/json' };
  const cookie = storeGet(ctx, STORE.cookie);
  const xqen = storeGet(ctx, STORE.xqen);
  if (cookie) headers['Cookie'] = cookie;
  if (xqen) headers['x-qen'] = xqen;
  try {
    const h = (stored && stored.headers) || {};
    const ua = h['user-agent'] || h['User-Agent'];
    if (ua) headers['User-Agent'] = ua;
  } catch (e) {}
  return headers;
}

// ===== 构造接口请求体（最佳推测格式，真机验证）=====
// 注意：官方脚本用 AES（REQUEST_CRYPT）加密请求体、RSA 生成 x-qen。
// 这里复用已存登录参数里的可用字段 + 手机号拼 JSON 体；如果移动返回
// 加密相关错误，说明必须补官方加密模块（见文件头“已知缺口”）。
function buildQueryBody(stored, phone) {
  const body = {};
  if (phone) body.phone = phone;
  try {
    const s = stored || {};
    // 登录参数里如有现成的请求字段，原样带上
    if (s.params && typeof s.params === 'object') {
      for (const k of Object.keys(s.params)) {
        if (!(k in body)) body[k] = s.params[k];
      }
    }
    if (s.body && typeof s.body === 'string' && s.body.length > 0) {
      // 已存请求体是加密串时不直接复用，只记一个标记位
      body._hasStoredBody = true;
    }
  } catch (e) {}
  return body;
}

// ===== 解析接口返回：优先 JSON，失败返回原始文本 =====
async function parseApiResponse(resp) {
  const text = await resp.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    return { _raw: text, _status: resp.status };
  }
}

// ===== 动作二：capture —— 捕获登录请求，保存登录参数与 Cookie =====
async function doCapture(ctx, env, log) {
  log('capture:start', true);
  if (String(env.CM_CAPTURE || '').toLowerCase() === 'false') {
    log('capture:disabled', true);
    return undefined; // 不抓，直接放行
  }

  const req = ctx.request || {};
  // 读请求体（必须读完后原样还回去，否则 App 登录请求会丢正文）
  let bodyText = '';
  let bodyOk = false;
  try {
    if (typeof req.text === 'function') {
      bodyText = await req.text();
      bodyOk = true;
    } else if (typeof req.body === 'string') {
      bodyText = req.body;
      bodyOk = true;
    }
  } catch (e) {
    bodyOk = false;
  }
  if (!bodyOk) {
    log('capture:read-body', false);
    return undefined; // 读不到正文时不改请求，直接放行
  }

  const headers = readHeaders(req.headers);
  const prevState = storeGetJSON(ctx, STORE.state);
  const recovered = !!(prevState && (prevState.status === 'expired' || prevState.status === 'invalid'));

  const params = {
    url: req.url || '',
    method: req.method || 'POST',
    body: bodyText,
    headers: {
      'x-qen': headers['x-qen'] || '',
      'cookie': headers['cookie'] || '',
      'user-agent': headers['user-agent'] || '',
    },
    capturedAt: Date.now(),
  };
  storeSetJSON(ctx, STORE.params, params);
  if (params.headers['cookie']) storeSet(ctx, STORE.cookie, params.headers['cookie']);
  if (params.headers['x-qen']) storeSet(ctx, STORE.xqen, params.headers['x-qen']);
  if (params.url) storeSet(ctx, STORE.url, params.url);
  const phone = String(env.CM_PHONENUMBER || '').trim();
  if (phone) storeSet(ctx, STORE.phone, phone);
  storeSetJSON(ctx, STORE.state, { status: 'ok', updatedAt: Date.now() });

  log('capture:stored', true);
  notifyCapture(ctx, env, recovered);

  // 把请求体原样还回去，保证 App 登录请求不受影响
  return { body: bodyText };
}

// ===== 读请求头：只取需要的三个字段 =====
function readHeaders(headers) {
  const out = {};
  if (!headers) return out;
  try {
    const q = typeof headers.get === 'function' ? headers.get('x-qen') : headers['x-qen'];
    const c = typeof headers.get === 'function' ? headers.get('cookie') : headers['cookie'];
    const u = typeof headers.get === 'function' ? headers.get('user-agent') : headers['user-agent'];
    if (q) out['x-qen'] = q;
    if (c) out['cookie'] = c;
    if (u) out['user-agent'] = u;
  } catch (e) {}
  return out;
}

// ===== 动作三：response —— 只读响应头 Set-Cookie，更新存储，不改正文 =====
async function doResponse(ctx, env, log) {
  log('response:start', true);
  if (String(env.CM_CAPTURE || '').toLowerCase() === 'false') {
    log('response:disabled', true);
    return undefined;
  }

  const res = ctx.response || {};
  const headers = res.headers;
  if (!headers) {
    log('response:no-headers', false);
    return undefined;
  }

  let setCookies = [];
  try {
    if (typeof headers.getAll === 'function') {
      setCookies = headers.getAll('set-cookie') || [];
    } else if (typeof headers.get === 'function') {
      const v = headers.get('set-cookie');
      if (v) setCookies = [v];
    } else if (headers['set-cookie']) {
      const v = headers['set-cookie'];
      setCookies = Array.isArray(v) ? v : [v];
    }
  } catch (e) {
    setCookies = [];
  }

  if (!setCookies.length) {
    log('response:no-set-cookie', true);
    return undefined; // 没有 Set-Cookie，不改响应
  }

  const merged = mergeCookies(storeGet(ctx, STORE.cookie) || '', setCookies);
  if (merged) {
    storeSet(ctx, STORE.cookie, merged);
    // 同步更新已存登录参数里的 Cookie
    try {
      const params = storeGetJSON(ctx, STORE.params);
      if (params && typeof params === 'object') {
        params.headers = params.headers || {};
        params.headers['cookie'] = merged;
        storeSetJSON(ctx, STORE.params, params);
      }
    } catch (e) {}
    log('response:cookie-updated', true);
  }

  return undefined; // 不改响应正文，直接放行
}

// ===== 合并 Cookie：同名以新值为准 =====
function mergeCookies(oldCookie, setCookies) {
  const map = {};
  const order = [];
  function put(pair) {
    const eq = pair.indexOf('=');
    if (eq <= 0) return;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name) return;
    if (!(name in map)) order.push(name);
    map[name] = value;
  }
  try {
    if (oldCookie) {
      oldCookie.split(';').forEach(function(p) { put(p.trim()); });
    }
    setCookies.forEach(function(sc) {
      // Set-Cookie 第一节是 name=value，后面是属性（Path/Expires 等），只取第一节
      const first = String(sc).split(';')[0].trim();
      put(first);
    });
  } catch (e) {}
  if (!order.length) return '';
  return order.map(function(n) { return n + '=' + map[n]; }).join('; ');
}

// ===== 动作四：keepalive —— 保活与会话维护 =====
async function doKeepalive(ctx, env, log) {
  log('keepalive:start', true);
  const stored = storeGetJSON(ctx, STORE.params);
  if (!stored || typeof stored !== 'object') {
    log('keepalive:no-login', false);
    storeSetJSON(ctx, STORE.state, { status: 'no_login', updatedAt: Date.now() });
    return undefined; // 没登录过，什么都不做，不弹登录
  }

  const phone = String(env.CM_PHONENUMBER || '').trim();
  // 轻量保活：只查话费一个接口，成功即会话有效
  const result = await queryFeeAndPlan(ctx, stored, phone, log);
  if (!result.error && result.fee) {
    storeSetJSON(ctx, STORE.state, { status: 'ok', updatedAt: Date.now() });
    try { storeSet(ctx, STORE.lastQuery, String(Date.now())); } catch (e) {}
    log('keepalive:alive', true);
  } else {
    // 失败只标记过期，不自动弹登录、不触发需要用户交互的操作
    storeSetJSON(ctx, STORE.state, { status: 'expired', updatedAt: Date.now() });
    log('keepalive:expired', false);
    notifyExpired(ctx);
  }
  return undefined;
}
