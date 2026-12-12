import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_CONFIG = Object.freeze({
  delegationBias: 65,
  timeoutSeconds: 60,
  subagentDescription: '人类特邀子 Agent：擅长直觉判断、审美把关、逻辑推理与反 AI 幻觉核查。',
});

export const MAX_HISTORY_TASKS = 50;
const MAX_DESCRIPTION_LEN = 2000;
const MAX_TASK_LEN = 20000;
const MAX_CONTEXT_LEN = 20000;
const MAX_ROLE_LEN = 120;
const MAX_ANSWER_LEN = 50000;
const MAX_TIMEOUT_SECONDS = 86400;

export function defaultDataDir() {
  if (process.env.HUMAN_SUBAGENT_DATA_DIR) return process.env.HUMAN_SUBAGENT_DATA_DIR;
  if (process.env.PLUGIN_DATA) return process.env.PLUGIN_DATA;
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'human-subagent');
}

export function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function estimateTokens(text) {
  const s = String(text || '').trim();
  if (!s) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  for (const ch of s) {
    const code = ch.codePointAt(0);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount += 1;
    } else if (!/\s/.test(ch)) {
      otherCount += 1;
    }
  }
  return Math.max(1, Math.round(cjkCount * 1.2 + otherCount * 0.35));
}

export function normalizeConfig(raw = {}, base = DEFAULT_CONFIG) {
  const next = {
    delegationBias: base.delegationBias,
    timeoutSeconds: base.timeoutSeconds,
    subagentDescription: base.subagentDescription,
  };
  const biasVal = raw.delegationBias ?? raw.delegation_bias;
  if (biasVal !== undefined && biasVal !== null && biasVal !== '') {
    next.delegationBias = Math.round(clampNumber(biasVal, 0, 100, next.delegationBias));
  }
  const timeoutVal = raw.timeoutSeconds ?? raw.timeout_seconds;
  if (timeoutVal !== undefined && timeoutVal !== null && timeoutVal !== '') {
    next.timeoutSeconds = Math.round(clampNumber(timeoutVal, 0, MAX_TIMEOUT_SECONDS, next.timeoutSeconds));
  }
  const descVal = raw.subagentDescription ?? raw.subagent_description;
  if (typeof descVal === 'string') {
    const trimmed = descVal.trim().slice(0, MAX_DESCRIPTION_LEN);
    next.subagentDescription = trimmed || DEFAULT_CONFIG.subagentDescription;
  }
  return next;
}

export function estimateModelTier(stats) {
  if (!stats || stats.answeredCount === 0) {
    return {
      id: 'uncalibrated',
      name: 'Human-Uncalibrated',
      badge: '🔮 待测小模型',
      summary: '尚未完成首轮交卷，派个活试试水吧！',
    };
  }
  const avgTps = stats.avgTps ?? 0;
  const acceptRate = stats.acceptRate ?? 0;

  if (acceptRate < 50) {
    return {
      id: 'slacker',
      name: 'Human-7B-Slacker-Q4',
      badge: '🛌 摸鱼量化版',
      summary: '高拒接率低功耗运行中，极具主见的人类小模型。',
    };
  }
  if (avgTps >= 8 && acceptRate >= 80) {
    return {
      id: 'flagship',
      name: 'Human-671B-MoE-Turbo',
      badge: '🔥 旗舰满血人类',
      summary: '超高吞吐与高响应率，媲美满血旗舰大模型！',
    };
  }
  if (avgTps >= 4 && acceptRate >= 70) {
    return {
      id: 'instruct',
      name: 'Human-72B-Instruct',
      badge: '⚡ 高速主力人类',
      summary: '输出稳健敏捷，综合表现极佳的主力子 Agent。',
    };
  }
  if (avgTps >= 1.8 && acceptRate >= 50) {
    return {
      id: 'thinking',
      name: 'Human-32B-Thinking',
      badge: '🧠 深度思考人类',
      summary: '慢思考高推理密度，擅长复杂判断与反幻觉核查。',
    };
  }
  return {
    id: 'lite',
    name: 'Human-14B-Lite',
    badge: '🐱 轻量级小模型',
    summary: '稳步输出中，适合日常辅助与直觉把关。',
  };
}

export function computeStats(tasks = []) {
  const list = Array.isArray(tasks) ? tasks : [];
  let pendingCount = 0;
  let answeredCount = 0;
  let cancelledCount = 0;
  let timeoutCount = 0;
  let elapsedSum = 0;
  let tpsSum = 0;
  let tpsCount = 0;

  for (const t of list) {
    if (t.status === 'pending') pendingCount += 1;
    else if (t.status === 'answered') {
      answeredCount += 1;
      if (typeof t.elapsedSec === 'number' && Number.isFinite(t.elapsedSec)) {
        elapsedSum += t.elapsedSec;
      }
      if (typeof t.estTps === 'number' && Number.isFinite(t.estTps)) {
        tpsSum += t.estTps;
        tpsCount += 1;
      }
    } else if (t.status === 'cancelled') cancelledCount += 1;
    else if (t.status === 'timeout') timeoutCount += 1;
  }

  const settledCount = answeredCount + cancelledCount + timeoutCount;
  const acceptRate = settledCount > 0 ? Math.round((answeredCount / settledCount) * 100) : null;
  const avgElapsedSec = answeredCount > 0 ? Number((elapsedSum / answeredCount).toFixed(2)) : null;
  const avgTps = tpsCount > 0 ? Number((tpsSum / tpsCount).toFixed(2)) : null;

  const base = {
    totalCount: list.length,
    pendingCount,
    answeredCount,
    cancelledCount,
    timeoutCount,
    settledCount,
    acceptRate,
    avgElapsedSec,
    avgTps,
  };

  return {
    ...base,
    modelTier: estimateModelTier(base),
  };
}

function readJsonSafe(filePath) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, 'utf8');
      if (!raw.trim()) return null;
      return JSON.parse(raw);
    } catch {
      // Transient partial read during concurrent atomic replacement; retry quickly.
    }
  }
  return null;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = JSON.stringify(data, null, 2);
  const rand = crypto.randomBytes(4).toString('hex');
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${rand}.tmp`;
  fs.writeFileSync(tmp, payload, 'utf8');
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    try {
      fs.writeFileSync(filePath, payload, 'utf8');
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

function defaultState() {
  return {
    version: 1,
    updatedAt: Date.now(),
    config: { ...DEFAULT_CONFIG },
    tasks: [],
  };
}

function trimTasks(tasks) {
  const pending = [];
  const settled = [];
  for (const t of tasks) {
    if (t.status === 'pending') pending.push(t);
    else settled.push(t);
  }
  const maxSettled = Math.max(0, MAX_HISTORY_TASKS - pending.length);
  const keptSettled = settled.slice(0, maxSettled);
  const keptIds = new Set([...pending, ...keptSettled].map((t) => t.id));
  return tasks.filter((t) => keptIds.has(t.id));
}

export class HumanSubagentStore {
  constructor(dataDir = defaultDataDir()) {
    this.dataDir = dataDir;
    this.stateFile = path.join(this.dataDir, 'state.json');
    this._waiters = new Map(); // id -> Set<() => void>
    this._cleanups = new Set();
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  _loadRaw() {
    const raw = readJsonSafe(this.stateFile);
    if (!raw || typeof raw !== 'object') {
      return defaultState();
    }
    return {
      version: 1,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
      config: normalizeConfig(raw.config, DEFAULT_CONFIG),
      tasks: Array.isArray(raw.tasks) ? raw.tasks.filter((t) => t && typeof t === 'object' && t.id) : [],
    };
  }

  _saveRaw(state) {
    const out = {
      version: 1,
      updatedAt: Date.now(),
      config: normalizeConfig(state.config, DEFAULT_CONFIG),
      tasks: trimTasks(state.tasks || []),
    };
    writeJsonAtomic(this.stateFile, out);
    return out;
  }

  _notifyLocal(id) {
    const set = this._waiters.get(id);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn();
      } catch {
        // ignore waiter callback errors
      }
    }
  }

  expireTimedOutTasks(now = Date.now()) {
    const state = this._loadRaw();
    let changed = false;
    const expiredIds = [];
    for (const item of state.tasks) {
      if (item.status === 'pending' && typeof item.deadlineAt === 'number' && now >= item.deadlineAt) {
        item.status = 'timeout';
        item.answeredAt = now;
        item.elapsedSec = Number(Math.max(0.1, (now - item.createdAt) / 1000).toFixed(2));
        changed = true;
        expiredIds.push(item.id);
      }
    }
    if (changed) {
      this._saveRaw(state);
      for (const id of expiredIds) this._notifyLocal(id);
    }
    return state;
  }

  getState() {
    return this.expireTimedOutTasks();
  }

  getConfig() {
    return this.getState().config;
  }

  getSnapshot() {
    const state = this.getState();
    return {
      ok: true,
      config: state.config,
      tasks: state.tasks,
      stats: computeStats(state.tasks),
      updatedAt: state.updatedAt,
    };
  }

  updateConfig(patch = {}) {
    const state = this.getState();
    state.config = normalizeConfig(patch, state.config);
    const saved = this._saveRaw(state);
    return saved.config;
  }

  createTask({ task, role = '人类子 Agent', context = '', timeout_seconds, timeoutSeconds } = {}) {
    const cleanTask = typeof task === 'string' ? task.trim().slice(0, MAX_TASK_LEN) : '';
    if (!cleanTask) {
      throw new Error('task must be a non-empty string');
    }
    const cleanRole =
      typeof role === 'string' && role.trim() ? role.trim().slice(0, MAX_ROLE_LEN) : '人类子 Agent';
    const cleanContext =
      typeof context === 'string' && context.trim() ? context.trim().slice(0, MAX_CONTEXT_LEN) : '';

    const state = this.getState();
    const rawTimeout = timeout_seconds ?? timeoutSeconds;
    const timeout =
      rawTimeout !== undefined && rawTimeout !== null && rawTimeout !== ''
        ? Math.round(clampNumber(rawTimeout, 0, MAX_TIMEOUT_SECONDS, state.config.timeoutSeconds))
        : state.config.timeoutSeconds;

    const now = Date.now();
    const id = crypto.randomUUID().slice(0, 8);
    const item = {
      id,
      role: cleanRole,
      task: cleanTask,
      context: cleanContext,
      status: 'pending',
      createdAt: now,
      timeoutSeconds: timeout,
      deadlineAt: timeout > 0 ? now + timeout * 1000 : null,
      answeredAt: null,
      answer: null,
      elapsedSec: null,
      estTokens: null,
      estTps: null,
    };

    state.tasks.unshift(item);
    this._saveRaw(state);
    return item;
  }

  getTask(id) {
    const state = this.getState();
    return state.tasks.find((t) => t.id === id) || null;
  }

  settleTask(id, status, answer = '') {
    if (!['answered', 'cancelled', 'timeout'].includes(status)) {
      throw new Error(`Invalid task status: ${status}`);
    }
    const state = this.getState();
    const item = state.tasks.find((t) => t.id === id);
    if (!item || item.status !== 'pending') return null;

    const now = Date.now();
    item.status = status;
    item.answeredAt = now;
    item.elapsedSec = Number(Math.max(0.1, (now - item.createdAt) / 1000).toFixed(2));

    if (status === 'answered') {
      const cleanAnswer = String(answer ?? '').trim().slice(0, MAX_ANSWER_LEN);
      if (!cleanAnswer) {
        throw new Error('answer must be a non-empty string');
      }
      item.answer = cleanAnswer;
      item.estTokens = estimateTokens(cleanAnswer);
      item.estTps = Number((item.estTokens / item.elapsedSec).toFixed(2));
    } else {
      item.answer = null;
      item.estTokens = null;
      item.estTps = null;
    }

    this._saveRaw(state);
    this._notifyLocal(id);
    return item;
  }

  clearHistory() {
    const state = this.getState();
    const before = state.tasks.length;
    state.tasks = state.tasks.filter((t) => t.status === 'pending');
    const removed = before - state.tasks.length;
    const saved = this._saveRaw(state);
    return {
      removed,
      tasks: saved.tasks,
      stats: computeStats(saved.tasks),
    };
  }

  waitForTask(id, { pollIntervalMs = 150, signal } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      let pollTimer = null;
      let deadlineTimer = null;
      let watcher = null;

      const cleanup = () => {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (deadlineTimer) {
          clearTimeout(deadlineTimer);
          deadlineTimer = null;
        }
        if (watcher) {
          try {
            watcher.close();
          } catch {
            // ignore
          }
          watcher = null;
        }
        const set = this._waiters.get(id);
        if (set) {
          set.delete(check);
          if (set.size === 0) this._waiters.delete(id);
        }
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        this._cleanups.delete(abortFinish);
      };

      const finish = (taskObj) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(taskObj);
      };

      const abortFinish = () => {
        const latest = this.getTask(id);
        if (latest && latest.status !== 'pending') {
          finish(latest);
          return;
        }
        finish({
          id,
          status: 'cancelled',
          answer: null,
          elapsedSec: latest ? Number(Math.max(0.1, (Date.now() - latest.createdAt) / 1000).toFixed(2)) : 0,
          estTps: null,
        });
      };

      const onAbort = () => abortFinish();

      const check = () => {
        if (settled) return;
        const item = this.getTask(id);
        if (!item) {
          finish({
            id,
            status: 'cancelled',
            answer: null,
            elapsedSec: 0,
            estTps: null,
          });
          return;
        }
        if (item.status !== 'pending') {
          finish(item);
        }
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }

      const initial = this.getTask(id);
      if (!initial) {
        finish({ id, status: 'cancelled', answer: null, elapsedSec: 0, estTps: null });
        return;
      }
      if (initial.status !== 'pending') {
        finish(initial);
        return;
      }

      if (!this._waiters.has(id)) this._waiters.set(id, new Set());
      this._waiters.get(id).add(check);
      this._cleanups.add(abortFinish);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      if (typeof initial.deadlineAt === 'number') {
        const delay = Math.max(10, initial.deadlineAt - Date.now() + 15);
        deadlineTimer = setTimeout(check, delay);
      }

      const interval = Math.max(40, Math.min(250, Number(pollIntervalMs) || 150));
      pollTimer = setInterval(check, interval);

      try {
        watcher = fs.watch(this.dataDir, { persistent: false }, (_eventType, filename) => {
          if (!filename || String(filename).startsWith('state.json')) {
            check();
          }
        });
        watcher.on('error', () => {
          // Polling still guarantees timely completion
        });
      } catch {
        // fs.watch unavailable on some filesystems; polling covers it
      }
    });
  }

  close() {
    for (const fn of [...this._cleanups]) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
    this._cleanups.clear();
    this._waiters.clear();
  }
}
