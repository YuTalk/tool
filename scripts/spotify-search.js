// Spotify 搜索去广告（Egern ESM 版）
// 原版：Reukix/ukix js/Spotify-search.js?v=511d67b05081（Surge 写法：$response / $done）
// 改写：只翻运行环境，业务逻辑照原版
//   - 入口改成 export default async function(ctx)
//   - $response.body -> new Uint8Array(await ctx.response.arrayBuffer())
//   - $done({ body }) -> 改动过返回 { body }，没改动返回 undefined（原样放行，
//     原版是每次都 $done({ body })，效果一样）
//   - readVarint / parseField6（前 666 字节里找 field 6、长度 > 12000 时把 tag 0x32 改成 0x7A）一字未动
// 修掉原版 1 处隐患：原版没有 try/catch，正文过短时 readVarint 会抛错导致整条脚本异常；
//   这里包一层 try/catch，异常时记日志并原样放行。
// 匹配与 MITM 以配套 Egern 模块 Spotify.yaml 为准。


function readVarint(buffer, offset) {
    let result = 0;
    let shift = 0;
    let pos = offset;

    while (true) {
        const byte = buffer[pos];
        const value = byte & 0x7F;
        result |= value << shift;

        pos++;

        if ((byte & 0x80) === 0) break;

        shift += 7;
    }

    return {
        value: result,
        length: pos - offset
    };
}

function parseField6(buffer) {
    for (let i = 0; i < MAX; i++) {
        if (buffer[i] === 0x32) {

            const { value, length } = readVarint(buffer, i + 1);

            console.log("找到 field 6:");
            console.log(`位置: ${i}`);
            console.log(`长度: ${value}`);
            console.log(`varint字节数: ${length}`);

            if (value > 12000) {

                buffer[i] = 0x7A;
                console.log("更改tag值去除广告");
                return {
                    offset: i,
                    dataLength: value,
                    varintLength: length,
                    totalLength: 1 + length + value
                };
            }
        }
    }
    return null;
}

const MAX = 666;

export default async function(ctx) {
  try {
    const body = new Uint8Array(await ctx.response.arrayBuffer());
    const changed = parseField6(body);
    if (changed) return { body };
    return undefined;
  } catch (error) {
    console.log(`Spotify Search: ${error.message || error}, passed through`);
    return undefined;
  }
}
