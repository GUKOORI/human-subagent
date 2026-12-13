import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { BRIEF_LIMIT, sanitizeBrief } from './guidance.mjs';

export const DEFAULT_CONFIG = Object.freeze({
  delegationBias: 50,
  timeoutSeconds: 0,
  subagentDescription: '',
});

export const MAX_HISTORY_TASKS = 50;
export const MAX_CHOICES = 8;
export const MIN_CHOICES = 2;
export const MAX_CHOICE_LEN = 240;
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

const MAX_TASK_LEN = 20000;
const MAX_CONTEXT_LEN = 20000;
const MAX_ROLE_LEN = 120;
const MAX_ANSWER_LEN = 50000;
const MAX_TIMEOUT_SECONDS = 2147483;

const IMAGE_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
});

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
    next.subagentDescription = sanitizeBrief(descVal).slice(0, BRIEF_LIMIT);
  }
  return next;
}

export function validateChoices(rawChoices) {
  if (rawChoices === undefined || rawChoices === null) return [];
  if (!Array.isArray(rawChoices)) {
    throw new Error('choices must be an array of 2–8 distinct non-empty strings');
  }
  if (rawChoices.length === 0) return [];
  if (rawChoices.length < MIN_CHOICES || rawChoices.length > MAX_CHOICES) {
    throw new Error(`choices must contain ${MIN_CHOICES}–${MAX_CHOICES} distinct non-empty answers`);
  }
  const cleaned = [];
  const seen = new Set();
  for (const entry of rawChoices) {
    if (typeof entry !== 'string') {
      throw new Error('choices entries must be non-empty strings');
    }
    const trimmed = entry.trim();
    if (!trimmed || trimmed.length > MAX_CHOICE_LEN) {
      throw new Error(`each choice must be 1–${MAX_CHOICE_LEN} characters`);
    }
    if (seen.has(trimmed)) {
      throw new Error('choices must contain distinct answers');
    }
    seen.add(trimmed);
    cleaned.push(trimmed);
  }
  return cleaned;
}

export function resolveTaskImages(rawImages, recentUploads = []) {
  if (rawImages === undefined || rawImages === null) return [];
  if (!Array.isArray(rawImages)) {
    throw new Error('images must be an array of up to 4 image references');
  }
  if (rawImages.length > MAX_IMAGES) {
    throw new Error(`images supports at most ${MAX_IMAGES} images per task`);
  }

  const resolved = [];
  for (let i = 0; i < rawImages.length; i += 1) {
    const entry = rawImages[i];
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new Error('each image entry must be a non-empty string');
    }
    const val = entry.trim();
    if (/^(https?:|data:|javascript:)/i.test(val)) {
      throw new Error('HTTPS URLs and data URIs are not accepted in images; use latest-image:N or a local image file path');
    }

    let filePath = '';
    const latestMatch = val.match(/^latest-image:([1-9][0-9]{0,2})$/);
    if (latestMatch) {
      const idx = Number(latestMatch[1]) - 1;
      const upload = recentUploads[idx];
      if (!upload || typeof upload.path !== 'string') {
        throw new Error(`Cannot resolve ${val} in this session; please upload an image first or pass a local image path`);
      }
      filePath = upload.path;
    } else {
      filePath = path.resolve(val);
    }

    const ext = path.extname(filePath).toLowerCase();
    const mimeType = IMAGE_MIME_BY_EXT[ext];
    if (!mimeType) {
      throw new Error(`Unsupported image file type: ${ext || '(none)'}`);
    }
    let st;
    try {
      st = fs.statSync(filePath);
    } catch {
      throw new Error(`Image file not found: ${path.basename(filePath)}`);
    }
    if (!st.isFile()) {
      throw new Error(`Image path is not a file: ${path.basename(filePath)}`);
    }
    if (st.size <= 0 || st.size > MAX_IMAGE_BYTES) {
      throw new Error(`Image file size must be between 1B and ${Math.round(MAX_IMAGE_BYTES / (1024 * 1024))}MB`);
    }

    resolved.push({
      index: i,
      name: path.basename(filePath),
      mimeType,
      bytes: st.size,
      filePath,
    });
  }
  return resolved;
}

export function sanitizeTaskForClient(item) {
  if (!item || typeof item !== 'object') return item;
  const images = Array.isArray(item.images)
    ? item.images.map((img, idx) => ({
        index: typeof img.index === 'number' ? img.index : idx,
        name: String(img.name || `image-${idx + 1}`),
        mimeType: String(img.mimeType || 'image/png'),
        token: item.imageToken || '',
      }))
    : [];
  const { imageToken: _hiddenToken, ...rest } = item;
  return {
    ...rest,
    choices: Array.isArray(item.choices) ? item.choices : [],
    images,
  };
}

export function estimateModelTier(stats) {
  if (!stats || stats.answeredCount === 0) {
    return {
      id: 'uncalibrated',
      name: 'Human-Uncalibrated',
      badge: '待测小模型',
      summary: '尚未完成首轮交卷，派个活试试水吧。',
    };
  }
  const avgTps = stats.avgTps ?? 0;
  const acceptRate = stats.acceptRate ?? 0;

  if (acceptRate < 50) {
    return {
      id: 'slacker',
      name: 'Human-7B-Slacker-Q4',
      badge: '低功耗量化版',
      summary: '高交回率运行中，极具主见的人类子代理。',
    };
  }
  if (avgTps >= 8 && acceptRate >= 80) {
    return {
      id: 'flagship',
      name: 'Human-671B-MoE-Turbo',
      badge: '旗舰满血人类',
      summary: '超高吞吐与高响应率，媲美满血旗舰大模型。',
    };
  }
  if (avgTps >= 4 && acceptRate >= 70) {
    return {
      id: 'instruct',
      name: 'Human-72B-Instruct',
      badge: '高速主力人类',
      summary: '输出稳健敏捷，综合表现极佳的主力子代理。',
    };
  }
  if (avgTps >= 1.8 && acceptRate >= 50) {
    return {
      id: 'thinking',
      name: 'Human-32B-Thinking',
      badge: '深度思考人类',
      summary: '慢思考高推理密度，擅长复杂判断与复核。',
    };
  }
  return {
    id: 'lite',
    name: 'Human-14B-Lite',
    badge: '轻量级小模型',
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
  for (let attempt = 0; attempt < 4; attempt += 1) {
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
  let renamed = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      fs.renameSync(tmp, filePath);
      renamed = true;
      break;
    } catch {
      // Windows antivirus / concurrent reader transient EPERM/EBUSY
    }
  }
  if (!renamed) {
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
    version: 2,
    updatedAt: Date.now(),
    config: { ...DEFAULT_CONFIG },
    tasks: [],
    recentUploads: [],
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
    this._waiters = new Map();
    this._cleanups = new Set();
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  _loadRaw() {
    const raw = readJsonSafe(this.stateFile);
    if (!raw || typeof raw !== 'object') {
      return defaultState();
    }
    return {
      version: 2,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
      config: normalizeConfig(raw.config, DEFAULT_CONFIG),
      tasks: Array.isArray(raw.tasks) ? raw.tasks.filter((t) => t && typeof t === 'object' && t.id) : [],
      recentUploads: Array.isArray(raw.recentUploads)
        ? raw.recentUploads.filter((u) => u && typeof u.path === 'string').slice(0, 12)
        : [],
    };
  }

  _saveRaw(state) {
    const out = {
      version: 2,
      updatedAt: Date.now(),
      config: normalizeConfig(state.config, DEFAULT_CONFIG),
      tasks: trimTasks(state.tasks || []),
      recentUploads: Array.isArray(state.recentUploads) ? state.recentUploads.slice(0, 12) : [],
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
        item.elapsedMs = Math.max(0, now - item.createdAt);
        item.elapsedSec = Number(Math.max(0.1, item.elapsedMs / 1000).toFixed(2));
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
      now: Date.now(),
      config: state.config,
      tasks: state.tasks.map(sanitizeTaskForClient),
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

  recordRecentUploads(uploads = []) {
    if (!Array.isArray(uploads) || uploads.length === 0) return [];
    const state = this.getState();
    const clean = uploads
      .filter((u) => u && typeof u.path === 'string' && u.path.trim())
      .slice(0, 12)
      .map((u) => ({
        path: path.resolve(u.path.trim()),
        name: u.name || path.basename(u.path.trim()),
        mtimeMs: Number(u.mtimeMs) || Date.now(),
      }));
    if (clean.length === 0) return state.recentUploads;
    state.recentUploads = clean;
    this._saveRaw(state);
    return clean;
  }

  createTask({
    task,
    role = '人类子 Agent',
    context = '',
    choices,
    images,
    timeout_seconds,
    timeoutSeconds,
  } = {}) {
    const cleanTask = typeof task === 'string' ? task.trim().slice(0, MAX_TASK_LEN) : '';
    if (!cleanTask) {
      throw new Error('task must be a non-empty string');
    }
    const cleanRole =
      typeof role === 'string' && role.trim() ? role.trim().slice(0, MAX_ROLE_LEN) : '人类子 Agent';
    const cleanContext =
      typeof context === 'string' && context.trim() ? context.trim().slice(0, MAX_CONTEXT_LEN) : '';

    const cleanChoices = validateChoices(choices);
    const state = this.getState();
    const resolvedImages = resolveTaskImages(images, state.recentUploads);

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
      choices: cleanChoices,
      images: resolvedImages,
      imageToken: resolvedImages.length > 0 ? crypto.randomBytes(12).toString('hex') : '',
      status: 'pending',
      createdAt: now,
      timeoutSeconds: timeout,
      deadlineAt: timeout > 0 ? now + timeout * 1000 : null,
      answeredAt: null,
      answer: null,
      selectedChoiceIndex: null,
      elapsedMs: null,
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

  readTaskImage(taskId, token, index) {
    if (typeof taskId !== 'string' || !taskId.trim()) return null;
    if (typeof token !== 'string' || !token.trim()) return null;
    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0) return null;

    const item = this.getTask(taskId.trim());
    if (!item || !item.imageToken || item.imageToken !== token.trim()) return null;
    const img = Array.isArray(item.images) ? item.images[idx] : null;
    if (!img || typeof img.filePath !== 'string') return null;

    try {
      const st = fs.statSync(img.filePath);
      if (!st.isFile() || st.size > MAX_IMAGE_BYTES) return null;
      const data = fs.readFileSync(img.filePath);
      return {
        name: img.name,
        mimeType: img.mimeType || 'image/png',
        data,
      };
    } catch {
      return null;
    }
  }

  settleTask(id, status, answerOrOpts = '') {
    if (!['answered', 'cancelled', 'timeout'].includes(status)) {
      throw new Error(`Invalid task status: ${status}`);
    }
    const state = this.getState();
    const item = state.tasks.find((t) => t.id === id);
    if (!item || item.status !== 'pending') return null;

    const now = Date.now();
    item.status = status;
    item.answeredAt = now;
    item.elapsedMs = Math.max(0, now - item.createdAt);
    item.elapsedSec = Number(Math.max(0.1, item.elapsedMs / 1000).toFixed(2));

    if (status === 'answered') {
      let resolvedText = '';
      let selectedIdx = null;
      const choices = Array.isArray(item.choices) ? item.choices : [];

      if (answerOrOpts && typeof answerOrOpts === 'object') {
        const idx = answerOrOpts.choiceIndex;
        if (idx !== undefined && idx !== null && idx !== '') {
          const numIdx = Number(idx);
          if (!Number.isInteger(numIdx) || numIdx < 0 || numIdx >= choices.length) {
            throw new Error('invalid choiceIndex');
          }
          selectedIdx = numIdx;
          resolvedText = choices[numIdx];
        } else {
          resolvedText = String(answerOrOpts.text ?? answerOrOpts.answer ?? '').trim();
        }
      } else {
        resolvedText = String(answerOrOpts ?? '').trim();
      }

      const cleanAnswer = resolvedText.slice(0, MAX_ANSWER_LEN);
      if (!cleanAnswer) {
        throw new Error('answer must be a non-empty string');
      }
      item.answer = cleanAnswer;
      item.selectedChoiceIndex = selectedIdx;
      item.estTokens = estimateTokens(cleanAnswer);
      item.estTps = Number((item.estTokens / item.elapsedSec).toFixed(2));
    } else {
      item.answer = null;
      item.selectedChoiceIndex = null;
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
      tasks: saved.tasks.map(sanitizeTaskForClient),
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
        const elapsedMs = latest ? Math.max(0, Date.now() - latest.createdAt) : 0;
        finish({
          id,
          status: 'cancelled',
          answer: null,
          selectedChoiceIndex: null,
          elapsedMs,
          elapsedSec: Number(Math.max(0.1, elapsedMs / 1000).toFixed(2)),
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
            selectedChoiceIndex: null,
            elapsedMs: 0,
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
        finish({
          id,
          status: 'cancelled',
          answer: null,
          selectedChoiceIndex: null,
          elapsedMs: 0,
          elapsedSec: 0,
          estTps: null,
        });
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
          // Polling guarantees timely completion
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
