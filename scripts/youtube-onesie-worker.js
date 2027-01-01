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
  return buf.subarray(pos, pos + Number(len));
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
  return concat(fields.filter(f => !nos.includes(f.no)).map(f => buf.subarray(f.start, f.end)));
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
    return buf.subarray(f.start, f.end);
  });
  return changed ? concat(parts) : buf;
}

// Player 响应：删 7 adPlacements、68 adSlots、9.18 playbackTracking.pageadViewthroughconversion
let adFieldsDeleted = 0; let lastPlainSize = 0; let lastInnerType = -1;
function cleanPlayer(buf) {
  const before = parseFields(buf).filter(f => f.no === 7 || f.no === 68).length;
  adFieldsDeleted += before;
  let out = stripFields(buf, [7, 68]);
  out = mapSubField(out, 9, t => stripFields(t, [18]));
  return out;
}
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


// Beta16：砍掉 watch 推荐删卡递归。Beta13/14 真机两次 exceededResources（CPU 约2秒被杀）
// 致清晰度空白、起播重试。只删 player 广告字段 7/68，推荐赞助商卡先放行保清晰度与速度。
let sponsoredDeleted = 0;
function cleanWatchContent(content) {
  sponsoredDeleted = 0;
  return mapSubField(content, 2, cleanPlayer);
}
function cleanBodyScoped(buf) {
  let out = cleanPlayer(buf);
  try { out = mapSubField(out, 1, cleanWatchContent); } catch (e) { /* 不是 watch 结构就跳过 */ }
  return out;
}


// Beta18：放宽大子字段递归上限（Beta17 首次播放 plain 大子字段超 512KB 被跳过致片头漏删，日志 passthrough unchanged 实锤；密钥已缓存非回退）。
// Beta17：有界深清理。旧版只删固定路径 contents->player 的 7/68，片头广告在别的嵌套层漏删。
// 新版迭代式 protobuf 深走：只在含 videoDetails(11)/playbackTracking(9) 的 player 形消息里删 7/68；
// 推荐列表条目含强标记且体积小才整条删。节点数/深度/单字段体积/时间四重预算，防 CPU 爆。
const MARKERS = ["\u8d5e\u52a9\u5546\u5e7f\u544a", "Sponsored", "yt-ads-web-view-id"].map(m => enc.encode(m));
function containsMarker(buf) {
  for (const m of MARKERS) {
    const first = m[0];
    for (let i = buf.indexOf(first); i !== -1 && i + m.length <= buf.length; i = buf.indexOf(first, i + 1)) {
      let ok = true;
      for (let j = 1; j < m.length; j++) if (buf[i + j] !== m[j]) { ok = false; break; }
      if (ok) return true;
    }
  }
  return false;
}
let deepNodes = 0, deepDeadline = 0;
function cleanDeep(buf, depth) {
  if (depth > 8 || buf.length < 4) return buf;
  if ((++deepNodes & 1023) === 0 && (deepNodes > 60000 || Date.now() > deepDeadline)) throw new Error("deep budget");
  let fields;
  try { fields = parseFields(buf); } catch (e) { return buf; }
  if (!fields.length || fields.some(f => f.no > 10000)) return buf;
  const has = n => fields.some(f => f.no === n && f.wire === 2);
  const isPlayer = (has(11) && (has(9) || has(3) || has(7) || has(68))) || (has(9) && has(68));
  let changed = false;
  const parts = [];
  for (const f of fields) {
    if (isPlayer && (f.no === 7 || f.no === 68)) { adFieldsDeleted++; changed = true; continue; }
    if (isPlayer && f.no === 9 && f.wire === 2) {
      const sub = fieldBytes(buf, f);
      const out = stripFields(sub, [18]);
      if (out !== sub) { changed = true; parts.push(encodeBytesField(9, out)); continue; }
    }
    if (f.wire === 2) {
      const sub = fieldBytes(buf, f);
      if (depth >= 2 && sub.length > 16 && sub.length < 262144 && containsMarker(sub)) {
        sponsoredDeleted++; changed = true; continue;
      }
      if (sub.length >= 4 && sub.length <= 4194304) {
        const out = cleanDeep(sub, depth + 1);
        if (out !== sub) { changed = true; parts.push(encodeBytesField(f.no, out)); continue; }
      }
    }
    parts.push(buf.subarray(f.start, f.end));
  }
  return changed ? concat(parts) : buf;
}
function cleanDeepRoot(buf) {
  deepNodes = 0; deepDeadline = Date.now() + 90;
  try { return cleanDeep(buf, 0); } catch (e) { return cleanBodyScoped(buf); }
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
    parts.push({ type, data: buf.subarray(pos, pos + size), raw: buf.subarray(start, pos + size) });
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
  if (compressionType === 2) {
    // Beta16：先试运行时原生 brotli，支持就直接解，不支持才抛错透传并在 diag 标明
    try {
      const ds = new DecompressionStream("br");
      const buf = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
      return { plain: new Uint8Array(buf), wasGzip: false };
    } catch (e) { throw new Error("brotli unsupported"); }
  }
  const isGzip = data.length > 2 && data[0] === 0x1f && data[1] === 0x8b;
  if (compressionType === 1 || isGzip) return { plain: await gunzip(data), wasGzip: true };
  return { plain: data, wasGzip: false };
}
// 重新打包：与原压缩方式一致，返回 {payload, comp}，comp 写回 header 必须与实际一致
async function repack(cleaned, wasGzip) {
  // Beta16：大明文强制 gzip 回包，响应体积和下载耗时大降；小包保持原样省 CPU
  if (!wasGzip && cleaned.length <= 262144) return { payload: cleaned, comp: 0 };
  return { payload: await gzip(cleaned), comp: 1 };
}

// Beta19：14:04/14:05 两次 initplayback 日志实锤 passthrough unchanged、plain 仅约40KB、
// 内层类型25 那块无广告字段；同响应还有多组 onesie 块被旧版因内层类型非0/25 静默跳过，
// 片头广告在被跳过的块里。改：所有内层类型都试两种信封结构，以 HMAC 校验确认信封对不对，
// 校验过才解密清理，清理有变化才重加密替换，无变化原样透传，不阻断播放。
async function macOk(hmacKey, cipher, iv, mac) {
  if (!mac || mac.length !== 32) return false;
  const calc = await hmacSha256(hmacKey, [cipher, iv]);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= calc[i] ^ mac[i];
  return diff === 0;
}
async function cleanPlain(plain) {
  adFieldsDeleted = 0; sponsoredDeleted = 0;
  let cleaned = mapSubField(plain, 4, cleanDeepRoot);
  if (cleaned === plain) { try { cleaned = cleanDeepRoot(plain); } catch (e) {} }
  return { cleaned, ad: adFieldsDeleted, sp: sponsoredDeleted };
}
// 信封B：data 是 EncryptedInnertubeResponsePart {encryptedContent1, hmac2, iv3, compressionType4}
async function tryEnvelopeB(headerData, data, aesKey, hmacKey) {
  let envFields;
  try { envFields = parseFields(data); } catch (e) { return null; }
  const encF = envFields.find(f => f.no === 1 && f.wire === 2);
  const macF = envFields.find(f => f.no === 2 && f.wire === 2);
  const ivF = envFields.find(f => f.no === 3 && f.wire === 2);
  const compF = envFields.find(f => f.no === 4 && f.wire === 0);
  if (!encF || !macF || !ivF) return null;
  const cipher = fieldBytes(data, encF), iv = fieldBytes(data, ivF);
  if (iv.length !== 16 || !(await macOk(hmacKey, cipher, iv, fieldBytes(data, macF)))) return null;
  const comp = compF ? Number(compF.varint) : 0;
  const decrypted = await aesCtr(aesKey, iv, cipher);
  const { plain, wasGzip } = await decompress(decrypted, comp);
  const { cleaned, ad, sp } = await cleanPlain(plain);
  if (cleaned === plain) return { unchanged: true, comp, plainSize: plain.length, ad, sp };
  const { payload, comp: outComp } = await repack(cleaned, wasGzip);
  const newIv = crypto.getRandomValues(new Uint8Array(16));
  const newCipher = await aesCtr(aesKey, newIv, payload);
  const mac = await hmacSha256(hmacKey, [newCipher, newIv]);
  const newData = concat([
    encodeBytesField(1, newCipher),
    encodeBytesField(2, mac),
    encodeBytesField(3, newIv),
    concat([writeVarint((4 << 3) | 0), writeVarint(outComp)]),
  ]);
  return { headerData, data: newData, comp, plainSize: plain.length, ad, sp };
}
// 信封A：header field4 cryptoParams {hmac4, iv5, compressionType6}，data 是密文
async function tryEnvelopeA(headerData, data, aesKey, hmacKey) {
  let headerFields;
  try { headerFields = parseFields(headerData); } catch (e) { return null; }
  const cryptoF = headerFields.find(f => f.no === 4 && f.wire === 2);
  if (!cryptoF) return null;
  const cryptoBuf = fieldBytes(headerData, cryptoF);
  let cryptoFields;
  try { cryptoFields = parseFields(cryptoBuf); } catch (e) { return null; }
  const macF = cryptoFields.find(f => f.no === 4 && f.wire === 2);
  const ivF = cryptoFields.find(f => f.no === 5 && f.wire === 2);
  const compF = cryptoFields.find(f => f.no === 6 && f.wire === 0);
  if (!macF || !ivF) return null;
  const iv = fieldBytes(cryptoBuf, ivF);
  if (iv.length !== 16 || !(await macOk(hmacKey, data, iv, fieldBytes(cryptoBuf, macF)))) return null;
  const comp = compF ? Number(compF.varint) : 0;
  const decrypted = await aesCtr(aesKey, iv, data);
  const { plain, wasGzip } = await decompress(decrypted, comp);
  const { cleaned, ad, sp } = await cleanPlain(plain);
  if (cleaned === plain) return { unchanged: true, comp, plainSize: plain.length, ad, sp };
  const { payload, comp: outComp } = await repack(cleaned, wasGzip);
  const newIv = crypto.getRandomValues(new Uint8Array(16));
  const cipher = await aesCtr(aesKey, newIv, payload);
  const mac = await hmacSha256(hmacKey, [cipher, newIv]);
  const newCrypto = concat([
    encodeBytesField(4, mac),
    encodeBytesField(5, newIv),
    concat([writeVarint((6 << 3) | 0), writeVarint(outComp)]),
  ]);
  const newHeader = mapSubField(headerData, 4, () => newCrypto);
  return { headerData: newHeader === headerData ? headerData : newHeader, data: cipher, comp, plainSize: plain.length, ad, sp };
}
async function processOnesie(headerData, data, clientKey) {
  const aesKey = clientKey.slice(0, 16), hmacKey = clientKey.slice(16, 32);
  let type = -1;
  try {
    const typeF = parseFields(headerData).find(f => f.no === 1);
    type = typeF ? Number(typeF.varint) : 0;
  } catch (e) {}
  lastInnerType = type;
  const order = type === 0 ? [tryEnvelopeA, tryEnvelopeB] : [tryEnvelopeB, tryEnvelopeA];
  for (const fn of order) {
    const r = await fn(headerData, data, aesKey, hmacKey);
    if (r) { r.innerType = type; return r; }
  }
  return { nomatch: true, innerType: type };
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
      const diag = []; adFieldsDeleted = 0; sponsoredDeleted = 0; diag.push("parts" + parts.map(p => p.type).join("-"));
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (part.type === 10 && i + 1 < parts.length && parts[i + 1].type === 11) {
          try {
            const r = await processOnesie(part.data, parts[i + 1].data, clientKey);
            if (r && r.nomatch) diag.push(`i${r.innerType}:nomatch`);
            else if (r && r.unchanged) diag.push(`i${r.innerType}c${r.comp}:unchanged,plain${r.plainSize},ad${r.ad},sp${r.sp}`);
            else if (r) {
              diag.push(`i${r.innerType}c${r.comp}:cleaned,plain${r.plainSize},ad${r.ad},sp${r.sp}`);
              outParts.push(encodeUmpPart(10, r.headerData));
              outParts.push(encodeUmpPart(11, r.data));
              changed = true;
              i++;
              continue;
            }
          } catch (e) { diag.push(`err:${String(e && e.message || e).slice(0, 40)}`); }
        }
        outParts.push(part.raw);
      }
      respHeaders.set("x-yt-cleaned", changed ? "1" : "0");
      respHeaders.set("x-yt-diag", (diag.join(",") + `,up${upstreamMs}ms,proc${Date.now() - t0 - upstreamMs}ms,in${respBuf.length}`).slice(0, 400));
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
