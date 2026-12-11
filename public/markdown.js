(function (global) {
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function highlightCode(code) {
    const escaped = escapeHtml(code);
    // Tokenize comments, strings, numbers, and common keywords without breaking HTML entities
    return escaped.replace(
      /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|(&quot;(?:\\.|[^&])*?&quot;|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(const|let|var|function|return|import|export|from|async|await|if|else|for|while|switch|case|break|try|catch|finally|throw|new|class|extends|def|elif|in|not|and|or|true|false|null|undefined|None|True|False|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|CREATE|TABLE)\b|\b(\d+(?:\.\d+)?)\b/g,
      (m, cmt, str, kw, num) => {
        if (cmt) return `<span class="tok-cmt">${cmt}</span>`;
        if (str) return `<span class="tok-str">${str}</span>`;
        if (kw) return `<span class="tok-kw">${kw}</span>`;
        if (num) return `<span class="tok-num">${num}</span>`;
        return m;
      }
    );
  }

  function renderInline(text) {
    // Protect inline code spans first
    const codeSpans = [];
    let out = text.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeSpans.length;
      codeSpans.push(`<code class="inline-code">${escapeHtml(code)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    out = escapeHtml(out);
    // Links [text](url)
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|file:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    // Bold **text** or __text__
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    // Italic *text*
    out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');

    out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSpans[Number(i)]);
    return out;
  }

  function renderMarkdown(md) {
    if (!md) return '';
    const lines = String(md).replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block (supports leading indentation inside lists, 3+ backticks or tildes)
      const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})([\w.+-]*).*$/);
      if (fenceMatch) {
        const indent = fenceMatch[1];
        const fenceChar = fenceMatch[2][0];
        const fenceLen = fenceMatch[2].length;
        const closeRe = new RegExp(`^\\s*${fenceChar === '~' ? '~' : '`'}{${fenceLen},}\\s*$`);
        const lang = fenceMatch[3] || 'text';
        const codeLines = [];
        i++;
        while (i < lines.length && !closeRe.test(lines[i])) {
          const codeLine = indent && lines[i].startsWith(indent) ? lines[i].slice(indent.length) : lines[i];
          codeLines.push(codeLine);
          i++;
        }
        i++; // skip closing fence
        const rawCode = codeLines.join('\n');
        html.push(
          `<div class="code-block" data-code="${escapeHtml(rawCode)}">` +
            `<div class="code-header"><span>${escapeHtml(lang)}</span><button class="copy-code-btn" type="button">复制</button></div>` +
            `<pre><code>${highlightCode(rawCode)}</code></pre>` +
          `</div>`
        );
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
        html.push('<hr />');
        i++;
        continue;
      }

      // Headings
      const headingMatch = line.match(/^\s*(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        html.push(`<h${level}>${renderInline(headingMatch[2])}</h${level}>`);
        i++;
        continue;
      }

      // Blockquote
      if (/^\s*>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        html.push(`<blockquote>${quoteLines.map(renderInline).join('<br />')}</blockquote>`);
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*+]\s+/, ''))}</li>`);
          i++;
        }
        html.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
          i++;
        }
        html.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Simple Markdown table
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = parseRow(line);
        i += 2; // skip header & separator
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(parseRow(lines[i]));
          i++;
        }
        html.push(
          `<table><thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>` +
          `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
        );
        continue;
      }

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^\s*(`{3,}|~{3,})/.test(lines[i]) &&
        !/^\s*#{1,6}\s+/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      html.push(`<p>${paraLines.map(renderInline).join('<br />')}</p>`);
    }

    return html.join('\n');
  }

  function showFileOpenToast(msg, isError) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('error', Boolean(isError));
    el.classList.remove('hidden');
    clearTimeout(global.__agyFileToastTimer);
    global.__agyFileToastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function invokeLocalOpen(url) {
    if (global.__TAURI__ && global.__TAURI__.core && global.__TAURI__.core.invoke) {
      return global.__TAURI__.core.invoke('open_local_file', { url });
    }
    if (global.__TAURI_INTERNALS__ && global.__TAURI_INTERNALS__.invoke) {
      return global.__TAURI_INTERNALS__.invoke('open_local_file', { url });
    }
    return null;
  }

  if (typeof document !== 'undefined' && !global.__agyFileLinkBound) {
    global.__agyFileLinkBound = true;
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!link) return;
      const href = link.getAttribute('href') || '';
      if (!/^file:\/\//i.test(href)) return;
      const promise = invokeLocalOpen(href);
      if (!promise) return;
      e.preventDefault();
      promise.catch((err) => {
        const msg = typeof err === 'string' ? err : (err && err.message) || '打开本地文件失败';
        showFileOpenToast(msg, true);
      });
    });
  }

  if (typeof document !== 'undefined' && !global.__agyEnhancementsLoaded) {
    global.__agyEnhancementsLoaded = true;
    const script = document.createElement('script');
    script.src = '/enhancements.js';
    script.defer = true;
    (document.body || document.head || document.documentElement).appendChild(script);
  }

  global.MarkdownRenderer = { render: renderMarkdown, escapeHtml };
})(window);
