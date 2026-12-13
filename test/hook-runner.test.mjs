import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HumanSubagentStore } from '../lib/store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOOK_RUNNER = path.resolve(__dirname, '..', 'scripts', 'hook-runner.mjs');

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

function runHook(dataDir, payload) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOOK_RUNNER], {
      env: {
        ...process.env,
        HUMAN_SUBAGENT_DATA_DIR: dataDir,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c.toString('utf8'); });
    child.stderr.on('data', (c) => { err += c.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`hook exited ${code}: ${err}`));
      try {
        resolve(JSON.parse(out.trim()));
      } catch (e) {
        reject(new Error(`invalid hook JSON "${out}": ${e.message}`));
      }
    });
    child.stdin.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  });
}

describe('PreInvocation hook-runner', () => {
  let tmpDir;
  let store;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'human-subagent-hook-'));
    store = new HumanSubagentStore(tmpDir);
  });

  afterEach(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('injects balanced guidance at default delegationBias=50', async () => {
    const res = await runHook(tmpDir, { hookEventName: 'PreInvocation', conversationId: 'c1' });
    assert.ok(Array.isArray(res.injectSteps));
    const msg = res.injectSteps[0].systemMessage.systemMessage;
    assert.match(msg, /delegationBias="50"/);
    assert.match(msg, /50\/100 \(balanced\)/);
    assert.doesNotMatch(msg, /Delegation bias is at its maximum/);
  });

  it('injects nothing when delegationBias=0 and subagentDescription is empty', async () => {
    store.updateConfig({ delegationBias: 0, subagentDescription: '' });
    const res = await runHook(tmpDir, { hookEventName: 'PreInvocation' });
    assert.deepEqual(res, {});
  });

  it('injects maximum-band delegateFirstContext and custom brief at delegationBias>=85', async () => {
    store.updateConfig({
      delegationBias: 92,
      subagentDescription: '擅长独立复核代码架构决策',
    });
    const res = await runHook(tmpDir, { hookEventName: 'PreInvocation' });
    const msg = res.injectSteps[0].systemMessage.systemMessage;
    assert.match(msg, /92\/100 \(maximum\)/);
    assert.match(msg, /Delegation bias is at its maximum \(92\/100\)/);
    assert.match(msg, /What this subagent is: 擅长独立复核代码架构决策/);
  });

  it('captures .user_uploaded images so latest-image:1 resolves in store', async () => {
    const artDir = path.join(tmpDir, 'artifact');
    const upDir = path.join(artDir, '.user_uploaded');
    fs.mkdirSync(upDir, { recursive: true });
    const shot = path.join(upDir, 'shot1.png');
    fs.writeFileSync(shot, TINY_PNG);

    await runHook(tmpDir, { hookEventName: 'PreInvocation', artifactDirectoryPath: artDir });

    const task = store.createTask({ task: 'Check uploaded screenshot', images: ['latest-image:1'] });
    assert.equal(task.images.length, 1);
    assert.equal(task.images[0].name, 'shot1.png');
  });

  it('handles malformed stdin gracefully without crashing', async () => {
    store.updateConfig({ delegationBias: 0, subagentDescription: '' });
    const res = await runHook(tmpDir, '{not-valid-json');
    assert.deepEqual(res, {});
  });
});
