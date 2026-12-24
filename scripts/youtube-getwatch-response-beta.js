// 基于 devchristian1337 上游 YouTubePlayback 响应逻辑瘦身：只处理 player/get_watch 去广告与后台标记，无日志系统
(function () {
  "use strict";
  function done(o) { $done(o || {}); }
  try {
    var req = typeof $request !== "undefined" ? $request : null;
    var resp = typeof $response !== "undefined" ? $response : null;
    if (!req || !resp || resp.body == null) return done();
    if (resp.status != null && Number(resp.status) !== 200) return done();
    var m = /\/youtubei\/v1\/(player|get_watch)(?:\?[^#]*)?$/i.exec(req.url || "");
    if (!m) return done();
    var endpoint = m[1].toLowerCase();
    var opts = {};
    try {
      if (typeof $argument !== "undefined" && $argument)
        opts = typeof $argument === "object" ? $argument : JSON.parse(String($argument));
    } catch (e) {}
    var background = !(opts.background_playback === false || opts.background_playback === "false");
    var headers = resp.headers || {}, ctype = "";
    for (var hk in headers) if (hk.toLowerCase() === "content-type") ctype = String(headers[hk]).toLowerCase().split(";")[0].trim();
    if (ctype === "application/vnd.yt-ump") return done();
    var isJsonType = /^(?:application\/(?:json|[\w.+-]+\+json)|text\/json)$/.test(ctype);
    var bytes = resp.body instanceof Uint8Array ? resp.body
      : resp.body instanceof ArrayBuffer ? new Uint8Array(resp.body)
      : ArrayBuffer.isView(resp.body) ? new Uint8Array(resp.body.buffer, resp.body.byteOffset, resp.body.byteLength) : null;
    var size = bytes ? bytes.length : String(resp.body).length;
    if (!size || size > 2097152) return done();
    if (bytes && bytes[0] === 31 && bytes[1] === 139) return done();
    // JSON 路径（最小处理）
    if (typeof resp.body === "string" || isJsonType) {
      var text = typeof resp.body === "string" ? resp.body : new TextDecoder("utf-8").decode(bytes);
      var data = JSON.parse(text), changed = false;
      var adKeys = ["adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams", "adParams"];
      function procPlayer(p) {
        if (!p || typeof p !== "object") return;
        adKeys.forEach(function (k) { if (k in p) { delete p[k]; changed = true; } });
        if (p.playbackTracking && typeof p.playbackTracking === "object" && "pageadViewthroughconversion" in p.playbackTracking) {
          delete p.playbackTracking.pageadViewthroughconversion; changed = true;
        }
        if (p.playerConfig && typeof p.playerConfig === "object") {
          ["adPlacementConfig", "adSignalsConfig"].forEach(function (k) {
            if (k in p.playerConfig) { delete p.playerConfig[k]; changed = true; }
          });
        }
        if (background && p.playabilityStatus && typeof p.playabilityStatus === "object") {
          if (p.playabilityStatus.playableInBackground !== true) {
            p.playabilityStatus.playableInBackground = true; changed = true;
          }
          var bpr = p.playabilityStatus.backgroundPlayerRender;
          if (!(bpr && bpr.backgroundAbility && bpr.backgroundAbility.active === true)) {
            p.playabilityStatus.backgroundPlayerRender = { backgroundAbility: { active: true } };
            changed = true;
          }
        }
      }
      if (endpoint === "player") procPlayer(data);
      else {
        // get_watch JSON：playerResponse 在顶层或嵌套一层
        var seen = [data];
        for (var i = 0; i < seen.length && i < 50; i++) {
          var cur = seen[i];
          if (!cur || typeof cur !== "object") continue;
          if (cur.playerResponse && typeof cur.playerResponse === "object") procPlayer(cur.playerResponse);
          else if (cur.playabilityStatus || cur.streamingData) procPlayer(cur);
          for (var k in cur) if (cur[k] && typeof cur[k] === "object") seen.push(cur[k]);
        }
      }
      if (!changed) return done();
      var outText = JSON.stringify(data);
      return done({ body: bytes ? new TextEncoder().encode(outText) : outText });
    }
    if (!bytes) return done();
    if (ctype && !/^(?:application\/(?:x-protobuf|protobuf|vnd\.google\.protobuf|octet-stream))$/.test(ctype)) return done();
    // protobuf 路径
    function readVarint(buf, st) {
      var r = 0, mul = 1;
      for (var i = 0; i < 10; i++) {
        if (st.pos >= buf.length) throw new Error("truncated");
        var b = buf[st.pos++];
        if (mul <= 9007199254740991) r += (b & 127) * mul;
        if (b < 128) return r;
        mul *= 128;
      }
      throw new Error("varint");
    }
    function fields(buf) {
      var st = { pos: 0 }, out = [], count = 0;
      while (st.pos < buf.length) {
        if (++count > 30000) throw new Error("field-limit");
        var start = st.pos, tag = readVarint(buf, st);
        var no = Math.floor(tag / 8), wire = tag % 8;
        if (no < 1 || no > 536870911) throw new Error("tag");
        var tagEnd = st.pos, dataStart = st.pos;
        if (wire === 0) readVarint(buf, st);
        else if (wire === 1) st.pos += 8;
        else if (wire === 2) {
          var len = readVarint(buf, st);
          if (!Number.isSafeInteger(len) || len < 0 || len > buf.length - st.pos) throw new Error("truncated");
          dataStart = st.pos; st.pos += len;
        } else if (wire === 5) st.pos += 4;
        else throw new Error("wire");
        if (st.pos > buf.length) throw new Error("truncated");
        out.push({ no: no, wire: wire, start: start, tagEnd: tagEnd, dataStart: dataStart, end: st.pos });
      }
      return out;
    }
    function encVarint(v) {
      var t = [];
      do { var r = v % 128; v = Math.floor(v / 128); t.push(r + (v ? 128 : 0)); } while (v);
      return new Uint8Array(t);
    }
    function concat(parts) {
      var total = 0, i;
      for (i = 0; i < parts.length; i++) total += parts[i].length;
      var out = new Uint8Array(total), off = 0;
      for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
      return out;
    }
    function wrap(no, payload) { return concat([encVarint(no * 8 + 2), encVarint(payload.length), payload]); }
    function raw(buf, f) { return buf.subarray(f.start, f.end); }
    // playabilityStatus：字段4=1，字段11>64657230>字段1=1
    function procStatus(buf) {
      var fs = fields(buf), parts = [], changed = false, has4 = false, has11 = false;
      fs.forEach(function (f) {
        if (f.no === 4 && f.wire === 0) {
          if (!has4) { parts.push(new Uint8Array([0x20, 0x01])); has4 = true; }
          changed = true;
        } else if (f.no === 11 && f.wire === 2) {
          has11 = true;
          var inner = buf.subarray(f.dataStart, f.end), ifs = fields(inner), iparts = [], ichanged = false, hasBig = false;
          ifs.forEach(function (g) {
            if (g.no === 64657230 && g.wire === 2) {
              hasBig = true;
              var deep = inner.subarray(g.dataStart, g.end), dfs = fields(deep), dparts = [], dchanged = false, has1 = false;
              dfs.forEach(function (h) {
                if (h.no === 1 && h.wire === 0) {
                  if (!has1) { dparts.push(new Uint8Array([0x08, 0x01])); has1 = true; }
                  dchanged = true;
                } else dparts.push(raw(deep, h));
              });
              if (!has1) { dparts.push(new Uint8Array([0x08, 0x01])); dchanged = true; }
              iparts.push(dchanged ? wrap(64657230, concat(dparts)) : raw(inner, g));
              ichanged = ichanged || dchanged;
            } else iparts.push(raw(inner, g));
          });
          if (!hasBig) {
            iparts.push(wrap(64657230, new Uint8Array([0x08, 0x01])));
            ichanged = true;
          }
          parts.push(ichanged ? wrap(11, concat(iparts)) : raw(buf, f));
          changed = changed || ichanged;
        } else parts.push(raw(buf, f));
      });
      if (!has4) { parts.push(new Uint8Array([0x20, 0x01])); changed = true; }
      if (!has11) { parts.push(wrap(11, wrap(64657230, new Uint8Array([0x08, 0x01])))); changed = true; }
      return { body: changed ? concat(parts) : buf, changed: changed };
    }
    // playerResponse Beta：只删字段68（保留字段7验证清晰度显示），字段2 playabilityStatus 置后台标记
    function procPlayer(buf) {
      var fs = fields(buf), parts = [], changed = false, hasStatus = false;
      fs.forEach(function (f) {
        if (f.no === 68 && f.wire === 2) changed = true; // Beta 清晰度验证：保留字段7，只删广告字段68
        else if (background && f.no === 2 && f.wire === 2) {
          hasStatus = true;
          var r = procStatus(buf.subarray(f.dataStart, f.end));
          parts.push(r.changed ? wrap(2, r.body) : raw(buf, f));
          changed = changed || r.changed;
        } else parts.push(raw(buf, f));
      });
      if (!hasStatus && !changed) return { body: buf, changed: false };
      return { body: changed ? concat(parts) : buf, changed: changed };
    }
    var result;
    if (endpoint === "player") {
      result = procPlayer(bytes);
    } else {
      // get_watch：顶层字段1 > 字段2 = playerResponse
      var fs = fields(bytes), parts = [], changed = false;
      fs.forEach(function (f) {
        if (f.no === 1 && f.wire === 2) {
          var inner = bytes.subarray(f.dataStart, f.end), ifs = fields(inner), iparts = [], ichanged = false;
          ifs.forEach(function (g) {
            if (g.no === 2 && g.wire === 2) {
              var r = procPlayer(inner.subarray(g.dataStart, g.end));
              iparts.push(r.changed ? wrap(2, r.body) : raw(inner, g));
              ichanged = ichanged || r.changed;
            } else iparts.push(raw(inner, g));
          });
          parts.push(ichanged ? wrap(1, concat(iparts)) : raw(bytes, f));
          changed = changed || ichanged;
        } else parts.push(raw(bytes, f));
      });
      result = { body: changed ? concat(parts) : bytes, changed: changed };
    }
    return done(result.changed ? { body: result.body } : {});
  } catch (e) {
    return done();
  }
})();
