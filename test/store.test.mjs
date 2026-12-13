import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  HumanSubagentStore,
  DEFAULT_CONFIG,
  MAX_HISTORY_TASKS,
  estimateTokens,
  computeStats,
  sanitizeTaskForClient,
} from '../lib/store.mjs';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'human-subagent-store-'));
}

describe('HumanSubagentStore v2', () => {
  let tmpDir;
  let store;

  beforeEach(() => {
    tmpDir = makeTempDir();
    store = new HumanSubagentStore(tmpDir);
  });

  afterEach(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('uses original defaults (bias=50, timeout=0, desc="") and clamps config updates', () => {
    assert.deepEqual(store.getConfig(), {
      delegationBias: 50,
      timeoutSeconds: 0,
      subagentDescription: '',
    });
    assert.deepEqual(store.getConfig(), DEFAULT_CONFIG);

    const updated = store.updateConfig({
      delegationBias: 150,
      timeoutSeconds: -10,
      subagentDescription: '  擅长找   Bug \n 复核方案  ',
    });
    assert.equal(updated.delegationBias, 100);
    assert.equal(updated.timeoutSeconds, 0);
    assert.equal(updated.subagentDescription, '擅长找 Bug 复核方案');

    // Empty description clears back to '' cleanly
    const cleared = store.updateConfig({
      delegation_bias: -5,
      timeout_seconds: 9999999,
      subagent_description: '   ',
    });
    assert.equal(cleared.delegationBias, 0);
    assert.equal(cleared.timeoutSeconds, 2147483);
    assert.equal(cleared.subagentDescription, '');
  });

  it('runs task lifecycle: pending -> answered, cancelled, timeout', () => {
    const t1 = store.createTask({
      task: 'Count r in strawberry',
      role: 'Tokenizer Tester',
      context: 'Word: strawberry',
      timeout_seconds: 30,
    });
    assert.equal(t1.status, 'pending');
    assert.equal(t1.role, 'Tokenizer Tester');
    assert.equal(t1.context, 'Word: strawberry');
    assert.ok(t1.deadlineAt > t1.createdAt);

    const settled1 = store.settleTask(t1.id, 'answered', 'strawberry 里一共有 3 个 r');
    assert.equal(settled1.status, 'answered');
    assert.equal(settled1.answer, 'strawberry 里一共有 3 个 r');
    assert.ok(settled1.elapsedSec >= 0.1);
    assert.equal(settled1.estTokens, estimateTokens('strawberry 里一共有 3 个 r'));
    assert.ok(settled1.estTps > 0);

    // Double settle returns null
    assert.equal(store.settleTask(t1.id, 'cancelled'), null);

    // Default timeout is 0 (infinite wait -> deadlineAt null)
    const t2 = store.createTask({ task: 'Task 2' });
    assert.equal(t2.deadlineAt, null);
    const settled2 = store.settleTask(t2.id, 'cancelled');
    assert.equal(settled2.status, 'cancelled');
    assert.equal(settled2.answer, null);
    assert.equal(settled2.estTps, null);

    // Expired task auto-transitions to timeout on read
    const t3 = store.createTask({ task: 'Task 3', timeout_seconds: 1 });
    const raw = JSON.parse(fs.readFileSync(store.stateFile, 'utf8'));
    const target = raw.tasks.find((x) => x.id === t3.id);
    target.deadlineAt = Date.now() - 500;
    fs.writeFileSync(store.stateFile, JSON.stringify(raw, null, 2), 'utf8');

    const loaded = store.getTask(t3.id);
    assert.equal(loaded.status, 'timeout');
    assert.ok(loaded.elapsedSec >= 0.1);
  });

  it('validates and settles single-choice presets and custom answers', () => {
    assert.throws(() => store.createTask({ task: 'Too few', choices: ['Only one'] }), /2–8/);
    assert.throws(() => store.createTask({ task: 'Dup', choices: ['A', 'A'] }), /distinct/);
    assert.throws(
      () => store.createTask({ task: 'Too many', choices: ['1', '2', '3', '4', '5', '6', '7', '8', '9'] }),
      /2–8/,
    );

    const t1 = store.createTask({
      task: 'Pick a database',
      choices: ['SQLite', 'PostgreSQL', 'DuckDB'],
    });
    assert.deepEqual(t1.choices, ['SQLite', 'PostgreSQL', 'DuckDB']);

    assert.throws(() => store.settleTask(t1.id, 'answered', { choiceIndex: 9 }), /invalid choiceIndex/);

    const s1 = store.settleTask(t1.id, 'answered', { choiceIndex: 1 });
    assert.equal(s1.status, 'answered');
    assert.equal(s1.answer, 'PostgreSQL');
    assert.equal(s1.selectedChoiceIndex, 1);

    // Custom answer on a choice task ("Other")
    const t2 = store.createTask({
      task: 'Pick a language',
      choices: ['Node.js', 'Python'],
    });
    const s2 = store.settleTask(t2.id, 'answered', { text: 'Rust' });
    assert.equal(s2.answer, 'Rust');
    assert.equal(s2.selectedChoiceIndex, null);
  });

  it('validates task images (local file & latest-image:N), blocks HTTPS URLs, and sanitizes paths', () => {
    const imgPath = path.join(tmpDir, 'sample.png');
    fs.writeFileSync(imgPath, TINY_PNG);

    assert.throws(
      () => store.createTask({ task: 'Bad url', images: ['https://example.com/a.png'] }),
      /HTTPS URLs/,
    );
    assert.throws(
      () => store.createTask({ task: 'Unresolved upload', images: ['latest-image:1'] }),
      /Cannot resolve latest-image:1/,
    );

    store.recordRecentUploads([{ path: imgPath, name: 'sample.png', mtimeMs: Date.now() }]);
    const task = store.createTask({
      task: 'Inspect screenshot',
      images: ['latest-image:1', imgPath],
    });
    assert.equal(task.images.length, 2);
    assert.ok(task.imageToken.length >= 16);

    // Client payload strips raw filePath and top-level imageToken
    const safe = sanitizeTaskForClient(task);
    assert.equal('imageToken' in safe, false);
    assert.equal('filePath' in safe.images[0], false);
    assert.equal(safe.images[0].token, task.imageToken);

    // Token-gated image read succeeds with valid token and fails with bad token
    const readOk = store.readTaskImage(task.id, task.imageToken, 0);
    assert.equal(readOk.mimeType, 'image/png');
    assert.equal(readOk.data.equals(TINY_PNG), true);
    assert.equal(store.readTaskImage(task.id, 'wrong-token', 0), null);
  });

  it('validates empty task and empty answer', () => {
    assert.throws(() => store.createTask({ task: '   ' }), /non-empty/);
    const t = store.createTask({ task: 'Valid task' });
    assert.throws(() => store.settleTask(t.id, 'answered', '   '), /non-empty/);
  });

  it('caps history at MAX_HISTORY_TASKS while keeping pending tasks', () => {
    const pending = store.createTask({ task: 'Still pending', timeout_seconds: 0 });
    for (let i = 0; i < MAX_HISTORY_TASKS + 10; i += 1) {
      const item = store.createTask({ task: `Task ${i}`, timeout_seconds: 0 });
      store.settleTask(item.id, 'answered', `Answer ${i}`);
    }
    const snap = store.getSnapshot();
    assert.equal(snap.tasks.length, MAX_HISTORY_TASKS);
    assert.ok(snap.tasks.some((t) => t.id === pending.id && t.status === 'pending'));

    const cleared = store.clearHistory();
    assert.equal(cleared.removed, MAX_HISTORY_TASKS - 1);
    assert.equal(cleared.tasks.length, 1);
    assert.equal(cleared.tasks[0].id, pending.id);
  });

  it('computes telemetry stats and Human Model Tier accurately', () => {
    const empty = computeStats([]);
    assert.equal(empty.modelTier.id, 'uncalibrated');
    assert.equal(empty.acceptRate, null);

    const flagship = computeStats([
      { status: 'answered', elapsedSec: 1.0, estTps: 10.5 },
      { status: 'answered', elapsedSec: 1.5, estTps: 9.5 },
    ]);
    assert.equal(flagship.answeredCount, 2);
    assert.equal(flagship.acceptRate, 100);
    assert.equal(flagship.avgTps, 10);
    assert.equal(flagship.modelTier.id, 'flagship');

    const slacker = computeStats([
      { status: 'answered', elapsedSec: 2.0, estTps: 5.0 },
      { status: 'cancelled', elapsedSec: 1.0, estTps: null },
      { status: 'cancelled', elapsedSec: 1.0, estTps: null },
    ]);
    assert.equal(slacker.acceptRate, 33);
    assert.equal(slacker.modelTier.id, 'slacker');
  });

  it('syncs cross-instance settlement promptly via shared state file', async () => {
    const storeB = new HumanSubagentStore(tmpDir);
    try {
      const created = store.createTask({ task: 'Cross-process check', timeout_seconds: 10 });
      const started = Date.now();

      const waitPromise = store.waitForTask(created.id, { pollIntervalMs: 80 });
      setTimeout(() => {
        storeB.settleTask(created.id, 'answered', 'Solved from sidecar process!');
      }, 60);

      const settled = await waitPromise;
      const elapsedMs = Date.now() - started;

      assert.equal(settled.status, 'answered');
      assert.equal(settled.answer, 'Solved from sidecar process!');
      assert.ok(elapsedMs < 500, `Expected fast resolution, took ${elapsedMs}ms`);
    } finally {
      storeB.close();
    }
  });
});
