const DEFAULT_MAX_BODY_BYTES = 1024 * 1024; // 1 MB

function sendJson(res, statusCode, obj) {
  if (res.writableEnded) return;
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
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
      return store.getSnapshot();
    },

    updateConfig(body = {}) {
      const config = store.updateConfig(body || {});
      return { ok: true, config, stats: store.getSnapshot().stats };
    },

    dispatchTask(body = {}) {
      const task = store.createTask(body || {});
      return { ok: true, task };
    },

    submitTask(id, answer) {
      const taskId = typeof id === 'string' ? id.trim() : '';
      if (!taskId) {
        const err = new Error('task id is required');
        err.statusCode = 400;
        throw err;
      }
      const cleanAnswer = typeof answer === 'string' ? answer.trim() : '';
      if (!cleanAnswer) {
        const err = new Error('answer must be a non-empty string');
        err.statusCode = 400;
        throw err;
      }
      const settled = store.settleTask(taskId, 'answered', cleanAnswer);
      if (!settled) {
        return { ok: false, statusCode: 404, error: 'Pending task not found', task: null };
      }
      return { ok: true, task: settled };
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
      return { ok: true, task: settled };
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
        });
        res.end(html);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err?.message || 'Failed to render UI' });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, status: 'ok' });
    }

    if (req.method === 'GET' && url.pathname === '/api/tasks') {
      return sendJson(res, 200, actions.getTasks());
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
          const out = actions.submitTask(body.id, body.answer);
          return sendJson(res, out.statusCode || 200, out);
        }

        if (url.pathname === '/api/cancel') {
          const out = actions.cancelTask(body.id);
          return sendJson(res, out.statusCode || 200, out);
        }

        if (url.pathname === '/api/history/clear') {
          return sendJson(res, 200, actions.clearHistory());
        }

        const mSubmit = url.pathname.match(/^\/api\/tasks\/([^/]+)\/submit$/);
        if (mSubmit) {
          const id = decodeURIComponent(mSubmit[1]);
          const out = actions.submitTask(id, body.answer);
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
