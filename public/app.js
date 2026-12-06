(function () {
  window.addEventListener('error', (e) => {
    const el = document.getElementById('projectTree');
    if (el) el.innerHTML = `<div class="loading-state">JS Error: ${e.message}</div>`;
  });

  window.addEventListener('unhandledrejection', (e) => {
    const el = document.getElementById('projectTree');
    if (el) el.innerHTML = `<div class="loading-state">Promise Error: ${e.reason}</div>`;
  });

  function isTauriEnv() {
    return Boolean(
      (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) ||
      (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke)
    );
  }

  function tauriInvoke(cmd, args) {
    if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) {
      return window.__TAURI__.core.invoke(cmd, args);
    }
    if (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke) {
      return window.__TAURI_INTERNALS__.invoke(cmd, args);
    }
    return Promise.reject(new Error('Tauri API 不可用'));
  }

  const inTauri = isTauriEnv();

const api = {
  async getProjects(query = '') {
    if (inTauri) {
      return tauriInvoke('get_projects', { query });
    }
    const url = query ? `/api/projects?q=${encodeURIComponent(query)}` : '/api/projects';
    const res = await fetch(url);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '加载失败');
    return data;
  },
  async getTranscript(id) {
    if (inTauri) {
      return tauriInvoke('get_transcript', { id });
    }
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '加载对话失败');
    return data;
  },
  async getSettings() {
    if (inTauri) {
      return tauriInvoke('get_settings');
    }
    const res = await fetch('/api/settings');
    return res.json();
  },
  async saveSettings(closeAction) {
    if (inTauri) {
      return tauriInvoke('save_settings', { closeAction });
    }
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ closeAction }),
    });
    if (!res.ok) throw new Error('保存失败');
    return res.json();
  },
  async launchContinue(projectPath, conversationId) {
    if (inTauri) {
      return tauriInvoke('launch_continue', { projectPath, conversationId });
    }
    const res = await fetch('/api/launch/continue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath, conversationId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '操作失败');
    return data;
  },
  async launchNew(projectPath) {
    if (inTauri) {
      return tauriInvoke('launch_new', { projectPath });
    }
    const res = await fetch('/api/launch/new', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '操作失败');
    return data;
  },
  async openExplorer(projectPath) {
    if (inTauri) {
      return tauriInvoke('open_explorer', { projectPath });
    }
    const res = await fetch('/api/launch/explorer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '操作失败');
    return data;
  },
};

const RENDER_BATCH = 30;

const state = {
  projects: [],
  expandedProjects: new Set(),
  selectedProject: null,
  selectedSessionId: null,
  searchQuery: '',
  allMessages: [],
  renderedStartIndex: 0,
  isLoadingOlder: false,
};

const els = {
  statsLabel: document.getElementById('statsLabel'),
  settingsBtn: document.getElementById('settingsBtn'),
  settingsModal: document.getElementById('settingsModal'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
  refreshBtn: document.getElementById('refreshBtn'),
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  projectTree: document.getElementById('projectTree'),
  topBar: document.getElementById('topBar'),
  bottomDock: document.getElementById('bottomDock'),
  activeProjectName: document.getElementById('activeProjectName'),
  activeSessionBadge: document.getElementById('activeSessionBadge'),
  activeProjectPath: document.getElementById('activeProjectPath'),
  copyPathBtn: document.getElementById('copyPathBtn'),
  btnContinue: document.getElementById('btnContinue'),
  btnNewSession: document.getElementById('btnNewSession'),
  btnOpenFolder: document.getElementById('btnOpenFolder'),
  conversationContainer: document.getElementById('conversationContainer'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;
function showToast(msg, isError = false) {
  els.toast.textContent = msg;
  els.toast.classList.toggle('error', isError);
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2600);
}

function formatRelativeTime(ms) {
  if (!ms) return '未知时间';
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}天前`;
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatIsoTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { hour12: false });
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast('复制失败，请手动复制', true);
  }
}

async function loadProjects(query = '') {
  els.refreshBtn.classList.add('spinning');
  try {
    const data = await api.getProjects(query);

    state.projects = data.projects || [];
    els.statsLabel.textContent = `${data.stats.projectCount} 个项目 · ${data.stats.sessionCount} 个会话`;

    // Auto-expand first project or all matched projects during search
    if (query) {
      state.projects.forEach((p) => state.expandedProjects.add(p.key));
    } else if (state.expandedProjects.size === 0 && state.projects.length > 0) {
      state.expandedProjects.add(state.projects[0].key);
    }

    renderProjectTree();
  } catch (err) {
    els.projectTree.innerHTML = `<div class="loading-state">加载失败: ${MarkdownRenderer.escapeHtml(err.message)}</div>`;
  } finally {
    els.refreshBtn.classList.remove('spinning');
  }
}

function renderProjectTree() {
  if (state.projects.length === 0) {
    els.projectTree.innerHTML = `<div class="loading-state">${state.searchQuery ? '未找到匹配的项目或会话' : '暂无本地会话记录'}</div>`;
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const project of state.projects) {
    const group = document.createElement('div');
    const isExpanded = state.expandedProjects.has(project.key);
    group.className = `project-group${isExpanded ? ' expanded' : ''}`;

    const header = document.createElement('button');
    header.className = 'project-header';
    header.type = 'button';
    header.innerHTML = `
      <svg class="project-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="9 18 15 12 9 6" />
      </svg>
      <div class="project-header-info">
        <div class="project-header-name">
          ${!project.exists && project.path ? '<span class="missing-dot" title="本地目录已不存在"></span>' : ''}
          <span>${MarkdownRenderer.escapeHtml(project.name)}</span>
        </div>
        <div class="project-header-sub">${MarkdownRenderer.escapeHtml(project.path || '无工作区路径')}</div>
      </div>
      <span class="project-count">${project.sessions.length}</span>
    `;
    header.addEventListener('click', () => {
      if (state.expandedProjects.has(project.key)) {
        state.expandedProjects.delete(project.key);
        group.classList.remove('expanded');
      } else {
        state.expandedProjects.add(project.key);
        group.classList.add('expanded');
      }
    });

    const list = document.createElement('div');
    list.className = 'session-list';

    for (const session of project.sessions) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `session-item${state.selectedSessionId === session.id ? ' active' : ''}`;
      item.innerHTML = `
        <div class="session-summary">${MarkdownRenderer.escapeHtml(session.firstPrompt || session.title)}</div>
        ${session.matchSnippet ? `<div class="session-snippet">${MarkdownRenderer.escapeHtml(session.matchSnippet)}</div>` : ''}
        <div class="session-meta">
          <span>${formatRelativeTime(session.lastActiveMs)}</span>
          <span>${session.stepCount ? `${session.stepCount} steps` : ''}</span>
        </div>
      `;
      item.addEventListener('click', () => selectSession(project, session));
      list.appendChild(item);
    }

    group.appendChild(header);
    group.appendChild(list);
    fragment.appendChild(group);
  }

  els.projectTree.innerHTML = '';
  els.projectTree.appendChild(fragment);
}

async function selectSession(project, session) {
  state.selectedProject = project;
  state.selectedSessionId = session.id;
  renderProjectTree();

  els.topBar.classList.remove('hidden');
  els.bottomDock.classList.remove('hidden');
  els.activeProjectName.textContent = project.name;
  els.activeSessionBadge.textContent = session.id.slice(0, 8);
  els.activeSessionBadge.dataset.fullId = session.id;
  els.activeProjectPath.textContent = project.path || '(未绑定本地目录)';

  const hasValidDir = Boolean(project.path && project.exists);
  els.btnContinue.disabled = !hasValidDir;
  els.btnNewSession.disabled = !hasValidDir;
  els.btnOpenFolder.disabled = !hasValidDir;

  els.conversationContainer.innerHTML = '<div class="loading-state">正在加载对话记录...</div>';

  try {
    const data = await api.getTranscript(session.id);
    renderConversation(data);
  } catch (err) {
    els.conversationContainer.innerHTML = `<div class="loading-state">加载失败: ${MarkdownRenderer.escapeHtml(err.message)}</div>`;
  }
}

function createMessageElement(msg) {
  if (msg.role === 'user') {
    const el = document.createElement('div');
    el.className = 'msg-user';
    el.innerHTML = `
      <div class="msg-header">
        <span class="role-badge role-user">你</span>
        <span>${formatIsoTime(msg.createdAt)}</span>
      </div>
      <div class="md-body">${MarkdownRenderer.render(msg.content)}</div>
    `;
    return el;
  }

  if (msg.role === 'error') {
    const el = document.createElement('div');
    el.className = 'msg-error';
    el.innerHTML = `
      <div class="msg-header">
        <span class="role-badge role-error">错误</span>
        <span>${formatIsoTime(msg.createdAt)}</span>
      </div>
      <div class="md-body">${MarkdownRenderer.render(msg.content)}</div>
    `;
    return el;
  }

  const el = document.createElement('div');
  el.className = 'msg-assistant';

  let html = `
    <div class="msg-header">
      <span class="role-badge role-assistant">${msg.role === 'assistant' ? 'Antigravity' : '系统日志'}</span>
      ${msg.model ? `<span class="model-tag">${MarkdownRenderer.escapeHtml(msg.model)}</span>` : ''}
      <span>${formatIsoTime(msg.createdAt)}</span>
    </div>
  `;

  if (msg.thinking) {
    html += `
      <details class="collapsible">
        <summary>思考过程 (${msg.thinking.length} 字)</summary>
        <div class="collapsible-body"><pre class="thinking-text">${MarkdownRenderer.escapeHtml(msg.thinking)}</pre></div>
      </details>
    `;
  }

  if ((msg.toolCalls && msg.toolCalls.length > 0) || (msg.toolOutputs && msg.toolOutputs.length > 0)) {
    const callNames = (msg.toolCalls || []).map((t) => t.name).filter(Boolean);
    const summaryLabel = callNames.length > 0
      ? `工具调用 (${callNames.length} 次): ${callNames.join(', ')}`
      : `执行输出 (${msg.toolOutputs.length} 条)`;

    let bodyHtml = '';
    for (const tc of (msg.toolCalls || [])) {
      const argsStr = typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {}, null, 2);
      bodyHtml += `
        <div class="tool-call-card">
          <div class="tool-call-name">${MarkdownRenderer.escapeHtml(tc.name || 'tool')}</div>
          <pre class="tool-call-args">${MarkdownRenderer.escapeHtml(argsStr)}</pre>
        </div>
      `;
    }
    for (const out of (msg.toolOutputs || [])) {
      bodyHtml += `
        <div class="tool-call-card">
          <div class="tool-call-name">${MarkdownRenderer.escapeHtml(out.type || 'OUTPUT')}</div>
          <pre class="tool-output-pre">${MarkdownRenderer.escapeHtml(out.content)}</pre>
        </div>
      `;
    }

    html += `
      <details class="collapsible">
        <summary>${MarkdownRenderer.escapeHtml(summaryLabel)}</summary>
        <div class="collapsible-body">${bodyHtml}</div>
      </details>
    `;
  }

  if (msg.content) {
    html += `<div class="md-body">${MarkdownRenderer.render(msg.content)}</div>`;
  }

  el.innerHTML = html;
  return el;
}

function updateLoadMoreBar(list) {
  const existing = list.querySelector('.load-more-bar');
  if (existing) existing.remove();
  if (state.renderedStartIndex <= 0) return;

  const bar = document.createElement('div');
  bar.className = 'load-more-bar';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'load-more-btn';
  btn.textContent = `向上滑动或点击加载更早的消息 (剩余 ${state.renderedStartIndex} 条)`;
  btn.addEventListener('click', prependOlderMessages);
  bar.appendChild(btn);
  list.prepend(bar);
}

function prependOlderMessages() {
  if (state.isLoadingOlder || state.renderedStartIndex <= 0) return;
  const list = els.conversationContainer.querySelector('.message-list');
  if (!list) return;

  state.isLoadingOlder = true;
  const prevScrollHeight = els.conversationContainer.scrollHeight;
  const prevScrollTop = els.conversationContainer.scrollTop;

  const newStart = Math.max(0, state.renderedStartIndex - RENDER_BATCH);
  const slice = state.allMessages.slice(newStart, state.renderedStartIndex);
  const frag = document.createDocumentFragment();
  for (const msg of slice) {
    frag.appendChild(createMessageElement(msg));
  }

  const bar = list.querySelector('.load-more-bar');
  if (bar) bar.remove();
  list.prepend(frag);
  state.renderedStartIndex = newStart;
  updateLoadMoreBar(list);

  // Preserve visual scroll position
  const newScrollHeight = els.conversationContainer.scrollHeight;
  els.conversationContainer.scrollTop = prevScrollTop + (newScrollHeight - prevScrollHeight);
  state.isLoadingOlder = false;
}

function renderConversation(data) {
  if (data.missingTranscript || !data.messages || data.messages.length === 0) {
    state.allMessages = [];
    state.renderedStartIndex = 0;
    els.conversationContainer.innerHTML = `
      <div class="empty-welcome">
        <h3>暂无可读的文本对话记录</h3>
        <p>该会话可能尚未生成 transcript.jsonl，或仅包含二进制数据库记录。你仍可直接点击右上角【一键继续会话】在终端中恢复它。</p>
      </div>
    `;
    return;
  }

  state.allMessages = data.messages;
  state.renderedStartIndex = Math.max(0, data.messages.length - RENDER_BATCH);

  const list = document.createElement('div');
  list.className = 'message-list';

  for (let i = state.renderedStartIndex; i < data.messages.length; i++) {
    list.appendChild(createMessageElement(data.messages[i]));
  }
  updateLoadMoreBar(list);

  els.conversationContainer.innerHTML = '';
  els.conversationContainer.appendChild(list);
  // Default to bottom (latest messages) so user can scroll up
  els.conversationContainer.scrollTop = els.conversationContainer.scrollHeight;
}

els.conversationContainer.addEventListener('scroll', () => {
  if (state.renderedStartIndex > 0 && els.conversationContainer.scrollTop < 120) {
    prependOlderMessages();
  }
});

// Event Delegation for Code Block Copy Buttons
els.conversationContainer.addEventListener('click', (e) => {
  const btn = e.target.closest('.copy-code-btn');
  if (!btn) return;
  const block = btn.closest('.code-block');
  const code = block?.dataset.code || block?.querySelector('pre')?.textContent || '';
  copyText(code, '代码已复制到剪贴板');
});

// Top Bar Actions
els.copyPathBtn.addEventListener('click', () => {
  const p = state.selectedProject?.path;
  if (p) copyText(p, '项目路径已复制');
});

els.activeSessionBadge.addEventListener('click', () => {
  const id = els.activeSessionBadge.dataset.fullId;
  if (id) copyText(id, `已复制 Session ID: ${id}`);
});

async function runAction(fn, successMsg) {
  try {
    await fn();
    showToast(successMsg);
  } catch (err) {
    showToast(typeof err === 'string' ? err : (err?.message || '操作失败'), true);
  }
}

els.btnContinue.addEventListener('click', () => {
  if (!state.selectedProject?.path || !state.selectedSessionId) return;
  runAction(
    () => api.launchContinue(state.selectedProject.path, state.selectedSessionId),
    '已在 Windows Terminal 中继续会话'
  );
});

els.btnNewSession.addEventListener('click', () => {
  if (!state.selectedProject?.path) return;
  runAction(
    () => api.launchNew(state.selectedProject.path),
    '已在 Windows Terminal 中新建会话'
  );
});

els.btnOpenFolder.addEventListener('click', () => {
  if (!state.selectedProject?.path) return;
  runAction(
    () => api.openExplorer(state.selectedProject.path),
    '已打开文件夹'
  );
});

// Search & Refresh
let searchDebounce = null;
els.searchInput.addEventListener('input', () => {
  const q = els.searchInput.value;
  state.searchQuery = q;
  els.clearSearchBtn.classList.toggle('hidden', !q);
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => loadProjects(q), 220);
});

els.clearSearchBtn.addEventListener('click', () => {
  els.searchInput.value = '';
  state.searchQuery = '';
  els.clearSearchBtn.classList.add('hidden');
  loadProjects('');
});

els.refreshBtn.addEventListener('click', () => loadProjects(state.searchQuery));

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    els.searchInput.focus();
    els.searchInput.select();
  }
});

// Settings Modal
async function openSettingsModal() {
  try {
    const settings = await api.getSettings();
    const val = settings.closeAction === 'exit' ? 'exit' : 'tray';
    const radio = document.querySelector(`input[name="closeAction"][value="${val}"]`);
    if (radio) radio.checked = true;
  } catch {
    // fallback to default
  }
  els.settingsModal.classList.remove('hidden');
}

function closeSettingsModal() {
  els.settingsModal.classList.add('hidden');
}

els.settingsBtn.addEventListener('click', openSettingsModal);
els.closeSettingsBtn.addEventListener('click', closeSettingsModal);
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) closeSettingsModal();
});

els.saveSettingsBtn.addEventListener('click', async () => {
  const checked = document.querySelector('input[name="closeAction"]:checked');
  const closeAction = checked ? checked.value : 'tray';
  try {
    await api.saveSettings(closeAction);
    closeSettingsModal();
    showToast('设置已保存');
  } catch (err) {
    showToast(typeof err === 'string' ? err : (err?.message || '保存失败'), true);
  }
});

// Custom Frameless Titlebar Controls (Tauri)
const winMinBtn = document.getElementById('winMinBtn');
const winMaxBtn = document.getElementById('winMaxBtn');
const winCloseBtn = document.getElementById('winCloseBtn');
if (inTauri) {
  winMinBtn?.addEventListener('click', () => tauriInvoke('window_minimize'));
  winMaxBtn?.addEventListener('click', () => tauriInvoke('window_toggle_maximize'));
  winCloseBtn?.addEventListener('click', () => tauriInvoke('window_close_action'));
} else {
  document.getElementById('customTitlebar')?.classList.add('hidden');
}

// Initial load
loadProjects();
})();
