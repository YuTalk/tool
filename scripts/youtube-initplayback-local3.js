// YouTube 本地版 initplayback 响应脚本：在手机本地解密 onesie 清理广告，不经 Worker。
// 密钥读 config 脚本缓存的 YouTubeConfig（与远程版共用）。失败原样透传不阻断播放。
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

// ---------- 加密（本地版：Loon 原生 AES/gzip 同步接口 + 纯 JS SHA256 做 HMAC） ----------
function aesCtr(keyBytes, iv, data) {
  return $crypto.aes.encrypt(data, { mode: "ctr", key: keyBytes, iv: iv }).ciphertext;
}
const SHA_K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
function sha256(msg){
  let h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const l=msg.length, total=((l+9+63)>>6)<<6, buf=new Uint8Array(total);
  buf.set(msg); buf[l]=0x80;
  const dv=new DataView(buf.buffer); dv.setUint32(total-4,(l*8)>>>0); dv.setUint32(total-8,Math.floor(l/0x20000000));
  const w=new Uint32Array(64), rr=(x,n)=>(x>>>n)|(x<<(32-n));
  for(let off=0;off<total;off+=64){
    for(let i=0;i<16;i++) w[i]=dv.getUint32(off+i*4);
    for(let i=16;i<64;i++){const s0=rr(w[i-15],7)^rr(w[i-15],18)^(w[i-15]>>>3),s1=rr(w[i-2],17)^rr(w[i-2],19)^(w[i-2]>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)|0;}
    let[a,b,c,d,e,f,g,hh]=h;
    for(let i=0;i<64;i++){const S1=rr(e,6)^rr(e,11)^rr(e,25),ch=(e&f)^(~e&g),t1=(hh+S1+ch+SHA_K[i]+w[i])|0,S0=rr(a,2)^rr(a,13)^rr(a,22),mj=(a&b)^(a&c)^(b&c),t2=(S0+mj)|0;hh=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;}
    h=[(h[0]+a)|0,(h[1]+b)|0,(h[2]+c)|0,(h[3]+d)|0,(h[4]+e)|0,(h[5]+f)|0,(h[6]+g)|0,(h[7]+hh)|0];
  }
  const out=new Uint8Array(32),od=new DataView(out.buffer);
  h.forEach((v,i)=>od.setUint32(i*4,v>>>0)); return out;
}
function hmacSha256(keyBytes, parts){
  let key=keyBytes.length>64?sha256(keyBytes):keyBytes;
  const ipad=new Uint8Array(64).fill(0x36),opad=new Uint8Array(64).fill(0x5c);
  for(let i=0;i<key.length;i++){ipad[i]^=key[i];opad[i]^=key[i];}
  return sha256(concat([opad,sha256(concat([ipad].concat(parts)))]));
}
function decompress(data, compressionType){
  if(compressionType===2) throw new Error("brotli unsupported");
  const isGzip=data.length>2&&data[0]===0x1f&&data[1]===0x8b;
  if(compressionType===1||isGzip) return {plain:$utils.ungzip(data),wasGzip:true};
  return {plain:data,wasGzip:false};
}
function repack(cleaned, wasGzip){
  if(!wasGzip&&cleaned.length<=262144) return {payload:cleaned,comp:0};
  return {payload:$utils.gzip(cleaned),comp:1};
}
function randomIv(){const iv=new Uint8Array(16);for(let i=0;i<16;i++)iv[i]=(Math.random()*256)|0;return iv;}

// Beta19：14:04/14:05 两次 initplayback 日志实锤 passthrough unchanged、plain 仅约40KB、
// 内层类型25 那块无广告字段；同响应还有多组 onesie 块被旧版因内层类型非0/25 静默跳过，
// 片头广告在被跳过的块里。改：所有内层类型都试两种信封结构，以 HMAC 校验确认信封对不对，
// 校验过才解密清理，清理有变化才重加密替换，无变化原样透传，不阻断播放。
function macOk(hmacKey, cipher, iv, mac) {
  if (!mac || mac.length !== 32) return false;
  const calc = hmacSha256(hmacKey, [cipher, iv]);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= calc[i] ^ mac[i];
  return diff === 0;
}
function cleanPlain(plain) {
  adFieldsDeleted = 0; sponsoredDeleted = 0;
  let cleaned = mapSubField(plain, 4, cleanDeepRoot);
  if (cleaned === plain) { try { cleaned = cleanDeepRoot(plain); } catch (e) {} }
  return { cleaned, ad: adFieldsDeleted, sp: sponsoredDeleted };
}
// 信封B：data 是 EncryptedInnertubeResponsePart {encryptedContent1, hmac2, iv3, compressionType4}
function tryEnvelopeB(headerData, data, aesKey, hmacKey) {
  let envFields;
  try { envFields = parseFields(data); } catch (e) { return null; }
  const encF = envFields.find(f => f.no === 1 && f.wire === 2);
  const macF = envFields.find(f => f.no === 2 && f.wire === 2);
  const ivF = envFields.find(f => f.no === 3 && f.wire === 2);
  const compF = envFields.find(f => f.no === 4 && f.wire === 0);
  if (!encF || !macF || !ivF) return null;
  const cipher = fieldBytes(data, encF), iv = fieldBytes(data, ivF);
  if (iv.length !== 16 || !(macOk(hmacKey, cipher, iv, fieldBytes(data, macF)))) return null;
  const comp = compF ? Number(compF.varint) : 0;
  const decrypted = aesCtr(aesKey, iv, cipher);
  const { plain, wasGzip } = decompress(decrypted, comp);
  const { cleaned, ad, sp } = cleanPlain(plain);
  if (cleaned === plain) return { unchanged: true, comp, plainSize: plain.length, ad, sp };
  const { payload, comp: outComp } = repack(cleaned, wasGzip);
  const newIv = randomIv();
  const newCipher = aesCtr(aesKey, newIv, payload);
  const mac = hmacSha256(hmacKey, [newCipher, newIv]);
  const keptB = envFields.filter(f => ![1,2,3,4].includes(f.no)).map(f => data.subarray(f.start, f.end));
  const newData = concat([
    encodeBytesField(1, newCipher),
    encodeBytesField(2, mac),
    encodeBytesField(3, newIv),
    concat([writeVarint((4 << 3) | 0), writeVarint(outComp)]),
  ].concat(keptB));
  return { headerData, data: newData, comp, plainSize: plain.length, ad, sp, envFields: envFields.map(f=>f.no).join(".") };
}
// 信封A：header field4 cryptoParams {hmac4, iv5, compressionType6}，data 是密文
function tryEnvelopeA(headerData, data, aesKey, hmacKey) {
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
  if (iv.length !== 16 || !(macOk(hmacKey, data, iv, fieldBytes(cryptoBuf, macF)))) return null;
  const comp = compF ? Number(compF.varint) : 0;
  const decrypted = aesCtr(aesKey, iv, data);
  const { plain, wasGzip } = decompress(decrypted, comp);
  const { cleaned, ad, sp } = cleanPlain(plain);
  if (cleaned === plain) return { unchanged: true, comp, plainSize: plain.length, ad, sp };
  const { payload, comp: outComp } = repack(cleaned, wasGzip);
  const newIv = randomIv();
  const cipher = aesCtr(aesKey, newIv, payload);
  const mac = hmacSha256(hmacKey, [cipher, newIv]);
  const keptA = cryptoFields.filter(f => ![4,5,6].includes(f.no)).map(f => cryptoBuf.subarray(f.start, f.end));
  const newCrypto = concat([
    encodeBytesField(4, mac),
    encodeBytesField(5, newIv),
    concat([writeVarint((6 << 3) | 0), writeVarint(outComp)]),
  ].concat(keptA));
  const newHeader = mapSubField(headerData, 4, () => newCrypto);
  return { headerData: newHeader === headerData ? headerData : newHeader, data: cipher, comp, plainSize: plain.length, ad, sp, envFields: cryptoFields.map(f=>f.no).join(".") };
}
function processOnesie(headerData, data, clientKey) {
  const aesKey = clientKey.slice(0, 16), hmacKey = clientKey.slice(16, 32);
  let type = -1;
  try {
    const typeF = parseFields(headerData).find(f => f.no === 1);
    type = typeF ? Number(typeF.varint) : 0;
  } catch (e) {}
  lastInnerType = type;
  const order = type === 0 ? [tryEnvelopeA, tryEnvelopeB] : [tryEnvelopeB, tryEnvelopeA];
  for (const fn of order) {
    const r = fn(headerData, data, aesKey, hmacKey);
    if (r) { r.innerType = type; return r; }
  }
  return { nomatch: true, innerType: type };
}

// ---------- 主入口 ----------
(function(){
  const t0=Date.now();
  try{
    const ua=(($request.headers["user-agent"]||$request.headers["User-Agent"]||"")+"").toLowerCase();
    const platform=ua.includes("music")?"youtubeMusic":"youtube";
    const cfg=JSON.parse($persistentStore.read("YouTubeConfig")||"{}");
    const ck=cfg[platform]&&cfg[platform].clientKey;
    if(!ck){console.log("yt-local: no cached key");$done({});return;}
    const clientKey=b64decode(ck);
    if(clientKey.length!==32) throw new Error("bad ck");
    const respBuf=$response.body instanceof Uint8Array?$response.body:new Uint8Array($response.body);
    const parts=parseUmp(respBuf);
    const outParts=[];let changed=false;const diag=[];
    let brotli=0,blocks=0;
    for(let i=0;i<parts.length;i++){
      const part=parts[i];
      if(part.type===10&&i+1<parts.length&&parts[i+1].type===11){
        blocks++;
        try{
          const r=processOnesie(part.data,parts[i+1].data,clientKey);
          if(r&&r.nomatch)diag.push("i"+r.innerType+":nomatch");
          else if(r&&r.unchanged)diag.push("i"+r.innerType+"c"+r.comp+":unchanged,plain"+r.plainSize+",ad"+r.ad+",sp"+r.sp);
          else if(r){
            diag.push("i"+r.innerType+"c"+r.comp+":cleaned,plain"+r.plainSize+",ad"+r.ad+",sp"+r.sp+",ef"+(r.envFields||""));
            outParts.push(encodeUmpPart(10,r.headerData));outParts.push(encodeUmpPart(11,r.data));
            changed=true;i++;continue;
          }
        }catch(e){if(String(e&&e.message).includes("brotli"))brotli++;diag.push("err:"+String(e&&e.message||e).slice(0,40));}
      }
      outParts.push(part.raw);
    }
    const ms=Date.now()-t0;
    console.log("yt-local "+(changed?"cleaned":"passthrough")+" "+diag.join(",")+" brotli"+brotli+"/"+blocks+" in"+respBuf.length+" "+ms+"ms");
    try{var rec={t:Date.now(),changed:changed,diag:diag.join(","),brotli:brotli,blocks:blocks,inBytes:respBuf.length,ms:ms};var hist=[];try{hist=JSON.parse($persistentStore.read("YouTubeLocalDiagHist")||"[]")}catch(e2){} hist.push(rec);$persistentStore.write(JSON.stringify(hist.slice(-8)),"YouTubeLocalDiagHist");$persistentStore.write(JSON.stringify(rec),"YouTubeLocalDiag");}catch(e){}
    if(changed){var outBody=concat(outParts);var hdrs={};try{var oh=$response.headers||{};for(var hk in oh){if(hk.toLowerCase()!=="content-length")hdrs[hk]=oh[hk];}}catch(e){} $done({body:outBody,headers:hdrs});}else $done({});
  }catch(e){console.log("yt-local fatal "+String(e&&e.message||e));$done({});}
})();
