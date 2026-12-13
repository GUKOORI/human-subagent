# 让用户当子 Agent · Human Subagent for Antigravity (`human-subagent`)

[![CI](https://github.com/GUKOORI/human-subagent/actions/workflows/ci.yml/badge.svg)](https://github.com/GUKOORI/human-subagent/actions/workflows/ci.yml)

**简体中文** | [English](README.en.md)

> 让主 Agent 通过带计时的任务卡片把任务派发给你（用户），由你作为子 Agent 提交答复或交回任务。

本插件 1:1 移植自 [cancanqiqi/dsh-human-subagent](https://github.com/cancanqiqi/dsh-human-subagent)（MIT © 2025 惨戚），采用**纯零依赖 Node.js（ESM）**打造，完整接入 **Google Antigravity** 的 **PreInvocation Hook + MCP Server + 原生 Sidecar 面板 + 独立 Web UI**：

- **动态 `PreInvocation` 提示词注入**：自动根据当前 `delegationBias`（`0` 关闭 / `1–24` 低 / `25–59` 平衡 / `60–84` 偏高 / `85–100` 极高反转默认）与 `subagentDescription` 向主 Agent 注入上下文指导；`0` 且描述为空时零注入、零开销。
- **单选预设与自定义回答（`choices`）**：支持 2–8 个互异预设选项单选，并自动追加 **「其他（自定义回答）」**；选中选项一键提交，选「其他」才展开输入框。
- **任务附图与全屏放大预览（`images`）**：支持最多 4 张附图（`latest-image:N` 自动关联会话上传图片，或经过校验的本地图片路径；拒绝 HTTPS 链接与数据 URI），点击缩略图弹出 `<dialog>` 大图，按 `Esc` 关闭。
- **4 套原版场景预设 + 扩展测评预设**：设置页内置 **「设备协助」「主动学习」「澄清需求」「方案复核」** 四套原版预设（另附「人类小模型测评」扩展预设）；选中预设仅替换草稿，可自由编辑，点「保存」后下一步生效。
- **默认无限等待 + 冷静克制的原生卡片质感**：默认 `delegationBias = 50`、`timeoutSeconds = 0`（正向 `mm:ss` 计时，不再动不动超时催命），自适应深浅色主题，原生侧边栏与独立浏览器 Web UI 双端原子落盘实时同步。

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

## 配置说明

在 Antigravity 侧边栏打开 **「人类子 Agent」** 面板 → 切换到 **「设置」** 标签页，或直接让主 Agent 调用 `human_subagent_config`：

| 配置项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `delegationBias` | `50` | 派发倾向（0–100）。`0` 关闭主动委派；`1–24` 低；`25–59` 平衡；`60–84` 偏高；`85–100` 极高（反转默认分工，先委派再执行）。 |
| `timeoutSeconds` | `0` | 等待答复的秒数上限。`0` 表示一直等待（卡片显示正向 `mm:ss` 计时）。 |
| `subagentDescription` | 空 | 写入主 Agent 上下文的子 Agent 描述（最多 2,000 字符），留空使用默认设定。支持一键载入 4 套原版预设。 |

---

## MCP 工具列表

| 工具名 | 说明 |
| :--- | :--- |
| `ask_human_subagent` | 向人类子 Agent 派发独立任务（支持 `task`、`context`、`choices`、`images`、`role`、`timeout_seconds`）并等待结果 |
| `human_subagent_config` | 查看或更新 `delegation_bias`、`timeout_seconds`、`subagent_description` 或一键应用 `preset` |
| `human_subagent_ui_url` | 获取独立 Web UI 的本地监听地址（默认 `http://127.0.0.1:18765`，冲突自动换端口） |
| `human_subagent_history` | 查看最近任务历史与聚合统计（交卷数、接单率、均耗时、均 `tok/s`），支持 `clear: true` 清空 |

---

## 目录结构

```text
human-subagent/
├── plugin.json                     # Antigravity 插件清单
├── mcp_config.json                 # 便携式 MCP Server 配置
├── hooks.json                      # PreInvocation 动态提示词注入与上传图捕获钩子
├── assets/logo.svg                 # 插件矢量图标
├── rules/AGENTS.md                 # 零侵入与诚实处理规则
├── skills/human-subagent/SKILL.md  # 完整使用指南与场景说明
├── lib/
│   ├── guidance.mjs                # 四档 biasGuidance、delegateFirstContext 与 4+1 预设
│   ├── store.mjs                   # 跨进程原子持久化存储、choices/images 校验与监听同步
│   └── http-handler.mjs            # 共享零依赖 HTTP API 路由（含安全图片端点）
├── scripts/hook-runner.mjs         # Antigravity PreInvocation 钩子执行器
├── mcp/server.mjs                  # JSON-RPC 2.0 stdio MCP Server（兼容 --web-only）
├── sidecars/human_panel/           # Antigravity 原生 Sidecar 侧边栏面板
│   ├── sidecar.json
│   ├── server.mjs
│   └── index.html
└── test/                           # Node 内置测试套件（Store / HTTP Sidecar / Hook / MCP E2E）
```

---

## 本地测试与调试

```bash
npm test          # 运行全部单元与端到端测试
npm run web       # 独立启动 Web UI（默认 http://127.0.0.1:18765）
npm run sidecar   # 独立调试 Sidecar 面板（默认 http://127.0.0.1:8795）
```

---

## 致谢与开源许可

- 核心设计、四档委派引导、4 套场景预设与卡片交互 1:1 移植自 [cancanqiqi/dsh-human-subagent](https://github.com/cancanqiqi/dsh-human-subagent)（原作者 惨戚 `cancanqiqi`，MIT License）。
- 本项目遵循 **MIT License** 开源，详见 [LICENSE](LICENSE)。
