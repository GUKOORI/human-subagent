import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SIDECAR_SERVER = path.resolve(__dirname, '..', 'sidecars', 'human_panel', 'server.mjs');
const MCP_SERVER = path.resolve(__dirname, '..', 'mcp', 'server.mjs');

function startSidecar(dataDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SIDECAR_SERVER], {
      env: {
        ...process.env,
        HUMAN_SUBAGENT_DATA_DIR: dataDir,
        SIDECAR_PORT: '0',
        ANTIGRAVITY_LS_ADDRESS: '',
        ANTIGRAVITY_CSRF_TOKEN: '',
        ANTIGRAVITY_SIDECAR_WEB_PORT: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Sidecar failed to start in time. stderr=${stderrBuf}`));
    }, 5000);

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const m = stdoutBuf.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, baseUrl: m[0] });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Sidecar exited prematurely with code ${code}. stderr=${stderrBuf}`));
    });
  });
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    const t = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve();
    }, 2000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

describe('Sidecar HTTP server', () => {
  let tmpDir;
  let child;
  let baseUrl;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'human-subagent-http-'));
    const started = await startSidecar(tmpDir);
    child = started.child;
    baseUrl = started.baseUrl;
  });

  after(async () => {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves HTML UI on GET / and health check on GET /api/health', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    const html = await res.text();
    assert.match(html, /人类子 Agent 调度台/);
    assert.match(html, /delegationBias/);

    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const hj = await health.json();
    assert.equal(hj.ok, true);
  });

  it('manages config, dispatch, submit, cancel, and history clear', async () => {
    // Update config
    const cfgRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delegationBias: 88, timeoutSeconds: 45, subagentDescription: '夜猫子子 Agent' }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgData = await cfgRes.json();
    assert.equal(cfgData.ok, true);
    assert.equal(cfgData.config.delegationBias, 88);
    assert.equal(cfgData.config.timeoutSeconds, 45);
    assert.equal(cfgData.config.subagentDescription, '夜猫子子 Agent');

    // Empty dispatch fails 400
    const badDispatch = await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: '   ' }),
    });
    assert.equal(badDispatch.status, 400);

    // Dispatch task 1 & submit via /api/tasks/:id/submit
    const d1 = await (await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: '9.11 vs 9.9?', role: 'Math Judge', context: 'Numeric compare' }),
    })).json();
    assert.equal(d1.ok, true);
    assert.equal(d1.task.status, 'pending');

    const emptySubmit = await fetch(`${baseUrl}/api/tasks/${d1.task.id}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer: '  ' }),
    });
    assert.equal(emptySubmit.status, 400);

    const s1 = await (await fetch(`${baseUrl}/api/tasks/${d1.task.id}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer: '9.9 is larger numerically' }),
    })).json();
    assert.equal(s1.ok, true);
    assert.equal(s1.task.status, 'answered');
    assert.ok(s1.task.estTps > 0);

    // Dispatch task 2 & submit via Sidecar exact path /api/submit
    const d2 = await (await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'Say hi' }),
    })).json();
    const s2 = await (await fetch(`${baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: d2.task.id, answer: 'Hi!' }),
    })).json();
    assert.equal(s2.ok, true);
    assert.equal(s2.task.status, 'answered');

    // Dispatch task 3 & cancel via /api/tasks/:id/cancel
    const d3 = await (await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'Will reject' }),
    })).json();
    const c3 = await (await fetch(`${baseUrl}/api/tasks/${d3.task.id}/cancel`, { method: 'POST' })).json();
    assert.equal(c3.ok, true);
    assert.equal(c3.task.status, 'cancelled');

    // Dispatch task 4 (keep pending)
    const d4 = await (await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'Stay pending', timeout_seconds: 0 }),
    })).json();

    // Check snapshot stats
    const snap = await (await fetch(`${baseUrl}/api/tasks`)).json();
    assert.equal(snap.stats.answeredCount, 2);
    assert.equal(snap.stats.cancelledCount, 1);
    assert.equal(snap.stats.pendingCount, 1);

    // Clear history removes settled tasks only
    const clr = await (await fetch(`${baseUrl}/api/history/clear`, { method: 'POST' })).json();
    assert.equal(clr.ok, true);
    assert.equal(clr.removed, 3);
    assert.equal(clr.tasks.length, 1);
    assert.equal(clr.tasks[0].id, d4.task.id);

    // Cancel remaining via exact path /api/cancel
    const c4 = await (await fetch(`${baseUrl}/api/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: d4.task.id }),
    })).json();
    assert.equal(c4.ok, true);
    assert.equal(c4.task.status, 'cancelled');
  });

  it('handles invalid JSON (400), unknown routes (404), and oversized body (413)', async () => {
    const badJson = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);

    const notFound = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFound.status, 404);

    const missingSubmit = await fetch(`${baseUrl}/api/tasks/nonexistent/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer: 'hello' }),
    });
    assert.equal(missingSubmit.status, 404);

    const huge = 'x'.repeat(1024 * 1024 + 2048);
    const tooLarge = await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: huge }),
    });
    assert.equal(tooLarge.status, 413);
  });

  it('supports mcp/server.mjs --web-only standalone mode sharing the same data dir', async () => {
    const webChild = spawn(process.execPath, [MCP_SERVER, '--web-only'], {
      env: {
        ...process.env,
        HUMAN_SUBAGENT_DATA_DIR: tmpDir,
        HUMAN_SUBAGENT_PORT: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    try {
      const webUrl = await new Promise((resolve, reject) => {
        let out = '';
        let err = '';
        const t = setTimeout(() => reject(new Error(`--web-only start timeout. stderr=${err}`)), 5000);
        webChild.stdout.on('data', (c) => {
          out += c.toString('utf8');
          const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)/);
          if (m) {
            clearTimeout(t);
            resolve(m[0]);
          }
        });
        webChild.stderr.on('data', (c) => { err += c.toString('utf8'); });
        webChild.on('exit', (code) => {
          clearTimeout(t);
          reject(new Error(`--web-only exited early (${code}). stderr=${err}`));
        });
      });

      const res = await fetch(`${webUrl}/api/tasks`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.config.delegationBias, 88);
    } finally {
      await stopChild(webChild);
    }
  });
});
