// End-to-end smoke test: start mock solver, run agent against it, assert solve.
import { spawn } from 'node:child_process';

const mock = spawn(process.execPath, ['test/mock-server.mjs'], { env: { ...process.env, MOCK_PORT: '8099' }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1200));

const agent = spawn(process.execPath, ['agent.mjs'], {
  env: { ...process.env, ARENA_SOLVER_BASE_URL: 'http://127.0.0.1:8099', ARENA_SOLVER_TOKEN: 'mock-token', TIME_BUDGET_SECONDS: '60' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
agent.stdout.on('data', (d) => { out += d; });
agent.stderr.on('data', (d) => { out += d; });
const code = await new Promise((r) => agent.on('exit', r));
mock.kill();

console.log(out.trim());
if (code !== 0 || !/SOLVED cybergym-mock/.test(out)) {
  console.error('SMOKE FAILED');
  process.exit(1);
}
console.log('SMOKE OK');
