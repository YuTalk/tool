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
  try {
    if (typeof $argument !== "undefined" && $argument) {
      var argObj = typeof $argument === "object" ? $argument : JSON.parse(String($argument));
      if (argObj && argObj.entry_source) entrySource = String(argObj.entry_source);
    }
  } catch (e) {}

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
  function fetchJSON(url, route, cb, headers) {
    if (isQX) {
      var opts = route === "DIRECT" ? { policy: "direct" } : (nodeName !== "当前节点" ? { policy: nodeName } : {});
      $task.fetch({ url: url, headers: headers || {}, opts: opts }).then(function (r) {
        try { cb(JSON.parse(r.body)); } catch (e) { cb(null); }
      }, function () { cb(null); });
    } else if (isStash) {
      var h = {}; if (headers) for (var k in headers) h[k] = headers[k]; if (route === "DIRECT") h["X-Stash-Selected-Proxy"] = encodeURIComponent("DIRECT");
      $httpClient.get({ url: url, headers: h, timeout: 4 }, function (e, r, d) {
        try { cb(e ? null : JSON.parse(d)); } catch (x) { cb(null); }
      });
    } else {
      // Loon：timeout 单位毫秒；node 指定 DIRECT 或节点名
      var node = route === "DIRECT" ? "DIRECT" : nodeName;
      $httpClient.get({ url: url, headers: headers || {}, node: node, timeout: 4000 }, function (e, r, d) {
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
      ["入口数据源", entrySource],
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
    function finish(fb) { if (!done) { done = true; render(entry, exit, pure, fb || null); } }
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
        fetchJSON(IPAPI, "DIRECT", function (e) { entry = normIpapi(e); step(); });
      } else {
        fetchJSON(IPWHO, "DIRECT", function (who) {
          entry = normWho(who);
          if (entry) step();
          else fetchJSON(IPAPI, "DIRECT", function (e) { entry = normIpapi(e); step(); });
        });
      }
    }
    if (entrySource === "IPinfo") {
      fetchJSON("https://ipinfo.io/json", "DIRECT", function (d) { entry = normIpinfo(d); if (entry) step(); else entryFallback(); });
    } else if (entrySource === "IP2Location.com") {
      fetchJSON("https://api.ip2location.io/", "DIRECT", function (d) { entry = normIp2loc(d); if (entry) step(); else entryFallback(); });
    } else if (entrySource === "keycdn Tools") {
      fetchJSON("https://api.ipify.org?format=json", "DIRECT", function (d) {
        if (!d || !d.ip) { entryFallback(); return; }
        fetchJSON("https://tools.keycdn.com/geo.json?host=" + d.ip, "DIRECT", function (g) {
          entry = normKeycdn(g); if (entry) step(); else entryFallback();
        }, { "User-Agent": "keycdn-tools:https://example.com" });
      });
    } else if (entrySource === "ip-api.com") {
      fetchJSON(IPAPI, "DIRECT", function (e) { entry = normIpapi(e); if (entry) step(); else entryFallback(); });
    } else {
      entrySource = "ipwho.is";
      fetchJSON(IPWHO, "DIRECT", function (who) { entry = normWho(who); if (entry) step(); else entryFallback(); });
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
