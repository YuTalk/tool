/*
 * 中国移动 · Quantumult X Cookie 持久化修正版
 * 保存键：china_mobile_cookie
 * 修复：Max-Age<=0、任意过去时间的 Expires、Cookie 全部失效后的清空。
 */
(function () {
  "use strict";

  var COOKIE_KEY = "china_mobile_cookie";

  function log(message) {
    try { console.log("[中国移动 QX Cookie] " + message); } catch (e) {}
  }

  function readSetCookie(headers) {
    if (!headers) return [];
    var value = null;
    Object.keys(headers).some(function (key) {
      if (String(key).toLowerCase() === "set-cookie") {
        value = headers[key];
        return true;
      }
      return false;
    });
    if (value == null || value === "") return [];
    if (Array.isArray(value)) {
      return value.map(function (item) { return String(item || "").trim(); }).filter(Boolean);
    }
    return String(value).split(/,(?=\s*[^;,=\s]+=)/).map(function (item) {
      return item.trim();
    }).filter(Boolean);
  }

  function parseCookieHeader(cookieHeader) {
    var map = {};
    String(cookieHeader || "").split(";").forEach(function (part) {
      var item = part.trim();
      var index = item.indexOf("=");
      if (index <= 0) return;
      var name = item.slice(0, index).trim();
      if (name) map[name] = item.slice(index + 1).trim();
    });
    return map;
  }

  function applySetCookie(map, line) {
    var parts = String(line || "").split(";");
    var first = (parts.shift() || "").trim();
    var index = first.indexOf("=");
    if (index <= 0) return false;

    var name = first.slice(0, index).trim();
    var value = first.slice(index + 1).trim();
    if (!name) return false;

    var expired = false;
    parts.forEach(function (part) {
      var attr = part.trim();
      var pos = attr.indexOf("=");
      var key = (pos >= 0 ? attr.slice(0, pos) : attr).trim().toLowerCase();
      var val = pos >= 0 ? attr.slice(pos + 1).trim() : "";
      if (key === "max-age") {
        var seconds = Number(val);
        if (val !== "" && isFinite(seconds) && seconds <= 0) expired = true;
      } else if (key === "expires") {
        var time = Date.parse(val);
        if (isFinite(time) && time <= Date.now()) expired = true;
      }
    });

    if (expired) {
      if (Object.prototype.hasOwnProperty.call(map, name)) {
        delete map[name];
        return true;
      }
      return false;
    }

    if (map[name] !== value) {
      map[name] = value;
      return true;
    }
    return false;
  }

  try {
    if (typeof $response === "undefined" || !$response.headers) {
      $done({});
      return;
    }

    var lines = readSetCookie($response.headers);
    if (!lines.length) {
      $done({});
      return;
    }

    var previous = "";
    try { previous = $prefs.valueForKey(COOKIE_KEY) || ""; } catch (e) {}
    var map = parseCookieHeader(previous);
    var changed = false;
    lines.forEach(function (line) {
      if (applySetCookie(map, line)) changed = true;
    });

    if (changed) {
      var merged = Object.keys(map).map(function (name) {
        return name + "=" + map[name];
      }).join("; ");

      var saved;
      if (merged) saved = $prefs.setValueForKey(merged, COOKIE_KEY);
      else saved = $prefs.removeValueForKey(COOKIE_KEY);

      log(saved ? "已更新持久化 Cookie，字段数：" + Object.keys(map).length : "Cookie 持久化写入失败");
    }
    $done({});
  } catch (error) {
    log("处理异常：" + String(error && error.message ? error.message : error));
    $done({});
  }
})();
