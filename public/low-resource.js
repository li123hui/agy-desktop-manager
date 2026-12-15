(function () {
  if (window.__agyLowResourceInit) return;
  window.__agyLowResourceInit = true;

  let realSettings = {
    bootAnimEnabled: true,
    liveBgEnabled: true,
    bgOpacity: 28,
    introVideoPath: '',
    loopVideoPath: '',
    lowResourceMode: false,
    wallpaperImagePath: '',
  };

  function isTauriEnv() {
    return Boolean(
      (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) ||
      (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke)
    );
  }

  function toLocalMediaUrl(filePath) {
    const p = String(filePath || '').trim();
    if (!p) return '';
    if (isTauriEnv() && window.__TAURI__?.core?.convertFileSrc) {
      return window.__TAURI__.core.convertFileSrc(p);
    }
    return `/api/media?path=${encodeURIComponent(p)}`;
  }

  function showToast(msg, isError) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('error', Boolean(isError));
    el.classList.remove('hidden');
    clearTimeout(window.__agyLowResToastTimer);
    window.__agyLowResToastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function computeStaticWallpaperOpacity(bgOpacity) {
    const raw = Math.min(60, Math.max(0, Number.isFinite(Number(bgOpacity)) ? Number(bgOpacity) : 28));
    if (raw <= 0) return 0;
    return Math.min(0.9, (raw / 100) * 1.45);
  }

  function shouldShowStaticWallpaper(s) {
    const wp = String(s?.wallpaperImagePath || '').trim();
    if (!wp) return false;
    const op = computeStaticWallpaperOpacity(s?.bgOpacity);
    if (op <= 0) return false;
    if (s?.lowResourceMode) return true;
    const liveOn = s?.liveBgEnabled !== false;
    const hasLoopVideo = Boolean(String(s?.loopVideoPath || '').trim());
    return liveOn && !hasLoopVideo;
  }

  function releaseMediaVideo(videoEl) {
    if (!videoEl) return;
    try {
      videoEl.pause();
      if (videoEl.getAttribute('src')) {
        videoEl.removeAttribute('src');
        delete videoEl.dataset.srcPath;
        videoEl.load();
      }
      videoEl.classList.add('hidden');
    } catch {
      // ignore
    }
  }

  function applyLowResourceAndWallpaper(s) {
    const lowRes = Boolean(s?.lowResourceMode);
    const root = document.documentElement;
    root.classList.toggle('low-resource', lowRes);

    if (lowRes) {
      root.classList.remove('has-live-video');
      releaseMediaVideo(document.getElementById('liveBgVideo'));
      releaseMediaVideo(document.getElementById('bootVideo'));
      document.getElementById('liveBgCanvas')?.classList.add('hidden');
      const bootOverlay = document.getElementById('bootOverlay');
      if (bootOverlay) {
        bootOverlay.classList.add('hidden');
        bootOverlay.classList.remove('boot-fade-out');
      }
    }

    const imgEl = document.getElementById('liveBgImage');
    const showWp = shouldShowStaticWallpaper(s);
    const wpOpacity = computeStaticWallpaperOpacity(s?.bgOpacity);
    root.style.setProperty('--static-wallpaper-opacity', String(showWp ? wpOpacity : 0));

    if (showWp && imgEl) {
      const wpPath = String(s.wallpaperImagePath || '').trim();
      const url = toLocalMediaUrl(wpPath);
      if (imgEl.dataset.srcPath !== wpPath) {
        imgEl.dataset.srcPath = wpPath;
        imgEl.onerror = () => {
          root.classList.remove('has-static-wallpaper');
          imgEl.classList.add('hidden');
        };
        imgEl.src = url;
      }
      imgEl.classList.remove('hidden');
      root.classList.add('has-static-wallpaper');
    } else {
      root.classList.remove('has-static-wallpaper');
      if (imgEl) {
        imgEl.classList.add('hidden');
        if (!String(s?.wallpaperImagePath || '').trim() && imgEl.getAttribute('src')) {
          imgEl.removeAttribute('src');
          delete imgEl.dataset.srcPath;
        }
      }
    }
  }

  function maskSettingsForApp(s) {
    const out = { ...s };
    if (s?.lowResourceMode) {
      out.bootAnimEnabled = false;
      out.liveBgEnabled = false;
    } else if (shouldShowStaticWallpaper(s)) {
      // Static wallpaper is active in normal mode; suppress canvas starlight rAF loop
      out.liveBgEnabled = false;
    }
    return out;
  }

  function isSettingsModalOpen() {
    const modal = document.getElementById('settingsModal');
    return Boolean(modal && !modal.classList.contains('hidden'));
  }

  function mergeOutgoingSettings(payload) {
    const next = { ...(payload || {}) };
    if (isSettingsModalOpen()) {
      const lowResCb = document.getElementById('lowResourceCheckbox');
      const wpInput = document.getElementById('wallpaperImageInput');
      const bootCb = document.getElementById('bootAnimCheckbox');
      const liveCb = document.getElementById('liveBgCheckbox');
      next.lowResourceMode = lowResCb ? Boolean(lowResCb.checked) : Boolean(realSettings.lowResourceMode);
      next.wallpaperImagePath = wpInput ? wpInput.value.trim() : (realSettings.wallpaperImagePath || '');
      if (bootCb) next.bootAnimEnabled = Boolean(bootCb.checked);
      if (liveCb) next.liveBgEnabled = Boolean(liveCb.checked);
    } else {
      next.lowResourceMode = Boolean(realSettings.lowResourceMode);
      next.wallpaperImagePath = realSettings.wallpaperImagePath || '';
      next.bootAnimEnabled = realSettings.bootAnimEnabled !== false;
      next.liveBgEnabled = realSettings.liveBgEnabled !== false;
    }
    return next;
  }

  function handleSettingsResponse(res) {
    if (!res || typeof res !== 'object') return res;
    realSettings = { ...realSettings, ...res };
    applyLowResourceAndWallpaper(realSettings);
    return maskSettingsForApp(realSettings);
  }

  // Wrap Tauri invoke before app.js binds
  function wrapTauriInvoke(holder, key) {
    if (!holder || typeof holder[key] !== 'function' || holder[key].__agyLowResWrapped) return;
    const orig = holder[key].bind(holder);
    const wrapped = async function (cmd, args) {
      if (cmd === 'get_settings') {
        const res = await orig(cmd, args);
        return handleSettingsResponse(res);
      }
      if (cmd === 'save_settings' && args && typeof args === 'object') {
        const merged = mergeOutgoingSettings(args.settings);
        const res = await orig(cmd, { ...args, settings: merged });
        return handleSettingsResponse(res);
      }
      return orig(cmd, args);
    };
    wrapped.__agyLowResWrapped = true;
    try {
      holder[key] = wrapped;
    } catch {
      // fallback below
    }
    if (holder[key] !== wrapped) {
      try {
        Object.defineProperty(holder, key, {
          value: wrapped,
          configurable: true,
          writable: true,
        });
      } catch {
        // ignore if non-configurable
      }
    }
  }

  if (window.__TAURI__?.core) wrapTauriInvoke(window.__TAURI__.core, 'invoke');
  if (window.__TAURI_INTERNALS__) wrapTauriInvoke(window.__TAURI_INTERNALS__, 'invoke');

  // Wrap fetch for Node.js HTTP fallback mode
  if (typeof window.fetch === 'function' && !window.fetch.__agyLowResWrapped) {
    const origFetch = window.fetch.bind(window);
    const wrappedFetch = async function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const method = String((init && init.method) || 'GET').toUpperCase();
      if (url === '/api/settings') {
        if (method === 'POST' && init && typeof init.body === 'string') {
          try {
            const parsed = JSON.parse(init.body);
            const merged = mergeOutgoingSettings(parsed);
            init = { ...init, body: JSON.stringify(merged) };
          } catch {
            // keep original body
          }
        }
        const resp = await origFetch(input, init);
        if (!resp.ok) return resp;
        try {
          const cloned = resp.clone();
          const data = await cloned.json();
          const masked = handleSettingsResponse(data);
          return new Response(JSON.stringify(masked), {
            status: resp.status,
            statusText: resp.statusText,
            headers: resp.headers,
          });
        } catch {
          return resp;
        }
      }
      return origFetch(input, init);
    };
    wrappedFetch.__agyLowResWrapped = true;
    window.fetch = wrappedFetch;
  }

  function updateModalDimmedState() {
    const lowRes = Boolean(document.getElementById('lowResourceCheckbox')?.checked);
    const dimIds = [
      'bootAnimCheckbox',
      'liveBgCheckbox',
      'bootDurationRange',
      'introVideoInput',
      'loopVideoInput',
      'replayBootBtn',
    ];
    for (const id of dimIds) {
      const el = document.getElementById(id);
      if (!el) continue;
      const container = el.closest('.checkbox-card, .file-pick-row, .font-size-row') || el;
      container.classList.toggle('low-resource-dimmed', lowRes);
    }
  }

  function syncSettingsModalFields() {
    const lowResCb = document.getElementById('lowResourceCheckbox');
    const wpInput = document.getElementById('wallpaperImageInput');
    const bootCb = document.getElementById('bootAnimCheckbox');
    const liveCb = document.getElementById('liveBgCheckbox');
    if (lowResCb) lowResCb.checked = Boolean(realSettings.lowResourceMode);
    if (wpInput) wpInput.value = realSettings.wallpaperImagePath || '';
    if (bootCb) bootCb.checked = realSettings.bootAnimEnabled !== false;
    if (liveCb) liveCb.checked = realSettings.liveBgEnabled !== false;
    updateModalDimmedState();
  }

  async function pickWallpaperImage() {
    if (window.__TAURI__?.core?.invoke) {
      return window.__TAURI__.core.invoke('pick_image_file');
    }
    if (window.__TAURI_INTERNALS__?.invoke) {
      return window.__TAURI_INTERNALS__.invoke('pick_image_file');
    }
    const res = await fetch('/api/pick-file', { method: 'POST' });
    const data = await res.json();
    return data.path || null;
  }

  function initDomBindings() {
    const settingsModal = document.getElementById('settingsModal');
    if (settingsModal) {
      let wasHidden = settingsModal.classList.contains('hidden');
      const observer = new MutationObserver(() => {
        const isHidden = settingsModal.classList.contains('hidden');
        if (wasHidden && !isHidden) {
          syncSettingsModalFields();
        } else if (!wasHidden && isHidden) {
          // Restore saved wallpaper opacity if user dragged slider and cancelled
          applyLowResourceAndWallpaper(realSettings);
        }
        wasHidden = isHidden;
      });
      observer.observe(settingsModal, { attributes: true, attributeFilter: ['class'] });
    }

    const lowResCb = document.getElementById('lowResourceCheckbox');
    lowResCb?.addEventListener('change', updateModalDimmedState);

    const browseWpBtn = document.getElementById('browseWallpaperBtn');
    const clearWpBtn = document.getElementById('clearWallpaperBtn');
    const wpInput = document.getElementById('wallpaperImageInput');

    browseWpBtn?.addEventListener('click', async () => {
      try {
        const p = await pickWallpaperImage();
        if (p && wpInput) wpInput.value = p;
      } catch (err) {
        showToast(typeof err === 'string' ? err : (err?.message || '打开图片选择框失败'), true);
      }
    });

    clearWpBtn?.addEventListener('click', () => {
      if (wpInput) wpInput.value = '';
    });

    const bgOpacityRange = document.getElementById('bgOpacityRange');
    bgOpacityRange?.addEventListener('input', () => {
      const op = computeStaticWallpaperOpacity(bgOpacityRange.value);
      if (document.documentElement.classList.contains('has-static-wallpaper')) {
        document.documentElement.style.setProperty('--static-wallpaper-opacity', String(op));
      }
    });

    const replayBootBtn = document.getElementById('replayBootBtn');
    replayBootBtn?.addEventListener('click', (e) => {
      const checked = Boolean(document.getElementById('lowResourceCheckbox')?.checked);
      if (checked || realSettings.lowResourceMode) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showToast('低资源模式下已禁用开屏动画');
      }
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDomBindings);
  } else {
    initDomBindings();
  }
})();
