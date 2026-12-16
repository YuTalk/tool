// 视频页 Shorts 栏删除：get_watch/next 响应里去掉含多个 shorts_video_cell 的栏
(function () {
  var arg = typeof $argument !== "undefined" ? $argument : {};
  if ( typeof $response === "undefined" || !$response.body) return $done({});
  var body = $response.body;
  var bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
  function readVarint(buf, pos) {
    var result = 0, shift = 0;
    while (pos < buf.length) {
      var b = buf[pos++];
      result += (b & 127) * Math.pow(2, shift);
      if (!(b & 128)) return { value: result, pos: pos };
      shift += 7;
      if (shift > 56) throw new Error("varint");
    }
    throw new Error("truncated");
  }
  function encodeVarint(v) {
    var out = [];
    do { var b = v % 128; v = Math.floor(v / 128); out.push(v ? b | 128 : b); } while (v);
    return out;
  }
  function parse(buf) {
    var fields = [], pos = 0;
    while (pos < buf.length) {
      var start = pos;
      var tag = readVarint(buf, pos); pos = tag.pos;
      var no = Math.floor(tag.value / 8), wire = tag.value % 8;
      if (no <= 0) throw new Error("field");
      var payloadStart = pos, payloadEnd = pos;
      if (wire === 0) { var r = readVarint(buf, pos); pos = r.pos; payloadEnd = pos; }
      else if (wire === 1) { pos += 8; payloadEnd = pos; }
      else if (wire === 5) { pos += 4; payloadEnd = pos; }
      else if (wire === 2) {
        var len = readVarint(buf, pos); pos = len.pos;
        payloadStart = pos; pos += len.value; payloadEnd = pos;
        if (pos > buf.length) throw new Error("truncated");
      } else throw new Error("wire");
      if (pos > buf.length) throw new Error("truncated");
      fields.push({ no: no, wire: wire, start: start, end: pos, payloadStart: payloadStart, payloadEnd: payloadEnd });
    }
    return fields;
  }
  function countShorts(buf) {
    var needle = "shorts_video_cell", count = 0;
    outer: for (var i = 0; i + needle.length <= buf.length; i++) {
      for (var j = 0; j < needle.length; j++) if (buf[i + j] !== needle.charCodeAt(j)) continue outer;
      count++; i += needle.length - 1;
    }
    return count;
  }
  function countText(buf, needle) { var c=0; outer: for (var i=0;i+needle.length<=buf.length;i++){ for(var j=0;j<needle.length;j++) if(buf[i+j]!==needle.charCodeAt(j)) continue outer; c++; i+=needle.length-1;} return c; }
  function concat(parts) {
    var total = 0; parts.forEach(function (p) { total += p.length; });
    var out = new Uint8Array(total), off = 0;
    parts.forEach(function (p) { out.set(p, off); off += p.length; });
    return out;
  }
  var removed = 0;
  function clean(buf, depth) {
    if (depth > 24) return buf;
    var fields;
    try { fields = parse(buf); } catch (e) { return buf; }
    var parts = [], changed = false;
    fields.forEach(function (f) {
      var raw = buf.subarray(f.start, f.end);
      if (f.wire === 2) {
        var payload = buf.subarray(f.payloadStart, f.payloadEnd);
        if (f.no === 51845067 && countShorts(payload) >= 1) { removed++; changed = true; return; }
        if (payload.length > 2 && countShorts(payload) >= 1) {
          var cleaned = clean(payload, depth + 1);
          if (cleaned !== payload) {
            changed = true;
            parts.push(concat([Uint8Array.from(encodeVarint(f.no * 8 + 2)), Uint8Array.from(encodeVarint(cleaned.length)), cleaned]));
            return;
          }
        }
      }
      parts.push(raw);
    });
    return changed ? concat(parts) : buf;
  }
  try {
    var out = clean(bytes, 0);
    if (typeof $notification !== "undefined") $notification.post("YouTube Shorts调试", "长度 " + bytes.length + " cell " + countShorts(bytes) + " reel " + countText(bytes,"reel") + " Shorts " + countText(bytes,"Shorts") + " 删除 " + removed, "");
    if (removed > 0 && out.length < bytes.length) return $done({ body: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) });
  } catch (e) {}
  return $done({});
})();
