/* ==========================================================================
   File:    ui/chimera_workspace_controller.js
   Project: Chimera Local AI Workspace
   Purpose: Interactive client controller structured around noun-based classes
            following Chimera coding standards:
              - ChimeraEndpointValidator       (URL & parameter validation)
              - ChimeraModelRegistryProvider   (baseline model catalog data)
              - ChimeraSettingsContainer       (localStorage settings state)
              - ChimeraChatStorageHandler      (conversation CRUD & search)
              - ChimeraMarkdownElucidator      (XSS-safe markdown rendering)
              - ChimeraPreviewResponseReckoner (simulated preview replies)
              - ChimeraInferenceGatewayAdapter (OpenAI-compatible API client)
              - ChimeraWorkspaceView           (DOM rendering & UI state)
              - ChimeraWorkspaceController     (event & lifecycle coordinator)
   Pairs:   chimera_workspace_view.html & chimera_workspace_theme.css
   Logo:    assets/chimera_brand_mark.svg
   ========================================================================== */

(() => {
  'use strict';

  /** Local browser storage keys (isolated per machine so repo files stay conflict-free). */
  const CHIMERA_STORAGE_KEYS = Object.freeze({
    settings: 'chimera_ui_settings_v1',
    chats: 'chimera_ui_chats_v1',
    developer: 'chimera_ui_developer_v1',
  });

  /** Shared logo path reused across sidebar, chat avatars, and hero elements. */
  const CHIMERA_LOGO_ASSET = 'assets/chimera_brand_mark.svg';

  /** Default endpoint and inference settings pre-populated for later Ollama integration. */
  const CHIMERA_DEFAULT_SETTINGS = Object.freeze({
    mode: 'preview', // 'preview' (default) | 'live'
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5-coder:3b',
    apiKey: 'ollama',
    temperature: 0.4,
    systemPrompt: 'You are Chimera, a concise, accurate local engineering assistant.',
  });

  /* ------------------------------------------------------------------------
     1. ChimeraEndpointValidator
     Validates URL schemes, numeric ranges, and JSON storage reads safely.
     ------------------------------------------------------------------------ */
  class ChimeraEndpointValidator {
    /**
     * Validates an OpenAI-compatible base URL and strips trailing slashes.
     * Rejects non-HTTP(S) schemes (e.g., javascript:, file:, data:) for safety.
     * @param {string} rawUrl - User-entered base URL string.
     * @returns {string|null} Normalized URL without trailing slash, or null if invalid.
     */
    static normalizeBaseUrl(rawUrl) {
      try {
        const parsed = new URL(String(rawUrl || '').trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.href.replace(/\/+$/, '');
      } catch {
        return null;
      }
    }

    /**
     * Clamps a numeric setting value within inclusive bounds, falling back if invalid.
     * @param {*} value - Raw value to parse.
     * @param {number} min - Minimum allowed value.
     * @param {number} max - Maximum allowed value.
     * @param {number} fallback - Default value when parsing fails.
     * @returns {number} Safe bounded number.
     */
    static clampNumber(value, min, max, fallback) {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) return fallback;
      return Math.min(max, Math.max(min, parsed));
    }

    /**
     * Safely reads and parses JSON from localStorage with optional sanitization.
     * Protects startup from corrupted browser storage or restricted privacy modes.
     * @param {string} key - localStorage key.
     * @param {*} fallback - Default value if missing or unreadable.
     * @param {Function} [sanitize] - Optional normalizer applied to parsed data.
     * @returns {*} Sanitized value or cloned fallback.
     */
    static readStorageJson(key, fallback, sanitize) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return structuredClone(fallback);
        const parsed = JSON.parse(raw);
        return sanitize ? sanitize(parsed) : parsed;
      } catch {
        return structuredClone(fallback);
      }
    }

    /**
     * Safely writes JSON to localStorage without throwing on quota errors.
     * @param {string} key - localStorage key.
     * @param {*} value - Serializable value to persist.
     */
    static writeStorageJson(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Ignore storage quota or private-browsing exceptions gracefully.
      }
    }
  }

  /* ------------------------------------------------------------------------
     2. ChimeraModelRegistryProvider
     Supplies the team's baseline quantized model catalog for the Models view.
     ------------------------------------------------------------------------ */
  class ChimeraModelRegistryProvider {
    /**
     * Returns curated quantized models safe for 16 GB RAM / CPU-only laptops.
     * @returns {Array<object>} Model metadata descriptors.
     */
    getCatalog() {
      return [
        {
          name: 'qwen2.5-coder:3b',
          family: 'Qwen 2.5 Coder · 4-bit (Q4_K_M)',
          badge: 'Basic Starter',
          recommended: true,
          disk: '1.9 GB',
          ram: '2.6–3.4 GB',
          speed: 'Fast',
          note: 'Lightweight default model for fast downloads and snappy CPU responses.',
        },
        {
          name: 'qwen2.5-coder:7b',
          family: 'Qwen 2.5 Coder · 4-bit (Q4_K_M)',
          badge: 'Best Quality',
          recommended: false,
          disk: '4.7 GB',
          ram: '5.5–6.5 GB',
          speed: 'Balanced',
          note: 'Strongest coding and reasoning quality safely within 12 GiB available RAM.',
        },
        {
          name: 'mistral:7b',
          family: 'Mistral · 4-bit (Q4_K_M)',
          badge: 'Generalist',
          recommended: false,
          disk: '4.1 GB',
          ram: '5.0–6.0 GB',
          speed: 'Balanced',
          note: 'Reliable general chat, writing, and summarization assistant on local CPU.',
        },
        {
          name: 'llama3.1:8b',
          family: 'Llama 3.1 · 4-bit (Q4_K_M)',
          badge: 'Safe Ceiling',
          recommended: false,
          disk: '4.9 GB',
          ram: '6.0–7.0 GB',
          speed: 'Moderate',
          note: 'Solid reasoning right at the safe memory ceiling for 16 GB RAM laptops.',
        },
      ];
    }

    /**
     * Returns a compact hardware-tier badge label for the sidebar status card.
     * @param {string} modelName - Active model tag (e.g., qwen2.5-coder:3b).
     * @returns {string} Compact label such as "3B Q4", "7B Q4", or "8B Q4".
     */
    getSizeBadge(modelName) {
      if (modelName.includes(':3b')) return '3B Q4';
      if (modelName.includes(':8b')) return '8B Q4';
      return '7B Q4';
    }
  }

  /* ------------------------------------------------------------------------
     3. ChimeraSettingsContainer
     Holds validated user settings and active developer identity in localStorage.
     ------------------------------------------------------------------------ */
  class ChimeraSettingsContainer {
    constructor() {
      /** @type {object} Current active settings object. */
      this.current = ChimeraEndpointValidator.readStorageJson(
        CHIMERA_STORAGE_KEYS.settings,
        CHIMERA_DEFAULT_SETTINGS,
        (raw) => ({
          ...CHIMERA_DEFAULT_SETTINGS,
          ...raw,
          mode: raw.mode === 'live' ? 'live' : 'preview',
          temperature: ChimeraEndpointValidator.clampNumber(
            raw.temperature,
            0,
            1.5,
            CHIMERA_DEFAULT_SETTINGS.temperature
          ),
        })
      );

      /** @type {string} Active teammate profile ('Dhaya' or 'Vijay'). */
      this.developer = this._loadDeveloper();
    }

    /** Reads the saved developer profile and enforces allowed values. */
    _loadDeveloper() {
      try {
        const stored = localStorage.getItem(CHIMERA_STORAGE_KEYS.developer);
        return stored === 'Vijay' ? 'Vijay' : 'Dhaya';
      } catch {
        return 'Dhaya';
      }
    }

    /**
     * Persists a validated partial settings update into browser localStorage.
     * @param {object} next - Settings fields to update.
     * @returns {{ok: boolean, error?: string}} Save outcome.
     */
    update(next) {
      const cleanUrl = next.baseUrl !== undefined
        ? ChimeraEndpointValidator.normalizeBaseUrl(next.baseUrl)
        : this.current.baseUrl;

      if (!cleanUrl) {
        return { ok: false, error: 'Enter a valid http:// or https:// endpoint URL' };
      }

      this.current = {
        mode: next.mode === 'live' ? 'live' : next.mode === 'preview' ? 'preview' : this.current.mode,
        baseUrl: cleanUrl,
        model: (next.model !== undefined ? String(next.model).trim() : this.current.model) || CHIMERA_DEFAULT_SETTINGS.model,
        apiKey: (next.apiKey !== undefined ? String(next.apiKey).trim() : this.current.apiKey) || 'ollama',
        temperature: next.temperature !== undefined
          ? ChimeraEndpointValidator.clampNumber(next.temperature, 0, 1.5, CHIMERA_DEFAULT_SETTINGS.temperature)
          : this.current.temperature,
        systemPrompt: (next.systemPrompt !== undefined ? String(next.systemPrompt).trim() : this.current.systemPrompt)
          || CHIMERA_DEFAULT_SETTINGS.systemPrompt,
      };

      ChimeraEndpointValidator.writeStorageJson(CHIMERA_STORAGE_KEYS.settings, this.current);
      return { ok: true };
    }

    /** Resets all endpoint and generation settings back to project defaults. */
    reset() {
      this.current = { ...CHIMERA_DEFAULT_SETTINGS };
      ChimeraEndpointValidator.writeStorageJson(CHIMERA_STORAGE_KEYS.settings, this.current);
    }

    /**
     * Switches the active developer tag stored in browser localStorage.
     * @param {string} name - Developer name ('Dhaya' or 'Vijay').
     */
    setDeveloper(name) {
      this.developer = name === 'Vijay' ? 'Vijay' : 'Dhaya';
      try {
        localStorage.setItem(CHIMERA_STORAGE_KEYS.developer, this.developer);
      } catch {
        // Ignore storage write errors gracefully.
      }
    }
  }

  /* ------------------------------------------------------------------------
     4. ChimeraChatStorageHandler
     Manages conversation records, seed threads, filtering, and persistence.
     ------------------------------------------------------------------------ */
  class ChimeraChatStorageHandler {
    constructor() {
      /** @type {Array<object>} Ordered conversation list. */
      this.chats = ChimeraEndpointValidator.readStorageJson(
        CHIMERA_STORAGE_KEYS.chats,
        this._buildSeedChats(),
        (raw) => (Array.isArray(raw) ? raw : this._buildSeedChats())
      );
      /** @type {string|null} Currently open conversation ID. */
      this.activeChatId = null;
    }

    /** Provides initial realistic sample threads so the UI is immediately testable. */
    _buildSeedChats() {
      const now = Date.now();
      return [
        {
          id: 'seed-sync',
          title: 'Conflict-free models.txt workflow',
          updatedAt: now - 1000 * 60 * 18,
          messages: [
            {
              id: 'm-1',
              role: 'user',
              content: 'Design a conflict-free Git workflow for two developers sharing a local Ollama models.txt file.',
            },
            {
              id: 'm-2',
              role: 'assistant',
              model: 'qwen2.5-coder:3b',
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
          updatedAt: now - 1000 * 60 * 60 * 5,
          messages: [
            {
              id: 'm-3',
              role: 'user',
              content: 'How do I watch live API calls in my terminal when the UI calls Ollama?',
            },
            {
              id: 'm-4',
              role: 'assistant',
              model: 'qwen2.5-coder:3b',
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
    }

    /** Persists current conversation list to localStorage. */
    persist() {
      ChimeraEndpointValidator.writeStorageJson(CHIMERA_STORAGE_KEYS.chats, this.chats);
    }

    /**
     * Returns the currently selected conversation record, if any.
     * @returns {object|undefined} Active chat object.
     */
    getActiveChat() {
      return this.chats.find((chat) => chat.id === this.activeChatId);
    }

    /**
     * Creates a new conversation titled from the user's opening prompt.
     * @param {string} firstPrompt - Opening user message.
     * @returns {object} Newly created and activated chat record.
     */
    createChat(firstPrompt) {
      const cleanTitle = firstPrompt.trim().replace(/\s+/g, ' ').slice(0, 46) || 'New conversation';
      const chat = {
        id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: cleanTitle,
        updatedAt: Date.now(),
        messages: [],
      };
      this.chats.unshift(chat);
      this.activeChatId = chat.id;
      this.persist();
      return chat;
    }

    /**
     * Removes a conversation by ID and clears active selection if deleted.
     * @param {string} chatId - Target conversation ID.
     */
    deleteChat(chatId) {
      this.chats = this.chats.filter((chat) => chat.id !== chatId);
      if (this.activeChatId === chatId) this.activeChatId = null;
      this.persist();
    }

    /**
     * Filters and sorts conversations newest-first by title or message content.
     * @param {string} query - Search text.
     * @returns {Array<object>} Matching chats.
     */
    search(query) {
      const normalized = String(query || '').trim().toLowerCase();
      return this.chats
        .filter((chat) => (
          !normalized
          || chat.title.toLowerCase().includes(normalized)
          || chat.messages.some((msg) => msg.content.toLowerCase().includes(normalized))
        ))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
  }

  /* ------------------------------------------------------------------------
     5. ChimeraMarkdownElucidator
     Converts limited markdown into strictly XSS-escaped HTML for chat output.
     ------------------------------------------------------------------------ */
  class ChimeraMarkdownElucidator {
    /**
     * Escapes HTML special characters before applying markdown formatting.
     * @param {string} text - Untrusted text content.
     * @returns {string} HTML-safe escaped string.
     */
    escapeHtml(text) {
      return String(text)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
    }

    /** Formats inline backticks, bold, and italics on escaped text. */
    _formatInline(raw) {
      let safe = this.escapeHtml(raw);
      safe = safe.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
      safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      safe = safe.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');
      return safe;
    }

    /**
     * Renders headings, bullet lists, paragraphs, and fenced code blocks.
     * @param {string} markdown - Raw assistant message text.
     * @returns {string} Sanitized HTML markup string.
     */
    render(markdown) {
      const normalized = String(markdown || '').replaceAll('\r\n', '\n');
      const segments = normalized.split(/```/);
      const output = [];

      for (let i = 0; i < segments.length; i += 1) {
        const segment = segments[i];

        // Odd segments are fenced code blocks captured between ``` markers.
        if (i % 2 === 1) {
          const newlineIdx = segment.indexOf('\n');
          const language = newlineIdx >= 0 ? segment.slice(0, newlineIdx).trim() : '';
          const code = newlineIdx >= 0 ? segment.slice(newlineIdx + 1) : segment;
          output.push(
            '<div class="code-block">' +
              `<div class="code-header"><span>${this.escapeHtml(language || 'text')}</span>` +
              '<button class="copy-code-btn" type="button" data-copy-code="1">Copy</button></div>' +
              `<pre><code>${this.escapeHtml(code.replace(/\n$/, ''))}</code></pre>` +
            '</div>'
          );
          continue;
        }

        const lines = segment.split('\n');
        let inList = false;
        const closeList = () => {
          if (inList) {
            output.push('</ul>');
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
            output.push(`<h4>${this._formatInline(trimmed.slice(5))}</h4>`);
          } else if (trimmed.startsWith('### ')) {
            closeList();
            output.push(`<h4>${this._formatInline(trimmed.slice(4))}</h4>`);
          } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
            if (!inList) {
              output.push('<ul>');
              inList = true;
            }
            output.push(`<li>${this._formatInline(trimmed.slice(2))}</li>`);
          } else {
            closeList();
            output.push(`<p>${this._formatInline(trimmed)}</p>`);
          }
        }
        closeList();
      }

      return output.join('');
    }
  }

  /* ------------------------------------------------------------------------
     6. ChimeraPreviewResponseReckoner
     Generates topic-aware simulated replies when UI Preview Mode is active.
     ------------------------------------------------------------------------ */
  class ChimeraPreviewResponseReckoner {
    /**
     * Produces a formatted markdown preview reply matching the user prompt topic.
     * @param {string} prompt - User message text.
     * @param {object} context - Active developer name and selected model tag.
     * @returns {string} Markdown preview reply.
     */
    reckon(prompt, context) {
      const lower = prompt.toLowerCase();

      if (lower.includes('sync_models') || lower.includes('bash') || lower.includes('script') || lower.includes('debug')) {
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

      if (lower.includes('sql') || lower.includes('latency') || lower.includes('token') || lower.includes('data')) {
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
          '- Compare `qwen2.5-coder:3b` vs `qwen2.5-coder:7b` to balance CPU speed and answer quality.',
          '',
          '*Preview response — switch to **Live Ollama API** in Settings whenever you are ready to connect.*',
        ].join('\n');
      }

      if (lower.includes('onboard') || lower.includes('checklist') || lower.includes('docs') || lower.includes('11434')) {
        return [
          '#### Local API Onboarding Checklist',
          '- **Verify hardware:** Confirm RAM, CPU cores, and free disk before pulling new models.',
          '- **Install & start Ollama:** Bind to `127.0.0.1:11434` with `OLLAMA_NUM_PARALLEL=1`.',
          '- **Enable git hook once:** Run `git config core.hooksPath .githooks`.',
          '- **Configure UI:** Set Base URL to `http://localhost:11434/v1` and Model to `qwen2.5-coder:3b`.',
          '',
          '```bash',
          'curl -sS http://127.0.0.1:11434/v1/models',
          'journalctl --user -u ollama.service -f',
          '```',
          '',
          '*Preview response — switch to **Live Ollama API** in Settings whenever you are ready to connect.*',
        ].join('\n');
      }

      if (lower.includes('git') || lower.includes('workflow') || lower.includes('conflict') || lower.includes('models.txt')) {
        return [
          'To keep **Dhaya** and **Vijay** completely conflict-free:',
          '',
          '- **Shared baseline:** `models.txt` is append-only and sized for the lowest-spec laptop.',
          '- **Personal models:** Store larger or test tags inside gitignored `models.local.txt`.',
          '- **Branching:** Pull with `git pull --rebase origin main` and branch per task when needed.',
          '',
          '```bash',
          'git pull --rebase origin main',
          '```',
          '',
          '*Preview response — switch to **Live Ollama API** in Settings whenever you are ready to connect.*',
        ].join('\n');
      }

      const snippet = prompt.slice(0, 140) + (prompt.length > 140 ? '…' : '');
      return [
        `Got it, **${context.developer}**. Here is how this looks inside the Chimera preview workspace for **${context.model}**:`,
        '',
        `- **Prompt received:** ${snippet}`,
        '- **Mode:** UI Preview *(Ollama connection is deferred until you toggle Live Mode in Settings)*',
        '- **Next step:** Whenever you are ready, open **Settings**, keep `http://localhost:11434/v1`, and switch to **Live Ollama API**.',
        '',
        '```bash',
        '# Check local endpoint when connecting later',
        'curl -sS http://127.0.0.1:11434/api/tags',
        '```',
      ].join('\n');
    }
  }

  /* ------------------------------------------------------------------------
     7. ChimeraInferenceGatewayAdapter
     Sends OpenAI-compatible chat completion requests to a local Ollama server.
     ------------------------------------------------------------------------ */
  class ChimeraInferenceGatewayAdapter {
    /**
     * Calls POST /chat/completions with cancellation support via AbortSignal.
     * @param {object} config - Current Chimera settings container values.
     * @param {Array<object>} messages - Conversation history without pending stubs.
     * @param {AbortSignal} signal - Abort signal for stop-generation support.
     * @returns {Promise<string>} Assistant response markdown text.
     */
    async sendChatCompletion(config, messages, signal) {
      const baseUrl = ChimeraEndpointValidator.normalizeBaseUrl(config.baseUrl);
      if (!baseUrl) {
        return 'Invalid endpoint URL. Open **Settings** and use a valid `http://` or `https://` URL (e.g. `http://localhost:11434/v1`).';
      }

      const payloadMessages = [
        { role: 'system', content: config.systemPrompt },
        ...messages
          .filter((msg) => !msg.pending && (msg.role === 'user' || msg.role === 'assistant'))
          .map((msg) => ({ role: msg.role, content: msg.content })),
      ];

      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey || 'ollama'}`,
        },
        body: JSON.stringify({
          model: config.model,
          messages: payloadMessages,
          temperature: config.temperature,
          stream: false,
        }),
        signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${baseUrl}`);
      }

      const data = await response.json();
      return data?.choices?.[0]?.message?.content || 'No text returned from model.';
    }
  }

  /* ------------------------------------------------------------------------
     8. ChimeraWorkspaceView
     Owns DOM element lookups and pure UI rendering updates.
     ------------------------------------------------------------------------ */
  class ChimeraWorkspaceView {
    /**
     * @param {ChimeraMarkdownElucidator} elucidator - Safe markdown renderer.
     * @param {ChimeraModelRegistryProvider} modelProvider - Model metadata provider.
     */
    constructor(elucidator, modelProvider) {
      this.elucidator = elucidator;
      this.modelProvider = modelProvider;
      this.toastTimer = null;

      // Central DOM element registry mapped to chimera_workspace_view.html IDs.
      this.el = {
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
    }

    /** Updates topbar mode pill, active model chip, and developer toggle state. */
    renderStatus(settings, developer) {
      const isLive = settings.mode === 'live';
      this.el.statusPillBtn.classList.toggle('is-live', isLive);
      this.el.statusText.textContent = isLive ? 'Live API Ready' : 'Preview Mode';
      this.el.composerModelLabel.textContent = settings.model;
      this.el.composerModeHint.textContent = isLive
        ? 'Live Ollama endpoint · Enter to send'
        : 'Preview response · Enter to send';
      this.el.sidebarModelBadge.textContent = this.modelProvider.getSizeBadge(settings.model);

      this.el.profileBtns.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.dev === developer);
      });
    }

    /** Renders grouped conversation history in the sidebar. */
    renderHistory(filteredChats, activeChatId) {
      if (!filteredChats.length) {
        this.el.historyList.innerHTML = '<div class="history-empty">No matching conversations</div>';
        return;
      }

      const groups = { Today: [], Recent: [] };
      const dayAgo = Date.now() - 1000 * 60 * 60 * 24;
      for (const chat of filteredChats) {
        groups[(chat.updatedAt || 0) >= dayAgo ? 'Today' : 'Recent'].push(chat);
      }

      const parts = [];
      for (const [label, items] of Object.entries(groups)) {
        if (!items.length) continue;
        parts.push(`<div class="history-group"><div class="history-group-label">${this.elucidator.escapeHtml(label)}</div><div class="history-list">`);
        for (const chat of items) {
          const isActive = chat.id === activeChatId;
          const safeId = this.elucidator.escapeHtml(chat.id);
          parts.push(
            `<button class="history-item${isActive ? ' active' : ''}" type="button" data-chat-id="${safeId}">` +
              `<span class="history-title">${this.elucidator.escapeHtml(chat.title)}</span>` +
              `<span class="history-delete" role="button" tabindex="0" aria-label="Delete chat" data-delete-id="${safeId}">×</span>` +
            '</button>'
          );
        }
        parts.push('</div></div>');
      }

      this.el.historyList.innerHTML = parts.join('');
    }

    /** Renders either the Chimera hero welcome view or the active message thread. */
    renderMessages(chat, fallbackModel) {
      if (!chat || !chat.messages.length) {
        this.el.heroView.classList.remove('hidden');
        this.el.messagesWrap.classList.add('hidden');
        this.el.messagesWrap.innerHTML = '';
        return;
      }

      this.el.heroView.classList.add('hidden');
      this.el.messagesWrap.classList.remove('hidden');

      const markup = chat.messages.map((msg, idx) => {
        const safeId = this.elucidator.escapeHtml(msg.id);
        if (msg.role === 'user') {
          return (
            `<article class="message user" data-msg-id="${safeId}">` +
              `<div class="msg-body"><div class="msg-content">${this.elucidator.escapeHtml(msg.content)}</div></div>` +
            '</article>'
          );
        }

        const contentHtml = msg.pending
          ? '<div class="typing-dots" aria-label="Generating response"><span></span><span></span><span></span></div>'
          : this.elucidator.render(msg.content);

        const modeBadge = msg.mode === 'live' ? 'Live' : 'Preview';
        const isLast = idx === chat.messages.length - 1;
        const actionsHtml = msg.pending ? '' : (
          '<div class="msg-actions">' +
            `<button class="msg-action-btn" type="button" data-action="copy" data-msg-id="${safeId}">Copy</button>` +
            (isLast ? `<button class="msg-action-btn" type="button" data-action="regenerate" data-msg-id="${safeId}">Regenerate</button>` : '') +
            `<button class="msg-action-btn${msg.feedback === 'up' ? ' active' : ''}" type="button" data-action="up" data-msg-id="${safeId}" aria-label="Helpful">👍</button>` +
            `<button class="msg-action-btn${msg.feedback === 'down' ? ' active' : ''}" type="button" data-action="down" data-msg-id="${safeId}" aria-label="Needs improvement">👎</button>` +
          '</div>'
        );

        return (
          `<article class="message assistant" data-msg-id="${safeId}">` +
            `<div class="avatar"><img src="${CHIMERA_LOGO_ASSET}" alt="" /></div>` +
            '<div class="msg-body">' +
              '<div class="msg-meta">' +
                '<span class="msg-author">Chimera</span>' +
                `<span>${this.elucidator.escapeHtml(msg.model || fallbackModel)}</span>` +
                `<span class="msg-tag">${modeBadge}</span>` +
              '</div>' +
              `<div class="msg-content">${contentHtml}</div>` +
              actionsHtml +
            '</div>' +
          '</article>'
        );
      }).join('');

      this.el.messagesWrap.innerHTML = markup;
      this.el.chatScroll.scrollTop = this.el.chatScroll.scrollHeight;
    }

    /** Renders the team baseline model cards inside the Models tab. */
    renderModelsGrid(settings) {
      const esc = (v) => this.elucidator.escapeHtml(v);
      this.el.modelsGrid.innerHTML = this.modelProvider.getCatalog().map((model) => {
        const isSelected = settings.model === model.name;
        return (
          `<article class="model-card${isSelected ? ' selected' : ''}">` +
            '<div class="model-card-head">' +
              `<div><div class="model-name">${esc(model.name)}</div><div class="model-family">${esc(model.family)}</div></div>` +
              `<span class="pill-tag${model.recommended ? ' recommended' : ''}">${esc(model.badge)}</span>` +
            '</div>' +
            '<div class="model-specs">' +
              `<div class="spec-box"><div class="spec-label">Disk</div><div class="spec-val">${esc(model.disk)}</div></div>` +
              `<div class="spec-box"><div class="spec-label">RAM</div><div class="spec-val">${esc(model.ram)}</div></div>` +
              `<div class="spec-box"><div class="spec-label">CPU Speed</div><div class="spec-val">${esc(model.speed)}</div></div>` +
            '</div>' +
            `<p class="model-note">${esc(model.note)}</p>` +
            '<div class="model-card-foot">' +
              `<span class="field-hint">${settings.mode === 'live' ? 'Ready for Live API' : 'Connection pending'}</span>` +
              `<button class="${isSelected ? 'btn-secondary' : 'btn-primary'}" type="button" data-select-model="${esc(model.name)}">` +
                `${isSelected ? 'Active Model' : 'Use Model'}` +
              '</button>' +
            '</div>' +
          '</article>'
        );
      }).join('');
    }

    /** Updates active view panel visibility and tab highlights. */
    showView(view) {
      this.el.navTabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.view === view));
      this.el.viewWorkspace.classList.toggle('hidden', view !== 'workspace');
      this.el.viewModels.classList.toggle('hidden', view !== 'models');
      this.el.viewDocs.classList.toggle('hidden', view !== 'docs');
      this.closeMobileSidebar();
    }

    /** Syncs Send/Stop button visuals with input text and streaming state. */
    updateComposerButton(isGenerating) {
      const hasText = this.el.composerInput.value.trim().length > 0;
      this.el.sendBtn.classList.toggle('is-stop', isGenerating);
      this.el.sendBtn.disabled = isGenerating ? false : !hasText;
      this.el.sendIcon.classList.toggle('hidden', isGenerating);
      this.el.stopIcon.classList.toggle('hidden', !isGenerating);
      this.el.sendBtn.setAttribute('aria-label', isGenerating ? 'Stop generating' : 'Send message');
    }

    /** Auto-expands composer textarea up to max height. */
    autoResizeComposer() {
      this.el.composerInput.style.height = 'auto';
      this.el.composerInput.style.height = `${Math.min(this.el.composerInput.scrollHeight, 180)}px`;
    }

    /** Populates and reveals the settings slide-over drawer. */
    openSettingsDrawer(settings) {
      this.el.settingBaseUrl.value = settings.baseUrl;
      this.el.settingModel.value = settings.model;
      this.el.settingApiKey.value = settings.apiKey;
      this.el.settingTemp.value = String(settings.temperature);
      this.el.tempValue.textContent = settings.temperature.toFixed(1);
      this.el.settingSystem.value = settings.systemPrompt;
      this.syncModeButtons(settings.mode);
      this.el.settingsOverlay.classList.remove('hidden');
    }

    /** Hides the settings slide-over drawer. */
    closeSettingsDrawer() {
      this.el.settingsOverlay.classList.add('hidden');
    }

    /** Highlights the selected workspace mode button inside Settings. */
    syncModeButtons(mode) {
      this.el.modeOptions.forEach((opt) => {
        opt.classList.toggle('active', opt.dataset.mode === mode);
      });
    }

    /** Closes the mobile sidebar drawer and dims backdrop. */
    closeMobileSidebar() {
      this.el.sidebar.classList.remove('mobile-open');
      this.el.sidebarBackdrop.classList.remove('mobile-open');
    }

    /** Displays a transient bottom-right toast notification. */
    showToast(message) {
      this.el.toast.textContent = message;
      this.el.toast.classList.remove('hidden');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => {
        this.el.toast.classList.add('hidden');
      }, 2400);
    }
  }

  /* ------------------------------------------------------------------------
     9. ChimeraWorkspaceController
     Coordinates user interactions, streaming lifecycle, and all modules.
     ------------------------------------------------------------------------ */
  class ChimeraWorkspaceController {
    constructor() {
      this.modelProvider = new ChimeraModelRegistryProvider();
      this.settingsContainer = new ChimeraSettingsContainer();
      this.chatHandler = new ChimeraChatStorageHandler();
      this.elucidator = new ChimeraMarkdownElucidator();
      this.previewReckoner = new ChimeraPreviewResponseReckoner();
      this.gatewayAdapter = new ChimeraInferenceGatewayAdapter();
      this.view = new ChimeraWorkspaceView(this.elucidator, this.modelProvider);

      this.searchQuery = '';
      this.draftMode = this.settingsContainer.current.mode;
      this.isGenerating = false;
      this.activeDelayTimer = null;
      this.activeStreamTimer = null;
      this.activeAbortController = null;
    }

    /** Binds event listeners and performs the initial render. */
    start() {
      this._bindEvents();
      this._renderAll();
    }

    /** Refreshes status bar, history list, active messages, model grid, and send button. */
    _renderAll() {
      this.view.renderStatus(this.settingsContainer.current, this.settingsContainer.developer);
      this.view.renderHistory(this.chatHandler.search(this.searchQuery), this.chatHandler.activeChatId);
      this.view.renderMessages(this.chatHandler.getActiveChat(), this.settingsContainer.current.model);
      this.view.renderModelsGrid(this.settingsContainer.current);
      this.view.updateComposerButton(this.isGenerating);
    }

    /** Switches main panel view and refreshes Models grid when opened. */
    switchView(viewName) {
      this.view.showView(viewName);
      if (viewName === 'models') {
        this.view.renderModelsGrid(this.settingsContainer.current);
      }
    }

    /** Stops any active preview timer or live HTTP request and finalizes pending state. */
    stopGeneration() {
      if (this.activeDelayTimer) {
        clearTimeout(this.activeDelayTimer);
        this.activeDelayTimer = null;
      }
      if (this.activeStreamTimer) {
        clearInterval(this.activeStreamTimer);
        this.activeStreamTimer = null;
      }
      if (this.activeAbortController) {
        this.activeAbortController.abort();
        this.activeAbortController = null;
      }

      const activeChat = this.chatHandler.getActiveChat();
      const pendingMsg = activeChat?.messages.find((msg) => msg.pending);
      if (pendingMsg) {
        pendingMsg.pending = false;
        if (!pendingMsg.content) pendingMsg.content = '*Generation stopped.*';
        this.chatHandler.persist();
        this.view.renderMessages(activeChat, this.settingsContainer.current.model);
      }

      this.isGenerating = false;
      this.view.updateComposerButton(false);
    }

    /** Sends a prompt through either UI Preview Mode or the Live Ollama API adapter. */
    sendMessage(rawText, existingChat = null) {
      if (this.isGenerating) return;
      const text = rawText.trim();
      if (!text) return;

      this.switchView('workspace');
      const chat = existingChat || this.chatHandler.getActiveChat() || this.chatHandler.createChat(text);
      chat.updatedAt = Date.now();

      if (!existingChat) {
        chat.messages.push({ id: `u-${Date.now()}`, role: 'user', content: text });
      }

      const assistantMsg = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        role: 'assistant',
        model: this.settingsContainer.current.model,
        mode: this.settingsContainer.current.mode,
        content: '',
        pending: true,
        feedback: null,
      };
      chat.messages.push(assistantMsg);
      this.chatHandler.persist();

      this.view.el.composerInput.value = '';
      this.view.autoResizeComposer();
      this.isGenerating = true;
      this._renderAll();

      if (this.settingsContainer.current.mode === 'live') {
        this._runLiveRequest(chat, assistantMsg);
      } else {
        this._runPreviewStream(chat, assistantMsg, text);
      }
    }

    /** Streams a simulated markdown response word-by-word for smooth preview UX. */
    _runPreviewStream(chat, assistantMsg, prompt) {
      const fullText = this.previewReckoner.reckon(prompt, {
        developer: this.settingsContainer.developer,
        model: this.settingsContainer.current.model,
      });
      const words = fullText.split(/(\s+)/);
      let idx = 0;

      this.activeDelayTimer = setTimeout(() => {
        this.activeDelayTimer = null;
        if (!this.isGenerating) return;
        assistantMsg.pending = false;

        this.activeStreamTimer = setInterval(() => {
          assistantMsg.content += words.slice(idx, idx + 4).join('');
          idx += 4;
          this.view.renderMessages(chat, this.settingsContainer.current.model);

          if (idx >= words.length) {
            this.stopGeneration();
            this.chatHandler.persist();
            this.view.renderMessages(chat, this.settingsContainer.current.model);
          }
        }, 28);
      }, 320);
    }

    /** Calls the OpenAI-compatible local endpoint and displays errors clearly if unreachable. */
    async _runLiveRequest(chat, assistantMsg) {
      const controller = new AbortController();
      this.activeAbortController = controller;

      try {
        const reply = await this.gatewayAdapter.sendChatCompletion(
          this.settingsContainer.current,
          chat.messages,
          controller.signal
        );
        assistantMsg.pending = false;
        assistantMsg.content = reply;
      } catch (err) {
        assistantMsg.pending = false;
        if (err.name === 'AbortError') {
          assistantMsg.content = assistantMsg.content || '*Generation stopped.*';
        } else {
          const base = this.settingsContainer.current.baseUrl;
          assistantMsg.content =
            `Could not reach \`${base}\` yet (${err.message}).\n\n` +
            '- Make sure Ollama is running (`ollama serve`).\n' +
            '- Or switch back to **UI Preview Mode** in Settings while continuing UI work.';
        }
      } finally {
        this.stopGeneration();
        this.chatHandler.persist();
        this.view.renderMessages(chat, this.settingsContainer.current.model);
      }
    }

    /** Resets the view to the Chimera hero welcome screen for a fresh chat. */
    startNewChat() {
      this.stopGeneration();
      this.chatHandler.activeChatId = null;
      this.switchView('workspace');
      this._renderAll();
      this.view.el.composerInput.focus();
    }

    /** Copies text to the clipboard with user-friendly toast feedback. */
    async copyText(text, successLabel = 'Copied to clipboard') {
      try {
        await navigator.clipboard.writeText(text);
        this.view.showToast(successLabel);
      } catch {
        this.view.showToast('Copy failed — select text manually');
      }
    }

    /** Registers all DOM, form, delegation, and keyboard shortcut handlers. */
    _bindEvents() {
      const { el } = this.view;

      el.sidebarToggleBtn.addEventListener('click', () => {
        if (window.innerWidth <= 820) {
          el.sidebar.classList.toggle('mobile-open');
          el.sidebarBackdrop.classList.toggle('mobile-open');
        } else {
          el.sidebar.classList.toggle('collapsed');
        }
      });

      el.sidebarBackdrop.addEventListener('click', () => this.view.closeMobileSidebar());
      el.brandHomeBtn.addEventListener('click', () => this.startNewChat());
      el.topNewChatBtn.addEventListener('click', () => this.startNewChat());
      el.sidebarNewChatBtn.addEventListener('click', () => this.startNewChat());
      el.heroStartBtn.addEventListener('click', () => el.composerInput.focus());

      const openDrawer = () => {
        this.draftMode = this.settingsContainer.current.mode;
        this.view.openSettingsDrawer(this.settingsContainer.current);
      };
      el.heroConfigBtn.addEventListener('click', openDrawer);
      el.statusPillBtn.addEventListener('click', openDrawer);
      el.openSettingsBtn.addEventListener('click', openDrawer);
      el.composerModelChip.addEventListener('click', openDrawer);
      el.modelsOpenSettingsBtn.addEventListener('click', openDrawer);
      el.docsBackBtn.addEventListener('click', () => this.switchView('workspace'));

      el.navTabs.forEach((tab) => {
        tab.addEventListener('click', () => this.switchView(tab.dataset.view));
      });

      el.starterCards.forEach((card) => {
        card.addEventListener('click', () => this.sendMessage(card.dataset.prompt || ''));
      });

      el.profileBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          this.settingsContainer.setDeveloper(btn.dataset.dev);
          this.view.renderStatus(this.settingsContainer.current, this.settingsContainer.developer);
          this.view.showToast(`Switched profile to ${this.settingsContainer.developer}`);
        });
      });

      el.searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value;
        this.view.renderHistory(this.chatHandler.search(this.searchQuery), this.chatHandler.activeChatId);
      });

      el.historyList.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-delete-id]');
        if (delBtn) {
          e.stopPropagation();
          this.chatHandler.deleteChat(delBtn.dataset.deleteId);
          this._renderAll();
          this.view.showToast('Conversation removed');
          return;
        }
        const item = e.target.closest('[data-chat-id]');
        if (item) {
          this.stopGeneration();
          this.chatHandler.activeChatId = item.dataset.chatId;
          this.switchView('workspace');
          this._renderAll();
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
        this.view.autoResizeComposer();
        this.view.updateComposerButton(this.isGenerating);
      });

      el.composerInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          if (!this.isGenerating && el.composerInput.value.trim()) {
            this.sendMessage(el.composerInput.value);
          }
        }
      });

      el.composerForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (this.isGenerating) {
          this.stopGeneration();
          return;
        }
        this.sendMessage(el.composerInput.value);
      });

      el.messagesWrap.addEventListener('click', (e) => {
        const copyCodeBtn = e.target.closest('[data-copy-code]');
        if (copyCodeBtn) {
          const code = copyCodeBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
          this.copyText(code, 'Code copied');
          return;
        }

        const actionBtn = e.target.closest('[data-action]');
        if (!actionBtn) return;

        const chat = this.chatHandler.getActiveChat();
        const msgId = actionBtn.dataset.msgId;
        const msg = chat?.messages.find((item) => item.id === msgId);
        if (!msg) return;

        const action = actionBtn.dataset.action;
        if (action === 'copy') {
          this.copyText(msg.content, 'Response copied');
        } else if (action === 'up' || action === 'down') {
          msg.feedback = msg.feedback === action ? null : action;
          this.chatHandler.persist();
          this.view.renderMessages(chat, this.settingsContainer.current.model);
        } else if (action === 'regenerate') {
          const idx = chat.messages.findIndex((item) => item.id === msgId);
          const prevUser = [...chat.messages.slice(0, idx)].reverse().find((item) => item.role === 'user');
          if (prevUser) {
            chat.messages.splice(idx, 1);
            this.sendMessage(prevUser.content, chat);
          }
        }
      });

      el.modelsGrid.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-select-model]');
        if (!btn) return;
        this.settingsContainer.update({ model: btn.dataset.selectModel });
        this._renderAll();
        this.view.showToast(`Active model set to ${this.settingsContainer.current.model}`);
      });

      document.addEventListener('click', (e) => {
        const copyBtn = e.target.closest('[data-copy]');
        if (copyBtn) this.copyText(copyBtn.dataset.copy, 'Copied');
      });

      el.closeSettingsBtn.addEventListener('click', () => this.view.closeSettingsDrawer());
      el.settingsOverlay.addEventListener('click', (e) => {
        if (e.target === el.settingsOverlay) this.view.closeSettingsDrawer();
      });

      el.modeOptions.forEach((opt) => {
        opt.addEventListener('click', () => {
          this.draftMode = opt.dataset.mode;
          this.view.syncModeButtons(this.draftMode);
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

      el.saveSettingsBtn.addEventListener('click', () => {
        const result = this.settingsContainer.update({
          mode: this.draftMode,
          baseUrl: el.settingBaseUrl.value,
          model: el.settingModel.value,
          apiKey: el.settingApiKey.value,
          temperature: el.settingTemp.value,
          systemPrompt: el.settingSystem.value,
        });
        if (!result.ok) {
          this.view.showToast(result.error);
          return;
        }
        this._renderAll();
        this.view.closeSettingsDrawer();
        this.view.showToast(
          this.settingsContainer.current.mode === 'live'
            ? 'Saved · Live Ollama API mode active'
            : 'Saved · UI Preview Mode active'
        );
      });

      el.resetSettingsBtn.addEventListener('click', () => {
        this.settingsContainer.reset();
        this.draftMode = this.settingsContainer.current.mode;
        this.view.openSettingsDrawer(this.settingsContainer.current);
        this._renderAll();
        this.view.showToast('Settings reset to defaults');
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !el.settingsOverlay.classList.contains('hidden')) {
          this.view.closeSettingsDrawer();
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          el.searchInput.focus();
        }
      });
    }
  }

  // Boot the Chimera Local AI Workspace controller once the script executes.
  const controller = new ChimeraWorkspaceController();
  controller.start();
})();
