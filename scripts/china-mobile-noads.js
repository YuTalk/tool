/* 中国移动 App 去广告 · JSON 清理脚本（Stash response script）
 * 只处理已知广告接口；解析失败或结构不符时原样放行，绝不中断请求。
 * 不碰业务接口：查话费、办业务、登录用的接口不在处理范围。
 * 开屏 startInit 响应是 AES 加密，脚本解不开，不处理；
 * 开屏广告靠 cfgc 配置网关与广告 SDK 域名拦截。
 */
var AD_KEYS = /^(adver|advert|banner|popup|splash|startimg|startimgurl|actionurl|floatad)/i;
var HIDE_AREA_IDS = {
  '20230721008': 1, // 我的-签到浮窗
  '20230721030': 1, // 我的-我的优选
  '20251230002': 1, // 我的-彩铃
  '20230721044': 1, // 我的-百宝箱
  '20230928004': 1, // 我的-生活服务
  '20240528002': 1, // 我的-生活服务
  '20230721040': 1, // 我的-特色业务
  '20260423002': 1, // 我的-我的视频
  '20260508004': 1, // 我的-专属服务
  '20260610004': 1  // 我的-新通话
};
var HIDE_NAV_IDS = { 'CT00115': 1, 'CT00108': 1, 'CT00032': 1 }; // 底栏 视频/探索/娱乐
function isObj(v) { return v !== null && typeof v === 'object'; }
function cleanAdKeys(v, depth) {
  if (depth > 6 || !isObj(v)) return v;
  if (Array.isArray(v)) return v.map(function (x) { return cleanAdKeys(x, depth + 1); });
  var out = {};
  for (var k in v) {
    if (AD_KEYS.test(k)) {
      if (Array.isArray(v[k])) out[k] = [];
    } else {
      out[k] = cleanAdKeys(v[k], depth + 1);
    }
  }
  return out;
}
function walk(v, fn, depth) {
  if (depth > 6 || !isObj(v)) return;
  if (Array.isArray(v)) {
    for (var i = v.length - 1; i >= 0; i--) {
      if (fn(v[i]) === 'remove') v.splice(i, 1);
      else walk(v[i], fn, depth + 1);
    }
    return;
  }
  for (var k in v) walk(v[k], fn, depth + 1);
}
(function () {
  var url = $request.url;
  var body = $response.body;
  if (!body || typeof body !== 'string') { $done({}); return; }
  var json = null;
  try { json = JSON.parse(body); } catch (e) { json = null; }
  if (json === null) { $done({}); return; }
  try {
    if (/getMyPageNew/.test(url)) {
      walk(json, function (item) {
        if (isObj(item)) {
          var id = String(item.areaId || item.cubeId || item.id || '');
          if (HIDE_AREA_IDS[id]) return 'remove';
        }
      }, 0);
    } else if (/getNavigationInfo/.test(url)) {
      walk(json, function (item) {
        if (isObj(item) && HIDE_NAV_IDS[String(item.navigationId || '')]) {
          if (item.navigationFunc) return; // 原生 tab 永不删
          item.navigationUrl = '';
          item.navigationType = '';
          if ('title' in item) item.title = '';
          if ('navigationTitle' in item) item.navigationTitle = '';
        }
      }, 0);
    } else {
      json = cleanAdKeys(json, 0);
    }
    $done({ body: JSON.stringify(json) });
  } catch (e) { $done({}); }
})();
