/**
 * 中国移动 · Egern 桥接 V2（真实请求/响应捕获版）
 *
 * 设计目标：
 * 1) 捕获中国移动 App 实际请求中的 Cookie / x-qen；
 * 2) 捕获 App 实际查询话费、套餐余量时返回的响应；
 * 3) 通过 https://api.example.com/10086/query 向 Scriptable 返回最近一次捕获的数据；
 * 4) 每 20 分钟执行一次状态巡检，发现缓存过旧时通知。
 *
 * 重要：本版本不会伪造 AES/RSA 请求，也不会重放旧加密请求。
 * 因此定时任务是“状态巡检”，并不等同于服务器端会话保活。
 * 要实现主动实时查询/真正保活，必须先有当前中国移动 App 协议的完整签名加密实现。
 */

const STORE = {
  session: "cm10086_v2_session",
  fee: "cm10086_v2_fee",
  plan: "cm10086_v2_plan",
  health: "cm10086_v2_health",
};

const QUERY_FEE_RE = /\/realFeeQuery\/getRealFee(?:[/?#]|$)/i;
const QUERY_PLAN_RE = /\/newPlanRemainQry\/getNewPlanRemainQry(?:[/?#]|$)/i;

function now() {
  return Date.now();
}

function env(ctx, key, fallback) {
  const value = ctx && ctx.env ? ctx.env[key] : undefined;
  return value === undefined || value === null || value === "" ? fallback : value;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase() === "true" || String(value) === "1";
}

function numberEnv(ctx, key, fallback, min = 1, max = 1000000) {
  const parsed = Number.parseInt(String(env(ctx, key, fallback)), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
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
  // 使用最基础的 get/set 字符串接口，兼容不同 Egern 版本。
  ctx.storage.set(key, JSON.stringify(value));
}

function parseJSON(text) {
  try {
    return { parsed: true, value: JSON.parse(text) };
  } catch (_) {
    return { parsed: false, value: text };
  }
}

function getHost(url) {
  const match = String(url || "").match(/^https?:\/\/([^/:?#]+)/i);
  return match ? match[1].toLowerCase() : "unknown";
}

function getHeader(headers, name) {
  try {
    return headers && typeof headers.get === "function" ? headers.get(name) : null;
  } catch (_) {
    return null;
  }
}

function getHeaderAll(headers, name) {
  try {
    if (headers && typeof headers.getAll === "function") return headers.getAll(name) || [];
    const one = getHeader(headers, name);
    return one ? [one] : [];
  } catch (_) {
    return [];
  }
}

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

function readSession(ctx) {
  const value = readJSON(ctx, STORE.session, null);
  if (!value || typeof value !== "object") return { hosts: {}, lastActivityAt: null };
  if (!value.hosts || typeof value.hosts !== "object") value.hosts = {};
  return value;
}

function saveSession(ctx, session) {
  writeJSON(ctx, STORE.session, session);
}

function captureRequest(ctx) {
  if (!bool(env(ctx, "CM_CAPTURE", "true"), true)) return;
  const request = ctx.request;
  if (!request || !request.url) return;

  const host = getHost(request.url);
  const headers = request.headers;
  const cookie = getHeader(headers, "cookie");
  const xQen = getHeader(headers, "x-qen");
  const authorization = getHeader(headers, "authorization");
  const session = readSession(ctx);
  const hostState = session.hosts[host] || { cookies: {} };

  if (!hostState.cookies || typeof hostState.cookies !== "object") hostState.cookies = {};
  if (cookie) {
    Object.assign(hostState.cookies, parseCookieHeader(cookie));
    hostState.cookieCapturedAt = now();
  }
  if (xQen) {
    hostState.xQen = xQen;
    hostState.xQenCapturedAt = now();
  }
  if (authorization) {
    hostState.authorization = authorization;
    hostState.authorizationCapturedAt = now();
  }

  hostState.lastRequestAt = now();
  hostState.lastRequestPath = String(request.url).split("?")[0];
  session.hosts[host] = hostState;
  session.lastActivityAt = now();
  saveSession(ctx, session);
}

function captureSetCookies(ctx) {
  if (!bool(env(ctx, "CM_CAPTURE", "true"), true)) return;
  const request = ctx.request;
  const response = ctx.response;
  if (!request || !response) return;

  const host = getHost(request.url);
  const setCookies = getHeaderAll(response.headers, "set-cookie");
  if (!setCookies.length) return;

  const session = readSession(ctx);
  const hostState = session.hosts[host] || { cookies: {} };
  if (!hostState.cookies || typeof hostState.cookies !== "object") hostState.cookies = {};

  for (const line of setCookies) applySetCookie(hostState.cookies, line);
  hostState.setCookieCapturedAt = now();
  hostState.lastResponseStatus = Number(response.status || 0);
  session.hosts[host] = hostState;
  session.lastActivityAt = now();
  saveSession(ctx, session);
}

function saveQueryResponse(ctx, kind, bodyText) {
  const parsed = parseJSON(bodyText);
  const response = ctx.response;
  const request = ctx.request;
  const entry = {
    data: parsed.value,
    isJSON: parsed.parsed,
    httpStatus: Number(response && response.status ? response.status : 0),
    contentType: getHeader(response && response.headers, "content-type") || "",
    capturedAt: now(),
    sourceURL: request && request.url ? String(request.url).split("?")[0] : "",
  };

  writeJSON(ctx, kind === "fee" ? STORE.fee : STORE.plan, entry);

  const health = readJSON(ctx, STORE.health, {}) || {};
  health.lastQueryCaptureAt = entry.capturedAt;
  health[kind + "CapturedAt"] = entry.capturedAt;
  health[kind + "HttpStatus"] = entry.httpStatus;
  writeJSON(ctx, STORE.health, health);

  if (bool(env(ctx, "CM_CAPTURE_NOTIFY", "false"), false)) {
    try {
      ctx.notify({
        title: "中国移动数据已捕获",
        body: kind === "fee" ? "已更新话费查询响应缓存。" : "已更新套餐余量响应缓存。",
        sound: false,
      });
    } catch (_) {}
  }
}

async function captureQueryResponse(ctx) {
  const response = ctx.response;
  const request = ctx.request;
  if (!response || !request) return;
  if (!bool(env(ctx, "CM_CAPTURE", "true"), true)) return;

  const url = String(request.url || "");
  let kind = null;
  if (QUERY_FEE_RE.test(url)) kind = "fee";
  else if (QUERY_PLAN_RE.test(url)) kind = "plan";
  if (!kind) return;

  // 必须先读取文本，再以同一文本回传，避免消费响应流后导致 App 收不到正文。
  let bodyText;
  try {
    bodyText = await response.text();
  } catch (_) {
    return;
  }

  try {
    saveQueryResponse(ctx, kind, bodyText);
    captureSetCookies(ctx);
  } catch (_) {
    // 缓存失败不能影响中国移动 App 原请求。
  }

  // text() 读取后正文已被消费；同时移除压缩/长度头，避免回传解压后的文本时头部不匹配。
  try {
    if (response.headers && typeof response.headers.delete === "function") {
      response.headers.delete("content-encoding");
      response.headers.delete("content-length");
    }
  } catch (_) {}

  return { body: bodyText, headers: response.headers };
}

function cacheEntry(ctx, key) {
  const value = readJSON(ctx, key, null);
  if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, "data")) return null;
  return value;
}

function isStale(entry, staleMs) {
  if (!entry || !entry.capturedAt) return true;
  return now() - Number(entry.capturedAt) > staleMs;
}

function respondJSON(ctx, payload) {
  return ctx.respond({
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Pragma": "no-cache",
    },
    body: JSON.stringify(payload),
  });
}

function bridge(ctx) {
  const feeEntry = cacheEntry(ctx, STORE.fee);
  const planEntry = cacheEntry(ctx, STORE.plan);
  const staleMinutes = numberEnv(ctx, "CM_STALE_MINUTES", 120, 1, 10080);
  const staleMs = staleMinutes * 60 * 1000;
  const session = readSession(ctx);
  const hasFee = !!feeEntry;
  const hasPlan = !!planEntry;
  const feeStale = isStale(feeEntry, staleMs);
  const planStale = isStale(planEntry, staleMs);
  const latestAt = Math.max(
    feeEntry ? Number(feeEntry.capturedAt || 0) : 0,
    planEntry ? Number(planEntry.capturedAt || 0) : 0,
  ) || null;

  const payload = {
    ok: hasFee || hasPlan,
    code: !hasFee && !hasPlan ? "NO_CAPTURED_DATA" : (hasFee && hasPlan ? "OK" : "PARTIAL_DATA"),
    message: !hasFee && !hasPlan
      ? "尚未捕获到中国移动 App 的话费/套餐查询响应。请先打开中国移动 App，分别刷新话费余额和套餐余量，再刷新 Scriptable。"
      : "返回最近一次由中国移动 App 实际请求所捕获的数据；这不是后台主动实时查询。",
    fee: hasFee ? feeEntry.data : null,
    plan: hasPlan ? planEntry.data : null,
    meta: {
      source: "Egern 捕获的中国移动 App 实际响应",
      feeCapturedAt: hasFee ? feeEntry.capturedAt : null,
      planCapturedAt: hasPlan ? planEntry.capturedAt : null,
      feeHttpStatus: hasFee ? feeEntry.httpStatus : null,
      planHttpStatus: hasPlan ? planEntry.httpStatus : null,
      feeIsStale: feeStale,
      planIsStale: planStale,
      staleAfterMinutes: staleMinutes,
      latestCapturedAt: latestAt,
      lastSessionActivityAt: session.lastActivityAt || null,
    },
  };

  return respondJSON(ctx, payload);
}

function watchdog(ctx) {
  const feeEntry = cacheEntry(ctx, STORE.fee);
  const planEntry = cacheEntry(ctx, STORE.plan);
  const session = readSession(ctx);
  const health = readJSON(ctx, STORE.health, {}) || {};
  const alertAfterMinutes = numberEnv(ctx, "CM_ALERT_AFTER_MINUTES", 240, 20, 10080);
  const alertAfterMs = alertAfterMinutes * 60 * 1000;
  const latestAt = Math.max(
    feeEntry ? Number(feeEntry.capturedAt || 0) : 0,
    planEntry ? Number(planEntry.capturedAt || 0) : 0,
  );
  const lastQueryAt = latestAt || 0;
  const ageMs = lastQueryAt ? now() - lastQueryAt : Number.POSITIVE_INFINITY;

  health.watchdogLastRunAt = now();
  health.watchdogAgeMinutes = Number.isFinite(ageMs) ? Math.floor(ageMs / 60000) : null;

  // 只巡检查询响应时间，不调用中国移动接口，也不重放可能过期/带一次性签名的旧请求。
  if (ageMs >= alertAfterMs) {
    const lastAlertAt = Number(health.watchdogLastAlertAt || 0);
    const cooldownMs = 12 * 60 * 60 * 1000;
    if (now() - lastAlertAt >= cooldownMs) {
      try {
        ctx.notify({
          title: "中国移动数据可能已过期",
          body: lastQueryAt
            ? `已超过 ${alertAfterMinutes} 分钟没有捕获到新的话费/套餐查询响应。打开中国移动 App 分别刷新话费和套餐后，Scriptable 缓存才会更新。`
            : "还没有捕获到中国移动 App 的话费/套餐查询响应。请先打开 App 并刷新话费、套餐。",
          sound: false,
        });
      } catch (_) {}
      health.watchdogLastAlertAt = now();
    }
  }

  writeJSON(ctx, STORE.health, health);
}

export default async function (ctx) {
  const action = String(env(ctx, "CM_ACTION", "") || "").toLowerCase();

  try {
    if (action === "bridge") return bridge(ctx);
    if (action === "capture_request") {
      captureRequest(ctx);
      return;
    }
    if (action === "capture_cookie") {
      captureSetCookies(ctx);
      return;
    }
    if (action === "capture_data") {
      return await captureQueryResponse(ctx);
    }
    if (action === "watchdog") {
      watchdog(ctx);
      return;
    }
  } catch (_) {
    // 所有捕获/巡检异常均 fail-open：不阻断中国移动 App 的正常网络请求。
    if (action === "bridge") {
      return respondJSON(ctx, {
        ok: false,
        code: "BRIDGE_ERROR",
        message: "Egern 桥接脚本执行失败，请检查模块是否更新成功。",
        fee: null,
        plan: null,
      });
    }
  }
}
