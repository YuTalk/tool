// IP纯净度 · 节点详情（Loon 长按节点 / QX 长按节点 / Stash 长按节点磁贴）
// 入口数据源可在插件设置切换：ipwho.is（默认，中国城市较准）、IPinfo、IP2Location.com、keycdn Tools、ip-api.com；失败自动回退 ipwho.is 再 ip-api.com。出口位置与运营商用 ip-api.com、IPPure 官网系数（my.123169.xyz 为官网 IPv4 镜像，与 my.ippure.com 并行竞速；官网域名走 IPv6 时不返回系数，镜像无 AAAA 强制 IPv4。官网真查不到时备用 ipfastcheck.com / ffraud.com 估算）
// 只在手动触发时运行，无定时任务。
(function () {
  var IPAPI = "http://ip-api.com/json/?lang=zh-CN&fields=status,country,countryCode,regionName,city,lat,lon,timezone,isp,org,as,query,proxy,hosting,mobile";
  var IPPURE = "https://my.123169.xyz/v1/info";
  var IPPURE2 = "https://my.ippure.com/v1/info";
  var IPWHO = "https://ipwho.is/?lang=zh-CN";
  var isQX = typeof $task !== "undefined" && typeof $configuration !== "undefined";
  var isStash = typeof $script !== "undefined" && $script.type === "tile";
  var nodeName = "当前节点";
  var entrySource = "ipwho.is";
  var translateOn = true;
  try {
    if (typeof $argument !== "undefined" && $argument) {
      var argObj = typeof $argument === "object" ? $argument : JSON.parse(String($argument));
      if (argObj && argObj.entry_source) entrySource = String(argObj.entry_source);
      if (argObj && typeof argObj.translate_cn !== "undefined") translateOn = argObj.translate_cn === true || argObj.translate_cn === "true" || argObj.translate_cn === 1;
    }
  } catch (e) {}
  var SOURCES = ["ipwho.is", "IPinfo", "IP2Location.com", "keycdn Tools", "ip-api.com"];
  (function () {
    var v = String(entrySource || "").trim().toLowerCase();
    for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i].toLowerCase() === v) { entrySource = SOURCES[i]; return; }
    if (v.indexOf("ipinfo") >= 0) entrySource = "IPinfo";
    else if (v.indexOf("ip2location") >= 0) entrySource = "IP2Location.com";
    else if (v.indexOf("keycdn") >= 0) entrySource = "keycdn Tools";
    else if (v.indexOf("ip-api") >= 0) entrySource = "ip-api.com";
    else entrySource = "ipwho.is";
  })();
  var actualSource = entrySource;
  function entryOk(e) { return !!(e && e.query && (e.city || e.regionName)); }

  function flag(c) {
    if (!c || c.length !== 2) return "";
    return String.fromCodePoint.apply(null, c.toUpperCase().split("").map(function (x) { return 127397 + x.charCodeAt(0); }));
  }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;"); }
  function loc(d) {
    if (!d) return "未知";
    var parts = [flag(d.countryCode), d.country, d.regionName, d.city].filter(Boolean);
    return parts.length ? parts.join(" ") : "未知";
  }
  function ispName(d) {
    var s = (d && (d.isp || d.org)) || "";
    if (/China Mobile|CMNET/i.test(s)) return "中国移动";
    if (/Chinanet|China Telecom/i.test(s)) return "中国电信";
    if (/China Unicom|CNC/i.test(s)) return "中国联通";
    return s || "未知";
  }
  // 中文翻译：内置常用对照先行，剩下的英文合并成一次免费翻译请求（MyMemory，无需密钥），失败保留原文
  var CN_DICT = {
    "United States": "美国", "Taiwan": "台湾", "Hong Kong": "香港", "Japan": "日本", "Singapore": "新加坡",
    "South Korea": "韩国", "Korea": "韩国", "United Kingdom": "英国", "Germany": "德国", "France": "法国",
    "Canada": "加拿大", "Australia": "澳大利亚", "Netherlands": "荷兰", "China": "中国",
    "California": "加利福尼亚州", "New York": "纽约州", "Texas": "得克萨斯州", "Washington": "华盛顿州",
    "Oregon": "俄勒冈州", "Nevada": "内华达州", "Arizona": "亚利桑那州", "Illinois": "伊利诺伊州",
    "Virginia": "弗吉尼亚州", "Florida": "佛罗里达州", "Ohio": "俄亥俄州", "Georgia": "佐治亚州",
    "Pennsylvania": "宾夕法尼亚州", "Colorado": "科罗拉多州", "Utah": "犹他州", "Hawaii": "夏威夷州",
    "Los Angeles": "洛杉矶", "San Francisco": "旧金山", "San Jose": "圣何塞", "Seattle": "西雅图",
    "New York City": "纽约", "Chicago": "芝加哥", "Dallas": "达拉斯", "Houston": "休斯敦",
    "Phoenix": "菲尼克斯", "Denver": "丹佛", "Atlanta": "亚特兰大", "Miami": "迈阿密",
    "Tokyo": "东京", "Osaka": "大阪", "Seoul": "首尔", "Taipei": "台北", "Taoyuan": "桃园",
    "Zhongli": "中坜", "Kaohsiung": "高雄", "Taichung": "台中", "Tainan": "台南",
    "London": "伦敦", "Frankfurt": "法兰克福", "Amsterdam": "阿姆斯特丹", "Paris": "巴黎",
    "Toronto": "多伦多", "Vancouver": "温哥华", "Sydney": "悉尼", "Melbourne": "墨尔本",
    "Beijing": "北京", "Shanghai": "上海", "Guangzhou": "广州", "Shenzhen": "深圳", "Hangzhou": "杭州",
    "Nanjing": "南京", "Chengdu": "成都", "Wuhan": "武汉", "Nanchang": "南昌", "Jiangxi": "江西",
    "Guangdong": "广东", "Zhejiang": "浙江", "Jiangsu": "江苏", "Sichuan": "四川", "Hubei": "湖北",
    "Fujian": "福建", "Shandong": "山东", "Henan": "河南", "Hunan": "湖南", "Anhui": "安徽",
    "Asia/Taipei": "亚洲/台北", "Asia/Shanghai": "亚洲/上海", "Asia/Hong_Kong": "亚洲/香港",
    "Asia/Tokyo": "亚洲/东京", "Asia/Singapore": "亚洲/新加坡", "Asia/Seoul": "亚洲/首尔",
    "America/Los_Angeles": "美洲/洛杉矶", "America/New_York": "美洲/纽约", "America/Chicago": "美洲/芝加哥",
    "America/Denver": "美洲/丹佛", "Europe/London": "欧洲/伦敦", "Europe/Paris": "欧洲/巴黎",
    "Europe/Berlin": "欧洲/柏林", "Australia/Sydney": "澳洲/悉尼", "UTC": "协调世界时", "China Telecom": "中国电信", "Chinanet": "中国电信", "China Mobile": "中国移动", "China Unicom": "中国联通"
  };
  var CN_SUFFIX = [
    [/Cloud Services/gi, "云服务"], [/Technologies/gi, "科技"], [/Technology/gi, "科技"],
    [/Communications/gi, "通信"], [/Telecommunications/gi, "电信"], [/Networks/gi, "网络"],
    [/Network/gi, "网络"], [/Internet/gi, "互联网"], [/Systems/gi, "系统"],
    [/Solutions/gi, "解决方案"], [/Hosting/gi, "托管"], [/Data Center/gi, "数据中心"],
    [/\bInc\.?\b/gi, "公司"], [/\bLLC\b/gi, "公司"], [/\bLtd\.?\b/gi, "有限公司"],
    [/\bCorp\.?\b/gi, "公司"], [/\bCo\.?\b/gi, "公司"]
  ];
  function hasLatin(s) { return /[A-Za-z]{2,}/.test(String(s || "")) && !/[一-鿿]/.test(String(s || "")); }
  function dictCN(s) {
    if (!s) return s;
    var t = String(s).trim();
    if (CN_DICT[t]) return CN_DICT[t];
    var out = t;
    CN_SUFFIX.forEach(function (p) { out = out.replace(p[0], p[1]); });
    return out;
  }
  // 收集待译字段，字典先转，剩余英文一次请求翻译；done 回调后渲染
  function translateFields(objs, done) {
    if (!translateOn) { done(); return; }
    var fields = [];
    objs.forEach(function (o) {
      if (!o) return;
      if (o.as) o.as = dictCN(o.as);
      ["country", "regionName", "city", "isp", "org", "timezone"].forEach(function (k) {
        if (o[k] && typeof o[k] === "string") {
          o[k] = dictCN(o[k]);
          if (hasLatin(o[k])) fields.push([o, k]);
        }
      });
    });
    if (!fields.length) { done(); return; }
    var uniq = [], seen = {};
    fields.forEach(function (f) { var v = f[0][f[1]]; if (!seen[v]) { seen[v] = 1; uniq.push(v); } });
    var q = encodeURIComponent(uniq.join(" | "));
    fetchJSON("https://api.mymemory.translated.net/get?q=" + q + "&langpair=en|zh-CN", "DIRECT", function (r) {
      try {
        var txt = r && r.responseData && r.responseData.translatedText;
        if (txt) {
          var parts = String(txt).split(/\s*\|\s*/);
          if (parts.length === uniq.length) {
            var map = {};
            uniq.forEach(function (v, i) { if (parts[i] && /[一-鿿]/.test(parts[i])) map[v] = parts[i]; });
            fields.forEach(function (f) { if (map[f[0][f[1]]]) f[0][f[1]] = map[f[0][f[1]]]; });
          }
        }
      } catch (e) {}
      done();
    }, null, 2500);
  }
  function scoreText(j, fb) {
    var s = j && typeof j.fraudScore === "number" ? j.fraudScore : (fb && typeof fb.score === "number" ? fb.score : null);
    if (s == null) return "查不到（主源未收录该 IP，备用源也未返回，机房 IP 常见）";
    var level = s <= 15 ? "🟢 纯净" : s <= 40 ? "🟢 一般" : s <= 70 ? "🟡 轻度风险" : s <= 85 ? "🟠 中度风险" : "🔴 高风险";
    return s + "% · " + level + (j && typeof j.fraudScore === "number" ? "" : "（备用源估算）");
  }
  function normWho(d) {
    if (!d || !d.success) return null;
    return { query: d.ip, country: d.country, countryCode: d.country_code, regionName: d.region, city: d.city,
      isp: d.connection && (d.connection.isp || d.connection.org), org: d.connection && d.connection.org };
  }

  var COUNTRY_CN = { CN: "中国", US: "美国", TW: "台湾", HK: "香港", JP: "日本", SG: "新加坡", KR: "韩国", GB: "英国", DE: "德国", FR: "法国", CA: "加拿大", AU: "澳大利亚" };
  function normIpinfo(d) {
    if (!d || !d.ip) return null;
    return { query: d.ip, country: COUNTRY_CN[d.country] || d.country, countryCode: d.country, regionName: d.region, city: d.city, isp: d.org, org: d.org };
  }
  function normIp2loc(d) {
    if (!d || !d.ip) return null;
    return { query: d.ip, country: COUNTRY_CN[d.country_code] || d.country_name, countryCode: d.country_code, regionName: d.region_name, city: d.city_name, isp: d.as, org: d.as };
  }
  function normKeycdn(d) {
    var g = d && d.data && d.data.geo;
    if (!g || !g.ip || g.ip === "127.0.0.1") return null;
    return { query: g.ip, country: COUNTRY_CN[g.country_code] || g.country_name, countryCode: g.country_code, regionName: g.region_name, city: g.city, isp: g.isp, org: g.isp };
  }
  function normIpapi(d) { return d && d.status === "success" ? d : null; }

  // route: "DIRECT" 直连入口 / "NODE" 经节点出口
  function fetchJSON(url, route, cb, headers, timeoutMs) {
    if (isQX) {
      var opts = route === "DIRECT" ? { policy: "direct" } : (nodeName !== "当前节点" ? { policy: nodeName } : {});
      opts.timeout = timeoutMs || 4000; // QX opts.timeout 按毫秒传（与 Loon 一致），真机待验
      $task.fetch({ url: url, headers: headers || {}, opts: opts }).then(function (r) {
        try { cb(JSON.parse(r.body)); } catch (e) { cb(null); }
      }, function () { cb(null); });
    } else if (isStash) {
      var h = {}; if (headers) for (var k in headers) h[k] = headers[k]; if (route === "DIRECT") h["X-Stash-Selected-Proxy"] = encodeURIComponent("DIRECT");
      $httpClient.get({ url: url, headers: h, timeout: Math.max(1, Math.round((timeoutMs || 4000) / 1000)) }, function (e, r, d) {
        try { cb(e ? null : JSON.parse(d)); } catch (x) { cb(null); }
      });
    } else {
      // Loon：timeout 单位毫秒；node 指定 DIRECT 或节点名
      var node = route === "DIRECT" ? "DIRECT" : nodeName;
      $httpClient.get({ url: url, headers: headers || {}, node: node, timeout: timeoutMs || 4000 }, function (e, r, d) {
        try { cb(e ? null : JSON.parse(d)); } catch (x) { cb(null); }
      });
    }
  }

  function render(entry, exit, pure, fb) {
    var transit = "未知";
    if (entry && exit && entry.query && exit.query) {
      transit = entry.query === exit.query ? "无中转（入口=出口）"
        : (entry.countryCode && exit.countryCode && entry.countryCode !== exit.countryCode ? "跨境中转" : "同国中转");
    }
    var rows = [
      ["节点", nodeName],
      ["链路", transit],
      ["入口 IP", (entry && entry.query) || "未知"],
      ["入口位置", loc(entry)],
      ["入口运营商", ispName(entry)],
      ["入口数据源", actualSource === entrySource ? entrySource : entrySource + " → 实际 " + actualSource + "（所选源无结果已回退）"],
      ["出口 IP", (exit && exit.query) || (pure && pure.ip) || "未知"],
      ["出口位置", loc(exit)],
      ["出口运营商", ispName(exit)],
      ["ASN", (exit && exit.as) || (pure && pure.asn ? "AS" + pure.asn + " " + (pure.asOrganization || "") : "未知")],
      ["时区", (exit && exit.timezone) || (pure && pure.timezone) || "未知"],
      ["坐标", exit && exit.lat != null ? exit.lat + ", " + exit.lon : "未知"],
      ["纯净度系数", scoreText(pure, fb)],
      ["IP 属性", pure && typeof pure.isResidential === "boolean" ? (pure.isResidential ? "住宅 IP" : "机房 IP") : (fb && fb.type ? (fb.type === "datacenter" ? "机房 IP" : fb.type === "residential" ? "住宅 IP" : fb.type) : (exit && typeof exit.hosting === "boolean" ? (exit.hosting ? "机房 IP" : "非机房 IP") : "未知"))],
      ["IP 来源", pure && typeof pure.isBroadcast === "boolean" ? (pure.isBroadcast ? "广播 IP" : "原生 IP") : "未知（主源未收录该 IP）"],
      ["代理标记", exit && typeof exit.proxy === "boolean" ? (exit.proxy ? "被标记为代理/VPN" : "未标记代理") : "未知"],
      ["移动网络", exit && typeof exit.mobile === "boolean" ? (exit.mobile ? "是" : "否") : "未知"]
    ];
    if (isStash) {
      $done({ title: "🌿 IP纯净度", content: rows.map(function (r) { return r[0] + "：" + r[1]; }).join("\n") });
    } else if (isQX) {
      $notify("🌿 IP纯净度", nodeName, rows.map(function (r) { return r[0] + "：" + r[1]; }).join("\n"));
      $done();
    } else {
      var html = '<p style="font-family:-apple-system;font-size:large">' +
        rows.map(function (r) { return "<b>" + esc(r[0]) + "</b> : " + esc(r[1]); }).join("</br>") + "</p>";
      $done({ title: "🌿 IP纯净度", htmlMessage: html });
    }
  }

  function run() {
    var entry, exit, pure, left = 4, done = false;
    function finish(fb) {
      if (done) return; done = true;
      var pureObj = pure ? { org: pure.asOrganization, timezone: pure.timezone } : null;
      translateFields([entry, exit, pureObj], function () {
        if (pure && pureObj) { pure.asOrganization = pureObj.org; pure.timezone = pureObj.timezone; }
        render(entry, exit, pure, fb || null);
      });
    }
    function step() {
      if (--left > 0) return;
      if (pure && typeof pure.fraudScore === "number") { finish(null); return; }
      var ip = (exit && exit.query) || (pure && pure.ip);
      if (!ip) { finish(null); return; }
      var got = false, pending = 2;
      function fbDone(fb) {
        if (got) return;
        if (fb) { got = true; finish(fb); }
        else if (--pending === 0) finish(null);
      }
      fetchJSON("https://ipfastcheck.com/short/" + ip, "DIRECT", function (f) {
        var d = f && f.ok && f.data;
        fbDone(d && d.extra && typeof d.extra.fraud_score === "number" ? { score: d.extra.fraud_score, type: d.net && d.net.type } : null);
      });
      fetchJSON("https://api.ffraud.com/public/ip/" + ip, "DIRECT", function (g) {
        fbDone(g && typeof g.fraud_score === "number" ? { score: g.fraud_score, type: g.hosting ? "datacenter" : null } : null);
      });
    }
    function entryFallback() {
      if (entrySource === "ipwho.is") {
        fetchJSON(IPAPI, "DIRECT", function (e) { entry = normIpapi(e); if (entryOk(entry)) actualSource = "ip-api.com"; step(); });
      } else {
        fetchJSON(IPWHO, "DIRECT", function (who) {
          entry = normWho(who);
          if (entryOk(entry)) { actualSource = "ipwho.is"; step(); }
          else fetchJSON(IPAPI, "DIRECT", function (e) { entry = normIpapi(e); if (entryOk(entry)) actualSource = "ip-api.com"; step(); });
        });
      }
    }
    if (entrySource === "IPinfo") {
      fetchJSON("https://ipinfo.io/json", "DIRECT", function (d) { entry = normIpinfo(d); if (entryOk(entry)) step(); else entryFallback(); });
    } else if (entrySource === "IP2Location.com") {
      fetchJSON("https://api.ip2location.io/", "DIRECT", function (d) { entry = normIp2loc(d); if (entryOk(entry)) step(); else entryFallback(); });
    } else if (entrySource === "keycdn Tools") {
      fetchJSON("https://api.ipify.org?format=json", "DIRECT", function (d) {
        if (!d || !d.ip) { entryFallback(); return; }
        fetchJSON("https://tools.keycdn.com/geo.json?host=" + d.ip, "DIRECT", function (g) {
          entry = normKeycdn(g); if (entryOk(entry)) step(); else entryFallback();
        }, { "User-Agent": "keycdn-tools:https://example.com", "Accept-Encoding": "identity" });
      });
    } else if (entrySource === "ip-api.com") {
      fetchJSON(IPAPI, "DIRECT", function (e) { entry = normIpapi(e); if (entryOk(entry)) step(); else entryFallback(); });
    } else {
      entrySource = "ipwho.is";
      fetchJSON(IPWHO, "DIRECT", function (who) { entry = normWho(who); if (entryOk(entry)) step(); else entryFallback(); });
    }
    fetchJSON(IPAPI, "NODE", function (e) { exit = e; step(); });
    function pureDone(e) {
      if (e && typeof e.fraudScore === "number") pure = e;
      else if (!pure) pure = e;
      step();
    }
    fetchJSON(IPPURE, "NODE", pureDone);
    fetchJSON(IPPURE2, "NODE", pureDone);
  }

  if (isQX) {
    $configuration.sendMessage({ action: "get_server_description" }).then(function (r) {
      try { var o = typeof r === "string" ? JSON.parse(r) : r; if (o && o.policy) nodeName = o.policy; } catch (e) {}
      run();
    }, function () { run(); });
  } else if (!isStash && typeof $environment !== "undefined" && $environment.params) {
    nodeName = $environment.params.node || nodeName;
    run();
  } else {
    run();
  }
})();
