// 最后修改：2026-12-09（ESM 版；业务逻辑与 v30 原版一致，只翻运行环境）
/*
Spotify 元数据 has_lyrics 翻转（配合“Spotify歌词翻译”模块使用）

为什么需要它：
- 没官方歌词的歌，Spotify App 在元数据阶段就认定“这首歌没歌词”，根本不发 color-lyrics 请求，
  歌词翻译/补词脚本（spotify-lyric-external.js）等不到请求，补词触发不了。
- 这个脚本拦住元数据响应，把里面“有没有歌词”的标记翻成真，App 以为有歌词，就会去请求
  color-lyrics，补词脚本就能接上（200 翻译、404 从网易云补词）。

标记位置（已查实）：
- spotify.metadata.Track 里的 has_lyrics，字段号 18，bool 类型，wire type 0。
- 翻转方法：删掉 Track 里已有的 field 18（wire 0），在末尾追加 scalar(18, 1)，即三字节 90 01 01。

拦截的两个接口：
- POST /extended-metadata/v0/extended-metadata：响应是 BatchedExtensionResponse，嵌套路径
  field 2（EntityExtensionDataArray）→ extension_kind == 10（TRACK_V4）的条目
  → field 3（EntityExtensionData）→ entity_uri 是 spotify:track:... 的条目
  → field 3（google.protobuf.Any）→ field 2（value，序列化后的 Track）→ 改 field 18。
- GET /metadata/4/track/<32 位十六进制 gid>：响应顶层直接就是 Track，不用剥洋葱。

校验（对不上就原样放行，绝不硬改）：
- Track 的 field 1（gid，16 字节）转 base62 后，应等于 entity_uri 里的曲目 id；
  经典接口则校验 gid 的 hex 是否等于 URL 里的 32 位 gid。
- Any 的 type_url 如果写了、且不是 spotify.metadata.Track，也跳过。

与 Reukix 的区别：
- Reukix（js/Spotify-lyrics.js）只在外部歌词已缓存时才翻转（先有鸡还是先有蛋）；
  这个脚本无条件翻转所有曲目——翻完后 App 会请求 color-lyrics，补词脚本会处理；
  确实没有歌词的歌只是多一次 404 请求，可以接受。
- 字段遍历器 fields() / mapMessage() / scalar() / blob() / base62() 借鉴自 Reukix 同文件，
  未改动的字段用原始字节拼回，避免重编码丢未知字段。

匹配不上、校验失败、解析出错时一律原样放行，不影响正常播放。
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
  const diag = { arrays: 0, kind10: 0, entries: 0, tracks: 0, flipped: 0, gidMismatch: 0, alreadyOne: 0, noGid: 0, connectFlipped: 0, connectTracks: 0 };
  function diagNotify() {
    if (!DEBUG) return;
    const title = "Spotify 元数据翻转";
    let body;
    if (/\/connect-state\/v1\/devices\//.test(url)) {
      body = diag.connectFlipped > 0 ? `播放状态已翻转 ${diag.connectFlipped} 首` : `播放状态无曲目（曲目 ${diag.connectTracks}）`;
    } else if (diag.flipped > 0) body = `已翻转 ${diag.flipped} 首`;
    else if (diag.tracks > 0) body = `找到 ${diag.tracks} 首，未翻转（gid不符 ${diag.gidMismatch}，已有 ${diag.alreadyOne}，无gid ${diag.noGid}）`;
    else body = `无曲目数据（数组 ${diag.arrays}，kind10 ${diag.kind10}，条目 ${diag.entries}）`;
    try {
      ctx.notify({ title, subtitle: "", body });
    } catch (e) {}
    console.log(`${title}：${body}`);
  }

    // ---- protobuf 字段遍历器（借鉴 Reukix js/Spotify-lyrics.js）----

  // 把响应体统一转成 Uint8Array（Egern/Surge/Loon 是 Uint8Array，QX 用 bodyBytes）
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

  // varint 编码（字段号、长度、varint 值都用它）
  function integer(value) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("invalid integer");
    const out = [];
    do { const b = value % 128; value = Math.floor(value / 128); out.push(b | (value ? 128 : 0)); } while (value);
    return new Uint8Array(out);
  }

  // 长度分隔字段（wire 2）：tag + 长度 + 内容
  const blob = (n, value) => join([integer(n * 8 + 2), integer(value.length), value]);

  const string = (n, value) => blob(n, utf8(value));

  // varint 字段（wire 0）：tag + 值
  const scalar = (n, value) => join([integer(n * 8), integer(value)]);

  // 把一段 protobuf 字节解析成字段列表，每项带原始字节 raw（拼回去时用）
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

  const one = (list, n, wire = 2) => list.find(f => f.number === n && f.wire === wire);

  const str = (list, n) => { const f = one(list, n); return f ? text(f.payload) : ""; };

  // 重建一段消息：visit 返回新内容就替换该字段（按 wire 2 重包），返回 undefined 就保留原始字节
  function mapMessage(input, visit) {
    return join(fields(input).map(f => {
      const value = visit(f);
      return value === undefined ? f.raw : blob(f.number, value);
    }));
  }

  // 16 字节 gid 转 22 位 base62 曲目 id
  function base62(gid) {
    const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ", digits = Array.from(gid);
    let output = "";
    while (digits.some(Boolean)) {
      let carry = 0;
      for (let i = 0; i < digits.length; i++) {
        const n = carry * 256 + digits[i]; digits[i] = Math.floor(n / 62); carry = n % 62;
      }
      output = alphabet[carry] + output;
    }
    return output.padStart(22, "0");
  }

  // ---- 核心：翻转 Track 里的 has_lyrics（field 18）----

  function flipTrack(track, expectedId) {
    const list = fields(track);
    const gid = one(list, 1)?.payload;
    if (gid?.length !== 16) { diag.noGid++; return track; } // field 1 不是 16 字节 gid：不是 Track，原样返回
    if (expectedId && base62(gid) !== expectedId) { diag.gidMismatch++; return track; } // gid 对不上 entity_uri 里的曲目 id，原样返回
    if (one(list, 18, 0)?.value === 1) { diag.alreadyOne++; return track; } // field 18 已经是 1，不用再翻
    diag.flipped++;
    // 无条件翻转：删掉已有的 field 18（wire 0），末尾追加 scalar(18, 1)，即字节 90 01 01
    return join([...list.filter(f => !(f.number === 18 && f.wire === 0)).map(f => f.raw), scalar(18, 1)]);
  }

  function metadata(input) {
    const classic = /\/metadata\/4\/track\/([a-f0-9]{32})(?:[?#]|$)/i.exec(url);
    if (classic) {
      // 经典接口：响应体本身就是 Track；校验 gid 的 hex 是否等于 URL 里的
      const gid = one(fields(input), 1)?.payload;
      if (gid?.length !== 16 || Array.from(gid, b => b.toString(16).padStart(2, "0")).join("") !== classic[1].toLowerCase()) return input;
      diag.tracks++;
      return flipTrack(input);
    }
    // extended-metadata：BatchedExtensionResponse，逐层剥到 Any 里的 Track
    return mapMessage(input, array => {
      if (array.number !== 2 || array.wire !== 2) return;
      diag.arrays++;
      if (one(fields(array.payload), 2, 0)?.value !== 10) return; // extension_kind == 10（TRACK_V4）才是曲目数据
      diag.kind10++;
      return mapMessage(array.payload, entry => {
        if (entry.number !== 3 || entry.wire !== 2) return;
        diag.entries++;
        const match = /^spotify:track:([A-Za-z0-9]{22})$/.exec(str(fields(entry.payload), 2));
        if (!match) return;
        diag.tracks++;
        return mapMessage(entry.payload, any => {
          if (any.number !== 3 || any.wire !== 2) return;
          // 额外校验：Any 的 type_url 应为 spotify.metadata.Track；写了别的类型就跳过，没写就不拦
          const typeUrl = str(fields(any.payload), 1);
          if (typeUrl && typeUrl.indexOf("spotify.metadata.Track") === -1) return;
          return mapMessage(any.payload, f => f.number === 2 && f.wire === 2 ? flipTrack(f.payload, match[1]) : undefined);
        });
      });
    });
  }

  // ---- 播放状态翻转：connect-state 里当前曲目的 has_lyrics 是字符串标记 ----
  // v9 改成递归翻转：不再假设固定路径（顶层 field 3 → field 7），而是在整棵 protobuf 树里
  // 找 has_lyrics 标记（field 1="has_lyrics" 的子消息）和曲目消息（field 1 是 spotify:track:...）。
  // 找到标记就把 field 2 改成 "true"；找到曲目但它没有标记，就给它补一个 field 3（has_lyrics="true"）。
  // 原因：v8 的固定路径在用户真机上一次都没命中（修改数一直是 0），实际响应结构与 Reukix 假定的
  // field 3 → field 7 对不上；递归找不依赖字段号，结构变了也能翻。
  function playerState(input) {
    let flipped = 0;
    function processMessage(b) {
      let list;
      try { list = fields(b); } catch (e) { return [b, false]; }
      // 先看这条消息本身是不是 has_lyrics 标记
      const f1 = one(list, 1);
      let isFlag = false, flagVal = "";
      if (f1 && f1.wire === 2) {
        try {
          if (text(f1.payload) === "has_lyrics") {
            isFlag = true;
            const f2 = one(list, 2);
            if (f2 && f2.wire === 2) flagVal = text(f2.payload);
          }
        } catch (e) {}
      }
      if (isFlag) {
        if (flagVal === "true") return [b, false];
        flipped++;
        return [join(list.map(f => (f.number === 2 && f.wire === 2) ? string(2, "true") : f.raw)), true];
      }
      // 再看是不是曲目消息
      let isTrack = false;
      if (f1 && f1.wire === 2) {
        try { if (/^spotify:track:[A-Za-z0-9]{22}$/.test(text(f1.payload))) isTrack = true; } catch (e) {}
      }
      // 递归处理所有 wire 2 子消息
      let changed = false;
      const out = list.map(f => {
        if (f.wire !== 2) return f.raw;
        const r = processMessage(f.payload);
        if (r[1]) { changed = true; return blob(f.number, r[0]); }
        return f.raw;
      });
      if (isTrack) {
        diag.connectTracks++;
        const hasFlag = list.some(f => {
          if (f.number !== 3 || f.wire !== 2) return false;
          try {
            const sub = fields(f.payload), s1 = one(sub, 1);
            return s1 && s1.wire === 2 && text(s1.payload) === "has_lyrics";
          } catch (e) { return false; }
        });
        if (!hasFlag) {
          flipped++;
          return [join([...out, blob(3, join([string(1, "has_lyrics"), string(2, "true")]))]), true];
        }
      }
      return changed ? [join(out), true] : [b, false];
    }
    const r = processMessage(input);
    diag.connectFlipped = flipped;
    return r[0];
  }

  // ---- 主流程 ----

  try {
    // 只处理 spclient 域名下的三个接口：元数据（两路）+ 播放状态
    // 注意：connect-state 的 URL 在 devices/ 后面还跟一串设备 ID，不能要求路径后紧跟 ?/# 或结尾，
    // 否则这条会被挡在门外（v8 的 bug：播放状态一次都没跑进去，修改数一直是 0）。
    if (!/^https:\/\/(?:[A-Za-z0-9-]+-)?spclient(?:\.wg)?\.spotify\.com(?::443)?\//.test(url)) return;
    if (!/\/(?:extended-metadata\/v0\/extended-metadata|metadata\/4\/track\/[a-f0-9]{32}|connect-state\/v1\/devices\/)/i.test(url)) return;
    const status = Number(ctx.response.status);
    if (status !== 200) return;
    const input = ctx.response.body == null ? new Uint8Array() : new Uint8Array(await ctx.response.arrayBuffer());
    const output = /\/connect-state\/v1\/devices\//.test(url) ? playerState(input) : metadata(input);
    diagNotify();
    const changed = output && (output.length !== input.length || output.some((b, i) => b !== input[i]));
    if (!changed) return;
    // body 长度变了，删掉会过期的响应头，改回 protobuf 类型
    const headers = { ...(ctx.response.headers || {}) };
    for (const key of Object.keys(headers)) {
      if (["content-length", "content-encoding", "transfer-encoding", "content-type", "etag"].includes(key.toLowerCase())) delete headers[key];
    }
    headers["Content-Type"] = "application/x-protobuf";
    headers["Cache-Control"] = "private, no-store";
    return { status: 200, headers, body: output };
  } catch (e) {
    console.log(`Spotify 元数据翻转失败，原样放行:${e}`);
    return;
  }
}
