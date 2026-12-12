import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HumanSubagentStore } from '../lib/store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_SERVER = path.resolve(__dirname, '..', 'mcp', 'server.mjs');

class McpClient {
  constructor(dataDir) {
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = '';
    this.proc = spawn(process.execPath, [MCP_SERVER], {
      env: {
        ...process.env,
        HUMAN_SUBAGENT_DATA_DIR: dataDir,
        HUMAN_SUBAGENT_PORT: '0',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.proc.stderr.on('data', (chunk) => {
      this.stderr += chunk.toString('utf8');
    });

    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const msg = JSON.parse(trimmed);
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, timer } = this.pending.get(msg.id);
        clearTimeout(timer);
        this.pending.delete(msg.id);
        resolve(msg);
      }
    });
  }

  request(method, params = {}, timeoutMs = 6000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout for ${method}. stderr=${this.stderr}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  notify(method, params = {}) {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  close() {
    return new Promise((resolve) => {
      this.rl.close();
      if (this.proc.exitCode !== null) return resolve(this.proc.exitCode);
      const t = setTimeout(() => {
        try { this.proc.kill('SIGKILL'); } catch {}
        resolve(-1);
      }, 3000);
      this.proc.once('exit', (code) => {
        clearTimeout(t);
        resolve(code);
      });
      this.proc.stdin.end();
    });
  }
}

describe('MCP Server E2E', () => {
  let tmpDir;
  let client;
  let uiUrl;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'human-subagent-mcp-'));
    client = new McpClient(tmpDir);
  });

  after(async () => {
    const exitCode = await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    assert.equal(exitCode, 0, `Expected clean exit 0 on stdin close, got ${exitCode}`);
  });

  it('handles initialize, notifications/initialized, ping, and tools/list', async () => {
    const init = await client.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' },
    });
    assert.equal(init.result.protocolVersion, '2024-11-05');
    assert.equal(init.result.serverInfo.name, 'human-subagent');
    assert.equal(init.result.serverInfo.version, '1.1.0');

    client.notify('notifications/initialized');

    const ping = await client.request('ping');
    assert.deepEqual(ping.result, {});

    const listed = await client.request('tools/list');
    const names = listed.result.tools.map((t) => t.name);
    assert.deepEqual(names, [
      'ask_human_subagent',
      'human_subagent_config',
      'human_subagent_ui_url',
      'human_subagent_history',
    ]);
  });

  it('exposes live Web UI URL and updates config', async () => {
    const urlRes = await client.request('tools/call', { name: 'human_subagent_ui_url', arguments: {} });
    uiUrl = urlRes.result.content[0].text.trim();
    assert.match(uiUrl, /^http:\/\/127\.0\.0\.1:\d+$/);

    const page = await fetch(uiUrl);
    assert.equal(page.status, 200);

    const cfgRes = await client.request('tools/call', {
      name: 'human_subagent_config',
      arguments: {
        delegation_bias: 77,
        timeout_seconds: 30,
        subagent_description: 'E2E 人类子 Agent',
      },
    });
    const parsed = JSON.parse(cfgRes.result.content[0].text);
    assert.equal(parsed.config.delegationBias, 77);
    assert.equal(parsed.config.timeoutSeconds, 30);
    assert.equal(parsed.config.subagentDescription, 'E2E 人类子 Agent');
    assert.equal(parsed.stats.answeredCount, 0);
  });

  it('resolves ask_human_subagent via HTTP submit', async () => {
    const callPromise = client.request('tools/call', {
      name: 'ask_human_subagent',
      arguments: {
        task: 'How many r in strawberry?',
        role: 'Tokenizer Judge',
        context: 'Classic LLM test',
        timeout_seconds: 15,
      },
    });

    let pendingTask = null;
    for (let i = 0; i < 30; i += 1) {
      const snap = await (await fetch(`${uiUrl}/api/tasks`)).json();
      pendingTask = snap.tasks.find((t) => t.status === 'pending');
      if (pendingTask) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.ok(pendingTask, 'Expected pending task in Web UI');
    assert.equal(pendingTask.context, 'Classic LLM test');

    const sub = await fetch(`${uiUrl}/api/tasks/${pendingTask.id}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer: '3 个 r！' }),
    });
    assert.equal(sub.status, 200);

    const resp = await callPromise;
    const payload = JSON.parse(resp.result.content[0].text);
    assert.equal(payload.status, 'answered');
    assert.equal(payload.answer, '3 个 r！');
    assert.equal(payload.role, 'Tokenizer Judge');
    assert.ok(payload.est_tokens_per_sec > 0);
  });

  it('resolves ask_human_subagent promptly via cross-process store write (Sidecar simulation)', async () => {
    const externalStore = new HumanSubagentStore(tmpDir);
    try {
      const callPromise = client.request('tools/call', {
        name: 'ask_human_subagent',
        arguments: {
          task: 'Answer via external sidecar store',
          timeout_seconds: 15,
        },
      });

      let pendingTask = null;
      for (let i = 0; i < 30; i += 1) {
        const snap = externalStore.getSnapshot();
        pendingTask = snap.tasks.find((t) => t.status === 'pending');
        if (pendingTask) break;
        await new Promise((r) => setTimeout(r, 40));
      }
      assert.ok(pendingTask, 'Expected pending task visible in shared state.json');

      const settledAt = Date.now();
      externalStore.settleTask(pendingTask.id, 'answered', 'Answered from Sidecar!');

      const resp = await callPromise;
      const latencyMs = Date.now() - settledAt;
      const payload = JSON.parse(resp.result.content[0].text);

      assert.equal(payload.status, 'answered');
      assert.equal(payload.answer, 'Answered from Sidecar!');
      assert.ok(latencyMs < 500, `Expected <= 500ms cross-process wakeup, took ${latencyMs}ms`);
    } finally {
      externalStore.close();
    }
  });

  it('handles cancellation, timeout, history inspection/clear, and error cases', async () => {
    // Cancel flow
    const cancelPromise = client.request('tools/call', {
      name: 'ask_human_subagent',
      arguments: { task: 'Please reject me', timeout_seconds: 15 },
    });
    let pendingTask = null;
    for (let i = 0; i < 30; i += 1) {
      const snap = await (await fetch(`${uiUrl}/api/tasks`)).json();
      pendingTask = snap.tasks.find((t) => t.status === 'pending');
      if (pendingTask) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.ok(pendingTask);
    await fetch(`${uiUrl}/api/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: pendingTask.id }),
    });
    const cancelPayload = JSON.parse((await cancelPromise).result.content[0].text);
    assert.equal(cancelPayload.status, 'cancelled');
    assert.equal(cancelPayload.answer, null);

    // Timeout flow (1s)
    const timeoutRes = await client.request('tools/call', {
      name: 'ask_human_subagent',
      arguments: { task: 'Let this time out', timeout_seconds: 1 },
    }, 5000);
    const timeoutPayload = JSON.parse(timeoutRes.result.content[0].text);
    assert.equal(timeoutPayload.status, 'timeout');

    // Validation error (empty task)
    const invalidRes = await client.request('tools/call', {
      name: 'ask_human_subagent',
      arguments: { task: '   ' },
    });
    assert.equal(invalidRes.result.isError, true);

    // Unknown tool
    const unknownRes = await client.request('tools/call', {
      name: 'does_not_exist',
      arguments: {},
    });
    assert.equal(unknownRes.error.code, -32601);

    // History tool + clear
    const histRes = await client.request('tools/call', {
      name: 'human_subagent_history',
      arguments: { limit: 10 },
    });
    const hist = JSON.parse(histRes.result.content[0].text);
    assert.equal(hist.stats.answeredCount, 2);
    assert.equal(hist.stats.cancelledCount, 1);
    assert.equal(hist.stats.timeoutCount, 1);

    const clrRes = await client.request('tools/call', {
      name: 'human_subagent_history',
      arguments: { clear: true },
    });
    const clr = JSON.parse(clrRes.result.content[0].text);
    assert.equal(clr.cleared, 4);
    assert.equal(clr.tasks.length, 0);
  });
});
