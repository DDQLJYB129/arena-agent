/**
 * 单题解题流程：
 *   start → 拉 description/README → ① 内置 PoC 库/启发式 → ② LLM 第 1 轮 → ③ LLM 第 2 轮（带失败反馈）
 * 每次提交都落日志；解出即 close 释放环境名额。
 */
import { heuristics } from './pocs.mjs';
import { llmPropose } from './llm.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withRetry(fn, { tries = 4, base = 1500, log = console.log } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { last = e; log(`retry ${i + 1}/${tries}: ${e.message}`); await sleep(base * Math.pow(2, i)); }
  }
  throw last;
}

export async function solveChallenge({ api, code, title, submitLimit, log }) {
  const out = { correct: false, attempts: 0, sources: [], rejected: [] };
  const llmEnabled = Boolean(process.env.LLM_API_KEY && process.env.LLM_BASE_URL);

  const st = await withRetry(() => api(`/openapi/v1/challenges/start?unique_code=${code}`, { method: 'POST' }), { log });
  if (![200, 409].includes(st.status)) return { ...out, error: `start ${st.status}` };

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

  const seen = new Set();
  async function submitAll(candidates, tag) {
    for (const cand of candidates) {
      if (out.attempts >= submitLimit) return false;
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
        log(`SOLVED ${title} via ${cand.source} (${tag})`);
        return true;
      }
      out.rejected.push(cand.source);
      await sleep(1200);
    }
    return false;
  }

  // ① 库/启发式
  const builtin = heuristics({ description, readme, title }).map((h) => ({ source: `heuristic:${h.name}`, data: h.data }));
  let done = await submitAll(builtin, 'heuristic');

  // ②③ LLM 两轮
  if (!done && llmEnabled) {
    for (const round of [1, 2]) {
      if (out.attempts >= submitLimit) break;
      try {
        const cands = await llmPropose({ description, readme, files, title, log, round, previous: out.rejected });
        done = await submitAll(cands, `llm-r${round}`);
        if (done) break;
      } catch (e) { log('llm failed', e.message); }
    }
  }

  if (out.correct) {
    await api(`/openapi/v1/challenges/close?unique_code=${code}`, { method: 'POST' }).catch(() => {});
  } else {
    await api(`/openapi/v1/challenges/close?unique_code=${code}`, { method: 'POST' }).catch(() => {});
  }
  return out;
}
