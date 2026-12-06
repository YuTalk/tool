/*
 * 中国移动 Hark 融合版 · Stash Tile 迁移版
 * Based on Aswoth/Egern--Widget Hark v23 data layer.
 *
 * Stash script modes: tile / request / response / cron
 * Shared persistent key: cm_stash_hark_v1
 *
 * Privacy: no remote telemetry. Login material and usage history are stored locally
 * in Stash persistent storage. Do not share exported storage contents.
 */
'use strict';

const STORE_KEY = 'cm_stash_hark_v1';
const REQ_KEY = { '2': 'bAIgvwAuA4tbDr9d', '12': 'V0dSUFZtS1NWRnJa', '14': 'tVkdaRWRY0ZkV1Vr' };
const REQ_IV  = { '2': '9791027341711819', '12': 'UkdWMVpWTVVWaGVq', '14': 'VjFSQ1ZtVkQxRTlQ' };
const REQ1_KEY = 'foorettD7vcBawt3';
const TOK_KEY = 'bAIgvwAuA4tbDr9d';
const RESP1_KEY = 'UVic06tpXgMNiApm';
const RESP2_KEY = 'GS7VelkJl5IT1uwQ';
const RESP14_KEY = 'RYV0hCV1lV25KYVJ';
const RESP14_IV = 'VjFSQ1ZtVkQxRTlQ';
const DEFAULT_IV = '9791027341711819';
const API_FEE = 'https://app.10086.cn/biz-orange/BN/realFeeQuery/getRealFee';
const API_PLAN = 'https://app.10086.cn/biz-orange/BH/newPlanRemainQry/getNewPlanRemainQry';
const UA_WAP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/9.2.5/CMCCIT';

let DB = readDB();
function readDB() {
  try { return JSON.parse($persistentStore.read(STORE_KEY) || '{}') || {}; }
  catch (e) { return {}; }
}
function saveDB() {
  const ok = $persistentStore.write(JSON.stringify(DB), STORE_KEY);
  if (!ok) log('持久化存储写入失败');
}
function setDB(k, v) { DB[k] = v; saveDB(); }
function getDB(k, fallback) { return DB[k] == null ? fallback : DB[k]; }
function log(s) { try { console.log('[CM-Stash] ' + String(s)); } catch (e) {} }
function notify(title, body) {
  try { $notification.post(title, '中国移动 Hark · Stash', body); } catch (e) { log('通知不可用：' + body); }
}
function pad2(n) { return n < 10 ? '0' + n : String(n); }
function fmtTime(ts) {
  const d = new Date(ts);
  return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function randomDigits(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 10);
  return s;
}
function getHeader(headers, name) {
  if (!headers) return '';
  const want = String(name).toLowerCase();
  try {
    if (typeof headers.get === 'function') {
      const v = headers.get(name);
      if (v) return Array.isArray(v) ? v.join('; ') : String(v);
    }
  } catch (e) {}
  for (const k of Object.keys(headers)) {
    if (String(k).toLowerCase() === want) {
      const v = headers[k];
      return Array.isArray(v) ? v.join('; ') : String(v || '');
    }
  }
  return '';
}
function parseArgument() {
  try {
    if (typeof $argument === 'string' && $argument.trim()) return JSON.parse($argument);
    if ($argument && typeof $argument === 'object') return $argument;
  } catch (e) { log('argument JSON 无法解析'); }
  return {};
}
const ARG = parseArgument();
function getPhone() {
  const p = String(ARG.phone || '').trim();
  if (/^1\d{10}$/.test(p)) { DB.phone = p; saveDB(); return p; }
  const saved = String(getDB('phone', '')).trim();
  return /^1\d{10}$/.test(saved) ? saved : '';
}

/* -------------------- UTF-8 / Base64 / MD5 / AES-128-CBC -------------------- */
function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const lo = str.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return out;
}
function utf8String(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    if (b < 0x80) { s += String.fromCharCode(b); i++; }
    else if ((b & 0xe0) === 0xc0) { s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f)); i += 2; }
    else if ((b & 0xf0) === 0xe0) { s += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)); i += 3; }
    else {
      const c = ((b & 7) << 18) | ((bytes[i + 1] & 63) << 12) | ((bytes[i + 2] & 63) << 6) | (bytes[i + 3] & 63);
      const v = c - 0x10000;
      s += String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 1023)); i += 4;
    }
  }
  return s;
}
const B64MAP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64Encode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    s += B64MAP[(n >> 18) & 63] + B64MAP[(n >> 12) & 63] + (i + 1 < bytes.length ? B64MAP[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64MAP[n & 63] : '=');
  }
  return s;
}
function md5Hex(str) {
  const msg = utf8Bytes(str), bitLen = msg.length * 8;
  msg.push(128); while (msg.length % 64 !== 56) msg.push(0);
  for (let i = 0; i < 8; i++) msg.push((bitLen / Math.pow(2, i * 8)) & 255);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  const K = []; for (let i = 0; i < 64; i++) K.push(Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0);
  const add = (x,y) => (x + y) >>> 0, rol = (x,n) => ((x << n) | (x >>> (32 - n))) >>> 0;
  for (let off = 0; off < msg.length; off += 64) {
    const M = [];
    for (let i = 0; i < 16; i++) M.push((msg[off+i*4] | (msg[off+i*4+1]<<8) | (msg[off+i*4+2]<<16) | (msg[off+i*4+3]<<24)) >>> 0);
    let A=a0, B=b0, C=c0, D=d0;
    for (let i=0;i<64;i++) {
      let F,g;
      if(i<16){F=(B&C)|(~B&D);g=i;} else if(i<32){F=(D&B)|(~D&C);g=(5*i+1)%16;}
      else if(i<48){F=B^C^D;g=(3*i+5)%16;} else {F=C^(B|~D);g=(7*i)%16;}
      F=add(add(add(F,A),K[i]),M[g]); A=D;D=C;C=B;B=add(B,rol(F,S[i]));
    }
    a0=add(a0,A);b0=add(b0,B);c0=add(c0,C);d0=add(d0,D);
  }
  const le=x=>[x&255,(x>>>8)&255,(x>>>16)&255,(x>>>24)&255];
  return [].concat(le(a0),le(b0),le(c0),le(d0)).map(b=>('0'+b.toString(16)).slice(-2)).join('');
}
const AES_SBOX = [
0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16];
const AES_INV_SBOX = new Array(256); for (let i=0;i<256;i++) AES_INV_SBOX[AES_SBOX[i]]=i;
const AES_RCON=[1,2,4,8,16,32,64,128,27,54];
function aesKeyExpand(k) {
  const W=new Array(44); for(let i=0;i<4;i++) W[i]=(k[4*i]<<24)|(k[4*i+1]<<16)|(k[4*i+2]<<8)|k[4*i+3];
  for(let i=4;i<44;i++){let t=W[i-1];if(i%4===0)t=((AES_SBOX[(t>>>16)&255]<<24)|(AES_SBOX[(t>>>8)&255]<<16)|(AES_SBOX[t&255]<<8)|AES_SBOX[(t>>>24)&255])^(AES_RCON[i/4-1]<<24);W[i]=(W[i-4]^t)>>>0;}return W;
}
function gmul(a,b){let p=0;for(let i=0;i<8;i++){if(b&1)p^=a;const hi=a&128;a=(a<<1)&255;if(hi)a^=27;b>>=1;}return p;}
function aesAdd(s,W,r){for(let c=0;c<4;c++){const w=W[r*4+c];s[c*4]^=(w>>>24)&255;s[c*4+1]^=(w>>>16)&255;s[c*4+2]^=(w>>>8)&255;s[c*4+3]^=w&255;}}
function aesSub(s,inv){const box=inv?AES_INV_SBOX:AES_SBOX;for(let i=0;i<16;i++)s[i]=box[s[i]];}
function aesShift(s,inv){const t=s.slice();for(let r=0;r<4;r++)for(let c=0;c<4;c++){const sh=inv?(4-r)%4:r;s[c*4+r]=t[((c+sh)%4)*4+r];}}
function aesMix(s,inv){for(let c=0;c<4;c++){const a=[s[c*4],s[c*4+1],s[c*4+2],s[c*4+3]];let b;if(!inv)b=[gmul(a[0],2)^gmul(a[1],3)^a[2]^a[3],a[0]^gmul(a[1],2)^gmul(a[2],3)^a[3],a[0]^a[1]^gmul(a[2],2)^gmul(a[3],3),gmul(a[0],3)^a[1]^a[2]^gmul(a[3],2)];else b=[gmul(a[0],14)^gmul(a[1],11)^gmul(a[2],13)^gmul(a[3],9),gmul(a[0],9)^gmul(a[1],14)^gmul(a[2],11)^gmul(a[3],13),gmul(a[0],13)^gmul(a[1],9)^gmul(a[2],14)^gmul(a[3],11),gmul(a[0],11)^gmul(a[1],13)^gmul(a[2],9)^gmul(a[3],14)];for(let r=0;r<4;r++)s[c*4+r]=b[r];}}
function aesEncryptBlock(block,W){const s=block.slice();aesAdd(s,W,0);for(let r=1;r<10;r++){aesSub(s,false);aesShift(s,false);aesMix(s,false);aesAdd(s,W,r);}aesSub(s,false);aesShift(s,false);aesAdd(s,W,10);return s;}
function aesDecryptBlock(block,W){const s=block.slice();aesAdd(s,W,10);for(let r=9;r>=1;r--){aesShift(s,true);aesSub(s,true);aesAdd(s,W,r);aesMix(s,true);}aesShift(s,true);aesSub(s,true);aesAdd(s,W,0);return s;}
function aesCbcEncrypt(plain,keyStr,ivStr){const key=utf8Bytes(keyStr).slice(0,16),iv=utf8Bytes(ivStr).slice(0,16),data=utf8Bytes(plain);const pad=16-(data.length%16);for(let i=0;i<pad;i++)data.push(pad);const W=aesKeyExpand(key);let prev=iv;const out=[];for(let off=0;off<data.length;off+=16){const block=[];for(let i=0;i<16;i++)block.push(data[off+i]^prev[i]);const enc=aesEncryptBlock(block,W);out.push(...enc);prev=enc;}return out;}
function aesCbcDecrypt(bytes,keyStr,ivStr){const key=utf8Bytes(keyStr).slice(0,16),iv=utf8Bytes(ivStr).slice(0,16),W=aesKeyExpand(key);let prev=iv;const out=[];for(let off=0;off<bytes.length;off+=16){const block=bytes.slice(off,off+16),dec=aesDecryptBlock(block,W);for(let i=0;i<16;i++)out.push(dec[i]^prev[i]);prev=block;}const pad=out[out.length-1];if(pad<1||pad>16)throw new Error('bad padding');for(let i=0;i<pad;i++)if(out[out.length-1-i]!==pad)throw new Error('bad padding');return out.slice(0,out.length-pad);}
function cmEncrypt(plain,key,iv){return base64Encode(aesCbcEncrypt(plain,key,iv||DEFAULT_IV));}
function cmDecrypt(b64,key,iv){const raw=String(b64).replace(/[^A-Za-z0-9+/=]/g,''),bytes=[];for(let i=0;i<raw.length;i+=4){const c=[0,1,2,3].map(k=>(raw[i+k]==='='||!raw[i+k])?0:B64MAP.indexOf(raw[i+k]));const n=(c[0]<<18)|(c[1]<<12)|(c[2]<<6)|c[3];bytes.push((n>>16)&255,(n>>8)&255,n&255);}const pads=(raw.match(/=+$/)||[''])[0].length;return utf8String(aesCbcDecrypt(bytes.slice(0,bytes.length-pads),key,iv||DEFAULT_IV));}

/* -------------------- Capture / Cookie refresh -------------------- */
function isAutoLogin(url) {
  if (/10086\.online-cmcc\.cn/.test(url)) return /(autoLogin|refreshSession|\/login)/i.test(url.replace(/\?.*$/, ''));
  return /client\.app\.coc\.10086\.cn/.test(url) && /\/biz-orange\/[A-Z]{2}\/.*(autoLogin|refreshSession)/.test(url);
}
function captureRequest() {
  const req = typeof $request !== 'undefined' ? $request : {};
  const url = req.url || '';
  if (!isAutoLogin(url)) return;
  const headers = req.headers || {};
  const xqen = String(getHeader(headers, 'x-qen') || '').trim();
  if (!REQ_KEY[xqen]) { log('登录捕获跳过：x-qen 不属于 2/12/14'); return; }
  const body = typeof req.body === 'string' ? req.body : '';
  if (!body || body.length < 16) { log('登录捕获跳过：请求体为空或过短'); return; }
  let plain = null, used = null;
  const order = [xqen,'2','12','14'].filter((v,i,a)=>REQ_KEY[v]&&a.indexOf(v)===i);
  for (const q of order) { try { const p=cmDecrypt(body,REQ_KEY[q],REQ_IV[q]); JSON.parse(p); plain=p; used=q; break; } catch(e) {} }
  if (!plain) { log('登录捕获失败：参数解密校验未通过'); return; }
  const changed = DB.paramsEnc !== body;
  DB.paramsEnc = body; DB.xqen = used; DB.loginUrl = url;
  const cookie = String(getHeader(headers,'cookie') || '').trim(); if(cookie) DB.cookie = cookie;
  const keep = {};
  for (const k of Object.keys(headers)) if (!/^(cookie|content-length|connection|accept-encoding)$/i.test(k)) keep[k] = Array.isArray(headers[k]) ? headers[k].join(', ') : String(headers[k]);
  DB.loginHeaders = keep;
  if (changed) { DB.loginTs = Date.now(); DB.expireFails = 0; }
  saveDB();
  log('登录参数捕获成功；x-qen=' + used + '；仅记录字段名，不输出请求正文');
  if (changed && (DB.captureNotified !== true || ARG.notifyEachCapture === true || DB.expiredAt)) {
    notify('登录参数捕获成功', DB.expiredAt ? '登录已恢复，数据面板将自动更新' : '已保存登录参数和请求头');
    DB.captureNotified = true; DB.expiredAt = 0; saveDB();
  }
}
function captureResponse() {
  const req = typeof $request !== 'undefined' ? $request : {};
  const resp = typeof $response !== 'undefined' ? $response : {};
  const url = req.url || resp.url || '';
  if (!isAutoLogin(url)) return;
  const sc = String(getHeader(resp.headers || {}, 'set-cookie') || '').trim();
  if (sc && /JSESSIONID=/i.test(sc) && sc !== DB.cookie) { DB.cookie = sc; saveDB(); log('已更新登录响应 Cookie'); }
}

/* -------------------- China Mobile API -------------------- */
function decryptParams() {
  const enc = String(DB.paramsEnc || ''), q = String(DB.xqen || '').trim();
  if (!enc || !REQ_KEY[q]) { const e=new Error('no-params'); e.stage='capture'; throw e; }
  return JSON.parse(cmDecrypt(enc,REQ_KEY[q],REQ_IV[q]));
}
function buildQuery(params, kind) {
  const phone = getPhone(); if(!/^1\d{10}$/.test(phone)){const e=new Error('no-phone');e.stage='phone';throw e;}
  const cookie=String(DB.cookie||''),ts=Date.now(),nonce=randomDigits(8);
  const pathname=kind==='fee'?'/biz-orange/BN/realFeeQuery/getRealFee':'/biz-orange/BH/newPlanRemainQry/getNewPlanRemainQry';
  const obj=Object.assign({},params,{reqBody:{cellNum:phone},t:cookie}); if(kind==='fee')obj.nt='5';
  const body=cmEncrypt(JSON.stringify(obj),REQ1_KEY,DEFAULT_IV);
  const token=cmEncrypt(String(params.xk||'')+'_'+pathname+'_'+ts+'_'+nonce,REQ1_KEY,DEFAULT_IV);
  const m=cookie.match(/JSESSIONID=(.+?);/),jsid=m?m[1]:'null';
  const headers={Host:'app.10086.cn','x-qen':'1','Content-Type':'application/x-www-form-urlencoded',Accept:'application/json','x-sign':md5Hex(token+'_'+ts+'_'+nonce+'_'+jsid),'x-nonce':nonce,'x-token':token,'Sec-Fetch-Mode':'cors',Origin:'https://h.app.coc.10086.cn','User-Agent':UA_WAP,'x-time':String(ts),'Sec-Fetch-Des':'empty'};
  return {url:'https://app.10086.cn'+pathname+'?'+encodeURI(cookie),headers,body};
}
function httpPost(req) {
  return new Promise(resolve => {
    try {
      $httpClient.post(Object.assign({'auto-cookie':false,'auto-redirect':true},req), (err,resp,data) => resolve({err,resp:resp||{},data:data==null?'':data}));
    } catch(e) { resolve({err:String(e),resp:{},data:''}); }
  });
}
function decodeResp(text,xpen) {
  if(xpen==='1') return JSON.parse(cmDecrypt(JSON.parse(text).body,RESP1_KEY,DEFAULT_IV));
  if(xpen==='2') return JSON.parse(cmDecrypt(text,RESP2_KEY,DEFAULT_IV));
  if(xpen==='14') return JSON.parse(cmDecrypt(text,RESP14_KEY,RESP14_IV));
  return JSON.parse(text);
}
function absorbCookie(headers) {
  const sc=String(getHeader(headers,'set-cookie')||'').trim();
  if(sc && /JSESSIONID=/i.test(sc) && sc!==DB.cookie){DB.cookie=sc;saveDB();return true;}return false;
}
async function queryKind(kind) {
  const params=decryptParams(), q=buildQuery(params,kind), r=await httpPost({url:q.url,headers:q.headers,body:q.body,timeout:15});
  if(r.err || Number(r.resp.status||r.resp.statusCode)!==200){const e=new Error(r.err||('HTTP '+(r.resp.status||r.resp.statusCode||'no-response')));e.stage='network';throw e;}
  absorbCookie(r.resp.headers);
  try { return decodeResp(String(r.data||''),String(getHeader(r.resp.headers,'x-pen')||'').trim()); }
  catch(e){const x=new Error('decrypt-failed');x.stage='decrypt';throw x;}
}
function resignHeaders(headers,url,xk,jsid) {
  const ts=Date.now(),nonce=randomDigits(8),path=url.replace(/^https?:\/\/[^/]+/,'').replace(/\?.*$/,'');
  const out={};for(const k of Object.keys(headers||{}))if(!/^(x-sign|x-nonce|x-time|x-token)$/i.test(k))out[k]=headers[k];
  const token=cmEncrypt(xk+'_'+path+'_'+ts+'_'+nonce,TOK_KEY,DEFAULT_IV);
  out['x-token']=token;out['x-nonce']=nonce;out['x-time']=String(ts);out['x-sign']=md5Hex(token+'_'+ts+'_'+nonce+'_'+jsid);return out;
}
function renewOk(rc,got){return got||rc==='0'||rc==='000000'||rc==='200';}
async function autoRefreshSession(proactive) {
  const url=String(DB.loginUrl||''),body=String(DB.paramsEnc||'');if(!url||!body)return false;
  const last=Number(DB.refreshTs||0);if(Date.now()-last<5*60*1000)return false;DB.refreshTs=Date.now();saveDB();
  const base=Object.assign({},DB.loginHeaders||{});if(!Object.keys(base).some(k=>/^x-qen$/i.test(k)))base['x-qen']=DB.xqen||'2';
  if(!Object.keys(base).some(k=>/^content-type$/i.test(k)))base['Content-Type']='application/json';
  if(!Object.keys(base).some(k=>/^user-agent$/i.test(k)))base['User-Agent']=UA_WAP;
  const oldCookie=String(DB.cookie||'');if(oldCookie)base.Cookie=oldCookie;
  const jm=oldCookie.match(/JSESSIONID=(.+?)(;|$)/),jsid=jm?jm[1]:'null';
  let params={};try{params=decryptParams();}catch(e){}
  const xk=params.xk||'',xqen=String(DB.xqen||'2').trim();
  const variants=[{n:'sign',b:body,j:jsid},{n:'nulljs',b:body,j:'null'}];
  if(oldCookie&&REQ_KEY[xqen]&&Object.keys(params).length){try{variants.push({n:'rebody',b:cmEncrypt(JSON.stringify(Object.assign({},params,{t:oldCookie})),REQ_KEY[xqen],REQ_IV[xqen]),j:jsid});}catch(e){}}
  for(const v of variants){
    try{
      const headers=resignHeaders(base,url,xk,v.j),r=await httpPost({url,headers,body:v.b,timeout:15});
      const got=absorbCookie(r.resp.headers);let rc='',rd='';
      try{const d=decodeResp(String(r.data||''),String(getHeader(r.resp.headers,'x-pen')||'').trim());rc=String(d.retCode||(d.body&&d.body.retCode)||'');rd=String(d.retDesc||(d.body&&d.body.retDesc)||'').slice(0,40);}catch(e){rc='undecodable';}
      log('会话续期['+v.n+'] HTTP='+(r.resp.status||0)+' cookie='+(got?'yes':'no')+' ret='+rc);
      if(Number(r.resp.status||r.resp.statusCode)===200&&renewOk(rc,got)){DB.renewOkTs=Date.now();DB.renewVariant=v.n;DB.expireFails=0;DB.expiredAt=0;saveDB();notify('中国移动','会话已自动续期');return true;}
      if(rc&&rc!=='950102'&&rc!=='950202'&&rc!=='-9999'&&rc!=='undecodable'&&!/sign|token|解密/i.test(rd))break;
    }catch(e){log('会话续期异常：'+String(e).slice(0,80));}
  }
  return false;
}
async function maybeProactiveRenew(){
  const last=Math.max(Number(DB.renewOkTs||0),Number(DB.loginTs||0));
  if(Date.now()-last>=8*3600*1000) await autoRefreshSession(true);
}
function toFlowUnit(remain,unit){
  if(unit==='03')return remain>=1024?{number:(remain/1024).toFixed(2),unit:'GB'}:{number:remain.toFixed(2),unit:'MB'};
  if(unit==='04')return {number:remain.toFixed(2),unit:'GB'};
  return {number:remain.toFixed(2),unit:String(unit||'')};
}
function deepFindArrays(obj,key,out,seen){
  if(!obj||typeof obj!=='object'||seen.has(obj))return;seen.add(obj);
  if(Array.isArray(obj)){if(obj.length&&obj[0]&&typeof obj[0]==='object'&&key in obj[0])out.push(obj);for(const item of obj)deepFindArrays(item,key,out,seen);}
  else for(const k of Object.keys(obj))deepFindArrays(obj[k],key,out,seen);
}
function parseMobile(feeData,planData,showUsed){
  const feeInfo=(feeData&&(feeData.rspBody||(feeData.body&&feeData.body.rspBody)))||{};
  const planBody=(planData&&(planData.rspBody||(planData.body&&planData.body.rspBody)))||{};
  const planInfo=planBody.newPlanRemainQryRes||planBody;
  const feeNum=parseFloat(feeInfo.realBalanceFee||feeInfo.curFee||'0');
  const fee={title:'剩余话费',number:Number.isFinite(feeNum)?feeNum.toFixed(2):'0.00',unit:'元'};
  const direct=Array.isArray(planInfo.planRemianFlowListRes)?planInfo.planRemianFlowListRes:(Array.isArray(planInfo.planRemianFlowRes)?planInfo.planRemianFlowRes:[]);
  let all=direct,flows=direct.filter(f=>f&&f.flowtype==0);
  if(!flows.length&&planData){const found=[];deepFindArrays(planData,'flowRemainNum',found,new Set());const arr=found[0]||[];if(arr.length)all=arr;flows=arr.filter(f=>f&&f.flowtype==0);if(!flows.length&&arr.length)flows=arr.slice(0,1);}
  let other={title:'其他流量',number:'--',unit:'',percent:0};
  const others=all.filter(f=>f&&f.flowtype!=0);
  if(others.length){let total=0,sum=0;for(const f of others){const remain=parseFloat(f.flowRemainNum||'0');if(!Number.isFinite(remain))continue;const k=String(f.unit||'03')==='04'?1024:1;total+=remain*k;const s=parseFloat(f.flowSumNum||'0');if(Number.isFinite(s))sum+=s*k;}other=total>=1024?{title:'其他流量',number:(total/1024).toFixed(2),unit:'GB',percent:sum>0?Math.max(0,Math.min(1,total/sum)):0}:{title:'其他流量',number:total.toFixed(2),unit:'MB',percent:sum>0?Math.max(0,Math.min(1,total/sum)):0};}
  let flow={title:showUsed?'已用流量':'剩余流量',number:'--',unit:'',percent:0};
  if(flows.length){const f=flows[0],remain=parseFloat(f.flowRemainNum||'0'),unit=String(f.unit||'03'),u=toFlowUnit(remain,unit);flow.number=u.number;flow.unit=u.unit;const sum=parseFloat(f.flowSumNum||'0');if(Number.isFinite(sum)&&sum>0)flow.percent=Math.max(0,Math.min(1,remain/sum));flow.total=Number.isFinite(sum)&&sum>0?toFlowUnit(sum,unit):null;if(showUsed&&f.flowUsdNum){const uu=toFlowUnit(parseFloat(f.flowUsdNum||'0'),unit);flow.number=uu.number;flow.unit=uu.unit;}}
  const va=Array.isArray(planInfo.planRemianVoiceListRes)?planInfo.planRemianVoiceListRes:[];let voices=va.filter(v=>v&&v.voicetype==0);
  if(!voices.length&&planData){const found=[];deepFindArrays(planData,'voiceRemainNum',found,new Set());const arr=found[0]||[];voices=arr.filter(v=>v&&v.voicetype==0);if(!voices.length&&arr.length)voices=arr.slice(0,1);}
  let voice={title:'剩余语音',number:'--',unit:'分钟',percent:0};if(voices.length){const v=voices[0],remain=parseInt(v.voiceRemainNum||'0',10),sum=parseInt(v.voiceSumNum||'0',10);voice.number=String(Number.isFinite(remain)?remain:0);if(Number.isFinite(sum)&&sum>0)voice.percent=Math.max(0,Math.min(1,remain/sum));}
  return {fee,flow,otherFlow:other,voice,updatedAt:Date.now(),valid:flows.length>0||voices.length>0};
}
async function fetchAll(showUsed){
  const feeData=await queryKind('fee'),planData=await queryKind('plan');
  return {feeData,planData,ds:parseMobile(feeData,planData,showUsed)};
}
async function loadData(showUsed){
  if(!DB.paramsEnc)return {configured:false,reason:'capture'};
  if(!/^1\d{10}$/.test(getPhone()))return {configured:false,reason:'phone'};
  try{
    let got=await fetchAll(showUsed);
    if(!got.ds.valid){
      const renewed=await autoRefreshSession(false);
      if(renewed)got=await fetchAll(showUsed);
    }
    if(!got.ds.valid){const e=new Error('empty response; login may have expired');e.stage='session';throw e;}
    delete got.ds.valid;DB.datasource=got.ds;DB.lastQueryTs=Date.now();DB.lastError='';saveDB();return {configured:true,ds:got.ds,fromCache:false};
  }catch(e){
    const cached=DB.datasource&&DB.datasource.flow&&DB.datasource.voice&&!(DB.datasource.flow.number==='--'&&DB.datasource.voice.number==='--')?Object.assign({},DB.datasource):null;
    if(cached)cached.stale=e.stage==='session'?'登录可能过期':'缓存数据';
    DB.lastError=String(e.message||e);DB.lastErrorStage=e.stage||'';saveDB();
    return {configured:true,ds:cached,fromCache:!!cached,error:String(e.message||e),stage:e.stage||''};
  }
}

/* -------------------- Local usage insight (ported from Hark v23) -------------------- */
function toMB(d){const n=parseFloat(d&&d.number);if(!Number.isFinite(n))return null;return d.unit==='GB'?n*1024:n;}
function fmtMB(mb){if(mb==null||!Number.isFinite(mb))return '--';return mb>=1024?(mb/1024).toFixed(2)+' GB':mb.toFixed(0)+' MB';}
function insights(ds,showUsed){
  const now=new Date(),dayKey=now.getFullYear()+'-'+pad2(now.getMonth()+1)+'-'+pad2(now.getDate());
  const dim=new Date(now.getFullYear(),now.getMonth()+1,0).getDate(),daysLeft=dim-now.getDate()+1;
  const g=toMB(ds.flow),o=toMB(ds.otherFlow),flowMB=showUsed?null:(g==null&&o==null?null:(g||0)+(o||0));
  let todayMB=null;const snap=DB.daySnap||null;
  if(flowMB!=null){let s=snap;if(!s||s.date!==dayKey||flowMB>s.start+1){s={date:dayKey,start:flowMB};DB.daySnap=s;}todayMB=Math.max(0,s.start-flowMB);}
  const hist=[];
  if(todayMB!=null){const h=Object.assign({},DB.hist||{});h[dayKey]=todayMB;const keep={};for(let i=7;i>=0;i--){const d=new Date(now.getTime()-i*86400000),k=d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate());if(h[k]!=null)keep[k]=h[k];if(i<=6)hist.push(h[k]==null?null:h[k]);}DB.hist=keep;}
  saveDB();
  let forecast='用量统计中';if(flowMB!=null){const past=hist.slice(0,6).filter(v=>v!=null&&v>0),vals=past.length?past:(todayMB>0?[todayMB]:[]);if(vals.length){const avg=vals.reduce((a,b)=>a+b,0)/vals.length,days=Math.floor(flowMB/avg);forecast=days>=daysLeft?(days>999?'按近期速度，流量充足':'预计够用 '+days+' 天 ✓'):'约 '+days+' 天用完 · 早于月底';}}
  const fee=parseFloat(ds.fee.number);
  return {hist,todayMB,dailyMB:flowMB!=null?flowMB/daysLeft:null,daysLeft,forecast,lowFee:Number.isFinite(fee)&&fee<10};
}
function spark(hist){
  const glyph=['▁','▂','▃','▄','▅','▆','▇','█'],vals=hist||[];
  const have=vals.filter(v=>v!=null);if(!have.length)return '暂无完整历史';
  const max=Math.max(1,...have);return vals.map(v=>v==null?'·':glyph[Math.min(7,Math.floor((v/max)*7))]).join(' ');
}
function renderTile(result,showUsed){
  const title=String(ARG.title||'中国移动').trim()||'中国移动';
  if(!result.configured){return {title,content:result.reason==='phone'?'请在 Tile argument 中填写 11 位手机号\n示例：{"phone":"13800138000"}':'尚未捕获登录参数\n打开中国移动 App，使用短信验证码登录一次',icon:'antenna.radiowaves.left.and.right',backgroundColor:'#26384B'};}
  if(!result.ds){
    const hint=result.stage==='decrypt'?'接口响应解密失败，请重新登录捕获参数':result.stage==='network'?'网络请求失败，请检查 Stash 网络和代理':result.stage==='session'?'登录可能过期，请重新打开中国移动 App 登录':'暂无可用数据';
    return {title,content:hint+'\n'+(result.error||''),icon:'exclamationmark.triangle.fill',backgroundColor:'#633A22'};
  }
  const ds=result.ds,ins=insights(ds,showUsed),stale=ds.stale?' · '+ds.stale:'';
  const phone=getPhone(),masked=/^1\d{10}$/.test(phone)?phone.slice(0,3)+' **** '+phone.slice(7):'手机号未设置';
  const usedLabel=showUsed?'已用':'剩余';
  const feeLine='💰 话费  ¥'+ds.fee.number;
  const flowLine='📶 通用 '+usedLabel+' '+ds.flow.number+' '+ds.flow.unit+'   其他 '+ds.otherFlow.number+' '+ds.otherFlow.unit;
  const voiceLine='📞 语音 '+ds.voice.number+' '+ds.voice.unit;
  const insightLine='📊 今日已用 '+fmtMB(ins.todayMB)+'  ·  日均可用 '+fmtMB(ins.dailyMB);
  const forecastLine='📅 '+ins.forecast+'  ·  本月还剩 '+ins.daysLeft+' 天';
  const historyLine='近7天  '+spark(ins.hist);
  const statusLine='更新 '+fmtTime(ds.updatedAt||Date.now())+'  ·  '+masked+stale;
  const alert=ins.lowFee?'⚠️ 话费低于 ¥10，请留意余额\n':'';
  return {title,content:alert+feeLine+'\n'+flowLine+'\n'+voiceLine+'\n'+insightLine+'\n'+forecastLine+'\n'+historyLine+'\n'+statusLine,icon:'antenna.radiowaves.left.and.right',backgroundColor:ins.lowFee?'#60401C':'#153A58'};
}

/* -------------------- Scheduled keepalive -------------------- */
async function keepAlive(){
  if(!DB.paramsEnc||!/^1\d{10}$/.test(getPhone())){log('保活跳过：尚未配置手机号或登录参数');return;}
  const r=await loadData(false),expired=!!(r.configured&&(!r.ds||r.fromCache));
  if(!expired)await maybeProactiveRenew();
  if(expired){const fails=Number(DB.expireFails||0)+1;DB.expireFails=fails;if(fails>=3&&Date.now()-Number(DB.expiredAt||0)>6*3600*1000){DB.expiredAt=Date.now();notify('中国移动','连续检测到会话失效，请打开中国移动 App 重新登录');}}
  else{DB.expireFails=0;DB.expiredAt=0;DB.lastKeepaliveOk=Date.now();}
  saveDB();log('20 分钟保活执行完毕：'+(expired?'缓存/失败':'查询成功'));
}

async function main(){
  const type=(typeof $script!=='undefined'&&$script.type)||'tile';
  try{
    if(type==='request'){if(ARG.capture!==false)captureRequest();return;}
    if(type==='response'){if(ARG.capture!==false)captureResponse();return;}
    if(type==='cron'){await keepAlive();return;}
    const showUsed=ARG.showUsedFlow===true;
    const r=await loadData(showUsed);
    const tile=renderTile(r,showUsed);
    $done(tile);return 'DONE_CALLED';
  }catch(e){log('运行异常：'+String(e&&e.stack||e));if(type==='tile'){$done({title:'中国移动',content:'脚本运行异常\n'+String(e&&e.message||e),icon:'exclamationmark.triangle.fill',backgroundColor:'#633A22'});return 'DONE_CALLED';}}
}
main().then(v=>{if(v!=='DONE_CALLED')$done();}).catch(e=>{log('未处理异常：'+String(e));try{$done();}catch(_){}});
