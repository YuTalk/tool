// Spotify 可选隐藏（Stash 请求脚本）：开关开着才拦对应接口，关掉原样放行。
(() => {
  const url = String($request.url || "");
  let p = {};
  try {
    if (typeof $argument !== "undefined" && $argument) {
      p = typeof $argument === "object" ? $argument : JSON.parse(String($argument));
    }
  } catch (e) { p = {}; }
  const on = v => v === true || String(v).toLowerCase() === "true";
  const hit =
    (on(p.hideDiscoveryFeed) && /\/watch-feed-entrypoints\/v\d+\/discovery-from-seed/.test(url)) ||
    (on(p.hideMembershipInfo) && /\/pam-view-service\//.test(url)) ||
    (on(p.hideAiDj) && /37i9dQZF1EYkqdzj48dyYq/.test(url));
  if (!hit) return $done({});
  $done({ response: { status: 200, headers: { "Content-Type": "application/json" }, body: "{}" } });
})();
