import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { HumanSubagentStore, sanitizeTaskForClient } from '../lib/store.mjs';
import { createHttpHandler } from '../lib/http-handler.mjs';
import { DESCRIPTION_PRESETS, biasBandInfo, getPresetById } from '../lib/guidance.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_FILE = path.resolve(__dirname, '..', 'sidecars', 'human_panel', 'index.html');
const WEB_ONLY = process.argv.includes('--web-only');

function resolvePreferredPort() {
  const raw = process.env.HUMAN_SUBAGENT_PORT;
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) {
      return parsed;
    }
  }
  return 18765;
}

const PREFERRED_PORT = resolvePreferredPort();
const store = new HumanSubagentStore();
let livePort = PREFERRED_PORT;
let httpServer = null;

function readHtml() {
  return fs.readFileSync(HTML_FILE, 'utf8');
}

function startHttpServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer(createHttpHandler(store, { getHtml: readHtml }));
    httpServer = server;

    let retried = false;
    server.on('error', (err) => {
      if (!retried && PREFERRED_PORT !== 0) {
        retried = true;
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          livePort = typeof addr === 'object' && addr ? addr.port : PREFERRED_PORT;
          resolve(livePort);
        });
        return;
      }
      reject(err);
    });

    server.listen(PREFERRED_PORT, '127.0.0.1', () => {
      const addr = server.address();
      livePort = typeof addr === 'object' && addr ? addr.port : PREFERRED_PORT;
      resolve(livePort);
    });
  });
}

function sendRpc(obj) {
  if (process.stdout.writableEnded) return;
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function toolError(text) {
  return {
    content: [{ type: 'text', text: String(text) }],
    isError: true,
  };
}

function toolJson(obj) {
  return {
    content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }],
  };
}

const TOOLS = [
  {
    name: 'ask_human_subagent',
    description:
      "Delegate a piece of the current work to a subagent and wait for its result. The call returns once that subagent has finished the task, and its answer becomes this call's result. " +
      'This subagent works independently of your tools: it holds knowledge, access, and material that this environment does not, so hand it the part it is better placed to answer and keep the part that must happen here. ' +
      '默认用简体中文撰写任务、背景和选项；明确要求其他语言时除外。每次调用只提出一个独立任务或问题，不要把多项要求合并。收到结果后，再决定是否需要下一次调用。',
    inputSchema: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description:
            'The standalone task or question to hand to the subagent: what to produce and what the result should contain.',
        },
        context: {
          type: 'string',
          description:
            'Optional background that helps the subagent answer: constraints, code snippet, what was already tried, or what the answer will be used for.',
        },
        choices: {
          type: 'array',
          minItems: 2,
          maxItems: 8,
          items: { type: 'string', minLength: 1, maxLength: 240 },
          description:
            'Optional 2–8 distinct preset answers for single-choice tasks. A custom answer option ("其他（自定义回答）") is added automatically.',
        },
        images: {
          type: 'array',
          maxItems: 4,
          items: { type: 'string', maxLength: 4096 },
          description:
            'Optional up to 4 task images: use "latest-image:N" (1-based) to reference recently uploaded session images, or a verified local image file path. HTTPS URLs and data URIs are rejected.',
        },
        role: {
          type: 'string',
          description: "Optional display role label (e.g. '设备协助', '方案复核', '学习伙伴').",
        },
        timeout_seconds: {
          type: 'number',
          description: 'Optional wait timeout in seconds (0 = wait indefinitely; omitted uses configured timeoutSeconds).',
        },
      },
      required: ['task'],
    },
  },
  {
    name: 'human_subagent_config',
    description:
      'View or update delegationBias (0-100), timeoutSeconds (0 = wait indefinitely), subagentDescription (up to 2000 chars), or apply a built-in scenario preset (assist / study / clarify / review / benchmark).',
    inputSchema: {
      type: 'object',
      properties: {
        delegation_bias: {
          type: 'number',
          description: '0-100 delegation bias (0 = off, 1-24 = low, 25-59 = balanced, 60-84 = high, 85-100 = maximum/invert default).',
        },
        timeout_seconds: {
          type: 'number',
          description: 'Default wait limit in seconds (0 = wait indefinitely).',
        },
        subagent_description: {
          type: 'string',
          description: 'Free-text description injected into the main agent prompt (empty string clears back to default framing).',
        },
        preset: {
          type: 'string',
          enum: ['assist', 'study', 'clarify', 'review', 'benchmark'],
          description: 'Optional scenario preset ID to apply as subagentDescription.',
        },
      },
    },
  },
  {
    name: 'human_subagent_ui_url',
    description: 'Get the live URL of the standalone Human Subagent Web UI task card panel (also synced with the native Antigravity Sidecar panel).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'human_subagent_history',
    description:
      'Inspect recent Human Subagent task history and aggregate telemetry (answered count, average tok/s, accept rate, estimated tier), or clear settled history.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum number of recent tasks to return (default 10, max 50).',
        },
        clear: {
          type: 'boolean',
          description: 'If true, clear all settled (non-pending) history items before returning.',
        },
      },
    },
  },
];

async function handleToolCall(name, args = {}) {
  const safeArgs = args && typeof args === 'object' ? args : {};

  if (name === 'human_subagent_ui_url') {
    return {
      content: [
        {
          type: 'text',
          text: `http://127.0.0.1:${livePort}`,
        },
      ],
    };
  }

  if (name === 'human_subagent_config') {
    const patch = {};
    if (safeArgs.delegation_bias !== undefined) patch.delegationBias = safeArgs.delegation_bias;
    if (safeArgs.delegationBias !== undefined) patch.delegationBias = safeArgs.delegationBias;
    if (safeArgs.timeout_seconds !== undefined) patch.timeoutSeconds = safeArgs.timeout_seconds;
    if (safeArgs.timeoutSeconds !== undefined) patch.timeoutSeconds = safeArgs.timeoutSeconds;

    if (typeof safeArgs.preset === 'string' && safeArgs.preset.trim()) {
      const preset = getPresetById(safeArgs.preset);
      if (!preset) {
        return toolError(
          `Unknown preset "${safeArgs.preset}". Available presets: ${DESCRIPTION_PRESETS.map((p) => p.id).join(', ')}`,
        );
      }
      patch.subagentDescription = preset.description;
    }
    if (safeArgs.subagent_description !== undefined) patch.subagentDescription = safeArgs.subagent_description;
    if (safeArgs.subagentDescription !== undefined) patch.subagentDescription = safeArgs.subagentDescription;

    const config = Object.keys(patch).length > 0 ? store.updateConfig(patch) : store.getConfig();
    const { stats } = store.getSnapshot();
    return toolJson({
      url: `http://127.0.0.1:${livePort}`,
      config,
      bias_band: biasBandInfo(config.delegationBias),
      available_presets: DESCRIPTION_PRESETS.map((p) => ({ id: p.id, zh: p.zh, en: p.en })),
      stats,
    });
  }

  if (name === 'human_subagent_history') {
    let removed = 0;
    if (safeArgs.clear === true) {
      removed = store.clearHistory().removed;
    }
    const snap = store.getSnapshot();
    const rawLimit = Number(safeArgs.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.round(rawLimit))) : 10;
    return toolJson({
      url: `http://127.0.0.1:${livePort}`,
      cleared: removed,
      stats: snap.stats,
      tasks: snap.tasks.slice(0, limit),
    });
  }

  if (name === 'ask_human_subagent') {
    const taskText = typeof safeArgs.task === 'string' ? safeArgs.task.trim() : '';
    if (!taskText) {
      return toolError('Invalid argument: `task` must be a non-empty string.');
    }

    let item;
    try {
      item = store.createTask({
        task: taskText,
        role: typeof safeArgs.role === 'string' && safeArgs.role.trim() ? safeArgs.role.trim() : '人类子 Agent',
        context: typeof safeArgs.context === 'string' ? safeArgs.context : '',
        choices: safeArgs.choices,
        images: safeArgs.images,
        timeout_seconds: safeArgs.timeout_seconds,
      });
    } catch (err) {
      return toolError(`Failed to create task: ${err?.message || String(err)}`);
    }

    const settled = await store.waitForTask(item.id, { pollIntervalMs: 120 });
    const sanitized = sanitizeTaskForClient(settled);
    return toolJson({
      task_id: settled.id,
      role: item.role,
      status: settled.status,
      answer: settled.answer,
      choice_index: settled.selectedChoiceIndex ?? null,
      elapsed_ms: settled.elapsedMs ?? null,
      elapsed_sec: settled.elapsedSec ?? null,
      est_tokens_per_sec: settled.estTps ?? null,
      image_count: sanitized?.images?.length ?? 0,
      ui_url: `http://127.0.0.1:${livePort}`,
    });
  }

  return null;
}

async function handleRpc(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;

  if (method === 'notifications/initialized' || id === undefined) {
    return;
  }

  try {
    if (method === 'initialize') {
      return sendRpc({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'human-subagent', version: '2.0.0' },
        },
      });
    }

    if (method === 'ping') {
      return sendRpc({ jsonrpc: '2.0', id, result: {} });
    }

    if (method === 'tools/list') {
      return sendRpc({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    }

    if (method === 'tools/call') {
      const name = params?.name;
      const result = await handleToolCall(name, params?.arguments);
      if (result === null) {
        return sendRpc({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${name}` },
        });
      }
      return sendRpc({ jsonrpc: '2.0', id, result });
    }

    return sendRpc({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    return sendRpc({
      jsonrpc: '2.0',
      id,
      result: toolError(`Internal error: ${err?.message || String(err)}`),
    });
  }
}

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  store.close();
  if (httpServer) {
    httpServer.close(() => process.exit(code));
    const forceTimer = setTimeout(() => process.exit(code), 300);
    forceTimer.unref();
  } else {
    process.exit(code);
  }
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('unhandledRejection', (err) => {
  console.error('[human-subagent] unhandledRejection:', err);
});

await startHttpServer();

if (WEB_ONLY) {
  console.log(`Human Subagent Web UI listening at http://127.0.0.1:${livePort}`);
} else {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      sendRpc({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
      return;
    }
    void handleRpc(parsed);
  });

  rl.on('close', () => {
    shutdown(0);
  });
}
