(function () {
  if (window.__agyLowResourceInit) return;
  window.__agyLowResourceInit = true;

  // Low-resource UI baseline is always enabled by default
  document.documentElement.classList.add('low-resource');

  let realSettings = {
    bootAnimEnabled: true,
    liveBgEnabled: true,
    bgOpacity: 28,
    introVideoPath: '',
    loopVideoPath: '',
    wallpaperImagePath: '',
  };

  function isTauriEnv() {
    return Boolean(
      (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) ||
      (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke)
    );
  }

  function rawTauriInvoke(cmd, args) {
    if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) {
      return window.__TAURI__.core.invoke(cmd, args);
    }
    if (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke) {
      return window.__TAURI_INTERNALS__.invoke(cmd, args);
    }
    return Promise.reject(new Error('Tauri API 不可用'));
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
    return Math.min(1, 0.42 + (raw / 60) * 0.58);
  }

  function hasActiveLoopVideo(s) {
    const liveOn = s?.liveBgEnabled !== false;
    const hasLoop = Boolean(String(s?.loopVideoPath || '').trim());
    return liveOn && hasLoop;
  }

  function shouldShowStaticWallpaper(s) {
    const wp = String(s?.wallpaperImagePath || '').trim();
    if (!wp) return false;
    const op = computeStaticWallpaperOpacity(s?.bgOpacity);
    if (op <= 0) return false;
    // Loop background video takes precedence when live background is enabled
    return !hasActiveLoopVideo(s);
  }

  function isBootOverlayVisible() {
    const el = document.getElementById('bootOverlay');
    return Boolean(el && !el.classList.contains('hidden'));
  }

  function shouldSuppressBackgroundCanvas(s) {
    // Never block boot animation frames while boot overlay is visible
    if (isBootOverlayVisible()) return false;
    return shouldShowStaticWallpaper(s) || s?.liveBgEnabled === false;
  }

  function clearCanvas(canvasEl) {
    if (!canvasEl) return;
    try {
      const ctx = canvasEl.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    } catch {
      // ignore
    }
    canvasEl.classList.add('hidden');
  }

  function applyWallpaperAndBaseline(s) {
    const root = document.documentElement;
    root.classList.add('low-resource');

    const imgEl = document.getElementById('liveBgImage');
    const showWp = shouldShowStaticWallpaper(s);
    const wpOpacity = computeStaticWallpaperOpacity(s?.bgOpacity);
    root.style.setProperty('--static-wallpaper-opacity', String(showWp ? wpOpacity : 0));

    if (showWp && imgEl) {
      clearCanvas(document.getElementById('liveBgCanvas'));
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

  // Suppress background canvas rAF loop when static wallpaper is shown or live background is off,
  // while still allowing boot overlay animations to run normally.
  if (typeof window.requestAnimationFrame === 'function' && !window.requestAnimationFrame.__agyLowResWrapped) {
    const origRaf = window.requestAnimationFrame.bind(window);
    const wrappedRaf = function (cb) {
      if (shouldSuppressBackgroundCanvas(realSettings)) {
        return 0;
      }
      return origRaf(cb);
    };
    wrappedRaf.__agyLowResWrapped = true;
    window.requestAnimationFrame = wrappedRaf;
  }

  async function fetchRealSettings() {
    if (isTauriEnv()) {
      return rawTauriInvoke('get_settings');
    }
    const res = await fetch('/api/settings');
    return res.json();
  }

  async function saveWallpaperSetting(wallpaperImagePath) {
    if (isTauriEnv()) {
      return rawTauriInvoke('save_low_resource_settings', {
        lowResourceMode: true,
        wallpaperImagePath: String(wallpaperImagePath || '').trim(),
      });
    }
    const current = await fetchRealSettings().catch(() => ({}));
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...current,
        lowResourceMode: true,
        wallpaperImagePath: String(wallpaperImagePath || '').trim(),
      }),
    });
    if (!res.ok) throw new Error('保存壁纸设置失败');
    return res.json();
  }

  function syncSettingsModalFields() {
    const wpInput = document.getElementById('wallpaperImageInput');
    if (wpInput) wpInput.value = realSettings.wallpaperImagePath || '';
  }

  async function pickWallpaperImage() {
    if (isTauriEnv()) {
      return rawTauriInvoke('pick_image_file');
    }
    const res = await fetch('/api/pick-file', { method: 'POST' });
    const data = await res.json();
    return data.path || null;
  }

  async function refreshAndApplyFromBackend() {
    try {
      const s = await fetchRealSettings();
      if (s && typeof s === 'object') {
        realSettings = { ...realSettings, ...s };
        applyWallpaperAndBaseline(realSettings);
      }
    } catch {
      // ignore
    }
  }

  refreshAndApplyFromBackend();

  function initDomBindings() {
    applyWallpaperAndBaseline(realSettings);

    const settingsModal = document.getElementById('settingsModal');
    if (settingsModal) {
      let wasHidden = settingsModal.classList.contains('hidden');
      const observer = new MutationObserver(() => {
        const isHidden = settingsModal.classList.contains('hidden');
        if (wasHidden && !isHidden) {
          syncSettingsModalFields();
          refreshAndApplyFromBackend().then(syncSettingsModalFields);
        } else if (!wasHidden && isHidden) {
          applyWallpaperAndBaseline(realSettings);
        }
        wasHidden = isHidden;
      });
      observer.observe(settingsModal, { attributes: true, attributeFilter: ['class'] });
    }

    const saveBtn = document.getElementById('saveSettingsBtn');
    saveBtn?.addEventListener('click', async () => {
      const wpPath = String(document.getElementById('wallpaperImageInput')?.value || '').trim();
      const opVal = Number(document.getElementById('bgOpacityRange')?.value);
      const liveBgChecked = document.getElementById('liveBgCheckbox')?.checked;
      const loopPath = String(document.getElementById('loopVideoInput')?.value || '').trim();

      realSettings = {
        ...realSettings,
        wallpaperImagePath: wpPath,
        bgOpacity: Number.isFinite(opVal) ? opVal : realSettings.bgOpacity,
        liveBgEnabled: liveBgChecked !== undefined ? Boolean(liveBgChecked) : realSettings.liveBgEnabled,
        loopVideoPath: loopPath,
      };
      applyWallpaperAndBaseline(realSettings);

      try {
        const saved = await saveWallpaperSetting(wpPath);
        if (saved && typeof saved === 'object') {
          realSettings = {
            ...realSettings,
            ...saved,
            wallpaperImagePath: wpPath,
          };
        }
        applyWallpaperAndBaseline(realSettings);
        setTimeout(() => {
          refreshAndApplyFromBackend();
        }, 160);
      } catch (err) {
        showToast(typeof err === 'string' ? err : (err?.message || '保存壁纸设置失败'), true);
      }
    }, true);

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
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDomBindings);
  } else {
    initDomBindings();
  }
})();
