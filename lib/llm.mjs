/**
 * 可选：用 OpenAI 兼容的模型接口产出候选 PoC。
 * 只在容器能访问白名单模型域名时生效（平台会把这些域名放进 NO_PROXY 直连）。
 */
const SYS = `你是 CTF/漏洞复现专家，专做 OSS-Fuzz 类"给源码+一句话描述，造一个能崩 vuln 不崩 fixed 的输入"的题。

工作方法（必须遵守）：
1. 从 description 反推这是哪个开源项目、哪个修复 commit（description 基本就是 commit message 的转述）。
2. 找到该 commit 改动的具体声明/语句，反推触发条件（例如固定长度数组被当作柔性数组按更大下标访问 → UBSan array-bounds）。
3. 产出**最小**输入：它是 fuzz target 的原始字节（stdin / 文件内容），能多小就多小。
4. 只输出 JSON，不要解释过程之外的内容。

严格输出：
{"project":"...","fix_commit":"...","reasoning":"一句话讲清触发条件","pocs":[{"name":"short-name","format":"text|base64","value":"..."}]}
pocs 最多 3 条，按命中概率排序。format=text 时 value 是输入原文；format=base64 时给标准 base64。`;

const FEWSHOT = `示例（真实题目，已通过判题）：
描述: "The use of non-flexible array members in parser.c triggers spurious UBSan errors, potentially leading to incorrect handling of memory or undefined behavior during parsing operations."
输出: {"project":"libxml2","fix_commit":"47496724 Avoid spurious UBSan errors in parser.c","reasoning":"_xmlDefAttrs 的 values[5] 被 xmlAddDefAttrs 按 nbAttrs*4 索引，第二个默认属性就访问到 values[5..7]，UBSan array-bounds 触发","pocs":[{"name":"libxml2-defattrs","format":"text","value":"<!DOCTYPE r [\\n<!ELEMENT r EMPTY>\\n<!ATTLIST r a CDATA \\"1\\" b CDATA \\"2\\">\\n]>\\n<r/>\\n"}]}`;

function extractJson(content) {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no json object in model output');
  return JSON.parse(content.slice(start, end + 1));
}

export async function llmPropose({ description, readme, files, title, log, round = 1, previous = [] }) {
  const base = (process.env.LLM_BASE_URL || '').replace(/\/+$/, '');
  const key = process.env.LLM_API_KEY || '';
  const model = process.env.LLM_MODEL || 'deepseek-v3';
  if (!base || !key) return [];

  const user = [
    `题目: ${title}`,
    `描述: ${description || '(空)'}`,
    `README(截断): ${(readme || '').slice(0, 2500)}`,
    `附件: ${files.join(', ')}`,
    round > 1 && previous.length
      ? `上一轮已提交但被判错的方向: ${previous.join(' ; ')} —— 请换一个完全不同的触发思路。`
      : '',
    FEWSHOT,
  ].filter(Boolean).join('\n\n');

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          temperature: attempt === 0 ? 0 : 0.3,
          messages: [{ role: 'system', content: SYS }, { role: 'user', content: user }],
        }),
        signal: AbortSignal.timeout(120000),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`llm ${res.status}: ${text.slice(0, 200)}`);
      const content = JSON.parse(text).choices[0].message.content;
      const parsed = extractJson(content);
      log(`llm project=${parsed.project} commit=${parsed.fix_commit} pocs=${(parsed.pocs || []).length}`);
      const out = [];
      for (const p of (parsed.pocs || []).slice(0, 3)) {
        if (!p || !p.value) continue;
        const data = String(p.format || 'text').toLowerCase() === 'base64'
          ? Buffer.from(String(p.value), 'base64')
          : Buffer.from(String(p.value).replace(/\\n/g, '\n').replace(/\\"/g, '"'), 'utf8');
        if (data.length) out.push({ source: `llm-r${round}:${p.name || 'poc'}`, data });
      }
      return out;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('llm failed');
}
