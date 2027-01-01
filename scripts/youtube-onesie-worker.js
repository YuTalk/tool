// YouTube onesie 去广告 Worker（老大自有 Cloudflare，照 Maasea/可莉协议自实现）
// 手机脚本把带 &ack 的 initplayback 重定向到这里：?ck=<base64 clientKey>&target=<原URL>&t=<令牌>
// Worker 转发到 googlevideo，解密 UMP 里的 onesie player 响应，删广告字段，重新加密回手机。
// 任何一步失败原样透传上游响应，不阻断播放。不记录请求体和密钥。

const enc = new TextEncoder();

function b64decode(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- protobuf 通用解析 ----------
function readVarint(buf, pos) {
  let result = 0n, shift = 0n;
  while (pos < buf.length) {
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) break;
    shift += 7n;
  }
  return [result, pos];
}
function writeVarint(n) {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return new Uint8Array(out);
}
// 返回字段列表 {no, wire, start, end, valueStart, valueEnd, varint}
function parseFields(buf) {
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    const start = pos;
    let tag;
    [tag, pos] = readVarint(buf, pos);
    const no = Number(tag >> 3n), wire = Number(tag & 7n);
    const valueStart = pos;
    let varint = null;
    if (wire === 0) { [varint, pos] = readVarint(buf, pos); }
    else if (wire === 2) { let len; [len, pos] = readVarint(buf, pos); pos += Number(len); }
    else if (wire === 5) pos += 4;
    else if (wire === 1) pos += 8;
    else throw new Error("bad wire " + wire);
    if (pos > buf.length) throw new Error("overflow");
    fields.push({ no, wire, start, end: pos, valueStart, varint });
  }
  return fields;
}
function fieldBytes(buf, f) {
  let len, pos;
  [len, pos] = readVarint(buf, f.valueStart);
  return buf.slice(pos, pos + Number(len));
}
function concat(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
function encodeBytesField(no, bytes) {
  return concat([writeVarint((no << 3) | 2), writeVarint(bytes.length), bytes]);
}
// 删指定字段号，返回新 buf（无变化返回原 buf）
function stripFields(buf, nos) {
  const fields = parseFields(buf);
  if (!fields.some(f => nos.includes(f.no))) return buf;
  return concat(fields.filter(f => !nos.includes(f.no)).map(f => buf.slice(f.start, f.end)));
}
// 对指定字段号的子消息做 transform，重新编码
function mapSubField(buf, no, fn) {
  const fields = parseFields(buf);
  let changed = false;
  const parts = fields.map(f => {
    if (f.no === no && f.wire === 2) {
      const sub = fieldBytes(buf, f);
      const out = fn(sub);
      if (out !== sub) { changed = true; return encodeBytesField(no, out); }
    }
    return buf.slice(f.start, f.end);
  });
  return changed ? concat(parts) : buf;
}

// Player 响应：删 7 adPlacements、68 adSlots
function cleanPlayer(buf) { return stripFields(buf, [7, 68]); }
// get_watch Watch：contents(1) -> player(2)
function cleanWatch(buf) {
  return mapSubField(buf, 1, content => mapSubField(content, 2, cleanPlayer));
}
function cleanBody(buf) {
  // 先按 player 删；再按 watch 删。两者字段不冲突时无变化。
  let out = cleanPlayer(buf);
  try { out = cleanWatch(out); } catch (e) { /* 不是 watch 结构就跳过 */ }
  return out;
}


// ---------- 赞助商推荐卡整条删除（Beta14） ----------
// Beta13 对整个明文递归删卡，player 子树也在范围内：热门视频 player 里带 pagead
// 跟踪字段，深度>=4 的中小容器会被整条删，清晰度格式信息可能被误删（顶部空白）。
// Beta14 只在 watch 的非 player 内容（next 推荐容器）里删卡，player 整段保护，
// 只删它自己的广告字段 7/68。标记扫描用原生 latin1 解码，不再逐字节拼字符串。
// 只用强标记做入口门控：pagead 在 player 跟踪字段里到处都是，拿它当门控会全量递归爆 CPU
// （Beta13 真机 13:01 Worker 两次 exceededResources、CPU 约 2 秒被杀，App 回退致清晰度空白）
const AD_MARKERS = ["yt-ads-web-view-id", "Sponsored", "赞助商广告"];
const latin1Decoder = new TextDecoder("iso-8859-1");
let adMarkerStrs = null;
function hasAdMarker(buf) {
  if (!adMarkerStrs) adMarkerStrs = AD_MARKERS.map(m => latin1Decoder.decode(enc.encode(m)));
  const s = latin1Decoder.decode(buf);
  return adMarkerStrs.some(m => s.includes(m));
}
let sponsoredDeleted = 0;
let pruneDeadline = 0;
let pruneNodes = 0;
function payloadRange(buf, f) {
  let len, pos;
  [len, pos] = readVarint(buf, f.valueStart);
  return [pos, pos + Number(len)];
}
// str 是 buf 的 latin1 解码，子串切片与子消息一一对应，避免每层全量重扫和拷贝
function pruneSponsored(buf, depth, str) {
  if (depth > 16) return buf;
  // 硬预算：超了原样返回，宁可留一张广告卡也不能拖死起播和清晰度
  if ((++pruneNodes & 63) === 0 && Date.now() > pruneDeadline) throw new Error("prune budget");
  if (str === undefined) {
    if (!adMarkerStrs) adMarkerStrs = AD_MARKERS.map(m => latin1Decoder.decode(enc.encode(m)));
    str = latin1Decoder.decode(buf);
  }
  if (!adMarkerStrs.some(m => str.includes(m))) return buf;
  let fields;
  try { fields = parseFields(buf); } catch (e) { return buf; }
  const counts = {};
  let listLike = false;
  for (const f of fields) {
    if (f.wire === 2) {
      const [a, b] = payloadRange(buf, f);
      if (b - a > 100) {
        counts[f.no] = (counts[f.no] || 0) + 1;
        if (counts[f.no] >= 3) listLike = true;
      }
    }
  }
  if (!listLike && depth >= 1 && buf.length <= 49152) { sponsoredDeleted++; return null; }
  let changed = false;
  const parts = [];
  for (const f of fields) {
    if (f.wire !== 2) { parts.push(buf.slice(f.start, f.end)); continue; }
    const [a, b] = payloadRange(buf, f);
    const subStr = str.slice(a, b);
    if (!adMarkerStrs.some(m => subStr.includes(m))) { parts.push(buf.slice(f.start, f.end)); continue; }
    const inner = pruneSponsored(buf.subarray(a, b), depth + 1, subStr);
    if (inner === null) { changed = true; continue; }
    if (inner.length !== b - a) { parts.push(encodeBytesField(f.no, inner)); changed = true; continue; }
    parts.push(buf.slice(f.start, f.end));
  }
  return changed ? concat(parts) : buf;
}
// watch content: player(2) 只删广告字段、其余内容（next 推荐等）才删赞助商卡
function cleanWatchContent(content) {
  sponsoredDeleted = 0;
  pruneNodes = 0;
  pruneDeadline = Date.now() + 50;
  const fields = parseFields(content);
  let changed = false;
  const parts = fields.map(f => {
    if (f.wire !== 2) return content.slice(f.start, f.end);
    const sub = fieldBytes(content, f);
    let out;
    if (f.no === 2) out = cleanPlayer(sub);
    else { try { out = pruneSponsored(sub, 0); } catch (e) { out = sub; } }
    if (out === null) { changed = true; return new Uint8Array(0); }
    if (out !== sub) { changed = true; return encodeBytesField(f.no, out); }
    return content.slice(f.start, f.end);
  });
  return changed ? concat(parts) : content;
}
// type0 body: 直接 player 只删 7/68；watch 结构 contents(1) 走 cleanWatchContent
function cleanBodyScoped(buf) {
  let out = cleanPlayer(buf);
  try { out = mapSubField(out, 1, cleanWatchContent); } catch (e) { /* 不是 watch 结构就跳过 */ }
  return out;
}

// ---------- UMP ----------
function umpVarintSize(b) { let n = 0; while (n < 4 && (b & (0x80 >> n))) n++; return n + 1; }
function readUmpVarint(buf, pos) {
  const size = umpVarintSize(buf[pos]);
  if (size === 5) {
    const v = buf[pos+1] | (buf[pos+2] << 8) | (buf[pos+3] << 16) | (buf[pos+4] << 24);
    return [v >>> 0, pos + 5];
  }
  let shift = 8 - size;
  let result = buf[pos] & ((1 << shift) - 1);
  for (let i = 1; i < size; i++) { result |= buf[pos + i] << shift; shift += 8; }
  return [result >>> 0, pos + size];
}
function writeUmpVarint(v) {
  if (v < 128) return new Uint8Array([v]);
  if (v < 16384) return new Uint8Array([0x80 | (v & 0x3f), (v >> 6) & 0xff]);
  if (v < 2097152) return new Uint8Array([0xc0 | (v & 0x1f), (v >> 5) & 0xff, (v >> 13) & 0xff]);
  if (v < 268435456) return new Uint8Array([0xe0 | (v & 0x0f), (v >> 4) & 0xff, (v >> 12) & 0xff, (v >> 20) & 0xff]);
  return new Uint8Array([0xf0, v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
}
function parseUmp(buf) {
  const parts = [];
  let pos = 0;
  while (pos < buf.length) {
    const start = pos;
    let type, size;
    [type, pos] = readUmpVarint(buf, pos);
    [size, pos] = readUmpVarint(buf, pos);
    if (pos + size > buf.length) throw new Error("ump overflow");
    parts.push({ type, data: buf.slice(pos, pos + size), raw: buf.slice(start, pos + size) });
    pos += size;
  }
  return parts;
}
function encodeUmpPart(type, data) {
  return concat([writeUmpVarint(type), writeUmpVarint(data.length), data]);
}

// ---------- 加密 ----------
async function aesCtr(keyBytes, iv, data) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-CTR" }, false, ["encrypt", "decrypt"]);
  const out = await crypto.subtle.encrypt({ name: "AES-CTR", counter: iv, length: 128 }, key, data);
  return new Uint8Array(out);
}
async function hmacSha256(keyBytes, parts) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, concat(parts));
  return new Uint8Array(sig);
}
async function gunzip(data) {
  const ds = new DecompressionStream("gzip");
  const buf = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}
async function gzip(data) {
  const cs = new CompressionStream("gzip");
  const buf = await new Response(new Blob([data]).stream().pipeThrough(cs)).arrayBuffer();
  return new Uint8Array(buf);
}
// compressionType: 0=无压缩 1=gzip 2=brotli。Workers 无 brotli 解压，
// 上游请求已强制 accept-encoding: gzip 避免拿到 brotli；仍拿到就抛错透传并在响应头标明。
async function decompress(data, compressionType) {
  if (compressionType === 2) throw new Error("brotli unsupported");
  const isGzip = data.length > 2 && data[0] === 0x1f && data[1] === 0x8b;
  if (compressionType === 1 || isGzip) return { plain: await gunzip(data), wasGzip: true };
  return { plain: data, wasGzip: false };
}
// 重新打包：与原压缩方式一致，返回 {payload, comp}，comp 写回 header 必须与实际一致
async function repack(cleaned, wasGzip) {
  if (!wasGzip) return { payload: cleaned, comp: 0 };
  return { payload: await gzip(cleaned), comp: 1 };
}

// 处理一个 onesie 数据块：解密 -> 清理 -> 重新加密，返回 {headerData, data} 或 null 表示不改
async function processOnesie(headerData, data, clientKey) {
  const aesKey = clientKey.slice(0, 16), hmacKey = clientKey.slice(16, 32);
  const headerFields = parseFields(headerData);
  const typeF = headerFields.find(f => f.no === 1);
  const type = typeF ? Number(typeF.varint) : 0;
  if (type !== 0 && type !== 25) return null;

  if (type === 0) {
    const cryptoF = headerFields.find(f => f.no === 4);
    if (!cryptoF) return null;
    const cryptoFields = parseFields(fieldBytes(headerData, cryptoF));
    const ivF = cryptoFields.find(f => f.no === 5);
    const compF = cryptoFields.find(f => f.no === 6);
    if (!ivF) return null;
    const iv = fieldBytes(fieldBytes(headerData, cryptoF), ivF);
    const comp = compF ? Number(compF.varint) : 0;
    let decrypted = await aesCtr(aesKey, iv, data);
    const { plain, wasGzip } = await decompress(decrypted, comp);
    // OnesieInnertubeResponse: body = field 4
    const cleaned = mapSubField(plain, 4, cleanBodyScoped);
    if (cleaned === plain) return { unchanged: true, comp };
    const { payload, comp: outComp } = await repack(cleaned, wasGzip);
    const newIv = crypto.getRandomValues(new Uint8Array(16));
    const cipher = await aesCtr(aesKey, newIv, payload);
    const mac = await hmacSha256(hmacKey, [cipher, newIv]);
    // 重写 header 的 cryptoParams: hmac=4, iv=5, compressionType=6 与实际打包一致
    const newCrypto = concat([
      encodeBytesField(4, mac),
      encodeBytesField(5, newIv),
      concat([writeVarint((6 << 3) | 0), writeVarint(outComp)]),
    ]);
    const newHeader = mapSubField(headerData, 4, () => newCrypto);
    return { headerData: newHeader === headerData ? headerData : newHeader, data: cipher, comp };
  }

  // type 25: data 是 EncryptedInnertubeResponsePart {encryptedContent1, hmac2, iv3, compressionType4}
  const envFields = parseFields(data);
  const encF = envFields.find(f => f.no === 1);
  const ivF = envFields.find(f => f.no === 3);
  const compF = envFields.find(f => f.no === 4);
  if (!encF || !ivF) return null;
  const comp = compF ? Number(compF.varint) : 0;
  let decrypted = await aesCtr(aesKey, fieldBytes(data, ivF), fieldBytes(data, encF));
  const { plain, wasGzip } = await decompress(decrypted, comp);
  // 明文是 Onesie Watch: contents(4) -> player(2)
  const cleaned = mapSubField(plain, 4, cleanWatchContent);
  if (cleaned === plain) return { unchanged: true, comp };
  const { payload, comp: outComp } = await repack(cleaned, wasGzip);
  const newIv = crypto.getRandomValues(new Uint8Array(16));
  const cipher = await aesCtr(aesKey, newIv, payload);
  const mac = await hmacSha256(hmacKey, [cipher, newIv]);
  const newData = concat([
    encodeBytesField(1, cipher),
    encodeBytesField(2, mac),
    encodeBytesField(3, newIv),
    concat([writeVarint((4 << 3) | 0), writeVarint(outComp)]),
  ]);
  return { headerData, data: newData, comp };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    const token = url.searchParams.get("t");
    if (!env.TOKEN || token !== env.TOKEN) return new Response("forbidden", { status: 403 });
    const target = url.searchParams.get("target");
    const ck = url.searchParams.get("ck");
    if (!target || !ck) return new Response("bad request", { status: 400 });
    let targetUrl;
    try { targetUrl = new URL(target); } catch (e) { return new Response("bad target", { status: 400 }); }
    if (!/(^|\.)googlevideo\.com$/.test(targetUrl.hostname) || !targetUrl.pathname.endsWith("/initplayback")) {
      return new Response("bad target", { status: 400 });
    }
    const body = await request.arrayBuffer();
    const headers = new Headers();
    for (const [k, v] of request.headers) {
      const lk = k.toLowerCase();
      if (["host", "cf-connecting-ip", "cf-ipcountry", "cf-ray", "cf-visitor", "x-forwarded-for", "x-real-ip"].includes(lk)) continue;
      headers.set(k, v);
    }
    headers.set("accept-encoding", "gzip");
    const t0 = Date.now();
    const upstream = await fetch(targetUrl.toString(), { method: "POST", headers, body });
    const upstreamMs = Date.now() - t0;
    const respBuf = new Uint8Array(await upstream.arrayBuffer());
    const respHeaders = new Headers(upstream.headers);
    respHeaders.delete("content-length");
    respHeaders.delete("content-encoding");
    try {
      const clientKey = b64decode(ck);
      if (clientKey.length !== 32) throw new Error("bad ck");
      const parts = parseUmp(respBuf);
      const outParts = [];
      let changed = false;
      const diag = [];
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (part.type === 10 && i + 1 < parts.length && parts[i + 1].type === 11) {
          try {
            const r = await processOnesie(part.data, parts[i + 1].data, clientKey);
            if (r && r.unchanged) diag.push(`t${part.type}c${r.comp}:unchanged`);
            else if (r) {
              diag.push(`t${part.type}c${r.comp}:cleaned,del${sponsoredDeleted}`);
              // header 需要替换 cryptoParams 时 r.headerData 已是新 header（mapSubField 结果）
              outParts.push(encodeUmpPart(10, r.headerData));
              outParts.push(encodeUmpPart(11, r.data));
              changed = true;
              i++;
              continue;
            }
          } catch (e) { diag.push(`err:${String(e && e.message || e).slice(0, 40)}`); /* 单块失败透传该块 */ }
        }
        outParts.push(part.raw);
      }
      respHeaders.set("x-yt-cleaned", changed ? "1" : "0");
      respHeaders.set("x-yt-diag", (diag.join(",") + `,up${upstreamMs}ms,proc${Date.now() - t0 - upstreamMs}ms,in${respBuf.length}`).slice(0, 200));
      console.log("yt-onesie", changed ? "cleaned" : "passthrough", diag.join(","));
      if (changed) {
        return new Response(concat(outParts), { status: upstream.status, headers: respHeaders });
      }
    } catch (e) {
      respHeaders.set("x-yt-cleaned", "0");
      respHeaders.set("x-yt-diag", `fatal:${String(e && e.message || e).slice(0, 60)}`);
      console.log("yt-onesie passthrough fatal", String(e && e.message || e));
    }
    return new Response(respBuf, { status: upstream.status, headers: respHeaders });
  },
};
