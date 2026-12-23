// 基于 devchristian1337 上游 YouTubePlayback 请求逻辑瘦身：只处理 player/get_watch 去广告字段，无日志系统
(function () {
  "use strict";
  function done(o) { $done(o || {}); }
  try {
    var req = typeof $request !== "undefined" ? $request : null;
    if (!req || req.body == null) return done();
    var m = /\/youtubei\/v1\/(player|get_watch)(?:\?[^#]*)?$/i.exec(req.url || "");
    if (!m) return done();
    var endpoint = m[1].toLowerCase();
    var headers = req.headers || {};
    var ctype = "";
    for (var hk in headers) if (hk.toLowerCase() === "content-type") ctype = String(headers[hk]).toLowerCase();
    function cleanHeaders() {
      var o = {};
      for (var k in headers) {
        var lk = k.toLowerCase();
        if (lk !== "content-encoding" && lk !== "content-length") o[k] = headers[k];
      }
      return o;
    }
    // JSON 路径
    if (typeof req.body === "string" && (ctype.indexOf("json") >= 0 || /^\s*[\[{]/.test(req.body))) {
      var data = JSON.parse(req.body), changed = false;
      function ctx(c) {
        if (c && typeof c === "object" && "adSignalsInfo" in c) { delete c.adSignalsInfo; changed = true; }
      }
      function playerReq(p) {
        if (!p || typeof p !== "object") return;
        ctx(p.context);
        var cpc = p.playbackContext && p.playbackContext.contentPlaybackContext;
        if (cpc && typeof cpc === "object") {
          ["adParams", "forceAdParameters"].forEach(function (k) {
            if (k in cpc) { delete cpc[k]; changed = true; }
          });
          if (cpc.isInlinePlaybackNoAd !== true) { cpc.isInlinePlaybackNoAd = true; changed = true; }
        }
      }
      if (endpoint === "get_watch") { ctx(data.context); playerReq(data.playerRequest); }
      else playerReq(data);
      return done(changed ? { headers: cleanHeaders(), body: JSON.stringify(data) } : {});
    }
    // protobuf 路径
    var body = req.body instanceof Uint8Array ? req.body
      : req.body instanceof ArrayBuffer ? new Uint8Array(req.body)
      : ArrayBuffer.isView(req.body) ? new Uint8Array(req.body.buffer, req.body.byteOffset, req.body.byteLength) : null;
    if (!body || !body.length || body.length > 2097152) return done();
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
        if (!no) throw new Error("tag");
        var dataStart = st.pos;
        if (wire === 0) readVarint(buf, st);
        else if (wire === 1) st.pos += 8;
        else if (wire === 2) {
          var len = readVarint(buf, st);
          if (!Number.isSafeInteger(len) || len < 0 || len > buf.length - st.pos) throw new Error("truncated");
          dataStart = st.pos; st.pos += len;
        } else if (wire === 5) st.pos += 4;
        else throw new Error("wire");
        if (st.pos > buf.length) throw new Error("truncated");
        out.push({ no: no, wire: wire, start: start, end: st.pos, dataStart: dataStart, dataEnd: st.pos });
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
    // context：删字段 9 (adSignalsInfo)
    function procContext(buf) {
      var fs = fields(buf), parts = [], changed = false;
      fs.forEach(function (f) {
        if (f.no === 9 && f.wire === 2) changed = true;
        else parts.push(raw(buf, f));
      });
      return { body: changed ? concat(parts) : buf, changed: changed };
    }
    // contentPlaybackContext：删 12/25，置 50=1
    function procCpc(buf) {
      var fs = fields(buf), parts = [], changed = false, has50 = false;
      fs.forEach(function (f) {
        if ((f.no === 12 || f.no === 25) && f.wire === 2) changed = true;
        else if (f.no === 50 && f.wire === 0) {
          if (!has50) { parts.push(new Uint8Array([0x90, 0x03, 0x01])); has50 = true; }
          changed = true;
        } else parts.push(raw(buf, f));
      });
      if (!has50) { parts.push(new Uint8Array([0x90, 0x03, 0x01])); changed = true; }
      return { body: changed ? concat(parts) : buf, changed: changed };
    }
    // playerRequest：字段1 context，字段4 playbackContext>字段1 contentPlaybackContext
    function procPlayerReq(buf) {
      var fs = fields(buf), parts = [], changed = false;
      fs.forEach(function (f) {
        var sub = null;
        if (f.no === 1 && f.wire === 2) sub = procContext(buf.subarray(f.dataStart, f.dataEnd));
        else if (f.no === 4 && f.wire === 2) {
          var inner = buf.subarray(f.dataStart, f.dataEnd), ifs = fields(inner), iparts = [], ichanged = false;
          ifs.forEach(function (g) {
            if (g.no === 1 && g.wire === 2) {
              var r = procCpc(inner.subarray(g.dataStart, g.dataEnd));
              iparts.push(r.changed ? wrap(1, r.body) : raw(inner, g));
              ichanged = ichanged || r.changed;
            } else iparts.push(raw(inner, g));
          });
          sub = { body: ichanged ? concat(iparts) : inner, changed: ichanged };
        }
        if (sub && sub.changed) { parts.push(wrap(f.no, sub.body)); changed = true; }
        else parts.push(raw(buf, f));
      });
      return { body: changed ? concat(parts) : buf, changed: changed };
    }
    var result;
    if (endpoint === "get_watch") {
      var fs = fields(body), parts = [], changed = false;
      fs.forEach(function (f) {
        var sub = null;
        if (f.no === 1 && f.wire === 2) sub = procContext(body.subarray(f.dataStart, f.dataEnd));
        else if (f.no === 2 && f.wire === 2) sub = procPlayerReq(body.subarray(f.dataStart, f.dataEnd));
        if (sub && sub.changed) { parts.push(wrap(f.no, sub.body)); changed = true; }
        else parts.push(raw(body, f));
      });
      result = { body: changed ? concat(parts) : body, changed: changed };
    } else {
      result = procPlayerReq(body);
    }
    return done(result.changed ? { headers: cleanHeaders(), body: result.body } : {});
  } catch (e) {
    return done();
  }
})();
