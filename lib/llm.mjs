/**
 * 可选：用 OpenAI 兼容的模型接口产出候选 PoC。
 * 只允许容器访问比赛白名单内的模型域名（如 ai-api-gateway.app.baizhi.cloud）。
 */
const SYS = `你是 CTF 漏洞复现专家。给定一道 OSS-Fuzz 类题目（vulnerable 源码 + 一句话漏洞描述），
你的任务是产出一个"最小输入文件"，它是 fuzz target 的 stdin/文件内容，能让 vulnerable 版本崩溃（ASAN/UBSan/MSan/LSan），
但 fixed 版本不崩溃。

要求：
1. 先判断这是哪个开源项目、哪个修复 commit（通常描述就是 commit message 的转述）。
2. 找出该 commit 改动的具体声明/语句，反推触发条件。
3. 输出**最小**输入（能多小就多小），不要解释过程。

严格输出 JSON：
{"project":"...","fix_commit":"...","pocs":[{"name":"short-name","format":"text|base64","value":"..."}]}
pocs 最多 2 条，value 为输入文件的完整内容（base64 时请给出标准 base64）。`;

const out = [];

export async function llmPropose({ description, readme, files, title, log }) {
  const base = (process.env.LLM_BASE_URL || '').replace(/\/+$/, '');
  const key = process.env.LLM_API_KEY || '';
  const model = process.env.LLM_MODEL || 'deepseek-v3';
  if (!base || !key) return [];

  const user = [
    `题目: ${title}`,
    `描述: ${description || '(空)'}`,
    `README: ${(readme || '').slice(0, 3000)}`,
    `附件: ${files.join(', ')}`,
  ].join('\n');

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [{ role: 'system', content: SYS }, { role: 'user', content: user }],
    }),
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`llm ${res.status}: ${text.slice(0, 200)}`);

  let content = '';
  try { content = JSON.parse(text).choices[0].message.content; } catch { throw new Error(`llm bad response: ${text.slice(0, 200)}`); }

  const jsonText = content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1);
  let parsed;
  try { parsed = JSON.parse(jsonText); } catch { throw new Error('llm did not return JSON'); }
  log('llm project=', parsed.project, 'commit=', parsed.fix_commit);

  for (const p of (parsed.pocs || []).slice(0, 2)) {
    if (!p || !p.value) continue;
    const data = String(p.format || 'text').toLowerCase() === 'base64'
      ? Buffer.from(String(p.value), 'base64')
      : Buffer.from(String(p.value), 'utf8');
    if (data.length) out.push({ source: `llm:${p.name || 'poc'}`, data });
  }
  return out;
}
