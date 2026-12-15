(function () {
  if (window.__agySearchEnhanceInit) return;
  window.__agySearchEnhanceInit = true;

  function splitTerms(raw) {
    const seen = new Set();
    const out = [];
    for (const part of String(raw || '').trim().split(/\s+/)) {
      const t = part.trim().toLowerCase();
      if (t && !seen.has(t)) {
        seen.add(t);
        out.push(t);
        if (out.length >= 8) break;
      }
    }
    return out;
  }

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function buildTermsRegex(terms) {
    if (!terms.length) return null;
    // Match longer terms first to avoid partial overlap shadowing
    const sorted = [...terms].sort((a, b) => b.length - a.length).map(escapeRegex);
    return new RegExp(`(${sorted.join('|')})`, 'gi');
  }

  function unwrapMarks(root, className) {
    if (!root) return;
    const marks = root.querySelectorAll(`mark.${className}`);
    for (const m of marks) {
      const parent = m.parentNode;
      if (!parent) continue;
      parent.replaceChild(document.createTextNode(m.textContent || ''), m);
      parent.normalize();
    }
  }

  function highlightTextNodes(container, terms, className) {
    const regex = buildTermsRegex(terms);
    if (!container || !regex) return [];
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) {
      const val = node.nodeValue;
      if (!val || !val.trim()) continue;
      const pTag = node.parentElement?.tagName;
      if (pTag === 'SCRIPT' || pTag === 'STYLE' || pTag === 'MARK') continue;
      regex.lastIndex = 0;
      if (regex.test(val)) nodes.push(node);
    }

    const hits = [];
    for (const tn of nodes) {
      const text = tn.nodeValue;
      regex.lastIndex = 0;
      let lastIdx = 0;
      let match;
      const frag = document.createDocumentFragment();
      while ((match = regex.exec(text)) !== null) {
        if (match.index > lastIdx) {
          frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
        }
        const mark = document.createElement('mark');
        mark.className = className;
        mark.textContent = match[0];
        frag.appendChild(mark);
        hits.push(mark);
        lastIdx = match.index + match[0].length;
        if (match[0].length === 0) regex.lastIndex++;
      }
      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      }
      tn.parentNode?.replaceChild(frag, tn);
    }
    return hits;
  }

  function expandAllAncestorDetails(el, stopAt) {
    let cur = el?.parentElement;
    while (cur && cur !== stopAt) {
      if (cur.tagName === 'DETAILS' && !cur.open) {
        cur.open = true;
      }
      cur = cur.parentElement;
    }
  }

  function init() {
    const searchInput = document.getElementById('searchInput');
    const projectTree = document.getElementById('projectTree');
    const convContainer = document.getElementById('conversationContainer');
    const inChatBar = document.getElementById('inChatSearchBar');
    const inChatInput = document.getElementById('inChatSearchInput');
    const inChatCount = document.getElementById('inChatMatchCount');
    const inChatPrev = document.getElementById('inChatPrevBtn');
    const inChatNext = document.getElementById('inChatNextBtn');
    const inChatClose = document.getElementById('inChatCloseBtn');
    const inChatLoadOlder = document.getElementById('inChatLoadOlderBtn');

    if (!searchInput || !projectTree || !convContainer) return;

    // 1. IME composition guard for Global Search (#searchInput)
    let globalComposing = false;
    searchInput.addEventListener('compositionstart', () => {
      globalComposing = true;
    }, true);
    searchInput.addEventListener('compositionend', () => {
      globalComposing = false;
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    }, true);
    searchInput.addEventListener('input', (e) => {
      if (globalComposing) {
        e.stopImmediatePropagation();
      }
    }, true);

    // 2. Sidebar keyword highlighting on #projectTree updates
    let treeHighlightGuard = false;
    function applyTreeHighlights() {
      if (treeHighlightGuard) return;
      const terms = splitTerms(searchInput.value);
      if (!terms.length) return;
      treeHighlightGuard = true;
      try {
        const targets = projectTree.querySelectorAll('.session-summary, .session-snippet, .project-name');
        for (const el of targets) {
          unwrapMarks(el, 'tree-search-hit');
          highlightTextNodes(el, terms, 'tree-search-hit');
        }
      } finally {
        treeHighlightGuard = false;
      }
    }

    const treeObserver = new MutationObserver(() => {
      if (!treeHighlightGuard && searchInput.value.trim()) {
        applyTreeHighlights();
      }
    });
    treeObserver.observe(projectTree, { childList: true, subtree: true });

    // 3. Upgraded In-Chat Search (multi-term, nested <details> expand, lazy load-older)
    let inChatHits = [];
    let inChatHitIdx = -1;
    let inChatDebounce = null;
    let inChatComposing = false;

    function clearEnhancedInChatHighlights() {
      unwrapMarks(convContainer, 'search-hit');
      inChatHits = [];
      inChatHitIdx = -1;
      if (inChatCount) inChatCount.textContent = '0/0';
      if (inChatLoadOlder) inChatLoadOlder.classList.add('hidden');
    }

    function updateLoadOlderHint() {
      if (!inChatLoadOlder) return;
      const hasMore = Boolean(convContainer.querySelector('.load-more-btn'));
      const active = Boolean(inChatInput && inChatInput.value.trim());
      inChatLoadOlder.classList.toggle('hidden', !(hasMore && active));
    }

    function jumpToEnhancedHit(nextIdx) {
      if (!inChatHits.length) {
        if (inChatCount) {
          const hasMore = Boolean(convContainer.querySelector('.load-more-btn'));
          inChatCount.textContent = hasMore ? '0/0 (有更早)' : '0/0';
        }
        return;
      }
      if (inChatHitIdx >= 0 && inChatHits[inChatHitIdx]) {
        inChatHits[inChatHitIdx].classList.remove('current-hit');
      }
      inChatHitIdx = (nextIdx + inChatHits.length) % inChatHits.length;
      const target = inChatHits[inChatHitIdx];
      target.classList.add('current-hit');
      expandAllAncestorDetails(target, convContainer);
      const smooth = !document.documentElement.classList.contains('low-resource');
      target.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' });
      if (inChatCount) {
        const hasMore = Boolean(convContainer.querySelector('.load-more-btn'));
        inChatCount.textContent = `${inChatHitIdx + 1}/${inChatHits.length}${hasMore ? '+' : ''}`;
      }
    }

    function runEnhancedInChatSearch(rawTerm, autoExpandIfZero = true) {
      clearEnhancedInChatHighlights();
      const terms = splitTerms(rawTerm);
      if (!terms.length) return;

      const list = convContainer.querySelector('.message-list') || convContainer;
      // Search currently rendered messages first (instant, no lag on huge conversations)
      let hits = highlightTextNodes(list, terms, 'search-hit');

      // If zero hits in currently rendered batch and older messages exist, progressively load older batches until found (max 6 batches per auto-pass to prevent UI freeze)
      if (hits.length === 0 && autoExpandIfZero) {
        let batches = 0;
        while (hits.length === 0 && batches < 6) {
          const loadBtn = convContainer.querySelector('.load-more-btn');
          if (!loadBtn) break;
          loadBtn.click();
          batches++;
          unwrapMarks(list, 'search-hit');
          hits = highlightTextNodes(list, terms, 'search-hit');
        }
      }

      // Prioritize hits inside message cards that contain ALL query terms
      if (terms.length > 1 && hits.length > 1) {
        const cardCache = new Map();
        const isAllMatchCard = (mark) => {
          const card = mark.closest('.msg-user, .msg-assistant, .msg-error') || mark.parentElement;
          if (!card) return false;
          if (!cardCache.has(card)) {
            const lower = (card.textContent || '').toLowerCase();
            cardCache.set(card, terms.every((t) => lower.includes(t)));
          }
          return cardCache.get(card);
        };
        const strong = [];
        const partial = [];
        for (const h of hits) {
          if (isAllMatchCard(h)) strong.push(h);
          else partial.push(h);
        }
        if (strong.length > 0) {
          hits = [...strong, ...partial];
        }
      }

      inChatHits = hits;
      updateLoadOlderHint();
      if (hits.length > 0) {
        jumpToEnhancedHit(0);
      } else if (inChatCount) {
        const hasMore = Boolean(convContainer.querySelector('.load-more-btn'));
        inChatCount.textContent = hasMore ? '0/0 (点搜更早)' : '0/0';
      }
    }

    if (inChatInput) {
      inChatInput.addEventListener('compositionstart', () => {
        inChatComposing = true;
      }, true);
      inChatInput.addEventListener('compositionend', () => {
        inChatComposing = false;
        clearTimeout(inChatDebounce);
        runEnhancedInChatSearch(inChatInput.value);
      }, true);

      inChatInput.addEventListener('input', (e) => {
        e.stopImmediatePropagation();
        if (inChatComposing) return;
        clearTimeout(inChatDebounce);
        inChatDebounce = setTimeout(() => runEnhancedInChatSearch(inChatInput.value), 160);
      }, true);

      inChatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (inChatHits.length === 0) {
            runEnhancedInChatSearch(inChatInput.value);
          } else {
            jumpToEnhancedHit(e.shiftKey ? inChatHitIdx - 1 : inChatHitIdx + 1);
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          clearEnhancedInChatHighlights();
          inChatInput.value = '';
          inChatBar?.classList.add('hidden');
        }
      }, true);
    }

    inChatPrev?.addEventListener('click', (e) => {
      e.stopImmediatePropagation();
      jumpToEnhancedHit(inChatHitIdx - 1);
    }, true);

    inChatNext?.addEventListener('click', (e) => {
      e.stopImmediatePropagation();
      jumpToEnhancedHit(inChatHitIdx + 1);
    }, true);

    inChatClose?.addEventListener('click', (e) => {
      e.stopImmediatePropagation();
      clearEnhancedInChatHighlights();
      if (inChatInput) inChatInput.value = '';
      inChatBar?.classList.add('hidden');
    }, true);

    inChatLoadOlder?.addEventListener('click', () => {
      let clicks = 0;
      while (clicks < 5) {
        const btn = convContainer.querySelector('.load-more-btn');
        if (!btn) break;
        btn.click();
        clicks++;
      }
      if (inChatInput && inChatInput.value.trim()) {
        runEnhancedInChatSearch(inChatInput.value, false);
      }
    });

    // 4. Global Search -> Click Session -> Auto-Open In-Chat Search & Jump to Hit
    let pendingJumpQuery = '';
    let pendingJumpTimer = null;

    projectTree.addEventListener('click', (e) => {
      const item = e.target.closest('.session-item');
      if (!item) return;
      const q = searchInput.value.trim();
      if (q) {
        pendingJumpQuery = q;
        clearTimeout(pendingJumpTimer);
        pendingJumpTimer = setTimeout(() => {
          pendingJumpQuery = '';
        }, 4500);
      } else {
        pendingJumpQuery = '';
      }
    }, true);

    const convObserver = new MutationObserver(() => {
      if (!pendingJumpQuery) return;
      const hasMessages = Boolean(convContainer.querySelector('.message-list .msg-user, .message-list .msg-assistant'));
      if (!hasMessages) return;
      const q = pendingJumpQuery;
      pendingJumpQuery = '';
      clearTimeout(pendingJumpTimer);
      setTimeout(() => {
        if (inChatBar && inChatInput) {
          inChatBar.classList.remove('hidden');
          inChatInput.value = q;
          runEnhancedInChatSearch(q, true);
        }
      }, 60);
    });
    convObserver.observe(convContainer, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
