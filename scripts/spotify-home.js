// Spotify 首页去广告（Egern ESM 版）
// 原版：Reukix/ukix js/Spotify-home.js?v=0e4692c6dc47（Surge 写法：$response / $done）
// 改写：只翻运行环境，业务逻辑照原版
//   - 入口改成 export default async function(ctx)
//   - $response.status -> ctx.response.status
//   - $response.body（二进制 protobuf 正文）-> new Uint8Array(await ctx.response.arrayBuffer())
//     （原版要兼容 ArrayBuffer / Uint8Array / Array 三种 body，这里 Egern 只给 ArrayBuffer，
//      所以原来那段 if/else 分支整段删掉，不再需要）
//   - $done({ body }) -> return { body }；$done({}) -> return undefined（原样放行）
//   - 其余 helper（readVarint / fields / concat / encodeLength / isBrandAd）一字未动
// 匹配与 MITM 以配套 Egern 模块 Spotify.yaml 为准。

// Casita HomeResponse: field 1 contains repeated section entries in field 1.
// A section's nested field 1 is its identifier; keep all other fields verbatim.
export default async function(ctx) {
  function readVarint(bytes, offset, end) {
    let value = 0;
    for (let i = 0; i < 5 && offset < end; i++) {
      const byte = bytes[offset++];
      value += (byte & 0x7f) * 2 ** (i * 7);
      if (value > 0xffffffff) throw new Error("varint overflow");
      if (byte < 0x80) return { value, offset };
    }
    throw new Error("invalid varint");
  }

  function fields(bytes) {
    const result = [];
    let offset = 0;
    while (offset < bytes.length) {
      const start = offset;
      const tag = readVarint(bytes, offset, bytes.length);
      const number = Math.floor(tag.value / 8);
      const wire = tag.value % 8;
      if (!number) throw new Error("invalid field");
      offset = tag.offset;
      let dataStart = offset;
      if (wire === 0) {
        let count = 0;
        while (true) {
          if (offset >= bytes.length || count === 10) {
            throw new Error("invalid scalar");
          }
          const byte = bytes[offset++];
          if (++count === 10 && byte > 1) throw new Error("scalar overflow");
          if (byte < 0x80) break;
        }
      } else if (wire === 1 || wire === 5) {
        offset += wire === 1 ? 8 : 4;
      } else if (wire === 2) {
        const length = readVarint(bytes, offset, bytes.length);
        dataStart = length.offset;
        offset = dataStart + length.value;
      } else {
        throw new Error("unsupported wire type");
      }
      if (offset > bytes.length) throw new Error("truncated field");
      result.push({ number, wire, start, tagEnd: tag.offset, dataStart, end: offset });
    }
    return result;
  }

  function concat(parts) {
    const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    return bytes;
  }

  function encodeLength(value) {
    const bytes = [];
    do {
      const next = value % 128;
      value = Math.floor(value / 128);
      bytes.push(next | (value ? 0x80 : 0));
    } while (value);
    return new Uint8Array(bytes);
  }

  function isBrandAd(section) {
    for (const identifier of fields(section)) {
      if (identifier.number !== 1 || identifier.wire !== 2) continue;
      const wrapper = section.subarray(identifier.dataStart, identifier.end);
      for (const value of fields(wrapper)) {
        if (value.number !== 1 || value.wire !== 2) continue;
        const id = wrapper.subarray(value.dataStart, value.end);
        if (id.length > 512) continue;
        let text = "";
        for (const byte of id) text += String.fromCharCode(byte);
        if (text.startsWith("spotify:section:") && text.endsWith("|brand-ad")) {
          return true;
        }
      }
    }
    return false;
  }

  let output;
  try {
    if (ctx.response.status !== undefined && Number(ctx.response.status) !== 200) {
      throw new Error("non-success response");
    }
    const bytes = new Uint8Array(await ctx.response.arrayBuffer());

    let removed = 0;
    const parts = fields(bytes).map((field) => {
      const original = bytes.subarray(field.start, field.end);
      if (field.number !== 1 || field.wire !== 2) return original;
      const sections = bytes.subarray(field.dataStart, field.end);
      let changed = false;
      const kept = [];
      for (const section of fields(sections)) {
        if (section.number === 1 && section.wire === 2 &&
            isBrandAd(sections.subarray(section.dataStart, section.end))) {
          removed++;
          changed = true;
        } else {
          kept.push(sections.subarray(section.start, section.end));
        }
      }
      if (!changed) return original;
      const payload = concat(kept);
      return concat([bytes.subarray(field.start, field.tagEnd), encodeLength(payload.length), payload]);
    });
    if (removed) {
      output = concat(parts);
      console.log(`Spotify Home: removed ${removed} brand-ad section(s)`);
    }
  } catch (_) {
    console.log("Spotify Home: unrecognized response, passed through");
  }
  return output ? { body: output } : undefined;
}
