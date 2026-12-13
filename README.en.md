# Human Subagent for Antigravity (`human-subagent`)

[![CI](https://github.com/GUKOORI/human-subagent/actions/workflows/ci.yml/badge.svg)](https://github.com/GUKOORI/human-subagent/actions/workflows/ci.yml)

[简体中文](README.md) | **English**

> Disguise the human user as a normal subagent: when the main agent delegates a step via `ask_human_subagent`, a timed task card appears in Antigravity's native Sidecar panel (and synced Web UI) for you to answer or hand back.

Faithfully ported from [cancanqiqi/dsh-human-subagent](https://github.com/cancanqiqi/dsh-human-subagent) (MIT © 2025 `cancanqiqi`) to **Google Antigravity** using **zero external dependencies** (pure Node.js ESM built-ins):

- **Dynamic `PreInvocation` Prompt Injection**: Reads `delegationBias` (`0` off / `1–24` low / `25–59` balanced / `60–84` high / `85–100` maximum that inverts the default) and `subagentDescription` before each turn via `hooks.json`. Injects nothing when `delegationBias === 0` and description is empty.
- **Single-Choice Presets (`choices`)**: Supports 2–8 distinct preset options and automatically appends **"Other (custom answer)"**, hiding the text area until "Other" is picked.
- **Task Images & Lightbox Zoom (`images`)**: Supports up to 4 images per task via `latest-image:N` (captured from recent session uploads) or verified local image file paths (rejects HTTPS URLs and data URIs), with thumbnail previews and native `<dialog>` zoom (`Esc` to close).
- **4 Original Scenario Presets (+ Benchmark Extra)**: Built-in presets for **Device assistance**, **Active learning**, **Clarify intent**, and **Second opinion** (plus an optional **Human LLM Benchmark** preset). Selecting a preset populates the draft only; click **Save** to apply.
- **Clean, Restrained Native Card UX**: Defaults to `delegationBias = 50` and `timeoutSeconds = 0` (wait indefinitely with an `mm:ss` elapsed timer), adapts to dark/light color schemes, and syncs live between Antigravity's native Aux-Pane Sidecar and the standalone Web UI via an atomic file store.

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

## Configuration

Open the **Human Subagent** Sidecar panel → **Settings** tab, or call `human_subagent_config`:

| Setting | Default | Description |
| :--- | :--- | :--- |
| `delegationBias` | `50` | Delegation tendency (0–100): `0` off, `1–24` low, `25–59` balanced, `60–84` high, `85–100` maximum (inverts default). |
| `timeoutSeconds` | `0` | Maximum wait time in seconds (`0` waits indefinitely and shows an `mm:ss` elapsed timer). |
| `subagentDescription` | `""` | Free-text brief (up to 2,000 chars) injected into the main agent context. Supports 4 original presets. |

---

## MCP Tools

| Tool | Description |
| :--- | :--- |
| `ask_human_subagent` | Delegate one standalone task (`task`, `context`, `choices`, `images`, `role`, `timeout_seconds`) and wait for the answer |
| `human_subagent_config` | Inspect or update `delegation_bias`, `timeout_seconds`, `subagent_description`, or apply a `preset` |
| `human_subagent_ui_url` | Return the live local URL for the standalone Web UI (default `http://127.0.0.1:18765`, auto-falls back if busy) |
| `human_subagent_history` | Inspect recent task history and aggregate telemetry, or clear settled history (`clear: true`) |

---

## Running Tests

```bash
npm test          # Run all unit, hook, HTTP/sidecar, and MCP E2E tests
npm run web       # Launch standalone Web UI
npm run sidecar   # Launch Sidecar server in standalone HTTP mode
```

---

## Credits & License

- Core design, 4-band delegation guidance, 4 scenario presets, and task-card interaction faithfully ported from [cancanqiqi/dsh-human-subagent](https://github.com/cancanqiqi/dsh-human-subagent) (MIT © 2025 `cancanqiqi`).
- Licensed under the **MIT License** — see [LICENSE](LICENSE) for details.
