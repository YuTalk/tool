// 视频页 Shorts 栏删除
(function () {
  if (typeof $response === "undefined" || !$response.body) return $done({});
  var body = $response.body;
  var bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
  var str = "";
  for (var i = 0; i < bytes.length; i += 8192) str += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  if (str.indexOf("Shorts") < 0) return $done({});
  function has(needle, start, end) { var p = str.indexOf(needle, start); return p >= 0 && p + needle.length <= end; }
  function count(needle, start, end) { var c = 0, p = start; while ((p = str.indexOf(needle, p)) >= 0 && p + needle.length <= end) { c++; p += needle.length; } return c; }
  function readVarint(pos, end) {
    var result = 0, shift = 0;
    while (pos < end) { var b = bytes[pos++]; result += (b & 127) * Math.pow(2, shift); if (!(b & 128)) return { value: result, pos: pos }; shift += 7; if (shift > 56) throw 0; }
    throw 0;
  }
  function encodeVarint(v) { var out = []; do { var b = v % 128; v = Math.floor(v / 128); out.push(v ? b | 128 : b); } while (v); return Uint8Array.from(out); }
  function concat(parts) { var t = 0; parts.forEach(function (p) { t += p.length; }); var out = new Uint8Array(t), o = 0; parts.forEach(function (p) { out.set(p, o); o += p.length; }); return out; }
  var removed = 0;
  function clean(start, end, depth) {
    if (depth > 24) return null;
    var fields = [], pos = start;
    try {
      while (pos < end) {
        var fs = pos, tag = readVarint(pos, end); pos = tag.pos;
        var no = Math.floor(tag.value / 8), wire = tag.value % 8;
        if (no <= 0) throw 0;
        var ps = pos, pe = pos;
        if (wire === 0) { pos = readVarint(pos, end).pos; pe = pos; }
        else if (wire === 1) { pos += 8; pe = pos; }
        else if (wire === 5) { pos += 4; pe = pos; }
        else if (wire === 2) { var len = readVarint(pos, end); pos = len.pos; ps = pos; pos += len.value; pe = pos; }
        else throw 0;
        if (pos > end) throw 0;
        fields.push({ no: no, wire: wire, start: fs, end: pos, ps: ps, pe: pe });
      }
    } catch (e) { return null; }
    var parts = [], changed = false;
    fields.forEach(function (f) {
      if (f.wire === 2 && f.pe - f.ps > 2 && has("Shorts", f.ps, f.pe)) {
        var before = removed;
        var cleaned = clean(f.ps, f.pe, depth + 1);
        if (removed > before && cleaned) {
          changed = true;
          parts.push(concat([encodeVarint(f.no * 8 + 2), encodeVarint(cleaned.length), cleaned]));
          return;
        }
        if (f.pe - f.ps < 200000 && count("reel", f.ps, f.pe) >= 3) { removed++; changed = true; return; }
      }
      parts.push(bytes.subarray(f.start, f.end));
    });
    return changed ? concat(parts) : null;
  }
  try {
    var out = clean(0, bytes.length, 0);
    if (removed > 0 && out) return $done({ body: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) });
  } catch (e) {}
  return $done({});
})();
