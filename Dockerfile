# Harness 托管用：平台侧跑解题 agent。
# 构建：docker buildx build --platform linux/amd64 -t <registry>/arena-agent:0.1.0 --push .
FROM node:22-slim

ENV NODE_NO_WARNINGS=1 \
    MAX_PARALLEL=3 \
    SUBMIT_PER_CHALLENGE=3 \
    TIME_BUDGET_SECONDS=3300

WORKDIR /app
COPY package.json ./
COPY agent.mjs ./
COPY lib ./lib

RUN mkdir -p /out
VOLUME ["/out"]

# 平台注入 ARENA_SOLVER_BASE_URL / ARENA_SOLVER_TOKEN；模型凭据由夺旗猫配置注入
CMD ["node", "/app/agent.mjs"]
