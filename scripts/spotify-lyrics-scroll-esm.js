// 最后修改：2026-12-09（ESM 版；业务逻辑与 v30 原版一致，只翻运行环境）
/*
Spotify 歌词卡片注入（配合“Spotify歌词翻译”模块使用）

为什么需要它：
- 光翻 has_lyrics 不够。App 认了这首歌有歌词，但歌曲页面里根本没有“歌词”这一栏可点，
  App 也就不会去请求 color-lyrics，补词脚本等不到请求。
- 这个脚本拦住歌曲滚动页（scrollsita）的响应，在最前面塞一个歌词卡片 section，
  页面上就出现歌词入口，点它（或 App 预取）就会请求 color-lyrics，补词脚本接上（404 从网易云补词）。

卡片结构（照抄 Reukix js/Spotify-lyrics.js 的 scroll）：
- 顶层有且仅有一个 field 1（wrapper），里面是多个 field 1（section）。
- 已有歌词卡片的判断：某个 section 里有 field 5（wire 2），就是歌词卡片，不再重复加。
- 有 field 30 的 section 按 Reukix 的做法去掉。
- 新卡片：blob(1, [blob(5, "spotify:track:<id>"), blob(23, "spotify:section:0JQ5DB6s3cssW5Bo6cGq21")])，
  插到最前面。field 5 是曲目 URI，field 23 是 Spotify 固定的歌词 section ID。

与 Reukix 的区别：
- Reukix 只在外部歌词已缓存时才加卡片（先有鸡还是先有蛋）；这个脚本无条件加——
  点开后补词脚本会去网易云取，网易云也没有就原样放行，App 显示无歌词，和原来一样，不亏。

匹配不上、解析出错时一律原样放行，不影响正常播放。
本脚本不需要任何模块参数。
*/
// ESM 版（2026-12-09，YuTalk/tool 仓库自有版本）：原版是 Surge 写法（$done、$response、$request、
// $argument、$notification），在 Egern 下跑不了，改成 Egern ESM：
//   - 入口为 export default async function(ctx)，只用 ctx.* 接口
//   - $done({}) 原样放行改成直接 return（不返回任何东西）；$done({status, headers, body}) 改成 return { status, headers, body }
//   - 正文改走 await ctx.response.arrayBuffer()（binary_body 模式）；参数 logLevel 改读 ctx.env
//   - 响应头仍沿用仓库内哔哩哔哩 ESM 版的做法：{...ctx.response.headers} 展开复制后删掉过期项
//     （官方文档只定义了 Headers 的 get/set 等方法，没定义展开是否能枚举出全部头，真机验证时留意）

export default async function(ctx) {
  const url = String(ctx.request.url || "");

  // ---- 日志等级：logLevel=DEBUG/ALL 时才弹诊断通知（默认 WARN，不弹）；没填 logLevel 时按旧 debug 开关兼容 ----
  const DEBUG = (() => {
    try {
      // Egern：logLevel 经模块 env 传入（ctx.env.logLevel）；兼容 ctx.env.argument（JSON 或查询串）
      const env = ctx.env || {};
      let params = {};
      if (env.logLevel !== undefined || env.debug !== undefined) {
        params = { logLevel: env.logLevel, debug: env.debug };
      } else if (typeof env.argument === "string" && env.argument) {
        const raw = env.argument.trim();
        try { params = JSON.parse(raw); }
        catch (e) {
          // 查询串写法：按第一个 = 切分，值里的 = 不再被截断
          params = Object.fromEntries(raw.split("&").map(s => { const i = s.indexOf("="); return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)]; }));
        }
      } else {
        return false;
      }
      const lv = String(params.logLevel || "").trim().toUpperCase();
      if (lv === "DEBUG" || lv === "ALL") return true;
      if (lv) return false;
      return String(params.debug || "").trim().toLowerCase() === "true";
    } catch (e) { return false; }
  })();
  function diagNotify(body) {
    if (!DEBUG) return;
    const title = "Spotify 歌词卡片";
    try {
      ctx.notify({ title, subtitle: "", body });
    } catch (e) {}
    console.log(`${title}：${body}`);
  }

  // ---- protobuf 字段遍历器（与 spotify-lyrics-metadata.js 同一套）----

  function bytes(value) {
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (typeof value === "string") return utf8(value);
    throw new Error("unsupported body");
  }

  function utf8(value) {
    const out = [];
    for (const character of String(value)) {
      let c = character.codePointAt(0);
      if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
      if (c < 128) out.push(c);
      else if (c < 2048) out.push(192 | c >> 6, 128 | c & 63);
      else if (c < 65536) out.push(224 | c >> 12, 128 | c >> 6 & 63, 128 | c & 63);
      else out.push(240 | c >> 18, 128 | c >> 12 & 63, 128 | c >> 6 & 63, 128 | c & 63);
    }
    return new Uint8Array(out);
  }

  function text(value) {
    if (value.length > 131072) throw new Error("oversized text");
    return decodeURIComponent(Array.from(value, c => "%" + c.toString(16).padStart(2, "0")).join(""));
  }

  function join(parts) {
    const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }

  function integer(value) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("invalid integer");
    const out = [];
    do { const b = value % 128; value = Math.floor(value / 128); out.push(b | (value ? 128 : 0)); } while (value);
    return new Uint8Array(out);
  }

  const blob = (n, value) => join([integer(n * 8 + 2), integer(value.length), value]);

  const string = (n, value) => blob(n, utf8(value));

  function fields(input) {
    let offset = 0;
    function read(limit) {
      let value = 0;
      for (let i = 0; i < limit; i++) {
        if (offset >= input.length) throw new Error("truncated protobuf");
        const b = input[offset++];
        if (i === 9 && b > 1) throw new Error("scalar overflow");
        value += (b & 127) * 2 ** (7 * i);
        if (b < 128) return value;
      }
      throw new Error("invalid varint");
    }
    const result = [];
    while (offset < input.length) {
      const start = offset, tag = read(5), number = Math.floor(tag / 8), wire = tag % 8;
      if (!number || tag > 0xffffffff) throw new Error("invalid tag");
      let payload, value;
      if (wire === 0) value = read(10);
      else if (wire === 1 || wire === 5) offset += wire === 1 ? 8 : 4;
      else if (wire === 2) {
        const length = read(5);
        if (length > input.length - offset) throw new Error("invalid length");
        payload = input.subarray(offset, offset + length); offset += length;
      } else throw new Error("unsupported protobuf wire");
      if (offset > input.length) throw new Error("truncated field");
      result.push({ number, wire, value, payload, raw: input.subarray(start, offset) });
    }
    return result;
  }

  // ---- 核心：往滚动页最前面塞歌词卡片 ----

  function scroll(input) {
    const top = fields(input), wrapper = top.filter(f => f.number === 1 && f.wire === 2);
    if (wrapper.length !== 1) { diagNotify("无滚动数据"); return input; }
    const kept = [], list = fields(wrapper[0].payload);
    let hasLyrics = false, removed = 0;
    for (const f of list) {
      if (f.number === 1 && f.wire === 2) {
        const section = fields(f.payload);
        if (section.some(s => s.number === 30 && s.wire === 2)) { removed++; continue; }
        if (section.some(s => s.number === 5 && s.wire === 2)) hasLyrics = true;
      }
      kept.push(f.raw);
    }
    const id = /\/scrollsita\/v1\/scroll\/spotify:track:([A-Za-z0-9]{22})(?:[?#]|$)/.exec(url)?.[1];
    if (!id) { diagNotify("取不到曲目 ID"); return input; }
    if (hasLyrics) { diagNotify("已有歌词卡片"); return input; }
    // 无条件加卡片：field 5 曲目 URI + field 23 固定歌词 section ID，插最前面
    kept.unshift(blob(1, join([blob(5, string(1, "spotify:track:" + id)), blob(23, string(1, "spotify:section:0JQ5DB6s3cssW5Bo6cGq21"))])));
    diagNotify(`歌词卡片已注入（去掉 ${removed} 个）`);
    return join(top.map(f => f === wrapper[0] ? blob(1, join(kept)) : f.raw));
  }

  // ---- 主流程 ----

  try {
    // 只处理 spclient 域名下的 scrollsita 滚动页
    if (!/^https:\/\/(?:[A-Za-z0-9-]+-)?spclient(?:\.wg)?\.spotify\.com(?::443)?\/scrollsita\/v1\/scroll\/spotify:track:[A-Za-z0-9]{22}/.test(url)) return;
    const status = Number(ctx.response.status);
    if (status !== 200) return;
    const input = ctx.response.body == null ? new Uint8Array() : new Uint8Array(await ctx.response.arrayBuffer());
    const output = scroll(input);
    const changed = output && (output.length !== input.length || output.some((b, i) => b !== input[i]));
    if (!changed) return;
    const headers = { ...(ctx.response.headers || {}) };
    for (const key of Object.keys(headers)) {
      if (["content-length", "content-encoding", "transfer-encoding", "content-type", "etag"].includes(key.toLowerCase())) delete headers[key];
    }
    headers["Content-Type"] = "application/x-protobuf";
    headers["Cache-Control"] = "private, no-store";
    return { status: 200, headers, body: output };
  } catch (e) {
    console.log(`Spotify 歌词卡片失败，原样放行:${e}`);
    return;
  }
}
