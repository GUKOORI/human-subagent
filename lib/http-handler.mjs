import { DESCRIPTION_PRESETS, biasBandInfo } from './guidance.mjs';
import { sanitizeTaskForClient } from './store.mjs';

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024; // 1 MB

function sendJson(res, statusCode, obj) {
  if (res.writableEnded) return;
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let rejected = false;

    req.on('data', (chunk) => {
      if (rejected) return;
      total += chunk.length;
      if (total > maxBytes) {
        rejected = true;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (rejected) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('Request body must be a JSON object');
          err.statusCode = 400;
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (rejected) return;
      rejected = true;
      reject(err);
    });
  });
}

export function createApiActions(store) {
  return {
    getTasks() {
      const snap = store.getSnapshot();
      return {
        ...snap,
        biasBand: biasBandInfo(snap.config.delegationBias),
        presets: DESCRIPTION_PRESETS,
      };
    },

    updateConfig(body = {}) {
      const config = store.updateConfig(body || {});
      return {
        ok: true,
        config,
        biasBand: biasBandInfo(config.delegationBias),
        stats: store.getSnapshot().stats,
      };
    },

    dispatchTask(body = {}) {
      const task = store.createTask(body || {});
      return { ok: true, task: sanitizeTaskForClient(task) };
    },

    submitTask(id, answerOrOpts) {
      const taskId = typeof id === 'string' ? id.trim() : '';
      if (!taskId) {
        const err = new Error('task id is required');
        err.statusCode = 400;
        throw err;
      }

      const payload =
        answerOrOpts && typeof answerOrOpts === 'object'
          ? {
              choiceIndex: answerOrOpts.choiceIndex,
              text: answerOrOpts.text ?? answerOrOpts.answer,
            }
          : String(answerOrOpts ?? '').trim();

      if (typeof payload === 'string' && !payload) {
        const err = new Error('answer must be a non-empty string');
        err.statusCode = 400;
        throw err;
      }

      let settled;
      try {
        settled = store.settleTask(taskId, 'answered', payload);
      } catch (err) {
        err.statusCode = 400;
        throw err;
      }

      if (!settled) {
        return { ok: false, statusCode: 404, error: 'Pending task not found', task: null };
      }
      return { ok: true, task: sanitizeTaskForClient(settled) };
    },

    cancelTask(id) {
      const taskId = typeof id === 'string' ? id.trim() : '';
      if (!taskId) {
        const err = new Error('task id is required');
        err.statusCode = 400;
        throw err;
      }
      const settled = store.settleTask(taskId, 'cancelled', '');
      if (!settled) {
        return { ok: false, statusCode: 404, error: 'Pending task not found', task: null };
      }
      return { ok: true, task: sanitizeTaskForClient(settled) };
    },

    getImageData(body = {}) {
      const taskId = body.taskId ?? body.id;
      const token = body.token;
      const index = body.index;
      const img = store.readTaskImage(taskId, token, index);
      if (!img) {
        return { ok: false, statusCode: 404, error: 'Image not found' };
      }
      return {
        ok: true,
        name: img.name,
        mimeType: img.mimeType,
        dataUrl: `data:${img.mimeType};base64,${img.data.toString('base64')}`,
      };
    },

    clearHistory() {
      const result = store.clearHistory();
      return { ok: true, ...result };
    },
  };
}

export function createHttpHandler(store, { getHtml, maxBodyBytes = DEFAULT_MAX_BODY_BYTES } = {}) {
  const actions = createApiActions(store);

  return async function handleHttpRequest(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Invalid URL' });
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      try {
        const html = typeof getHtml === 'function' ? getHtml() : '';
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(html);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err?.message || 'Failed to render UI' });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, status: 'ok', version: '2.0.0' });
    }

    if (req.method === 'GET' && url.pathname === '/api/tasks') {
      return sendJson(res, 200, actions.getTasks());
    }

    if (req.method === 'GET' && url.pathname === '/api/image') {
      const taskId = url.searchParams.get('taskId') || '';
      const token = url.searchParams.get('token') || '';
      const index = url.searchParams.get('index') || '';
      const img = store.readTaskImage(taskId, token, index);
      if (!img) {
        return sendJson(res, 404, { ok: false, error: 'Image not found' });
      }
      res.writeHead(200, {
        'Content-Type': img.mimeType,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(img.data);
      return;
    }

    if (req.method === 'POST') {
      let body;
      try {
        body = await readJsonBody(req, maxBodyBytes);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }

      try {
        if (url.pathname === '/api/config') {
          return sendJson(res, 200, actions.updateConfig(body));
        }

        if (url.pathname === '/api/dispatch') {
          return sendJson(res, 200, actions.dispatchTask(body));
        }

        if (url.pathname === '/api/submit') {
          const out = actions.submitTask(body.id, {
            choiceIndex: body.choiceIndex,
            text: body.text,
            answer: body.answer,
          });
          return sendJson(res, out.statusCode || 200, out);
        }

        if (url.pathname === '/api/cancel') {
          const out = actions.cancelTask(body.id);
          return sendJson(res, out.statusCode || 200, out);
        }

        if (url.pathname === '/api/image') {
          const out = actions.getImageData(body);
          return sendJson(res, out.statusCode || 200, out);
        }

        if (url.pathname === '/api/history/clear') {
          return sendJson(res, 200, actions.clearHistory());
        }

        const mSubmit = url.pathname.match(/^\/api\/tasks\/([^/]+)\/submit$/);
        if (mSubmit) {
          const id = decodeURIComponent(mSubmit[1]);
          const out = actions.submitTask(id, {
            choiceIndex: body.choiceIndex,
            text: body.text,
            answer: body.answer,
          });
          return sendJson(res, out.statusCode || 200, out);
        }

        const mCancel = url.pathname.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
        if (mCancel) {
          const id = decodeURIComponent(mCancel[1]);
          const out = actions.cancelTask(id);
          return sendJson(res, out.statusCode || 200, out);
        }

        return sendJson(res, 404, { ok: false, error: 'Not found' });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  };
}
