(function (global) {
  if (global.__agyEnhancementsInit) return;
  global.__agyEnhancementsInit = true;

  function isPlainObject(v) {
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  }

  function showToast(msg, isError) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('error', Boolean(isError));
    el.classList.remove('hidden');
    clearTimeout(global.__agyEnhToastTimer);
    global.__agyEnhToastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function isTauriEnv() {
    return Boolean(
      (global.__TAURI__ && global.__TAURI__.core && global.__TAURI__.core.invoke) ||
      (global.__TAURI_INTERNALS__ && global.__TAURI_INTERNALS__.invoke)
    );
  }

  function tauriInvoke(cmd, args) {
    if (global.__TAURI__ && global.__TAURI__.core && global.__TAURI__.core.invoke) {
      return global.__TAURI__.core.invoke(cmd, args);
    }
    if (global.__TAURI_INTERNALS__ && global.__TAURI_INTERNALS__.invoke) {
      return global.__TAURI_INTERNALS__.invoke(cmd, args);
    }
    return Promise.reject(new Error('Tauri API 不可用'));
  }

  async function apiGetMcpConfig() {
    if (isTauriEnv()) {
      return tauriInvoke('get_mcp_config');
    }
    const res = await fetch('/api/mcp');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '读取 MCP 配置失败');
    return data;
  }

  async function apiSaveMcpConfig(mcpServers) {
    if (isTauriEnv()) {
      return tauriInvoke('save_mcp_config', { mcpServers });
    }
    const res = await fetch('/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mcpServers }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '保存 MCP 配置失败');
    return data;
  }

  function injectStyles() {
    if (document.getElementById('agyEnhancementsStyle')) return;
    const style = document.createElement('style');
    style.id = 'agyEnhancementsStyle';
    style.textContent = `
      @keyframes agyRefreshSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      #refreshBtn svg {
        transform-origin: 50% 50%;
        will-change: transform;
      }
      #refreshBtn.is-refreshing svg,
      #refreshBtn.spinning svg {
        animation: agyRefreshSpin 0.72s linear infinite;
      }
      #refreshBtn.is-refreshing {
        opacity: 0.85;
      }
      .mcp-editor-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 8px;
      }
      .mcp-editor-head .setting-label {
        margin-bottom: 0;
      }
      .mcp-json-panel {
        margin-bottom: 12px;
        padding: 10px 12px;
        border-radius: 10px;
        border: 1px solid rgba(148, 163, 184, 0.25);
        background: rgba(15, 23, 42, 0.14);
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .mcp-json-panel.hidden {
        display: none;
      }
      .mcp-json-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }
      .mcp-json-hint {
        font-size: 12px;
        opacity: 0.82;
      }
      .mcp-json-tools {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .mcp-json-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .mcp-json-modes {
        display: flex;
        align-items: center;
        gap: 12px;
        font-size: 12px;
      }
      .mcp-json-modes label {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        cursor: pointer;
        user-select: none;
      }
    `;
    document.head.appendChild(style);
  }

  // ===== 1. Refresh button spinning animation =====
  function setupRefreshSpinner() {
    const btn = document.getElementById('refreshBtn');
    if (!btn || btn.dataset.spinEnhanced) return;
    btn.dataset.spinEnhanced = '1';

    const MIN_SPIN_MS = 560;
    const MAX_SPIN_MS = 15000;
    let spinStart = 0;
    let stopTimer = null;
    let failsafeTimer = null;

    function startSpin() {
      clearTimeout(stopTimer);
      clearTimeout(failsafeTimer);
      if (!btn.classList.contains('is-refreshing')) {
        spinStart = Date.now();
        btn.classList.add('is-refreshing');
      }
      failsafeTimer = setTimeout(() => {
        btn.classList.remove('is-refreshing');
        btn.classList.remove('spinning');
      }, MAX_SPIN_MS);
    }

    function stopSpinWhenReady() {
      clearTimeout(stopTimer);
      const elapsed = Date.now() - spinStart;
      const wait = Math.max(0, MIN_SPIN_MS - elapsed);
      stopTimer = setTimeout(() => {
        if (!btn.classList.contains('spinning')) {
          btn.classList.remove('is-refreshing');
          clearTimeout(failsafeTimer);
        }
      }, wait);
    }

    btn.addEventListener('click', () => {
      startSpin();
      // If no .spinning class is added synchronously, stop after one cycle
      setTimeout(() => {
        if (!btn.classList.contains('spinning')) {
          stopSpinWhenReady();
        }
      }, 60);
    }, true);

    const observer = new MutationObserver(() => {
      if (btn.classList.contains('spinning')) {
        startSpin();
      } else if (btn.classList.contains('is-refreshing')) {
        stopSpinWhenReady();
      }
    });
    observer.observe(btn, { attributes: true, attributeFilter: ['class'] });
  }

  // ===== 2. MCP JSON Import & Real Save =====
  function extractMcpServers(parsed, fallbackName) {
    if (!isPlainObject(parsed)) {
      throw new Error('顶层必须是 JSON 对象');
    }

    let target = parsed;
    if (Object.prototype.hasOwnProperty.call(parsed, 'mcpServers')) {
      if (!isPlainObject(parsed.mcpServers)) {
        throw new Error('mcpServers 字段必须是 JSON 对象');
      }
      target = parsed.mcpServers;
    } else {
      const looksLikeSingleServer =
        typeof parsed.command === 'string' ||
        typeof parsed.url === 'string' ||
        typeof parsed.httpUrl === 'string' ||
        typeof parsed.serverUrl === 'string';
      if (looksLikeSingleServer) {
        const name = (fallbackName || '').trim();
        if (!name) {
          throw new Error('检测到单个服务配置，请在外层包一层服务名（如 {"my-mcp": {...}}），或先填写上方服务名称');
        }
        target = { [name]: parsed };
      }
    }

    const out = {};
    for (const [k, v] of Object.entries(target)) {
      const name = String(k || '').trim();
      if (!name) continue;
      if (!isPlainObject(v)) {
        throw new Error(`MCP "${name}" 的配置必须是 JSON 对象`);
      }
      out[name] = v;
    }
    return out;
  }

  function setupMcpJsonImport() {
    const panelMcp = document.getElementById('cfgPanelMcp');
    const formTitle = document.getElementById('mcpFormTitle');
    if (!panelMcp || !formTitle || document.getElementById('mcpJsonImportPanel')) return;

    const editor = formTitle.parentElement;
    if (!editor) return;

    // Wrap form title with a flex header row and add toggle button
    const headRow = document.createElement('div');
    headRow.className = 'mcp-editor-head';
    editor.insertBefore(headRow, formTitle);
    headRow.appendChild(formTitle);

    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'mcpJsonImportToggleBtn';
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn btn-ghost btn-xs';
    toggleBtn.textContent = 'JSON 导入';
    headRow.appendChild(toggleBtn);

    // Build JSON import panel
    const panel = document.createElement('div');
    panel.id = 'mcpJsonImportPanel';
    panel.className = 'mcp-json-panel hidden';
    panel.innerHTML = `
      <div class="mcp-json-bar">
        <span class="mcp-json-hint">支持完整 {"mcpServers": {...}} 或 {"服务名": {...}}</span>
        <div class="mcp-json-tools">
          <input id="mcpJsonFileInput" type="file" accept=".json,application/json" style="display:none" />
          <button id="mcpJsonPickFileBtn" type="button" class="btn btn-ghost btn-xs">选择文件</button>
          <button id="mcpJsonLoadCurBtn" type="button" class="btn btn-ghost btn-xs">载入当前</button>
          <button id="mcpJsonFormatBtn" type="button" class="btn btn-ghost btn-xs">格式化</button>
        </div>
      </div>
      <textarea
        id="mcpJsonImportTextarea"
        class="glass-textarea cfg-code-editor"
        rows="8"
        spellcheck="false"
        placeholder='{\n  "mcpServers": {\n    "github": {\n      "serverUrl": "https://api.githubcopilot.com/mcp/",\n      "headers": { "Authorization": "Bearer YOUR_TOKEN" }\n    }\n  }\n}'
      ></textarea>
      <div class="mcp-json-footer">
        <div class="mcp-json-modes">
          <label><input type="radio" name="mcpJsonImportMode" value="merge" checked /> 合并导入（同名覆盖）</label>
          <label><input type="radio" name="mcpJsonImportMode" value="replace" /> 覆盖全部</label>
        </div>
        <button id="mcpJsonImportSaveBtn" type="button" class="btn btn-primary btn-xs">保存并导入</button>
      </div>
    `;
    headRow.insertAdjacentElement('afterend', panel);

    const fileInput = panel.querySelector('#mcpJsonFileInput');
    const pickFileBtn = panel.querySelector('#mcpJsonPickFileBtn');
    const loadCurBtn = panel.querySelector('#mcpJsonLoadCurBtn');
    const formatBtn = panel.querySelector('#mcpJsonFormatBtn');
    const textarea = panel.querySelector('#mcpJsonImportTextarea');
    const saveBtn = panel.querySelector('#mcpJsonImportSaveBtn');

    toggleBtn.addEventListener('click', () => {
      const opening = panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !opening);
      toggleBtn.textContent = opening ? '收起 JSON 导入' : 'JSON 导入';
      if (opening) textarea.focus();
    });

    pickFileBtn.addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });

    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        textarea.value = String(reader.result || '');
        showToast(`已载入文件: ${file.name}`);
      };
      reader.onerror = () => showToast('读取 JSON 文件失败', true);
      reader.readAsText(file, 'utf-8');
    });

    loadCurBtn.addEventListener('click', async () => {
      try {
        const res = await apiGetMcpConfig();
        const wrapped = { mcpServers: res.mcpServers || {} };
        textarea.value = JSON.stringify(wrapped, null, 2) + '\n';
        showToast('已载入当前 MCP 配置');
      } catch (err) {
        showToast(err?.message || '读取当前 MCP 配置失败', true);
      }
    });

    formatBtn.addEventListener('click', () => {
      const raw = textarea.value.trim();
      if (!raw) {
        showToast('请先输入 JSON 内容', true);
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        textarea.value = JSON.stringify(parsed, null, 2) + '\n';
        showToast('JSON 格式化成功');
      } catch (err) {
        showToast(`JSON 格式有误: ${err.message}`, true);
      }
    });

    saveBtn.addEventListener('click', async () => {
      const raw = textarea.value.trim();
      if (!raw) {
        showToast('请先粘贴或选择 MCP JSON 配置', true);
        return;
      }

      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        showToast(`JSON 格式有误: ${err.message}`, true);
        return;
      }

      const modeEl = panel.querySelector('input[name="mcpJsonImportMode"]:checked');
      const mode = modeEl ? modeEl.value : 'merge';
      const fallbackName = document.getElementById('mcpNameInput')?.value || '';

      let imported;
      try {
        imported = extractMcpServers(parsed, fallbackName);
      } catch (err) {
        showToast(err.message || 'MCP JSON 结构不正确', true);
        return;
      }

      const importCount = Object.keys(imported).length;
      if (mode === 'merge' && importCount === 0) {
        showToast('未检测到可导入的 MCP 服务器', true);
        return;
      }

      saveBtn.disabled = true;
      const oldText = saveBtn.textContent;
      saveBtn.textContent = '保存中...';

      try {
        let nextServers = imported;
        if (mode === 'merge') {
          const curRes = await apiGetMcpConfig();
          const curServers = isPlainObject(curRes?.mcpServers) ? curRes.mcpServers : {};
          nextServers = { ...curServers, ...imported };
        }

        const saved = await apiSaveMcpConfig(nextServers);
        const totalCount = Object.keys(saved?.mcpServers || nextServers).length;

        // Refresh app.js internal MCP state, list UI, and Config Hub settings.json
        const mcpBtn = document.getElementById('mcpBtn');
        if (mcpBtn) mcpBtn.click();

        panel.classList.add('hidden');
        toggleBtn.textContent = 'JSON 导入';
        textarea.value = '';

        setTimeout(() => {
          showToast(
            mode === 'replace'
              ? `已覆盖保存 MCP 配置（共 ${totalCount} 个）`
              : `已保存并导入 ${importCount} 个 MCP 服务器（共 ${totalCount} 个）`
          );
        }, 80);
      } catch (err) {
        showToast(typeof err === 'string' ? err : (err?.message || '保存 MCP 配置失败'), true);
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = oldText;
      }
    });
  }

  function init() {
    injectStyles();
    setupRefreshSpinner();
    setupMcpJsonImport();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }

  // Export helper for tests if needed
  global.__agyExtractMcpServers = extractMcpServers;
})(window);
