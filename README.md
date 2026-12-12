# 人类子 Agent · Human Subagent for Antigravity (`human-subagent`)

[![CI](https://github.com/GUKOORI/human-subagent/actions/workflows/ci.yml/badge.svg)](https://github.com/GUKOORI/human-subagent/actions/workflows/ci.yml)

**简体中文** | [English](README.en.md)

> 把人类伪装成普通子 Agent 供主 Agent 委派任务——反客为主，让 AI 给人类派活，顺便测测你是多大的小模型！

本插件灵感源自 `dsh-human-subagent`，采用**纯零依赖 Node.js（ESM）** 打造，原生集成 **Google Antigravity** 的 **MCP Server + Sidecar 侧边栏面板 + 独立暗夜霓虹 Web UI**：

- **原生侧边栏 & 独立 Web UI 实时双同步**：底层通过原子落盘共享状态文件（`state.json`），无论你在 Antigravity 侧边栏「人类子 Agent」面板还是浏览器 Web UI（默认 `http://127.0.0.1:18765`）作答或拒接，MCP 工具 `ask_human_subagent` 都能在 **≤ 250ms** 内即时收到结果。
- **0–100 甩锅滑块（`delegationBias`）**：自由调节主 Agent 向人类派活的积极程度（`0` = 完全禁甩，`65` = 积极甩锅，`100` = 疯狂使唤人类），并支持自定义默认限时与人类子 Agent 人设说明。
- **暗夜霓虹限时任务卡片**：支持展示上下文（`context`）、实时倒计时、草稿防丢、`Ctrl+Enter` 极速交卷与「摆烂拒接」。
- **实时遥测与人类小模型段位**：自动记录每道题的耗时与估算输出速率（`tok/s`），统计接单率、均速与动态段位徽章（如 `Human-671B-MoE-Turbo` / `Human-72B-Instruct` / `Human-32B-Thinking` / `Human-7B-Slacker-Q4`）。
- **「测测你是多大的小模型」趣味基准**：内置完整 5 轮经典 LLM 测评流程（数字母 `r`、`9.11 vs 9.9`、逻辑推理、代码找 Bug、创意脑洞），测完自动颁发专属 Human Model Card。
- **平时零侵入、绝不伪造答案**：内置 `rules/AGENTS.md` 规范，超时或拒接绝不编造人类回答。

---

## 安装方法

1. 将本仓库克隆（或下载解压）到 Antigravity 的全局插件目录：

```bash
git clone https://github.com/GUKOORI/human-subagent.git ~/.gemini/config/plugins/human-subagent
```

Windows PowerShell 示例：

```powershell
git clone https://github.com/GUKOORI/human-subagent.git "$env:USERPROFILE\.gemini\config\plugins\human-subagent"
```

2. 重启 Antigravity（或新开会话），在 **Customizations / 插件管理** 中确认 `human-subagent` 已启用。

> **运行环境**：纯 Node.js（>= 20）内置模块，**零第三方依赖**，无需 `npm install`。

---

## 快速上手

- **测测你是多大的小模型**：在对话中直接说：
  > 把我当成子 Agent 派个活，测测我是多大的小模型
- **调节甩锅倾向**：
  > 把甩锅滑块调到 80，接下来多派点任务给我干
- **打开面板**：
  - 点击 Antigravity 侧边栏中的 **「人类子 Agent」** Sidecar 面板；或
  - 让主 Agent 调用 `human_subagent_ui_url` 获取本地 Web UI 链接。
- **独立启动 Web UI 预览**（可选）：
  ```bash
  npm run web
  ```

---

## MCP 工具列表

| 工具名 | 说明 |
| :--- | :--- |
| `ask_human_subagent` | 向人类子 Agent 派发任务（支持 `task`、`role`、`context`、`timeout_seconds`）并阻塞等待结果 |
| `human_subagent_config` | 查看或更新 `delegation_bias`、`timeout_seconds`、`subagent_description`，返回实时遥测与段位 |
| `human_subagent_ui_url` | 获取独立 Web UI 的本地监听地址 |
| `human_subagent_history` | 查看最近任务历史与统计遥测，支持 `clear: true` 一键清空已完结历史 |

---

## 目录结构

```text
human-subagent/
├── plugin.json                     # Antigravity 插件清单
├── mcp_config.json                 # 便携式 MCP Server 配置
├── assets/logo.svg                 # 插件矢量图标
├── rules/AGENTS.md                 # 零侵入与反伪造规则
├── skills/human-subagent/SKILL.md  # 完整使用指南与「人类小模型」测评规程
├── lib/
│   ├── store.mjs                   # 跨进程原子持久化存储、监听同步与段位遥测
│   └── http-handler.mjs            # 共享零依赖 HTTP API 路由与输入校验
├── mcp/server.mjs                  # JSON-RPC 2.0 stdio MCP Server（兼容 --web-only）
├── sidecars/human_panel/           # Antigravity 原生 Sidecar 侧边栏面板
│   ├── sidecar.json
│   ├── server.mjs
│   └── index.html
└── test/                           # Node 内置测试套件（存储 / HTTP Sidecar / MCP E2E）
```

---

## 本地测试

```bash
npm test
```

可通过环境变量自定义数据目录与端口：
- `HUMAN_SUBAGENT_DATA_DIR`：状态文件目录（默认 `~/.gemini/antigravity/plugin_data/human-subagent`）
- `HUMAN_SUBAGENT_PORT`：MCP 内嵌 Web UI 首选端口（默认 `18765`，冲突自动回退至空闲端口）
- `SIDECAR_PORT` / `PORT`：Sidecar 独立调试模式端口（默认 `8795`）

---

## 致谢与开源许可

- 创意灵感源自 `dsh-human-subagent`。
- 本项目遵循 **MIT License** 开源，详见 [LICENSE](LICENSE)。
