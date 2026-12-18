// YouTube 后台保活 Beta：切歌/续播(next)与播放心跳(player/heartbeat)响应里补后台标记
// JSON 递归置 playableInBackground 与 backgroundPlayerRender.backgroundAbility.active 为 true；
// protobuf 尽力处理：定位含播放状态字符串(OK 等)的子消息，把其中值为 0 的 varint 布尔字段置 1。
(function () {
  function enabled() {
    try {
      var a = typeof $argument !== "undefined" ? $argument : null;
      if (a == null) return true; // QX 无设置项默认开
      if (typeof a === "string") { try { a = JSON.parse(a); } catch (e) { return a !== "false"; } }
      if (Array.isArray(a)) return a[0] === true || a[0] === "true";
      if (typeof a === "object" && "background_playback" in a)
        return a.background_playback === true || a.background_playback === "true";
      return true;
    } catch (e) { return true; }
  }
  if (!enabled()) { $done({}); return; }

  function walk(o) {
    if (!o || typeof o !== "object") return;
    if (o.playabilityStatus && typeof o.playabilityStatus === "object") {
      o.playabilityStatus.playableInBackground = true;
      var r = o.playabilityStatus.backgroundPlayerRender;
      if (!r || typeof r !== "object") r = o.playabilityStatus.backgroundPlayerRender = {};
      if (!r.backgroundAbility || typeof r.backgroundAbility !== "object") r.backgroundAbility = {};
      r.backgroundAbility.active = true;
    }
    if ("playableInBackground" in o) o.playableInBackground = true;
    if (o.backgroundAbility && typeof o.backgroundAbility === "object") o.backgroundAbility.active = true;
    for (var k in o) walk(o[k]);
  }

  // protobuf 尽力处理
  function patchProto(bytes) {
    var STATUS = { OK: 1, UNPLAYABLE: 1, LOGIN_REQUIRED: 1, CONTENT_CHECK_REQUIRED: 1, AGE_CHECK_REQUIRED: 1, ERROR: 1 };
    function readVarint(b, i) {
      var v = 0, s = 0;
      while (i < b.length) { var c = b[i++]; v += (c & 127) * Math.pow(2, s); if (!(c & 128)) return [v, i]; s += 7; if (s > 63) return null; }
      return null;
    }
    // 返回该消息是否含状态字符串；就地把布尔 0 置 1（仅限含状态字符串的消息）
    function scan(b, start, end, depth) {
      if (depth > 8) return false;
      var fields = [], i = start, hasStatus = false;
      while (i < end) {
        var t = readVarint(b, i); if (!t) return false;
        var tag = t[0]; i = t[1];
        var field = Math.floor(tag / 8), wire = tag % 8;
        if (field <= 0) return false;
        if (wire === 0) {
          var v = readVarint(b, i); if (!v) return false;
          fields.push({ wire: 0, vStart: i, vEnd: v[1], value: v[0] }); i = v[1];
        } else if (wire === 2) {
          var l = readVarint(b, i); if (!l) return false;
          var len = l[0], ds = l[1], de = ds + len;
          if (de > end) return false;
          var str = "";
          if (len > 0 && len <= 64) { for (var j = ds; j < de; j++) str += String.fromCharCode(b[j]); }
          if (STATUS[str]) hasStatus = true;
          fields.push({ wire: 2, ds: ds, de: de }); i = de;
        } else if (wire === 5) { if (i + 4 > end) return false; i += 4; }
        else if (wire === 1) { if (i + 8 > end) return false; i += 8; }
        else return false;
      }
      if (i !== end) return false;
      for (var f = 0; f < fields.length; f++) {
        var fd = fields[f];
        if (fd.wire === 2 && fd.de > fd.ds) { if (scan(b, fd.ds, fd.de, depth + 1)) hasStatus = true; }
      }
      if (hasStatus) {
        for (var g = 0; g < fields.length; g++) {
          var gd = fields[g];
          if (gd.wire === 0 && gd.value === 0 && gd.vEnd - gd.vStart === 1) b[gd.vStart] = 1;
        }
      }
      return hasStatus;
    }
    var copy = new Uint8Array(bytes);
    return scan(copy, 0, copy.length, 0) ? copy : null;
  }

  try {
    var body = $response.body;
    var bytes = null;
    if (body && typeof body !== "string") bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
    else if (typeof $response.bodyBytes !== "undefined" && $response.bodyBytes) bytes = new Uint8Array($response.bodyBytes);

    if (bytes) {
      var text = "";
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch (e) { text = ""; }
      if (text && text.trim().charAt(0) === "{") {
        var obj = JSON.parse(text); walk(obj);
        $done({ body: JSON.stringify(obj) }); return;
      }
      var patched = patchProto(bytes);
      if (patched) { $done({ body: patched }); return; }
      $done({}); return;
    }
    if (!body) { $done({}); return; }
    var o2 = JSON.parse(body); walk(o2);
    $done({ body: JSON.stringify(o2) });
  } catch (e) { $done({}); }
})();
