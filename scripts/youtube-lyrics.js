// YouTube Music 歌词翻译（轻量版：只挂 get_panel，不再内嵌上游去广告脚本；browse 去广告走上游 response 脚本）
// 为什么合并：Loon/QX/Stash 同一响应只执行第一条匹配的 response 脚本，
// browse 若分两条写，排后面的歌词翻译永远轮不到。所以 browse 只挂这一条：
// 先跑原版去广告逻辑，再对歌词页响应做歌词翻译，最后统一 $done。
// 歌词原理：老大抓包证实 iOS Music 歌词走 youtubei/v1/get_panel（旧 browse MPLYt 也保留），响应是 protobuf。
// 同步歌词在扩展字段 465160965(timedLyricsRender) -> 4(timedLyricsContent) -> 1(重复 runs) -> 1(text)；
// 纯文本歌词在扩展字段 221496734(musicDescriptionShelfRenderer) -> 3(description) -> 1(runs) -> 1(text)。
// 只翻译不补词：原文行后追加中文译文行，翻译失败原样返回。免费源 clients5，失败回退 gtx。
// 只在打开歌词页时多跑一次翻译请求，普通 browse 不发翻译请求。
// 日志等级和 Spotify 一样：只弹报错（默认）/报错加来源/全部，方便排查歌词翻译
(function () {
  var lyricEnabled = true;
  var lyricOpts = {};
  try {
    if (typeof $argument !== "undefined" && $argument) {
      var a = typeof $argument === "object" ? $argument : JSON.parse(String($argument));
      if (a) { lyricOpts = a; if (typeof a.lyric_translation !== "undefined") lyricEnabled = a.lyric_translation === true || a.lyric_translation === "true" || a.lyric_translation === 1; }
    }
  } catch (e) {}

  // 日志等级（和 Spotify 一样）：只弹报错（默认）/报错加来源/全部；QX 无设置项默认只弹报错
  var logRaw = String(lyricOpts.logLevel || "").trim();
  var logNum = ({ "只弹报错": 2, "报错加来源": 3, "全部": 4 })[logRaw];
  if (typeof logNum === "undefined") logNum = ({ OFF: 0, ERROR: 1, WARN: 2, INFO: 3, DEBUG: 4, ALL: 5 })[logRaw.toUpperCase()];
  if (typeof logNum === "undefined") logNum = 2;
  function logMsg(level, text) {
    var need = ({ ERROR: 1, WARN: 2, INFO: 3, DEBUG: 4 })[level] || 2;
    if (logNum >= 4) { try { console.log("[YouTube歌词翻译] " + text); } catch (e) {} }
    if (logNum < need) return;
    try {
      if (typeof $notification !== "undefined") $notification.post("歌词翻译", "", text);
      else if (typeof $notify !== "undefined") $notify("歌词翻译", "", text);
    } catch (e) {}
  }

  // 百度翻译签名用 MD5（与 Spotify 歌词翻译脚本同一实现）
  let md5;!function(){"use strict";function t(t){if(t)d[0]=d[16]=d[1]=d[2]=d[3]=d[4]=d[5]=d[6]=d[7]=d[8]=d[9]=d[10]=d[11]=d[12]=d[13]=d[14]=d[15]=0,this.blocks=d,this.buffer8=l;else if(a){var r=new ArrayBuffer(68);this.buffer8=new Uint8Array(r),this.blocks=new Uint32Array(r)}else this.blocks=[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];this.h0=this.h1=this.h2=this.h3=this.start=this.bytes=this.hBytes=0,this.finalized=this.hashed=!1,this.first=!0}var r="input is invalid type",e="object"==typeof window,i=e?window:{};i.JS_MD5_NO_WINDOW&&(e=!1);var s=!e&&"object"==typeof self,h=!i.JS_MD5_NO_NODE_JS&&"object"==typeof process&&process.versions&&process.versions.node;h?i=global:s&&(i=self);var f=!i.JS_MD5_NO_COMMON_JS&&"object"==typeof module&&module.exports,o="function"==typeof define&&define.amd,a=!i.JS_MD5_NO_ARRAY_BUFFER&&"undefined"!=typeof ArrayBuffer,n="0123456789abcdef".split(""),u=[128,32768,8388608,-2147483648],y=[0,8,16,24],c=["hex","array","digest","buffer","arrayBuffer","base64"],p="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".split(""),d=[],l;if(a){var A=new ArrayBuffer(68);l=new Uint8Array(A),d=new Uint32Array(A)}!i.JS_MD5_NO_NODE_JS&&Array.isArray||(Array.isArray=function(t){return"[object Array]"===Object.prototype.toString.call(t)}),!a||!i.JS_MD5_NO_ARRAY_BUFFER_IS_VIEW&&ArrayBuffer.isView||(ArrayBuffer.isView=function(t){return"object"==typeof t&&t.buffer&&t.buffer.constructor===ArrayBuffer});var b=function(r){return function(e){return new t(!0).update(e)[r]()}},v=function(){var r=b("hex");h&&(r=w(r)),r.create=function(){return new t},r.update=function(t){return r.create().update(t)};for(var e=0;e<c.length;++e){var i=c[e];r[i]=b(i)}return r},w=function(t){var e=eval("require('crypto')"),i=eval("require('buffer').Buffer"),s=function(s){if("string"==typeof s)return e.createHash("md5").update(s,"utf8").digest("hex");if(null===s||void 0===s)throw r;return s.constructor===ArrayBuffer&&(s=new Uint8Array(s)),Array.isArray(s)||ArrayBuffer.isView(s)||s.constructor===i?e.createHash("md5").update(new i(s)).digest("hex"):t(s)};return s};t.prototype.update=function(t){if(!this.finalized){var e,i=typeof t;if("string"!==i){if("object"!==i)throw r;if(null===t)throw r;if(a&&t.constructor===ArrayBuffer)t=new Uint8Array(t);else if(!(Array.isArray(t)||a&&ArrayBuffer.isView(t)))throw r;e=!0}for(var s,h,f=0,o=t.length,n=this.blocks,u=this.buffer8;f<o;){if(this.hashed&&(this.hashed=!1,n[0]=n[16],n[16]=n[1]=n[2]=n[3]=n[4]=n[5]=n[6]=n[7]=n[8]=n[9]=n[10]=n[11]=n[12]=n[13]=n[14]=n[15]=0),e)if(a)for(h=this.start;f<o&&h<64;++f)u[h++]=t[f];else for(h=this.start;f<o&&h<64;++f)n[h>>2]|=t[f]<<y[3&h++];else if(a)for(h=this.start;f<o&&h<64;++f)(s=t.charCodeAt(f))<128?u[h++]=s:s<2048?(u[h++]=192|s>>6,u[h++]=128|63&s):s<55296||s>=57344?(u[h++]=224|s>>12,u[h++]=128|s>>6&63,u[h++]=128|63&s):(s=65536+((1023&s)<<10|1023&t.charCodeAt(++f)),u[h++]=240|s>>18,u[h++]=128|s>>12&63,u[h++]=128|s>>6&63,u[h++]=128|63&s);else for(h=this.start;f<o&&h<64;++f)(s=t.charCodeAt(f))<128?n[h>>2]|=s<<y[3&h++]:s<2048?(n[h>>2]|=(192|s>>6)<<y[3&h++],n[h>>2]|=(128|63&s)<<y[3&h++]):s<55296||s>=57344?(n[h>>2]|=(224|s>>12)<<y[3&h++],n[h>>2]|=(128|s>>6&63)<<y[3&h++],n[h>>2]|=(128|63&s)<<y[3&h++]):(s=65536+((1023&s)<<10|1023&t.charCodeAt(++f)),n[h>>2]|=(240|s>>18)<<y[3&h++],n[h>>2]|=(128|s>>12&63)<<y[3&h++],n[h>>2]|=(128|s>>6&63)<<y[3&h++],n[h>>2]|=(128|63&s)<<y[3&h++]);this.lastByteIndex=h,this.bytes+=h-this.start,h>=64?(this.start=h-64,this.hash(),this.hashed=!0):this.start=h}return this.bytes>4294967295&&(this.hBytes+=this.bytes/4294967296<<0,this.bytes=this.bytes%4294967296),this}},t.prototype.finalize=function(){if(!this.finalized){this.finalized=!0;var t=this.blocks,r=this.lastByteIndex;t[r>>2]|=u[3&r],r>=56&&(this.hashed||this.hash(),t[0]=t[16],t[16]=t[1]=t[2]=t[3]=t[4]=t[5]=t[6]=t[7]=t[8]=t[9]=t[10]=t[11]=t[12]=t[13]=t[14]=t[15]=0),t[14]=this.bytes<<3,t[15]=this.hBytes<<3|this.bytes>>>29,this.hash()}},t.prototype.hash=function(){var t,r,e,i,s,h,f=this.blocks;this.first?r=((r=((t=((t=f[0]-680876937)<<7|t>>>25)-271733879<<0)^(e=((e=(-271733879^(i=((i=(-1732584194^2004318071&t)+f[1]-117830708)<<12|i>>>20)+t<<0)&(-271733879^t))+f[2]-1126478375)<<17|e>>>15)+i<<0)&(i^t))+f[3]-1316259209)<<22|r>>>10)+e<<0:(t=this.h0,r=this.h1,e=this.h2,r=((r+=((t=((t+=((i=this.h3)^r&(e^i))+f[0]-680876936)<<7|t>>>25)+r<<0)^(e=((e+=(r^(i=((i+=(e^t&(r^e))+f[1]-389564586)<<12|i>>>20)+t<<0)&(t^r))+f[2]+606105819)<<17|e>>>15)+i<<0)&(i^t))+f[3]-1044525330)<<22|r>>>10)+e<<0),r=((r+=((t=((t+=(i^r&(e^i))+f[4]-176418897)<<7|t>>>25)+r<<0)^(e=((e+=(r^(i=((i+=(e^t&(r^e))+f[5]+1200080426)<<12|i>>>20)+t<<0)&(t^r))+f[6]-1473231341)<<17|e>>>15)+i<<0)&(i^t))+f[7]-45705983)<<22|r>>>10)+e<<0,r=((r+=((t=((t+=(i^r&(e^i))+f[8]+1770035416)<<7|t>>>25)+r<<0)^(e=((e+=(r^(i=((i+=(e^t&(r^e))+f[9]-1958414417)<<12|i>>>20)+t<<0)&(t^r))+f[10]-42063)<<17|e>>>15)+i<<0)&(i^t))+f[11]-1990404162)<<22|r>>>10)+e<<0,r=((r+=((t=((t+=(i^r&(e^i))+f[12]+1804603682)<<7|t>>>25)+r<<0)^(e=((e+=(r^(i=((i+=(e^t&(r^e))+f[13]-40341101)<<12|i>>>20)+t<<0)&(t^r))+f[14]-1502002290)<<17|e>>>15)+i<<0)&(i^t))+f[15]+1236535329)<<22|r>>>10)+e<<0,r=((r+=((i=((i+=(r^e&((t=((t+=(e^i&(r^e))+f[1]-165796510)<<5|t>>>27)+r<<0)^r))+f[6]-1069501632)<<9|i>>>23)+t<<0)^t&((e=((e+=(t^r&(i^t))+f[11]+643717713)<<14|e>>>18)+i<<0)^i))+f[0]-373897302)<<20|r>>>12)+e<<0,r=((r+=((i=((i+=(r^e&((t=((t+=(e^i&(r^e))+f[5]-701558691)<<5|t>>>27)+r<<0)^r))+f[10]+38016083)<<9|i>>>23)+t<<0)^t&((e=((e+=(t^r&(i^t))+f[15]-660478335)<<14|e>>>18)+i<<0)^i))+f[4]-405537848)<<20|r>>>12)+e<<0,r=((r+=((i=((i+=(r^e&((t=((t+=(e^i&(r^e))+f[9]+568446438)<<5|t>>>27)+r<<0)^r))+f[14]-1019803690)<<9|i>>>23)+t<<0)^t&((e=((e+=(t^r&(i^t))+f[3]-187363961)<<14|e>>>18)+i<<0)^i))+f[8]+1163531501)<<20|r>>>12)+e<<0,r=((r+=((i=((i+=(r^e&((t=((t+=(e^i&(r^e))+f[13]-1444681467)<<5|t>>>27)+r<<0)^r))+f[2]-51403784)<<9|i>>>23)+t<<0)^t&((e=((e+=(t^r&(i^t))+f[7]+1735328473)<<14|e>>>18)+i<<0)^i))+f[12]-1926607734)<<20|r>>>12)+e<<0,r=((r+=((h=(i=((i+=((s=r^e)^(t=((t+=(s^i)+f[5]-378558)<<4|t>>>28)+r<<0))+f[8]-2022574463)<<11|i>>>21)+t<<0)^t)^(e=((e+=(h^r)+f[11]+1839030562)<<16|e>>>16)+i<<0))+f[14]-35309556)<<23|r>>>9)+e<<0,r=((r+=((h=(i=((i+=((s=r^e)^(t=((t+=(s^i)+f[1]-1530992060)<<4|t>>>28)+r<<0))+f[4]+1272893353)<<11|i>>>21)+t<<0)^t)^(e=((e+=(h^r)+f[7]-155497632)<<16|e>>>16)+i<<0))+f[10]-1094730640)<<23|r>>>9)+e<<0,r=((r+=((h=(i=((i+=((s=r^e)^(t=((t+=(s^i)+f[13]+681279174)<<4|t>>>28)+r<<0))+f[0]-358537222)<<11|i>>>21)+t<<0)^t)^(e=((e+=(h^r)+f[3]-722521979)<<16|e>>>16)+i<<0))+f[6]+76029189)<<23|r>>>9)+e<<0,r=((r+=((h=(i=((i+=((s=r^e)^(t=((t+=(s^i)+f[9]-640364487)<<4|t>>>28)+r<<0))+f[12]-421815835)<<11|i>>>21)+t<<0)^t)^(e=((e+=(h^r)+f[15]+530742520)<<16|e>>>16)+i<<0))+f[2]-995338651)<<23|r>>>9)+e<<0,r=((r+=((i=((i+=(r^((t=((t+=(e^(r|~i))+f[0]-198630844)<<6|t>>>26)+r<<0)|~e))+f[7]+1126891415)<<10|i>>>22)+t<<0)^((e=((e+=(t^(i|~r))+f[14]-1416354905)<<15|e>>>17)+i<<0)|~t))+f[5]-57434055)<<21|r>>>11)+e<<0,r=((r+=((i=((i+=(r^((t=((t+=(e^(r|~i))+f[12]+1700485571)<<6|t>>>26)+r<<0)|~e))+f[3]-1894986606)<<10|i>>>22)+t<<0)^((e=((e+=(t^(i|~r))+f[10]-1051523)<<15|e>>>17)+i<<0)|~t))+f[1]-2054922799)<<21|r>>>11)+e<<0,r=((r+=((i=((i+=(r^((t=((t+=(e^(r|~i))+f[8]+1873313359)<<6|t>>>26)+r<<0)|~e))+f[15]-30611744)<<10|i>>>22)+t<<0)^((e=((e+=(t^(i|~r))+f[6]-1560198380)<<15|e>>>17)+i<<0)|~t))+f[13]+1309151649)<<21|r>>>11)+e<<0,r=((r+=((i=((i+=(r^((t=((t+=(e^(r|~i))+f[4]-145523070)<<6|t>>>26)+r<<0)|~e))+f[11]-1120210379)<<10|i>>>22)+t<<0)^((e=((e+=(t^(i|~r))+f[2]+718787259)<<15|e>>>17)+i<<0)|~t))+f[9]-343485551)<<21|r>>>11)+e<<0,this.first?(this.h0=t+1732584193<<0,this.h1=r-271733879<<0,this.h2=e-1732584194<<0,this.h3=i+271733878<<0,this.first=!1):(this.h0=this.h0+t<<0,this.h1=this.h1+r<<0,this.h2=this.h2+e<<0,this.h3=this.h3+i<<0)},t.prototype.hex=function(){this.finalize();var t=this.h0,r=this.h1,e=this.h2,i=this.h3;return n[t>>4&15]+n[15&t]+n[t>>12&15]+n[t>>8&15]+n[t>>20&15]+n[t>>16&15]+n[t>>28&15]+n[t>>24&15]+n[r>>4&15]+n[15&r]+n[r>>12&15]+n[r>>8&15]+n[r>>20&15]+n[r>>16&15]+n[r>>28&15]+n[r>>24&15]+n[e>>4&15]+n[15&e]+n[e>>12&15]+n[e>>8&15]+n[e>>20&15]+n[e>>16&15]+n[e>>28&15]+n[e>>24&15]+n[i>>4&15]+n[15&i]+n[i>>12&15]+n[i>>8&15]+n[i>>20&15]+n[i>>16&15]+n[i>>28&15]+n[i>>24&15]},t.prototype.toString=t.prototype.hex,t.prototype.digest=function(){this.finalize();var t=this.h0,r=this.h1,e=this.h2,i=this.h3;return[255&t,t>>8&255,t>>16&255,t>>24&255,255&r,r>>8&255,r>>16&255,r>>24&255,255&e,e>>8&255,e>>16&255,e>>24&255,255&i,i>>8&255,i>>16&255,i>>24&255]},t.prototype.array=t.prototype.digest,t.prototype.arrayBuffer=function(){this.finalize();var t=new ArrayBuffer(16),r=new Uint32Array(t);return r[0]=this.h0,r[1]=this.h1,r[2]=this.h2,r[3]=this.h3,t},t.prototype.buffer=t.prototype.arrayBuffer,t.prototype.base64=function(){for(var t,r,e,i="",s=this.array(),h=0;h<15;)t=s[h++],r=s[h++],e=s[h++],i+=p[t>>>2]+p[63&(t<<4|r>>>4)]+p[63&(r<<2|e>>>6)]+p[63&e];return t=s[h],i+=p[t>>>2]+p[t<<4&63]+"=="};var _=v();f?module.exports=_:(md5=i.md5=_,o&&define(function(){return _}))}();

  function toBytes(raw) {
    return raw instanceof ArrayBuffer ? new Uint8Array(raw)
      : (raw && typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(raw)) ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
      : null;
  }

  // 歌词翻译：bytes 为去广告后的响应体，cb(newBytes|null)
  function translateLyrics(bytes, cb) {
    if (!lyricEnabled || !bytes || !bytes.length) { cb(null); return; }
    var reqRaw = (typeof $request !== "undefined" && $request) ? ($request.bodyBytes || $request.body) : null;
    var reqBytes = toBytes(reqRaw) || (typeof reqRaw === "string" ? new TextEncoder().encode(reqRaw) : null);
    function containsMPLY(b) {
      if (!b) return false;
      for (var i = 0; i + 5 <= b.length; i++) if (b[i] === 77 && b[i+1] === 80 && b[i+2] === 76 && b[i+3] === 89 && b[i+4] === 116) return true;
      return false;
    }
    var reqUrl = (typeof $request !== "undefined" && $request) ? String($request.url || "") : "";
    var isGetPanel = /\/youtubei\/v1\/get_panel(?:\?[^#]*)?$/.test(reqUrl);
    // get_panel 是歌词面板接口（抓包证实）；普通面板没有歌词字段时 walk 找不到歌词行、不发翻译请求
    var isLyricsPage = isGetPanel || containsMPLY(reqBytes) || containsMPLY(bytes);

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

    var lyricLines = [];
    var transMap = null;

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
      if (depth > 40 || b.length < 2) return null;
      var fields = parseFields(b); if (!fields) return null;
      var changed = false, parts = [];
      for (var i = 0; i < fields.length; i++) {
        var f = fields[i], replaced = null;
        if (f.wire === 2 && f.value.length >= 2) {
          if (f.no === 465160965) {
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

    // 预扫歌词字段标记：没有就直接放行，不全字段递归
    var hasTag = function (no) { var pat = writeVarint(no * 8 + 2); outer: for (var i = 0; i + pat.length <= bytes.length; i++) { for (var j = 0; j < pat.length; j++) if (bytes[i + j] !== pat[j]) continue outer; return true; } return false; };
    if (!hasTag(465160965) && !hasTag(221496734)) { cb(null); return; }
    walk(bytes, 0);
    if (!lyricLines.length) { if (isGetPanel) logMsg("DEBUG", "歌词面板没找到歌词行，不翻译"); cb(null); return; }
    var queryLines = [], seen = {};
    lyricLines.forEach(function (l) {
      l.text.split("\n").forEach(function (line) {
        var t = line.trim();
        if (t && !seen[t]) { seen[t] = 1; queryLines.push(t); }
      });
    });
    if (!queryLines.length) { cb(null); return; }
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
      if (!lineMap) { cb(null); return; }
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
      if (!Object.keys(transMap).length) { cb(null); return; }
      cb(walk(bytes, 0));
    }

    var isQX = typeof $task !== "undefined" && typeof $configuration !== "undefined";
    var isStash = typeof $environment !== "undefined" && $environment && ($environment["stash-version"] || $environment["stash-build"]); // 不能用 $script 判断：Loon 也有 $script，会误判成 Stash，翻译请求超时 8 被当 8 毫秒
    function fetchText(url, doneCb) {
      if (isQX) {
        $task.fetch({ url: url }).then(function (r) { doneCb(r && r.statusCode === 200 ? r.body : (r ? r.body : null), r ? r.statusCode : 0); }, function () { doneCb(null, 0); });
      } else if (isStash) {
        $httpClient.get({ url: url, timeout: 8 }, function (e, r, d) { doneCb(!e && r && r.status === 200 ? d : (d || null), r ? r.status : 0); });
      } else {
        // Loon timeout 单位毫秒
        $httpClient.get({ url: url, timeout: 8000 }, function (e, r, d) { doneCb(!e && r && r.status === 200 ? d : (d || null), r ? r.status : 0); });
      }
    }
    function postText(url, body, headers, doneCb) {
      if (isQX) {
        $task.fetch({ url: url, method: "POST", headers: headers, body: body }).then(function (r) { doneCb(r && r.statusCode === 200 ? r.body : (r ? r.body : null), r ? r.statusCode : 0); }, function () { doneCb(null, 0); });
      } else if (isStash) {
        $httpClient.post({ url: url, headers: headers, body: body, timeout: 8 }, function (e, r, d) { doneCb(!e && r && r.status === 200 ? d : (d || null), r ? r.status : 0); });
      } else {
        $httpClient.post({ url: url, headers: headers, body: body, timeout: 8000 }, function (e, r, d) { doneCb(!e && r && r.status === 200 ? d : (d || null), r ? r.status : 0); });
      }
    }
    function notifyMissing(text) {
      // 缺密钥通知节流：1 小时内只弹一次（持久化时间戳，QX 用 $prefs、Loon/Stash 用 $persistentStore），免得每首歌都弹
      try {
        var key = "youtube-lyric-missing-key-at", now = Date.now(), last = 0;
        if (typeof $prefs !== "undefined") { last = Number($prefs.valueForKey(key) || 0); if (!(last && now - last < 3600000)) $prefs.setValueForKey(String(now), key); }
        else if (typeof $persistentStore !== "undefined") { last = Number($persistentStore.read(key) || 0); if (!(last && now - last < 3600000)) $persistentStore.write(String(now), key); }
        if (last && now - last < 3600000) return;
      } catch (e) {}
      logMsg("WARN", text);
    }
    var vendor = String(lyricOpts.translation_vendor || lyricOpts.lyric_vendor || "谷歌翻译").toLowerCase();
    var target = String(lyricOpts.translation_target || "zh-CN").toLowerCase() === "en-us" ? "en-US" : "zh-CN";
    var msKey = String(lyricOpts.msKey || "").trim(), msRegion = String(lyricOpts.msRegion || "").trim().toLowerCase();
    var baiduAppid = String(lyricOpts.appid || "").trim(), baiduKey = String(lyricOpts.securityKey || "").trim();
    var isMS = vendor.indexOf("微软") >= 0 || vendor === "microsoft";
    var isBaidu = vendor.indexOf("百度") >= 0 || vendor === "baidu";
    if (isMS && (!msKey || !msRegion)) { notifyMissing("选了微软翻译，但没填密钥或地区，已回退谷歌翻译"); isMS = false; }
    if (isBaidu && (!baiduAppid || !baiduKey)) { notifyMissing("选了百度翻译，但没填 appid 或密钥，已回退谷歌翻译"); isBaidu = false; }
    // 百度小块串行间隔（标准版单次1000字、每秒1次），微软逐行数组保对齐；失败回退谷歌，部分成功先显示
    var chunkLimit = isBaidu ? 900 : (isMS ? 9000 : 4500);
    var maxLines = isMS ? 100 : 100000;
    var chunks = [], cur = [], curLen = 0;
    queryLines.forEach(function (line, i) {
      if ((curLen + line.length > chunkLimit || cur.length >= maxLines) && cur.length) { chunks.push(cur); cur = []; curLen = 0; }
      cur.push(i); curLen += line.length + 1;
    });
    if (cur.length) chunks.push(cur);
    var lineResults = new Array(queryLines.length), ci = 0, remaining = chunks.length, doneFlag = false, notified = {}, lastBaiduAt = 0;
    function notifyOnce(key, text) { if (notified[key]) return; notified[key] = 1; notifyMissing(text); }
    function finishChunks() {
      if (doneFlag) return;
      doneFlag = true;
      var map = {}, any = false;
      queryLines.forEach(function (line, i) {
        var dst = lineResults[i] ? String(lineResults[i]).trim() : "";
        if (dst && dst !== line) { map[line] = dst; any = true; }
      });
      if (any) logMsg("INFO", "歌词翻译来源：" + (isBaidu ? "百度翻译" : (isMS ? "微软翻译" : "谷歌翻译")) + "，已翻 " + Object.keys(map).length + "/" + queryLines.length + " 行");
      else logMsg("DEBUG", "歌词翻译无结果，原样放行");
      applyAndDone(any ? map : null);
    }
    var guard = setTimeout(function () { logMsg("DEBUG", "歌词翻译到 25 秒截止，先放行已翻部分"); finishChunks(); }, 25000);
    function chunkDone() {
      if (doneFlag) return;
      if (--remaining <= 0) { clearTimeout(guard); finishChunks(); return; }
      if (ci < chunks.length) nextChunk();
    }
    function applyLines(idxs, lines) {
      if (lines) idxs.forEach(function (idx, j) { if (lines[j] && String(lines[j]).trim()) lineResults[idx] = String(lines[j]).trim(); });
      chunkDone();
    }
    function googleChunk(idxs, query, done) {
      fetchText("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=" + target + "&q=" + encodeURIComponent(query), function (body) {
        var lines = null;
        try {
          var result = JSON.parse(body);
          var translated = Array.isArray(result) ? (typeof result[0] === "string" ? result[0] : (Array.isArray(result[0]) ? result[0][0] : null)) : null;
          if (translated) lines = String(translated).split("\n");
        } catch (e) {}
        if (lines && lines.length === idxs.length) { done(lines); return; }
        fetchText("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=" + target + "&dt=t&q=" + encodeURIComponent(query), function (body2) {
          try {
            var segs = JSON.parse(body2)[0];
            var lines2 = segs.map(function (x) { return x[0]; }).join("").split("\n");
            if (lines2.length === idxs.length) { done(lines2); return; }
            var bySrc = {};
            segs.forEach(function (x) { if (x[1] && x[0]) bySrc[String(x[1]).trim()] = String(x[0]).trim(); });
            var mapped = idxs.map(function (i) { return bySrc[queryLines[i]] || ""; });
            done(mapped.some(function (x) { return x; }) ? mapped : null);
          } catch (e) { done(null); }
        });
      });
    }
    function fallback(idxs, query) { logMsg("DEBUG", "本块回退谷歌翻译（" + idxs.length + " 行）"); googleChunk(idxs, query, function (lines) { applyLines(idxs, lines); }); }
    function baiduErrorText(code) {
      var map = { "52003": "百度翻译未授权用户，检查 appid 是否开通翻译服务，已回退谷歌", "54001": "百度翻译签名错误，检查 appid 和密钥是否填对，已回退谷歌",
        "54003": "百度翻译请求太频繁，已回退谷歌", "54004": "百度翻译账户余额不足，已回退谷歌", "58000": "百度翻译 IP 受限，检查百度控制台 IP 白名单，已回退谷歌",
        "58002": "百度翻译服务已关闭，已回退谷歌", "90107": "百度翻译认证未通过，检查实名认证，已回退谷歌" };
      return map[String(code)] || ("百度翻译出错（" + code + "），已回退谷歌");
    }
    function nextChunk() {
      if (doneFlag || ci >= chunks.length) return;
      var idxs = chunks[ci++];
      var query = idxs.map(function (i) { return queryLines[i]; }).join("\n");
      if (!isMS && !isBaidu) { googleChunk(idxs, query, function (lines) { applyLines(idxs, lines); }); return; }
      if (isMS) {
        var payload = idxs.map(function (i) { return { Text: queryLines[i] }; });
        postText("https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=" + (target === "zh-CN" ? "zh-Hans" : "en"),
          JSON.stringify(payload),
          { "Ocp-Apim-Subscription-Key": msKey, "Ocp-Apim-Subscription-Region": msRegion, "Content-Type": "application/json; charset=UTF-8" },
          function (body, status) {
            try {
              var arr = JSON.parse(body);
              if (Array.isArray(arr) && arr.length === idxs.length) {
                applyLines(idxs, arr.map(function (x) { return x.translations && x.translations[0] ? x.translations[0].text : ""; }));
                return;
              }
              var msg = arr && arr.error ? (arr.error.code + " " + (arr.error.message || "")) : ("HTTP " + status);
              notifyOnce("ms", "微软翻译出错（" + msg + "），检查密钥和地区，已回退谷歌");
            } catch (e) { notifyOnce("ms", "微软翻译无响应（HTTP " + status + "），已回退谷歌"); }
            fallback(idxs, query);
          });
        return;
      }
      var wait = Math.max(0, lastBaiduAt + 1100 - Date.now());
      setTimeout(function () {
        if (doneFlag) return;
        (function attempt(retried) {
          lastBaiduAt = Date.now();
          var salt = Date.now() + ci;
          var sign = md5(baiduAppid + query + salt + baiduKey);
          var form = "q=" + encodeURIComponent(query) + "&from=auto&to=" + (target === "zh-CN" ? "zh" : "en") + "&appid=" + encodeURIComponent(baiduAppid) + "&salt=" + salt + "&sign=" + sign;
          postText("https://fanyi-api.baidu.com/api/trans/vip/translate", form,
            { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" }, function (body, status) {
              var obj = null;
              try { obj = JSON.parse(body); } catch (e) {}
              if (obj && obj.error_code) {
                if (String(obj.error_code) === "54003" && !retried && !doneFlag) {
                  setTimeout(function () { if (!doneFlag) attempt(true); }, 1200);
                  return;
                }
                notifyOnce("baidu" + obj.error_code, baiduErrorText(obj.error_code));
                fallback(idxs, query); return;
              }
              var arr = obj ? (obj.trans_result || []) : [];
              if (arr.length === idxs.length) { applyLines(idxs, arr.map(function (x) { return x.dst || ""; })); return; }
              if (arr.length) {
                var bySrc = {};
                arr.forEach(function (x) { if (x.src) bySrc[String(x.src).trim()] = x.dst; });
                var lines = idxs.map(function (i) { return bySrc[queryLines[i]] || ""; });
                if (lines.some(function (x) { return x; })) { applyLines(idxs, lines); return; }
              }
              notifyOnce("baidu-http", "百度翻译无响应（HTTP " + status + "），已回退谷歌");
              fallback(idxs, query);
            });
        })(false);
      }, wait);
    }
    logMsg("DEBUG", "开始翻译歌词：来源 " + (isBaidu ? "百度翻译" : (isMS ? "微软翻译" : "谷歌翻译")) + "，目标 " + target + "，共 " + queryLines.length + " 行/" + chunks.length + " 块");
    var workers = isBaidu ? 1 : (isMS ? 2 : 3);
    for (var w = 0; w < Math.min(workers, chunks.length); w++) nextChunk();
  }

  // 拦截原版去广告脚本的 $done：拿到它改完的响应体，再做歌词翻译后统一放行
  var realDone = $done;
  var finished = false;
  function finish(result) {
    if (finished) return;
    finished = true;
    result = result || {};
    var bodyBytes = toBytes(result.bodyBytes) || toBytes(result.body)
      || (typeof $response !== "undefined" && $response ? (toBytes($response.bodyBytes) || toBytes($response.body)) : null);
    if (!bodyBytes) { realDone(result); return; }
    translateLyrics(bodyBytes, function (newBytes) {
      if (!newBytes) { realDone(result); return; }
      var isQX = typeof $task !== "undefined" && typeof $configuration !== "undefined";
      var out = {};
      for (var k in result) out[k] = result[k];
      if (isQX) { delete out.body; out.bodyBytes = newBytes.buffer.slice(newBytes.byteOffset, newBytes.byteOffset + newBytes.byteLength); }
      else { delete out.bodyBytes; out.body = newBytes; }
      realDone(out);
    });
  }
  finish({});
})();
