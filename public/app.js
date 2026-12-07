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
    async pickFolder() {
      if (inTauri) return tauriInvoke('pick_folder');
      const res = await fetch('/api/pick-folder', { method: 'POST' });
      const data = await res.json();
      return data.path || null;
    },
    async pickVideoFile() {
      if (inTauri) return tauriInvoke('pick_video_file');
      const res = await fetch('/api/pick-file', { method: 'POST' });
      const data = await res.json();
      return data.path || null;
    },
  };

  const RENDER_BATCH = 30;
  const CONTEXT_WARN_TOKENS = 384000;
  const CONTEXT_ALERT_TOKENS = 512000;

  const state = {
    projects: [],
    tempProjects: [],
    expandedProjects: new Set(),
    selectedProject: null,
    selectedSession: null,
    selectedSessionId: null,
    searchQuery: '',
    includeHidden: false,
    allMessages: [],
    displayItems: [],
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
      bootAnimEnabled: true,
      liveBgEnabled: true,
      bgOpacity: 28,
      bootDurationMs: 2000,
      introVideoPath: '',
      loopVideoPath: '',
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
    bootAnimCheckbox: document.getElementById('bootAnimCheckbox'),
    liveBgCheckbox: document.getElementById('liveBgCheckbox'),
    bgOpacityRange: document.getElementById('bgOpacityRange'),
    bgOpacityValue: document.getElementById('bgOpacityValue'),
    bootDurationRange: document.getElementById('bootDurationRange'),
    bootDurationValue: document.getElementById('bootDurationValue'),
    replayBootBtn: document.getElementById('replayBootBtn'),
    introVideoInput: document.getElementById('introVideoInput'),
    loopVideoInput: document.getElementById('loopVideoInput'),
    liveBgCanvas: document.getElementById('liveBgCanvas'),
    liveBgVideo: document.getElementById('liveBgVideo'),
    bootOverlay: document.getElementById('bootOverlay'),
    bootVideo: document.getElementById('bootVideo'),
    bootBuiltin: document.getElementById('bootBuiltin'),
    bootParticleCanvas: document.getElementById('bootParticleCanvas'),
    btnOpenFolder: document.getElementById('btnOpenFolder'),
    conversationContainer: document.getElementById('conversationContainer'),
    addFolderBtn: document.getElementById('addFolderBtn'),
    browseIntroBtn: document.getElementById('browseIntroBtn'),
    browseLoopBtn: document.getElementById('browseLoopBtn'),
    clearIntroBtn: document.getElementById('clearIntroBtn'),
    clearLoopBtn: document.getElementById('clearLoopBtn'),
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
    if (tele.steps > 0) parts.push(`<span>${tele.steps}步</span>`);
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

      const realProjects = data.projects || [];
      const realKeys = new Set(realProjects.map((p) => p.key));
      state.tempProjects = state.tempProjects.filter((tp) => !realKeys.has(tp.key));
      state.projects = [...state.tempProjects, ...realProjects];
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

      if (project.isTemp) {
        group.classList.add('is-temp-project');
        const nameRow = header.querySelector('.project-header-name');
        if (nameRow) nameRow.insertAdjacentHTML('beforeend', '<span class="temp-tag" title="临时目录：未创建会话重启后消失">临时</span>');
      }

      const headerWrap = document.createElement('div');
      headerWrap.className = 'project-header-wrap';
      headerWrap.appendChild(header);

      if (project.path && project.exists) {
        const newBtn = document.createElement('button');
        newBtn.type = 'button';
        newBtn.className = 'project-new-btn';
        newBtn.title = `在 ${project.name} 中新开会话窗口`;
        newBtn.textContent = '+';
        newBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          runAction(() => api.launchNew(project.path), `已在 ${project.name} 中新建会话`);
        });
        headerWrap.appendChild(newBtn);
      }

      if (project.isTemp && project.sessions.length === 0) {
        const emptyHint = document.createElement('div');
        emptyHint.className = 'session-item';
        emptyHint.style.opacity = '0.7';
        emptyHint.style.cursor = 'pointer';
        emptyHint.innerHTML = '<div class="session-summary">点击此处或右上角「+」在此目录新建会话</div>';
        emptyHint.addEventListener('click', () => {
          runAction(() => api.launchNew(project.path), `已在 ${project.name} 中新建会话`);
        });
        list.appendChild(emptyHint);
      }

      group.appendChild(headerWrap);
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

  function isIntermediateStep(msg) {
    if (!msg) return false;
    if (msg.role !== 'assistant' && msg.role !== 'system') return false;
    const hasText = Boolean((msg.content || '').trim());
    if (hasText) return false;
    return Boolean(
      (msg.thinking && msg.thinking.trim()) ||
      (msg.toolCalls && msg.toolCalls.length > 0) ||
      (msg.toolOutputs && msg.toolOutputs.length > 0)
    );
  }

  function buildDisplayItems(messages) {
    const items = [];
    let pendingGroup = null;

    const flushGroup = () => {
      if (!pendingGroup) return;
      items.push(pendingGroup);
      pendingGroup = null;
    };

    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      if (isIntermediateStep(msg)) {
        if (!pendingGroup) {
          pendingGroup = {
            role: 'process_group',
            firstIndex: i,
            createdAt: msg.createdAt || '',
            steps: [],
          };
        }
        pendingGroup.steps.push(msg);
      } else {
        flushGroup();
        items.push({ ...msg, origIndex: i });
      }
    }
    flushGroup();
    return items;
  }

  function createProcessGroupElement(group, displayIdx) {
    const el = document.createElement('div');
    el.className = 'msg-process-group';
    el.dataset.msgIndex = String(displayIdx);

    let thinkCount = 0;
    let thinkChars = 0;
    let toolCount = 0;
    let outputCount = 0;
    const toolFreq = new Map();

    let innerHtml = '';
    for (const step of group.steps) {
      if (step.thinking) {
        thinkCount += 1;
        thinkChars += step.thinking.length;
        innerHtml += `
          <details class="collapsible nested-collapsible">
            <summary>思考过程 (${step.thinking.length} 字)${step.createdAt ? ` · ${formatIsoTime(step.createdAt)}` : ''}</summary>
            <div class="collapsible-body"><pre class="thinking-text">${MarkdownRenderer.escapeHtml(step.thinking)}</pre></div>
          </details>
        `;
      }
      for (const tc of (step.toolCalls || [])) {
        toolCount += 1;
        const name = tc.name || 'tool';
        toolFreq.set(name, (toolFreq.get(name) || 0) + 1);
        const argsStr = typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {}, null, 2);
        innerHtml += `
          <details class="collapsible nested-collapsible">
            <summary>工具调用: ${MarkdownRenderer.escapeHtml(name)}</summary>
            <div class="collapsible-body">
              <div class="tool-call-card">
                <pre class="tool-call-args">${MarkdownRenderer.escapeHtml(argsStr)}</pre>
              </div>
            </div>
          </details>
        `;
      }
      for (const out of (step.toolOutputs || [])) {
        outputCount += 1;
        innerHtml += `
          <details class="collapsible nested-collapsible">
            <summary>执行输出: ${MarkdownRenderer.escapeHtml(out.type || 'OUTPUT')}</summary>
            <div class="collapsible-body">
              <div class="tool-call-card">
                <pre class="tool-output-pre">${MarkdownRenderer.escapeHtml(out.content)}</pre>
              </div>
            </div>
          </details>
        `;
      }
    }

    const summaryParts = [];
    if (thinkCount > 0) summaryParts.push(`思考 ${thinkCount} 次`);
    if (toolCount > 0) {
      const topTools = Array.from(toolFreq.entries())
        .slice(0, 4)
        .map(([n, c]) => (c > 1 ? `${n} ×${c}` : n))
        .join(', ');
      summaryParts.push(`工具 ${toolCount} 次 (${topTools}${toolFreq.size > 4 ? '…' : ''})`);
    }
    if (outputCount > 0 && toolCount === 0) summaryParts.push(`输出 ${outputCount} 条`);

    const label = `执行过程 · ${group.steps.length} 步${summaryParts.length ? ' · ' + summaryParts.join(' · ') : ''}`;
    el.innerHTML = `
      <details class="collapsible process-group-details">
        <summary class="process-group-summary">
          <span class="process-group-badge">⚡</span>
          <span class="process-group-label">${MarkdownRenderer.escapeHtml(label)}</span>
          <span class="process-group-time">${formatIsoTime(group.createdAt)}</span>
        </summary>
        <div class="collapsible-body process-group-body">${innerHtml}</div>
      </details>
    `;
    return el;
  }

  function createMessageElement(msg, index) {
    if (msg.role === 'process_group') {
      return createProcessGroupElement(msg, index);
    }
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
      frag.appendChild(createMessageElement(state.displayItems[i], i));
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
      frag.appendChild(createMessageElement(state.displayItems[i], i));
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
    state.displayItems.forEach((msg, idx) => {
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
      state.displayItems = [];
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
    state.displayItems = buildDisplayItems(data.messages);
    state.renderedStartIndex = Math.max(0, state.displayItems.length - RENDER_BATCH);

    const list = document.createElement('div');
    list.className = 'message-list';

    for (let i = state.renderedStartIndex; i < state.displayItems.length; i++) {
      list.appendChild(createMessageElement(state.displayItems[i], i));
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
    if (state.renderedStartIndex > 0) {
      ensureMessageRendered(0);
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
      if (els.bootAnimCheckbox) els.bootAnimCheckbox.checked = state.settings.bootAnimEnabled !== false;
      if (els.liveBgCheckbox) els.liveBgCheckbox.checked = state.settings.liveBgEnabled !== false;
      if (els.bgOpacityRange) {
        const op = Number.isFinite(Number(state.settings.bgOpacity)) ? Number(state.settings.bgOpacity) : 28;
        els.bgOpacityRange.value = String(op);
        if (els.bgOpacityValue) els.bgOpacityValue.textContent = `${op}%`;
      }
      if (els.bootDurationRange) {
        const ms = Number.isFinite(Number(state.settings.bootDurationMs)) ? Number(state.settings.bootDurationMs) : 2000;
        els.bootDurationRange.value = String(ms);
        if (els.bootDurationValue) els.bootDurationValue.textContent = `${(ms / 1000).toFixed(1)}s`;
      }
      if (els.introVideoInput) els.introVideoInput.value = state.settings.introVideoPath || '';
      if (els.loopVideoInput) els.loopVideoInput.value = state.settings.loopVideoPath || '';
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
      bootAnimEnabled: els.bootAnimCheckbox ? els.bootAnimCheckbox.checked : (state.settings.bootAnimEnabled !== false),
      liveBgEnabled: els.liveBgCheckbox ? els.liveBgCheckbox.checked : (state.settings.liveBgEnabled !== false),
      bgOpacity: els.bgOpacityRange ? Number(els.bgOpacityRange.value) : (state.settings.bgOpacity ?? 28),
      bootDurationMs: els.bootDurationRange ? Number(els.bootDurationRange.value) : (state.settings.bootDurationMs ?? 2000),
      introVideoPath: els.introVideoInput ? els.introVideoInput.value.trim() : (state.settings.introVideoPath || ''),
      loopVideoPath: els.loopVideoInput ? els.loopVideoInput.value.trim() : (state.settings.loopVideoPath || ''),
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

  function syncMascotForTheme(_theme) {
    document.querySelectorAll('.brand-icon, .welcome-orb').forEach((el) => {
      if (!el.querySelector('img')) {
        el.innerHTML = '<img src="/assets/hakimi-avatar.png" alt="哈基米" class="hakimi-avatar-img" />';
      }
      el.classList.add('hakimi-mascot');
    });
  }

  function applyAppearance(settings) {
    const t = THEMES.includes(settings?.theme) ? settings.theme : 'liquid';
    const fs = Math.min(18, Math.max(12, Number(settings?.fontSize) || 14));
    document.documentElement.dataset.theme = t;
    document.documentElement.style.setProperty('--msg-font-size', `${fs}px`);
    syncMascotForTheme(t);
    updateProxyPill(settings);
    applyLiveBackground(settings);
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

  // ===== v1.3: Boot Splash Animation & Live Animated Background =====
  function toLocalMediaUrl(filePath) {
    const p = String(filePath || '').trim();
    if (!p) return '';
    if (inTauri && window.__TAURI__?.core?.convertFileSrc) {
      return window.__TAURI__.core.convertFileSrc(p);
    }
    return `/api/media?path=${encodeURIComponent(p)}`;
  }

  let liveBgRaf = null;
  let liveBgParticles = [];

  function getThemeRibbonPalette() {
    const t = document.documentElement.dataset.theme || 'liquid';
    if (t === 'hakimi') return ['#d8b4fe', '#a855f7', '#f472b6', '#fde68a'];
    if (t === 'gemini') return ['#4285f4', '#9b72cb', '#d96570', '#a8c7fa'];
    if (t === 'frost') return ['#1a73e8', '#6366f1', '#ec4899', '#38bdf8'];
    if (t === 'nord') return ['#88c0d0', '#81a1c1', '#b48ead', '#ebcb8b'];
    return ['#0a84ff', '#bf5af2', '#38bdf8', '#30d158'];
  }

  function stopLiveBgCanvas() {
    if (liveBgRaf) {
      cancelAnimationFrame(liveBgRaf);
      liveBgRaf = null;
    }
  }

  function startLiveBgCanvas() {
    const canvas = els.liveBgCanvas;
    if (!canvas) return;
    stopLiveBgCanvas();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();

    if (liveBgParticles.length === 0) {
      for (let i = 0; i < 42; i++) {
        liveBgParticles.push({
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height,
          r: 1 + Math.random() * 2.4,
          vx: (Math.random() - 0.5) * 0.28,
          vy: -0.12 - Math.random() * 0.35,
          phase: Math.random() * Math.PI * 2,
          colorIdx: i % 4,
        });
      }
    }

    let t = 0;
    const draw = () => {
      if (document.hidden) {
        liveBgRaf = requestAnimationFrame(draw);
        return;
      }
      if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) {
        resize();
      }
      t += 0.008;
      const w = canvas.width;
      const h = canvas.height;
      const pal = getThemeRibbonPalette();
      ctx.clearRect(0, 0, w, h);

      // Flowing twin starlight ribbons
      for (let r = 0; r < 2; r++) {
        ctx.beginPath();
        const baseY = h * (r === 0 ? 0.32 : 0.68);
        for (let x = 0; x <= w; x += 28) {
          const y = baseY + Math.sin(x * 0.004 + t * (r === 0 ? 1.1 : -0.9) + r * 2.1) * 48
            + Math.cos(x * 0.009 - t * 0.6) * 20;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        const grad = ctx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, 'transparent');
        grad.addColorStop(0.25, pal[r]);
        grad.addColorStop(0.75, pal[r + 1]);
        grad.addColorStop(1, 'transparent');
        ctx.strokeStyle = grad;
        ctx.lineWidth = r === 0 ? 2.2 : 1.6;
        ctx.globalAlpha = 0.55;
        ctx.stroke();
      }

      // Drifting sparkle stars
      for (const p of liveBgParticles) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.y < -10) { p.y = h + 10; p.x = Math.random() * w; }
        if (p.x < -10) p.x = w + 10;
        if (p.x > w + 10) p.x = -10;
        const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(t * 2.4 + p.phase));
        ctx.globalAlpha = twinkle * 0.85;
        ctx.fillStyle = pal[p.colorIdx % pal.length];
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      liveBgRaf = requestAnimationFrame(draw);
    };
    liveBgRaf = requestAnimationFrame(draw);
  }

  function applyLiveBackground(settings) {
    const enabled = settings?.liveBgEnabled !== false;
    const opacity = Math.min(60, Math.max(0, Number(settings?.bgOpacity ?? 28))) / 100;
    document.documentElement.style.setProperty('--live-bg-opacity', String(enabled ? opacity : 0));

    if (!enabled || opacity <= 0) {
      document.documentElement.classList.remove('has-live-video');
      stopLiveBgCanvas();
      els.liveBgCanvas?.classList.add('hidden');
      if (els.liveBgVideo) {
        els.liveBgVideo.pause();
        els.liveBgVideo.classList.add('hidden');
      }
      return;
    }

    const loopPath = (settings?.loopVideoPath || '').trim();
    if (loopPath && els.liveBgVideo) {
      const url = toLocalMediaUrl(loopPath);
      stopLiveBgCanvas();
      els.liveBgCanvas?.classList.add('hidden');
      if (els.liveBgVideo.dataset.srcPath !== loopPath) {
        els.liveBgVideo.dataset.srcPath = loopPath;
        els.liveBgVideo.src = url;
        els.liveBgVideo.onerror = () => {
          document.documentElement.classList.remove('has-live-video');
          els.liveBgVideo.classList.add('hidden');
          els.liveBgCanvas?.classList.remove('hidden');
          startLiveBgCanvas();
        };
      }
      els.liveBgVideo.muted = true;
      els.liveBgVideo.defaultMuted = true;
      els.liveBgVideo.disableRemotePlayback = true;
      els.liveBgVideo.classList.remove('hidden');
      document.documentElement.classList.add('has-live-video');
      els.liveBgVideo.play().catch(() => {
        document.documentElement.classList.remove('has-live-video');
        els.liveBgVideo.classList.add('hidden');
        els.liveBgCanvas?.classList.remove('hidden');
        startLiveBgCanvas();
      });
    } else {
      document.documentElement.classList.remove('has-live-video');
      if (els.liveBgVideo) {
        els.liveBgVideo.pause();
        els.liveBgVideo.classList.add('hidden');
      }
      els.liveBgCanvas?.classList.remove('hidden');
      startLiveBgCanvas();
    }
  }

  let bootTimer = null;
  let bootFinishTimer = null;
  function dismissBootOverlay() {
    clearTimeout(bootTimer);
    clearTimeout(bootFinishTimer);
    if (!els.bootOverlay || els.bootOverlay.classList.contains('hidden')) return;
    els.bootOverlay.classList.add('boot-fade-out');
    if (els.bootVideo) {
      els.bootVideo.pause();
      els.bootVideo.removeAttribute('src');
      els.bootVideo.load();
    }
    bootFinishTimer = setTimeout(() => {
      els.bootOverlay.classList.add('hidden');
      els.bootOverlay.classList.remove('boot-fade-out');
    }, 860);
  }

  function playBootAnimation(settings) {
    if (!els.bootOverlay) return;
    clearTimeout(bootTimer);
    clearTimeout(bootFinishTimer);
    els.bootOverlay.classList.remove('hidden', 'boot-fade-out');

    const introPath = (settings?.introVideoPath || '').trim();
    if (introPath && els.bootVideo) {
      els.bootBuiltin?.classList.add('hidden');
      els.bootVideo.classList.remove('hidden');
      els.bootVideo.src = toLocalMediaUrl(introPath);
      els.bootVideo.currentTime = 0;
      els.bootVideo.onended = () => dismissBootOverlay();
      els.bootVideo.onerror = () => {
        els.bootVideo.classList.add('hidden');
        els.bootBuiltin?.classList.remove('hidden');
        const durMs = Math.min(10000, Math.max(500, Number(settings?.bootDurationMs) || 2000));
    bootTimer = setTimeout(dismissBootOverlay, durMs);
      };
      els.bootVideo.play().catch(() => {
        els.bootVideo.muted = true;
        els.bootVideo.play().catch(() => dismissBootOverlay());
      });
      const durMs = Math.min(10000, Math.max(500, Number(settings?.bootDurationMs) || 2000));
      bootTimer = setTimeout(dismissBootOverlay, durMs);
      return;
    }

    // Built-in line-art twin-star + particle burst boot splash
    els.bootVideo?.classList.add('hidden');
    if (els.bootBuiltin) {
      els.bootBuiltin.classList.remove('hidden');
      // Restart CSS animations cleanly on replay
      const clone = els.bootBuiltin.cloneNode(true);
      els.bootBuiltin.parentNode.replaceChild(clone, els.bootBuiltin);
      els.bootBuiltin = clone;
      els.bootParticleCanvas = clone.querySelector('#bootParticleCanvas');
    }

    // Sparkle burst on boot canvas
    const bc = els.bootParticleCanvas;
    if (bc) {
      bc.width = window.innerWidth;
      bc.height = window.innerHeight;
      const ctx = bc.getContext('2d');
      const cx = bc.width / 2;
      const cy = bc.height / 2 - 22;
      const pal = getThemeRibbonPalette();
      const sparks = Array.from({ length: 48 }, (_, i) => {
        const ang = (Math.PI * 2 * i) / 48 + Math.random() * 0.25;
        const spd = 1.4 + Math.random() * 4.2;
        return { x: cx, y: cy, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, r: 1.4 + Math.random() * 2.4, life: 1, col: pal[i % pal.length] };
      });
      let frame = 0;
      const step = () => {
        if (els.bootOverlay.classList.contains('hidden')) return;
        frame++;
        ctx.clearRect(0, 0, bc.width, bc.height);
        if (frame > 24) {
          for (const s of sparks) {
            s.x += s.vx;
            s.y += s.vy;
            s.vx *= 0.97;
            s.vy *= 0.97;
            s.life *= 0.965;
            ctx.globalAlpha = Math.max(0, s.life);
            ctx.fillStyle = s.col;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
        }
        if (frame < 130) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }

    bootTimer = setTimeout(dismissBootOverlay, 2400);
  }

  els.bootOverlay?.addEventListener('click', dismissBootOverlay);
  window.addEventListener('keydown', () => {
    if (els.bootOverlay && !els.bootOverlay.classList.contains('hidden')) {
      dismissBootOverlay();
    }
  }, true);

  els.bootDurationRange?.addEventListener('input', () => {
    const ms = Number(els.bootDurationRange.value) || 2000;
    if (els.bootDurationValue) els.bootDurationValue.textContent = `${(ms / 1000).toFixed(1)}s`;
  });

  els.bgOpacityRange?.addEventListener('input', () => {
    const op = Number(els.bgOpacityRange.value) || 0;
    if (els.bgOpacityValue) els.bgOpacityValue.textContent = `${op}%`;
    document.documentElement.style.setProperty('--live-bg-opacity', String(op / 100));
  });

  els.replayBootBtn?.addEventListener('click', () => {
    closeSettingsModal();
    playBootAnimation({
      ...state.settings,
      introVideoPath: els.introVideoInput ? els.introVideoInput.value.trim() : state.settings.introVideoPath,
      bootDurationMs: els.bootDurationRange ? Number(els.bootDurationRange.value) : (state.settings.bootDurationMs ?? 2000),
    });
  });

  // ===== v1.3.2: Native Windows Folder & Video File Pickers =====
  els.addFolderBtn?.addEventListener('click', async () => {
    try {
      const picked = await api.pickFolder();
      if (!picked) return;
      const cleanPath = picked.replace(/[\\/]+$/, '');
      const key = cleanPath.toLowerCase();
      const existing = state.projects.find((p) => p.key === key);
      if (existing) {
        state.expandedProjects.add(existing.key);
        renderProjectTree();
        showToast(`目录已存在：${existing.name}`);
        return;
      }
      const parts = cleanPath.split(/[\\/]/).filter(Boolean);
      const name = parts[parts.length - 1] || cleanPath;
      const tempProj = {
        key,
        name,
        path: cleanPath,
        exists: true,
        lastActiveMs: Date.now(),
        hasPinned: false,
        isTemp: true,
        sessions: [],
      };
      state.tempProjects.unshift(tempProj);
      state.projects = [tempProj, ...state.projects];
      state.expandedProjects.add(key);
      renderProjectTree();
      showToast(`已临时添加目录「${name}」，可点「+」直接新建会话`);
    } catch (err) {
      showToast(typeof err === 'string' ? err : (err?.message || '打开目录选择框失败'), true);
    }
  });

  els.browseIntroBtn?.addEventListener('click', async () => {
    try {
      const p = await api.pickVideoFile();
      if (p && els.introVideoInput) els.introVideoInput.value = p;
    } catch (err) {
      showToast(typeof err === 'string' ? err : (err?.message || '打开文件选择框失败'), true);
    }
  });

  els.browseLoopBtn?.addEventListener('click', async () => {
    try {
      const p = await api.pickVideoFile();
      if (p && els.loopVideoInput) els.loopVideoInput.value = p;
    } catch (err) {
      showToast(typeof err === 'string' ? err : (err?.message || '打开文件选择框失败'), true);
    }
  });

  els.clearIntroBtn?.addEventListener('click', () => {
    if (els.introVideoInput) els.introVideoInput.value = '';
  });

  els.clearLoopBtn?.addEventListener('click', () => {
    if (els.loopVideoInput) els.loopVideoInput.value = '';
  });

  // Initial load
  api.getSettings()
    .then((s) => {
      state.settings = { ...state.settings, ...s };
      applyAppearance(state.settings);
      if (state.settings.bootAnimEnabled !== false) {
        playBootAnimation(state.settings);
      }
    })
    .catch(() => {
      applyAppearance(state.settings);
    });
  loadProjects();
})();
