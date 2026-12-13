import fs from 'node:fs';
import path from 'node:path';
import { HumanSubagentStore } from '../lib/store.mjs';
import { renderPreInvocationMessage } from '../lib/guidance.mjs';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

function collectRecentUploads(payload) {
  const found = [];
  const seen = new Set();

  const rawAtts = payload?.attachments || payload?.userAttachments || [];
  if (Array.isArray(rawAtts)) {
    for (const att of rawAtts) {
      const p = typeof att?.path === 'string' ? att.path.trim() : '';
      if (p && IMAGE_EXT_RE.test(p) && fs.existsSync(p)) {
        const resolved = path.resolve(p);
        if (!seen.has(resolved)) {
          seen.add(resolved);
          found.push({
            path: resolved,
            name: path.basename(resolved),
            mtimeMs: Date.now(),
          });
        }
      }
    }
  }

  const artDir = payload?.artifactDirectoryPath;
  if (typeof artDir === 'string' && artDir.trim()) {
    const uploadDir = path.join(artDir.trim(), '.user_uploaded');
    try {
      if (fs.existsSync(uploadDir)) {
        const files = fs
          .readdirSync(uploadDir)
          .filter((f) => IMAGE_EXT_RE.test(f))
          .map((f) => {
            const full = path.join(uploadDir, f);
            const st = fs.statSync(full);
            return { path: full, name: f, mtimeMs: st.mtimeMs };
          })
          .sort((a, b) => b.mtimeMs - a.mtimeMs)
          .slice(0, 8);

        for (const f of files) {
          if (!seen.has(f.path)) {
            seen.add(f.path);
            found.push(f);
          }
        }
      }
    } catch {
      // Ignore upload directory scan errors
    }
  }

  return found;
}

export function handlePreInvocation(store, payload = {}) {
  const uploads = collectRecentUploads(payload);
  if (uploads.length > 0) {
    store.recordRecentUploads(uploads);
  }

  const config = store.getConfig();
  const message = renderPreInvocationMessage(config);
  if (!message) {
    return {};
  }

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: message,
        },
      },
    ],
  };
}

async function main() {
  const raw = await readStdin();
  let payload = {};
  try {
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    payload = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    payload = {};
  }

  const event = String(payload?.hookEventName || payload?.event || 'PreInvocation');
  const store = new HumanSubagentStore();
  let out = {};

  if (event === 'PreInvocation' || !event) {
    out = handlePreInvocation(store, payload);
  }

  process.stdout.write(`${JSON.stringify(out)}\n`);
}

main().catch(() => {
  process.stdout.write('{}\n');
});
