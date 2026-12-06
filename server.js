import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAgyHome, getProjectsAndSessions, getSessionTranscript } from './lib/agy-data.js';
import { launchWindowsTerminal, openExplorer } from './lib/launcher.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const SETTINGS_PATH = path.join(__dirname, 'settings.json');
const PORT = Number(process.env.PORT || 3847);
const HOST = '127.0.0.1';

const DEFAULT_SETTINGS = {
  closeAction: 'tray', // 'tray' | 'exit'
};

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
      return {
        closeAction: parsed.closeAction === 'exit' ? 'exit' : 'tray',
      };
    }
  } catch {
    // ignore malformed settings
  }
  return { ...DEFAULT_SETTINGS };
}

function saveSettings(next) {
  const sanitized = {
    closeAction: next?.closeAction === 'exit' ? 'exit' : 'tray',
  };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(sanitized, null, 2), 'utf8');
  return sanitized;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(resolved).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, agyHome: getAgyHome(), port: PORT });
    }

    if (req.method === 'GET' && pathname === '/api/settings') {
      return sendJson(res, 200, loadSettings());
    }

    if (req.method === 'POST' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, saveSettings(body));
    }

    if (req.method === 'GET' && pathname === '/api/projects') {
      const query = url.searchParams.get('q') || '';
      const data = getProjectsAndSessions(query);
      return sendJson(res, 200, data);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/sessions/')) {
      const id = decodeURIComponent(pathname.slice('/api/sessions/'.length));
      const data = getSessionTranscript(id);
      return sendJson(res, 200, data);
    }

    if (req.method === 'POST' && pathname === '/api/launch/continue') {
      const body = await readJsonBody(req);
      const result = launchWindowsTerminal({
        projectPath: body.projectPath,
        conversationId: body.conversationId,
      });
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (req.method === 'POST' && pathname === '/api/launch/new') {
      const body = await readJsonBody(req);
      const result = launchWindowsTerminal({
        projectPath: body.projectPath,
      });
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (req.method === 'POST' && pathname === '/api/launch/explorer') {
      const body = await readJsonBody(req);
      const result = openExplorer({
        projectPath: body.projectPath,
      });
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (req.method === 'GET') {
      return serveStatic(pathname, res);
    }

    sendJson(res, 405, { error: 'Method Not Allowed' });
  } catch (err) {
    sendJson(res, 400, { error: err?.message || 'Internal Server Error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Antigravity CLI Desktop Manager listening at http://${HOST}:${PORT}`);
});
