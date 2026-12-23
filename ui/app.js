/* ==========================================================================
   Chimera Local AI Workspace
   Zero-dependency UI with Preview Mode (default) and a localStorage-backed
   OpenAI-compatible connector ready for when Ollama is wired up later.
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEYS = {
    settings: 'chimera_ui_settings_v1',
    chats: 'chimera_ui_chats_v1',
    developer: 'chimera_ui_developer_v1',
  };

  const DEFAULT_SETTINGS = {
    mode: 'preview', // 'preview' | 'live'
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5-coder:7b',
    apiKey: 'ollama',
    temperature: 0.4,
    systemPrompt: 'You are Chimera, a concise, accurate local engineering assistant.',
  };

  const MODEL_CATALOG = [
    {
      name: 'qwen2.5-coder:7b',
      family: 'Qwen 2.5 Coder · 4-bit (Q4_K_M)',
      badge: 'Recommended',
      recommended: true,
      disk: '4.7 GB',
      ram: '5.5–6.5 GB',
      speed: 'Balanced',
      note: 'Best coding and reasoning quality that stays safely inside 12 GiB available RAM without freezing.',
    },
    {
      name: 'qwen2.5-coder:3b',
      family: 'Qwen 2.5 Coder · 4-bit (Q4_K_M)',
      badge: 'Fast CPU',
      recommended: false,
      disk: '1.9 GB',
      ram: '2.6–3.4 GB',
      speed: 'Fast',
      note: 'Great lightweight option for snappy token speeds and quick iterations on a 4-core CPU.',
    },
    {
      name: 'mistral:7b',
      family: 'Mistral · 4-bit (Q4_K_M)',
      badge: 'Generalist',
      recommended: false,
      disk: '4.1 GB',
      ram: '5.0–6.0 GB',
      speed: 'Balanced',
      note: 'Strong general chat, writing, and summarization assistant with slightly lower disk usage.',
    },
    {
      name: 'llama3.1:8b',
      family: 'Llama 3.1 · 4-bit (Q4_K_M)',
      badge: 'Safe Ceiling',
      recommended: false,
      disk: '4.9 GB',
      ram: '6.0–7.0 GB',
      speed: 'Moderate',
      note: 'Solid reasoning and broad instruction following right at the safe ceiling for 16 GB RAM.',
    },
  ];

  const SEED_CHATS = [
    {
      id: 'seed-sync',
      title: 'Conflict-free models.txt workflow',
      group: 'Today',
      updatedAt: Date.now() - 1000 * 60 * 18,
      messages: [
        {
          id: 'm-1',
          role: 'user',
          content: 'Design a conflict-free Git workflow for two developers sharing a local Ollama models.txt file.',
        },
        {
          id: 'm-2',
          role: 'assistant',
          model: 'qwen2.5-coder:7b',
          mode: 'preview',
          content: [
            'Keep shared team models predictable and personal experiments isolated so neither laptop breaks on `git pull`.',
            '',
            '#### Core Rules',
            '- **Append-only `models.txt`:** One model tag per line with `#` comments and LF endings.',
            '- **Personal overrides:** Keep larger or test models inside gitignored `models.local.txt`.',
            '- **Branch per change:** Pull with rebase, then work on `dhaya/<task>` or `vijay/<task>`.',
            '',
            '```bash',
            '# One-time hook setup per clone',
            'git config core.hooksPath .githooks',
            '',
            '# Always sync before editing',
            'git pull --rebase origin main',
            'git checkout -b dhaya/add-model',
            '```',
            '',
            '*Note: Preview response — connect your local Ollama server in Settings when ready.*',
          ].join('\n'),
        },
      ],
    },
    {
      id: 'seed-logs',
      title: 'Tail live Ollama API logs',
      group: 'Recent',
      updatedAt: Date.now() - 1000 * 60 * 60 * 5,
      messages: [
        {
          id: 'm-3',
          role: 'user',
          content: 'How do I watch live API calls in my terminal when the UI calls Ollama?',
        },
        {
          id: 'm-4',
          role: 'assistant',
          model: 'qwen2.5-coder:7b',
          mode: 'preview',
          content: [
            'Use `journalctl` against the `ollama.service` user unit to stream live requests and latency:',
            '',
            '```bash',
            '# All live server & debug logs',
            'journalctl --user -u ollama.service -f',
            '',
            '# HTTP request lines only',
            'journalctl --user -u ollama.service -f | grep --line-buffered "\\[GIN\\]"',
            '```',
            '',
            'Once Live Mode is enabled in Settings, every call to `http://localhost:11434/v1/chat/completions` will appear instantly.',
          ].join('\n'),
        },
      ],
    },
  ];

  // State
  let settings = loadJson(STORAGE_KEYS.settings, DEFAULT_SETTINGS, (raw) => ({
    ...DEFAULT_SETTINGS,
    ...raw,
    mode: raw.mode === 'live' ? 'live' : 'preview',
    temperature: clampNumber(raw.temperature, 0, 1.5, DEFAULT_SETTINGS.temperature),
  }));
  let chats = loadJson(STORAGE_KEYS.chats, SEED_CHATS, (raw) => (Array.isArray(raw) ? raw : SEED_CHATS));
  let developer = loadString(STORAGE_KEYS.developer, 'Dhaya');
  if (developer !== 'Dhaya' && developer !== 'Vijay') developer = 'Dhaya';

  let activeChatId = null;
  let activeView = 'workspace';
  let searchQuery = '';
  let isGenerating = false;
  let activeDelayTimer = null;
  let activeStreamTimer = null;
  let activeAbortController = null;
  let toastTimer = null;

  // DOM Elements
  const el = {
    sidebar: document.getElementById('sidebar'),
    sidebarBackdrop: document.getElementById('sidebarBackdrop'),
    sidebarToggleBtn: document.getElementById('sidebarToggleBtn'),
    brandHomeBtn: document.getElementById('brandHomeBtn'),
    navTabs: document.querySelectorAll('.nav-tab'),
    statusPillBtn: document.getElementById('statusPillBtn'),
    statusText: document.getElementById('statusText'),
    openSettingsBtn: document.getElementById('openSettingsBtn'),
    topNewChatBtn: document.getElementById('topNewChatBtn'),
    sidebarNewChatBtn: document.getElementById('sidebarNewChatBtn'),
    searchInput: document.getElementById('searchInput'),
    historyList: document.getElementById('historyList'),
    profileBtns: document.querySelectorAll('.profile-btn'),
    sidebarModelBadge: document.getElementById('sidebarModelBadge'),

    viewWorkspace: document.getElementById('view-workspace'),
    viewModels: document.getElementById('view-models'),
    viewDocs: document.getElementById('view-docs'),

    chatScroll: document.getElementById('chatScroll'),
    heroView: document.getElementById('heroView'),
    heroStartBtn: document.getElementById('heroStartBtn'),
    heroConfigBtn: document.getElementById('heroConfigBtn'),
    starterCards: document.querySelectorAll('.starter-card'),
    messagesWrap: document.getElementById('messagesWrap'),

    composerForm: document.getElementById('composerForm'),
    composerInput: document.getElementById('composerInput'),
    composerModelChip: document.getElementById('composerModelChip'),
    composerModelLabel: document.getElementById('composerModelLabel'),
    composerModeHint: document.getElementById('composerModeHint'),
    sendBtn: document.getElementById('sendBtn'),
    sendIcon: document.getElementById('sendIcon'),
    stopIcon: document.getElementById('stopIcon'),

    modelsGrid: document.getElementById('modelsGrid'),
    modelsOpenSettingsBtn: document.getElementById('modelsOpenSettingsBtn'),
    docsBackBtn: document.getElementById('docsBackBtn'),

    settingsOverlay: document.getElementById('settingsOverlay'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    modeOptions: document.querySelectorAll('.mode-option'),
    settingBaseUrl: document.getElementById('settingBaseUrl'),
    settingModel: document.getElementById('settingModel'),
    settingApiKey: document.getElementById('settingApiKey'),
    settingTemp: document.getElementById('settingTemp'),
    tempValue: document.getElementById('tempValue'),
    settingSystem: document.getElementById('settingSystem'),
    presetChips: document.querySelectorAll('.preset-chip'),
    resetSettingsBtn: document.getElementById('resetSettingsBtn'),
    saveSettingsBtn: document.getElementById('saveSettingsBtn'),

    toast: document.getElementById('toast'),
  };

  /* ------------------------------------------------------------------------
     Storage Helpers
     ------------------------------------------------------------------------ */
  function loadJson(key, fallback, sanitize) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return structuredClone(fallback);
      const parsed = JSON.parse(raw);
      return sanitize ? sanitize(parsed) : parsed;
    } catch {
      return structuredClone(fallback);
    }
  }

  function loadString(key, fallback) {
    try {
      return localStorage.getItem(key) || fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore quota / privacy mode errors gracefully
    }
  }

  function saveString(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Ignore storage errors gracefully
    }
  }

  function clampNumber(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  /* ------------------------------------------------------------------------
     XSS-Safe Markdown Renderer
     ------------------------------------------------------------------------ */
  function escapeHtml(text) {
    return String(text)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function formatInline(raw) {
    let s = escapeHtml(raw);
    s = s.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');
    return s;
  }

  function renderMarkdown(markdown) {
    const text = String(markdown || '').replaceAll('\r\n', '\n');
    const segments = text.split(/```/);
    const htmlParts = [];

    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      if (i % 2 === 1) {
        const firstNewline = seg.indexOf('\n');
        const lang = firstNewline >= 0 ? seg.slice(0, firstNewline).trim() : '';
        const code = firstNewline >= 0 ? seg.slice(firstNewline + 1) : seg;
        const safeLang = escapeHtml(lang || 'text');
        const safeCode = escapeHtml(code.replace(/\n$/, ''));
        htmlParts.push(
          `<div class="code-block">` +
            `<div class="code-header"><span>${safeLang}</span>` +
            `<button class="copy-code-btn" type="button" data-copy-code="1">Copy</button></div>` +
            `<pre><code>${safeCode}</code></pre>` +
          `</div>`
        );
        continue;
      }

      const lines = seg.split('\n');
      let inList = false;
      const closeList = () => {
        if (inList) {
          htmlParts.push('</ul>');
          inList = false;
        }
      };

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
          closeList();
          continue;
        }
        if (trimmed.startsWith('#### ')) {
          closeList();
          htmlParts.push(`<h4>${formatInline(trimmed.slice(5))}</h4>`);
        } else if (trimmed.startsWith('### ')) {
          closeList();
          htmlParts.push(`<h4>${formatInline(trimmed.slice(4))}</h4>`);
        } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          if (!inList) {
            htmlParts.push('<ul>');
            inList = true;
          }
          htmlParts.push(`<li>${formatInline(trimmed.slice(2))}</li>`);
        } else {
          closeList();
          htmlParts.push(`<p>${formatInline(trimmed)}</p>`);
        }
      }
      closeList();
    }

    return htmlParts.join('');
  }

  /* ------------------------------------------------------------------------
     Preview Response Generator (when Live Mode is deferred)
     ------------------------------------------------------------------------ */
  function buildPreviewResponse(prompt) {
    const p = prompt.toLowerCase();

    if (p.includes('sync_models') || p.includes('bash') || p.includes('script') || p.includes('debug')) {
      return [
        'Here is a clean safety checklist for `sync_models.sh` before wiring up Ollama pulls:',
        '',
        '#### Key Safeguards',
        '- **Strict mode:** Start with `set -euo pipefail` so unexpected failures surface early.',
        '- **CRLF & comment stripping:** Remove `\\r`, inline `#` comments, and surrounding whitespace.',
        '- **Flag-injection guard:** Validate tags against `^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$`.',
        '- **Single inventory call:** Run `ollama list` once instead of inside every loop iteration.',
        '',
        '```bash',
        'if [[ ! "${line}" =~ ^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$ ]]; then',
        '  echo "[sync_models] Skipping invalid model entry: ${line}" >&2',
        '  continue',
        'fi',
        '```',
        '',
        '*Preview response — switch to **Live Ollama API** in Settings whenever you are ready to connect.*',
      ].join('\n');
    }

    if (p.includes('sql') || p.includes('latency') || p.includes('token') || p.includes('data')) {
      return [
        'You can track daily local inference latency and token throughput with a simple aggregate query:',
        '',
        '```sql',
        'SELECT',
        '  DATE(created_at) AS day,',
        '  developer,',
        '  model_name,',
        '  COUNT(*) AS requests,',
        '  ROUND(AVG(latency_ms), 1) AS avg_latency_ms,',
        '  SUM(output_tokens) AS total_tokens',
        'FROM local_inference_logs',
        'GROUP BY 1, 2, 3',
        'ORDER BY day DESC, requests DESC;',
        '```',
        '',
        '- Compare `qwen2.5-coder:7b` vs `qwen2.5-coder:3b` to balance answer quality and CPU speed.',
        '',
        '*Preview response — switch to **Live Ollama API** in Settings whenever you are ready to connect.*',
      ].join('\n');
    }

    if (p.includes('onboard') || p.includes('checklist') || p.includes('docs') || p.includes('11434')) {
      return [
        '#### Local API Onboarding Checklist',
        '- **Verify hardware:** Confirm RAM, CPU cores, and free disk before pulling new models.',
        '- **Install & start Ollama:** Bind to `127.0.0.1:11434` with `OLLAMA_NUM_PARALLEL=1`.',
        '- **Enable git hook once:** Run `git config core.hooksPath .githooks`.',
        '- **Configure UI:** Set Base URL to `http://localhost:11434/v1` and Model to `qwen2.5-coder:7b`.',
        '',
        '```bash',
        'curl -sS http://127.0.0.1:11434/v1/models',
        'journalctl --user -u ollama.service -f',
        '```',
        '',
        '*Preview response — switch to **Live Ollama API** in Settings whenever you are ready to connect.*',
      ].join('\n');
    }

    if (p.includes('git') || p.includes('workflow') || p.includes('conflict') || p.includes('models.txt')) {
      return [
        'To keep **Dhaya** and **Vijay** completely conflict-free:',
        '',
        '- **Shared baseline:** `models.txt` is append-only and sized for the lowest-spec laptop (`7B Q4` max).',
        '- **Personal models:** Store larger or test tags inside gitignored `models.local.txt`.',
        '- **Feature branches:** Pull with `git pull --rebase origin main` and branch as `dhaya/<task>` or `vijay/<task>`.',
        '',
        '```bash',
        'git pull --rebase origin main',
        'git checkout -b vijay/ui-tweak',
        '```',
        '',
        '*Preview response — switch to **Live Ollama API** in Settings whenever you are ready to connect.*',
      ].join('\n');
    }

    return [
      `Got it, **${developer}**. Here is how this looks inside the Chimera preview workspace for **${settings.model}**:`,
      '',
      '- **Prompt received:** ' + prompt.slice(0, 140) + (prompt.length > 140 ? '…' : ''),
      '- **Mode:** UI Preview *(Ollama connection is deferred until you toggle Live Mode in Settings)*',
      '- **Next step:** Whenever you are ready, open **Settings**, keep `http://localhost:11434/v1`, and switch to **Live Ollama API**.',
      '',
      '```bash',
      '# Check local endpoint when connecting later',
      'curl -sS http://127.0.0.1:11434/api/tags',
      '```',
    ].join('\n');
  }

  /* ------------------------------------------------------------------------
     Rendering
     ------------------------------------------------------------------------ */
  function renderStatus() {
    const isLive = settings.mode === 'live';
    el.statusPillBtn.classList.toggle('is-live', isLive);
    el.statusText.textContent = isLive ? 'Live API Ready' : 'Preview Mode';
    el.composerModelLabel.textContent = settings.model;
    el.composerModeHint.textContent = isLive
      ? 'Live Ollama endpoint · Enter to send'
      : 'Preview response · Enter to send';
    el.sidebarModelBadge.textContent = settings.model.includes(':3b') ? '3B Q4' : settings.model.includes(':8b') ? '8B Q4' : '7B Q4';

    el.profileBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dev === developer);
    });
  }

  function renderHistory() {
    const q = searchQuery.trim().toLowerCase();
    const filtered = chats
      .filter((c) => !q || c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q)))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    if (!filtered.length) {
      el.historyList.innerHTML = '<div class="history-empty">No matching conversations</div>';
      return;
    }

    const groups = { Today: [], Recent: [] };
    const dayAgo = Date.now() - 1000 * 60 * 60 * 24;
    for (const chat of filtered) {
      const key = (chat.updatedAt || 0) >= dayAgo ? 'Today' : 'Recent';
      groups[key].push(chat);
    }

    const parts = [];
    for (const [label, items] of Object.entries(groups)) {
      if (!items.length) continue;
      parts.push(`<div class="history-group"><div class="history-group-label">${escapeHtml(label)}</div><div class="history-list">`);
      for (const chat of items) {
        const isActive = chat.id === activeChatId;
        parts.push(
          `<button class="history-item${isActive ? ' active' : ''}" type="button" data-chat-id="${escapeHtml(chat.id)}">` +
            `<span class="history-title">${escapeHtml(chat.title)}</span>` +
            `<span class="history-delete" role="button" tabindex="0" aria-label="Delete chat" data-delete-id="${escapeHtml(chat.id)}">×</span>` +
          `</button>`
        );
      }
      parts.push('</div></div>');
    }

    el.historyList.innerHTML = parts.join('');
  }

  function renderMessages() {
    const chat = chats.find((c) => c.id === activeChatId);
    if (!chat || !chat.messages.length) {
      el.heroView.classList.remove('hidden');
      el.messagesWrap.classList.add('hidden');
      el.messagesWrap.innerHTML = '';
      return;
    }

    el.heroView.classList.add('hidden');
    el.messagesWrap.classList.remove('hidden');

    const html = chat.messages.map((msg, idx) => {
      if (msg.role === 'user') {
        return (
          `<article class="message user" data-msg-id="${escapeHtml(msg.id)}">` +
            `<div class="msg-body">` +
              `<div class="msg-content">${escapeHtml(msg.content)}</div>` +
            `</div>` +
          `</article>`
        );
      }

      const contentHtml = msg.pending
        ? '<div class="typing-dots" aria-label="Generating response"><span></span><span></span><span></span></div>'
        : renderMarkdown(msg.content);

      const modeBadge = msg.mode === 'live' ? 'Live' : 'Preview';
      const isLast = idx === chat.messages.length - 1;
      const actionsHtml = msg.pending ? '' : (
        `<div class="msg-actions">` +
          `<button class="msg-action-btn" type="button" data-action="copy" data-msg-id="${escapeHtml(msg.id)}">Copy</button>` +
          (isLast ? `<button class="msg-action-btn" type="button" data-action="regenerate" data-msg-id="${escapeHtml(msg.id)}">Regenerate</button>` : '') +
          `<button class="msg-action-btn${msg.feedback === 'up' ? ' active' : ''}" type="button" data-action="up" data-msg-id="${escapeHtml(msg.id)}" aria-label="Helpful">👍</button>` +
          `<button class="msg-action-btn${msg.feedback === 'down' ? ' active' : ''}" type="button" data-action="down" data-msg-id="${escapeHtml(msg.id)}" aria-label="Needs improvement">👎</button>` +
        `</div>`
      );

      return (
        `<article class="message assistant" data-msg-id="${escapeHtml(msg.id)}">` +
          `<div class="avatar"><img src="assets/chimera-mark.svg" alt="" /></div>` +
          `<div class="msg-body">` +
            `<div class="msg-meta">` +
              `<span class="msg-author">Chimera</span>` +
              `<span>${escapeHtml(msg.model || settings.model)}</span>` +
              `<span class="msg-tag">${modeBadge}</span>` +
            `</div>` +
            `<div class="msg-content">${contentHtml}</div>` +
            actionsHtml +
          `</div>` +
        `</article>`
      );
    }).join('');

    el.messagesWrap.innerHTML = html;
    el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
  }

  function renderModelsGrid() {
    el.modelsGrid.innerHTML = MODEL_CATALOG.map((m) => {
      const isSelected = settings.model === m.name;
      return (
        `<article class="model-card${isSelected ? ' selected' : ''}">` +
          `<div class="model-card-head">` +
            `<div>` +
              `<div class="model-name">${escapeHtml(m.name)}</div>` +
              `<div class="model-family">${escapeHtml(m.family)}</div>` +
            `</div>` +
            `<span class="pill-tag${m.recommended ? ' recommended' : ''}">${escapeHtml(m.badge)}</span>` +
          `</div>` +
          `<div class="model-specs">` +
            `<div class="spec-box"><div class="spec-label">Disk</div><div class="spec-val">${escapeHtml(m.disk)}</div></div>` +
            `<div class="spec-box"><div class="spec-label">RAM</div><div class="spec-val">${escapeHtml(m.ram)}</div></div>` +
            `<div class="spec-box"><div class="spec-label">CPU Speed</div><div class="spec-val">${escapeHtml(m.speed)}</div></div>` +
          `</div>` +
          `<p class="model-note">${escapeHtml(m.note)}</p>` +
          `<div class="model-card-foot">` +
            `<span class="field-hint">${settings.mode === 'live' ? 'Ready for Live API' : 'Connection pending'}</span>` +
            `<button class="${isSelected ? 'btn-secondary' : 'btn-primary'}" type="button" data-select-model="${escapeHtml(m.name)}">` +
              `${isSelected ? 'Active Model' : 'Use Model'}` +
            `</button>` +
          `</div>` +
        `</article>`
      );
    }).join('');
  }

  function switchView(view) {
    activeView = view;
    el.navTabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.view === view));
    el.viewWorkspace.classList.toggle('hidden', view !== 'workspace');
    el.viewModels.classList.toggle('hidden', view !== 'models');
    el.viewDocs.classList.toggle('hidden', view !== 'docs');
    closeMobileSidebar();
    if (view === 'models') renderModelsGrid();
  }

  /* ------------------------------------------------------------------------
     Chat Actions & Streaming
     ------------------------------------------------------------------------ */
  function createChat(firstPrompt) {
    const cleanTitle = firstPrompt.trim().replace(/\s+/g, ' ').slice(0, 46) || 'New conversation';
    const chat = {
      id: 'chat-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      title: cleanTitle,
      updatedAt: Date.now(),
      messages: [],
    };
    chats.unshift(chat);
    activeChatId = chat.id;
    saveJson(STORAGE_KEYS.chats, chats);
    return chat;
  }

  function stopGeneration() {
    if (activeDelayTimer) {
      clearTimeout(activeDelayTimer);
      activeDelayTimer = null;
    }
    if (activeStreamTimer) {
      clearInterval(activeStreamTimer);
      activeStreamTimer = null;
    }
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    const chat = chats.find((c) => c.id === activeChatId);
    const pendingMsg = chat?.messages.find((m) => m.pending);
    if (pendingMsg) {
      pendingMsg.pending = false;
      if (!pendingMsg.content) pendingMsg.content = '*Generation stopped.*';
      saveJson(STORAGE_KEYS.chats, chats);
      renderMessages();
    }
    isGenerating = false;
    updateComposerButton();
  }

  function updateComposerButton() {
    const hasText = el.composerInput.value.trim().length > 0;
    el.sendBtn.classList.toggle('is-stop', isGenerating);
    el.sendBtn.disabled = isGenerating ? false : !hasText;
    el.sendIcon.classList.toggle('hidden', isGenerating);
    el.stopIcon.classList.toggle('hidden', !isGenerating);
    el.sendBtn.setAttribute('aria-label', isGenerating ? 'Stop generating' : 'Send message');
  }

  function sendMessage(rawText, existingChat = null) {
    if (isGenerating) return;
    const text = rawText.trim();
    if (!text) return;

    switchView('workspace');
    const chat = existingChat || chats.find((c) => c.id === activeChatId) || createChat(text);
    chat.updatedAt = Date.now();

    if (!existingChat) {
      chat.messages.push({
        id: 'u-' + Date.now(),
        role: 'user',
        content: text,
      });
    }

    const assistantMsg = {
      id: 'a-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      role: 'assistant',
      model: settings.model,
      mode: settings.mode,
      content: '',
      pending: true,
      feedback: null,
    };
    chat.messages.push(assistantMsg);
    saveJson(STORAGE_KEYS.chats, chats);

    el.composerInput.value = '';
    autoResizeComposer();
    isGenerating = true;
    updateComposerButton();
    renderHistory();
    renderMessages();

    if (settings.mode === 'live') {
      runLiveRequest(chat, assistantMsg);
    } else {
      runPreviewStream(chat, assistantMsg, text);
    }
  }

  function runPreviewStream(chat, assistantMsg, prompt) {
    const fullText = buildPreviewResponse(prompt);
    const words = fullText.split(/(\s+)/);
    let idx = 0;

    activeDelayTimer = setTimeout(() => {
      activeDelayTimer = null;
      if (!isGenerating) return;
      assistantMsg.pending = false;
      activeStreamTimer = setInterval(() => {
        const chunk = words.slice(idx, idx + 4).join('');
        idx += 4;
        assistantMsg.content += chunk;
        renderMessages();

        if (idx >= words.length) {
          stopGeneration();
          saveJson(STORAGE_KEYS.chats, chats);
          renderMessages();
        }
      }, 28);
    }, 320);
  }

  async function runLiveRequest(chat, assistantMsg) {
    const base = normalizeBaseUrl(settings.baseUrl);
    if (!base) {
      assistantMsg.pending = false;
      assistantMsg.content = 'Invalid endpoint URL. Open **Settings** and use a valid `http://` or `https://` URL (e.g. `http://localhost:11434/v1`).';
      stopGeneration();
      saveJson(STORAGE_KEYS.chats, chats);
      renderMessages();
      return;
    }

    const controller = new AbortController();
    activeAbortController = controller;

    const historyPayload = [
      { role: 'system', content: settings.systemPrompt },
      ...chat.messages
        .filter((m) => !m.pending && (m.role === 'user' || m.role === 'assistant'))
        .map((m) => ({ role: m.role, content: m.content })),
    ];

    try {
      const response = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey || 'ollama'}`,
        },
        body: JSON.stringify({
          model: settings.model,
          messages: historyPayload,
          temperature: settings.temperature,
          stream: false,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${base}`);
      }

      const data = await response.json();
      const reply = data?.choices?.[0]?.message?.content;
      assistantMsg.pending = false;
      assistantMsg.content = reply || 'No text returned from model.';
    } catch (err) {
      assistantMsg.pending = false;
      if (err.name === 'AbortError') {
        assistantMsg.content = assistantMsg.content || '*Generation stopped.*';
      } else {
        assistantMsg.content =
          `Could not reach \`${base}\` yet (${err.message}).\n\n` +
          '- Make sure Ollama is running (`ollama serve` or `systemctl --user start ollama.service`).\n' +
          '- Or switch back to **UI Preview Mode** in Settings while continuing UI work.';
      }
    } finally {
      stopGeneration();
      saveJson(STORAGE_KEYS.chats, chats);
      renderMessages();
    }
  }

  function normalizeBaseUrl(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      return u.href.replace(/\/+$/, '');
    } catch {
      return null;
    }
  }

  /* ------------------------------------------------------------------------
     Settings Drawer
     ------------------------------------------------------------------------ */
  let draftMode = settings.mode;

  function openSettings() {
    draftMode = settings.mode;
    el.settingBaseUrl.value = settings.baseUrl;
    el.settingModel.value = settings.model;
    el.settingApiKey.value = settings.apiKey;
    el.settingTemp.value = String(settings.temperature);
    el.tempValue.textContent = settings.temperature.toFixed(1);
    el.settingSystem.value = settings.systemPrompt;
    syncModeButtons();
    el.settingsOverlay.classList.remove('hidden');
  }

  function closeSettings() {
    el.settingsOverlay.classList.add('hidden');
  }

  function syncModeButtons() {
    el.modeOptions.forEach((opt) => {
      opt.classList.toggle('active', opt.dataset.mode === draftMode);
    });
  }

  function saveSettings() {
    const cleanUrl = normalizeBaseUrl(el.settingBaseUrl.value);
    if (!cleanUrl) {
      showToast('Enter a valid http:// or https:// endpoint URL');
      return;
    }
    const cleanModel = el.settingModel.value.trim() || DEFAULT_SETTINGS.model;
    settings = {
      mode: draftMode,
      baseUrl: cleanUrl,
      model: cleanModel,
      apiKey: el.settingApiKey.value.trim() || 'ollama',
      temperature: clampNumber(el.settingTemp.value, 0, 1.5, DEFAULT_SETTINGS.temperature),
      systemPrompt: el.settingSystem.value.trim() || DEFAULT_SETTINGS.systemPrompt,
    };
    saveJson(STORAGE_KEYS.settings, settings);
    renderStatus();
    renderModelsGrid();
    closeSettings();
    showToast(settings.mode === 'live' ? 'Saved · Live Ollama API mode active' : 'Saved · UI Preview Mode active');
  }

  function resetSettings() {
    settings = { ...DEFAULT_SETTINGS };
    saveJson(STORAGE_KEYS.settings, settings);
    openSettings();
    renderStatus();
    renderModelsGrid();
    showToast('Settings reset to defaults');
  }

  /* ------------------------------------------------------------------------
     Helpers
     ------------------------------------------------------------------------ */
  function autoResizeComposer() {
    el.composerInput.style.height = 'auto';
    el.composerInput.style.height = Math.min(el.composerInput.scrollHeight, 180) + 'px';
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.add('hidden');
    }, 2400);
  }

  async function copyText(text, label = 'Copied to clipboard') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      showToast('Copy failed — select text manually');
    }
  }

  function closeMobileSidebar() {
    el.sidebar.classList.remove('mobile-open');
    el.sidebarBackdrop.classList.remove('mobile-open');
  }

  function startNewChat() {
    stopGeneration();
    activeChatId = null;
    switchView('workspace');
    renderHistory();
    renderMessages();
    el.composerInput.focus();
  }

  /* ------------------------------------------------------------------------
     Event Listeners
     ------------------------------------------------------------------------ */
  el.sidebarToggleBtn.addEventListener('click', () => {
    if (window.innerWidth <= 820) {
      el.sidebar.classList.toggle('mobile-open');
      el.sidebarBackdrop.classList.toggle('mobile-open');
    } else {
      el.sidebar.classList.toggle('collapsed');
    }
  });

  el.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
  el.brandHomeBtn.addEventListener('click', startNewChat);
  el.topNewChatBtn.addEventListener('click', startNewChat);
  el.sidebarNewChatBtn.addEventListener('click', startNewChat);
  el.heroStartBtn.addEventListener('click', () => el.composerInput.focus());
  el.heroConfigBtn.addEventListener('click', openSettings);
  el.statusPillBtn.addEventListener('click', openSettings);
  el.openSettingsBtn.addEventListener('click', openSettings);
  el.composerModelChip.addEventListener('click', openSettings);
  el.modelsOpenSettingsBtn.addEventListener('click', openSettings);
  el.docsBackBtn.addEventListener('click', () => switchView('workspace'));

  el.navTabs.forEach((tab) => {
    tab.addEventListener('click', () => switchView(tab.dataset.view));
  });

  el.starterCards.forEach((card) => {
    card.addEventListener('click', () => sendMessage(card.dataset.prompt || ''));
  });

  el.profileBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      developer = btn.dataset.dev;
      saveString(STORAGE_KEYS.developer, developer);
      renderStatus();
      showToast(`Switched profile to ${developer}`);
    });
  });

  el.searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderHistory();
  });

  el.historyList.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-delete-id]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.dataset.deleteId;
      chats = chats.filter((c) => c.id !== id);
      if (activeChatId === id) activeChatId = null;
      saveJson(STORAGE_KEYS.chats, chats);
      renderHistory();
      renderMessages();
      showToast('Conversation removed');
      return;
    }

    const item = e.target.closest('[data-chat-id]');
    if (item) {
      stopGeneration();
      activeChatId = item.dataset.chatId;
      switchView('workspace');
      renderHistory();
      renderMessages();
    }
  });

  el.historyList.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const delBtn = e.target.closest('[data-delete-id]');
    if (delBtn) {
      e.preventDefault();
      e.stopPropagation();
      delBtn.click();
    }
  });

  el.composerInput.addEventListener('input', () => {
    autoResizeComposer();
    updateComposerButton();
  });

  el.composerInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isGenerating && el.composerInput.value.trim()) {
        sendMessage(el.composerInput.value);
      }
    }
  });

  el.composerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (isGenerating) {
      stopGeneration();
      return;
    }
    sendMessage(el.composerInput.value);
  });

  el.messagesWrap.addEventListener('click', (e) => {
    const copyCodeBtn = e.target.closest('[data-copy-code]');
    if (copyCodeBtn) {
      const code = copyCodeBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
      copyText(code, 'Code copied');
      return;
    }

    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) return;

    const chat = chats.find((c) => c.id === activeChatId);
    const msgId = actionBtn.dataset.msgId;
    const msg = chat?.messages.find((m) => m.id === msgId);
    if (!msg) return;

    const action = actionBtn.dataset.action;
    if (action === 'copy') {
      copyText(msg.content, 'Response copied');
    } else if (action === 'up' || action === 'down') {
      msg.feedback = msg.feedback === action ? null : action;
      saveJson(STORAGE_KEYS.chats, chats);
      renderMessages();
    } else if (action === 'regenerate') {
      const idx = chat.messages.findIndex((m) => m.id === msgId);
      const prevUser = [...chat.messages.slice(0, idx)].reverse().find((m) => m.role === 'user');
      if (prevUser) {
        chat.messages.splice(idx, 1);
        sendMessage(prevUser.content, chat);
      }
    }
  });

  el.modelsGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-select-model]');
    if (!btn) return;
    settings.model = btn.dataset.selectModel;
    saveJson(STORAGE_KEYS.settings, settings);
    renderStatus();
    renderModelsGrid();
    showToast(`Active model set to ${settings.model}`);
  });

  document.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) copyText(copyBtn.dataset.copy, 'Copied');
  });

  el.closeSettingsBtn.addEventListener('click', closeSettings);
  el.settingsOverlay.addEventListener('click', (e) => {
    if (e.target === el.settingsOverlay) closeSettings();
  });

  el.modeOptions.forEach((opt) => {
    opt.addEventListener('click', () => {
      draftMode = opt.dataset.mode;
      syncModeButtons();
    });
  });

  el.presetChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      el.settingModel.value = chip.dataset.presetModel;
    });
  });

  el.settingTemp.addEventListener('input', () => {
    el.tempValue.textContent = Number(el.settingTemp.value).toFixed(1);
  });

  el.saveSettingsBtn.addEventListener('click', saveSettings);
  el.resetSettingsBtn.addEventListener('click', resetSettings);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.settingsOverlay.classList.contains('hidden')) {
      closeSettings();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      el.searchInput.focus();
    }
  });

  // Initial Render
  renderStatus();
  renderHistory();
  renderMessages();
  renderModelsGrid();
  updateComposerButton();
})();
