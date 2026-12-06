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
    async getProjects(query = '', includeHidden = false) {
      if (inTauri) {
        return tauriInvoke('get_projects', { query, includeHidden });
      }
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (includeHidden) params.set('includeHidden', '1');
      const qs = params.toString();
      const res = await fetch(qs ? `/api/projects?${qs}` : '/api/projects');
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
    async saveSettings(settings) {
      if (inTauri) {
        return tauriInvoke('save_settings', { settings });
      }
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      if (!res.ok) throw new Error('保存失败');
      return res.json();
    },
    async updateSessionMetadata(id, patch) {
      if (inTauri) {
        return tauriInvoke('update_session_metadata', {
          id,
          alias: patch.alias !== undefined ? patch.alias : null,
          pinned: patch.pinned !== undefined ? patch.pinned : null,
          hidden: patch.hidden !== undefined ? patch.hidden : null,
        });
      }
      const res = await fetch('/api/metadata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '更新失败');
      return data;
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
    async openIde(projectPath) {
      if (inTauri) {
        return tauriInvoke('open_ide', { projectPath });
      }
      const res = await fetch('/api/launch/ide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '操作失败');
      return data;
    },
    async getAnalytics() {
      if (inTauri) return tauriInvoke('get_analytics');
      const res = await fetch('/api/analytics');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '加载统计失败');
      return data;
    },
    async getGitStatus(projectPath) {
      if (inTauri) return tauriInvoke('get_git_status', { projectPath });
      const res = await fetch(`/api/git-status?path=${encodeURIComponent(projectPath)}`);
      return res.json();
    },
    async getMcpConfig() {
      if (inTauri) return tauriInvoke('get_mcp_config');
      const res = await fetch('/api/mcp');
      return res.json();
    },
    async saveMcpConfig(mcpServers) {
      if (inTauri) return tauriInvoke('save_mcp_config', { mcpServers });
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mcpServers }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存 MCP 失败');
      return data;
    },
  };

  const RENDER_BATCH = 30;
  const CONTEXT_WARN_TOKENS = 384000;
  const CONTEXT_ALERT_TOKENS = 512000;

  const state = {
    projects: [],
    expandedProjects: new Set(),
    selectedProject: null,
    selectedSession: null,
    selectedSessionId: null,
    searchQuery: '',
    includeHidden: false,
    allMessages: [],
    renderedStartIndex: 0,
    isLoadingOlder: false,
    telemetry: null,
    inChatHits: [],
    inChatHitIdx: -1,
    editingAliasSession: null,
    settings: {
      closeAction: 'tray',
      terminalMode: 'new_tab',
      shell: 'auto',
      autoRefresh: true,
      theme: 'liquid',
      fontSize: 14,
      proxyEnabled: false,
      proxyUrl: 'http://127.0.0.1:7890',
      noProxy: 'localhost,127.0.0.1,::1',
    },
    mcpServers: {},
  };

  const els = {
    statsLabel: document.getElementById('statsLabel'),
    settingsBtn: document.getElementById('settingsBtn'),
    settingsModal: document.getElementById('settingsModal'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    saveSettingsBtn: document.getElementById('saveSettingsBtn'),
    shellSelect: document.getElementById('shellSelect'),
    autoRefreshCheckbox: document.getElementById('autoRefreshCheckbox'),
    refreshBtn: document.getElementById('refreshBtn'),
    searchInput: document.getElementById('searchInput'),
    clearSearchBtn: document.getElementById('clearSearchBtn'),
    projectTree: document.getElementById('projectTree'),
    sidebarFooter: document.getElementById('sidebarFooter'),
    toggleHiddenBtn: document.getElementById('toggleHiddenBtn'),
    hiddenCountNum: document.getElementById('hiddenCountNum'),
    topBar: document.getElementById('topBar'),
    bottomDock: document.getElementById('bottomDock'),
    activeProjectName: document.getElementById('activeProjectName'),
    activeSessionBadge: document.getElementById('activeSessionBadge'),
    sessionTelemetry: document.getElementById('sessionTelemetry'),
    activeProjectPath: document.getElementById('activeProjectPath'),
    copyPathBtn: document.getElementById('copyPathBtn'),
    inChatSearchBtn: document.getElementById('inChatSearchBtn'),
    inChatSearchBar: document.getElementById('inChatSearchBar'),
    inChatSearchInput: document.getElementById('inChatSearchInput'),
    inChatMatchCount: document.getElementById('inChatMatchCount'),
    inChatPrevBtn: document.getElementById('inChatPrevBtn'),
    inChatNextBtn: document.getElementById('inChatNextBtn'),
    inChatCloseBtn: document.getElementById('inChatCloseBtn'),
    outlineBtn: document.getElementById('outlineBtn'),
    outlineDrawer: document.getElementById('outlineDrawer'),
    outlineList: document.getElementById('outlineList'),
    closeOutlineBtn: document.getElementById('closeOutlineBtn'),
    exportMdBtn: document.getElementById('exportMdBtn'),
    exportModal: document.getElementById('exportModal'),
    closeExportBtn: document.getElementById('closeExportBtn'),
    cancelExportBtn: document.getElementById('cancelExportBtn'),
    confirmExportBtn: document.getElementById('confirmExportBtn'),
    exportThinkingCb: document.getElementById('exportThinkingCb'),
    exportToolsCb: document.getElementById('exportToolsCb'),
    aliasModal: document.getElementById('aliasModal'),
    aliasInput: document.getElementById('aliasInput'),
    closeAliasBtn: document.getElementById('closeAliasBtn'),
    cancelAliasBtn: document.getElementById('cancelAliasBtn'),
    saveAliasBtn: document.getElementById('saveAliasBtn'),
    btnContinue: document.getElementById('btnContinue'),
    btnNewSession: document.getElementById('btnNewSession'),
    btnOpenIde: document.getElementById('btnOpenIde'),
    btnToggleProxy: document.getElementById('btnToggleProxy'),
    proxyPillText: document.getElementById('proxyPillText'),
    proxyEnabledCheckbox: document.getElementById('proxyEnabledCheckbox'),
    proxyUrlInput: document.getElementById('proxyUrlInput'),
    noProxyInput: document.getElementById('noProxyInput'),
    btnOpenFolder: document.getElementById('btnOpenFolder'),
    conversationContainer: document.getElementById('conversationContainer'),
    analyticsBtn: document.getElementById('analyticsBtn'),
    analyticsModal: document.getElementById('analyticsModal'),
    closeAnalyticsBtn: document.getElementById('closeAnalyticsBtn'),
    analyticsBody: document.getElementById('analyticsBody'),
    mcpBtn: document.getElementById('mcpBtn'),
    mcpModal: document.getElementById('mcpModal'),
    closeMcpBtn: document.getElementById('closeMcpBtn'),
    mcpPathLabel: document.getElementById('mcpPathLabel'),
    mcpList: document.getElementById('mcpList'),
    mcpFormTitle: document.getElementById('mcpFormTitle'),
    mcpNameInput: document.getElementById('mcpNameInput'),
    mcpTypeSelect: document.getElementById('mcpTypeSelect'),
    mcpHttpFields: document.getElementById('mcpHttpFields'),
    mcpStdioFields: document.getElementById('mcpStdioFields'),
    mcpUrlInput: document.getElementById('mcpUrlInput'),
    mcpAuthInput: document.getElementById('mcpAuthInput'),
    mcpCmdInput: document.getElementById('mcpCmdInput'),
    mcpArgsInput: document.getElementById('mcpArgsInput'),
    mcpEnvInput: document.getElementById('mcpEnvInput'),
    mcpResetBtn: document.getElementById('mcpResetBtn'),
    mcpSaveServerBtn: document.getElementById('mcpSaveServerBtn'),
    themeQuickBtn: document.getElementById('themeQuickBtn'),
    fontSizeRange: document.getElementById('fontSizeRange'),
    fontSizeValue: document.getElementById('fontSizeValue'),
    gitStatusBadge: document.getElementById('gitStatusBadge'),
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

  function formatTokens(n) {
    if (!n || n <= 0) return '0';
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
    return String(n);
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

  function renderTelemetryStrip(tele) {
    if (!tele || (!tele.totalTokens && !tele.turns && !tele.steps)) {
      els.sessionTelemetry.classList.add('hidden');
      els.sessionTelemetry.innerHTML = '';
      return;
    }
    const parts = [];
    if (tele.turns > 0) parts.push(`<span>${tele.turns}轮</span>`);
    if (tele.totalTokens > 0) parts.push(`<span>${formatTokens(tele.totalTokens)} tok</span>`);
    if (tele.cacheHitPct !== null && tele.cacheHitPct !== undefined) {
      parts.push(`<span class="tele-cache">缓存 ${Math.round(tele.cacheHitPct)}%</span>`);
    }
    if (tele.lastContextTokens > 0) {
      let cls = '';
      let suffix = '';
      if (tele.lastContextTokens >= CONTEXT_ALERT_TOKENS) {
        cls = 'tele-ctx-alert';
        suffix = ' !';
      } else if (tele.lastContextTokens >= CONTEXT_WARN_TOKENS) {
        cls = 'tele-ctx-warn';
      }
      parts.push(`<span class="${cls}" title="最近一次请求的上下文占用">上下文 ${formatTokens(tele.lastContextTokens)}${suffix}</span>`);
    }
    if (parts.length === 0) {
      els.sessionTelemetry.classList.add('hidden');
      return;
    }
    els.sessionTelemetry.innerHTML = parts.join(' · ');
    els.sessionTelemetry.classList.remove('hidden');
  }

  async function loadProjects(query = state.searchQuery, silent = false) {
    if (!silent) els.refreshBtn.classList.add('spinning');
    try {
      const data = await api.getProjects(query, state.includeHidden);

      state.projects = data.projects || [];
      els.statsLabel.textContent = `${data.stats.projectCount} 个项目 · ${data.stats.sessionCount} 个会话`;

      const hiddenCount = data.stats.hiddenCount || 0;
      els.hiddenCountNum.textContent = String(hiddenCount);
      els.sidebarFooter.classList.toggle('hidden', hiddenCount === 0 && !state.includeHidden);
      els.toggleHiddenBtn.classList.toggle('active', state.includeHidden);
      els.toggleHiddenBtn.innerHTML = state.includeHidden
        ? `隐藏已归档会话 (${hiddenCount})`
        : `显示已隐藏会话 (${hiddenCount})`;

      if (query) {
        state.projects.forEach((p) => state.expandedProjects.add(p.key));
      } else if (state.expandedProjects.size === 0 && state.projects.length > 0) {
        state.expandedProjects.add(state.projects[0].key);
      }

      renderProjectTree();
    } catch (err) {
      if (!silent) {
        els.projectTree.innerHTML = `<div class="loading-state">加载失败: ${MarkdownRenderer.escapeHtml(err.message)}</div>`;
      }
    } finally {
      if (!silent) els.refreshBtn.classList.remove('spinning');
    }
  }

  function openAliasModal(session) {
    state.editingAliasSession = session;
    els.aliasInput.value = session.alias || '';
    els.aliasModal.classList.remove('hidden');
    setTimeout(() => {
      els.aliasInput.focus();
      els.aliasInput.select();
    }, 30);
  }

  function closeAliasModal() {
    els.aliasModal.classList.add('hidden');
    state.editingAliasSession = null;
  }

  async function saveAlias() {
    const sess = state.editingAliasSession;
    if (!sess) return;
    try {
      await api.updateSessionMetadata(sess.id, { alias: els.aliasInput.value.trim() });
      closeAliasModal();
      await loadProjects(state.searchQuery, true);
      showToast('会话备注已更新');
    } catch (err) {
      showToast(err?.message || '保存备注失败', true);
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
        const wrap = document.createElement('div');
        wrap.className = 'session-item-wrap';

        const displayTitle = session.alias || session.firstPrompt || session.title;
        const item = document.createElement('button');
        item.type = 'button';
        item.className = `session-item${state.selectedSessionId === session.id ? ' active' : ''}${session.pinned ? ' is-pinned' : ''}${session.hidden ? ' is-hidden-session' : ''}`;
        item.innerHTML = `
          <div class="session-summary">
            ${session.pinned ? '<span class="session-pin-badge" title="已置顶">★</span>' : ''}${MarkdownRenderer.escapeHtml(displayTitle)}
          </div>
          ${session.matchSnippet ? `<div class="session-snippet">${MarkdownRenderer.escapeHtml(session.matchSnippet)}</div>` : ''}
          <div class="session-meta">
            <span>${formatRelativeTime(session.lastActiveMs)}</span>
            <span>${session.stepCount ? `${session.stepCount} steps` : ''}</span>
          </div>
        `;
        item.addEventListener('click', () => selectSession(project, session));

        // Hover quick actions: Pin, Alias, Hide
        const actions = document.createElement('div');
        actions.className = 'session-actions';

        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = `session-act-btn${session.pinned ? ' active-pin' : ''}`;
        pinBtn.title = session.pinned ? '取消置顶' : '置顶会话';
        pinBtn.textContent = session.pinned ? '★' : '☆';
        pinBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            await api.updateSessionMetadata(session.id, { pinned: !session.pinned });
            await loadProjects(state.searchQuery, true);
            showToast(session.pinned ? '已取消置顶' : '已置顶会话');
          } catch (err) {
            showToast(err?.message || '操作失败', true);
          }
        });

        const aliasBtn = document.createElement('button');
        aliasBtn.type = 'button';
        aliasBtn.className = 'session-act-btn';
        aliasBtn.title = '编辑备注名';
        aliasBtn.textContent = '✎';
        aliasBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openAliasModal(session);
        });

        const hideBtn = document.createElement('button');
        hideBtn.type = 'button';
        hideBtn.className = 'session-act-btn';
        hideBtn.title = session.hidden ? '取消隐藏' : '隐藏此会话（仅在管理器中折叠）';
        hideBtn.textContent = session.hidden ? '↩' : '✕';
        hideBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            await api.updateSessionMetadata(session.id, { hidden: !session.hidden });
            await loadProjects(state.searchQuery, true);
            showToast(session.hidden ? '已恢复显示' : '已隐藏该会话');
          } catch (err) {
            showToast(err?.message || '操作失败', true);
          }
        });

        actions.appendChild(pinBtn);
        actions.appendChild(aliasBtn);
        actions.appendChild(hideBtn);

        wrap.appendChild(item);
        wrap.appendChild(actions);
        list.appendChild(wrap);
      }

      group.appendChild(header);
      group.appendChild(list);
      fragment.appendChild(group);
    }

    els.projectTree.innerHTML = '';
    els.projectTree.appendChild(fragment);
  }

  async function selectSession(project, session, preserveScroll = false) {
    state.selectedProject = project;
    state.selectedSession = session;
    state.selectedSessionId = session.id;
    renderProjectTree();

    els.topBar.classList.remove('hidden');
    els.bottomDock.classList.remove('hidden');
    els.activeProjectName.textContent = project.name;
    els.activeSessionBadge.textContent = session.id.slice(0, 8);
    els.activeSessionBadge.dataset.fullId = session.id;
    els.activeProjectPath.textContent = project.path || '(未绑定本地目录)';
    refreshGitStatus(project.path);

    const hasValidDir = Boolean(project.path && project.exists);
    els.btnContinue.disabled = !hasValidDir;
    els.btnNewSession.disabled = !hasValidDir;
    els.btnOpenIde.disabled = !hasValidDir;
    els.btnOpenFolder.disabled = !hasValidDir;

    if (!preserveScroll) {
      clearInChatSearch();
      els.conversationContainer.innerHTML = '<div class="loading-state">正在加载对话记录...</div>';
    }

    try {
      const data = await api.getTranscript(session.id);
      renderConversation(data, preserveScroll);
    } catch (err) {
      if (!preserveScroll) {
        els.conversationContainer.innerHTML = `<div class="loading-state">加载失败: ${MarkdownRenderer.escapeHtml(err.message)}</div>`;
      }
    }
  }

  function createMessageElement(msg, index) {
    if (msg.role === 'user') {
      const el = document.createElement('div');
      el.className = 'msg-user';
      el.dataset.msgIndex = String(index);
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
      el.dataset.msgIndex = String(index);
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
    el.dataset.msgIndex = String(index);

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
    btn.addEventListener('click', () => prependOlderMessages());
    bar.appendChild(btn);
    list.prepend(bar);
  }

  function ensureMessageRendered(targetIndex) {
    if (targetIndex >= state.renderedStartIndex) return;
    const list = els.conversationContainer.querySelector('.message-list');
    if (!list) return;
    const frag = document.createDocumentFragment();
    for (let i = targetIndex; i < state.renderedStartIndex; i++) {
      frag.appendChild(createMessageElement(state.allMessages[i], i));
    }
    const bar = list.querySelector('.load-more-bar');
    if (bar) bar.remove();
    list.prepend(frag);
    state.renderedStartIndex = targetIndex;
    updateLoadMoreBar(list);
  }

  function prependOlderMessages() {
    if (state.isLoadingOlder || state.renderedStartIndex <= 0) return;
    const list = els.conversationContainer.querySelector('.message-list');
    if (!list) return;

    state.isLoadingOlder = true;
    const prevScrollHeight = els.conversationContainer.scrollHeight;
    const prevScrollTop = els.conversationContainer.scrollTop;

    const newStart = Math.max(0, state.renderedStartIndex - RENDER_BATCH);
    const frag = document.createDocumentFragment();
    for (let i = newStart; i < state.renderedStartIndex; i++) {
      frag.appendChild(createMessageElement(state.allMessages[i], i));
    }

    const bar = list.querySelector('.load-more-bar');
    if (bar) bar.remove();
    list.prepend(frag);
    state.renderedStartIndex = newStart;
    updateLoadMoreBar(list);

    const newScrollHeight = els.conversationContainer.scrollHeight;
    els.conversationContainer.scrollTop = prevScrollTop + (newScrollHeight - prevScrollHeight);
    state.isLoadingOlder = false;
  }

  function renderOutline() {
    els.outlineList.innerHTML = '';
    let turn = 0;
    const frag = document.createDocumentFragment();
    state.allMessages.forEach((msg, idx) => {
      if (msg.role !== 'user') return;
      turn += 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'outline-item';
      const preview = (msg.content || '').replace(/\s+/g, ' ').trim();
      btn.innerHTML = `<span class="outline-num">#${turn}</span><span class="outline-text">${MarkdownRenderer.escapeHtml(preview || '(空提问)')}</span>`;
      btn.addEventListener('click', () => {
        ensureMessageRendered(idx);
        const targetEl = els.conversationContainer.querySelector(`[data-msg-index="${idx}"]`);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      frag.appendChild(btn);
    });
    if (turn === 0) {
      els.outlineList.innerHTML = '<div class="loading-state">暂无用户提问</div>';
    } else {
      els.outlineList.appendChild(frag);
    }
  }

  function renderConversation(data, preserveScroll = false) {
    state.telemetry = data.telemetry || null;
    renderTelemetryStrip(state.telemetry);

    if (data.missingTranscript || !data.messages || data.messages.length === 0) {
      state.allMessages = [];
      state.renderedStartIndex = 0;
      renderOutline();
      els.conversationContainer.innerHTML = `
        <div class="empty-welcome">
          <h3>暂无可读的文本对话记录</h3>
          <p>该会话可能尚未生成 transcript.jsonl，或仅包含二进制数据库记录。你仍可直接点击下方【一键继续会话】在终端中恢复它。</p>
        </div>
      `;
      return;
    }

    const wasAtBottom = preserveScroll && (
      els.conversationContainer.scrollHeight - els.conversationContainer.scrollTop - els.conversationContainer.clientHeight < 80
    );

    state.allMessages = data.messages;
    state.renderedStartIndex = Math.max(0, data.messages.length - RENDER_BATCH);

    const list = document.createElement('div');
    list.className = 'message-list';

    for (let i = state.renderedStartIndex; i < data.messages.length; i++) {
      list.appendChild(createMessageElement(data.messages[i], i));
    }
    updateLoadMoreBar(list);

    els.conversationContainer.innerHTML = '';
    els.conversationContainer.appendChild(list);
    renderOutline();

    if (!preserveScroll || wasAtBottom) {
      els.conversationContainer.scrollTop = els.conversationContainer.scrollHeight;
    }
  }

  // ===== In-Conversation Search (Ctrl+F) =====
  function clearSearchHighlights() {
    const marks = els.conversationContainer.querySelectorAll('mark.search-hit');
    marks.forEach((m) => {
      const parent = m.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(m.textContent), m);
        parent.normalize();
      }
    });
    state.inChatHits = [];
    state.inChatHitIdx = -1;
    els.inChatMatchCount.textContent = '0/0';
  }

  function runInChatSearch(term) {
    clearSearchHighlights();
    const q = term.trim();
    if (!q || state.allMessages.length === 0) return;

    // Ensure all messages containing the term are rendered so Ctrl+F finds everything
    const ql = q.toLowerCase();
    for (let i = 0; i < state.renderedStartIndex; i++) {
      const m = state.allMessages[i];
      if ((m.content || '').toLowerCase().includes(ql) || (m.thinking || '').toLowerCase().includes(ql)) {
        ensureMessageRendered(0);
        break;
      }
    }

    const walker = document.createTreeWalker(els.conversationContainer, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.toLowerCase().includes(ql)) {
        textNodes.push(node);
      }
    }

    const hits = [];
    for (const tn of textNodes) {
      const text = tn.nodeValue;
      const lower = text.toLowerCase();
      let pos = 0;
      const frag = document.createDocumentFragment();
      while (pos < text.length) {
        const idx = lower.indexOf(ql, pos);
        if (idx === -1) {
          frag.appendChild(document.createTextNode(text.slice(pos)));
          break;
        }
        if (idx > pos) frag.appendChild(document.createTextNode(text.slice(pos, idx)));
        const mark = document.createElement('mark');
        mark.className = 'search-hit';
        mark.textContent = text.slice(idx, idx + q.length);
        frag.appendChild(mark);
        hits.push(mark);
        pos = idx + q.length;
      }
      tn.parentNode.replaceChild(frag, tn);
    }

    state.inChatHits = hits;
    if (hits.length > 0) {
      jumpToInChatHit(0);
    } else {
      els.inChatMatchCount.textContent = '0/0';
    }
  }

  function jumpToInChatHit(nextIdx) {
    if (state.inChatHits.length === 0) return;
    if (state.inChatHitIdx >= 0 && state.inChatHits[state.inChatHitIdx]) {
      state.inChatHits[state.inChatHitIdx].classList.remove('current-hit');
    }
    state.inChatHitIdx = (nextIdx + state.inChatHits.length) % state.inChatHits.length;
    const target = state.inChatHits[state.inChatHitIdx];
    target.classList.add('current-hit');
    const details = target.closest('details');
    if (details) details.open = true;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    els.inChatMatchCount.textContent = `${state.inChatHitIdx + 1}/${state.inChatHits.length}`;
  }

  function openInChatSearch() {
    if (!state.selectedSessionId) return;
    els.inChatSearchBar.classList.remove('hidden');
    els.inChatSearchInput.focus();
    els.inChatSearchInput.select();
  }

  function clearInChatSearch() {
    clearSearchHighlights();
    els.inChatSearchInput.value = '';
    els.inChatSearchBar.classList.add('hidden');
  }

  // ===== Export Markdown =====
  function buildMarkdownExport(includeThinking, includeTools) {
    const proj = state.selectedProject;
    const sess = state.selectedSession;
    const title = sess?.alias || sess?.firstPrompt || sess?.title || state.selectedSessionId;
    const lines = [
      `# ${title}`,
      '',
      `- **项目**：${proj?.name || '未知'} (\`${proj?.path || ''}\`)`,
      `- **Session ID**：\`${state.selectedSessionId}\``,
      `- **导出时间**：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
      '',
    ];

    for (const msg of state.allMessages) {
      if (msg.role === 'user') {
        lines.push(`## 用户 (${formatIsoTime(msg.createdAt)})`, '', msg.content || '', '');
      } else if (msg.role === 'error') {
        lines.push(`## 错误 (${formatIsoTime(msg.createdAt)})`, '', '```text', msg.content || '', '```', '');
      } else {
        const modelSuffix = msg.model ? ` · ${msg.model}` : '';
        lines.push(`## Antigravity${modelSuffix} (${formatIsoTime(msg.createdAt)})`, '');
        if (includeThinking && msg.thinking) {
          lines.push('<details><summary>思考过程</summary>', '', '```text', msg.thinking, '```', '</details>', '');
        }
        if (includeTools && ((msg.toolCalls && msg.toolCalls.length) || (msg.toolOutputs && msg.toolOutputs.length))) {
          lines.push('<details><summary>工具调用与输出</summary>', '');
          for (const tc of (msg.toolCalls || [])) {
            const argsStr = typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {}, null, 2);
            lines.push(`**${tc.name || 'tool'}**`, '```json', argsStr, '```', '');
          }
          for (const out of (msg.toolOutputs || [])) {
            lines.push(`**${out.type || 'OUTPUT'}**`, '```text', out.content || '', '```', '');
          }
          lines.push('</details>', '');
        }
        if (msg.content) {
          lines.push(msg.content, '');
        }
      }
    }
    return lines.join('\n');
  }

  function downloadMarkdown(mdText) {
    const safeId = (state.selectedSessionId || 'session').slice(0, 8);
    const filename = `agy-${safeId}.md`;
    const blob = new Blob([mdText], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`已导出 ${filename}`);
  }

  // ===== Event Listeners =====
  els.conversationContainer.addEventListener('scroll', () => {
    if (state.renderedStartIndex > 0 && els.conversationContainer.scrollTop < 120) {
      prependOlderMessages();
    }
  });

  els.conversationContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('.copy-code-btn');
    if (!btn) return;
    const block = btn.closest('.code-block');
    const code = block?.dataset.code || block?.querySelector('pre')?.textContent || '';
    copyText(code, '代码已复制到剪贴板');
  });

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
      '已在终端中继续会话'
    );
  });

  els.btnNewSession.addEventListener('click', () => {
    if (!state.selectedProject?.path) return;
    runAction(
      () => api.launchNew(state.selectedProject.path),
      '已在终端中新建会话'
    );
  });

  els.btnOpenIde.addEventListener('click', () => {
    if (!state.selectedProject?.path) return;
    runAction(
      () => api.openIde(state.selectedProject.path),
      '正在用 IDE 打开目录'
    );
  });

  els.btnOpenFolder.addEventListener('click', () => {
    if (!state.selectedProject?.path) return;
    runAction(
      () => api.openExplorer(state.selectedProject.path),
      '已打开文件夹'
    );
  });

  els.toggleHiddenBtn.addEventListener('click', () => {
    state.includeHidden = !state.includeHidden;
    loadProjects(state.searchQuery);
  });

  // In-chat search controls
  let inChatDebounce = null;
  els.inChatSearchBtn.addEventListener('click', openInChatSearch);
  els.inChatCloseBtn.addEventListener('click', clearInChatSearch);
  els.inChatPrevBtn.addEventListener('click', () => jumpToInChatHit(state.inChatHitIdx - 1));
  els.inChatNextBtn.addEventListener('click', () => jumpToInChatHit(state.inChatHitIdx + 1));
  els.inChatSearchInput.addEventListener('input', () => {
    clearTimeout(inChatDebounce);
    inChatDebounce = setTimeout(() => runInChatSearch(els.inChatSearchInput.value), 160);
  });
  els.inChatSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      jumpToInChatHit(state.inChatHitIdx + (e.shiftKey ? -1 : 1));
    } else if (e.key === 'Escape') {
      clearInChatSearch();
    }
  });

  // Outline drawer
  els.outlineBtn.addEventListener('click', () => els.outlineDrawer.classList.toggle('hidden'));
  els.closeOutlineBtn.addEventListener('click', () => els.outlineDrawer.classList.add('hidden'));

  // Export modal
  els.exportMdBtn.addEventListener('click', () => {
    if (!state.selectedSessionId || state.allMessages.length === 0) {
      showToast('当前没有可导出的对话内容', true);
      return;
    }
    els.exportModal.classList.remove('hidden');
  });
  const closeExportModal = () => els.exportModal.classList.add('hidden');
  els.closeExportBtn.addEventListener('click', closeExportModal);
  els.cancelExportBtn.addEventListener('click', closeExportModal);
  els.exportModal.addEventListener('click', (e) => {
    if (e.target === els.exportModal) closeExportModal();
  });
  els.confirmExportBtn.addEventListener('click', () => {
    const md = buildMarkdownExport(els.exportThinkingCb.checked, els.exportToolsCb.checked);
    closeExportModal();
    downloadMarkdown(md);
  });

  // Alias modal
  els.closeAliasBtn.addEventListener('click', closeAliasModal);
  els.cancelAliasBtn.addEventListener('click', closeAliasModal);
  els.saveAliasBtn.addEventListener('click', saveAlias);
  els.aliasModal.addEventListener('click', (e) => {
    if (e.target === els.aliasModal) closeAliasModal();
  });
  els.aliasInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveAlias();
    if (e.key === 'Escape') closeAliasModal();
  });

  // Global search & Refresh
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
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && state.selectedSessionId) {
      e.preventDefault();
      openInChatSearch();
    }
  });

  // Settings Modal
  async function openSettingsModal() {
    try {
      const settings = await api.getSettings();
      state.settings = { ...state.settings, ...settings };
      const closeRadio = document.querySelector(`input[name="closeAction"][value="${state.settings.closeAction === 'exit' ? 'exit' : 'tray'}"]`);
      if (closeRadio) closeRadio.checked = true;
      const modeRadio = document.querySelector(`input[name="terminalMode"][value="${state.settings.terminalMode === 'new_window' ? 'new_window' : 'new_tab'}"]`);
      if (modeRadio) modeRadio.checked = true;
      if (els.shellSelect) els.shellSelect.value = state.settings.shell || 'auto';
      if (els.autoRefreshCheckbox) els.autoRefreshCheckbox.checked = state.settings.autoRefresh !== false;
      const themeRadio = document.querySelector(`input[name="theme"][value="${state.settings.theme || 'liquid'}"]`);
      if (themeRadio) themeRadio.checked = true;
      if (els.fontSizeRange) {
        const fs = state.settings.fontSize || 14;
        els.fontSizeRange.value = String(fs);
        if (els.fontSizeValue) els.fontSizeValue.textContent = `${fs}px`;
      }
      if (els.proxyEnabledCheckbox) els.proxyEnabledCheckbox.checked = Boolean(state.settings.proxyEnabled);
      if (els.proxyUrlInput) els.proxyUrlInput.value = state.settings.proxyUrl || 'http://127.0.0.1:7890';
      if (els.noProxyInput) els.noProxyInput.value = state.settings.noProxy ?? 'localhost,127.0.0.1,::1';
    } catch {
      // fallback to defaults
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
    const closeChecked = document.querySelector('input[name="closeAction"]:checked');
    const modeChecked = document.querySelector('input[name="terminalMode"]:checked');
    const nextSettings = {
      closeAction: closeChecked ? closeChecked.value : 'tray',
      terminalMode: modeChecked ? modeChecked.value : 'new_tab',
      shell: els.shellSelect ? els.shellSelect.value : 'auto',
      autoRefresh: els.autoRefreshCheckbox ? els.autoRefreshCheckbox.checked : true,
      theme: (document.querySelector('input[name="theme"]:checked')?.value) || state.settings.theme || 'liquid',
      fontSize: els.fontSizeRange ? Number(els.fontSizeRange.value) || 14 : (state.settings.fontSize || 14),
      proxyEnabled: els.proxyEnabledCheckbox ? els.proxyEnabledCheckbox.checked : Boolean(state.settings.proxyEnabled),
      proxyUrl: els.proxyUrlInput ? els.proxyUrlInput.value.trim() : (state.settings.proxyUrl || 'http://127.0.0.1:7890'),
      noProxy: els.noProxyInput ? els.noProxyInput.value.trim() : (state.settings.noProxy || 'localhost,127.0.0.1,::1'),
    };
    try {
      state.settings = await api.saveSettings(nextSettings);
      applyAppearance(state.settings);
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

    // Listen to Rust background watcher event
    if (window.__TAURI__?.event?.listen) {
      window.__TAURI__.event.listen('agy-data-changed', () => {
        if (!state.settings.autoRefresh) return;
        loadProjects(state.searchQuery, true);
        if (state.selectedProject && state.selectedSession && els.inChatSearchBar.classList.contains('hidden')) {
          selectSession(state.selectedProject, state.selectedSession, true);
        }
      });
    }
  } else {
    document.getElementById('customTitlebar')?.classList.add('hidden');
  }

  // ===== v1.2: Multi-Theme & Font Size =====
  const THEMES = ['gemini', 'hakimi', 'frost', 'liquid', 'oled', 'nord'];
  const THEME_NAMES = { gemini: 'Gemini 极光', hakimi: '哈基米紫猫', frost: '极简白', liquid: '液态深蓝', oled: 'OLED 纯黑', nord: '北欧护眼' };

  const HAKIMI_CAT_SVG = `<svg viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true">
    <defs>
      <linearGradient id="hkFur" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#d8b4fe"/>
        <stop offset="55%" stop-color="#a855f7"/>
        <stop offset="100%" stop-color="#7e22ce"/>
      </linearGradient>
    </defs>
    <!-- Pointy chubby cat ears -->
    <path d="M14 27 L11 10 L26 18 Z" fill="url(#hkFur)" stroke="#f5d0fe" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M50 27 L53 10 L38 18 Z" fill="url(#hkFur)" stroke="#f5d0fe" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M15.5 23 L14 14 L22.5 19 Z" fill="#f9a8d4"/>
    <path d="M48.5 23 L50 14 L41.5 19 Z" fill="#f9a8d4"/>
    <!-- Chubby round face (DaFeiYu vibe) -->
    <ellipse cx="32" cy="37" rx="22" ry="19" fill="url(#hkFur)" stroke="#f5d0fe" stroke-width="1.6"/>
    <!-- Forehead stripes -->
    <path d="M29 20 L30 25 M32 19 L32 25.5 M35 20 L34 25" stroke="#6b21a8" stroke-width="2" stroke-linecap="round"/>
    <!-- Rosy blush cheeks -->
    <ellipse cx="19" cy="40" rx="4.2" ry="2.4" fill="#f472b6" opacity="0.65"/>
    <ellipse cx="45" cy="40" rx="4.2" ry="2.4" fill="#f472b6" opacity="0.65"/>
    <!-- Sparkly cute eyes -->
    <circle cx="23.5" cy="35" r="3.4" fill="#1e1033"/>
    <circle cx="40.5" cy="35" r="3.4" fill="#1e1033"/>
    <circle cx="22.4" cy="33.8" r="1.2" fill="#ffffff"/>
    <circle cx="39.4" cy="33.8" r="1.2" fill="#ffffff"/>
    <!-- Little pink nose & :3 cat mouth -->
    <polygon points="32,38.5 30,36.5 34,36.5" fill="#fbcfe8"/>
    <path d="M27.5 40.5 Q30 43.2 32 40.5 Q34 43.2 36.5 40.5" fill="none" stroke="#1e1033" stroke-width="1.8" stroke-linecap="round"/>
    <!-- Tiny whiskers -->
    <path d="M11 36 L16 37 M11 40 L16 39.5 M53 36 L48 37 M53 40 L48 39.5" stroke="#f5d0fe" stroke-width="1.3" stroke-linecap="round" opacity="0.85"/>
  </svg>`;

  function syncMascotForTheme(theme) {
    const isHakimi = theme === 'hakimi';
    document.querySelectorAll('.brand-icon, .welcome-orb').forEach((el) => {
      if (isHakimi) {
        el.innerHTML = HAKIMI_CAT_SVG;
        el.classList.add('hakimi-mascot');
      } else {
        el.textContent = 'A';
        el.classList.remove('hakimi-mascot');
      }
    });
  }
  function applyAppearance(settings) {
    const t = THEMES.includes(settings?.theme) ? settings.theme : 'liquid';
    const fs = Math.min(18, Math.max(12, Number(settings?.fontSize) || 14));
    document.documentElement.dataset.theme = t;
    document.documentElement.style.setProperty('--msg-font-size', `${fs}px`);
    syncMascotForTheme(t);
    updateProxyPill(settings);
  }

  function updateProxyPill(settings) {
    if (!els.btnToggleProxy || !els.proxyPillText) return;
    const on = Boolean(settings?.proxyEnabled && (settings?.proxyUrl || '').trim());
    els.btnToggleProxy.classList.toggle('proxy-on', on);
    els.proxyPillText.textContent = on ? '代理: 开' : '代理: 关';
    els.btnToggleProxy.title = on
      ? `已开启代理注入: ${settings.proxyUrl}（点击关闭）`
      : `当前未开启代理注入（点击开启: ${settings?.proxyUrl || 'http://127.0.0.1:7890'}）`;
  }

  els.btnToggleProxy?.addEventListener('click', async () => {
    const nextEnabled = !state.settings.proxyEnabled;
    const proxyUrl = (state.settings.proxyUrl || '').trim() || 'http://127.0.0.1:7890';
    state.settings = { ...state.settings, proxyEnabled: nextEnabled, proxyUrl };
    updateProxyPill(state.settings);
    try {
      state.settings = await api.saveSettings(state.settings);
      updateProxyPill(state.settings);
      showToast(nextEnabled ? `已开启代理注入 (${state.settings.proxyUrl})` : '已关闭代理注入');
    } catch (err) {
      showToast(err?.message || '切换代理失败', true);
    }
  });

  els.fontSizeRange?.addEventListener('input', () => {
    const fs = Number(els.fontSizeRange.value) || 14;
    if (els.fontSizeValue) els.fontSizeValue.textContent = `${fs}px`;
    document.documentElement.style.setProperty('--msg-font-size', `${fs}px`);
  });

  document.querySelectorAll('input[name="theme"]').forEach((r) => {
    r.addEventListener('change', () => {
      document.documentElement.dataset.theme = r.value;
      syncMascotForTheme(r.value);
    });
  });

  els.themeQuickBtn?.addEventListener('click', async () => {
    const cur = state.settings.theme || 'liquid';
    const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
    state.settings = { ...state.settings, theme: next };
    applyAppearance(state.settings);
    showToast(`已切换主题：${THEME_NAMES[next]}`);
    try {
      await api.saveSettings(state.settings);
    } catch {
      // ignore
    }
  });

  // ===== v1.2: Git Status Badge =====
  let gitReqSeq = 0;
  async function refreshGitStatus(projectPath) {
    const seq = ++gitReqSeq;
    els.gitStatusBadge.classList.add('hidden');
    if (!projectPath) return;
    try {
      const info = await api.getGitStatus(projectPath);
      if (seq !== gitReqSeq || !info || !info.isGit) return;
      const parts = [`⎇ ${info.branch || 'HEAD'}`];
      if (info.dirtyCount > 0) parts.push(`+${info.dirtyCount}`);
      else parts.push('✓');
      if (info.ahead > 0) parts.push(`↑${info.ahead}`);
      if (info.behind > 0) parts.push(`↓${info.behind}`);
      els.gitStatusBadge.textContent = parts.join(' ');
      els.gitStatusBadge.classList.toggle('dirty', info.dirtyCount > 0);
      els.gitStatusBadge.classList.remove('hidden');
    } catch {
      // ignore non-git
    }
  }

  // ===== v1.2: Usage Analytics Dashboard =====
  async function openAnalyticsModal() {
    els.analyticsModal.classList.remove('hidden');
    els.analyticsBody.innerHTML = '<div class="loading-state">正在统计本地会话用量...</div>';
    try {
      const a = await api.getAnalytics();
      const cacheStr = a.avgCacheHitPct !== null && a.avgCacheHitPct !== undefined
        ? `${Math.round(a.avgCacheHitPct)}%`
        : '--';

      const maxDay = Math.max(1, ...(a.byDay || []).map((d) => d.tokens));
      const dayBars = (a.byDay || []).length > 0
        ? a.byDay.map((d) => {
            const pct = Math.max(6, Math.round((d.tokens / maxDay) * 100));
            return `
              <div class="bar-col" title="${d.day}: ${formatTokens(d.tokens)} tok (${d.sessions} 会话)">
                <span class="bar-val">${formatTokens(d.tokens)}</span>
                <div class="bar-fill" style="height:${pct}%"></div>
                <span class="bar-day">${d.day.slice(5)}</span>
              </div>
            `;
          }).join('')
        : '<div class="loading-state">暂无近期按日数据</div>';

      const maxProj = Math.max(1, ...(a.byProject || []).map((p) => p.tokens));
      const projBars = (a.byProject || []).map((p) => {
        const pct = Math.max(4, Math.round((p.tokens / maxProj) * 100));
        return `
          <div class="hbar-row" title="${MarkdownRenderer.escapeHtml(p.path || p.name)}">
            <span class="hbar-name">${MarkdownRenderer.escapeHtml(p.name)}</span>
            <div class="hbar-track"><div class="hbar-inner" style="width:${pct}%"></div></div>
            <span class="hbar-num">${formatTokens(p.tokens)}</span>
          </div>
        `;
      }).join('');

      const maxModel = Math.max(1, ...(a.byModel || []).map((m) => m.tokens));
      const modelBars = (a.byModel || []).map((m) => {
        const pct = Math.max(4, Math.round((m.tokens / maxModel) * 100));
        return `
          <div class="hbar-row">
            <span class="hbar-name">${MarkdownRenderer.escapeHtml(m.model)}</span>
            <div class="hbar-track"><div class="hbar-inner" style="width:${pct}%"></div></div>
            <span class="hbar-num">${formatTokens(m.tokens)}</span>
          </div>
        `;
      }).join('');

      els.analyticsBody.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">总会话数</div><div class="kpi-val">${a.totalSessions || 0}</div></div>
          <div class="kpi-card"><div class="kpi-label">总提问轮次</div><div class="kpi-val">${a.totalTurns || 0}</div></div>
          <div class="kpi-card"><div class="kpi-label">累计 Token</div><div class="kpi-val">${formatTokens(a.totalTokens)}</div></div>
          <div class="kpi-card"><div class="kpi-label">平均缓存命中</div><div class="kpi-val">${cacheStr}</div></div>
        </div>
        <div class="chart-section">
          <div class="setting-label">近 7 个活跃日 Token 趋势</div>
          <div class="bar-chart-7d">${dayBars}</div>
        </div>
        ${projBars ? `<div class="chart-section"><div class="setting-label">按项目消耗 Top 8</div><div class="hbar-list">${projBars}</div></div>` : ''}
        ${modelBars ? `<div class="chart-section"><div class="setting-label">按模型消耗分布</div><div class="hbar-list">${modelBars}</div></div>` : ''}
      `;
    } catch (err) {
      els.analyticsBody.innerHTML = `<div class="loading-state">统计失败: ${MarkdownRenderer.escapeHtml(err.message || String(err))}</div>`;
    }
  }

  const closeAnalyticsModal = () => els.analyticsModal.classList.add('hidden');
  els.analyticsBtn?.addEventListener('click', openAnalyticsModal);
  els.closeAnalyticsBtn?.addEventListener('click', closeAnalyticsModal);
  els.analyticsModal?.addEventListener('click', (e) => {
    if (e.target === els.analyticsModal) closeAnalyticsModal();
  });

  // ===== v1.2: MCP Server Manager =====
  function syncMcpFormVisibility() {
    const isHttp = els.mcpTypeSelect.value === 'http';
    els.mcpHttpFields.classList.toggle('hidden', !isHttp);
    els.mcpStdioFields.classList.toggle('hidden', isHttp);
  }

  function resetMcpForm() {
    els.mcpNameInput.value = '';
    els.mcpNameInput.disabled = false;
    els.mcpTypeSelect.value = 'http';
    els.mcpUrlInput.value = '';
    els.mcpAuthInput.value = '';
    els.mcpCmdInput.value = '';
    els.mcpArgsInput.value = '';
    els.mcpEnvInput.value = '';
    els.mcpFormTitle.textContent = '添加 / 编辑 MCP 服务器';
    syncMcpFormVisibility();
  }

  function renderMcpList() {
    const entries = Object.entries(state.mcpServers || {});
    if (entries.length === 0) {
      els.mcpList.innerHTML = '<div class="loading-state">当前未配置任何 MCP 服务器，可在下方直接添加。</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    for (const [name, cfg] of entries) {
      const isHttp = Boolean(cfg.url || cfg.httpUrl);
      const card = document.createElement('div');
      card.className = 'mcp-card';
      const detail = isHttp
        ? (cfg.url || cfg.httpUrl)
        : `${cfg.command || ''} ${(cfg.args || []).join(' ')}`.trim();
      card.innerHTML = `
        <div class="mcp-card-info">
          <div class="mcp-card-title">
            <span>${MarkdownRenderer.escapeHtml(name)}</span>
            <span class="mcp-type-tag">${isHttp ? 'HTTP' : 'STDIO'}</span>
          </div>
          <div class="mcp-card-sub">${MarkdownRenderer.escapeHtml(detail || '(空配置)')}</div>
        </div>
        <div class="mcp-card-actions">
          <button type="button" class="btn btn-ghost mcp-edit-btn">编辑</button>
          <button type="button" class="btn btn-ghost mcp-del-btn">删除</button>
        </div>
      `;
      card.querySelector('.mcp-edit-btn').addEventListener('click', () => {
        els.mcpNameInput.value = name;
        els.mcpFormTitle.textContent = `正在编辑: ${name}`;
        if (isHttp) {
          els.mcpTypeSelect.value = 'http';
          els.mcpUrlInput.value = cfg.url || cfg.httpUrl || '';
          els.mcpAuthInput.value = cfg.headers?.Authorization || '';
        } else {
          els.mcpTypeSelect.value = 'stdio';
          els.mcpCmdInput.value = cfg.command || '';
          els.mcpArgsInput.value = Array.isArray(cfg.args) ? cfg.args.join(' ') : '';
          els.mcpEnvInput.value = cfg.env ? JSON.stringify(cfg.env) : '';
        }
        syncMcpFormVisibility();
      });
      card.querySelector('.mcp-del-btn').addEventListener('click', async () => {
        const next = { ...state.mcpServers };
        delete next[name];
        try {
          const res = await api.saveMcpConfig(next);
          state.mcpServers = res.mcpServers || {};
          renderMcpList();
          showToast(`已删除 MCP: ${name}`);
        } catch (err) {
          showToast(err?.message || '删除失败', true);
        }
      });
      frag.appendChild(card);
    }
    els.mcpList.innerHTML = '';
    els.mcpList.appendChild(frag);
  }

  async function openMcpModal() {
    els.mcpModal.classList.remove('hidden');
    resetMcpForm();
    els.mcpList.innerHTML = '<div class="loading-state">正在读取 MCP 配置...</div>';
    try {
      const res = await api.getMcpConfig();
      els.mcpPathLabel.textContent = res.configPath || '';
      state.mcpServers = res.mcpServers || {};
      renderMcpList();
    } catch (err) {
      els.mcpList.innerHTML = `<div class="loading-state">读取失败: ${MarkdownRenderer.escapeHtml(err.message || String(err))}</div>`;
    }
  }

  const closeMcpModal = () => els.mcpModal.classList.add('hidden');
  els.mcpBtn?.addEventListener('click', openMcpModal);
  els.closeMcpBtn?.addEventListener('click', closeMcpModal);
  els.mcpModal?.addEventListener('click', (e) => {
    if (e.target === els.mcpModal) closeMcpModal();
  });
  els.mcpTypeSelect?.addEventListener('change', syncMcpFormVisibility);
  els.mcpResetBtn?.addEventListener('click', resetMcpForm);
  els.mcpSaveServerBtn?.addEventListener('click', async () => {
    const name = els.mcpNameInput.value.trim();
    if (!name) {
      showToast('请输入 MCP 服务名称', true);
      return;
    }
    let serverObj;
    if (els.mcpTypeSelect.value === 'http') {
      const url = els.mcpUrlInput.value.trim();
      if (!url) {
        showToast('请输入远程 MCP URL', true);
        return;
      }
      serverObj = { url };
      const auth = els.mcpAuthInput.value.trim();
      if (auth) serverObj.headers = { Authorization: auth };
    } else {
      const command = els.mcpCmdInput.value.trim();
      if (!command) {
        showToast('请输入可执行命令', true);
        return;
      }
      const argsStr = els.mcpArgsInput.value.trim();
      serverObj = { command, args: argsStr ? argsStr.split(/\s+/) : [] };
      const envStr = els.mcpEnvInput.value.trim();
      if (envStr) {
        try {
          serverObj.env = JSON.parse(envStr);
        } catch {
          showToast('环境变量必须是合法的 JSON 对象', true);
          return;
        }
      }
    }
    const next = { ...state.mcpServers, [name]: serverObj };
    try {
      const res = await api.saveMcpConfig(next);
      state.mcpServers = res.mcpServers || {};
      renderMcpList();
      resetMcpForm();
      showToast(`已保存 MCP: ${name}`);
    } catch (err) {
      showToast(err?.message || '保存失败', true);
    }
  });

  // ===== v1.2: Keyboard-First Navigation (Up/Down/Enter/Esc) =====
  function hasOpenModal() {
    return [els.settingsModal, els.aliasModal, els.exportModal, els.analyticsModal, els.mcpModal]
      .some((m) => m && !m.classList.contains('hidden'));
  }

  function closeAllModals() {
    [els.settingsModal, els.aliasModal, els.exportModal, els.analyticsModal, els.mcpModal]
      .forEach((m) => m && m.classList.add('hidden'));
  }

  function getFlatVisibleSessions() {
    const flat = [];
    for (const proj of state.projects) {
      if (!state.expandedProjects.has(proj.key)) continue;
      for (const sess of proj.sessions) {
        flat.push({ project: proj, session: sess });
      }
    }
    return flat;
  }

  window.addEventListener('keydown', (e) => {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';

    if (e.key === 'Escape') {
      if (hasOpenModal()) {
        closeAllModals();
        return;
      }
      if (!els.inChatSearchBar.classList.contains('hidden')) {
        clearInChatSearch();
        return;
      }
    }

    if (isTyping || hasOpenModal()) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const flat = getFlatVisibleSessions();
      if (flat.length === 0) return;
      e.preventDefault();
      const curIdx = flat.findIndex((x) => x.session.id === state.selectedSessionId);
      const nextIdx = e.key === 'ArrowDown'
        ? (curIdx < 0 ? 0 : (curIdx + 1) % flat.length)
        : (curIdx <= 0 ? flat.length - 1 : curIdx - 1);
      const target = flat[nextIdx];
      selectSession(target.project, target.session);
    } else if (e.key === 'Enter' && tag !== 'button') {
      if (state.selectedProject?.path && state.selectedSessionId && state.selectedProject.exists) {
        e.preventDefault();
        runAction(
          () => api.launchContinue(state.selectedProject.path, state.selectedSessionId),
          '已在终端中继续会话'
        );
      }
    }
  });

  // Initial load
  api.getSettings()
    .then((s) => {
      state.settings = { ...state.settings, ...s };
      applyAppearance(state.settings);
    })
    .catch(() => {
      applyAppearance(state.settings);
    });
  loadProjects();
})();
