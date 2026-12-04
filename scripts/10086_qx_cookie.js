/*
 * 中国移动 · Quantumult X 登录响应 Cookie 捕获
 *
 * 作用：
 * 1. 读取中国移动 autoLogin 响应中的 Set-Cookie。
 * 2. 将 Set-Cookie 中的 cookie-name=cookie-value 合并到 QX 持久化 Cookie。
 * 3. 写入官方 ChinaMobile 10086.js 使用的键：china_mobile_cookie。
 *
 * 不记录手机号、Cookie 值、请求正文或登录参数。
 */

(function () {
  "use strict";

  var COOKIE_KEY = "china_mobile_cookie";

  function log(message) {
    try {
      console.log("[中国移动 QX Cookie] " + message);
    } catch (e) {}
  }

  function readSetCookie(headers) {
    if (!headers) return [];

    var value = null;
    var keys = Object.keys(headers);

    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i]).toLowerCase() === "set-cookie") {
        value = headers[keys[i]];
        break;
      }
    }

    if (value == null || value === "") return [];

    if (Array.isArray(value)) {
      return value.map(function (item) {
        return String(item || "").trim();
      }).filter(Boolean);
    }

    value = String(value);

    /*
     * 少数环境会把多条 Set-Cookie 合并成一个字符串。
     * 仅在逗号后面紧跟新的 name=value 时切分，
     * 不会按 Expires 日期中的逗号直接切分。
     */
    return value.split(/,(?=\s*[^;,=\s]+=)/).map(function (item) {
      return item.trim();
    }).filter(Boolean);
  }

  function parseCookieHeader(cookieHeader) {
    var result = {};
    String(cookieHeader || "").split(";").forEach(function (part) {
      var item = part.trim();
      var equal = item.indexOf("=");
      if (equal <= 0) return;

      var name = item.slice(0, equal).trim();
      var value = item.slice(equal + 1).trim();

      if (!name) return;
      result[name] = value;
    });
    return result;
  }

  function applySetCookie(cookieMap, line) {
    line = String(line || "").trim();
    if (!line) return false;

    var parts = line.split(";");
    var first = (parts.shift() || "").trim();
    var equal = first.indexOf("=");
    if (equal <= 0) return false;

    var name = first.slice(0, equal).trim();
    var value = first.slice(equal + 1).trim();

    if (!name) return false;

    // Set-Cookie 的后续属性只用于控制 Cookie，不应放进 Cookie 请求头。
    var attrs = {};
    parts.forEach(function (part) {
      var p = part.trim();
      var i = p.indexOf("=");
      if (i > 0) {
        attrs[p.slice(0, i).trim().toLowerCase()] = p.slice(i + 1).trim();
      } else if (p) {
        attrs[p.toLowerCase()] = true;
      }
    });

    var expired = attrs["max-age"] === "0" ||
      (typeof attrs.expires === "string" &&
       /1970|Thu,\s*01 Jan 1970/i.test(attrs.expires));

    if (expired) {
      if (Object.prototype.hasOwnProperty.call(cookieMap, name)) {
        delete cookieMap[name];
        return true;
      }
      return false;
    }

    if (cookieMap[name] !== value) {
      cookieMap[name] = value;
      return true;
    }

    return false;
  }

  try {
    if (typeof $response === "undefined" || !$response.headers) {
      log("没有取得响应头，跳过");
      $done({});
      return;
    }

    var setCookies = readSetCookie($response.headers);
    if (!setCookies.length) {
      $done({});
      return;
    }

    var oldCookie = "";
    try {
      oldCookie = $prefs.valueForKey(COOKIE_KEY) || "";
    } catch (e) {}

    var cookieMap = parseCookieHeader(oldCookie);
    var changed = false;

    setCookies.forEach(function (line) {
      if (applySetCookie(cookieMap, line)) changed = true;
    });

    var merged = Object.keys(cookieMap).map(function (name) {
      return name + "=" + cookieMap[name];
    }).join("; ");

    if (changed && merged) {
      var saved = false;
      try {
        saved = $prefs.setValueForKey(merged, COOKIE_KEY);
      } catch (e) {}

      if (saved) {
        log("已更新 Cookie，字段数：" + Object.keys(cookieMap).length);
      } else {
        log("Cookie 写入 QX 持久化存储失败");
      }
    }

    $done({});
  } catch (error) {
    log("处理异常：" + String(error && error.message ? error.message : error));
    $done({});
  }
})();
