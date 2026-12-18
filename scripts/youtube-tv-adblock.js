// Apple TV YouTube 去广告（Loon 专用）
// 方法来源：Eric Draken, Block YouTube Ads on AppleTV by Decrypting and Stripping Ads from Protobuf
// https://ericdraken.com/pfsense-decrypt-ad-traffic/
// 原理：YouTube 响应是 Protobuf。先找广告标记 pagead，再向前回溯广告段字段标签，
// 把字段号减 1（50195462→50195461、49399797→49399796），客户端把整段当未知字段忽略。
// 只改标签字节，不解码整包；找不到或校验不过就原样放行，绝不弄坏响应。
// 2026-12-18 回退版：加大版导致网络失败，已撤请求阶段脚本/www MITM/googlevideo 拒绝/多标记多字段，
// 回到第一版逻辑，只加 try/catch 兜底，脚本任何异常都原样放行不弄坏网络。
// 回退版网络正常但首页播放页都有广告，本版只加最安全一项：标记由 /pagead/ 放宽到 pagead，
// 多抓 pagead2.googlesyndication.com 等不带斜杠的变体；字段、回溯、端点、规则全不动。
// 仍须广告段字段标签长度覆盖标记才改，误伤面与回退版基本一致。
(function () {
  try {
  var body = $response && $response.body;
  if (!body || !(body instanceof Uint8Array) || body.length === 0) return $done({});

  var MARKER = [0x70, 0x61, 0x67, 0x65, 0x61, 0x64]; // pagead
  var FIELDS = [50195462, 49399797];
  var BACKTRACK = 4096;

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

  var changed = {};
  var markers = [];
  for (var i = 0; i + MARKER.length <= body.length; i++) {
    if (matchesAt(i, MARKER)) markers.push(i);
  }
  if (!markers.length) return $done({});

  FIELDS.forEach(function (field) {
    var tag = tagBytes(field), denatured = tagBytes(field - 1);
    markers.forEach(function (marker) {
      var start = Math.max(0, marker - BACKTRACK);
      // 取标记前最近的一个标签，且其长度须覆盖到标记处，避免误伤无关同名字段
      for (var pos = marker - tag.length; pos >= start; pos--) {
        if (!matchesAt(pos, tag)) continue;
        var len = readVarint(pos + tag.length);
        if (!len) continue;
        var end = len.next + len.value;
        if (end <= marker || end > body.length) continue;
        if (!changed[pos]) {
          for (var j = 0; j < denatured.length; j++) body[pos + j] = denatured[j];
          changed[pos] = true;
        }
        break;
      }
    });
  });

  if (!Object.keys(changed).length) return $done({});
  $done({ body: body });
  } catch (e) { return $done({}); }
})();
