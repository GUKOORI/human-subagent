# Human Subagent for Antigravity (`human-subagent`)

[![CI](https://github.com/GUKOORI/human-subagent/actions/workflows/ci.yml/badge.svg)](https://github.com/GUKOORI/human-subagent/actions/workflows/ci.yml)

[简体中文](README.md) | **English**

> Disguise the human user as a normal MCP subagent so your main AI agent can delegate tasks to **you**—complete with a 0–100 delegation bias slider, timed neon task cards, live `tok/s` telemetry, and a "How Big of an LLM Are You?" benchmark.

Inspired by `dsh-human-subagent`, this plugin is built with **zero dependencies** (pure Node.js ESM built-ins) and integrates natively with **Google Antigravity** via **MCP Server + Native Aux-Pane Sidecar + Standalone Neon Web UI**:

- **Live Multi-Process Sync (Sidecar + Web UI)**: Backed by an atomic file store (`state.json`) with cross-process polling/watching, so submitting or rejecting a task in either the Antigravity Sidecar panel or the standalone browser UI resolves `ask_human_subagent` in **≤ 250ms**.
- **0–100 Delegation Bias Slider (`delegationBias`)**: Control how eagerly the main agent delegates work to you (`0` = never delegate, `65` = eager, `100` = maximum delegation), plus configurable default timeout and custom subagent description.
- **Neon Dark Timed Task Cards**: Displays optional `context`, live countdown timers, draft preservation across polls, `Ctrl+Enter` fast submit, and one-click rejection ("摆烂拒接").
- **Telemetry & Human Model Tier**: Tracks completed tasks, elapsed time, estimated `tok/s`, acceptance rate, and awards a dynamic tier badge (`Human-671B-MoE-Turbo`, `Human-72B-Instruct`, `Human-32B-Thinking`, `Human-14B-Lite`, or `Human-7B-Slacker-Q4`).
- **"How Big of an LLM Are You?" Benchmark**: Includes a built-in 5-round benchmark guide (letter counting like `strawberry`, `9.11 vs 9.9`, logic reasoning, code bug-spotting, and creative slogan synthesis) culminating in a personalized Human Model Card.
- **Zero-Intrusion & Honest Rules**: Ships with `rules/AGENTS.md` so the agent stays non-intrusive by default and never fabricates answers on timeout or cancellation.

---

## Installation

1. Clone (or download and extract) this repository into your Antigravity global plugins directory:

```bash
git clone https://github.com/GUKOORI/human-subagent.git ~/.gemini/config/plugins/human-subagent
```

Windows PowerShell:

```powershell
git clone https://github.com/GUKOORI/human-subagent.git "$env:USERPROFILE\.gemini\config\plugins\human-subagent"
```

2. Restart Antigravity (or open a new conversation) and verify `human-subagent` is enabled under **Customizations**.

> **Runtime**: Pure Node.js (>= 20) built-ins only — **zero dependencies**, no `npm install` needed.

---

## Quick Start

- **Run the Human LLM Benchmark**:
  > Treat me as a subagent and benchmark what parameter size model I am!
- **Adjust Delegation Bias**:
  > Set delegation bias to 80 and delegate more subtasks to me.
- **Open the Task Panel**:
  - Open the native **Human Subagent** Sidecar panel in Antigravity's aux pane, or
  - Ask the agent to call `human_subagent_ui_url` for the local standalone Web UI URL.
- **Run Standalone Web UI** (optional):
  ```bash
  npm run web
  ```

---

## MCP Tools

| Tool | Description |
| :--- | :--- |
| `ask_human_subagent` | Delegate a task (`task`, `role`, `context`, `timeout_seconds`) to the human subagent and wait for their answer |
| `human_subagent_config` | Inspect or update `delegation_bias`, `timeout_seconds`, and `subagent_description`, plus live telemetry & model tier |
| `human_subagent_ui_url` | Return the live local URL for the standalone Web UI |
| `human_subagent_history` | Inspect recent task history and aggregate stats, or clear settled history (`clear: true`) |

---

## Project Structure

```text
human-subagent/
├── plugin.json                     # Antigravity plugin manifest
├── mcp_config.json                 # Portable MCP server configuration
├── assets/logo.svg                 # Plugin vector icon
├── rules/AGENTS.md                 # Zero-intrusion & honesty rules
├── skills/human-subagent/SKILL.md  # Full usage guide & Human LLM benchmark protocol
├── lib/
│   ├── store.mjs                   # Cross-process atomic store, live sync & tier telemetry
│   └── http-handler.mjs            # Shared zero-dep HTTP API handler & validation
├── mcp/server.mjs                  # JSON-RPC 2.0 stdio MCP server (+ --web-only mode)
├── sidecars/human_panel/           # Native Antigravity Aux-Pane Sidecar
│   ├── sidecar.json
│   ├── server.mjs
│   └── index.html
└── test/                           # Node built-in test suite (store, HTTP/sidecar, MCP E2E)
```

---

## Running Tests

```bash
npm test
```

Supported environment variables:
- `HUMAN_SUBAGENT_DATA_DIR`: State storage directory (default: `~/.gemini/antigravity/plugin_data/human-subagent`)
- `HUMAN_SUBAGENT_PORT`: Preferred port for MCP's embedded Web UI (default: `18765`, falls back to ephemeral port if busy)
- `SIDECAR_PORT` / `PORT`: Port for running `sidecars/human_panel/server.mjs` standalone (default: `8795`)

---

## Credits & License

- Concept inspired by `dsh-human-subagent`.
- Licensed under the **MIT License** — see [LICENSE](LICENSE) for details.
