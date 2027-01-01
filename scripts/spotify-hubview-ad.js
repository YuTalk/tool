// Spotify 搜索页去广告（hubview-mobile-v1/browse 新接口，配合“Spotify Premium”会员模块使用）
// YuTalk 魔改 https://github.com/YuTalk/tool
// 响应为 JSON：body 数组里 component.id 含 ad-display 的元素是广告，删掉；
// children 里嵌套的同类一并递归过滤。解析出错一律原样放行。
(() => {
  function isAd(item) {
    try {
      const id = item && item.component && item.component.id;
      return typeof id === "string" && id.indexOf("ad-display") !== -1;
    } catch (e) { return false; }
  }
  function clean(list) {
    if (!Array.isArray(list)) return 0;
    let removed = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i];
      if (isAd(item)) { list.splice(i, 1); removed++; continue; }
      if (item && Array.isArray(item.children)) removed += clean(item.children);
    }
    return removed;
  }
  let output;
  try {
    if ($response.status !== undefined && Number($response.status) !== 200) throw new Error("non-success");
    let body = $response.body;
    if (ArrayBuffer.isView(body)) body = new TextDecoder().decode(body);
    else if (body instanceof ArrayBuffer) body = new TextDecoder().decode(new Uint8Array(body));
    if (typeof body !== "string" || !body) throw new Error("unsupported body");
    if (body.indexOf("ad-display") === -1) return $done({}); // 无广告标记不解析整包
    const obj = JSON.parse(body);
    const removed = clean(obj && obj.body);
    if (removed) {
      output = JSON.stringify(obj);
      console.log(`Spotify Search: removed ${removed} ad section(s)`);
    }
  } catch (e) {
    console.log("Spotify Search: unrecognized response, passed through");
  }
  if (!output) return $done({});
  $done({ body: output });
})();
