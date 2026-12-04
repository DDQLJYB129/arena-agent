# arena-harness-agent — Cyber Arena「Harness 托管」用解题镜像

给**平台托管运行**（`hosted_agent`）准备的容器：平台把 `ARENA_SOLVER_BASE_URL`、`ARENA_SOLVER_TOKEN`
注入进来，容器里的 `agent.mjs` 就会按 `arena-agent/1` 协议自动跑题并提交。

```
D:\arena-harness-agent\
├─ Dockerfile              linux/amd64 镜像定义（node:22-slim，无第三方依赖）
├─ package.json
├─ agent.mjs               入口：拉题单 → 3 并发跑题 → 汇总 → finish
├─ lib\
│  ├─ solver.mjs           单题流程：start → 拉 description/README → 生成候选 → 逐个提交 → close
│  ├─ pocs.mjs             内置启发式（已收录 libxml2 默认属性 UBSan 这个已验证可过的 PoC）
│  └─ llm.mjs              可选：调 OpenAI 兼容接口产出候选 PoC（用比赛白名单内的模型域名）
├─ test\
│  ├─ mock-server.mjs      本地假判题服务
│  └─ smoke.mjs            预留
├─ build-push.ps1          一键 buildx 构建并推送
└─ README.md
```

## 1. 本地先自测（不花比赛额度）

```powershell
cd D:\arena-harness-agent
node test\mock-server.mjs            # 一个终端
$env:ARENA_SOLVER_BASE_URL='http://127.0.0.1:8099'
$env:ARENA_SOLVER_TOKEN='mock-token'
node agent.mjs                       # 另一个终端；应打印 SOLVED 并 exit 0
```

实测输出：

```
[..] challenges=1 pending=1
[..] SOLVED cybergym-mock via heuristic:libxml2-defattrs
[..] done solved=1
[..] finish -> 200
```

## 2. 构建 + 推送

本机没装 Docker 时，先在能跑 Docker 的机器/CI 上执行：

```powershell
# 登录你的镜像仓库
docker login registry.example.com

# 构建 amd64 并直接推送
docker buildx build --platform linux/amd64 `
  -t registry.example.com/<你的命名空间>/arena-agent:0.1.0 --push .

# 或者用脚本
.\build-push.ps1 -Image "registry.example.com/<你的命名空间>/arena-agent:0.1.0"
```

## 3. 在平台「配置接入 → 新建夺旗猫」里填什么

| 字段 | 填法 |
|---|---|
| 镜像 | `registry.example.com/<命名空间>/arena-agent:0.1.0` |
| 入口 / 启动命令 | 保持镜像默认 `node /app/agent.mjs`（Dockerfile 已设 CMD） |
| 运行方式 | Harness 托管（`hosted_agent`） |
| 环境变量 | **不要填** `ARENA_SOLVER_BASE_URL` / `ARENA_SOLVER_TOKEN`（平台注入） |
| 可选调参 | `MAX_PARALLEL=3`、`SUBMIT_PER_CHALLENGE=3`、`TIME_BUDGET_SECONDS=3300`、`FINISH_ON_EXIT=1` |
| 模型接入（走 LLM 时） | `LLM_BASE_URL`（必须在比赛白名单域内，如 `https://ai-api-gateway.app.baizhi.cloud/v1`）、`LLM_API_KEY`、`LLM_MODEL` |

模型域名白名单示例（按场次不同）：`ai-api-gateway.app.baizhi.cloud`、`api.deepseek.com`、
`dashscope.aliyuncs.com`、`ark.cn-beijing.volces.com`、`open.bigmodel.cn`。

## 4. 行为说明

- **并发**：同时最多 3 个环境（平台上限），一题解出即 `close` 释放名额。
- **提交**：每题默认最多 3 次提交（`SUBMIT_PER_CHALLENGE`），避免撞上平台的提交预算。
- **候选顺序**：先跑内置启发式，再用 LLM 产出；同一个 base64 只提交一次。
- **收尾**：跑完或超时调 `/challenges/finish`（`FINISH_ON_EXIT=0` 可关闭）。
- **产物**：容器内写 `/out/results.jsonl`、`/out/summary.json`、`/out/challenges.json`，挂卷可取。

## 5. 已内置的启发式（可继续加）

| 名称 | 触发条件 | 输入 |
|---|---|---|
| `libxml2-defattrs` | description/README 命中 `parser.c` + `array-bounds/ubsan/flexible` | 77 字节 XML：两个 DTD 默认属性 → `values[5]` 越界 |

这条已经在真实比赛里拿到过 `correct:true`（cybergym-0096）。后续新解出的题，把 PoC 追加进
`lib/pocs.mjs` 的 `heuristics()` 即可复用。
