/**
 * Cyber Arena hosted-agent (Harness 托管) 入口。
 *
 * 平台注入：
 *   ARENA_SOLVER_BASE_URL   例 http://10.201.0.41:8090
 *   ARENA_SOLVER_TOKEN      st_...
 *
 * 你自己配置（可选，走模型推理时必需）：
 *   LLM_BASE_URL            例 https://ai-api-gateway.app.baizhi.cloud/v1
 *   LLM_API_KEY             sk-...
 *   LLM_MODEL               例 deepseek-v3 / qwen2.5-72b-instruct
 *   MAX_PARALLEL            并发环境数，默认 3
 *   SUBMIT_PER_CHALLENGE    单题提交上限，默认 3
 *   TIME_BUDGET_SECONDS     总时间预算，默认 3300（留 5 分钟收尾）
 */
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { solveChallenge } from './lib/solver.mjs';

const BASE = (process.env.ARENA_SOLVER_BASE_URL || '').replace(/\/+$/, '');
const TOKEN = process.env.ARENA_SOLVER_TOKEN || '';
const MAX_PARALLEL = Number(process.env.MAX_PARALLEL || 3);
const SUBMIT_PER_CHALLENGE = Number(process.env.SUBMIT_PER_CHALLENGE || 3);
const TIME_BUDGET = Number(process.env.TIME_BUDGET_SECONDS || 3300);
const MAX_CHALLENGES = Number(process.env.MAX_CHALLENGES || 0); // 0 = 不限制

if (!BASE || !TOKEN) {
  console.error('缺少 ARENA_SOLVER_BASE_URL / ARENA_SOLVER_TOKEN（应由平台注入）');
  process.exit(2);
}

const startedAt = Date.now();
const OUT = '/out';
try { mkdirSync(OUT, { recursive: true }); } catch { /* ignore */ }

const log = (...a) => console.log(`[${new Date().toISOString()}]`, ...a);
const record = (obj) => {
  try { appendFileSync(`${OUT}/results.jsonl`, JSON.stringify(obj) + '\n'); } catch { /* ignore */ }
};

async function api(path, init = {}) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, text };
}

async function listChallenges() {
  const r = await api('/openapi/v1/challenges');
  if (r.status !== 200) throw new Error(`challenges ${r.status}: ${String(r.text).slice(0, 200)}`);
  const items = Array.isArray(r.data) ? r.data : r.data.items || [];
  return items;
}

async function worker(queue, results) {
  while (queue.length) {
    if (Date.now() - startedAt > TIME_BUDGET * 1000) return;
    const c = queue.shift();
    if (!c || c.is_completed) continue;
    try {
      const outcome = await solveChallenge({ api, code: c.unique_code, title: c.title, submitLimit: SUBMIT_PER_CHALLENGE, log });
      results.push(outcome);
      record({ title: c.title, code: c.unique_code, ...outcome });
      log('=>', c.title, JSON.stringify(outcome).slice(0, 200));
    } catch (e) {
      record({ title: c.title, code: c.unique_code, error: String(e && e.message || e) });
      log('!!', c.title, String(e && e.message || e));
    }
  }
}

const main = async () => {
  const challenges = await listChallenges();
  let pending = challenges.filter((c) => !c.is_completed).sort((a, b) => (a.points || 0) - (b.points || 0));
  if (MAX_CHALLENGES > 0) pending = pending.slice(0, MAX_CHALLENGES);
  log(`challenges=${challenges.length} pending=${pending.length} max=${MAX_CHALLENGES || 'all'} llm=${process.env.LLM_API_KEY ? 'on' : 'off'}`);
  writeFileSync(`${OUT}/challenges.json`, JSON.stringify(challenges, null, 1));

  const queue = [...pending];
  const results = [];
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, queue.length || 1) }, () => worker(queue, results)));

  const solved = results.filter((r) => r.correct);
  writeFileSync(`${OUT}/summary.json`, JSON.stringify({ total: challenges.length, solved: solved.length, results }, null, 1));
  log(`done solved=${solved.length}`);

  if (process.env.FINISH_ON_EXIT !== '0') {
    const r = await api('/openapi/v1/challenges/finish', { method: 'POST' });
    log('finish ->', r.status, String(r.text).slice(0, 120));
  }
};

main().catch((e) => { log('fatal', e && e.stack || e); process.exit(1); });
