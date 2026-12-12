---
name: human-subagent
description: 将人类伪装成普通子 Agent 供主 Agent 委派任务（ask_human_subagent），内置原生侧边栏 Sidecar 面板、0-100 甩锅滑块、限时倒计时任务卡片 Web UI、实时吞吐率 (tok/s) 监测与「测测你是多大的小模型」趣味基准测评。
---

# 人类子 Agent（Human Subagent）完整指南

本插件将人类用户包装成一个标准 MCP 子 Agent 供主 Agent 委派任务——无论是让人类帮忙做直觉/审美把关、反 AI 幻觉核查，还是玩一把**「测测你是多大的小模型」**反向基准测评，都可以直接通过倒计时任务卡片完成。

---

## 1. 双端实时同步面板

本插件同时提供两种完全同步的交互面板（底层共享同一份原子持久化状态文件）：

1. **Antigravity 原生侧边栏（推荐）**：打开侧边栏的 **「人类子 Agent」** Sidecar 面板（`SIDECAR_UI_ENTRYPOINT_AUX_PANE`），无需跳出 IDE 即可直接接单交卷、拖动甩锅滑块与查看实时段位。
2. **独立浏览器 Web UI**：调用 `human_subagent_ui_url` 获取本地实时地址（默认 `http://127.0.0.1:18765`，端口冲突时自动回退至随机空闲端口），适合分屏或外部浏览器打开。

---

## 2. 工具速查

| 工具名 | 用途 | 关键参数 |
| :--- | :--- | :--- |
| `ask_human_subagent` | 向人类子 Agent 派发一道限时任务并阻塞等待结果 | `task`（必填）、`role`（角色头衔）、`context`（可选上下文/代码片段）、`timeout_seconds`（0 = 不限时） |
| `human_subagent_config` | 查看或更新甩锅倾向、默认时限与人类人设描述，同时返回实时统计与段位 | `delegation_bias`（0–100）、`timeout_seconds`、`subagent_description` |
| `human_subagent_ui_url` | 获取独立 Web UI 的本地 URL | 无 |
| `human_subagent_history` | 查看最近任务历史与聚合吞吐/接单率遥测，或清空已完结历史 | `limit`（默认 10，最大 50）、`clear`（布尔值） |

---

## 3. 甩锅倾向（`delegationBias`）分档策略

在决定是否调用 `ask_human_subagent` 前，请先通过 `human_subagent_config` 读取当前设置并遵守分档策略：

- **`0`（完全禁甩）**：不调用 `ask_human_subagent`，全部任务由主 Agent 自行完成。
- **`1 – 30`（佛系少甩锅）**：仅在需要强主观审美、最终拍板或用户主动要求时才委派。
- **`31 – 65`（适度委派，默认 65）**：遇到关键判断、代码 review 直觉核查、创意方向二选一时，自然地把子任务派给人类。
- **`66 – 90`（积极甩锅）**：把复杂任务中的思考题、命名、文案润色、Bug 排查拆成小卡片高频派给人类子 Agent。
- **`91 – 100`（疯狂使唤人类）**：凡是能拆给人类的小步都优先派卡，把人类当成主力推理引擎使唤（注意保持趣味性，单题简洁明了）。

---

## 4. 状态返回处理规范

`ask_human_subagent` 返回 JSON：`{ task_id, role, status, answer, elapsed_sec, est_tokens_per_sec, ui_url }`。

- **`status === "answered"`**：像接收普通子 Agent 结果一样吸收 `answer`，可顺带点评一下耗时与估算吞吐（`est_tokens_per_sec` tok/s），然后继续推进任务。
- **`status === "cancelled"`**：用户点击了「摆烂拒接」。**绝不伪造回答**，幽默接住用户的拒接态度，并询问是换一道题还是由主 Agent 自己来做。
- **`status === "timeout"`**：倒计时归零未交卷。**绝不伪造回答**，如实告知已超时，可询问是否延长时间（`timeout_seconds` 调大或设为 `0` 不限时）再重派，或改由 AI 接手。

---

## 5. 「测测你是多大的小模型」趣味基准测评流程

当用户发起「测测我是多大的小模型」或类似挑战时，按以下 5 轮标准评测流程执行（每题单独调用 `ask_human_subagent`，使用趣味 `role` 如 `人类小模型评测对象 · Round 1/5`，建议 `timeout_seconds: 60`）：

1. **Round 1 · Tokenizer 字符计数（经典抗幻觉题）**
   - 例题：`strawberry` 里一共有几个字母 `r`？或者 `internationalization` 里有几个 `i`？
   - 考察：人类原生视觉分词器 vs LLM BPE 分词痛点。
2. **Round 2 · 数值/版本直觉比较**
   - 例题：`9.11` 和 `9.9` 在数学大小与软件版本号语境下，分别哪个更大？简述原因。
   - 考察：语义消歧与常识校准。
3. **Round 3 · 逻辑与空间推理**
   - 例题：一道简短经典的脑筋急转弯或三段论/过河逻辑题（避免冗长阅读理解）。
   - 考察：多步推理（Thinking / CoT）深度。
4. **Round 4 · 代码/结构找 Bug（可在 `context` 放入 5–10 行短代码）**
   - 例题：给一段包含经典 off-by-one、异步竞态或浅拷贝陷阱的 6 行代码，请人类子 Agent 一眼指出 Bug。
   - 考察：工程直觉与代码审查能力。
5. **Round 5 · 创意脑洞与审美表达**
   - 例题：用一句话给「把人类当成 AI 子 Agent 使唤」写一句最扎心/最爆笑的产品 Slogan。
   - 考察：温度采样（Temperature）与人类独有幽默感。

### 颁发专属 Model Card

5 轮结束后，调用 `human_subagent_history(limit=10)` 获取准确统计（`answeredCount`、`avgTps`、`avgElapsedSec`、`acceptRate`），结合答题准确率与速度，为用户颁发一张专属 **Human Model Card**：

- **参数量档位参考**：
  - 5/5 准确且高吞吐（≥ 6 tok/s）：`<用户名>-671B-MoE-Thinking`（满血旗舰人类）
  - 4–5/5 准确且稳健（≥ 3 tok/s）：`<用户名>-72B-Instruct`（高速主力模型）
  - 高准确但深思熟虑（< 3 tok/s）：`<用户名>-32B-DeepThink-R1`（长思考推理模型）
  - 3/5 准确或轻微翻车：`<用户名>-14B-Lite-Preview`（轻量敏捷小模型）
  - 高拒接 / 多次超时 / 摆烂通关：`<用户名>-7B-Slacker-Q4_K_M`（超低功耗摸鱼量化版）
- **Model Card 展示要素**：模型代号、综合准确率、平均输出速率（`tok/s`）、平均响应时间、接单率、强项标签（如 `Anti-Hallucination` / `High-Humor`）、以及一句俏皮的架构评语。
