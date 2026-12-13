import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { HumanSubagentStore } from '../../lib/store.mjs';
import { createApiActions, createHttpHandler } from '../../lib/http-handler.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_FILE = path.join(__dirname, 'index.html');
const store = new HumanSubagentStore();
const actions = createApiActions(store);

function readHtml() {
  return fs.readFileSync(HTML_FILE, 'utf8');
}

function resolveStandalonePort() {
  const raw = process.env.SIDECAR_PORT ?? process.env.PORT;
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) {
      return parsed;
    }
  }
  return 8795;
}

let SidecarApp = null;
try {
  const sdk = await import('sidecar_sdk');
  SidecarApp = sdk.SidecarApp;
} catch {
  // Standalone fallback when not launched inside Antigravity sidecar host
}

const isSidecarEnv = Boolean(
  process.env.ANTIGRAVITY_LS_ADDRESS &&
  process.env.ANTIGRAVITY_CSRF_TOKEN &&
  process.env.ANTIGRAVITY_SIDECAR_WEB_PORT &&
  SidecarApp
);

if (isSidecarEnv) {
  const app = new SidecarApp();
  app.page('/', () => readHtml());
  app.api('/api/tasks', () => actions.getTasks(), 'GET');
  app.api('/api/config', (data) => actions.updateConfig(data), 'POST');
  app.api('/api/dispatch', (data) => {
    try {
      return actions.dispatchTask(data);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }, 'POST');
  app.api('/api/submit', (data) => {
    try {
      return actions.submitTask(data?.id, {
        choiceIndex: data?.choiceIndex,
        text: data?.text,
        answer: data?.answer,
      });
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }, 'POST');
  app.api('/api/cancel', (data) => {
    try {
      return actions.cancelTask(data?.id);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }, 'POST');
  app.api('/api/image', (data) => {
    try {
      return actions.getImageData(data);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }, 'POST');
  app.api('/api/history/clear', () => actions.clearHistory(), 'POST');
  await app.run();
  console.log('[human-subagent sidecar] registered and running');
} else {
  const requestedPort = resolveStandalonePort();
  const server = http.createServer(createHttpHandler(store, { getHtml: readHtml }));

  const onListening = () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
    console.log(`[human-subagent sidecar] standalone listening at http://127.0.0.1:${actualPort}`);
  };

  server.on('error', (err) => {
    if (err?.code === 'EADDRINUSE' && requestedPort !== 0) {
      server.listen(0, '127.0.0.1', onListening);
    } else {
      console.error(`[human-subagent sidecar] server error: ${err?.message || err}`);
      process.exitCode = 1;
    }
  });

  server.listen(requestedPort, '127.0.0.1', onListening);

  const shutdown = () => {
    store.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
