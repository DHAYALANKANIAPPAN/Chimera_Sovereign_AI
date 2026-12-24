/* ==========================================================================
   File:    ui/chimera_workspace_controller.js
   Project: Chimera Sovereign AI
   Purpose: Client controller wired live to backend/chimera_sovereign_service.py
            (/api/*) across all 7 Sovereign AI modules:
              1. Dashboard         (live Sovereignty Score, traffic chart, alerts)
              2. AI Workspace      (Claude-style serif chat, + file attach, inline model, voice input)
              3. Model Gateway     (Claude-style serif chat + 5-step Request Trace)
              4. Models            (real Ollama inventory, models.txt status & measured latency)
              5. Dependencies      (CRUD, layer filter, exit plans, cutoff jump)
              6. Policies          (live rules, Enforce/Monitor toggle, audit log)
              7. Continuity Tests  (digital-twin simulations & gap detection)

   Noun-based classes following Chimera coding standards:
     - ChimeraMarkdownElucidator       (XSS-safe markdown rendering)
     - ChimeraSettingsContainer        (localStorage gateway preferences)
     - ChimeraFileAttachmentContainer  (client-side text/code file attachments for AI Workspace)
     - ChimeraVoiceInputHandler        (browser SpeechRecognition microphone input for AI Workspace)
     - ChimeraApiClientAdapter         (REST client for /api/*)
     - ChimeraWorkspaceView            (DOM rendering for all 7 views)
     - ChimeraWorkspaceController      (event & workflow coordinator)
     - ChimeraSnowEffectHandler        (falling snow + interactive settled bottom snowbank)
   ========================================================================== */

(() => {
  'use strict';

  const LOGO_SRC = 'assets/chimera_brand_mark.svg';
  const SETTINGS_KEY = 'chimera_sovereign_settings_v2';
  const DEFAULT_SETTINGS = Object.freeze({
    temperature: 0.4,
    systemPrompt: 'You are a concise, helpful Sovereign AI assistant. Answer clearly in a few sentences unless asked for detail.',
  });

  const VIEW_META = Object.freeze({
    dashboard: { title: 'Dashboard', sub: 'Real host telemetry, Ollama inventory, and SQLite audit state', cta: '+ Add Dependency' },
    workspace: { title: 'AI Workspace', sub: 'Calm local chat with file insert, inline model switcher, and voice input', cta: '+ Register Model' },
    gateway: { title: 'Model Gateway', sub: 'Local Ollama Playground with live 5-step policy trace', cta: '+ Register Model' },
    models: { title: 'Models', sub: 'Live Ollama inventory, models.txt status, and measured SQLite latency', cta: '+ Register Model' },
    dependencies: { title: 'Dependencies', sub: 'Stack inventory, external reach, and verified exit plans', cta: '+ Add Dependency' },
    policies: { title: 'Policies', sub: 'Active data rules enforced live in Model Gateway & audit log', cta: 'Export Audit CSV' },
    continuity: { title: 'Continuity Tests', sub: 'Digital-twin disruption simulations against live dependencies', cta: '+ New Scenario' },
  });

  /* ------------------------------------------------------------------------
     1. ChimeraMarkdownElucidator
     Escapes untrusted text before rendering minimal markdown safely.
     ------------------------------------------------------------------------ */
  class ChimeraMarkdownElucidator {
    esc(text) {
      return String(text ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
    }

    _inline(raw) {
      let s = this.esc(raw);
      s = s.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');
      return s;
    }

    render(markdown) {
      const normalized = String(markdown || '').replaceAll('\r\n', '\n');
      const parts = normalized.split(/```/);
      const out = [];

      for (let i = 0; i < parts.length; i += 1) {
        if (i % 2 === 1) {
          const nl = parts[i].indexOf('\n');
          const lang = nl >= 0 ? parts[i].slice(0, nl).trim() : 'text';
          const code = nl >= 0 ? parts[i].slice(nl + 1) : parts[i];
          out.push(
            '<div class="code-block">' +
              `<div class="code-head"><span>${this.esc(lang || 'text')}</span>` +
              '<button class="btn-ghost btn-sm" style="color:#e5e7eb;" data-copy-code="1" type="button">Copy</button></div>' +
              `<pre><code>${this.esc(code.replace(/\n$/, ''))}</code></pre>` +
            '</div>'
          );
          continue;
        }

        let inList = false;
        const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };
        for (const line of parts[i].split('\n')) {
          const t = line.trim();
          if (!t) { closeList(); continue; }
          if (t.startsWith('- ') || t.startsWith('* ')) {
            if (!inList) { out.push('<ul>'); inList = true; }
            out.push(`<li>${this._inline(t.slice(2))}</li>`);
          } else {
            closeList();
            out.push(`<p>${this._inline(t)}</p>`);
          }
        }
        closeList();
      }
      return out.join('');
    }
  }

  /* ------------------------------------------------------------------------
     2. ChimeraSettingsContainer
     Stores gateway generation settings in browser localStorage.
     ------------------------------------------------------------------------ */
  class ChimeraSettingsContainer {
    constructor() {
      this.current = this._load();
    }

    _load() {
      try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (!raw) return { ...DEFAULT_SETTINGS };
        const parsed = JSON.parse(raw);
        const temp = Number(parsed.temperature);
        return {
          temperature: Number.isFinite(temp) ? Math.min(1.5, Math.max(0, temp)) : DEFAULT_SETTINGS.temperature,
          systemPrompt: String(parsed.systemPrompt || DEFAULT_SETTINGS.systemPrompt).trim(),
        };
      } catch {
        return { ...DEFAULT_SETTINGS };
      }
    }

    save(next) {
      const temp = Number(next.temperature);
      this.current = {
        temperature: Number.isFinite(temp) ? Math.min(1.5, Math.max(0, temp)) : DEFAULT_SETTINGS.temperature,
        systemPrompt: String(next.systemPrompt || DEFAULT_SETTINGS.systemPrompt).trim(),
      };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.current));
      } catch {
        // Ignore privacy-mode storage errors.
      }
    }
  }

  /* ------------------------------------------------------------------------
     2b. ChimeraFileAttachmentContainer
     Reads plain-text and code files client-side (no binary upload/OCR yet)
     so AI Workspace prompts can include file context cleanly and honestly.
     ------------------------------------------------------------------------ */
  class ChimeraFileAttachmentContainer {
    constructor(maxBytes = 200 * 1024, maxFiles = 5) {
      this.maxBytes = maxBytes;
      this.maxFiles = maxFiles;
      this.items = [];
      this._textExt = /\.(txt|md|markdown|json|csv|tsv|log|py|js|mjs|ts|tsx|jsx|html|css|xml|yaml|yml|toml|ini|sh|sql|env|conf|cfg)$/i;
    }

    async addFiles(fileList) {
      const added = [];
      const skipped = [];
      for (const file of Array.from(fileList || [])) {
        if (this.items.length >= this.maxFiles) {
          skipped.push(`${file.name} (max ${this.maxFiles} files)`);
          continue;
        }
        const looksText = (file.type && file.type.startsWith('text/')) || this._textExt.test(file.name);
        if (!looksText) {
          skipped.push(`${file.name} (text/code files only — no PDF/image parser yet)`);
          continue;
        }
        if (file.size > this.maxBytes) {
          skipped.push(`${file.name} (larger than 200 KB)`);
          continue;
        }
        const content = await file.text();
        const entry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: file.name, size: file.size, content };
        this.items.push(entry);
        added.push(entry);
      }
      return { added, skipped };
    }

    remove(id) {
      this.items = this.items.filter((f) => f.id !== id);
    }

    clear() {
      this.items = [];
    }

    formatForPrompt(userText) {
      if (!this.items.length) return userText;
      const blocks = this.items.map((f) => `--- Attached file: ${f.name} ---\n${f.content}\n--- End file ---`);
      return `${blocks.join('\n\n')}\n\n${userText || 'Please review the attached file(s).'}`;
    }

    formatDisplayLabel(userText) {
      const names = this.items.map((f) => f.name).join(', ');
      return names ? `[Attached: ${names}]\n${userText || 'Please review the attached file(s).'}` : userText;
    }
  }

  /* ------------------------------------------------------------------------
     2c. ChimeraVoiceInputHandler
     Wraps the browser Web Speech API (SpeechRecognition / webkitSpeechRecognition)
     for live microphone dictation into the AI Workspace composer.
     ------------------------------------------------------------------------ */
  class ChimeraVoiceInputHandler {
    constructor(buttonEl, onTranscript, onStatus) {
      this.buttonEl = buttonEl;
      this.onTranscript = onTranscript;
      this.onStatus = onStatus;
      this.SpeechCtor = window.SpeechRecognition || window.webkitSpeechRecognition || null;
      this.recognition = null;
      this.isListening = false;
    }

    get supported() {
      return Boolean(this.SpeechCtor);
    }

    toggle() {
      if (!this.supported) {
        this.onStatus('Voice input is not supported in this browser (try Chrome/Chromium).');
        return;
      }
      if (this.isListening) {
        this.stop();
      } else {
        this.start();
      }
    }

    start() {
      if (!this.SpeechCtor || this.isListening) return;
      const rec = new this.SpeechCtor();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        this.isListening = true;
        this._syncButton();
        this.onStatus('Listening… speak now');
      };
      rec.onresult = (event) => {
        const transcript = Array.from(event.results || [])
          .map((r) => r[0]?.transcript || '')
          .join(' ')
          .trim();
        if (transcript) this.onTranscript(transcript);
      };
      rec.onerror = (event) => {
        this.onStatus(`Voice error: ${event.error || 'mic unavailable'}`);
      };
      rec.onend = () => {
        this.isListening = false;
        this.recognition = null;
        this._syncButton();
      };

      this.recognition = rec;
      try {
        rec.start();
      } catch {
        this.isListening = false;
        this.recognition = null;
        this._syncButton();
        this.onStatus('Could not start microphone.');
      }
    }

    stop() {
      try { this.recognition?.stop(); } catch {}
      this.isListening = false;
      this.recognition = null;
      this._syncButton();
    }

    _syncButton() {
      if (!this.buttonEl) return;
      this.buttonEl.classList.toggle('recording', this.isListening);
      this.buttonEl.setAttribute('aria-pressed', String(this.isListening));
      this.buttonEl.title = this.isListening ? 'Stop voice input' : 'Start voice input';
    }
  }

  /* ------------------------------------------------------------------------
     3. ChimeraApiClientAdapter
     Typed helper calling the local Chimera Sovereign AI Python backend.
     ------------------------------------------------------------------------ */
  class ChimeraApiClientAdapter {
    async request(path, options = {}) {
      const resp = await fetch(path, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers || {}),
        },
      });
      const text = await resp.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: text || `HTTP ${resp.status}` };
      }
      if (!resp.ok) {
        const err = new Error(data.error || `HTTP ${resp.status}`);
        err.status = resp.status;
        err.payload = data;
        throw err;
      }
      return data;
    }

    getHealth() { return this.request('/api/health'); }
    getDashboard() { return this.request('/api/dashboard'); }
    ackAlert(key) { return this.request(`/api/alerts/${encodeURIComponent(key)}/ack`, { method: 'POST', body: '{}' }); }
    getModels() { return this.request('/api/models'); }
    loadModelInRam(model) { return this.request('/api/models/load', { method: 'POST', body: JSON.stringify({ model }) }); }
    registerModel(payload) { return this.request('/api/models', { method: 'POST', body: JSON.stringify(payload) }); }
    chatGateway(payload) { return this.request('/api/gateway/chat', { method: 'POST', body: JSON.stringify(payload) }); }
    getDependencies(layer = 'All') { return this.request(`/api/dependencies?layer=${encodeURIComponent(layer)}`); }
    addDependency(payload) { return this.request('/api/dependencies', { method: 'POST', body: JSON.stringify(payload) }); }
    markExitPlan(id, note) { return this.request(`/api/dependencies/${id}/exit-plan`, { method: 'POST', body: JSON.stringify({ note }) }); }
    deleteDependency(id) { return this.request(`/api/dependencies/${id}`, { method: 'DELETE' }); }
    getPolicies() { return this.request('/api/policies'); }
    addPolicy(condition_type, action_rule) { return this.request('/api/policies', { method: 'POST', body: JSON.stringify({ condition_type, action_rule }) }); }
    togglePolicy(id) { return this.request(`/api/policies/${id}/toggle`, { method: 'POST', body: '{}' }); }
    deletePolicy(id) { return this.request(`/api/policies/${id}`, { method: 'DELETE' }); }
    getAudit() { return this.request('/api/audit'); }
    getContinuity() { return this.request('/api/continuity'); }
    addScenario(name, description) { return this.request('/api/continuity/scenarios', { method: 'POST', body: JSON.stringify({ name, description }) }); }
    runContinuity(scenario_id) { return this.request('/api/continuity/run', { method: 'POST', body: JSON.stringify({ scenario_id }) }); }
  }

  /* ------------------------------------------------------------------------
     3b. ChimeraChatHistoryContainer
     Persists AI Workspace conversations in localStorage so the inner history
     rail survives refreshes with real clickable sessions.
     ------------------------------------------------------------------------ */
  class ChimeraChatHistoryContainer {
    constructor(storageKey = 'chimera_ws_history_v1', maxSessions = 30) {
      this.storageKey = storageKey;
      this.maxSessions = maxSessions;
      this.sessions = this._load();
    }

    _load() {
      try {
        const raw = localStorage.getItem(this.storageKey);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }

    _save() {
      try {
        localStorage.setItem(this.storageKey, JSON.stringify(this.sessions.slice(0, this.maxSessions)));
      } catch {}
    }

    upsert(sessionId, messages, mode) {
      const cleanMsgs = messages.filter((m) => !m.pending);
      if (!cleanMsgs.length) return sessionId;
      const firstUser = cleanMsgs.find((m) => m.role === 'user');
      const rawTitle = (firstUser?.display || firstUser?.content || 'New conversation').split('\n')[0].trim();
      const title = rawTitle.slice(0, 42) || 'New conversation';

      const id = sessionId || `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const record = { id, title, mode: mode || 'chat', updatedAt: new Date().toISOString(), messages: cleanMsgs };
      this.sessions = [record, ...this.sessions.filter((s) => s.id !== id)].slice(0, this.maxSessions);
      this._save();
      return id;
    }

    get(id) {
      return this.sessions.find((s) => s.id === id) || null;
    }

    remove(id) {
      this.sessions = this.sessions.filter((s) => s.id !== id);
      this._save();
    }
  }

  /* ------------------------------------------------------------------------
     4. ChimeraWorkspaceView
     Owns DOM references and pure rendering methods for all 5 views.
     ------------------------------------------------------------------------ */
  class ChimeraWorkspaceView {
    constructor(elucidator) {
      this.elucidator = elucidator;
      this.toastTimer = null;
      this.el = {
        sidebar: document.getElementById('sidebar'),
        sidebarCloseBtn: document.getElementById('sidebarCloseBtn'),
        mobileBackdrop: document.getElementById('mobileBackdrop'),
        mobileMenuBtn: document.getElementById('mobileMenuBtn'),
        navItems: document.querySelectorAll('.nav-item'),
        topbarTitle: document.getElementById('topbarTitle'),
        topbarSub: document.getElementById('topbarSub'),
        topbarActionBtn: document.getElementById('topbarActionBtn'),
        globalSearch: document.getElementById('globalSearch'),
        refreshBtn: document.getElementById('refreshBtn'),
        contentArea: document.getElementById('contentArea'),
        openSettingsBtn: document.getElementById('openSettingsBtn'),
        snowToggleBtn: document.getElementById('snowToggleBtn'),
        snowCanvas: document.getElementById('snowCanvas'),

        views: {
          dashboard: document.getElementById('view-dashboard'),
          workspace: document.getElementById('view-workspace'),
          gateway: document.getElementById('view-gateway'),
          models: document.getElementById('view-models'),
          dependencies: document.getElementById('view-dependencies'),
          policies: document.getElementById('view-policies'),
          continuity: document.getElementById('view-continuity'),
        },

        // Dashboard
        kpiScore: document.getElementById('kpiScore'),
        kpiScoreTotal: document.getElementById('kpiScoreTotal'),
        kpiScoreNote: document.getElementById('kpiScoreNote'),
        kpiRequests: document.getElementById('kpiRequests'),
        kpiBlockedNote: document.getElementById('kpiBlockedNote'),
        kpiSovereignPct: document.getElementById('kpiSovereignPct'),
        kpiSovereignBar: document.getElementById('kpiSovereignBar'),
        kpiExitReady: document.getElementById('kpiExitReady'),
        kpiExitTotal: document.getElementById('kpiExitTotal'),
        kpiExitGap: document.getElementById('kpiExitGap'),
        trafficChart: document.getElementById('trafficChart'),
        openAlertCount: document.getElementById('openAlertCount'),
        alertsList: document.getElementById('alertsList'),
        hostTelemetryBody: document.getElementById('hostTelemetryBody'),
        criticalServicesBody: document.getElementById('criticalServicesBody'),

        // AI Workspace (History rail + Claude-style calm chat + attach + inline model + voice)
        wsHistoryList: document.getElementById('wsHistoryList'),
        wsMain: document.getElementById('wsMain'),
        wsClearBtn: document.getElementById('wsClearBtn'),
        wsChatThread: document.getElementById('wsChatThread'),
        wsComposerForm: document.getElementById('wsComposerForm'),
        wsFileChips: document.getElementById('wsFileChips'),
        wsInput: document.getElementById('wsInput'),
        wsFileInput: document.getElementById('wsFileInput'),
        wsAttachBtn: document.getElementById('wsAttachBtn'),
        wsModelSelect: document.getElementById('wsModelSelect'),
        wsVoiceBtn: document.getElementById('wsVoiceBtn'),
        wsSendBtn: document.getElementById('wsSendBtn'),

        // Gateway (Governed Prompt Playground + Live 5-Step Request Trace)
        gwPresetGrid: document.getElementById('gwPresetGrid'),
        gwRouterSwitch: document.getElementById('gwRouterSwitch'),
        gatewayModelSelect: document.getElementById('gatewayModelSelect'),
        gatewayActiveSubtitle: document.getElementById('gatewayActiveSubtitle'),
        clearChatBtn: document.getElementById('clearChatBtn'),
        chatThread: document.getElementById('chatThread'),
        gatewayForm: document.getElementById('gatewayForm'),
        gatewayInput: document.getElementById('gatewayInput'),
        gatewaySendBtn: document.getElementById('gatewaySendBtn'),
        gwMetricLatency: document.getElementById('gwMetricLatency'),
        gwMetricTokens: document.getElementById('gwMetricTokens'),
        gwMetricModel: document.getElementById('gwMetricModel'),
        gwMetricCost: document.getElementById('gwMetricCost'),
        traceStatusPill: document.getElementById('traceStatusPill'),
        tracePanelBody: document.getElementById('tracePanelBody'),

        // Models Inventory (Image-1 layout: 2-col cards + Auto-Router Rules)
        modelsRefreshRamBtn: document.getElementById('modelsRefreshRamBtn'),
        modelsGridBody: document.getElementById('modelsGridBody'),
        autoRouterTableBody: document.getElementById('autoRouterTableBody'),

        // Dependencies
        depLayerFilters: document.getElementById('depLayerFilters'),
        depGitSyncPill: document.getElementById('depGitSyncPill'),
        depsTableBody: document.getElementById('depsTableBody'),
        depDetailCard: document.getElementById('depDetailCard'),

        // Policies
        policySubtabs: document.getElementById('policySubtabs'),
        policyRulesPanel: document.getElementById('policyRulesPanel'),
        policyAuditPanel: document.getElementById('policyAuditPanel'),
        policiesTableBody: document.getElementById('policiesTableBody'),
        addPolicyForm: document.getElementById('addPolicyForm'),
        policyCondition: document.getElementById('policyCondition'),
        policyAction: document.getElementById('policyAction'),
        complianceChecks: document.getElementById('complianceChecks'),
        auditTableBody: document.getElementById('auditTableBody'),

        // Continuity
        scenarioList: document.getElementById('scenarioList'),
        activeScenarioTitle: document.getElementById('activeScenarioTitle'),
        activeScenarioDesc: document.getElementById('activeScenarioDesc'),
        runScenarioBtn: document.getElementById('runScenarioBtn'),
        simRunningPct: document.getElementById('simRunningPct'),
        simRecovery: document.getElementById('simRecovery'),
        simExposure: document.getElementById('simExposure'),
        simRunLogBody: document.getElementById('simRunLogBody'),
        simGapsList: document.getElementById('simGapsList'),
        simHistoryBody: document.getElementById('simHistoryBody'),

        // Modals
        depModal: document.getElementById('depModal'),
        depForm: document.getElementById('depForm'),
        modelModal: document.getElementById('modelModal'),
        modelForm: document.getElementById('modelForm'),
        scenarioModal: document.getElementById('scenarioModal'),
        scenarioForm: document.getElementById('scenarioForm'),
        settingsModal: document.getElementById('settingsModal'),
        settingsForm: document.getElementById('settingsForm'),
        settingTemp: document.getElementById('settingTemp'),
        settingSystemPrompt: document.getElementById('settingSystemPrompt'),
        toast: document.getElementById('toast'),
      };
    }

    showView(viewName) {
      const meta = VIEW_META[viewName] || VIEW_META.dashboard;
      this.el.navItems.forEach((btn) => btn.classList.toggle('active', btn.dataset.nav === viewName));
      Object.entries(this.el.views).forEach(([key, sec]) => sec.classList.toggle('hidden', key !== viewName));
      this.el.topbarTitle.textContent = meta.title;
      this.el.topbarSub.textContent = meta.sub;
      this.el.topbarActionBtn.textContent = meta.cta;
      const placeholders = {
        models: 'Filter models…',
        dependencies: 'Filter dependencies…',
        policies: 'Filter rules…',
      };
      const showSearch = Boolean(placeholders[viewName]);
      this.el.globalSearch.classList.toggle('hidden', !showSearch);
      if (showSearch) this.el.globalSearch.placeholder = placeholders[viewName];
      this.el.contentArea.classList.toggle('gateway-mode', viewName === 'workspace');
      this.el.sidebar.classList.remove('open');
      this.el.mobileBackdrop.classList.remove('open');
    }

    renderHealth() {
      // Bottom sidebar Ollama status card removed for a cleaner rail.
    }

    renderDashboard(data) {
      const esc = (v) => this.elucidator.esc(v);
      this.el.kpiScore.textContent = data.installed_count;
      this.el.kpiScoreTotal.textContent = `/ ${data.models_txt_count}`;
      const missingCount = (data.missing_models || []).length;
      this.el.kpiScoreNote.textContent = missingCount > 0
        ? `${missingCount} missing from models.txt`
        : data.models_txt_count > 0 ? 'All models.txt entries installed' : 'No entries in models.txt';
      this.el.kpiScoreNote.className = `kpi-note ${missingCount > 0 ? 'warn' : 'good'}`;

      this.el.kpiRequests.textContent = data.total_requests;
      this.el.kpiBlockedNote.textContent = `${data.blocked_requests} blocked · ${data.enforced_policies}/${data.total_policies} rules enforced`;

      if (data.sovereign_pct === null || data.sovereign_pct === undefined) {
        this.el.kpiSovereignPct.textContent = '—';
        this.el.kpiSovereignBar.style.width = '0%';
      } else {
        this.el.kpiSovereignPct.textContent = `${data.sovereign_pct}%`;
        this.el.kpiSovereignBar.style.width = `${data.sovereign_pct}%`;
      }

      this.el.kpiExitReady.textContent = data.exit_ready_count;
      this.el.kpiExitTotal.textContent = `/ ${data.total_dependencies}`;
      if (data.total_dependencies === 0) {
        this.el.kpiExitGap.textContent = 'No dependencies added yet';
        this.el.kpiExitGap.className = 'kpi-note';
      } else {
        const gap = data.total_dependencies - data.exit_ready_count;
        this.el.kpiExitGap.textContent = gap > 0 ? `${gap} missing exit plan` : 'All dependencies exit-ready';
        this.el.kpiExitGap.className = `kpi-note ${gap > 0 ? 'warn' : 'good'}`;
      }

      // Traffic chart (strictly real logged requests)
      const buckets = data.traffic_buckets || [];
      if (!buckets.length) {
        this.el.trafficChart.innerHTML = '<div style="grid-column:1 / -1;text-align:center;color:var(--ink-3);align-self:center;font-size:13px;">No requests logged yet. Send a message in Model Gateway to record real traffic.</div>';
      } else {
        const maxVal = Math.max(1, ...buckets.map((b) => b.sovereign + b.external));
        this.el.trafficChart.innerHTML = buckets.map((b) => {
          const total = b.sovereign + b.external;
          const sovH = b.sovereign ? Math.max(6, Math.round((b.sovereign / maxVal) * 130)) : 0;
          const extH = b.external ? Math.max(6, Math.round((b.external / maxVal) * 130)) : 0;
          return (
            '<div class="bar-col">' +
              `<div class="bar-count">${total}</div>` +
              '<div class="bar-stack">' +
                `<div class="bar-seg-ext" style="height:${extH}px;" title="External/Blocked: ${b.external}"></div>` +
                `<div class="bar-seg-sov" style="height:${sovH}px;" title="Sovereign: ${b.sovereign}"></div>` +
              '</div>' +
              `<div class="bar-label">${esc(b.label)}</div>` +
            '</div>'
          );
        }).join('');
      }

      // Live real condition-based alerts
      this.el.openAlertCount.textContent = `${data.open_alerts} open`;
      this.el.alertsList.innerHTML = (data.alerts || []).map((a) => {
        const sevClass = a.severity === 'High' ? 'danger' : a.severity === 'Medium' ? 'warn' : '';
        return (
          `<div class="alert-item${a.acknowledged ? ' acked' : ''}">` +
            '<div>' +
              `<div class="alert-title">${esc(a.title)}</div>` +
              `<div class="alert-meta">${esc(a.category)} · ${esc(a.detail)} · <span class="pill ${sevClass}" style="padding:1px 7px;font-size:10px;">${esc(a.severity)}</span></div>` +
            '</div>' +
            (a.acknowledged
              ? '<span class="pill sov">Acked</span>'
              : `<button class="btn-secondary btn-sm" data-ack-alert="${esc(a.key)}" type="button">Acknowledge</button>`) +
          '</div>'
        );
      }).join('') || '<div class="pill sov">No active alerts detected</div>';

      // Compact Host Hardware Snapshot tiles on Dashboard
      const t = data.telemetry || {};
      this.el.hostTelemetryBody.innerHTML = [
        ['CPU', `${(t.cpu_model || 'Unknown').replace('Intel(R) Core(TM) ', '').replace(' CPU', '')} (${t.cpu_threads || 0}T)`],
        ['RAM Free / Total', `${t.ram_available_gb ?? 0} GB / ${t.ram_total_gb ?? 0} GB`],
        ['Disk Free / Total', `${t.disk_free_gb ?? 0} GB / ${t.disk_total_gb ?? 0} GB`],
        ['Ollama Endpoint', (data.ollama_host || 'http://127.0.0.1:11434').replace('http://', '')],
      ].map(([k, v]) => `<div class="hw-tile"><div class="hw-tile-label">${esc(k)}</div><div class="hw-tile-val">${esc(v)}</div></div>`).join('');

      // Git sync pill placed cleanly inside Dependencies toolbar
      const hookOk = t.git_hooks_path === '.githooks';
      this.el.depGitSyncPill.className = `pill ${hookOk ? 'sov' : 'warn'}`;
      this.el.depGitSyncPill.textContent = `Git: ${t.git_branch || 'unknown'} · ${hookOk ? 'hook active' : 'hook off'}`;

      // Measured model activity mini-rows inside Model Gateway right panel
      const activity = data.model_activity || [];
      this.el.criticalServicesBody.innerHTML = activity.length
        ? activity.map((m) => (
            '<div class="gw-mini-row">' +
              `<code style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(m.model_name)}</code>` +
              `<span style="font-size:11px;color:var(--ink-2);white-space:nowrap;">${m.requests} req · ${m.avg_latency_ms !== null ? `${m.avg_latency_ms} ms` : '—'}</span>` +
            '</div>'
          )).join('')
        : 'No requests logged yet.';
    }

    _dedupeModels(models) {
      const installedBases = new Set(
        models
          .filter((m) => m.installed && m.name.endsWith(':latest'))
          .map((m) => m.name.slice(0, -7))
      );
      return models.filter((m) => !(!m.installed && installedBases.has(m.name)));
    }

    renderModels(models, activeModelName, query) {
      const esc = (v) => this.elucidator.esc(v);
      const cleanModels = this._dedupeModels(models);
      const q = (query || '').trim().toLowerCase();
      const filtered = cleanModels.filter((m) => !q || m.name.toLowerCase().includes(q) || m.location.toLowerCase().includes(q));
      const list = filtered.length ? filtered : cleanModels;

      const autoOptGw = `<option value="auto"${activeModelName === 'auto' ? ' selected' : ''}>Auto (Smart Router)</option>`;
      this.el.gatewayModelSelect.innerHTML = autoOptGw + list.map((m) => {
        const meta = m.installed ? `${m.size_gb || 0} GB · ${m.loaded ? 'Loaded' : 'Installed'}` : 'Not pulled';
        const sel = m.name === activeModelName ? ' selected' : '';
        return `<option value="${esc(m.name)}"${sel}>${esc(m.name)} (${esc(meta)})</option>`;
      }).join('');

      // Inline composer model selector inside AI Workspace (Claude-style compact label).
      const autoOptWs = `<option value="auto"${activeModelName === 'auto' ? ' selected' : ''}>Auto · Smart</option>`;
      this.el.wsModelSelect.innerHTML = autoOptWs + cleanModels.map((m) => {
        const sel = m.name === activeModelName ? ' selected' : '';
        return `<option value="${esc(m.name)}"${sel}>${esc(m.name)}</option>`;
      }).join('');

      if (activeModelName === 'auto') {
        this.el.gatewayActiveSubtitle.className = 'pill sov';
        this.el.gatewayActiveSubtitle.textContent = 'Auto Router';
        return;
      }

      const active = cleanModels.find((m) => m.name === activeModelName);
      if (active) {
        this.el.gatewayActiveSubtitle.className = `pill ${active.installed ? 'sov' : 'warn'}`;
        this.el.gatewayActiveSubtitle.textContent = active.installed
          ? `${active.loaded ? 'Loaded' : 'Local'} · ${active.parameter_size || 'Q4'}`
          : 'Not pulled yet';
      } else {
        this.el.gatewayActiveSubtitle.className = 'pill';
        this.el.gatewayActiveSubtitle.textContent = 'Select model';
      }
    }

    renderModelsInventory(modelsPayload, activity, query, loadingModelName) {
      const esc = (v) => this.elucidator.esc(v);
      const allModels = this._dedupeModels(modelsPayload.models || []);
      const q = (query || '').trim().toLowerCase();
      const filtered = allModels.filter(
        (m) => !q || m.name.toLowerCase().includes(q) || (m.role_label || '').toLowerCase().includes(q) || (m.why_load || '').toLowerCase().includes(q)
      );

      this.el.modelsGridBody.innerHTML = filtered.map((m) => {
        const isLoaded = Boolean(m.loaded);
        const isEmbed = Boolean(m.is_embedding || /embed/i.test(m.name));
        const isLoading = loadingModelName === m.name;
        const tone = m.role_tone || 'sov';

        let actionHtml = '';
        if (!m.installed) {
          actionHtml = '<button class="btn-secondary btn-sm" type="button" disabled>Not pulled</button>';
        } else if (isEmbed) {
          actionHtml = '<button class="btn-secondary btn-sm" type="button" disabled>Not for chat</button>';
        } else if (isLoaded) {
          actionHtml = '<button class="btn-secondary btn-sm" type="button" disabled style="color:var(--sov);border-color:var(--sov-border);background:var(--sov-soft);">Loaded</button>';
        } else {
          actionHtml = `<button class="btn-primary btn-sm" data-load-model="${esc(m.name)}" type="button"${isLoading ? ' disabled' : ''}>${isLoading ? 'Loading…' : 'Load in RAM'}</button>`;
        }

        return (
          `<article class="model-card-ref${isLoaded ? ' loaded' : ''}">` +
            '<div class="model-card-top">' +
              `<div class="model-card-name">${esc(m.name)}</div>` +
              `<span class="pill ${isLoaded ? 'sov' : ''}">${isLoaded ? 'Loaded' : 'Idle'}</span>` +
            '</div>' +
            '<div class="model-card-subline">' +
              `<span class="role-pill ${esc(tone)}">${esc(m.role_label || 'Local')}</span>` +
              `<span>${m.installed ? `${esc(m.size_gb)} GB on disk` : 'Not on disk'}</span>` +
            '</div>' +
            '<div class="model-why-label">Why load this model?</div>' +
            `<p class="model-why-text">${esc(m.why_load || m.notes || 'Available for private local inference.')}</p>` +
            `<div class="model-card-foot">${actionHtml}</div>` +
          '</article>'
        );
      }).join('') || '<div class="card-sub">No matching models found.</div>';

      const rules = modelsPayload.auto_rules || [];
      this.el.autoRouterTableBody.innerHTML = rules.map((r) => (
        '<tr>' +
          `<td><code>${esc(r.order)}</code></td>` +
          `<td>${esc(r.keywords_label)}</td>` +
          `<td><code>${esc(r.model)}</code></td>` +
          `<td><span class="role-pill ${esc(r.tone || 'sov')}">${esc(r.role)}</span></td>` +
        '</tr>'
      )).join('') || '<tr><td colspan="4" style="text-align:center;color:var(--ink-3);">No auto-router rules configured.</td></tr>';
    }

    renderWorkspaceHistory(sessions, activeSessionId) {
      const esc = (v) => this.elucidator.esc(v);
      if (!sessions.length) {
        this.el.wsHistoryList.innerHTML = '<div class="card-sub" style="padding:8px 6px;">Your saved Workspace chats will appear here.</div>';
        return;
      }
      this.el.wsHistoryList.innerHTML = sessions.map((s) => (
        `<div class="ws-history-item${s.id === activeSessionId ? ' active' : ''}" data-ws-session="${esc(s.id)}" role="button" tabindex="0">` +
          `<span class="ws-history-title">${esc(s.title)}</span>` +
          `<button class="ws-history-del" data-ws-del="${esc(s.id)}" type="button" title="Delete chat" aria-label="Delete chat">×</button>` +
        '</div>'
      )).join('');
    }

    renderWorkspaceFiles(files) {
      if (!files.length) {
        this.el.wsFileChips.classList.add('hidden');
        this.el.wsFileChips.innerHTML = '';
        return;
      }
      const esc = (v) => this.elucidator.esc(v);
      this.el.wsFileChips.classList.remove('hidden');
      this.el.wsFileChips.innerHTML = files.map((f) => (
        `<span class="ws-file-chip"><span>${esc(f.name)}</span><span style="color:var(--ink-3);font-weight:500;">${Math.max(1, Math.round(f.size / 1024))} KB</span><button type="button" data-remove-file="${esc(f.id)}" aria-label="Remove ${esc(f.name)}">×</button></span>`
      )).join('');
    }

    _timeGreeting() {
      const h = new Date().getHours();
      if (h < 12) return 'Good morning';
      if (h < 17) return 'Afternoon';
      return 'Evening';
    }

    renderWorkspaceChat(messages, activeModel, isBusy) {
      const isEmpty = !messages.length;
      this.el.wsMain.classList.toggle('is-empty', isEmpty);

      if (isEmpty) {
        this.el.wsChatThread.innerHTML =
          '<div class="ws-welcome">' +
            `<div class="ws-greeting-row"><img src="${LOGO_SRC}" alt="Chimera logo" /><h2>${this._timeGreeting()}, Chimera</h2></div>` +
          '</div>';
        this.el.wsSendBtn.disabled = isBusy;
        return;
      }

      const esc = (v) => this.elucidator.esc(v);
      this.el.wsChatThread.innerHTML = messages.map((m) => {
        if (m.role === 'user') {
          return `<div class="msg-row user"><div class="msg-bubble-user">${esc(m.display || m.content)}</div></div>`;
        }
        const body = m.pending
          ? '<div class="typing-dots"><span></span><span></span><span></span></div>'
          : this.elucidator.render(m.content);
        const badge = m.blocked ? '<span class="pill danger" style="font-size:10px;padding:1px 6px;">Blocked</span>' : '<span class="pill sov" style="font-size:10px;padding:1px 6px;">Local</span>';
        return (
          '<div class="msg-row">' +
            `<div class="msg-avatar"><img src="${LOGO_SRC}" alt="" /></div>` +
            '<div class="msg-bubble-ai">' +
              `<div class="msg-meta"><strong>Chimera</strong><span>${esc(m.model || activeModel)}</span>${badge}${m.latency_ms ? `<span>${m.latency_ms} ms</span>` : ''}</div>` +
              body +
            '</div>' +
          '</div>'
        );
      }).join('');

      this.el.wsSendBtn.disabled = isBusy;
      this.el.wsChatThread.scrollTop = this.el.wsChatThread.scrollHeight;
    }

    renderChat(messages, activeModel, isBusy, lastTrace) {
      if (!messages.length) {
        this.el.chatThread.innerHTML =
          '<div class="card-sub" style="font-family:var(--font-sans);">Click a preset above or write a prompt and press <strong>Send</strong> to see the governed response here.</div>';
        this.el.gatewaySendBtn.disabled = isBusy;
        this.el.gatewaySendBtn.textContent = isBusy ? 'Running…' : 'Send';
        this.el.gwMetricLatency.textContent = '—';
        this.el.gwMetricTokens.textContent = '—';
        this.el.gwMetricModel.textContent = '—';
        this.el.gwMetricCost.textContent = '₹0.00';
        return;
      }

      const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
      if (lastAssistant?.pending) {
        this.el.chatThread.innerHTML = '<div class="typing-dots"><span></span><span></span><span></span></div>';
      } else if (lastAssistant) {
        this.el.chatThread.innerHTML = this.elucidator.render(lastAssistant.content);
      }

      if (lastTrace) {
        const ms = Number(lastTrace.latency_ms || 0);
        const pt = Number(lastTrace.prompt_tokens || 0);
        const ct = Number(lastTrace.completion_tokens || 0);
        const total = pt + ct;
        this.el.gwMetricLatency.textContent = ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms} ms`;
        this.el.gwMetricTokens.textContent = total ? `${total} (${pt}/${ct})` : '—';
        this.el.gwMetricModel.textContent = lastAssistant?.model || activeModel || '—';
        this.el.gwMetricCost.textContent = lastTrace.cost_label || '₹0.00';
      } else if (lastAssistant && !lastAssistant.pending) {
        this.el.gwMetricModel.textContent = lastAssistant.model || activeModel || '—';
      }

      this.el.gatewaySendBtn.disabled = isBusy;
      this.el.gatewaySendBtn.textContent = isBusy ? 'Running…' : 'Send';
    }

    renderTrace(trace) {
      if (!trace) return;
      const esc = (v) => this.elucidator.esc(v);
      const pillState = trace.steps?.some((s) => s.state === 'bad') ? 'danger' : trace.steps?.some((s) => s.state === 'warn') ? 'warn' : 'sov';
      this.el.traceStatusPill.className = `pill ${pillState}`;
      this.el.traceStatusPill.textContent = pillState === 'danger' ? 'Blocked / Error' : pillState === 'warn' ? 'Masked / Monitored' : 'Passed';

      this.el.tracePanelBody.innerHTML = (trace.steps || []).map((s) => (
        `<div class="trace-step ${esc(s.state)}">` +
          `<div class="trace-step-title">${esc(s.step)}</div>` +
          `<div class="trace-step-detail">${esc(s.detail)}</div>` +
        '</div>'
      )).join('');
    }

    renderDependencies(deps, selectedId, query) {
      const esc = (v) => this.elucidator.esc(v);
      const q = (query || '').trim().toLowerCase();
      const filtered = deps.filter((d) => !q || d.name.toLowerCase().includes(q) || d.layer.toLowerCase().includes(q) || d.used_by.toLowerCase().includes(q));

      this.el.depsTableBody.innerHTML = filtered.map((d) => {
        const riskCls = d.risk === 'High' ? 'danger' : d.risk === 'Medium' ? 'warn' : 'sov';
        return (
          `<tr class="clickable${d.id === selectedId ? ' selected' : ''}" data-dep-id="${d.id}">` +
            `<td><strong>${esc(d.name)}</strong></td>` +
            `<td>${esc(d.layer)}</td>` +
            `<td>${esc(d.foreign_reach)}</td>` +
            `<td>${esc(d.exit_time_days)} days</td>` +
            `<td><span class="pill ${d.exit_plan_ready ? 'sov' : 'warn'}">${d.exit_plan_ready ? 'Ready' : 'Missing'}</span></td>` +
            `<td><span class="pill ${riskCls}">● ${esc(d.risk)}</span></td>` +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="6" style="text-align:center;color:var(--ink-3);">No matching dependencies.</td></tr>';

      const sel = deps.find((d) => d.id === selectedId) || filtered[0];
      if (!sel) {
        this.el.depDetailCard.innerHTML = '<div class="card-sub">Select a dependency to view details.</div>';
        return;
      }

      const riskCls = sel.risk === 'High' ? 'danger' : sel.risk === 'Medium' ? 'warn' : 'sov';
      this.el.depDetailCard.innerHTML =
        `<div class="card-head"><div><div class="card-sub">${esc(sel.layer)}</div><h2 class="card-title" style="font-size:18px;">${esc(sel.name)}</h2></div><span class="pill ${riskCls}">${esc(sel.risk)} risk</span></div>` +
        `<div class="detail-kv"><span class="detail-k">Used by</span><span class="detail-v">${esc(sel.used_by)}</span></div>` +
        `<div class="detail-kv"><span class="detail-k">Replacement</span><span class="detail-v">${esc(sel.replacement)}</span></div>` +
        `<div class="detail-kv"><span class="detail-k">Owner</span><span class="detail-v">${esc(sel.owner)}</span></div>` +
        `<div class="detail-kv"><span class="detail-k">Exit plan</span><span class="detail-v">${sel.exit_plan_ready ? 'Verified' : 'Missing'}</span></div>` +
        (sel.exit_plan_note ? `<p class="card-sub" style="margin-top:10px;">${esc(sel.exit_plan_note)}</p>` : '') +
        '<div class="stack-actions">' +
          `<button class="btn-primary" data-create-exit="${sel.id}" type="button">${sel.exit_plan_ready ? 'Update Exit Plan' : 'Create Exit Plan'}</button>` +
          '<button class="btn-secondary" data-test-cutoff="1" type="button">Test This Cutoff</button>' +
          `<button class="btn-danger btn-sm" data-delete-dep="${sel.id}" type="button">Delete Dependency</button>` +
        '</div>';
    }

    renderPolicies(data, logs, query) {
      const esc = (v) => this.elucidator.esc(v);
      const q = (query || '').trim().toLowerCase();
      const policies = (data.policies || []).filter((p) => !q || p.condition_type.toLowerCase().includes(q) || p.action_rule.toLowerCase().includes(q));

      this.el.policiesTableBody.innerHTML = policies.map((p) => {
        const isEnf = p.enforcement.toLowerCase() === 'enforce';
        return (
          `<article class="policy-card${isEnf ? ' enforce' : ''}">` +
            '<div class="policy-card-top">' +
              '<div>' +
                `<div class="policy-card-title">${esc(p.condition_type)}</div>` +
                `<div class="policy-card-action">Then: <strong>${esc(p.action_rule)}</strong></div>` +
              '</div>' +
              `<button class="btn-ghost btn-sm" data-delete-policy="${p.id}" type="button" title="Delete rule">×</button>` +
            '</div>' +
            '<div class="policy-card-foot">' +
              `<span class="pill">${esc(p.hits_count)} hit${p.hits_count === 1 ? '' : 's'}</span>` +
              `<button class="toggle-btn${isEnf ? ' enforce' : ''}" data-toggle-policy="${p.id}" type="button">${esc(p.enforcement)}</button>` +
            '</div>' +
          '</article>'
        );
      }).join('') || '<div class="card-sub">No matching policy rules.</div>';

      this.el.complianceChecks.innerHTML = (data.compliance || []).map((c) => (
        `<div class="detail-kv"><span class="detail-k">${esc(c.label)}</span><span class="detail-v">${esc(c.value)}</span></div>`
      )).join('');

      this.el.auditTableBody.innerHTML = (logs || []).map((log) => {
        const cls = log.policy_decision === 'Blocked' ? 'danger' : (log.policy_decision === 'Masked' || log.policy_decision === 'Monitored') ? 'warn' : 'sov';
        return (
          '<tr>' +
            `<td><code>#${log.id}</code></td>` +
            `<td>${esc(String(log.timestamp).replace('T', ' ').slice(0, 19))}</td>` +
            `<td><code>${esc(log.model_name)}</code></td>` +
            `<td>${esc(log.data_category)}</td>` +
            `<td><span class="pill ${cls}">${esc(log.policy_decision)}</span></td>` +
            `<td><code>${log.latency_ms} ms</code></td>` +
            `<td>${esc(log.routing_label)}</td>` +
          '</tr>'
        );
      }).join('') || '<tr><td colspan="7" style="text-align:center;color:var(--ink-3);">No requests logged yet. Send a message in Model Gateway.</td></tr>';
    }

    renderContinuity(scenarios, runs, activeScenarioId, activeResult) {
      const esc = (v) => this.elucidator.esc(v);
      this.el.scenarioList.innerHTML = scenarios.map((s) => (
        `<button class="scenario-btn${s.id === activeScenarioId ? ' active' : ''}" data-scenario-id="${s.id}" type="button">` +
          `<span class="scenario-name">${esc(s.name)}</span>` +
          `<span class="scenario-desc">${esc(s.description)}</span>` +
        '</button>'
      )).join('');

      const active = scenarios.find((s) => s.id === activeScenarioId) || scenarios[0];
      if (active) {
        this.el.activeScenarioTitle.textContent = active.name;
        this.el.activeScenarioDesc.textContent = active.description;
      }

      if (activeResult) {
        this.el.simRunningPct.textContent = `${activeResult.services_running_pct}%`;
        this.el.simRecovery.textContent = `${activeResult.recovery_days} day${activeResult.recovery_days === 1 ? '' : 's'}`;
        this.el.simExposure.textContent = activeResult.risk_exposure;

        this.el.simRunLogBody.innerHTML = (activeResult.run_log || []).map((row) => {
          const cls = row.result === 'Passed' ? 'sov' : row.result === 'Warning' ? 'warn' : 'danger';
          return (
            '<tr>' +
              `<td>${esc(row.time)}</td>` +
              `<td><strong>${esc(row.step)}</strong></td>` +
              `<td>${esc(row.action)}</td>` +
              `<td><span class="pill ${cls}">● ${esc(row.result)}</span></td>` +
            '</tr>'
          );
        }).join('');

        this.el.simGapsList.innerHTML = (activeResult.gaps || []).length
          ? activeResult.gaps.map((g) => (
              `<div class="alert-item" style="margin-bottom:8px;"><div><div class="alert-title">${esc(g.name)} — ${esc(g.issue)}</div><div class="alert-meta">Used by: ${esc(g.used_by)}</div></div><button class="btn-secondary btn-sm" data-goto-deps="1" type="button">Fix in Dependencies</button></div>`
            )).join('')
          : '<div class="pill sov">No continuity gaps found for this scenario!</div>';
      } else {
        this.el.simRunningPct.textContent = '—';
        this.el.simRecovery.textContent = '—';
        this.el.simExposure.textContent = '—';
        this.el.simRunLogBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--ink-3);">Click "Run Simulation" to test against live dependencies.</td></tr>';
        this.el.simGapsList.innerHTML = '<div class="card-sub">Run a simulation to inspect gaps.</div>';
      }

      this.el.simHistoryBody.innerHTML = (runs || []).map((r) => (
        '<tr>' +
          `<td>${esc(String(r.created_at).replace('T', ' ').slice(0, 19))}</td>` +
          `<td><strong>${esc(r.scenario_name)}</strong></td>` +
          `<td>${r.services_running_pct}%</td>` +
          `<td>${r.recovery_days}d</td>` +
          `<td><span class="pill ${r.risk_exposure === 'Low' ? 'sov' : r.risk_exposure === 'Medium' ? 'warn' : 'danger'}">${esc(r.risk_exposure)}</span></td>` +
        '</tr>'
      )).join('') || '<tr><td colspan="5" style="text-align:center;color:var(--ink-3);">No runs recorded yet.</td></tr>';
    }

    openModal(id) { document.getElementById(id)?.classList.remove('hidden'); }
    closeModal(id) { document.getElementById(id)?.classList.add('hidden'); }

    toast(message) {
      this.el.toast.textContent = message;
      this.el.toast.classList.remove('hidden');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => this.el.toast.classList.add('hidden'), 2600);
    }
  }

  /* ------------------------------------------------------------------------
     5. ChimeraWorkspaceController
     Coordinates all 7 modules, live API calls, and user interactions.
     ------------------------------------------------------------------------ */
  class ChimeraWorkspaceController {
    constructor() {
      this.elucidator = new ChimeraMarkdownElucidator();
      this.settings = new ChimeraSettingsContainer();
      this.history = new ChimeraChatHistoryContainer();
      this.attachments = new ChimeraFileAttachmentContainer();
      this.api = new ChimeraApiClientAdapter();
      this.view = new ChimeraWorkspaceView(this.elucidator);
      this.voice = new ChimeraVoiceInputHandler(
        this.view.el.wsVoiceBtn,
        (transcript) => this._appendVoiceTranscript(transcript),
        (msg) => this.view.toast(msg)
      );

      this.activeView = 'dashboard';
      this.searchQuery = '';
      this.modelsPayload = { models: [], ollama_host: '', models_txt_count: 0, auto_rules: [] };
      this.modelActivity = [];
      this.models = [];
      this.activeModel = 'auto';
      this.loadingModelName = '';
      this.lastGwTrace = null;
      this.wsSessionId = null;
      this.wsMessages = [];
      this.chatMessages = [];
      this.isBusy = false;

      this.depLayer = 'All';
      this.dependencies = [];
      this.selectedDepId = null;
      this.policiesData = { policies: [], compliance: [] };
      this.auditLogs = [];

      this.scenarios = [];
      this.simRuns = [];
      this.activeScenarioId = null;
      this.lastSimResult = null;
    }

    _appendVoiceTranscript(transcript) {
      const input = this.view.el.wsInput;
      const spacer = input.value && !input.value.endsWith(' ') ? ' ' : '';
      input.value = `${input.value}${spacer}${transcript}`;
      input.focus();
      this.view.toast('Voice text inserted');
    }

    async start() {
      this._bindEvents();
      this.view.showView('dashboard');
      this.view.renderWorkspaceFiles(this.attachments.items);
      await this.refreshAll();
    }

    async refreshAll() {
      try {
        const [health, dash, modelsData, depsData, polData, auditData, contData] = await Promise.all([
          this.api.getHealth(),
          this.api.getDashboard(),
          this.api.getModels(),
          this.api.getDependencies(this.depLayer),
          this.api.getPolicies(),
          this.api.getAudit(),
          this.api.getContinuity(),
        ]);

        this.view.renderHealth(health);
        this.view.renderDashboard(dash);

        this.modelsPayload = modelsData;
        this.modelActivity = dash.model_activity || [];
        this.models = modelsData.models || [];
        if (!this.activeModel) {
          // Prefer a fast non-embedding local chat model as initial selection.
          const firstChat = this.models.find((m) => m.installed && m.sovereign && !/embed/i.test(m.name));
          this.activeModel = firstChat?.name || this.models[0]?.name || 'llama3.2:3b';
        }
        this.view.renderModels(this.models, this.activeModel, this.searchQuery);
        this.view.renderModelsInventory(this.modelsPayload, this.modelActivity, this.searchQuery, this.loadingModelName);
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId);
        this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
        this.view.renderChat(this.chatMessages, this.activeModel, this.isBusy, this.lastGwTrace);

        this.dependencies = depsData.dependencies || [];
        if (!this.selectedDepId && this.dependencies.length) {
          this.selectedDepId = this.dependencies[0].id;
        }
        this.view.renderDependencies(this.dependencies, this.selectedDepId, this.searchQuery);
        this.policiesData = polData;
        this.auditLogs = auditData.logs || [];
        this.view.renderPolicies(this.policiesData, this.auditLogs, this.searchQuery);

        this.scenarios = contData.scenarios || [];
        this.simRuns = contData.runs || [];
        if (!this.activeScenarioId && this.scenarios.length) {
          this.activeScenarioId = this.scenarios[0].id;
        }
        if (!this.lastSimResult && this.simRuns.length) {
          this.lastSimResult = this.simRuns[0];
        }
        this.view.renderContinuity(this.scenarios, this.simRuns, this.activeScenarioId, this.lastSimResult);
      } catch (err) {
        this.view.renderHealth({ ollama_online: false });
        this.view.toast(`Backend error: ${err.message} (start python3 backend/chimera_sovereign_service.py)`);
      }
    }

    async sendWorkspaceChat(rawText) {
      if (this.isBusy) return;
      const cleanText = rawText.trim();
      if (!cleanText && !this.attachments.items.length) return;

      if (this.voice.isListening) this.voice.stop();

      const promptForModel = this.attachments.formatForPrompt(cleanText);
      const displayText = this.attachments.formatDisplayLabel(cleanText);

      this.wsMessages.push({ role: 'user', content: promptForModel, display: displayText });
      const pending = { role: 'assistant', model: this.activeModel, content: '', pending: true };
      this.wsMessages.push(pending);
      this.view.el.wsInput.value = '';
      this.attachments.clear();
      this.view.renderWorkspaceFiles(this.attachments.items);

      this.isBusy = true;
      this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, true);

      try {
        const res = await this.api.chatGateway({
          model: this.activeModel,
          messages: this.wsMessages.filter((m) => !m.pending).map((m) => ({ role: m.role, content: m.content })),
          temperature: this.settings.current.temperature,
          system_prompt: this.settings.current.systemPrompt,
        });
        pending.pending = false;
        pending.model = res.model || this.activeModel;
        pending.content = res.reply;
        pending.blocked = res.blocked;
        pending.latency_ms = res.trace?.latency_ms;
        this.wsSessionId = this.history.upsert(this.wsSessionId, this.wsMessages, 'chat');
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId);
        this.lastGwTrace = res.trace;
        this.view.renderTrace(res.trace);
        await this.refreshAll();
      } catch (err) {
        pending.pending = false;
        pending.blocked = true;
        pending.content = `**Workspace Error:** ${err.message}`;
        this.wsSessionId = this.history.upsert(this.wsSessionId, this.wsMessages, 'chat');
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId);
      } finally {
        this.isBusy = false;
        this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, false);
      }
    }

    async sendChat(rawText) {
      if (this.isBusy) return;
      const text = rawText.trim();
      if (!text) return;

      const pending = { role: 'assistant', model: this.activeModel, content: '', pending: true };
      this.chatMessages = [{ role: 'user', content: text }, pending];
      this.lastGwTrace = null;
      this.isBusy = true;
      this.view.renderChat(this.chatMessages, this.activeModel, true, null);

      try {
        const res = await this.api.chatGateway({
          model: this.activeModel,
          messages: [{ role: 'user', content: text }],
          temperature: this.settings.current.temperature,
          system_prompt: this.settings.current.systemPrompt,
        });
        pending.pending = false;
        pending.model = res.model || this.activeModel;
        pending.content = res.reply;
        pending.blocked = res.blocked;
        pending.latency_ms = res.trace?.latency_ms;
        this.lastGwTrace = res.trace;
        this.view.renderTrace(res.trace);
        await this.refreshAll();
      } catch (err) {
        pending.pending = false;
        pending.blocked = true;
        pending.content = `**Gateway Error:** ${err.message}`;
        if (err.payload?.trace) {
          this.lastGwTrace = err.payload.trace;
          this.view.renderTrace(err.payload.trace);
        }
      } finally {
        this.isBusy = false;
        this.view.renderChat(this.chatMessages, this.activeModel, false, this.lastGwTrace);
      }
    }

    _switchNav(name) {
      this.activeView = name;
      this.view.showView(name);
    }

    _bindEvents() {
      const { el } = this.view;

      el.mobileMenuBtn.addEventListener('click', () => {
        if (window.innerWidth <= 820) {
          el.sidebar.classList.toggle('open');
          el.mobileBackdrop.classList.toggle('open');
        } else {
          el.sidebar.classList.toggle('collapsed');
        }
      });
      el.sidebarCloseBtn.addEventListener('click', () => {
        el.sidebar.classList.remove('open');
        el.mobileBackdrop.classList.remove('open');
      });
      el.mobileBackdrop.addEventListener('click', () => {
        el.sidebar.classList.remove('open');
        el.mobileBackdrop.classList.remove('open');
      });

      el.navItems.forEach((btn) => btn.addEventListener('click', () => this._switchNav(btn.dataset.nav)));
      el.refreshBtn.addEventListener('click', () => { this.refreshAll(); this.view.toast('Synced with local backend'); });

      el.topbarActionBtn.addEventListener('click', () => {
        if (['workspace', 'gateway', 'models'].includes(this.activeView)) this.view.openModal('modelModal');
        else if (this.activeView === 'policies') window.location.href = '/api/audit/export?format=csv';
        else if (this.activeView === 'continuity') this.view.openModal('scenarioModal');
        else this.view.openModal('depModal');
      });

      el.globalSearch.addEventListener('input', (e) => {
        this.searchQuery = e.target.value;
        this.view.renderModels(this.models, this.activeModel, this.searchQuery);
        this.view.renderModelsInventory(this.modelsPayload, this.modelActivity, this.searchQuery, this.loadingModelName);
        this.view.renderDependencies(this.dependencies, this.selectedDepId, this.searchQuery);
        this.view.renderPolicies(this.policiesData, this.auditLogs, this.searchQuery);
      });

      // AI Workspace events (History rail, + attach, inline model, voice)
      el.wsAttachBtn.addEventListener('click', () => el.wsFileInput.click());
      el.wsFileInput.addEventListener('change', async (e) => {
        const { added, skipped } = await this.attachments.addFiles(e.target.files);
        el.wsFileInput.value = '';
        this.view.renderWorkspaceFiles(this.attachments.items);
        if (added.length) this.view.toast(`Attached ${added.length} file(s)`);
        if (skipped.length) this.view.toast(`Skipped: ${skipped[0]}`);
      });
      el.wsFileChips.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-remove-file]');
        if (!rm) return;
        this.attachments.remove(rm.dataset.removeFile);
        this.view.renderWorkspaceFiles(this.attachments.items);
      });
      el.wsVoiceBtn.addEventListener('click', () => this.voice.toggle());
      el.wsModelSelect.addEventListener('change', (e) => {
        this.activeModel = e.target.value;
        this.view.renderModels(this.models, this.activeModel, this.searchQuery);
        this.view.toast(this.activeModel === 'auto' ? 'Auto Smart Router enabled' : `Workspace model: ${this.activeModel}`);
      });
      el.wsClearBtn.addEventListener('click', () => {
        this.wsSessionId = null;
        this.wsMessages = [];
        this.attachments.clear();
        this.view.renderWorkspaceFiles(this.attachments.items);
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId);
        this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, false);
        el.wsInput.focus();
      });
      el.wsHistoryList.addEventListener('click', (e) => {
        const del = e.target.closest('[data-ws-del]');
        if (del) {
          e.stopPropagation();
          const delId = del.dataset.wsDel;
          this.history.remove(delId);
          if (this.wsSessionId === delId) {
            this.wsSessionId = null;
            this.wsMessages = [];
            this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, false);
          }
          this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId);
          this.view.toast('Chat deleted');
          return;
        }
        const row = e.target.closest('[data-ws-session]');
        if (!row) return;
        const found = this.history.get(row.dataset.wsSession);
        if (!found) return;
        this.wsSessionId = found.id;
        this.wsMessages = found.messages.map((m) => ({ ...m }));
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId);
        this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, false);
      });
      el.wsChatThread.addEventListener('click', async (e) => {
        const copyBtn = e.target.closest('[data-copy-code]');
        if (copyBtn) {
          const code = copyBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
          try { await navigator.clipboard.writeText(code); this.view.toast('Code copied'); } catch {}
        }
      });
      el.wsInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.sendWorkspaceChat(el.wsInput.value);
        }
      });
      el.wsComposerForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.sendWorkspaceChat(el.wsInput.value);
      });

      // Models tab: refresh live /api/ps status + Load in RAM button
      el.modelsRefreshRamBtn.addEventListener('click', async () => {
        await this.refreshAll();
        this.view.toast('Refreshed Ollama RAM status');
      });
      el.modelsGridBody.addEventListener('click', async (e) => {
        const loadBtn = e.target.closest('[data-load-model]');
        if (!loadBtn || this.loadingModelName) return;
        const name = loadBtn.dataset.loadModel;
        this.loadingModelName = name;
        this.view.renderModelsInventory(this.modelsPayload, this.modelActivity, this.searchQuery, this.loadingModelName);
        this.view.toast(`Loading ${name} into RAM…`);
        try {
          const res = await this.api.loadModelInRam(name);
          this.view.toast(`${name} loaded in RAM (${res.latency_ms} ms)`);
        } catch (err) {
          this.view.toast(`Load failed: ${err.message}`);
        } finally {
          this.loadingModelName = '';
          await this.refreshAll();
        }
      });

      el.policySubtabs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-pol-tab]');
        if (!btn) return;
        const tab = btn.dataset.polTab;
        el.policySubtabs.querySelectorAll('.subtab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        el.policyRulesPanel.classList.toggle('hidden', tab !== 'rules');
        el.policyAuditPanel.classList.toggle('hidden', tab !== 'audit');
      });

      // Settings modal
      el.openSettingsBtn.addEventListener('click', () => {
        el.settingTemp.value = String(this.settings.current.temperature);
        el.settingSystemPrompt.value = this.settings.current.systemPrompt;
        this.view.openModal('settingsModal');
      });
      el.settingsForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.settings.save({
          temperature: el.settingTemp.value,
          systemPrompt: el.settingSystemPrompt.value,
        });
        this.view.closeModal('settingsModal');
        this.view.toast('Gateway settings saved locally');
      });

      // Dashboard alerts ack
      el.alertsList.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-ack-alert]');
        if (!btn) return;
        await this.api.ackAlert(btn.dataset.ackAlert);
        this.view.toast('Alert acknowledged');
        await this.refreshAll();
      });

      // Gateway events
      el.modelForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        await this.api.registerModel({
          name: document.getElementById('modelNameInput').value,
          location: document.getElementById('modelLocationInput').value,
          weight_type: document.getElementById('modelTypeInput').value,
          sovereign: document.getElementById('modelSovInput').value === 'true',
          notes: document.getElementById('modelNotesInput').value,
        });
        el.modelForm.reset();
        this.view.closeModal('modelModal');
        this.view.toast('Model registered');
        await this.refreshAll();
      });

      const syncRouterSwitch = () => {
        const mode = this.activeModel === 'auto' ? 'auto' : 'manual';
        el.gwRouterSwitch.querySelectorAll('.gw-router-btn').forEach((b) => b.classList.toggle('active', b.dataset.routeMode === mode));
      };

      el.gwPresetGrid.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-gw-preset]');
        if (!btn) return;
        el.gatewayInput.value = btn.dataset.gwPreset;
        el.gatewayInput.focus();
      });

      el.gwRouterSwitch.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-route-mode]');
        if (!btn) return;
        if (btn.dataset.routeMode === 'auto') {
          this.activeModel = 'auto';
          this.view.toast('Smart Auto-Router enabled');
        } else {
          const firstChat = this.models.find((m) => m.installed && m.sovereign && !/embed/i.test(m.name));
          this.activeModel = firstChat?.name || this.models[0]?.name || 'llama3.2:3b';
          this.view.toast(`Manual model: ${this.activeModel}`);
        }
        syncRouterSwitch();
        this.view.renderModels(this.models, this.activeModel, this.searchQuery);
      });

      el.gatewayModelSelect.addEventListener('change', (e) => {
        this.activeModel = e.target.value;
        syncRouterSwitch();
        this.view.renderModels(this.models, this.activeModel, this.searchQuery);
        this.view.toast(this.activeModel === 'auto' ? 'Smart Auto-Router enabled' : `Switched to ${this.activeModel}`);
      });

      el.clearChatBtn.addEventListener('click', () => {
        this.chatMessages = [];
        this.lastGwTrace = null;
        el.gatewayInput.value = '';
        this.view.renderChat(this.chatMessages, this.activeModel, false, null);
      });

      el.chatThread.addEventListener('click', async (e) => {
        const copyBtn = e.target.closest('[data-copy-code]');
        if (copyBtn) {
          const code = copyBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
          try { await navigator.clipboard.writeText(code); this.view.toast('Code copied'); } catch {}
        }
      });

      el.gatewayInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (!e.shiftKey || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          this.sendChat(el.gatewayInput.value);
        }
      });
      el.gatewayForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.sendChat(el.gatewayInput.value);
      });

      // Dependencies events (single topbar + Add Dependency button)
      el.depLayerFilters.addEventListener('click', async (e) => {
        const pill = e.target.closest('[data-layer]');
        if (!pill) return;
        this.depLayer = pill.dataset.layer;
        el.depLayerFilters.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
        const res = await this.api.getDependencies(this.depLayer);
        this.dependencies = res.dependencies || [];
        this.selectedDepId = this.dependencies[0]?.id || null;
        this.view.renderDependencies(this.dependencies, this.selectedDepId, this.searchQuery);
      });

      el.depsTableBody.addEventListener('click', (e) => {
        const row = e.target.closest('[data-dep-id]');
        if (!row) return;
        this.selectedDepId = Number(row.dataset.depId);
        this.view.renderDependencies(this.dependencies, this.selectedDepId, this.searchQuery);
      });

      el.depDetailCard.addEventListener('click', async (e) => {
        const exitBtn = e.target.closest('[data-create-exit]');
        if (exitBtn) {
          await this.api.markExitPlan(exitBtn.dataset.createExit, '');
          this.view.toast('Exit plan saved');
          await this.refreshAll();
          return;
        }
        if (e.target.closest('[data-test-cutoff]')) {
          this._switchNav('continuity');
          return;
        }
        const delBtn = e.target.closest('[data-delete-dep]');
        if (delBtn) {
          await this.api.deleteDependency(delBtn.dataset.deleteDep);
          this.selectedDepId = null;
          this.view.toast('Dependency removed');
          await this.refreshAll();
        }
      });

      el.depForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const saved = await this.api.addDependency({
          name: document.getElementById('depName').value,
          layer: document.getElementById('depLayer').value,
          risk: document.getElementById('depRisk').value,
          foreign_reach: document.getElementById('depReach').value,
          exit_time_days: Number(document.getElementById('depExitDays').value || 14),
          used_by: document.getElementById('depUsedBy').value,
          replacement: document.getElementById('depReplacement').value,
          owner: document.getElementById('depOwner').value,
        });
        this.selectedDepId = saved.id;
        el.depForm.reset();
        this.view.closeModal('depModal');
        this.view.toast('Dependency saved');
        await this.refreshAll();
      });

      // Policies events
      el.addPolicyForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        await this.api.addPolicy(el.policyCondition.value, el.policyAction.value);
        this.view.toast('Policy rule added in Monitor mode');
        await this.refreshAll();
      });
      el.policiesTableBody.addEventListener('click', async (e) => {
        const tog = e.target.closest('[data-toggle-policy]');
        if (tog) {
          const res = await this.api.togglePolicy(tog.dataset.togglePolicy);
          this.view.toast(`Rule switched to ${res.enforcement}`);
          await this.refreshAll();
          return;
        }
        const del = e.target.closest('[data-delete-policy]');
        if (del) {
          await this.api.deletePolicy(del.dataset.deletePolicy);
          this.view.toast('Policy rule removed');
          await this.refreshAll();
        }
      });

      // Continuity events (single topbar + New Scenario button)
      el.scenarioForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const saved = await this.api.addScenario(
          document.getElementById('scenarioNameInput').value,
          document.getElementById('scenarioDescInput').value
        );
        this.activeScenarioId = saved.id;
        el.scenarioForm.reset();
        this.view.closeModal('scenarioModal');
        this.view.toast('Scenario created');
        await this.refreshAll();
      });

      el.scenarioList.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-scenario-id]');
        if (!btn) return;
        this.activeScenarioId = Number(btn.dataset.scenarioId);
        this.view.renderContinuity(this.scenarios, this.simRuns, this.activeScenarioId, this.lastSimResult);
      });

      el.runScenarioBtn.addEventListener('click', async () => {
        if (!this.activeScenarioId) return;
        try {
          const result = await this.api.runContinuity(this.activeScenarioId);
          this.lastSimResult = result;
          this.view.toast(`Simulation complete: ${result.services_running_pct}% running`);
          await this.refreshAll();
        } catch (err) {
          this.view.toast(err.message);
        }
      });

      el.simGapsList.addEventListener('click', (e) => {
        if (e.target.closest('[data-goto-deps]')) this._switchNav('dependencies');
      });

      // Generic modal close
      document.addEventListener('click', (e) => {
        const closeBtn = e.target.closest('[data-close-modal]');
        if (closeBtn) this.view.closeModal(closeBtn.dataset.closeModal);
        if (e.target.classList?.contains('modal-overlay')) e.target.classList.add('hidden');
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          document.querySelectorAll('.modal-overlay').forEach((m) => m.classList.add('hidden'));
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     6. ChimeraSnowEffectHandler
     Lightweight canvas snowfall designed for the light Chimera theme:
       - Ambient falling snowflakes + tiny 6-ray frosty crystals
       - Cursor-following snowball trail (pointermove)
       - Radial snowburst explosion on click (pointerdown)
     Persists toggle preference in localStorage and stops rAF when disabled.
     ------------------------------------------------------------------------ */
  class ChimeraSnowEffectHandler {
    constructor(canvas, toggleBtn) {
      this.canvas = canvas;
      this.ctx = canvas ? canvas.getContext('2d') : null;
      this.toggleBtn = toggleBtn;
      this.storageKey = 'chimera_snow_enabled';
      this.flakes = [];
      this.particles = [];
      this.maxParticles = 180;
      this.binSize = 6;
      this.drift = [];
      this.maxDrift = 40;
      this.lastBrushAt = 0;
      this.rafId = null;
      this.width = 0;
      this.height = 0;
      this.enabled = this._readPreference();

      this._onResize = () => this._resize();
      this._onPointerMove = (e) => this._handleMove(e);
      this._onPointerDown = (e) => this._handleBurst(e);
      this._onVisibility = () => {
        if (document.hidden) {
          this._stopLoop();
        } else if (this.enabled) {
          this._startLoop();
        }
      };
    }

    _readPreference() {
      try {
        const saved = localStorage.getItem(this.storageKey);
        return saved === null ? true : saved === 'true';
      } catch {
        return true;
      }
    }

    _savePreference(val) {
      try { localStorage.setItem(this.storageKey, String(val)); } catch {}
    }

    start() {
      if (!this.canvas || !this.ctx) return;
      this._resize();
      window.addEventListener('resize', this._onResize, { passive: true });
      window.addEventListener('pointermove', this._onPointerMove, { passive: true });
      window.addEventListener('pointerdown', this._onPointerDown, { passive: true });
      document.addEventListener('visibilitychange', this._onVisibility);
      if (this.toggleBtn) {
        this.toggleBtn.addEventListener('click', () => this.toggle());
      }
      this._applyState();
    }

    toggle() {
      this.enabled = !this.enabled;
      this._savePreference(this.enabled);
      this._applyState();
    }

    _driftHeightAt(x) {
      if (!this.drift.length) return 0;
      const idx = Math.max(0, Math.min(this.drift.length - 1, Math.floor(x / this.binSize)));
      return this.drift[idx] || 0;
    }

    _depositSnow(x, amount) {
      if (!this.drift.length) return;
      const idx = Math.max(0, Math.min(this.drift.length - 1, Math.floor(x / this.binSize)));
      for (let off = -2; off <= 2; off++) {
        const j = idx + off;
        if (j < 0 || j >= this.drift.length) continue;
        const w = 1 - Math.abs(off) * 0.28;
        this.drift[j] = Math.min(this.maxDrift, this.drift[j] + amount * w);
      }
    }

    _disturbSnowbank(clientX, radiusBins, force, puffCount) {
      const center = Math.floor(clientX / this.binSize);
      let scooped = 0;

      for (let off = -radiusBins; off <= radiusBins; off++) {
        const j = center + off;
        if (j < 0 || j >= this.drift.length) continue;
        const falloff = Math.cos((off / (radiusBins + 1)) * (Math.PI / 2));
        const take = Math.min(this.drift[j], force * falloff);
        this.drift[j] = Math.max(0, this.drift[j] - take);
        scooped += take;
      }

      // Push a little of the displaced snow onto the left & right edges like a real scoop.
      const leftEdge = center - radiusBins - 1;
      const rightEdge = center + radiusBins + 1;
      const pile = scooped * 0.08;
      if (leftEdge >= 0) this.drift[leftEdge] = Math.min(this.maxDrift, this.drift[leftEdge] + pile);
      if (rightEdge < this.drift.length) this.drift[rightEdge] = Math.min(this.maxDrift, this.drift[rightEdge] + pile);

      // Launch snowy puffs upward that arc under gravity and settle back into the drift.
      for (let i = 0; i < puffCount; i++) {
        const spread = (Math.random() - 0.5) * radiusBins * this.binSize * 1.1;
        this._pushParticle({
          x: clientX + spread,
          y: this.height - Math.max(4, this._driftHeightAt(clientX + spread)),
          vx: (Math.random() - 0.5) * (force * 0.65 + 1.6),
          vy: -(1.8 + Math.random() * (force * 0.55 + 2.0)),
          r: 1.8 + Math.random() * 2.8,
          alpha: 0.72 + Math.random() * 0.25,
          gravity: 0.11,
          sparkle: i % 4 === 0,
        });
      }
    }

    _handleMove(event) {
      if (!this.enabled || document.hidden || !this.drift.length) return;
      const surfaceY = this.height - this._driftHeightAt(event.clientX);
      // ONLY the settled bottom snowbank is interactive (falling snow is calm).
      if (event.clientY < surfaceY - 14) return;

      const now = performance.now();
      if (now - this.lastBrushAt < 28) return;
      this.lastBrushAt = now;
      this._disturbSnowbank(event.clientX, 6, 4.2, 4);
    }

    _handleBurst(event) {
      if (!this.enabled || document.hidden || !this.drift.length) return;
      if (this.toggleBtn && this.toggleBtn.contains(event.target)) return;
      const surfaceY = this.height - this._driftHeightAt(event.clientX);
      // Trigger a snowbank splash when clicking on or right above the settled snow.
      if (event.clientY < surfaceY - 26) return;
      this._disturbSnowbank(event.clientX, 10, 9.5, 18);
    }

    _pushParticle(p) {
      if (this.particles.length >= this.maxParticles) {
        this.particles.shift();
      }
      this.particles.push(p);
    }

    _applyState() {
      document.body.classList.toggle('snow-active', this.enabled);
      if (this.toggleBtn) {
        this.toggleBtn.classList.toggle('active', this.enabled);
        this.toggleBtn.setAttribute('aria-pressed', String(this.enabled));
        this.toggleBtn.title = this.enabled ? 'Turn off winter snow' : 'Turn on winter snow';
      }
      if (this.enabled) {
        if (!this.flakes.length) this._seedFlakes();
        if (!this.drift.length) this._seedDrift();
        this._startLoop();
      } else {
        this._stopLoop();
        this.particles = [];
        this.ctx.clearRect(0, 0, this.width, this.height);
      }
    }

    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.canvas.width = Math.floor(this.width * dpr);
      this.canvas.height = Math.floor(this.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._seedDrift();
      if (this.enabled) this._seedFlakes();
    }

    _seedDrift() {
      const bins = Math.max(10, Math.ceil(this.width / this.binSize) + 1);
      // Start with a soft initial snowbank along the bottom edge so it is ready to brush/play immediately.
      this.drift = Array.from({ length: bins }, (_, i) => {
        const t = i / Math.max(1, bins - 1);
        return 13 + Math.sin(t * Math.PI * 5) * 4 + Math.cos(t * Math.PI * 9) * 2.2;
      });
    }

    _seedFlakes() {
      const count = Math.min(90, Math.max(40, Math.round(this.width / 20)));
      this.flakes = Array.from({ length: count }, () => ({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        r: 1.5 + Math.random() * 2.6,
        vy: 0.45 + Math.random() * 0.9,
        drift: 0.3 + Math.random() * 0.55,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.42 + Math.random() * 0.45,
        sparkle: Math.random() < 0.22,
      }));
    }

    _startLoop() {
      if (this.rafId !== null || document.hidden) return;
      const tick = (now) => {
        if (!this.enabled) {
          this.rafId = null;
          return;
        }
        this._drawFrame(now * 0.001);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _stopLoop() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    _smoothDrift() {
      // Gentle neighbor relaxation so the snowbank stays naturally curved.
      for (let i = 1; i < this.drift.length - 1; i++) {
        const avg = (this.drift[i - 1] + this.drift[i + 1]) * 0.5;
        this.drift[i] += (avg - this.drift[i]) * 0.06;
      }
    }

    _drawSnowbank() {
      const ctx = this.ctx;
      const n = this.drift.length;
      if (n < 2) return;

      const grad = ctx.createLinearGradient(0, this.height - this.maxDrift, 0, this.height);
      grad.addColorStop(0, 'rgba(240, 249, 255, 0.96)');
      grad.addColorStop(0.55, 'rgba(224, 242, 254, 0.92)');
      grad.addColorStop(1, 'rgba(186, 230, 253, 0.88)');

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, this.height);
      for (let i = 0; i < n; i++) {
        ctx.lineTo(i * this.binSize, this.height - this.drift[i]);
      }
      ctx.lineTo(this.width, this.height);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Soft icy crest line so the snowbank reads clearly against white pages.
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = i * this.binSize;
        const y = this.height - this.drift[i];
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    _drawSnowItem(x, y, r, alpha, sparkle, rot) {
      const ctx = this.ctx;
      ctx.save();
      ctx.globalAlpha = alpha;
      if (sparkle) {
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.15;
        const arm = r * 1.45;
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.moveTo(-arm, 0);
          ctx.lineTo(arm, 0);
          ctx.stroke();
          ctx.rotate(Math.PI / 3);
        }
      } else {
        ctx.fillStyle = '#bae6fd';
        ctx.beginPath();
        ctx.arc(x, y, r + 0.9, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x, y, r * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    _drawFrame(t) {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.width, this.height);

      // 1. Calm falling snowflakes that settle into the bottom snowbank.
      for (const f of this.flakes) {
        f.y += f.vy;
        f.x += Math.sin(t * f.drift + f.phase) * 0.45;

        const floorY = this.height - this._driftHeightAt(f.x);
        if (f.y >= floorY) {
          this._depositSnow(f.x, 0.22);
          f.y = -8;
          f.x = Math.random() * this.width;
        }
        if (f.x > this.width + 8) f.x = -8;
        if (f.x < -8) f.x = this.width + 8;

        this._drawSnowItem(f.x, f.y, f.r, f.alpha, f.sparkle, t * 0.35 + f.phase);
      }

      // 2. Render smooth settled snowbank along the bottom edge.
      this._smoothDrift();
      this._drawSnowbank();

      // 3. Displaced puffs from brushing or clicking the settled snowbank.
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        p.vx *= 0.985;

        const floorY = this.height - this._driftHeightAt(p.x);
        if (p.vy > 0 && p.y >= floorY) {
          this._depositSnow(p.x, 0.55);
          this.particles.splice(i, 1);
          continue;
        }
        if (p.x < -20 || p.x > this.width + 20 || p.y > this.height + 20) {
          this.particles.splice(i, 1);
          continue;
        }
        this._drawSnowItem(p.x, p.y, p.r, p.alpha, p.sparkle, t * 2 + i);
      }
    }
  }

  const app = new ChimeraWorkspaceController();
  app.start();
  new ChimeraSnowEffectHandler(app.view.el.snowCanvas, app.view.el.snowToggleBtn).start();
})();
