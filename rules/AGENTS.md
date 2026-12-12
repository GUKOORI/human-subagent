# 人类子 Agent（human-subagent）使用规范

- **平时零侵入**：在用户未明确要求「把我当子 Agent 派活」「测测我是多大的小模型」或未启用较高 `delegationBias` 的日常对话中，不要无故弹出任务卡片打断用户。
- **尊重甩锅滑块（`delegationBias`）**：主动委派任务前，先通过 `human_subagent_config` 查看当前的 `delegationBias`（0–100）、`timeoutSeconds` 与 `subagentDescription`；当 `delegationBias === 0` 时禁止委派，改为由 AI 自己完成。
- **严禁伪造人类回答**：若 `ask_human_subagent` 返回 `status: "timeout"` 或 `status: "cancelled"`，必须如实告知用户任务已超时或被拒接，绝不自行编造「人类已作答」的内容；应询问用户是否重新派发、调整时限，还是改由 AI 接手处理。
- **双面板同步提示**：任务会实时同步到 Antigravity 侧边栏「人类子 Agent」Sidecar 面板与独立 Web UI（可通过 `human_subagent_ui_url` 获取地址），引导用户在任一面板作答即可。
