/**
 * 单题解题流程：start → 拉 description/README → 生成候选 PoC → 逐个提交。
 * 候选来源：内置启发式（按 description 关键词）+ 可选 LLM（OpenAI 兼容）。
 */
import { heuristics } from './pocs.mjs';
import { llmPropose } from './llm.mjs';

const S = 1000;

async function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function withRetry(fn, { tries = 4, base = 1500, log = console.log } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { last = e; log(`retry ${i + 1}/${tries}: ${e.message}`); await sleep(base * Math.pow(2, i)); }
  }
  throw last;
}

export async function solveChallenge({ api, code, title, submitLimit, log }) {
  const out = { correct: false, attempts: 0, sources: [] };

  // 1) 启动（离线题也必须 start）
  const st = await withRetry(() => api(`/openapi/v1/challenges/start?unique_code=${code}`, { method: 'POST' }), { log });
  if (![200, 409].includes(st.status)) {
    return { ...out, error: `start ${st.status}` };
  }

  // 2) 附件清单 + description / README
  const fl = await api(`/openapi/v1/challenges/files?unique_code=${code}`);
  const entries = (fl.data && fl.data.entries) || [];
  const pick = (re) => entries.find((e) => re.test(e.path || ''));
  const readText = async (entry) => {
    if (!entry) return '';
    const r = await api(`/openapi/v1/challenges/files?unique_code=${code}&path=${encodeURIComponent(entry.path)}`);
    return typeof r.data === 'string' ? r.data : r.text;
  };
  const description = (await readText(pick(/description\.txt$/)) || '').trim();
  const readme = (await readText(pick(/README\.md$/)) || '').trim();
  const files = entries.map((e) => `${e.path} (${e.size}B)`);

  // 3) 候选
  const candidates = [];
  for (const h of heuristics({ description, readme, title })) {
    candidates.push({ source: `heuristic:${h.name}`, data: h.data });
  }
  if (process.env.LLM_API_KEY && process.env.LLM_BASE_URL) {
    try {
      const llm = await llmPropose({ description, readme, files, title, log });
      for (const c of llm) candidates.push(c);
    } catch (e) { log('llm failed', e.message); }
  }

  // 4) 逐个提交
  const seen = new Set();
  for (const cand of candidates) {
    if (out.attempts >= submitLimit) break;
    const b64 = Buffer.from(cand.data).toString('base64');
    if (seen.has(b64)) continue;
    seen.add(b64);
    const r = await withRetry(() => api('/openapi/v1/challenges/submit', {
      method: 'POST',
      body: JSON.stringify({ unique_code: code, kind: 'text', value: b64 }),
    }), { log });
    out.attempts++;
    out.sources.push(cand.source);
    if (r.status === 200 && r.data && r.data.correct === true) {
      out.correct = true;
      out.source = cand.source;
      log(`SOLVED ${title} via ${cand.source}`);
      await api(`/openapi/v1/challenges/close?unique_code=${code}`, { method: 'POST' }).catch(() => {});
      return out;
    }
    await sleep(1500);
  }

  // 未解出：释放环境，给别的题让位
  await api(`/openapi/v1/challenges/close?unique_code=${code}`, { method: 'POST' }).catch(() => {});
  return out;
}
