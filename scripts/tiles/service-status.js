// 服务状态合并检测脚本
// 一个磁贴里并行检测 9 个服务的可用状态，拼成多行文字返回。
// 检测网址和判断关键词照抄现有的 9 个磁贴脚本（官方 4 个 + 自建 5 个）。
// 只返回 content 和 backgroundColor，不改图标和标题。

async function request(method, params) {
  return new Promise((resolve, reject) => {
    const httpMethod = $httpClient[method.toLowerCase()];
    httpMethod(params, (error, response, data) => {
      resolve({ error, response, data });
    });
  });
}

// 带 5 秒超时的 GET：$httpClient 的 timeout 参数（秒）为主，
// 再用 Promise.race 加一道 5 秒保险；超时返回 null。
async function get(url) {
  const req = request('GET', { url: url, timeout: 5 });
  if (typeof setTimeout === 'function') {
    return Promise.race([
      req,
      new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
  }
  return req;
}

function headerValue(headers, name) {
  if (!headers) return '';
  const want = String(name).toLowerCase();
  for (const k of Object.keys(headers)) {
    if (String(k).toLowerCase() === want) {
      const v = headers[k];
      return Array.isArray(v) ? v.join('; ') : String(v || '');
    }
  }
  return '';
}

const OK = 'ok';
const BAD = 'bad';
const UNKNOWN = 'unknown';

function unknown() {
  return { status: '未知', state: UNKNOWN };
}

// ChatGPT 网页版：api.openai.com/compliance/cookie_requirements
async function checkChatGPTWeb() {
  const r = await get('https://api.openai.com/compliance/cookie_requirements');
  if (!r || r.error) return unknown();
  if (String(r.data || '').toLowerCase().includes('unsupported_country')) {
    return { status: '不可用', state: BAD };
  }
  return { status: '可用', state: OK };
}

// ChatGPT App：ios.chat.openai.com
async function checkChatGPTApp() {
  const r = await get('https://ios.chat.openai.com');
  if (!r || r.error) return unknown();
  const lower = String(r.data || '').toLowerCase();
  if (lower.includes('disallowed isp') || lower.includes('been blocked')) {
    return { status: '不可用', state: BAD };
  }
  return { status: '可用', state: OK };
}

// YouTube：www.youtube.com/premium
async function checkYouTube() {
  const r = await get('https://www.youtube.com/premium');
  if (!r || r.error) return unknown();
  const lower = String(r.data || '').toLowerCase();
  if (lower.includes('youtube premium is not available in your country')) {
    return { status: '不可用', state: BAD };
  }
  if (lower.includes('ad-free')) {
    return { status: '可用', state: OK };
  }
  return unknown();
}

// Netflix 单个 title 查国家：返回国家代码（小写两字母）、
// ''（请求成功但没取到国家）或 null（请求出错/超时）
async function checkNetflixTitle(id) {
  const r = await get('https://www.netflix.com/title/' + id);
  if (!r || r.error) return null;
  const finalUrl = headerValue(r.response && r.response.headers, 'X-Originating-Url');
  if (!finalUrl) return '';
  const seg = finalUrl.split('/')[3];
  if (!seg) return '';
  if (seg === 'title') return 'us';
  const code = seg.split('-')[0].toLowerCase();
  if (/^[a-z]{2}$/.test(code)) return code;
  return '';
}

// Netflix：同时查 title 70143836（无限制）和 80197526（仅自制剧）
// 两个请求并行发，最坏情况也只要 5 秒（顺序查的话超时要 5+5=10 秒）。
// 70143836 有国家就无限制，否则 80197526 有国家就仅自制剧；
// 两次都出错才是网络问题，显示未知；两次都成功但没国家才是地区不可用。
async function checkNetflix() {
  const results = await Promise.all([
    checkNetflixTitle(70143836),
    checkNetflixTitle(80197526),
  ]);
  const c1 = results[0];
  const c2 = results[1];
  if (c1) return { status: '无限制 (' + c1.toUpperCase() + ')', state: OK };
  if (c2) return { status: '仅自制剧 (' + c2.toUpperCase() + ')', state: OK };
  if (c1 === null && c2 === null) return unknown();
  return { status: '不可用', state: BAD };
}

// Claude：claude.ai/cdn-cgi/trace 的 loc 国家代码
async function checkClaude() {
  const r = await get('https://claude.ai/cdn-cgi/trace');
  if (!r || r.error) return unknown();
  const m = String(r.data || '').match(/loc=([A-Z]{2})/);
  if (!m) return unknown();
  const loc = m[1];
  const blocked = ['CN', 'RU', 'BY', 'IR', 'KP', 'SY', 'CU'];
  if (blocked.indexOf(loc) !== -1) return { status: '不可用', state: BAD };
  return { status: '可用 (' + loc + ')', state: OK };
}

// Gemini：gemini.google.com
async function checkGemini() {
  const r = await get('https://gemini.google.com/');
  if (!r || r.error) return unknown();
  const lower = String(r.data || '').toLowerCase();
  if (
    lower.includes('not available') ||
    lower.includes("isn't available") ||
    lower.includes('not supported')
  ) {
    return { status: '不可用', state: BAD };
  }
  if (lower.includes('gemini')) return { status: '可用', state: OK };
  return unknown();
}

// Grok：grok.com
async function checkGrok() {
  const r = await get('https://grok.com/');
  if (!r || r.error) return unknown();
  const lower = String(r.data || '').toLowerCase();
  if (lower.includes('not available') || lower.includes('unavailable in your')) {
    return { status: '不可用', state: BAD };
  }
  if (lower.includes('grok')) return { status: '可用', state: OK };
  return unknown();
}

// Disney+：www.disneyplus.com
async function checkDisneyPlus() {
  const r = await get('https://www.disneyplus.com/');
  if (!r || r.error) return unknown();
  const finalUrl = headerValue(r.response && r.response.headers, 'X-Originating-Url');
  if (finalUrl.toLowerCase().indexOf('unavailable') !== -1) {
    return { status: '不可用', state: BAD };
  }
  const lower = String(r.data || '').toLowerCase();
  if (
    lower.includes('not available in your region') ||
    lower.includes('is not available in your country')
  ) {
    return { status: '不可用', state: BAD };
  }
  if (lower.includes('disney+')) return { status: '可用', state: OK };
  return unknown();
}

// HBO Max：www.max.com
async function checkHBOMax() {
  const r = await get('https://www.max.com/');
  if (!r || r.error) return unknown();
  const lower = String(r.data || '').toLowerCase();
  if (lower.includes('not available in your region') || lower.includes('uncharted territory')) {
    return { status: '不可用', state: BAD };
  }
  if (lower.includes('access denied')) return unknown();
  if (lower.includes('hbo max') || lower.includes('warner bros')) {
    return { status: '可用', state: OK };
  }
  return unknown();
}

// 显示宽度估算：中文和表情按 2 算，拉丁字母和数字按 1 算，
// 变体选择符（U+FE0F）和零宽连接符（U+200D）不算。
// 用来把每行的状态推到同一列，左边是软件，右边是能不能用。
function displayWidth(s) {
  let w = 0;
  for (const ch of String(s)) {
    const cp = ch.codePointAt(0);
    if (cp === 0xfe0f || cp === 0x200d) continue;
    if (
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0x9fff) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0x1f000 && cp <= 0x1faff) ||
      (cp >= 0x2600 && cp <= 0x27bf)
    ) {
      w += 2;
    } else {
      w += 1;
    }
  }
  return w;
}

function padTo(s, width) {
  let out = String(s);
  let w = displayWidth(out);
  while (w < width) {
    out += ' ';
    w += 1;
  }
  return out;
}

// 状态圆点：可用绿、不可用红、未知灰。
function stateDot(state) {
  if (state === OK) return '🟢';
  if (state === BAD) return '🔴';
  return '⚪';
}

async function main() {
  const checks = [
    { name: 'ChatGPT 网页版', icon: '🌐', fn: checkChatGPTWeb },
    { name: 'ChatGPT App', icon: '📱', fn: checkChatGPTApp },
    { name: 'YouTube', icon: '▶️', fn: checkYouTube },
    { name: 'Netflix', icon: '🎬', fn: checkNetflix },
    { name: 'Claude', icon: '✨', fn: checkClaude },
    { name: 'Gemini', icon: '⭐', fn: checkGemini },
    { name: 'Grok', icon: '⚡', fn: checkGrok },
    { name: 'Disney+', icon: '🎞️', fn: checkDisneyPlus },
    { name: 'HBO Max', icon: '📺', fn: checkHBOMax },
  ];
  const results = await Promise.all(
    checks.map(async (c) => {
      try {
        const r = await c.fn();
        return { name: c.name, icon: c.icon, status: r.status, state: r.state };
      } catch (e) {
        return { name: c.name, icon: c.icon, status: '未知', state: UNKNOWN };
      }
    })
  );
  // 每行格式：左边是图案加软件名，右边是圆点加能不能用，
  // 中间用空格补齐，让 9 行的状态落在同一列。
  const content = results
    .map((r) => {
      const left = r.icon + ' ' + r.name;
      return padTo(left, 20) + stateDot(r.state) + ' ' + r.status;
    })
    .join('\n');
  let backgroundColor = '';
  if (results.every((r) => r.state === OK)) {
    backgroundColor = '#30D158';
  } else if (results.some((r) => r.state === BAD)) {
    backgroundColor = '#FF9F0A';
  }
  $done({ content: content, backgroundColor: backgroundColor });
}

if (typeof $httpClient !== 'undefined') {
  (async () => {
    main()
      .then((_) => {})
      .catch((error) => {
        $done({});
      });
  })();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    checkChatGPTWeb,
    checkChatGPTApp,
    checkYouTube,
    checkNetflix,
    checkClaude,
    checkGemini,
    checkGrok,
    checkDisneyPlus,
    checkHBOMax,
    displayWidth,
    padTo,
    stateDot,
    main,
  };
}
