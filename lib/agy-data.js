import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_AGY_HOME = path.join(os.homedir(), '.gemini', 'antigravity-cli');
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;

export function getAgyHome() {
  return process.env.AGY_HOME || DEFAULT_AGY_HOME;
}

export function isValidConversationId(id) {
  return typeof id === 'string' && SAFE_ID_RE.test(id);
}

/**
 * Convert a file:// URI (e.g. "file:///D:/ai%E9%A1%B9%E7%9B%AE/%E8%B7%AF%E7%94%B1%E5%99%A8")
 * into a normalized Windows path ("D:\\ai项目\\路由器").
 */
export function normalizeWorkspacePath(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let p = raw.trim();
  if (p.startsWith('file:///')) {
    p = p.slice('file:///'.length);
    try {
      p = decodeURIComponent(p);
    } catch {
      // Keep raw if malformed percent-encoding
    }
    // Windows drive letter: /D:/... or D:/...
    if (/^\/[a-zA-Z]:/.test(p)) {
      p = p.slice(1);
    }
    p = p.replace(/\//g, '\\');
  } else if (p.startsWith('file://')) {
    p = p.slice('file://'.length);
    try {
      p = decodeURIComponent(p);
    } catch {
      // ignore
    }
    p = p.replace(/\//g, '\\');
  } else {
    p = path.win32.normalize(p);
  }
  // Remove trailing backslash unless it's a drive root like "D:\"
  if (p.length > 3 && p.endsWith('\\')) {
    p = p.slice(0, -1);
  }
  // Uppercase Windows drive letter for consistent grouping
  if (/^[a-z]:\\/.test(p)) {
    p = p[0].toUpperCase() + p.slice(1);
  }
  return p;
}

function parseWorkspaceUris(workspaceUrisJson) {
  if (!workspaceUrisJson) return '';
  try {
    const arr = JSON.parse(workspaceUrisJson);
    if (Array.isArray(arr) && arr.length > 0) {
      return normalizeWorkspacePath(arr[0]);
    }
  } catch {
    // ignore
  }
  return '';
}

function toEpochMs(value) {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Strip <USER_REQUEST>...</USER_REQUEST> and trailing metadata tags from user prompt.
 */
export function cleanUserContent(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const match = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (match) {
    return match[1].trim();
  }
  return raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
    .trim();
}

function readHistoryMap(agyHome) {
  const historyPath = path.join(agyHome, 'history.jsonl');
  const map = new Map();
  if (!fs.existsSync(historyPath)) return map;

  const content = fs.readFileSync(historyPath, 'utf8');
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const id = entry.conversationId;
    if (!id) continue;

    let record = map.get(id);
    if (!record) {
      record = {
        conversationId: id,
        workspace: '',
        firstPrompt: '',
        fallbackPrompt: '',
        lastTimestamp: 0,
      };
      map.set(id, record);
    }

    if (entry.workspace && !record.workspace) {
      record.workspace = normalizeWorkspacePath(entry.workspace);
    }
    const ts = toEpochMs(entry.timestamp);
    if (ts > record.lastTimestamp) {
      record.lastTimestamp = ts;
    }
    const display = typeof entry.display === 'string' ? entry.display.trim() : '';
    if (display) {
      if (entry.type !== 'slash_command' && !record.firstPrompt) {
        record.firstPrompt = display;
      } else if (!record.fallbackPrompt) {
        record.fallbackPrompt = display;
      }
    }
  }
  return map;
}

function readSummaries(agyHome) {
  const dbPath = path.join(agyHome, 'conversation_summaries.db');
  const rows = [];
  if (!fs.existsSync(dbPath)) return rows;

  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const stmt = db.prepare(`
      SELECT
        conversation_id,
        title,
        preview,
        step_count,
        last_modified_time,
        last_user_input_time,
        workspace_uris,
        status,
        parent_conversation_id,
        nesting_depth,
        killed
      FROM conversation_summaries
    `);
    for (const row of stmt.all()) {
      rows.push(row);
    }
  } catch (err) {
    console.error('[agy-data] Failed to read conversation_summaries.db:', err.message);
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
  return rows;
}

function hasConversationDb(agyHome, conversationId) {
  if (!isValidConversationId(conversationId)) return false;
  return fs.existsSync(path.join(agyHome, 'conversations', `${conversationId}.db`));
}

function getTranscriptPath(agyHome, conversationId) {
  if (!isValidConversationId(conversationId)) return null;
  const p = path.join(agyHome, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  return fs.existsSync(p) ? p : null;
}

/**
 * Scan transcript.jsonl for a case-insensitive query string and return a short snippet.
 */
function searchTranscriptFile(filePath, queryLower) {
  try {
    const stat = fs.statSync(filePath);
    // Guard against huge files (>30MB) by reading first/last chunks or streaming
    if (stat.size > 30 * 1024 * 1024) {
      const fd = fs.openSync(filePath, 'r');
      const buf = Buffer.alloc(Math.min(stat.size, 2 * 1024 * 1024));
      fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const text = buf.toString('utf8');
      const idx = text.toLowerCase().indexOf(queryLower);
      if (idx === -1) return null;
      return text.slice(Math.max(0, idx - 40), idx + 80).replace(/\s+/g, ' ').trim();
    }
    const text = fs.readFileSync(filePath, 'utf8');
    const idx = text.toLowerCase().indexOf(queryLower);
    if (idx === -1) return null;
    return text.slice(Math.max(0, idx - 40), idx + 80).replace(/\s+/g, ' ').trim();
  } catch {
    return null;
  }
}

/**
 * Return all projects grouped by workspace path, sorted by most recent activity descending.
 */

function readTranscriptStepCount(transcriptPath) {
  if (!transcriptPath) return 0;
  try {
    const stat = fs.statSync(transcriptPath);
    const tailLen = Math.min(stat.size, 32 * 1024);
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(tailLen);
    fs.readSync(fd, buf, 0, tailLen, stat.size - tailLen);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = lines[i].match(/"step_index"\s*:\s*(\d+)/);
      if (m) return Number(m[1]) + 1;
    }
  } catch {}
  return 0;
}

export function getProjectsAndSessions(searchQuery = '', metadata = {}, includeHidden = false) {
  const agyHome = getAgyHome();
  const historyMap = readHistoryMap(agyHome);
  const summaryRows = readSummaries(agyHome);

  const sessionMap = new Map();

  // 1. Seed from conversation_summaries.db (exclude subagents, killed, and non-resumable sessions)
  for (const row of summaryRows) {
    const id = row.conversation_id;
    if (row.parent_conversation_id || (row.nesting_depth && row.nesting_depth > 0) || row.killed) {
      continue;
    }
    if (!hasConversationDb(agyHome, id)) {
      continue;
    }
    const hist = historyMap.get(id);
    const workspace = parseWorkspaceUris(row.workspace_uris) || hist?.workspace || '';
    const lastModifiedMs = Math.max(
      toEpochMs(row.last_modified_time),
      toEpochMs(row.last_user_input_time),
      hist?.lastTimestamp || 0
    );
    const title = (row.title && row.title !== '(untitled)') ? row.title : '';
    const firstPrompt = hist?.firstPrompt || title || row.preview || hist?.fallbackPrompt || '(无标题会话)';
    const transcriptPath = getTranscriptPath(agyHome, id);

    sessionMap.set(id, {
      id,
      title: title || firstPrompt,
      firstPrompt,
      workspace,
      stepCount: row.step_count || 0,
      status: row.status || '',
      lastActiveMs: lastModifiedMs,
      hasTranscript: Boolean(transcriptPath),
      transcriptPath,
    });
  }

  // 2. Include any resumable sessions present in history.jsonl not yet in summaries
  for (const [id, hist] of historyMap.entries()) {
    if (sessionMap.has(id)) continue;
    if (!hasConversationDb(agyHome, id)) continue;
    const transcriptPath = getTranscriptPath(agyHome, id);
    const firstPrompt = hist.firstPrompt || hist.fallbackPrompt || '(无标题会话)';
    sessionMap.set(id, {
      id,
      title: firstPrompt,
      firstPrompt,
      workspace: hist.workspace || '',
      stepCount: 0,
      status: '',
      lastActiveMs: hist.lastTimestamp || 0,
      hasTranscript: Boolean(transcriptPath),
      transcriptPath,
    });
  }

  const query = (searchQuery || '').trim().toLowerCase();

  // Group into projects by normalized workspace path (case-insensitive key on Windows)
  const projectMap = new Map();
  let hiddenCount = 0;

  for (const session of sessionMap.values()) {
    // Only include sessions that have either a transcript or a workspace/prompt
    if (!session.hasTranscript && !session.workspace) continue;

    const meta = metadata[session.id] || {};
    const alias = meta.alias || '';
    const pinned = Boolean(meta.pinned);
    const hidden = Boolean(meta.hidden);
    if (hidden) {
      hiddenCount += 1;
      if (!includeHidden) continue;
    }

    const projectPath = session.workspace || '__NO_WORKSPACE__';
    const projectKey = projectPath.toLowerCase();
    const projectName =
      projectPath === '__NO_WORKSPACE__'
        ? '未绑定目录的会话'
        : path.win32.basename(projectPath) || projectPath;

    // Search filtering
    let matchSnippet = '';
    if (query) {
      const metaMatch =
        projectName.toLowerCase().includes(query) ||
        projectPath.toLowerCase().includes(query) ||
        session.title.toLowerCase().includes(query) ||
        session.firstPrompt.toLowerCase().includes(query) ||
        alias.toLowerCase().includes(query) ||
        session.id.toLowerCase().includes(query);

      if (!metaMatch) {
        if (session.transcriptPath) {
          const hit = searchTranscriptFile(session.transcriptPath, query);
          if (!hit) continue;
          matchSnippet = hit;
        } else {
          continue;
        }
      }
    }

    let project = projectMap.get(projectKey);
    if (!project) {
      project = {
        key: projectKey,
        name: projectName,
        path: projectPath === '__NO_WORKSPACE__' ? '' : projectPath,
        exists: projectPath !== '__NO_WORKSPACE__' && fs.existsSync(projectPath),
        lastActiveMs: 0,
        hasPinned: false,
        sessions: [],
      };
      projectMap.set(projectKey, project);
    }

    if (session.lastActiveMs > project.lastActiveMs) {
      project.lastActiveMs = session.lastActiveMs;
    }
    if (pinned) project.hasPinned = true;

    project.sessions.push({
      id: session.id,
      title: session.title,
      firstPrompt: session.firstPrompt,
      stepCount: Math.max(session.stepCount || 0, readTranscriptStepCount(session.transcriptPath)),
      lastActiveMs: session.lastActiveMs,
      hasTranscript: session.hasTranscript,
      matchSnippet,
      alias,
      pinned,
      hidden,
    });
  }

  const projects = Array.from(projectMap.values())
    .map((proj) => {
      proj.sessions.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastActiveMs - a.lastActiveMs);
      return proj;
    })
    .sort((a, b) => Number(b.hasPinned) - Number(a.hasPinned) || b.lastActiveMs - a.lastActiveMs);

  return {
    projects,
    stats: {
      projectCount: projects.length,
      sessionCount: projects.reduce((acc, p) => acc + p.sessions.length, 0),
      hiddenCount,
    },
  };
}

/**
 * Parse transcript.jsonl for a given conversation ID into structured messages.
 */
export function getSessionTranscript(conversationId) {
  if (!isValidConversationId(conversationId)) {
    throw new Error('Invalid conversation ID');
  }
  const agyHome = getAgyHome();
  const transcriptPath = getTranscriptPath(agyHome, conversationId);

  // Also grab metadata from summaries/history
  const { projects } = getProjectsAndSessions('');
  let sessionMeta = null;
  let projectMeta = null;
  for (const proj of projects) {
    const found = proj.sessions.find((s) => s.id === conversationId);
    if (found) {
      sessionMeta = found;
      projectMeta = { name: proj.name, path: proj.path, exists: proj.exists };
      break;
    }
  }

  if (!transcriptPath) {
    return {
      session: sessionMeta || { id: conversationId, title: conversationId },
      project: projectMeta,
      messages: [],
      missingTranscript: true,
      totalMessages: 0,
      telemetry: { turns: 0, steps: 0, totalTokens: 0, totalInputTokens: 0, totalCacheTokens: 0, totalOutputTokens: 0, lastContextTokens: 0, cacheHitPct: null },
    };
  }

  const raw = fs.readFileSync(transcriptPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const messages = [];
  let pendingToolOutputs = [];
  const telemetry = { turns: 0, steps: 0, totalTokens: 0, totalInputTokens: 0, totalCacheTokens: 0, totalOutputTokens: 0, lastContextTokens: 0, cacheHitPct: null };

  const flushToolOutputsToLastAssistant = () => {
    if (pendingToolOutputs.length === 0) return;
    const last = messages[messages.length - 1];
    if (last && last.role === 'assistant') {
      last.toolOutputs.push(...pendingToolOutputs);
    } else {
      messages.push({
        role: 'system',
        stepIndex: pendingToolOutputs[0].stepIndex,
        createdAt: pendingToolOutputs[0].createdAt,
        content: '',
        thinking: '',
        toolCalls: [],
        toolOutputs: [...pendingToolOutputs],
      });
    }
    pendingToolOutputs = [];
  };

  for (const line of lines) {
    if (!line.trim()) continue;
    let step;
    try {
      step = JSON.parse(line);
    } catch {
      continue;
    }

    const type = step.type || '';
    const source = step.source || '';
    if (typeof step.step_index === 'number' && step.step_index + 1 > telemetry.steps) {
      telemetry.steps = step.step_index + 1;
    }
    const usage = step.usage || step.token_usage || {};
    const inp = Number(step.input_tokens ?? usage.input_tokens ?? 0) || 0;
    const cread = Number(step.cache_read_tokens ?? step.cache_read_input_tokens ?? usage.cache_read_tokens ?? usage.cache_read_input_tokens ?? 0) || 0;
    const out = Number(step.output_tokens ?? usage.output_tokens ?? 0) || 0;
    if (inp > 0 || cread > 0 || out > 0) {
      telemetry.totalInputTokens += inp;
      telemetry.totalCacheTokens += cread;
      telemetry.totalOutputTokens += out;
      if (inp + cread > 0) telemetry.lastContextTokens = inp + cread;
    }

    if (type === 'USER_INPUT' || source === 'USER_EXPLICIT') {
      telemetry.turns += 1;
      flushToolOutputsToLastAssistant();
      const text = cleanUserContent(step.content || '');
      if (text) {
        messages.push({
          role: 'user',
          stepIndex: step.step_index,
          createdAt: step.created_at || '',
          content: text,
        });
      }
      continue;
    }

    if (type === 'PLANNER_RESPONSE') {
      flushToolOutputsToLastAssistant();
      messages.push({
        role: 'assistant',
        stepIndex: step.step_index,
        createdAt: step.created_at || '',
        model: step.model || '',
        content: (step.content || '').trim(),
        thinking: (step.thinking || '').trim(),
        toolCalls: Array.isArray(step.tool_calls) ? step.tool_calls : [],
        toolOutputs: [],
        inputTokens: step.input_tokens || 0,
        outputTokens: step.output_tokens || 0,
      });
      continue;
    }

    if (type === 'ERROR_MESSAGE') {
      flushToolOutputsToLastAssistant();
      messages.push({
        role: 'error',
        stepIndex: step.step_index,
        createdAt: step.created_at || '',
        content: (step.content || '').trim(),
      });
      continue;
    }

    // GENERIC / SYSTEM_MESSAGE / EPHEMERAL_MESSAGE / CHECKPOINT -> attach as collapsible tool/system outputs
    if (step.content) {
      pendingToolOutputs.push({
        stepIndex: step.step_index,
        type,
        createdAt: step.created_at || '',
        content: String(step.content).trim(),
      });
    }
  }

  flushToolOutputsToLastAssistant();

  const cumPrompt = telemetry.totalInputTokens + telemetry.totalCacheTokens;
  telemetry.totalTokens = cumPrompt + telemetry.totalOutputTokens;
  if (cumPrompt > 0) telemetry.cacheHitPct = (telemetry.totalCacheTokens / cumPrompt) * 100;

  return {
    session: sessionMeta || { id: conversationId, title: conversationId },
    project: projectMeta,
    messages,
    missingTranscript: false,
    totalMessages: messages.length,
    telemetry,
  };
}

export function getUsageAnalytics(metadata = {}) {
  const agyHome = getAgyHome();
  const { projects } = getProjectsAndSessions('', metadata, true);
  let totalSessions = 0, totalTurns = 0, totalSteps = 0, totalInputTokens = 0, totalCacheTokens = 0, totalOutputTokens = 0, peakContextTokens = 0;
  const sessions = [];

  for (const proj of projects) {
    for (const sess of proj.sessions) {
      totalSessions += 1;
      const fallbackDay = sess.lastActiveMs ? new Date(sess.lastActiveMs + 8 * 3600 * 1000).toISOString().slice(0, 10) : '未知';
      const item = {
        id: sess.id,
        title: sess.firstPrompt || sess.title,
        alias: sess.alias || '',
        projectKey: proj.key,
        projectName: proj.name,
        projectPath: proj.path,
        lastActiveMs: sess.lastActiveMs || 0,
        day: fallbackDay,
        turns: 0,
        steps: sess.stepCount || 0,
        inputTokens: 0,
        cacheTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        peakContextTokens: 0,
        models: [],
        daily: [],
      };
      const tp = getTranscriptPath(agyHome, sess.id);
      if (tp) {
        const modelMap = new Map();
        const dayMap = new Map();
        try {
          const lines = fs.readFileSync(tp, 'utf8').split(/\r?\n/);
          for (const line of lines) {
            if (!line.trim()) continue;
            let step;
            try { step = JSON.parse(line); } catch { continue; }
            if (typeof step.step_index === 'number' && step.step_index + 1 > item.steps) item.steps = step.step_index + 1;
            if (step.type === 'USER_INPUT' || step.source === 'USER_EXPLICIT') item.turns += 1;
            const u = step.usage || step.token_usage || {};
            const inp = Number(step.input_tokens ?? u.input_tokens ?? 0) || 0;
            const cr = Number(step.cache_read_tokens ?? step.cache_read_input_tokens ?? u.cache_read_tokens ?? u.cache_read_input_tokens ?? 0) || 0;
            const out = Number(step.output_tokens ?? u.output_tokens ?? 0) || 0;
            if (inp > 0 || cr > 0 || out > 0) {
              item.inputTokens += inp;
              item.cacheTokens += cr;
              item.outputTokens += out;
              if (inp + cr > item.peakContextTokens) item.peakContextTokens = inp + cr;
              const mName = (step.model || step.model_name || step.modelName || step.metadata?.model || '').trim() || '未记录模型';
              const me = modelMap.get(mName) || { tokens: 0, calls: 0 };
              me.tokens += inp + cr + out;
              me.calls += 1;
              modelMap.set(mName, me);
              const ts = step.created_at ? Date.parse(step.created_at) : 0;
              const d = ts > 0 && !Number.isNaN(ts) ? new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10) : fallbackDay;
              if (d !== '未知') {
                const de = dayMap.get(d) || { inputTokens: 0, cacheTokens: 0, outputTokens: 0, tokens: 0, modelMap: new Map() };
                de.inputTokens += inp;
                de.cacheTokens += cr;
                de.outputTokens += out;
                de.tokens += inp + cr + out;
                const dme = de.modelMap.get(mName) || { tokens: 0, calls: 0 };
                dme.tokens += inp + cr + out;
                dme.calls += 1;
                de.modelMap.set(mName, dme);
                dayMap.set(d, de);
              }
            }
          }
        } catch {}
        item.totalTokens = item.inputTokens + item.cacheTokens + item.outputTokens;
        item.models = Array.from(modelMap.entries()).map(([model, v]) => ({ model, ...v })).sort((a, b) => b.tokens - a.tokens);
        item.daily = Array.from(dayMap.entries()).map(([day, v]) => ({
          day,
          inputTokens: v.inputTokens,
          cacheTokens: v.cacheTokens,
          outputTokens: v.outputTokens,
          tokens: v.tokens,
          models: Array.from(v.modelMap.entries()).map(([model, mv]) => ({ model, ...mv })).sort((a, b) => b.tokens - a.tokens),
        })).sort((a, b) => a.day.localeCompare(b.day));
        totalTurns += item.turns;
        totalSteps += item.steps;
        totalInputTokens += item.inputTokens;
        totalCacheTokens += item.cacheTokens;
        totalOutputTokens += item.outputTokens;
        if (item.peakContextTokens > peakContextTokens) peakContextTokens = item.peakContextTokens;
      }
      sessions.push(item);
    }
  }

  const cumPrompt = totalInputTokens + totalCacheTokens;
  const totalTokens = cumPrompt + totalOutputTokens;
  return {
    totalSessions,
    totalTurns,
    totalSteps,
    totalTokens,
    totalInputTokens,
    totalCacheTokens,
    totalOutputTokens,
    peakContextTokens,
    avgCacheHitPct: cumPrompt > 0 ? (totalCacheTokens / cumPrompt) * 100 : null,
    sessions,
  };
}

export function getProjectGitStatus(projectPath) {
  const empty = { isGit: false, branch: '', dirtyCount: 0, ahead: 0, behind: 0 };
  if (!projectPath || !fs.existsSync(projectPath)) return empty;
  const res = spawnSync('git', ['-C', projectPath, 'status', '--porcelain', '-b'], { encoding: 'utf8', windowsHide: true });
  if (res.status !== 0 || !res.stdout) return empty;
  const lines = res.stdout.split(/\r?\n/);
  const info = { isGit: true, branch: '', dirtyCount: 0, ahead: 0, behind: 0 };
  lines.forEach((line, idx) => {
    if (idx === 0 && line.startsWith('## ')) {
      const rest = line.slice(3);
      info.branch = rest.split('...')[0].replace(/^No commits yet on /, '').split(' ')[0].trim();
      const mAhead = rest.match(/ahead (\d+)/);
      const mBehind = rest.match(/behind (\d+)/);
      if (mAhead) info.ahead = Number(mAhead[1]);
      if (mBehind) info.behind = Number(mBehind[1]);
    } else if (line.trim()) {
      info.dirtyCount += 1;
    }
  });
  return info;
}

function resolveMcpSettingsPath() {
  const agyHome = getAgyHome();
  const geminiRoot = path.dirname(agyHome);
  const globalCfg = path.join(geminiRoot, 'config', 'mcp_config.json');
  const candidates = [
    globalCfg,
    path.join(agyHome, 'mcp_config.json'),
    path.join(geminiRoot, 'antigravity', 'mcp_config.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  const legacySettings = path.join(agyHome, 'settings.json');
  try {
    if (fs.existsSync(legacySettings)) {
      const root = JSON.parse(fs.readFileSync(legacySettings, 'utf8'));
      if (root?.mcpServers && Object.keys(root.mcpServers).length > 0) {
        return legacySettings;
      }
    }
  } catch {}
  return globalCfg;
}

export function readMcpConfig() {
  const configPath = resolveMcpSettingsPath();
  let mcpServers = {};
  try {
    if (fs.existsSync(configPath)) {
      const root = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (root && typeof root.mcpServers === 'object' && root.mcpServers) {
        mcpServers = root.mcpServers;
      }
    }
  } catch {}
  return { configPath, mcpServers };
}

export function writeMcpConfig(mcpServers) {
  if (!mcpServers || typeof mcpServers !== 'object' || Array.isArray(mcpServers)) {
    throw new Error('mcpServers 必须是 JSON 对象');
  }
  const configPath = resolveMcpSettingsPath();
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  let root = {};
  try {
    if (fs.existsSync(configPath)) root = JSON.parse(fs.readFileSync(configPath, 'utf8')) || {};
  } catch {}
  root.mcpServers = mcpServers;
  fs.writeFileSync(configPath, JSON.stringify(root, null, 2), 'utf8');
  return { configPath, mcpServers };
}
