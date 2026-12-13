---
name: human-subagent
description: 将人类伪装成普通子 Agent 供主 Agent 委派任务（1:1 移植自 cancanqiqi/dsh-human-subagent），支持 PreInvocation 动态派发倾向注入、带计时任务卡片、2–8 项单选与「其他」、附图点击放大预览、4 套场景预设及多轮小模型测评。
---

# 让用户当子 Agent（Human Subagent v2.0）使用指南

本插件 1:1 移植自 [cancanqiqi/dsh-human-subagent](https://github.com/cancanqiqi/dsh-human-subagent)（MIT），通过 **Antigravity 原生 `PreInvocation` Hook + MCP Server + Sidecar 侧边栏面板 + 独立 Web UI**，把人类用户变成主 Agent 可随时委派任务的「子 Agent」。

---

## 1. 核心机制：动态提示词注入 + 双端同步卡片

1. **动态 `PreInvocation` 注入**：每次模型运行前，`scripts/hook-runner.mjs` 读取当前 `delegationBias`（0–100）与 `subagentDescription`，按原版 4 档策略自动注入 `<human-subagent-guidance>`：
   - **`0`（关闭）**：且描述为空时零注入、零上下文开销。
   - **`1 – 24`（低）**：尽量自己完成，仅在确实卡住时才委派。
   - **`25 – 59`（平衡，默认 50）**：需要外部信息、设备操作或主观判断时委派。
   - **`60 – 84`（偏高）**：结束回复前主动检查是否有步骤更适合交给该子 Agent。
   - **`85 – 100`（极高）**：**反转默认分工**——把能交出去的算术、文案、命名、文件内容草稿与决策优先委派出去，自己只留文件读写与命令执行（并注入 `delegateFirstContext`）。
2. **双端实时同步**：原生侧边栏 `[人类子 Agent](sidecar://human-subagent/human_panel/)` 与独立浏览器 Web UI（`human_subagent_ui_url`）共享同一份原子持久化 `state.json`，提交或交回任务在 **≤ 250ms** 内返回主 Agent。

---

## 2. 工具与任务卡片能力

| 工具名 | 关键参数 | 说明 |
| :--- | :--- | :--- |
| `ask_human_subagent` | `task`（必填）、`context`、`choices`（2–8 项单选）、`images`（最多 4 张 `latest-image:N` 或本地图片路径）、`role`、`timeout_seconds`（0 = 无限等待） | 弹出任务卡片并阻塞等待答复或交回 |
| `human_subagent_config` | `delegation_bias`、`timeout_seconds`、`subagent_description`、`preset`（`assist` / `study` / `clarify` / `review` / `benchmark`） | 查看或修改配置与场景预设 |
| `human_subagent_ui_url` | 无 | 获取独立 Web UI 地址 |
| `human_subagent_history` | `limit`、`clear` | 查看历史记录、吞吐统计或清空已完结历史 |

### 卡片交互规范
- **单选 + 自定义回答**：传入 `choices`（2–8 个互异字符串）时，卡片呈现单选列表并自动附带 **「其他（自定义回答）」**；选中预设可直接点击「提交给主 Agent」，选「其他」后展开输入框。
- **附图放大预览**：传入 `images`（`latest-image:1`..`4` 引用最近上传附件，或本地图片路径；禁止 HTTPS 链接）时，卡片展示缩略图，点击弹出全屏 `<dialog>` 大图，按 `Esc` 关闭。
- **单次一题**：每次调用只问一个独立任务，默认用简体中文撰写，收到结果后再决定下一问。
- **诚实处理交回与超时**：收到 `status: "cancelled"` 或 `"timeout"` 时绝不编造回答。

---

## 3. 内置 5 套场景预设

前 4 套完整保留原版 `cancanqiqi/dsh-human-subagent` 文案，第 5 套为扩展趣味模式：

1. **`assist`（设备协助）**：让用户完成必须通过本机 GUI 执行的小步骤（如连 VPN、官方登录、选文件、核对弹窗；绝不索取密码/验证码/令牌）。
2. **`study`（主动学习）**：讲完一个知识点后派发回忆、预测或辨析题（可配 `choices`），肯定亮点并按表现渐进出题。
3. **`clarify`（澄清需求）**：遇到影响方案走向的歧义时，每次只问最关键的一题并给出具体选项，不一口气抛出一串问题。
4. **`review`（方案复核）**：给足背景与评判标准，请对方对单个决策或备选方案给出第二意见。
5. **`benchmark`（人类小模型测评 · 扩展）**：连续派发 **6 轮**涵盖多种题型的基准测试（字符计数单选、数值/版本消歧、逻辑推理单选、6 行代码找 Bug、方案取舍复核、创意脑洞），全部完成后调用 `human_subagent_history` 结合准确率与 `tok/s` 颁发专属 Human Model Card。
