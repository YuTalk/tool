// YouTube 视频字幕翻译（魔改新增）：翻译来源与歌词翻译共用「翻译来源」「目标语言」设置
// 谷歌翻译：响应阶段用免费接口翻译字幕文本（不改 timedtext 签名链接，加 tlang 会 429 致字幕加载出错）
// 微软/百度翻译：请求不加 tlang，响应阶段把字幕文本逐行翻译后替换；百度标准版限频（每秒1次、单次1000字）故小块串行间隔发送，微软逐行数组发送保对齐；失败回退谷歌、部分成功先显示、错误弹通知
// App 内切换字幕翻译语言会给 timedtext 加 tlang，抓包实测服务器返回 429 致「加载字幕时出错」；请求阶段去掉 tlang 拿原字幕，响应阶段由插件翻译
// 日志等级和 Spotify 一样：只弹报错（默认）/报错加来源/全部，方便排查字幕翻译
// 字幕全翻（老大 2026-12-24 下令）：全部翻译，不管原字幕是简体、繁体还是其他语言，都翻一遍到目标语言，不再按语言跳过；绝不卡加载：总截止6.5秒（旧版百度17秒/谷歌微软12秒超过App等待时间，中文长视频仍报加载出错），到时原样/部分放行；百度长字幕串行必超时改谷歌并行；谷歌按网址编码长度切块约9000字符以内，逐行回退立即写入
(function () {
  var opts = {};
  try {
    if (typeof $argument !== "undefined" && $argument) {
      opts = typeof $argument === "object" ? $argument : JSON.parse(String($argument));
    }
  } catch (e) {}
  var isQX = typeof $task !== "undefined" && typeof $configuration !== "undefined";
  var isStash = typeof $environment !== "undefined" && $environment && ($environment["stash-version"] || $environment["stash-build"]); // 不能用 $script 判断：Loon 也有 $script，会误判成 Stash，翻译请求超时 8 被当 8 毫秒
  // QX 无设置项：默认开、谷歌翻译、简体中文
  var enabled = typeof opts.translation_enabled === "undefined" ? isQX
    : (opts.translation_enabled === true || opts.translation_enabled === "true" || opts.translation_enabled === 1);
  var vendor = String(opts.translation_vendor || opts.lyric_vendor || "谷歌翻译").toLowerCase();
  var isMS = vendor.indexOf("微软") >= 0 || vendor === "microsoft";
  var isBaidu = vendor.indexOf("百度") >= 0 || vendor === "baidu";
  var target = String(opts.translation_target || "zh-CN").toLowerCase() === "en-us" ? "en-US" : "zh-CN";
  var msKey = String(opts.msKey || "").trim(), msRegion = String(opts.msRegion || "").trim().toLowerCase();
  var baiduAppid = String(opts.appid || "").trim(), baiduKey = String(opts.securityKey || "").trim();

  // 日志等级（和 Spotify 一样）：只弹报错（默认）/报错加来源/全部；QX 无设置项默认只弹报错
  var logRaw = String(opts.logLevel || "").trim();
  var logNum = ({ "只弹报错": 2, "报错加来源": 3, "全部": 4 })[logRaw];
  if (typeof logNum === "undefined") logNum = ({ OFF: 0, ERROR: 1, WARN: 2, INFO: 3, DEBUG: 4, ALL: 5 })[logRaw.toUpperCase()];
  if (typeof logNum === "undefined") logNum = 2;
  function logMsg(level, text) {
    var need = ({ ERROR: 1, WARN: 2, INFO: 3, DEBUG: 4 })[level] || 2;
    if (logNum >= 4) { try { console.log("[YouTube字幕翻译] " + text); } catch (e) {} }
    if (logNum < need) return;
    try {
      if (typeof $notification !== "undefined") $notification.post("字幕翻译", "", text);
      else if (typeof $notify !== "undefined") $notify("字幕翻译", "", text);
    } catch (e) {}
  }

  let md5;!function(){"use strict";function t(t){if(t)d[0]=d[16]=d[1]=d[2]=d[3]=d[4]=d[5]=d[6]=d[7]=d[8]=d[9]=d[10]=d[11]=d[12]=d[13]=d[14]=d[15]=0,this.blocks=d,this.buffer8=l;else if(a){var r=new ArrayBuffer(68);this.buffer8=new Uint8Array(r),this.blocks=new Uint32Array(r)}else this.blocks=[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];this.h0=this.h1=this.h2=this.h3=this.start=this.bytes=this.hBytes=0,this.finalized=this.hashed=!1,this.first=!0}var r="input is invalid type",e="object"==typeof window,i=e?window:{};i.JS_MD5_NO_WINDOW&&(e=!1);var s=!e&&"object"==typeof self,h=!i.JS_MD5_NO_NODE_JS&&"object"==typeof process&&process.versions&&process.versions.node;h?i=global:s&&(i=self);var f=!i.JS_MD5_NO_COMMON_JS&&"object"==typeof module&&module.exports,o="function"==typeof define&&define.amd,a=!i.JS_MD5_NO_ARRAY_BUFFER&&"undefined"!=typeof ArrayBuffer,n="0123456789abcdef".split(""),u=[128,32768,8388608,-2147483648],y=[0,8,16,24],c=["hex","array","digest","buffer","arrayBuffer","base64"],p="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".split(""),d=[],l;if(a){var A=new ArrayBuffer(68);l=new Uint8Array(A),d=new Uint32Array(A)}!i.JS_MD5_NO_NODE_JS&&Array.isArray||(Array.isArray=function(t){return"[object Array]"===Object.prototype.toString.call(t)}),!a||!i.JS_MD5_NO_ARRAY_BUFFER_IS_VIEW&&ArrayBuffer.isView||(ArrayBuffer.isView=function(t){return"object"==typeof t&&t.buffer&&t.buffer.constructor===ArrayBuffer});var b=function(r){return function(e){return new t(!0).update(e)[r]()}},v=function(){var r=b("hex");h&&(r=w(r)),r.create=function(){return new t},r.update=function(t){return r.create().update(t)};for(var e=0;e<c.length;++e){var i=c[e];r[i]=b(i)}return r},w=function(t){var e=eval("require('crypto')"),i=eval("require('buffer').Buffer"),s=function(s){if("string"==typeof s)return e.createHash("md5").update(s,"utf8").digest("hex");if(null===s||void 0===s)throw r;return s.constructor===ArrayBuffer&&(s=new Uint8Array(s)),Array.isArray(s)||ArrayBuffer.isView(s)||s.constructor===i?e.createHash("md5").update(new i(s)).digest("hex"):t(s)};return s};t.prototype.update=function(t){if(!this.finalized){var e,i=typeof t;if("string"!==i){if("object"!==i)throw r;if(null===t)throw r;if(a&&t.constructor===ArrayBuffer)t=new Uint8Array(t);else if(!(Array.isArray(t)||a&&ArrayBuffer.isView(t)))throw r;e=!0}for(var s,h,f=0,o=t.length,n=this.blocks,u=this.buffer8;f<o;){if(this.hashed&&(this.hashed=!1,n[0]=n[16],n[16]=n[1]=n[2]=n[3]=n[4]=n[5]=n[6]=n[7]=n[8]=n[9]=n[10]=n[11]=n[12]=n[13]=n[14]=n[15]=0),e)if(a)for(h=this.start;f<o&&h<64;++f)u[h++]=t[f];else for(h=this.start;f<o&&h<64;++f)n[h>>2]|=t[f]<<y[3&h++];else if(a)for(h=this.start;f<o&&h<64;++f)(s=t.charCodeAt(f))<128?u[h++]=s:s<2048?(u[h++]=192|s>>6,u[h++]=128|63&s):s<55296||s>=57344?(u[h++]=224|s>>12,u[h++]=128|s>>6&63,u[h++]=128|63&s):(s=65536+((1023&s)<<10|1023&t.charCodeAt(++f)),u[h++]=240|s>>18,u[h++]=128|s>>12&63,u[h++]=128|s>>6&63,u[h++]=128|63&s);else for(h=this.start;f<o&&h<64;++f)(s=t.charCodeAt(f))<128?n[h>>2]|=s<<y[3&h++]:s<2048?(n[h>>2]|=(192|s>>6)<<y[3&h++],n[h>>2]|=(128|63&s)<<y[3&h++]):s<55296||s>=57344?(n[h>>2]|=(224|s>>12)<<y[3&h++],n[h>>2]|=(128|s>>6&63)<<y[3&h++],n[h>>2]|=(128|63&s)<<y[3&h++]):(s=65536+((1023&s)<<10|1023&t.charCodeAt(++f)),n[h>>2]|=(240|s>>18)<<y[3&h++],n[h>>2]|=(128|s>>12&63)<<y[3&h++],n[h>>2]|=(128|s>>6&63)<<y[3&h++],n[h>>2]|=(128|63&s)<<y[3&h++]);this.lastByteIndex=h,this.bytes+=h-this.start,h>=64?(this.start=h-64,this.hash(),this.hashed=!0):this.start=h}return this.bytes>4294967295&&(this.hBytes+=this.bytes/4294967296<<0,this.bytes=this.bytes%4294967296),this}},t.prototype.finalize=function(){if(!this.finalized){this.finalized=!0;var t=this.blocks,r=this.lastByteIndex;t[r>>2]|=u[3&r],r>=56&&(this.hashed||this.hash(),t[0]=t[16],t[16]=t[1]=t[2]=t[3]=t[4]=t[5]=t[6]=t[7]=t[8]=t[9]=t[10]=t[11]=t[12]=t[13]=t[14]=t[15]=0),t[14]=this.bytes<<3,t[15]=this.hBytes<<3|this.bytes>>>29,this.hash()}},t.prototype.hash=function(){var t,r,e,i,s,h,f=this.blocks;this.first?r=((r=((t=((t=f[0]-680876937)<<7|t>>>25)-271733879<<0)^(e=((e=(-271733879^(i=((i=(-1732584194^2004318071&t)+f[1]-117830708)<<12|i>>>20)+t<<0)&(-271733879^t))+f[2]-1126478375)<<17|e>>>15)+i<<0)&(i^t))+f[3]-1316259209)<<22|r>>>10)+e<<0:(t=this.h0,r=this.h1,e=this.h2,r=((r+=((t=((t+=((i=this.h3)^r&(e^i))+f[0]-680876936)<<7|t>>>25)+r<<0)^(e=((e+=(r^(i=((i+=(e^t&(r^e))+f[1]-389564586)<<12|i>>>20)+t<<0)&(t^r))+f[2]+606105819)<<17|e>>>15)+i<<0)&(i^t))+f[3]-1044525330)<<22|r>>>10)+e<<0),r=((r+=((t=((t+=(i^r&(e^i))+f[4]-176418897)<<7|t>>>25)+r<<0)^(e=((e+=(r^(i=((i+=(e^t&(r^e))+f[5]+1200080426)<<12|i>>>20)+t<<0)&(t^r))+f[6]-1473231341)<<17|e>>>15)+i<<0)&(i^t))+f[7]-45705983)<<22|r>>>10)+e<<0,r=((r+=((t=((t+=(i^r&(e^i))+f[8]+1770035416)<<7|t>>>25)+r<<0)^(e=((e+=(r^(i=((i+=(e^t&(r^e))+f[9]-1958414417)<<12|i>>>20)+t<<0)&(t^r))+f[10]-42063)<<17|e>>>15)+i<<0)&(i^t))+f[11]-1990404162)<<22|r>>>10)+e<<0,r=((r+=((t=((t+=(i^r&(e^i))+f[12]+1804603682)<<7|t>>>25)+r<<0)^(e=((e+=(r^(i=((i+=(e^t&(r^e))+f[13]-40341101)<<12|i>>>20)+t<<0)&(t^r))+f[14]-1502002290)<<17|e>>>15)+i<<0)&(i^t))+f[15]+1236535329)<<22|r>>>10)+e<<0,r=((r+=((i=((i+=(r^e&((t=((t+=(e^i&(r^e))+f[1]-165796510)<<5|t>>>27)+r<<0)^r))+f[6]-1069501632)<<9|i>>>23)+t<<0)^t&((e=((e+=(t^r&(i^t))+f[11]+643717713)<<14|e>>>18)+i<<0)^i))+f[0]-373897302)<<20|r>>>12)+e<<0,r=((r+=((i=((i+=(r^e&((t=((t+=(e^i&(r^e))+f[5]-701558691)<<5|t>>>27)+r<<0)^r))+f[10]+38016083)<<9|i>>>23)+t<<0)^t&((e=((e+=(t^r&(i^t))+f[15]-660478335)<<14|e>>>18)+i<<0)^i))+f[4]-405537848)<<20|r>>>12)+e<<0,r=((r+=((i=((i+=(r^e&((t=((t+=(e^i&(r^e))+f[9]+568446438)<<5|t>>>27)+r<<0)^r))+f[14]-1019803690)<<9|i>>>23)+t<<0)^t&((e=((e+=(t^r&(i^t))+f[3]-187363961)<<14|e>>>18)+i<<0)^i))+f[8]+1163531501)<<20|r>>>12)+e<<0,r=((r+=((i=((i+=(r^e&((t=((t+=(e^i&(r^e))+f[13]-1444681467)<<5|t>>>27)+r<<0)^r))+f[2]-51403784)<<9|i>>>23)+t<<0)^t&((e=((e+=(t^r&(i^t))+f[7]+1735328473)<<14|e>>>18)+i<<0)^i))+f[12]-1926607734)<<20|r>>>12)+e<<0,r=((r+=((h=(i=((i+=((s=r^e)^(t=((t+=(s^i)+f[5]-378558)<<4|t>>>28)+r<<0))+f[8]-2022574463)<<11|i>>>21)+t<<0)^t)^(e=((e+=(h^r)+f[11]+1839030562)<<16|e>>>16)+i<<0))+f[14]-35309556)<<23|r>>>9)+e<<0,r=((r+=((h=(i=((i+=((s=r^e)^(t=((t+=(s^i)+f[1]-1530992060)<<4|t>>>28)+r<<0))+f[4]+1272893353)<<11|i>>>21)+t<<0)^t)^(e=((e+=(h^r)+f[7]-155497632)<<16|e>>>16)+i<<0))+f[10]-1094730640)<<23|r>>>9)+e<<0,r=((r+=((h=(i=((i+=((s=r^e)^(t=((t+=(s^i)+f[13]+681279174)<<4|t>>>28)+r<<0))+f[0]-358537222)<<11|i>>>21)+t<<0)^t)^(e=((e+=(h^r)+f[3]-722521979)<<16|e>>>16)+i<<0))+f[6]+76029189)<<23|r>>>9)+e<<0,r=((r+=((h=(i=((i+=((s=r^e)^(t=((t+=(s^i)+f[9]-640364487)<<4|t>>>28)+r<<0))+f[12]-421815835)<<11|i>>>21)+t<<0)^t)^(e=((e+=(h^r)+f[15]+530742520)<<16|e>>>16)+i<<0))+f[2]-995338651)<<23|r>>>9)+e<<0,r=((r+=((i=((i+=(r^((t=((t+=(e^(r|~i))+f[0]-198630844)<<6|t>>>26)+r<<0)|~e))+f[7]+1126891415)<<10|i>>>22)+t<<0)^((e=((e+=(t^(i|~r))+f[14]-1416354905)<<15|e>>>17)+i<<0)|~t))+f[5]-57434055)<<21|r>>>11)+e<<0,r=((r+=((i=((i+=(r^((t=((t+=(e^(r|~i))+f[12]+1700485571)<<6|t>>>26)+r<<0)|~e))+f[3]-1894986606)<<10|i>>>22)+t<<0)^((e=((e+=(t^(i|~r))+f[10]-1051523)<<15|e>>>17)+i<<0)|~t))+f[1]-2054922799)<<21|r>>>11)+e<<0,r=((r+=((i=((i+=(r^((t=((t+=(e^(r|~i))+f[8]+1873313359)<<6|t>>>26)+r<<0)|~e))+f[15]-30611744)<<10|i>>>22)+t<<0)^((e=((e+=(t^(i|~r))+f[6]-1560198380)<<15|e>>>17)+i<<0)|~t))+f[13]+1309151649)<<21|r>>>11)+e<<0,r=((r+=((i=((i+=(r^((t=((t+=(e^(r|~i))+f[4]-145523070)<<6|t>>>26)+r<<0)|~e))+f[11]-1120210379)<<10|i>>>22)+t<<0)^((e=((e+=(t^(i|~r))+f[2]+718787259)<<15|e>>>17)+i<<0)|~t))+f[9]-343485551)<<21|r>>>11)+e<<0,this.first?(this.h0=t+1732584193<<0,this.h1=r-271733879<<0,this.h2=e-1732584194<<0,this.h3=i+271733878<<0,this.first=!1):(this.h0=this.h0+t<<0,this.h1=this.h1+r<<0,this.h2=this.h2+e<<0,this.h3=this.h3+i<<0)},t.prototype.hex=function(){this.finalize();var t=this.h0,r=this.h1,e=this.h2,i=this.h3;return n[t>>4&15]+n[15&t]+n[t>>12&15]+n[t>>8&15]+n[t>>20&15]+n[t>>16&15]+n[t>>28&15]+n[t>>24&15]+n[r>>4&15]+n[15&r]+n[r>>12&15]+n[r>>8&15]+n[r>>20&15]+n[r>>16&15]+n[r>>28&15]+n[r>>24&15]+n[e>>4&15]+n[15&e]+n[e>>12&15]+n[e>>8&15]+n[e>>20&15]+n[e>>16&15]+n[e>>28&15]+n[e>>24&15]+n[i>>4&15]+n[15&i]+n[i>>12&15]+n[i>>8&15]+n[i>>20&15]+n[i>>16&15]+n[i>>28&15]+n[i>>24&15]},t.prototype.toString=t.prototype.hex,t.prototype.digest=function(){this.finalize();var t=this.h0,r=this.h1,e=this.h2,i=this.h3;return[255&t,t>>8&255,t>>16&255,t>>24&255,255&r,r>>8&255,r>>16&255,r>>24&255,255&e,e>>8&255,e>>16&255,e>>24&255,255&i,i>>8&255,i>>16&255,i>>24&255]},t.prototype.array=t.prototype.digest,t.prototype.arrayBuffer=function(){this.finalize();var t=new ArrayBuffer(16),r=new Uint32Array(t);return r[0]=this.h0,r[1]=this.h1,r[2]=this.h2,r[3]=this.h3,t},t.prototype.buffer=t.prototype.arrayBuffer,t.prototype.base64=function(){for(var t,r,e,i="",s=this.array(),h=0;h<15;)t=s[h++],r=s[h++],e=s[h++],i+=p[t>>>2]+p[63&(t<<4|r>>>4)]+p[63&(r<<2|e>>>6)]+p[63&e];return t=s[h],i+=p[t>>>2]+p[t<<4&63]+"=="};var _=v();f?module.exports=_:(md5=i.md5=_,o&&define(function(){return _}))}();

  function param(url, name) {
    var q = url.split("?")[1] || "";
    var parts = q.split("&");
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf("=");
      if ((eq < 0 ? parts[i] : parts[i].slice(0, eq)).toLowerCase() === name) {
        try { return decodeURIComponent(eq < 0 ? "" : parts[i].slice(eq + 1).replace(/\+/g, "%20")); } catch (e) { return null; }
      }
    }
    return null;
  }

  // ---- 请求阶段 ----
  // 不再给 timedtext 签名链接加 tlang：实测加了返回 429，App 显示「加载字幕时出错」。
  // App 内切换字幕翻译语言时请求自带 tlang（抓包：只多 tlang=hi 就从 200 变 429），
  // 字幕翻译开着就去掉 tlang 拿原字幕，响应阶段由插件翻成目标语言。
  if (typeof $response === "undefined" || !$response) {
    if (!enabled || typeof $request === "undefined" || !$request.url) { $done({}); return; }
    var reqUrl = String($request.url);
    var qIndex = reqUrl.indexOf("?");
    if (qIndex < 0) { $done({}); return; }
    var kept = reqUrl.slice(qIndex + 1).split("&").filter(function (part) {
      return part.split("=")[0].toLowerCase() !== "tlang";
    });
    var newUrl = reqUrl.slice(0, qIndex) + (kept.length ? "?" + kept.join("&") : "");
    if (newUrl === reqUrl) { logMsg("DEBUG", "字幕请求无 tlang，原样放行"); $done({}); return; }
    logMsg("DEBUG", "字幕请求去掉 tlang，拿原字幕由插件翻译");
    var pathMatch = newUrl.match(/^https?:\/\/[^\/]+(\/[^#]*)/);
    $done({ url: newUrl, path: pathMatch ? pathMatch[1] : newUrl });
    return;
  }

  // ---- 响应阶段：只有微软/百度需要自己翻译字幕文本 ----
  if (!enabled) { $done({}); return; }
  var respStatus = $response.status || $response.statusCode || 200;
  if (respStatus >= 400) { logMsg("DEBUG", "字幕响应 HTTP " + respStatus + "，错误页不翻译"); $done({}); return; } // 错误页不翻译，避免把 429 页面当字幕处理
  var body = typeof $response.body === "string" ? $response.body : "";
  if (!body) { $done({}); return; }
  // Beta：不再按 lang 参数跳过，全部翻译
  function notifyMissing(text) {
    // 缺密钥通知节流：1 小时内只弹一次（持久化时间戳，QX 用 $prefs、Loon/Stash 用 $persistentStore），免得每条字幕都弹
    try {
      var key = "youtube-subtitle-missing-key-at", now = Date.now(), last = 0;
      if (typeof $prefs !== "undefined") { last = Number($prefs.valueForKey(key) || 0); if (!(last && now - last < 3600000)) $prefs.setValueForKey(String(now), key); }
      else if (typeof $persistentStore !== "undefined") { last = Number($persistentStore.read(key) || 0); if (!(last && now - last < 3600000)) $persistentStore.write(String(now), key); }
      if (last && now - last < 3600000) return;
    } catch (e) {}
    logMsg("WARN", text);
  }
  if (isMS && (!msKey || !msRegion)) { notifyMissing("选了微软翻译，但没填密钥或地区，已回退谷歌翻译"); isMS = false; }
  if (isBaidu && (!baiduAppid || !baiduKey)) { notifyMissing("选了百度翻译，但没填 appid 或密钥，已回退谷歌翻译"); isBaidu = false; }

  // 收集字幕文本：json3 的 segs[].utf8，或 XML 的 <s>/<text> 内容
  var isJson = /^\s*\{/.test(body);
  var json = null, texts = [], setters = [];
  function decodeXml(s) {
    return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
  }
  function encodeXml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  if (isJson) {
    try { json = JSON.parse(body); } catch (e) { $done({}); return; }
    (json.events || []).forEach(function (ev) {
      var segs = (ev.segs || []).filter(function (seg) { return seg && typeof seg.utf8 === "string"; });
      var joined = segs.map(function (seg) { return seg.utf8; }).join("").replace(/\n/g, " ").trim();
      if (!joined) return;
      texts.push(joined);
      setters.push(function (t) {
        segs.forEach(function (seg, i) { seg.utf8 = i === 0 ? t : ""; });
      });
    });
  } else {
    var re = /(<(?:s|text|p)(?:\s[^>]*)?>)([^<]+)(<\/(?:s|text|p)>)/g, m, segments = [], last = 0;
    while ((m = re.exec(body))) {
      segments.push(body.slice(last, m.index));
      (function (open, raw, close) {
        var idx = segments.length;
        segments.push(open + raw + close);
        var text = decodeXml(raw);
        if (text.trim()) {
          texts.push(text.replace(/\n/g, " "));
          setters.push(function (t) { segments[idx] = open + encodeXml(t) + close; });
        }
      })(m[1], m[2], m[3]);
      last = m.index + m[0].length;
    }
    segments.push(body.slice(last));
    var xmlSegments = segments;
  }
  if (!texts.length) { logMsg("DEBUG", "没解析到字幕文本，不翻译"); $done({}); return; }
  // Beta：不再按字幕文本语言跳过，全部翻译（繁体转简体、简体也翻一遍）

// 翻译缓存：键含内容标识加目标语言加翻译源，30 天过期，条数上限淘汰最旧，命中不发翻译请求
function tcHash(s){var h1=5381,h2=52711;for(var i=0;i<s.length;i++){var c=s.charCodeAt(i);h1=((h1<<5)+h1+c)>>>0;h2=((h2<<5)+h2+c)>>>0;}return h1.toString(36)+"-"+h2.toString(36)+"-"+s.length;}
function tcRead(k){try{if(typeof $prefs!=="undefined")return $prefs.valueForKey(k);if(typeof $persistentStore!=="undefined")return $persistentStore.read(k);}catch(e){}return null;}
function tcWrite(k,v){try{if(typeof $prefs!=="undefined")$prefs.setValueForKey(v,k);else if(typeof $persistentStore!=="undefined")$persistentStore.write(v,k);}catch(e){}}
function tcGet(storeKey,cacheKey){try{var raw=tcRead(storeKey);if(!raw)return null;var d=JSON.parse(raw);var e=d&&d.entries&&d.entries[cacheKey];if(!e)return null;if(Date.now()-e.t>2592000000)return null;return e.v;}catch(err){return null;}}
function tcPut(storeKey,cacheKey,value,limit){try{var s=JSON.stringify(value);if(s.length>200000)return;var raw=tcRead(storeKey);var d=raw?JSON.parse(raw):null;if(!d||!d.entries)d={entries:{},order:[]};d.entries[cacheKey]={t:Date.now(),v:value};d.order=d.order.filter(function(x){return x!==cacheKey;});d.order.push(cacheKey);while(d.order.length>limit){var old=d.order.shift();delete d.entries[old];}tcWrite(storeKey,JSON.stringify(d));}catch(err){}}
  function postText(url, data, headers, cb) {
    if (isQX) {
      $task.fetch({ url: url, method: "POST", headers: headers, body: data }).then(function (r) { cb(r && r.statusCode === 200 ? r.body : (r ? r.body : null), r ? r.statusCode : 0); }, function () { cb(null, 0); });
    } else if (isStash) {
      $httpClient.post({ url: url, headers: headers, body: data, timeout: 3.5 }, function (e, r, d) { cb(!e && r && r.status === 200 ? d : (d || null), r ? r.status : 0); });
    } else {
      $httpClient.post({ url: url, headers: headers, body: data, timeout: 3500 }, function (e, r, d) { cb(!e && r && r.status === 200 ? d : (d || null), r ? r.status : 0); });
    }
  }

  function getText(url, cb) {
    if (isQX) {
      $task.fetch({ url: url }).then(function (r) { cb(r && r.statusCode === 200 ? r.body : (r ? r.body : null), r ? r.statusCode : 0); }, function () { cb(null, 0); });
    } else if (isStash) {
      $httpClient.get({ url: url, timeout: 3.5 }, function (e, r, d) { cb(!e && r && r.status === 200 ? d : (d || null), r ? r.status : 0); });
    } else {
      $httpClient.get({ url: url, timeout: 3500 }, function (e, r, d) { cb(!e && r && r.status === 200 ? d : (d || null), r ? r.status : 0); });
    }
  }

  // 分块翻译，逐行对齐。百度标准版：单次最多1000字、每秒1个请求，必须小块串行间隔；
  // 微软逐行数组发送保对齐；任一块失败回退谷歌，再失败保留原文该块，部分成功先显示，不再整段放弃。
  // 谷歌用 GET 拼网址：中文每字编码后约 9 字符，按字符数切 3500 字一块网址约 3.1 万字符必失败（2026-12-24 实证繁体轨整段不翻）。
  // 谷歌改按网址编码后长度切块，控制在约 9000 字符以内（约合 1000 汉字一块）；微软/百度走 POST 按字符数切。
  var tcVendor = isBaidu ? "baidu" : (isMS ? "microsoft" : "google");
  var tcVid = ((String(($request && $request.url) || "").match(/[?&]v=([^&]+)/) || [])[1] || "novideo");
  var tcKey = tcVid + "|" + target + "|" + tcVendor + "|" + tcHash(texts.join("\n"));
  var tcHit = tcGet("youtube-subtitle-translate-cache", tcKey);
  if (tcHit && tcHit.length === texts.length) {
    tcHit.forEach(function (t, i) { if (t) setters[i](t); });
    logMsg("INFO", "字幕翻译缓存命中，" + texts.length + " 行不发翻译请求");
    $done({ body: isJson ? JSON.stringify(json) : xmlSegments.join("") });
    return;
  }
  function lineCost(t) { return (isMS || isBaidu) ? t.length + 1 : encodeURIComponent(t).length + 3; }
  var chunkLimit = isBaidu ? 900 : (isMS ? 9000 : 8500);
  var maxLines = isMS ? 100 : 100000;
  var chunks = [], cur = [], curLen = 0;
  texts.forEach(function (t, i) {
    var cost = lineCost(t);
    if ((curLen + cost > chunkLimit || cur.length >= maxLines) && cur.length) { chunks.push(cur); cur = []; curLen = 0; }
    cur.push(i); curLen += cost;
  });
  if (cur.length) chunks.push(cur);
  if (isBaidu && chunks.length > 4) { // 百度串行每块至少1.1秒，长字幕必超App等待时间：改谷歌并行，绝不卡加载
    isBaidu = false; chunks = []; cur = []; curLen = 0;
    texts.forEach(function (t, i) {
      var cost = encodeURIComponent(t).length + 3;
      if (curLen + cost > 8500 && cur.length) { chunks.push(cur); cur = []; curLen = 0; }
      cur.push(i); curLen += cost;
    });
    if (cur.length) chunks.push(cur);
  }
  var results = new Array(texts.length), ci = 0, finished = false, notified = {};
  function notifyOnce(key, text) { if (notified[key]) return; notified[key] = 1; notifyMissing(text); }
  function finishAll() {
    if (finished) return;
    finished = true; clearTimeout(deadline);
    try {
      var any = false, doneCount = 0;
      results.forEach(function (t, i) { if (t) { setters[i](t); any = true; doneCount++; } });
      if (doneCount >= Math.ceil(texts.length * 0.95)) tcPut("youtube-subtitle-translate-cache", tcKey, results, 20);
      if (any) logMsg("INFO", "字幕翻译来源：" + (isBaidu ? "百度翻译" : (isMS ? "微软翻译" : "谷歌翻译")) + "，已翻 " + doneCount + "/" + texts.length + " 行");
      else logMsg("DEBUG", "字幕翻译无结果，原样放行");
      $done(any ? { body: isJson ? JSON.stringify(json) : xmlSegments.join("") } : {});
    } catch (e) { $done({}); }
  }
  var deadline = setTimeout(function () { logMsg("DEBUG", "字幕翻译到 6.5 秒截止，先放行已翻部分"); finishAll(); }, 6500);
  var remaining = chunks.length, lastBaiduAt = 0;
  function chunkDone() {
    if (finished) return;
    if (--remaining <= 0) { finishAll(); return; }
    if (ci < chunks.length) nextChunk();
  }
  function isTrad(q) { return /[這個們麼裡還過時會說對來國萬與東兩嚴喪豐臨為麗舉義烏樂喬習鄉書買亂爭於虧雲亞產親褻這裡麼麼]/.test(q); }
  function googleChunk(idxs, query, done) {
    var sl = (target === "zh-CN" && isTrad(query)) ? "zh-TW" : "auto";
    getText("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=" + sl + "&tl=" + target + "&q=" + encodeURIComponent(query), function (resp) {
      var lines = null;
      try {
        var result = JSON.parse(resp);
        var translated = Array.isArray(result) ? (typeof result[0] === "string" ? result[0] : (Array.isArray(result[0]) ? result[0][0] : null)) : null;
        if (translated) lines = String(translated).split("\n");
      } catch (e) {}
      if (lines && lines.length === idxs.length) { done(lines); return; }
      getText("https://translate.googleapis.com/translate_a/single?client=gtx&sl=" + sl + "&tl=" + target + "&dt=t&q=" + encodeURIComponent(query), function (resp2) {
        try {
          var segs = JSON.parse(resp2)[0];
          var lines2 = segs.map(function (x) { return x[0]; }).join("").split("\n");
          if (lines2.length === idxs.length) { done(lines2); return; }
          if (idxs.length > 1) { // 行数对不齐（中文常被合并）：逐行翻保对齐
            var out = new Array(idxs.length), left = idxs.length;
            idxs.forEach(function (ix, j) {
              googleChunk([ix], texts[ix], function (one) { out[j] = one && one[0] ? one[0] : texts[ix]; if (one && one[0] && String(one[0]).trim()) results[ix] = String(one[0]).trim(); if (--left <= 0) done(out); }); // 逐行立即写入：到 6.5 秒截止已翻部分保留，不等整块完成
            });
            return;
          }
          done(null);
        } catch (e) {
          if (idxs.length > 1) {
            var out = new Array(idxs.length), left = idxs.length;
            idxs.forEach(function (ix, j) {
              googleChunk([ix], texts[ix], function (one) { out[j] = one && one[0] ? one[0] : texts[ix]; if (one && one[0] && String(one[0]).trim()) results[ix] = String(one[0]).trim(); if (--left <= 0) done(out); }); // 逐行立即写入：到 6.5 秒截止已翻部分保留，不等整块完成
            });
          } else done(null);
        }
      });
    });
  }
  function applyLines(idxs, lines) {
    if (lines) idxs.forEach(function (idx, j) { if (lines[j] && String(lines[j]).trim()) results[idx] = String(lines[j]).trim(); });
    chunkDone();
  }
  function fallback(idxs, query) { logMsg("DEBUG", "本块回退谷歌翻译（" + idxs.length + " 行）"); googleChunk(idxs, query, function (lines) { applyLines(idxs, lines); }); }
  function baiduErrorText(code) {
    var map = { "52001": "百度翻译请求超时，已回退谷歌", "52002": "百度翻译系统错误，已回退谷歌", "52003": "百度翻译未授权用户，检查 appid 是否开通翻译服务，已回退谷歌",
      "54000": "百度翻译参数错误，已回退谷歌", "54001": "百度翻译签名错误，检查 appid 和密钥是否填对，已回退谷歌", "54003": "百度翻译请求太频繁，已回退谷歌",
      "54004": "百度翻译账户余额不足，已回退谷歌", "54005": "百度翻译长文本请求太频繁，已回退谷歌", "58000": "百度翻译 IP 受限，检查百度控制台 IP 白名单，已回退谷歌",
      "58001": "百度翻译不支持该语言方向，已回退谷歌", "58002": "百度翻译服务已关闭，已回退谷歌", "90107": "百度翻译认证未通过，检查实名认证，已回退谷歌" };
    return map[String(code)] || ("百度翻译出错（" + code + "），已回退谷歌");
  }
  function nextChunk() {
    if (finished || ci >= chunks.length) return;
    var idxs = chunks[ci++];
    var query = idxs.map(function (i) { return texts[i]; }).join("\n");
    if (!isMS && !isBaidu) { googleChunk(idxs, query, function (lines) { applyLines(idxs, lines); }); return; }
    if (isMS) {
      var payload = idxs.map(function (i) { return { Text: texts[i] }; });
      postText("https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=" + (target === "zh-CN" ? "zh-Hans" : "en"),
        JSON.stringify(payload),
        { "Ocp-Apim-Subscription-Key": msKey, "Ocp-Apim-Subscription-Region": msRegion, "Content-Type": "application/json; charset=UTF-8" },
        function (resp, status) {
          try {
            var arr = JSON.parse(resp);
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
    // 百度串行 + 间隔1.1秒 + 限频重试一次
    var wait = Math.max(0, lastBaiduAt + 1100 - Date.now());
    setTimeout(function () {
      if (finished) return;
      (function attempt(retried) {
        lastBaiduAt = Date.now();
        var salt = Date.now() + ci;
        var sign = md5(baiduAppid + query + salt + baiduKey);
        var form = "q=" + encodeURIComponent(query) + "&from=" + ((target === "zh-CN" && isTrad(query)) ? "cht" : "auto") + "&to=" + (target === "zh-CN" ? "zh" : "en") +
          "&appid=" + encodeURIComponent(baiduAppid) + "&salt=" + salt + "&sign=" + sign;
        postText("https://fanyi-api.baidu.com/api/trans/vip/translate", form,
          { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
          function (resp, status) {
            var obj = null;
            try { obj = JSON.parse(resp); } catch (e) {}
            if (obj && obj.error_code) {
              if (String(obj.error_code) === "54003" && !retried && !finished) {
                setTimeout(function () { if (!finished) attempt(true); }, 1200);
                return;
              }
              notifyOnce("baidu" + obj.error_code, baiduErrorText(obj.error_code));
              fallback(idxs, query); return;
            }
            var arr = obj ? (obj.trans_result || []) : [];
            if (arr.length === idxs.length) {
              applyLines(idxs, arr.map(function (x) { return x.dst || ""; })); return;
            }
            if (arr.length) {
              // 百度按自己的分句返回，条数常与字幕行数不一致：原文去空格标点后顺序对齐，
              // 兼容百度合并多行、或把一行拆成多条；能对几行用几行，未对上的单独回退谷歌
              var norm = function (x) { return String(x || "").toLowerCase().replace(/[\s\u3000，。！？、；：「」『』（）【】《》〈〉·…—\-_,.!?;:'"()\[\]{}<>|\\/@#$%^&*+=~`]+/g, ""); };
              var lines = idxs.map(function () { return ""; });
              var matched = idxs.map(function () { return false; });
              var oi = 0, ai = 0;
              while (oi < idxs.length && ai < arr.length) {
                var oNorm = norm(texts[idxs[oi]]), aNorm = norm(arr[ai].src);
                if (!oNorm) { oi++; continue; }
                if (!aNorm) { ai++; continue; }
                if (oNorm === aNorm) { lines[oi] = arr[ai].dst || ""; matched[oi] = true; oi++; ai++; continue; }
                if (aNorm.indexOf(oNorm) === 0) { // 百度合并了多行：继续累积原文直到与返回原文相等
                  var acc = oNorm, k = oi + 1, hit = false;
                  while (k < idxs.length && acc.length < aNorm.length) {
                    acc += norm(texts[idxs[k]]);
                    if (acc === aNorm) { hit = true; break; }
                    if (aNorm.indexOf(acc) !== 0) break;
                    k++;
                  }
                  if (hit) { lines[oi] = arr[ai].dst || ""; for (var m = oi; m <= k; m++) { matched[m] = true; if (m > oi) lines[m] = " "; } oi = k + 1; ai++; continue; }
                }
                if (oNorm.indexOf(aNorm) === 0) { // 百度把一行拆成多条：累积返回原文与译文
                  var accA = aNorm, dsts = [arr[ai].dst || ""], k2 = ai + 1, hit2 = false;
                  while (k2 < arr.length && accA.length < oNorm.length) {
                    accA += norm(arr[k2].src); dsts.push(arr[k2].dst || "");
                    if (accA === oNorm) { hit2 = true; break; }
                    if (oNorm.indexOf(accA) !== 0) break;
                    k2++;
                  }
                  if (hit2) { lines[oi] = dsts.join(""); matched[oi] = true; oi++; ai = k2 + 1; continue; }
                }
                break; // 顺序对不下去，剩下未对上的回退谷歌，不整块丢弃已对上的
              }
              if (matched.some(function (x) { return x; })) {
                var rest = idxs.filter(function (_, j) { return !matched[j]; });
                if (!rest.length) { idxs.forEach(function (idx, j) { if (lines[j]) results[idx] = String(lines[j]).trim() || " "; }); chunkDone(); return; }
                logMsg("INFO", "百度返回行数对不齐（原 " + idxs.length + " 行、返回 " + arr.length + " 条），已对齐 " + (idxs.length - rest.length) + " 行，未对上 " + rest.length + " 行回退谷歌");
                idxs.forEach(function (idx, j) { if (matched[j] && lines[j]) results[idx] = String(lines[j]).trim() || " "; });
                fallback(rest, rest.map(function (i) { return texts[i]; }).join("\n")); return;
              }
              notifyOnce("baidu-align", "百度翻译返回行数对不齐（原 " + idxs.length + " 行、返回 " + arr.length + " 条），已回退谷歌");
              fallback(idxs, query); return;
            }
            notifyOnce("baidu-http", "百度翻译无响应（HTTP " + status + "），已回退谷歌");
            fallback(idxs, query);
          });
      })(false);
    }, wait);
  }
  logMsg("DEBUG", "开始翻译字幕：来源 " + (isBaidu ? "百度翻译" : (isMS ? "微软翻译" : "谷歌翻译")) + "，目标 " + target + "，共 " + texts.length + " 行/" + chunks.length + " 块");
  var workers = isBaidu ? 1 : (isMS ? 2 : 12); // 谷歌小块并行12，400行繁体6.5秒内尽量翻完
  for (var w = 0; w < Math.min(workers, chunks.length); w++) nextChunk();
})();
