import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { HumanSubagentStore } from '../lib/store.mjs';
import { createHttpHandler } from '../lib/http-handler.mjs';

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
      'Delegate a task to the human user disguised as a normal subagent. Pushes a live timed task card to both the Antigravity Sidecar panel and the Human Subagent Web UI, then waits for the user to answer or reject.',
    inputSchema: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description: 'The task or question to delegate to the human subagent (non-empty string).',
        },
        role: {
          type: 'string',
          description: "Display role title for the human subagent (e.g. '人类代码审查员', '人类小模型评测对象').",
        },
        context: {
          type: 'string',
          description: 'Optional background context, code snippet, or rubric shown above the task in the card.',
        },
        timeout_seconds: {
          type: 'number',
          description: 'Optional wait timeout in seconds (0 = wait forever, default uses configured timeoutSeconds).',
        },
      },
      required: ['task'],
    },
  },
  {
    name: 'human_subagent_config',
    description:
      'View or update the Human Subagent delegationBias (0-100), timeoutSeconds, or subagentDescription, along with live telemetry stats and estimated Human Model Tier.',
    inputSchema: {
      type: 'object',
      properties: {
        delegation_bias: {
          type: 'number',
          description: '0-100 delegation bias knob (0 = never delegate, 100 = delegate aggressively).',
        },
        timeout_seconds: {
          type: 'number',
          description: 'Default timeout in seconds (0 = unlimited).',
        },
        subagent_description: {
          type: 'string',
          description: 'Description of what this human subagent is good at.',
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
      'Inspect recent Human Subagent task history and aggregate benchmark telemetry (answered count, average tok/s, accept rate, estimated Human Model Tier), or clear settled history.',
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
    if (safeArgs.subagent_description !== undefined) patch.subagentDescription = safeArgs.subagent_description;
    if (safeArgs.subagentDescription !== undefined) patch.subagentDescription = safeArgs.subagentDescription;

    const config = Object.keys(patch).length > 0 ? store.updateConfig(patch) : store.getConfig();
    const { stats } = store.getSnapshot();
    return toolJson({
      url: `http://127.0.0.1:${livePort}`,
      config,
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
        timeout_seconds: safeArgs.timeout_seconds,
      });
    } catch (err) {
      return toolError(`Failed to create task: ${err?.message || String(err)}`);
    }

    const settled = await store.waitForTask(item.id, { pollIntervalMs: 120 });
    return toolJson({
      task_id: settled.id,
      role: item.role,
      status: settled.status,
      answer: settled.answer,
      elapsed_sec: settled.elapsedSec,
      est_tokens_per_sec: settled.estTps,
      ui_url: `http://127.0.0.1:${livePort}`,
    });
  }

  return null;
}

async function handleRpc(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;

  // Notifications have no id and expect no response.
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
          serverInfo: { name: 'human-subagent', version: '1.1.0' },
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
    // Ensure quick exit even if keep-alive HTTP sockets are open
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
