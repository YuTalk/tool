// Apple TV YouTube 去广告（Loon 专用，只 tvOS，不影响手机）
// 方法来源：Eric Draken 的 Protobuf 改字节法 https://ericdraken.com/pfsense-decrypt-ad-traffic/
// 2026-12-18 加大力度：更多端点/标记/字段，JSON 响应删广告键，请求设 isInlinePlaybackNoAd，
// 首页优先只失效含广告标记的那一条目，找不到条目才失效外层容器，避免整页空白。
// 只改标签字节或删明确广告键；校验不过原样放行，绝不弄坏响应。
(function () {
  var url = ($request && $request.url) || "";
  var isRequest = typeof $response === "undefined" || !$response;

  function toText(body) {
    if (typeof body === "string") return body;
    if (body instanceof Uint8Array) {
      var s = "";
      for (var i = 0; i < body.length; i += 8192) {
        s += String.fromCharCode.apply(null, body.subarray(i, i + 8192));
      }
      return s;
    }
    return null;
  }
  function toBytes(text) {
    var out = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
    return out;
  }
  function looksJson(text) {
    if (!text) return false;
    var t = text.replace(/^\s+/, "");
    return t.charAt(0) === "{" || t.charAt(0) === "[";
  }

  var AD_KEYS = {
    adPlacements: 1, adSlots: 1, playerAds: 1, adBreakHeartbeatParams: 1,
    adBreakParams: 1, instreamAdBreakRenderer: 1, adSlotRenderer: 1,
    promotedSparklesWebRenderer: 1, promotedVideoRenderer: 1,
    searchPyvRenderer: 1, compactPromotedVideoRenderer: 1,
    promotedVideoInlineMutedRenderer: 1, displayAdRenderer: 1,
    bannerPromoRenderer: 1, statementBannerRenderer: 1
  };
  function pruneJson(node) {
    var changed = false;
    if (Array.isArray(node)) {
      for (var i = node.length - 1; i >= 0; i--) {
        var item = node[i];
        if (item && typeof item === "object") {
          var keys = Object.keys(item);
          var isAdItem = keys.some(function (k) { return AD_KEYS[k]; });
          if (isAdItem && keys.length <= 3) { node.splice(i, 1); changed = true; continue; }
        }
        if (pruneJson(item)) changed = true;
      }
      return changed;
    }
    if (node && typeof node === "object") {
      Object.keys(node).forEach(function (k) {
        if (AD_KEYS[k]) { delete node[k]; changed = true; }
        else if (pruneJson(node[k])) changed = true;
      });
    }
    return changed;
  }

  // 请求阶段：JSON 请求设 isInlinePlaybackNoAd，让服务器少发广告（电视若走 Protobuf 则跳过）
  if (isRequest) {
    var reqBody = $request && $request.body;
    var reqText = toText(reqBody);
    if (!looksJson(reqText)) return $done({});
    try {
      var req = JSON.parse(reqText);
      var changedReq = false;
      (function walk(n) {
        if (!n || typeof n !== "object") return;
        if (n.contentPlaybackContext && typeof n.contentPlaybackContext === "object") {
          if (n.contentPlaybackContext.isInlinePlaybackNoAd !== true) {
            n.contentPlaybackContext.isInlinePlaybackNoAd = true; changedReq = true;
          }
        }
        Object.keys(n).forEach(function (k) { walk(n[k]); });
      })(req);
      if (!changedReq) return $done({});
      var outReq = JSON.stringify(req);
      return $done({ body: reqBody instanceof Uint8Array ? toBytes(outReq) : outReq });
    } catch (e) { return $done({}); }
  }

  var body = $response && $response.body;
  if (!body || body.length === 0) return $done({});

  // JSON 响应：删广告键；ad_break 的 adThrottled 改 true
  var text = toText(body);
  if (looksJson(text)) {
    try {
      var data = JSON.parse(text);
      var changedJson = pruneJson(data);
      if (data && typeof data === "object" && data.adThrottled === false) {
        data.adThrottled = true; changedJson = true;
      }
      if (!changedJson) return $done({});
      var outText = JSON.stringify(data);
      return $done({ body: body instanceof Uint8Array ? toBytes(outText) : outText });
    } catch (e) { /* 不是合法 JSON 就走二进制处理 */ }
  }

  if (!(body instanceof Uint8Array)) return $done({});

  var MARKERS = [
    "/pagead/", "pagead2.googlesyndication.com", "googleads.g.doubleclick.net",
    "googlesyndication.com", "doubleclick.net", "/pcs/activeview",
    "/api/stats/ads", "adservice.google", "/pagead/adview"
  ].map(function (m) {
    var a = []; for (var i = 0; i < m.length; i++) a.push(m.charCodeAt(i)); return a;
  });

  // 条目级字段（优先，只去掉含广告的那一条）：RichItem/ItemSection、VideoWithContext
  var ITEM_FIELDS = [
    { field: 50195462, maxLen: 262144 },
    { field: 153515154, maxLen: 131072 }
  ];
  // 容器级字段（条目级找不到才用）：RichGrid/SecondaryResults、RichSection/Shelf
  var BOX_FIELDS = [
    { field: 49399797, maxLen: 524288 },
    { field: 51845067, maxLen: 131072 }
  ];
  var BACKTRACK = 32768;
  var playback = /\/(player|get_watch)(\?|$)/.test(url) || url.indexOf("/player/ad_break") >= 0;

  function tagBytes(field) {
    var v = field * 8 + 2, out = [];
    while (v >= 128) { out.push((v % 128) + 128); v = Math.floor(v / 128); }
    out.push(v);
    return out;
  }
  function readVarint(pos) {
    var result = 0, shift = 0;
    for (var i = 0; i < 5 && pos + i < body.length; i++) {
      var b = body[pos + i];
      result += (b & 0x7f) * Math.pow(2, shift);
      if (!(b & 0x80)) return { value: result, next: pos + i + 1 };
      shift += 7;
    }
    return null;
  }
  function matchesAt(pos, bytes) {
    if (pos < 0 || pos + bytes.length > body.length) return false;
    for (var i = 0; i < bytes.length; i++) if (body[pos + i] !== bytes[i]) return false;
    return true;
  }

  var markers = [];
  MARKERS.forEach(function (m) {
    for (var i = 0; i + m.length <= body.length; i++) {
      if (matchesAt(i, m)) markers.push(i);
    }
  });
  if (!markers.length) return $done({});

  var changed = {};
  // 找覆盖标记、长度最小（最具体）的候选段，避免误伤整页
  function smallestCovering(spec, marker) {
    var tag = tagBytes(spec.field);
    var start = Math.max(0, marker - BACKTRACK);
    var best = null;
    for (var pos = marker - tag.length; pos >= start; pos--) {
      if (!matchesAt(pos, tag)) continue;
      var len = readVarint(pos + tag.length);
      if (!len) continue;
      var end = len.next + len.value;
      if (end <= marker || end > body.length) continue;
      if (len.value > spec.maxLen) continue;
      if (!best || len.value < best.len) best = { pos: pos, len: len.value, tag: tag, field: spec.field };
    }
    return best;
  }
  function denature(cand) {
    if (!cand || changed[cand.pos]) return false;
    var d = tagBytes(cand.field - 1);
    if (d.length !== cand.tag.length) return false;
    for (var j = 0; j < d.length; j++) body[cand.pos + j] = d[j];
    changed[cand.pos] = true;
    return true;
  }

  markers.forEach(function (marker) {
    var hit = false;
    ITEM_FIELDS.forEach(function (spec) {
      if (denature(smallestCovering(spec, marker))) hit = true;
    });
    // 播放页广告段可能不在条目里，容器也一起失效；信息流只在条目没命中时才动容器，防整页空白
    if (playback || !hit) {
      BOX_FIELDS.forEach(function (spec) {
        denature(smallestCovering(spec, marker));
      });
    }
  });

  if (!Object.keys(changed).length) return $done({});
  $done({ body: body });
})();
