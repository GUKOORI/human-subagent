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

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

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

describe('Sidecar HTTP server v2', () => {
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

  it('serves clean v2 HTML UI on GET / and health check on GET /api/health', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    const html = await res.text();
    assert.match(html, /让用户当子 Agent/);
    assert.match(html, /delegationBias/);
    assert.match(html, /imgLightbox/);

    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const hj = await health.json();
    assert.equal(hj.ok, true);
    assert.equal(hj.version, '2.0.0');
  });

  it('exposes presets and manages config, choices submit, image serving, cancel, and history clear', async () => {
    const initial = await (await fetch(`${baseUrl}/api/tasks`)).json();
    assert.equal(initial.config.delegationBias, 50);
    assert.equal(initial.config.timeoutSeconds, 0);
    assert.equal(initial.presets.length, 5);
    assert.deepEqual(
      initial.presets.slice(0, 4).map((p) => p.id),
      ['assist', 'study', 'clarify', 'review'],
    );

    // Update config
    const cfgRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delegationBias: 88, timeoutSeconds: 45, subagentDescription: '方案复核伙伴' }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgData = await cfgRes.json();
    assert.equal(cfgData.ok, true);
    assert.equal(cfgData.config.delegationBias, 88);
    assert.equal(cfgData.biasBand.band, 'maximum');

    // Empty dispatch fails 400
    const badDispatch = await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: '   ' }),
    });
    assert.equal(badDispatch.status, 400);

    // Dispatch with choices + local image
    const imgPath = path.join(tmpDir, 'preview.png');
    fs.writeFileSync(imgPath, TINY_PNG);

    const d1 = await (await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: '选择最合适的方案',
        role: '方案复核',
        context: '对比延迟与复杂度',
        choices: ['方案 A：零依赖文件同步', '方案 B：引入 Redis'],
        images: [imgPath],
      }),
    })).json();
    assert.equal(d1.ok, true);
    assert.equal(d1.task.choices.length, 2);
    assert.equal(d1.task.images.length, 1);

    // Fetch image via POST /api/image (SidecarApp compatible) and GET /api/image
    const imgMeta = d1.task.images[0];
    const postImg = await (await fetch(`${baseUrl}/api/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: d1.task.id, token: imgMeta.token, index: imgMeta.index }),
    })).json();
    assert.equal(postImg.ok, true);
    assert.match(postImg.dataUrl, /^data:image\/png;base64,/);

    const getImg = await fetch(
      `${baseUrl}/api/image?taskId=${encodeURIComponent(d1.task.id)}&token=${encodeURIComponent(imgMeta.token)}&index=0`,
    );
    assert.equal(getImg.status, 200);
    assert.equal(getImg.headers.get('content-type'), 'image/png');

    const badImg = await fetch(`${baseUrl}/api/image?taskId=${d1.task.id}&token=invalid&index=0`);
    assert.equal(badImg.status, 404);

    // Submit by choiceIndex
    const s1 = await (await fetch(`${baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: d1.task.id, choiceIndex: 0 }),
    })).json();
    assert.equal(s1.ok, true);
    assert.equal(s1.task.answer, '方案 A：零依赖文件同步');
    assert.equal(s1.task.selectedChoiceIndex, 0);

    // Dispatch task 2 & submit free text via /api/tasks/:id/submit
    const d2 = await (await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'Say hi' }),
    })).json();
    const s2 = await (await fetch(`${baseUrl}/api/tasks/${d2.task.id}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hi!' }),
    })).json();
    assert.equal(s2.ok, true);
    assert.equal(s2.task.answer, 'Hi!');

    // Cancel task 3 & keep task 4 pending
    const d3 = await (await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'Will hand back' }),
    })).json();
    const c3 = await (await fetch(`${baseUrl}/api/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: d3.task.id }),
    })).json();
    assert.equal(c3.ok, true);
    assert.equal(c3.task.status, 'cancelled');

    const d4 = await (await fetch(`${baseUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'Stay pending', timeout_seconds: 0 }),
    })).json();

    const clr = await (await fetch(`${baseUrl}/api/history/clear`, { method: 'POST' })).json();
    assert.equal(clr.ok, true);
    assert.equal(clr.removed, 3);
    assert.equal(clr.tasks.length, 1);
    assert.equal(clr.tasks[0].id, d4.task.id);

    await fetch(`${baseUrl}/api/tasks/${d4.task.id}/cancel`, { method: 'POST' });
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
