// YouTube Music 歌词翻译（QX/Loon/Stash 三端共用）
// 原理：歌词页是 youtubei/v1/browse 请求（browseId 以 MPLYt 开头），响应是 protobuf。
// 同步歌词在扩展字段 465160965(timedLyricsRender) -> 4(timedLyricsContent) -> 1(重复 runs) -> 1(text)；
// 纯文本歌词在扩展字段 221496734(musicDescriptionShelfRenderer) -> 3(description) -> 1(runs) -> 1(text)。
// 只翻译不补词：原文行后追加中文译文行，翻译失败原样返回。免费源 clients5（谷歌词典接口），失败回退 gtx。
// 只在打开歌词页时运行一次，不常驻、不轮询。
(function () {
  var enabled = true;
  try {
    if (typeof $argument !== "undefined" && $argument) {
      var a = typeof $argument === "object" ? $argument : JSON.parse(String($argument));
      if (a && typeof a.lyric_translation !== "undefined") enabled = a.lyric_translation === true || a.lyric_translation === "true" || a.lyric_translation === 1;
    }
  } catch (e) {}
  function done(body) {
    if (body) {
      var isQX = typeof $task !== "undefined" && typeof $configuration !== "undefined";
      if (isQX) $done({ bodyBytes: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) });
      else $done({ body: body });
    } else $done({});
  }
  if (!enabled || typeof $response === "undefined") { done(null); return; }
  var raw = $response.bodyBytes || $response.body;
  var bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw)
    : (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(raw)) ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    : null;
  if (!bytes || !bytes.length) { done(null); return; }
  // 请求体里有 MPLYt 才是歌词页；拿不到请求体时只处理同步歌词字段（该字段只出现在歌词页）
  var reqRaw = (typeof $request !== "undefined" && $request) ? ($request.bodyBytes || $request.body) : null;
  var reqBytes = reqRaw instanceof ArrayBuffer ? new Uint8Array(reqRaw)
    : (reqRaw && ArrayBuffer.isView && ArrayBuffer.isView(reqRaw)) ? new Uint8Array(reqRaw.buffer, reqRaw.byteOffset, reqRaw.byteLength)
    : (typeof reqRaw === "string" ? new TextEncoder().encode(reqRaw) : null);
  function containsMPLY(b) {
    if (!b) return false;
    for (var i = 0; i + 5 <= b.length; i++) if (b[i] === 77 && b[i+1] === 80 && b[i+2] === 76 && b[i+3] === 89 && b[i+4] === 116) return true;
    return false;
  }
  var isLyricsPage = containsMPLY(reqBytes);

  // ---- protobuf 通用解析/重建（保留未改字段原样）----
  function readVarint(b, pos) {
    var result = 0, shift = 0, start = pos;
    while (pos < b.length && pos - start < 10) {
      var byte = b[pos++];
      result += (byte & 0x7f) * Math.pow(2, shift);
      if (!(byte & 0x80)) return [result, pos];
      shift += 7;
    }
    return null;
  }
  function writeVarint(n) {
    var out = [];
    while (n >= 128) { out.push((n % 128) | 0x80); n = Math.floor(n / 128); }
    out.push(n);
    return out;
  }
  // 解析一层字段；失败返回 null
  function parseFields(b) {
    var fields = [], pos = 0;
    while (pos < b.length) {
      var start = pos;
      var tag = readVarint(b, pos); if (!tag) return null;
      var no = Math.floor(tag[0] / 8), wire = tag[0] % 8; pos = tag[1];
      if (no <= 0) return null;
      if (wire === 0) { var v = readVarint(b, pos); if (!v) return null; pos = v[1]; fields.push({ no: no, wire: wire, raw: b.subarray(start, pos) }); }
      else if (wire === 2) {
        var len = readVarint(b, pos); if (!len) return null; pos = len[1];
        if (pos + len[0] > b.length) return null;
        fields.push({ no: no, wire: wire, value: b.subarray(pos, pos + len[0]), raw: b.subarray(start, pos + len[0]) });
        pos += len[0];
      }
      else if (wire === 1) { if (pos + 8 > b.length) return null; pos += 8; fields.push({ no: no, wire: wire, raw: b.subarray(start, pos) }); }
      else if (wire === 5) { if (pos + 4 > b.length) return null; pos += 4; fields.push({ no: no, wire: wire, raw: b.subarray(start, pos) }); }
      else return null;
    }
    return pos === b.length ? fields : null;
  }
  function encodeField(no, valueBytes) {
    var head = writeVarint(no * 8 + 2).concat(writeVarint(valueBytes.length));
    var out = new Uint8Array(head.length + valueBytes.length);
    out.set(head, 0); out.set(valueBytes, head.length);
    return out;
  }
  function concat(parts) {
    var total = 0, i;
    for (i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total), pos = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], pos); pos += parts[i].length; }
    return out;
  }
  var dec = new TextDecoder("utf-8", { fatal: true });
  var enc = new TextEncoder();
  function tryText(b) { try { return dec.decode(b); } catch (e) { return null; } }

  // 收集歌词行：{getText, rebuild(newText)->bytes} 通过路径替换实现
  // transform(bytes, depth) 返回新 bytes 或 null（未改）；lyricLines 收集原文，applyMap 填译文后二次调用
  var lyricLines = [];
  var transMap = null;
  function isChinese(s) { return /[一-鿿]/.test(s) && !/[぀-ヿ가-힯]/.test(s); }

  // 处理 timedLyricsContent / description 的 runs 层：field1 重复 run，每个 run field1=text
  function processRuns(b, wholeText) {
    var fields = parseFields(b); if (!fields) return null;
    var changed = false, parts = [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (f.no === 1 && f.wire === 2) {
        var runFields = parseFields(f.value);
        if (runFields) {
          var runParts = [], runChanged = false;
          for (var j = 0; j < runFields.length; j++) {
            var rf = runFields[j];
            if (rf.no === 1 && rf.wire === 2) {
              var text = tryText(rf.value);
              if (text != null && text.trim()) {
                if (!transMap) { lyricLines.push({ text: text, whole: wholeText }); }
                else {
                  var dst = transMap[text];
                  if (dst && dst !== text.trim()) {
                    var newText = wholeText ? dst : text + "\n" + dst;
                    runParts.push(encodeField(1, enc.encode(newText)));
                    runChanged = true; continue;
                  }
                }
              }
            }
            runParts.push(rf.raw);
          }
          if (runChanged) { parts.push(encodeField(1, concat(runParts))); changed = true; continue; }
        }
      }
      parts.push(f.raw);
    }
    return changed ? concat(parts) : null;
  }

  function walk(b, depth) {
    if (depth > 12 || b.length < 2) return null;
    var fields = parseFields(b); if (!fields) return null;
    var changed = false, parts = [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i], replaced = null;
      if (f.wire === 2 && f.value.length >= 2) {
        if (f.no === 465160965) {
          // timedLyricsRender -> field4 timedLyricsContent
          var inner = parseFields(f.value);
          if (inner) {
            var ip = [], ic = false;
            for (var k = 0; k < inner.length; k++) {
              var nf = inner[k];
              if (nf.no === 4 && nf.wire === 2) {
                var r = processRuns(nf.value, false);
                if (r) { ip.push(encodeField(4, r)); ic = true; continue; }
                if (!transMap) processRuns(nf.value, false);
              }
              ip.push(nf.raw);
            }
            if (ic) replaced = encodeField(f.no, concat(ip));
          }
        } else if (f.no === 221496734 && isLyricsPage) {
          // musicDescriptionShelfRenderer -> field3 description（纯文本歌词，整段在一个 run 里）
          var inner2 = parseFields(f.value);
          if (inner2) {
            var ip2 = [], ic2 = false;
            for (var k2 = 0; k2 < inner2.length; k2++) {
              var nf2 = inner2[k2];
              if (nf2.no === 3 && nf2.wire === 2) {
                var r2 = processRuns(nf2.value, true);
                if (r2) { ip2.push(encodeField(3, r2)); ic2 = true; continue; }
                if (!transMap) processRuns(nf2.value, true);
              }
              ip2.push(nf2.raw);
            }
            if (ic2) replaced = encodeField(f.no, concat(ip2));
          }
        } else {
          replaced = walk(f.value, depth + 1);
          if (replaced) replaced = encodeField(f.no, replaced);
        }
      }
      if (replaced) { parts.push(replaced); changed = true; }
      else parts.push(f.raw);
    }
    return changed ? concat(parts) : null;
  }

  walk(bytes, 0);
  if (!lyricLines.length) { done(null); return; }
  // 待译行：整段歌词拆行，同步歌词逐行；中文行跳过
  var queryLines = [], seen = {};
  lyricLines.forEach(function (l) {
    l.text.split("\n").forEach(function (line) {
      var t = line.trim();
      if (t && !isChinese(t) && !seen[t]) { seen[t] = 1; queryLines.push(t); }
    });
  });
  if (!queryLines.length) { done(null); return; }
  if (queryLines.join("\n").length > 4500) queryLines = queryLines.slice(0, 80);

  function buildMap(translatedText) {
    var transLines = String(translatedText || "").split("\n");
    if (transLines.length !== queryLines.length) return null;
    var map = {}, any = false;
    queryLines.forEach(function (line, i) {
      var dst = (transLines[i] || "").trim();
      if (dst && dst !== line) { map[line] = dst; any = true; }
    });
    return any ? map : null;
  }
  function applyAndDone(lineMap) {
    if (!lineMap) { done(null); return; }
    transMap = {};
    lyricLines.forEach(function (l) {
      var dstLines = l.text.split("\n").map(function (line) {
        var t = line.trim();
        return lineMap[t] || null;
      });
      if (dstLines.some(function (x) { return x; })) {
        transMap[l.text] = l.whole
          ? l.text.split("\n").map(function (line, i) { return dstLines[i] ? line + "\n" + dstLines[i] : line; }).join("\n")
          : dstLines.filter(Boolean).join(" ");
      }
    });
    if (!Object.keys(transMap).length) { done(null); return; }
    var out = walk(bytes, 0);
    done(out);
  }

  var isQX = typeof $task !== "undefined" && typeof $configuration !== "undefined";
  var isStash = typeof $script !== "undefined";
  function fetchText(url, cb) {
    if (isQX) {
      $task.fetch({ url: url }).then(function (r) { cb(r && r.statusCode === 200 ? r.body : null); }, function () { cb(null); });
    } else if (isStash) {
      $httpClient.get({ url: url, timeout: 8 }, function (e, r, d) { cb(!e && r && r.status === 200 ? d : null); });
    } else {
      // Loon timeout 单位毫秒
      $httpClient.get({ url: url, timeout: 8000 }, function (e, r, d) { cb(!e && r && r.status === 200 ? d : null); });
    }
  }
  var query = queryLines.join("\n");
  fetchText("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=zh-CN&q=" + encodeURIComponent(query), function (body) {
    var map = null;
    try {
      var result = JSON.parse(body);
      var translated = Array.isArray(result) ? (typeof result[0] === "string" ? result[0] : (Array.isArray(result[0]) ? result[0][0] : null)) : null;
      map = buildMap(translated);
    } catch (e) {}
    if (map) { applyAndDone(map); return; }
    fetchText("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=" + encodeURIComponent(query), function (body2) {
      var map2 = null;
      try {
        var segs = JSON.parse(body2)[0];
        var joined = segs.map(function (s) { return s[0]; }).join("");
        map2 = buildMap(joined);
        if (!map2) {
          map2 = {};
          segs.forEach(function (s) { if (s[1] && s[0]) map2[String(s[1]).trim()] = String(s[0]).trim(); });
          if (!Object.keys(map2).length) map2 = null;
        }
      } catch (e) {}
      applyAndDone(map2);
    });
  });
})();
