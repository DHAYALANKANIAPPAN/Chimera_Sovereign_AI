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
   ========================================================================== */

(() => {
  'use strict';

  const LOGO_SRC = 'assets/chimera_brand_mark.svg';
  const SETTINGS_KEY = 'chimera_sovereign_settings_v2';
  const DEFAULT_SETTINGS = Object.freeze({
    temperature: 0.4,
    systemPrompt: 'You are a concise, helpful Sovereign AI assistant. Answer clearly in a few sentences unless asked for detail.',
  });

  const PHARMA_PRESETS = Object.freeze([
    {
      id: 'attrition',
      title: 'Phase Attrition & Risk',
      tag: 'Phase I–IV completion vs. termination',
      model: 'auto',
      prompt: 'Analyze Phase I–IV clinical trial completion versus termination rates using the local pharma_records schema (NCT, Sponsor, Title, Start Year, Phase, Enrollment, Status, Condition). Identify key attrition risk inflection points, statistical caveats (e.g., survivorship and censoring bias), and executive actions.',
    },
    {
      id: 'sponsors',
      title: 'Top 10 Sponsors',
      tag: 'Enrollment & phase-mix benchmark',
      model: 'auto',
      prompt: 'Design a Top 10 sponsor benchmarking framework for clinical_trials.csv comparing total enrollment, median trial size, Phase I–IV portfolio mix, completion rate, and active pipeline concentration. Include clear KPI formulas and red flags to investigate.',
    },
    {
      id: 'rolling_sql',
      title: 'Rolling 3-Yr SQL',
      tag: 'SQL completion rate query · qwen3.5:4b',
      model: 'qwen3.5:4b',
      prompt: 'Write a clean SQLite-compatible SQL query against table pharma_records(nct_id, sponsor, title, start_year, start_month, phase, enrollment, status, condition) to compute the rolling 3-year trial completion rate and termination rate grouped by phase and start_year, handling zero denominators safely.',
    },
    {
      id: 'ml_predictor',
      title: 'Trial Outcome ML',
      tag: 'pandas + scikit-learn · qwen3.5:4b',
      model: 'qwen3.5:4b',
      prompt: 'Write a complete Python script using pandas and scikit-learn that loads clinical_trials.csv (NCT, Sponsor, Title, Summary, Start Year, Start Month, Phase, Enrollment, Status, Condition), prevents target leakage, encodes features cleanly in a Pipeline, trains a baseline LogisticRegression + HistGradientBoostingClassifier to predict Completed vs Terminated trials, and reports ROC-AUC, PR-AUC, and top feature drivers.',
    },
    {
      id: 'data_audit',
      title: 'CSV Data Audit',
      tag: 'Python quality script · qwen3.5:4b',
      model: 'qwen3.5:4b',
      prompt: 'Write a standalone Python data-quality audit script for data/pharma/clinical_trials.csv that checks missingness per column, duplicate NCT IDs, inconsistent Phase/Status labels, negative or extreme Enrollment outliers, invalid Start Year/Month ranges, and prints an actionable summary report.',
    },
    {
      id: 'terminated_rca',
      title: 'Terminated Root-Cause',
      tag: 'High-enrollment failure analysis',
      model: 'deepseek-r1:1.5b',
      prompt: 'Provide a structured root-cause analysis playbook for high-enrollment terminated clinical trials (enrollment >= 500, status = Terminated). Categorize drivers across efficacy futility, safety/AE signals, recruitment/site failure, protocol complexity, and regulatory holds, with concrete early-warning indicators.',
    },
    {
      id: 'phase23_brief',
      title: 'Phase II→III Readiness',
      tag: 'Regulatory & PV readiness brief',
      model: 'auto',
      prompt: 'Draft a concise Phase II-to-III regulatory and pharmacovigilance readiness brief covering dose-selection rationale, safety database sufficiency, aggregate AE/DSUR monitoring plan, statistical power & endpoint alignment, and key FDA/EMA End-of-Phase-2 meeting risks.',
    },
  ]);

  const VIEW_META = Object.freeze({
    dashboard: { title: 'Dashboard', sub: '', cta: '+ Add Dependency' },
    workspace: { title: 'AI Workspace', sub: '', cta: '' },
    gateway: { title: 'Model Gateway', sub: '', cta: '' },
    pharma: { title: 'Pharma Graph', sub: '', cta: '' },
    models: { title: 'Models', sub: '', cta: '+ Register Model' },
    dependencies: { title: 'Dependencies', sub: '', cta: '+ Add Dependency' },
    policies: { title: 'Policies', sub: '', cta: 'Export Audit CSV' },
    continuity: { title: 'Continuity Tests', sub: '', cta: '+ New Scenario' },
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
              '<button class="btn-ghost btn-sm" data-copy-code="1" type="button">Copy</button></div>' +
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

    _appendInline(parent, rawText) {
      const text = String(rawText ?? '');
      const pattern = /(`[^`\n]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
      let lastIdx = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > lastIdx) {
          parent.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
        }
        const token = match[0];
        if (token.startsWith('`') && token.endsWith('`')) {
          const code = document.createElement('code');
          code.className = 'inline-code';
          code.textContent = token.slice(1, -1);
          parent.appendChild(code);
        } else if (token.startsWith('**') && token.endsWith('**')) {
          const strong = document.createElement('strong');
          strong.textContent = token.slice(2, -2);
          parent.appendChild(strong);
        } else if (token.startsWith('*') && token.endsWith('*')) {
          const em = document.createElement('em');
          em.textContent = token.slice(1, -1);
          parent.appendChild(em);
        }
        lastIdx = match.index + token.length;
      }
      if (lastIdx < text.length) {
        parent.appendChild(document.createTextNode(text.slice(lastIdx)));
      }
    }

    renderToElement(markdown, container) {
      container.replaceChildren();
      const normalized = String(markdown || '').replaceAll('\r\n', '\n');
      const parts = normalized.split(/```/);

      for (let i = 0; i < parts.length; i += 1) {
        if (i % 2 === 1) {
          const nl = parts[i].indexOf('\n');
          const lang = (nl >= 0 ? parts[i].slice(0, nl).trim() : 'text') || 'text';
          const codeStr = (nl >= 0 ? parts[i].slice(nl + 1) : parts[i]).replace(/\n$/, '');

          const block = document.createElement('div');
          block.className = 'code-block';

          const head = document.createElement('div');
          head.className = 'code-head';
          const langSpan = document.createElement('span');
          langSpan.textContent = lang;
          const actionsWrap = document.createElement('div');
          actionsWrap.className = 'code-head-actions';

          const canvasBtn = document.createElement('button');
          canvasBtn.className = 'code-canvas-btn';
          canvasBtn.dataset.openCanvas = '1';
          canvasBtn.dataset.canvasLang = lang;
          canvasBtn.type = 'button';
          canvasBtn.title = 'Open in Canvas';
          canvasBtn.textContent = 'Open in Canvas';

          const copyBtn = document.createElement('button');
          copyBtn.className = 'code-copy-btn';
          copyBtn.dataset.copyCode = '1';
          copyBtn.type = 'button';
          copyBtn.title = 'Copy code';
          copyBtn.textContent = 'Copy';

          actionsWrap.append(canvasBtn, copyBtn);
          head.append(langSpan, actionsWrap);

          const pre = document.createElement('pre');
          const codeEl = document.createElement('code');
          codeEl.textContent = codeStr;
          pre.appendChild(codeEl);

          block.append(head, pre);
          container.appendChild(block);
          continue;
        }

        let listEl = null;
        for (const line of parts[i].split('\n')) {
          const t = line.trim();
          if (!t) {
            listEl = null;
            continue;
          }
          if (t.startsWith('- ') || t.startsWith('* ')) {
            if (!listEl) {
              listEl = document.createElement('ul');
              container.appendChild(listEl);
            }
            const li = document.createElement('li');
            this._appendInline(li, t.slice(2));
            listEl.appendChild(li);
          } else {
            listEl = null;
            const p = document.createElement('p');
            this._appendInline(p, t);
            container.appendChild(p);
          }
        }
      }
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
      this._textExt = /\.(txt|md|markdown|json|csv|tsv|log|py|go|js|mjs|ts|tsx|jsx|html|htm|css|svg|xml|yaml|yml|toml|ini|sh|sql|env|conf|cfg)$/i;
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
    chatGateway(payload, signal) { return this.request('/api/gateway/chat', { method: 'POST', body: JSON.stringify(payload), signal }); }

    async streamGateway(payload, { signal, onEvent } = {}) {
      const resp = await fetch('/api/gateway/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      });
      if (!resp.ok) {
        let errMsg = `HTTP ${resp.status}`;
        try {
          const data = await resp.json();
          if (data?.error) errMsg = data.error;
        } catch {}
        throw new Error(errMsg);
      }
      if (!resp.body) throw new Error('Streaming body unavailable.');
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replaceAll('\r\n', '\n');
        let sep;
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          let eventName = 'message';
          const dataLines = [];
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          if (!dataLines.length) continue;
          try {
            const parsed = JSON.parse(dataLines.join('\n'));
            if (onEvent) onEvent(eventName, parsed);
          } catch {}
        }
      }
    }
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
      const existing = sessionId ? this.get(sessionId) : null;
      const firstUser = cleanMsgs.find((m) => m.role === 'user');
      const rawTitle = (firstUser?.display || firstUser?.content || 'New conversation').split('\n')[0].trim();
      const title = existing?.customTitle ? existing.title : (rawTitle.slice(0, 42) || 'New conversation');

      const id = sessionId || `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const record = {
        id,
        title,
        customTitle: Boolean(existing?.customTitle),
        pinned: Boolean(existing?.pinned),
        mode: mode || 'chat',
        updatedAt: new Date().toISOString(),
        messages: cleanMsgs,
      };
      this.sessions = [record, ...this.sessions.filter((s) => s.id !== id)].slice(0, this.maxSessions);
      this._save();
      return id;
    }

    togglePin(id) {
      const target = this.get(id);
      if (!target) return false;
      target.pinned = !target.pinned;
      this._save();
      return target.pinned;
    }

    rename(id, nextTitle) {
      const target = this.get(id);
      const clean = String(nextTitle || '').trim();
      if (!target || !clean) return false;
      target.title = clean.slice(0, 80);
      target.customTitle = true;
      this._save();
      return true;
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
      this.speakingIdx = null;
      this.el = {
        sidebar: document.getElementById('sidebar'),
        sidebarCloseBtn: document.getElementById('sidebarCloseBtn'),
        mobileBackdrop: document.getElementById('mobileBackdrop'),
        mobileMenuBtn: document.getElementById('mobileMenuBtn'),
        sidebarNavList: document.getElementById('sidebarNavList'),
        navActivePill: document.getElementById('navActivePill'),
        navItems: document.querySelectorAll('.nav-item'),
        topbarTitle: document.getElementById('topbarTitle'),
        topbarSub: document.getElementById('topbarSub'),
        topbarActionBtn: document.getElementById('topbarActionBtn'),
        globalSearch: document.getElementById('globalSearch'),
        contentArea: document.getElementById('contentArea'),
        openSettingsBtn: document.getElementById('openSettingsBtn'),

        views: {
          dashboard: document.getElementById('view-dashboard'),
          workspace: document.getElementById('view-workspace'),
          gateway: document.getElementById('view-gateway'),
          pharma: document.getElementById('view-pharma'),
          models: document.getElementById('view-models'),
          dependencies: document.getElementById('view-dependencies'),
          policies: document.getElementById('view-policies'),
          continuity: document.getElementById('view-continuity'),
        },

        // Dashboard (Executive Summary)
        kpiRequests: document.getElementById('kpiRequests'),
        kpiRequestsNote: document.getElementById('kpiRequestsNote'),
        kpiAvgLatency: document.getElementById('kpiAvgLatency'),
        kpiLatencyNote: document.getElementById('kpiLatencyNote'),
        kpiMasked: document.getElementById('kpiMasked'),
        kpiMaskedNote: document.getElementById('kpiMaskedNote'),
        kpiBlocked: document.getElementById('kpiBlocked'),
        kpiBlockedNote: document.getElementById('kpiBlockedNote'),
        dashOllamaDot: document.getElementById('dashOllamaDot'),
        dashOllamaStatus: document.getElementById('dashOllamaStatus'),
        dashLoadedModel: document.getElementById('dashLoadedModel'),
        dashQueueState: document.getElementById('dashQueueState'),
        kpiScore: document.getElementById('kpiScore'),
        kpiScoreTotal: document.getElementById('kpiScoreTotal'),
        dashChartSub: document.getElementById('dashChartSub'),
        dashRangeSwitch: document.getElementById('dashRangeSwitch'),
        dashRangePill: document.getElementById('dashRangePill'),
        trafficChart: document.getElementById('trafficChart'),
        recentRequestsBody: document.getElementById('recentRequestsBody'),
        hostTelemetryBody: document.getElementById('hostTelemetryBody'),
        criticalServicesBody: document.getElementById('criticalServicesBody'),

        // AI Workspace (Collapsible left chat drawer + Claude-style calm chat + attach + segmented model switcher + voice)
        wsLayout: document.getElementById('wsLayout'),
        wsHistoryRail: document.getElementById('wsHistoryRail'),
        wsHistoryToggleBtn: document.getElementById('wsHistoryToggleBtn'),
        wsHistoryExpandBtn: document.getElementById('wsHistoryExpandBtn'),
        wsHistorySearch: document.getElementById('wsHistorySearch'),
        wsHistoryList: document.getElementById('wsHistoryList'),
        wsHistoryPill: document.getElementById('wsHistoryPill'),
        wsMain: document.getElementById('wsMain'),
        wsClearBtn: document.getElementById('wsClearBtn'),
        wsChatThread: document.getElementById('wsChatThread'),
        wsComposerForm: document.getElementById('wsComposerForm'),
        wsFileChips: document.getElementById('wsFileChips'),
        wsInput: document.getElementById('wsInput'),
        wsFileInput: document.getElementById('wsFileInput'),
        wsAttachBtn: document.getElementById('wsAttachBtn'),
        wsChainToggleBtn: document.getElementById('wsChainToggleBtn'),
        wsPharmaDrop: document.getElementById('wsPharmaDrop'),
        wsPharmaBtn: document.getElementById('wsPharmaBtn'),
        wsPharmaMenu: document.getElementById('wsPharmaMenu'),
        wsPharmaPill: document.getElementById('wsPharmaPill'),
        wsModelDrop: document.getElementById('wsModelDrop'),
        wsModelDropBtn: document.getElementById('wsModelDropBtn'),
        wsModelDropLabel: document.getElementById('wsModelDropLabel'),
        wsModelDropMenu: document.getElementById('wsModelDropMenu'),
        wsModelDropPill: document.getElementById('wsModelDropPill'),
        wsVoiceBtn: document.getElementById('wsVoiceBtn'),
        wsStopBtn: document.getElementById('wsStopBtn'),
        wsSendBtn: document.getElementById('wsSendBtn'),
        wsSlashMenu: document.getElementById('wsSlashMenu'),
        wsSlashPill: document.getElementById('wsSlashPill'),
        wsCanvasPanel: document.getElementById('wsCanvasPanel'),
        wsCanvasLang: document.getElementById('wsCanvasLang'),
        wsCanvasFilename: document.getElementById('wsCanvasFilename'),
        wsCanvasModeSwitch: document.getElementById('wsCanvasModeSwitch'),
        wsCanvasModePill: document.getElementById('wsCanvasModePill'),
        wsCanvasCopyBtn: document.getElementById('wsCanvasCopyBtn'),
        wsCanvasDownloadBtn: document.getElementById('wsCanvasDownloadBtn'),
        wsCanvasCloseBtn: document.getElementById('wsCanvasCloseBtn'),
        wsCanvasEditor: document.getElementById('wsCanvasEditor'),
        wsCanvasPreview: document.getElementById('wsCanvasPreview'),

        // Gateway (Governed Prompt Playground + Live 5-Step Request Trace)
        gwPresetGrid: document.getElementById('gwPresetGrid'),
        gwRouterSwitch: document.getElementById('gwRouterSwitch'),
        gwRouterIndicator: document.getElementById('gwRouterIndicator'),
        gatewayModelSelect: document.getElementById('gatewayModelSelect'),
        gatewayActiveSubtitle: document.getElementById('gatewayActiveSubtitle'),
        clearChatBtn: document.getElementById('clearChatBtn'),
        chatThread: document.getElementById('chatThread'),
        gatewayForm: document.getElementById('gatewayForm'),
        gatewayInput: document.getElementById('gatewayInput'),
        gatewayStopBtn: document.getElementById('gatewayStopBtn'),
        gatewaySendBtn: document.getElementById('gatewaySendBtn'),
        gwMetricTtft: document.getElementById('gwMetricTtft'),
        gwMetricLatency: document.getElementById('gwMetricLatency'),
        gwMetricTokens: document.getElementById('gwMetricTokens'),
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
        scenarioActivePill: document.getElementById('scenarioActivePill'),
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
        renameChatModal: document.getElementById('renameChatModal'),
        renameChatForm: document.getElementById('renameChatForm'),
        renameChatInput: document.getElementById('renameChatInput'),
        deleteChatModal: document.getElementById('deleteChatModal'),
        deleteChatDesc: document.getElementById('deleteChatDesc'),
        confirmDeleteChatBtn: document.getElementById('confirmDeleteChatBtn'),
        toast: document.getElementById('toast'),
      };
    }

    showView(viewName) {
      const meta = VIEW_META[viewName] || VIEW_META.dashboard;
      this.el.navItems.forEach((btn) => btn.classList.toggle('active', btn.dataset.nav === viewName));
      Object.entries(this.el.views).forEach(([key, sec]) => {
        const isTarget = key === viewName;
        const wasHidden = sec.classList.contains('hidden');
        sec.classList.toggle('hidden', !isTarget);
        if (isTarget && wasHidden) {
          sec.classList.remove('view-entering');
          void sec.offsetWidth;
          sec.classList.add('view-entering');
        }
      });
      this.el.topbarTitle.textContent = meta.title;
      this.el.topbarSub.textContent = '';
      this.el.topbarSub.classList.add('hidden');
      this.el.topbarActionBtn.textContent = meta.cta;
      this.el.topbarActionBtn.classList.toggle('hidden', viewName === 'pharma' || !meta.cta);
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
      requestAnimationFrame(() => {
        this.syncNavPill();
        if (viewName === 'dashboard') this.syncDashRangePill();
        if (viewName === 'workspace') this.syncWsHistoryPill();
        if (viewName === 'gateway') this.syncGwRouterPill();
        if (viewName === 'continuity') this.syncScenarioPill();
        if (viewName === 'pharma' && typeof pharmaGraphController !== 'undefined') {
          pharmaGraphController.renderEdges();
          setTimeout(() => pharmaGraphController.renderEdges(), 220);
        }
      });
    }

    _makeSvgIcon(paths, size = 15) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.9');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      for (const spec of paths) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', spec.tag);
        for (const [k, v] of Object.entries(spec.attrs)) {
          el.setAttribute(k, String(v));
        }
        svg.appendChild(el);
      }
      return svg;
    }

    syncWsHistoryPill() {
      const list = this.el.wsHistoryList;
      const pill = this.el.wsHistoryPill;
      if (!list || !pill) return;
      const active = list.querySelector('.ws-history-item.active');
      if (!active || active.offsetHeight === 0) {
        list.classList.remove('pill-ready');
        return;
      }
      pill.style.height = `${active.offsetHeight}px`;
      pill.style.transform = `translate3d(0, ${active.offsetTop}px, 0)`;
      list.classList.add('pill-ready');
    }

    syncScenarioPill() {
      const list = this.el.scenarioList;
      const pill = this.el.scenarioActivePill;
      if (!list || !pill) return;
      const active = list.querySelector('.scenario-btn.active');
      if (!active || active.offsetHeight === 0) {
        list.classList.remove('pill-ready');
        return;
      }
      pill.style.height = `${active.offsetHeight}px`;
      pill.style.transform = `translate3d(0, ${active.offsetTop}px, 0)`;
      list.classList.add('pill-ready');
    }

    syncWsDropDirection() {
      const wrap = this.el.wsModelDrop;
      const btn = this.el.wsModelDropBtn;
      if (!wrap || !btn) return;
      const rect = btn.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      const shouldOpenUp = spaceBelow < 270 && spaceAbove > spaceBelow;
      wrap.classList.toggle('open-up', shouldOpenUp);
    }

    _extForLang(lang) {
      const map = {
        html: 'html', htm: 'html', svg: 'svg', go: 'go', golang: 'go',
        python: 'py', py: 'py', sql: 'sql', javascript: 'js', js: 'js',
        typescript: 'ts', ts: 'ts', css: 'css', json: 'json', bash: 'sh',
        sh: 'sh', shell: 'sh', yaml: 'yml', yml: 'yml', markdown: 'md',
        md: 'md', xml: 'xml', csv: 'csv', rust: 'rs', rs: 'rs', java: 'java',
      };
      return map[String(lang || '').toLowerCase()] || 'txt';
    }

    openCanvas(lang, code) {
      const cleanLang = String(lang || 'text').toLowerCase();
      const ext = this._extForLang(cleanLang);
      const canPreview = cleanLang === 'html' || cleanLang === 'htm' || cleanLang === 'svg';
      this.canvasLang = cleanLang;
      this.canvasFilename = `chimera-canvas.${ext}`;
      this.el.wsCanvasLang.textContent = cleanLang;
      this.el.wsCanvasFilename.textContent = this.canvasFilename;
      this.el.wsCanvasEditor.value = String(code || '');
      this.el.wsCanvasModeSwitch.classList.toggle('hidden', !canPreview);
      this.el.wsLayout.classList.add('canvas-open');
      this.setCanvasMode(canPreview ? 'code' : 'code');
      if (canPreview) {
        this._updateCanvasPreview(String(code || ''), cleanLang);
        requestAnimationFrame(() => this.syncCanvasModePill());
      }
    }

    closeCanvas() {
      this.el.wsLayout?.classList.remove('canvas-open');
    }

    _updateCanvasPreview(code, lang) {
      const iframe = this.el.wsCanvasPreview;
      if (!iframe) return;
      if (lang === 'svg') {
        iframe.srcdoc = `<!DOCTYPE html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#faf9f7;">${code}</body></html>`;
      } else {
        iframe.srcdoc = code;
      }
    }

    setCanvasMode(mode) {
      const isPreview = mode === 'preview';
      this.el.wsCanvasEditor.classList.toggle('hidden', isPreview);
      this.el.wsCanvasPreview.classList.toggle('hidden', !isPreview);
      this.el.wsCanvasModeSwitch.querySelectorAll('.ws-canvas-mode-btn').forEach((b) => {
        const active = b.dataset.canvasMode === mode;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      if (isPreview) {
        this._updateCanvasPreview(this.el.wsCanvasEditor.value, this.canvasLang || 'html');
      }
      requestAnimationFrame(() => this.syncCanvasModePill());
    }

    syncCanvasModePill() {
      const sw = this.el.wsCanvasModeSwitch;
      const pill = this.el.wsCanvasModePill;
      if (!sw || !pill || sw.classList.contains('hidden')) return;
      const active = sw.querySelector('.ws-canvas-mode-btn.active');
      if (!active || active.offsetWidth === 0) return;
      pill.style.width = `${active.offsetWidth}px`;
      pill.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
      sw.classList.add('pill-ready');
    }

    downloadCanvas() {
      const content = this.el.wsCanvasEditor.value || '';
      const filename = this.canvasFilename || 'chimera-canvas.txt';
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    renderSlashMenu(commands, activeIdx = 0) {
      const menu = this.el.wsSlashMenu;
      const pill = this.el.wsSlashPill;
      if (!menu) return;
      menu.replaceChildren();
      if (pill) menu.appendChild(pill);
      if (!commands.length) {
        menu.classList.remove('open', 'pill-ready');
        return;
      }
      commands.forEach((c, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'option';
        btn.className = `ws-slash-item${idx === activeIdx ? ' active' : ''}`;
        btn.dataset.slashCmd = c.cmd;
        btn.setAttribute('aria-selected', String(idx === activeIdx));

        const cmdSpan = document.createElement('span');
        cmdSpan.className = 'ws-slash-cmd';
        cmdSpan.textContent = c.cmd;

        const descSpan = document.createElement('span');
        descSpan.className = 'ws-slash-desc';
        descSpan.textContent = c.desc;

        btn.append(cmdSpan, descSpan);
        menu.appendChild(btn);
      });
      menu.classList.add('open');
      requestAnimationFrame(() => this.syncSlashPill());
    }

    syncSlashPill(targetEl = null) {
      const menu = this.el.wsSlashMenu;
      const pill = this.el.wsSlashPill;
      if (!menu || !pill) return;
      const active = targetEl || menu.querySelector('.ws-slash-item.active') || menu.querySelector('.ws-slash-item');
      if (!active || active.offsetHeight === 0) return;
      pill.style.height = `${active.offsetHeight}px`;
      pill.style.transform = `translate3d(0, ${active.offsetTop}px, 0)`;
      menu.classList.add('pill-ready');
    }

    renderPharmaMenu() {
      const menu = this.el.wsPharmaMenu;
      const pill = this.el.wsPharmaPill;
      if (!menu) return;
      menu.replaceChildren();
      if (pill) menu.appendChild(pill);
      for (const p of PHARMA_PRESETS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'option';
        btn.className = 'ws-pharma-item';
        btn.dataset.pharmaId = p.id;
        const title = document.createElement('span');
        title.className = 'ws-pharma-item-title';
        title.textContent = p.title;
        const tag = document.createElement('span');
        tag.className = 'ws-pharma-item-tag';
        tag.textContent = p.tag;
        btn.append(title, tag);
        menu.appendChild(btn);
      }
    }

    syncPharmaPill(targetEl = null) {
      const menu = this.el.wsPharmaMenu;
      const pill = this.el.wsPharmaPill;
      if (!menu || !pill) return;
      const active = targetEl || menu.querySelector('.ws-pharma-item');
      if (!active || active.offsetHeight === 0) return;
      pill.style.height = `${active.offsetHeight}px`;
      pill.style.transform = `translate3d(0, ${active.offsetTop}px, 0)`;
      menu.classList.add('pill-ready');
    }

    syncPharmaDirection() {
      const wrap = this.el.wsPharmaDrop;
      const btn = this.el.wsPharmaBtn;
      if (!wrap || !btn) return;
      const rect = btn.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      wrap.classList.toggle('open-down', spaceBelow >= 300 || spaceBelow > spaceAbove);
    }

    syncNavPill() {
      const list = this.el.sidebarNavList;
      const pill = this.el.navActivePill;
      if (!list || !pill) return;
      const active = list.querySelector('.nav-item.active');
      if (!active || active.offsetHeight === 0) return;
      pill.style.height = `${active.offsetHeight}px`;
      pill.style.transform = `translate3d(0, ${active.offsetTop}px, 0)`;
      list.classList.add('pill-ready');
    }

    syncDashRangePill() {
      const sw = this.el.dashRangeSwitch;
      const pill = this.el.dashRangePill;
      if (!sw || !pill) return;
      const active = sw.querySelector('.dash-range-btn.active');
      if (!active || active.offsetWidth === 0) return;
      pill.style.width = `${active.offsetWidth}px`;
      pill.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
      sw.classList.add('pill-ready');
    }

    syncWsDropPill(targetEl = null) {
      const menu = this.el.wsModelDropMenu;
      const pill = this.el.wsModelDropPill;
      if (!menu || !pill) return;
      const btn = targetEl || menu.querySelector('.ws-model-opt.active') || menu.querySelector('.ws-model-opt');
      if (!btn || btn.offsetHeight === 0) return;
      pill.style.height = `${btn.offsetHeight}px`;
      pill.style.transform = `translate3d(0, ${btn.offsetTop}px, 0)`;
      menu.classList.add('pill-ready');
    }

    syncGwRouterPill() {
      const sw = this.el.gwRouterSwitch;
      const ind = this.el.gwRouterIndicator;
      if (!sw || !ind) return;
      const active = sw.querySelector('.gw-router-btn.active');
      if (!active || active.offsetWidth === 0) return;
      ind.style.width = `${active.offsetWidth}px`;
      ind.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
      sw.classList.add('pill-ready');
    }

    renderHealth() {
      // Bottom sidebar Ollama status card removed for a cleaner rail.
    }

    renderDashboard(data) {
      // Top 4 crisp KPI cards (100% real SQLite counts).
      this.el.kpiRequests.textContent = String(data.total_requests ?? 0);
      this.el.kpiRequestsNote.textContent = `${data.enforced_policies ?? 0}/${data.total_policies ?? 0} policies enforced`;

      const avgMs = data.avg_latency_ms;
      this.el.kpiAvgLatency.textContent = avgMs !== null && avgMs !== undefined
        ? (avgMs >= 1000 ? `${(avgMs / 1000).toFixed(2)}s` : `${avgMs} ms`)
        : '—';
      this.el.kpiLatencyNote.textContent = avgMs ? 'Average completed latency' : 'No completed requests yet';

      const maskedCount = Number(data.masked_requests || 0);
      this.el.kpiMasked.textContent = String(maskedCount);
      this.el.kpiMaskedNote.textContent = maskedCount ? 'PII redacted before send' : 'No PII masked yet';
      this.el.kpiMaskedNote.className = `kpi-note ${maskedCount ? 'warn' : ''}`;

      const blockedCount = Number(data.blocked_requests || 0);
      this.el.kpiBlocked.textContent = String(blockedCount);
      this.el.kpiBlockedNote.textContent = blockedCount ? 'Blocked by active policy' : '0 policy blocks';
      this.el.kpiBlockedNote.className = `kpi-note ${blockedCount ? 'warn' : 'good'}`;

      // Live status strip.
      const online = Boolean(data.ollama_online);
      this.el.dashOllamaDot.className = `status-dot ${online ? 'online' : 'offline'}`;
      this.el.dashOllamaStatus.textContent = online ? 'Ollama: Online' : 'Ollama: Offline';
      const loaded = data.loaded_models || [];
      this.el.dashLoadedModel.textContent = loaded.length ? loaded.join(', ') : 'Idle';
      this.el.dashQueueState.textContent = 'Idle';
      this.el.kpiScore.textContent = String(data.installed_count ?? 0);
      this.el.kpiScoreTotal.textContent = `/ ${data.models_txt_count ?? 0}`;

      // Grouped time-series activity bar chart (Today | 7 Days | 30 Days).
      this.renderActivityChart(data.activity_events || [], this.dashRange || '7d');

      // Recent Requests table directly below the chart.
      const reqBody = this.el.recentRequestsBody;
      reqBody.replaceChildren();
      const recent = data.recent_requests || [];
      if (!recent.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.style.textAlign = 'center';
        td.style.color = 'var(--ink-3)';
        td.textContent = 'No requests recorded yet.';
        tr.appendChild(td);
        reqBody.appendChild(tr);
      } else {
        for (const r of recent) {
          const tr = document.createElement('tr');

          const tdTime = document.createElement('td');
          tdTime.textContent = String(r.timestamp || '').replace('T', ' ').slice(0, 19);

          const tdModel = document.createElement('td');
          const mc = document.createElement('code');
          mc.textContent = r.model_name || '—';
          tdModel.appendChild(mc);

          const tdCat = document.createElement('td');
          tdCat.textContent = r.data_category || 'General';

          const tdAct = document.createElement('td');
          const dec = r.policy_decision || 'Allowed';
          const pill = document.createElement('span');
          pill.className = `pill ${dec === 'Blocked' ? 'danger' : (dec === 'Masked' || dec === 'Monitored') ? 'warn' : 'sov'}`;
          pill.textContent = dec;
          tdAct.appendChild(pill);

          const tdLat = document.createElement('td');
          const lc = document.createElement('code');
          const lms = Number(r.latency_ms || 0);
          lc.textContent = lms >= 1000 ? `${(lms / 1000).toFixed(2)}s` : `${lms} ms`;
          tdLat.appendChild(lc);

          tr.append(tdTime, tdModel, tdCat, tdAct, tdLat);
          reqBody.appendChild(tr);
        }
      }

      // Host Hardware Snapshot tiles at the bottom.
      const t = data.telemetry || {};
      const hwBody = this.el.hostTelemetryBody;
      hwBody.replaceChildren();
      const hwItems = [
        ['CPU', `${(t.cpu_model || 'Unknown').replace('Intel(R) Core(TM) ', '').replace(' CPU', '')} (${t.cpu_threads || 0}T)`],
        ['RAM Free / Total', `${t.ram_available_gb ?? 0} GB / ${t.ram_total_gb ?? 0} GB`],
        ['Disk Free / Total', `${t.disk_free_gb ?? 0} GB / ${t.disk_total_gb ?? 0} GB`],
        ['Runtime Status', data.ollama_online ? 'Active' : 'Offline'],
      ];
      for (const [k, v] of hwItems) {
        const tile = document.createElement('div');
        tile.className = 'hw-tile';
        const kl = document.createElement('div');
        kl.className = 'hw-tile-label';
        kl.textContent = k;
        const vl = document.createElement('div');
        vl.className = 'hw-tile-val';
        vl.textContent = v;
        tile.append(kl, vl);
        hwBody.appendChild(tile);
      }

      // Git sync pill inside Dependencies toolbar.
      const hookOk = t.git_hooks_path === '.githooks';
      this.el.depGitSyncPill.className = `pill ${hookOk ? 'sov' : 'warn'}`;
      this.el.depGitSyncPill.textContent = `Git: ${t.git_branch || 'unknown'} · ${hookOk ? 'hook active' : 'hook off'}`;

      // Measured model activity mini-rows inside Model Gateway right panel.
      const actBody = this.el.criticalServicesBody;
      actBody.replaceChildren();
      const activity = data.model_activity || [];
      if (!activity.length) {
        actBody.textContent = 'No requests logged yet.';
      } else {
        for (const m of activity) {
          const row = document.createElement('div');
          row.className = 'gw-mini-row';
          const code = document.createElement('code');
          code.style.fontSize = '11.5px';
          code.style.overflow = 'hidden';
          code.style.textOverflow = 'ellipsis';
          code.style.whiteSpace = 'nowrap';
          code.textContent = m.model_name;
          const span = document.createElement('span');
          span.style.fontSize = '11px';
          span.style.color = 'var(--ink-2)';
          span.style.whiteSpace = 'nowrap';
          span.textContent = `${m.requests} req · ${m.avg_latency_ms !== null ? `${m.avg_latency_ms} ms` : '—'}`;
          row.append(code, span);
          actBody.appendChild(row);
        }
      }
    }

    renderActivityChart(events, range = '7d') {
      this.dashRange = range;
      const chart = this.el.trafficChart;
      if (!chart) return;
      chart.replaceChildren();

      const subMap = {
        today: 'Hourly served vs blocked requests for today',
        '7d': 'Grouped served vs blocked requests over the last 7 days',
        '30d': 'Daily served vs blocked requests over the last 30 days',
      };
      if (this.el.dashChartSub) {
        this.el.dashChartSub.textContent = subMap[range] || subMap['7d'];
      }
      if (this.el.dashRangeSwitch) {
        this.el.dashRangeSwitch.querySelectorAll('.dash-range-btn').forEach((b) => {
          const active = b.dataset.range === range;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        requestAnimationFrame(() => this.syncDashRangePill());
      }

      const now = new Date();
      const pad2 = (n) => String(n).padStart(2, '0');
      const dayKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const shortDate = (d) => `${months[d.getMonth()]} ${d.getDate()}`;

      let buckets = [];
      if (range === 'today') {
        const todayStr = dayKey(now);
        // 12 crisp 2-hour buckets across the day (00h..22h).
        buckets = Array.from({ length: 12 }, (_, i) => {
          const h = i * 2;
          return {
            key: h,
            label: `${pad2(h)}:00`,
            fullLabel: `${pad2(h)}:00–${pad2(h + 2)}:00`,
            served: 0,
            blocked: 0,
            isToday: now.getHours() >= h && now.getHours() < h + 2,
          };
        });
        for (const ev of events) {
          const dt = new Date(ev.timestamp);
          if (Number.isNaN(dt.getTime()) || dayKey(dt) !== todayStr) continue;
          const idx = Math.min(11, Math.floor(dt.getHours() / 2));
          if (ev.blocked) buckets[idx].blocked += 1;
          else buckets[idx].served += 1;
        }
      } else {
        const days = range === '30d' ? 30 : 7;
        const map = new Map();
        for (let i = days - 1; i >= 0; i -= 1) {
          const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
          const k = dayKey(d);
          const showLabel = days === 7 || i % 5 === 0 || i === 0;
          const b = {
            key: k,
            label: showLabel ? shortDate(d) : '',
            fullLabel: shortDate(d),
            served: 0,
            blocked: 0,
            isToday: i === 0,
          };
          buckets.push(b);
          map.set(k, b);
        }
        for (const ev of events) {
          const dt = new Date(ev.timestamp);
          if (Number.isNaN(dt.getTime())) continue;
          const b = map.get(dayKey(dt));
          if (!b) continue;
          if (ev.blocked) b.blocked += 1;
          else b.served += 1;
        }
      }

      // Compute clean integer Y-axis ticks (0, 2, 4, 6...).
      const rawMax = Math.max(0, ...buckets.map((b) => Math.max(b.served, b.blocked)));
      let step = 2;
      if (rawMax > 6 && rawMax <= 12) step = 3;
      else if (rawMax > 12 && rawMax <= 20) step = 5;
      else if (rawMax > 20) step = Math.ceil(rawMax / 4 / 5) * 5;
      const yMax = Math.max(4, Math.ceil(Math.max(rawMax, 1) / step) * step);
      const ticks = [];
      for (let v = yMax; v >= 0; v -= step) ticks.push(v);

      const yAxis = document.createElement('div');
      yAxis.className = 'ts-y-axis';
      for (const t of ticks) {
        const span = document.createElement('span');
        span.textContent = String(t);
        yAxis.appendChild(span);
      }

      const plotArea = document.createElement('div');
      plotArea.className = 'ts-plot-area';

      const gridLayer = document.createElement('div');
      gridLayer.className = 'ts-grid-layer';
      for (let i = 0; i < ticks.length; i += 1) {
        const line = document.createElement('div');
        line.className = 'ts-grid-line';
        gridLayer.appendChild(line);
      }

      const barsRow = document.createElement('div');
      barsRow.className = 'ts-bars-row';
      barsRow.style.gridTemplateColumns = `repeat(${buckets.length}, minmax(0, 1fr))`;

      const barElements = [];
      for (const b of buckets) {
        const group = document.createElement('div');
        group.className = `ts-group${b.isToday ? ' is-today' : ''}`;

        const tooltip = document.createElement('div');
        tooltip.className = 'ts-tooltip';
        tooltip.textContent = `${b.fullLabel} · ${b.served} served · ${b.blocked} blocked`;

        const pair = document.createElement('div');
        pair.className = 'ts-pair';

        const servedBar = document.createElement('div');
        servedBar.className = `ts-bar served${b.served === 0 ? ' empty' : ''}`;
        const servedPct = b.served > 0 ? Math.max(4, (b.served / yMax) * 100) : 0;

        const blockedBar = document.createElement('div');
        blockedBar.className = `ts-bar blocked${b.blocked === 0 ? ' empty' : ''}`;
        const blockedPct = b.blocked > 0 ? Math.max(4, (b.blocked / yMax) * 100) : 0;

        pair.append(servedBar, blockedBar);

        const labelEl = document.createElement('div');
        labelEl.className = 'ts-x-label';
        labelEl.textContent = b.label;

        group.append(tooltip, pair, labelEl);
        barsRow.appendChild(group);

        if (b.served > 0) barElements.push({ el: servedBar, pct: servedPct });
        if (b.blocked > 0) barElements.push({ el: blockedBar, pct: blockedPct });
      }

      plotArea.append(gridLayer, barsRow);
      chart.append(yAxis, plotArea);

      // Animate bar heights smoothly on next frame.
      requestAnimationFrame(() => {
        for (const item of barElements) {
          item.el.style.height = `${item.pct}%`;
        }
      });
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
      const cleanModels = this._dedupeModels(models);
      const q = (query || '').trim().toLowerCase();
      const filtered = cleanModels.filter((m) => !q || m.name.toLowerCase().includes(q) || m.location.toLowerCase().includes(q));
      const list = filtered.length ? filtered : cleanModels;

      // Model Gateway dropdown (safe DOM APIs, zero innerHTML).
      const gwSelect = this.el.gatewayModelSelect;
      gwSelect.replaceChildren();
      const autoOptGw = document.createElement('option');
      autoOptGw.value = 'auto';
      autoOptGw.textContent = 'Auto (Smart Router)';
      autoOptGw.selected = activeModelName === 'auto';
      gwSelect.appendChild(autoOptGw);
      for (const m of list) {
        const opt = document.createElement('option');
        opt.value = m.name;
        const meta = m.installed ? `${m.size_gb || 0} GB · ${m.loaded ? 'Loaded' : 'Installed'}` : 'Not pulled';
        opt.textContent = `${m.name} (${meta})`;
        opt.selected = m.name === activeModelName;
        gwSelect.appendChild(opt);
      }

      // AI Workspace animated custom model dropdown (opens downward with short crisp tags).
      const roleHints = {
        'llama3.2:3b': 'Fast daily chat',
        'qwen3.5:4b': 'Code & SQL',
        'deepseek-r1:1.5b': 'Math & logic',
        'mistral:7b': 'Detailed answers',
      };
      const chatModels = cleanModels.filter((m) => !/embed/i.test(m.name));
      const dropMenu = this.el.wsModelDropMenu;
      const dropLabel = this.el.wsModelDropLabel;
      if (dropLabel) {
        dropLabel.textContent = activeModelName === 'auto' ? 'Auto' : activeModelName;
      }
      if (dropMenu) {
        const pill = this.el.wsModelDropPill;
        dropMenu.replaceChildren();
        if (pill) dropMenu.appendChild(pill);
        const items = [
          {
            value: 'auto',
            name: 'Auto (Smart Router)',
            desc: 'Picks best model',
          },
          ...chatModels.map((m) => ({
            value: m.name,
            name: m.name,
            desc: roleHints[m.name] || (m.installed ? 'Ready' : 'Not installed'),
          })),
        ];
        for (const item of items) {
          const isActive = item.value === activeModelName;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.setAttribute('role', 'option');
          btn.setAttribute('aria-selected', String(isActive));
          btn.className = `ws-model-opt${isActive ? ' active' : ''}`;
          btn.dataset.wsModel = item.value;

          const info = document.createElement('div');
          info.className = 'ws-model-opt-info';
          const nameEl = document.createElement('span');
          nameEl.className = 'ws-model-opt-name';
          nameEl.textContent = item.name;
          const descEl = document.createElement('span');
          descEl.className = 'ws-model-opt-desc';
          descEl.textContent = item.desc;
          info.append(nameEl, descEl);

          btn.appendChild(info);
          if (isActive) {
            const check = document.createElement('span');
            check.className = 'ws-model-opt-check';
            check.textContent = '✓';
            btn.appendChild(check);
          }
          dropMenu.appendChild(btn);
        }
        requestAnimationFrame(() => this.syncWsDropPill());
      }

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
              `<span class="role-pill ${esc(tone)}">${esc(m.role_label || 'Ready')}</span>` +
              `<span>${m.installed ? `${esc(m.size_gb)} GB on disk` : 'Not on disk'}</span>` +
            '</div>' +
            '<div class="model-why-label">Why load this model?</div>' +
            `<p class="model-why-text">${esc(m.why_load || m.notes || 'Available for inference.')}</p>` +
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

    renderWorkspaceHistory(sessions, activeSessionId, query = '') {
      const container = this.el.wsHistoryList;
      const pill = this.el.wsHistoryPill;
      container.replaceChildren();
      if (pill) container.appendChild(pill);
      const q = String(query || '').trim().toLowerCase();
      const filtered = sessions.filter((s) => !q || String(s.title || '').toLowerCase().includes(q));
      if (!filtered.length) {
        container.classList.remove('pill-ready');
        const empty = document.createElement('div');
        empty.className = 'card-sub';
        empty.style.padding = '8px 6px';
        empty.textContent = sessions.length ? 'No matching chats.' : 'Your saved Workspace chats will appear here.';
        container.appendChild(empty);
        return;
      }

      const pinned = filtered.filter((s) => s.pinned);
      const recent = filtered.filter((s) => !s.pinned);

      const appendSection = (labelText, items) => {
        if (!items.length) return;
        const lbl = document.createElement('div');
        lbl.className = 'ws-history-section-label';
        lbl.textContent = labelText;
        container.appendChild(lbl);

        for (const s of items) {
          const row = document.createElement('div');
          row.className = `ws-history-item${s.id === activeSessionId ? ' active' : ''}`;
          row.dataset.wsSession = s.id;
          row.setAttribute('role', 'button');
          row.tabIndex = 0;

          const title = document.createElement('span');
          title.className = 'ws-history-title';
          title.textContent = s.title;

          const acts = document.createElement('span');
          acts.className = 'ws-history-actions';

          const pinBtn = document.createElement('button');
          pinBtn.className = `ws-hist-act-btn${s.pinned ? ' pinned' : ''}`;
          pinBtn.dataset.wsPin = s.id;
          pinBtn.type = 'button';
          pinBtn.title = s.pinned ? 'Unpin chat' : 'Pin chat';
          pinBtn.setAttribute('aria-label', pinBtn.title);
          pinBtn.appendChild(this._makeSvgIcon([
            { tag: 'path', attrs: { d: 'M12 17v5' } },
            { tag: 'path', attrs: { d: 'M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z' } },
          ], 12));

          const renBtn = document.createElement('button');
          renBtn.className = 'ws-hist-act-btn';
          renBtn.dataset.wsRename = s.id;
          renBtn.type = 'button';
          renBtn.title = 'Rename chat';
          renBtn.setAttribute('aria-label', 'Rename chat');
          renBtn.appendChild(this._makeSvgIcon([
            { tag: 'path', attrs: { d: 'M12 20h9' } },
            { tag: 'path', attrs: { d: 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z' } },
          ], 12));

          const delBtn = document.createElement('button');
          delBtn.className = 'ws-hist-act-btn danger';
          delBtn.dataset.wsDel = s.id;
          delBtn.type = 'button';
          delBtn.title = 'Delete chat';
          delBtn.setAttribute('aria-label', 'Delete chat');
          delBtn.appendChild(this._makeSvgIcon([
            { tag: 'path', attrs: { d: 'M3 6h18' } },
            { tag: 'path', attrs: { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6' } },
            { tag: 'path', attrs: { d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' } },
          ], 12));

          acts.append(pinBtn, renBtn, delBtn);
          row.append(title, acts);
          container.appendChild(row);
        }
      };

      appendSection('Pinned', pinned);
      appendSection('Recent Chats', recent);
      requestAnimationFrame(() => this.syncWsHistoryPill());
    }

    renderWorkspaceFiles(files) {
      const container = this.el.wsFileChips;
      container.replaceChildren();
      if (!files.length) {
        container.classList.add('hidden');
        return;
      }
      container.classList.remove('hidden');
      for (const f of files) {
        const chip = document.createElement('span');
        chip.className = 'ws-file-chip';

        const nameEl = document.createElement('span');
        nameEl.textContent = f.name;

        const sizeEl = document.createElement('span');
        sizeEl.style.color = 'var(--ink-3)';
        sizeEl.style.fontWeight = '500';
        sizeEl.textContent = `${Math.max(1, Math.round(f.size / 1024))} KB`;

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.dataset.removeFile = f.id;
        rmBtn.setAttribute('aria-label', `Remove ${f.name}`);
        rmBtn.textContent = '×';

        chip.append(nameEl, sizeEl, rmBtn);
        container.appendChild(chip);
      }
    }

    _renderUserBubbleContent(rawText, container) {
      container.replaceChildren();
      const normalized = String(rawText || '').replaceAll('\r\n', '\n');
      const parts = normalized.split(/```/);
      for (let i = 0; i < parts.length; i += 1) {
        if (i % 2 === 1) {
          const nl = parts[i].indexOf('\n');
          const lang = (nl >= 0 ? parts[i].slice(0, nl).trim() : 'text') || 'text';
          const codeStr = (nl >= 0 ? parts[i].slice(nl + 1) : parts[i]).replace(/\n$/, '');
          const block = document.createElement('div');
          block.className = 'user-code-block';
          const head = document.createElement('div');
          head.className = 'user-code-lang';
          head.textContent = lang;
          const pre = document.createElement('pre');
          const codeEl = document.createElement('code');
          codeEl.textContent = codeStr;
          pre.appendChild(codeEl);
          block.append(head, pre);
          container.appendChild(block);
        } else {
          const trimmed = parts[i].replace(/^\n+|\n+$/g, '');
          if (!trimmed) continue;
          const p = document.createElement('p');
          p.className = 'user-text-line';
          p.textContent = trimmed;
          container.appendChild(p);
        }
      }
    }

    _timeGreeting() {
      const h = new Date().getHours();
      if (h < 12) return 'Good morning';
      if (h < 17) return 'Afternoon';
      return 'Evening';
    }

    _createTypingDots() {
      const wrap = document.createElement('div');
      wrap.className = 'typing-dots';
      for (let i = 0; i < 3; i += 1) wrap.appendChild(document.createElement('span'));
      return wrap;
    }

    renderWorkspaceChat(messages, activeModel, isBusy) {
      const isEmpty = !messages.length;
      this.el.wsMain.classList.toggle('is-empty', isEmpty);
      const thread = this.el.wsChatThread;
      thread.replaceChildren();

      this.el.wsSendBtn.disabled = isBusy;
      this.el.wsSendBtn.classList.toggle('hidden', isBusy);
      this.el.wsStopBtn.classList.toggle('hidden', !isBusy);

      if (isEmpty) {
        const welcome = document.createElement('div');
        welcome.className = 'ws-welcome';
        const row = document.createElement('div');
        row.className = 'ws-greeting-row';
        const img = document.createElement('img');
        img.src = LOGO_SRC;
        img.alt = 'Chimera logo';
        const h2 = document.createElement('h2');
        h2.textContent = `${this._timeGreeting()}, Chimera`;
        row.append(img, h2);
        welcome.appendChild(row);
        thread.appendChild(welcome);
        return;
      }

      messages.forEach((m, idx) => {
        const row = document.createElement('div');
        row.className = m.role === 'user' ? 'msg-row user' : 'msg-row';
        row.dataset.wsMsgIdx = String(idx);
        // Play entry animation only ONCE when a message is newly appended.
        if (m._animateOnce) {
          m._animateOnce = false;
          row.classList.add('ws-msg-enter');
          row.addEventListener('animationend', () => row.classList.remove('ws-msg-enter'), { once: true });
        }

        if (m.role === 'user') {
          if (this.editingUserIdx === idx) {
            const editCard = document.createElement('div');
            editCard.className = 'ws-edit-card';
            const ta = document.createElement('textarea');
            ta.className = 'ws-edit-textarea';
            ta.value = m.display || m.content;
            ta.rows = Math.min(6, Math.max(2, ta.value.split('\n').length));
            ta.dataset.editTa = String(idx);
            const editActs = document.createElement('div');
            editActs.className = 'ws-edit-actions';
            const cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'btn-secondary btn-sm';
            cancelBtn.dataset.editCancel = '1';
            cancelBtn.textContent = 'Cancel';
            const saveBtn = document.createElement('button');
            saveBtn.type = 'button';
            saveBtn.className = 'btn-primary btn-sm';
            saveBtn.dataset.editSend = String(idx);
            saveBtn.textContent = 'Send';
            editActs.append(cancelBtn, saveBtn);
            editCard.append(ta, editActs);
            row.appendChild(editCard);
            thread.appendChild(row);
            requestAnimationFrame(() => ta.focus());
            return;
          }

          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'ws-user-edit-btn';
          editBtn.dataset.wsEdit = String(idx);
          editBtn.title = 'Edit prompt';
          editBtn.setAttribute('aria-label', 'Edit prompt');
          editBtn.disabled = isBusy;
          editBtn.appendChild(this._makeSvgIcon([
            { tag: 'path', attrs: { d: 'M12 20h9' } },
            { tag: 'path', attrs: { d: 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z' } },
          ], 14));

          const bubble = document.createElement('div');
          bubble.className = 'msg-bubble-user';
          this._renderUserBubbleContent(m.display || m.content, bubble);
          row.append(editBtn, bubble);
          thread.appendChild(row);
          return;
        }

        // Clean minimal assistant response (no avatar, no Chimera/model/Local/ms header).
        const bubble = document.createElement('div');
        bubble.className = 'ws-reply-clean';

        // Collapsible thinking accordion for <think> blocks / deepseek-r1 & /think.
        const thinkSlot = document.createElement('div');
        thinkSlot.dataset.wsThinkSlot = String(idx);
        this._syncThinkSlot(thinkSlot, m, idx);
        bubble.appendChild(thinkSlot);

        const bodyWrap = document.createElement('div');
        bodyWrap.dataset.wsBodySlot = String(idx);
        const cleanText = String(m.content || '').replace(/^\s*_Generation stopped\.?_\s*$/i, '').trim();
        const isStopped = Boolean(m.stopped) || /^\s*_Generation stopped\.?_\s*$/i.test(String(m.content || ''));

        if (m.pending && !cleanText && !m.thinking) {
          bodyWrap.appendChild(this._createTypingDots());
        } else if (cleanText) {
          this.elucidator.renderToElement(cleanText, bodyWrap);
        }
        if (isStopped) {
          const chip = document.createElement('div');
          chip.className = 'ws-stopped-chip';
          chip.textContent = 'Generation stopped';
          bodyWrap.appendChild(chip);
        }
        bubble.appendChild(bodyWrap);

        const versions = Array.isArray(m.versions) ? m.versions : [];
        const hasVersions = versions.length > 1;
        const activeVer = Number.isInteger(m.activeVersion) ? m.activeVersion : Math.max(0, versions.length - 1);

        if (!m.pending && (cleanText || isStopped || hasVersions)) {
          const actions = document.createElement('div');
          actions.className = 'ws-reply-actions';

          if (hasVersions) {
            const vWrap = document.createElement('div');
            vWrap.className = 'ws-version-switcher';
            const prevBtn = document.createElement('button');
            prevBtn.type = 'button';
            prevBtn.className = 'ws-version-btn';
            prevBtn.dataset.wsVerNav = 'prev';
            prevBtn.dataset.wsIdx = String(idx);
            prevBtn.disabled = activeVer <= 0;
            prevBtn.title = 'Previous response';
            prevBtn.textContent = '‹';

            const vLbl = document.createElement('span');
            vLbl.className = 'ws-version-label';
            vLbl.textContent = `${activeVer + 1} / ${versions.length}`;

            const nextBtn = document.createElement('button');
            nextBtn.type = 'button';
            nextBtn.className = 'ws-version-btn';
            nextBtn.dataset.wsVerNav = 'next';
            nextBtn.dataset.wsIdx = String(idx);
            nextBtn.disabled = activeVer >= versions.length - 1;
            nextBtn.title = 'Next response';
            nextBtn.textContent = '›';

            vWrap.append(prevBtn, vLbl, nextBtn);
            actions.appendChild(vWrap);
          }

          // 1. Copy
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'ws-icon-action';
          copyBtn.dataset.wsCopy = String(idx);
          copyBtn.title = 'Copy reply';
          copyBtn.setAttribute('aria-label', 'Copy reply');
          copyBtn.appendChild(this._makeSvgIcon([
            { tag: 'rect', attrs: { x: 9, y: 9, width: 13, height: 13, rx: 2, ry: 2 } },
            { tag: 'path', attrs: { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' } },
          ]));

          // 2. Read Aloud / Speaker
          const speakBtn = document.createElement('button');
          speakBtn.type = 'button';
          speakBtn.className = `ws-icon-action${this.speakingIdx === idx ? ' speaking' : ''}`;
          speakBtn.dataset.wsSpeak = String(idx);
          speakBtn.title = this.speakingIdx === idx ? 'Stop reading' : 'Read aloud';
          speakBtn.setAttribute('aria-label', speakBtn.title);
          speakBtn.appendChild(this._makeSvgIcon([
            { tag: 'polygon', attrs: { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' } },
            { tag: 'path', attrs: { d: 'M15.54 8.46a5 5 0 0 1 0 7.07' } },
            { tag: 'path', attrs: { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' } },
          ]));

          // 3. Thumbs Up
          const upBtn = document.createElement('button');
          upBtn.type = 'button';
          upBtn.className = `ws-icon-action${m.rating === 'up' ? ' active' : ''}`;
          upBtn.dataset.wsVote = 'up';
          upBtn.dataset.wsIdx = String(idx);
          upBtn.title = 'Good response';
          upBtn.setAttribute('aria-label', 'Good response');
          upBtn.setAttribute('aria-pressed', String(m.rating === 'up'));
          upBtn.appendChild(this._makeSvgIcon([
            { tag: 'path', attrs: { d: 'M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z' } },
            { tag: 'path', attrs: { d: 'M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3' } },
          ]));

          // 4. Thumbs Down
          const downBtn = document.createElement('button');
          downBtn.type = 'button';
          downBtn.className = `ws-icon-action${m.rating === 'down' ? ' active' : ''}`;
          downBtn.dataset.wsVote = 'down';
          downBtn.dataset.wsIdx = String(idx);
          downBtn.title = 'Needs improvement';
          downBtn.setAttribute('aria-label', 'Needs improvement');
          downBtn.setAttribute('aria-pressed', String(m.rating === 'down'));
          downBtn.appendChild(this._makeSvgIcon([
            { tag: 'path', attrs: { d: 'M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3H10z' } },
            { tag: 'path', attrs: { d: 'M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17' } },
          ]));

          // 5. Regenerate
          const regenBtn = document.createElement('button');
          regenBtn.type = 'button';
          regenBtn.className = 'ws-icon-action';
          regenBtn.dataset.wsRegen = String(idx);
          regenBtn.disabled = isBusy;
          regenBtn.title = 'Regenerate reply';
          regenBtn.setAttribute('aria-label', 'Regenerate reply');
          regenBtn.appendChild(this._makeSvgIcon([
            { tag: 'polyline', attrs: { points: '23 4 23 10 17 10' } },
            { tag: 'path', attrs: { d: 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10' } },
          ]));

          actions.append(copyBtn, speakBtn, upBtn, downBtn, regenBtn);
          if (m.traceId) {
            const traceBtn = document.createElement('button');
            traceBtn.type = 'button';
            traceBtn.className = 'ws-chain-link-btn';
            traceBtn.dataset.openTrace = String(m.traceId);
            traceBtn.textContent = 'View in Pharma Graph →';
            actions.appendChild(traceBtn);
          }
          bubble.appendChild(actions);
        }

        row.appendChild(bubble);
        thread.appendChild(row);
      });

      thread.scrollTop = thread.scrollHeight;
    }

    _syncThinkSlot(slot, m, idx) {
      if (!slot) return;
      if (!m.thinking) {
        slot.replaceChildren();
        return;
      }
      let thinkBox = slot.querySelector('.ws-think-box');
      if (!thinkBox) {
        thinkBox = document.createElement('div');
        thinkBox.className = 'ws-think-box';
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'ws-think-toggle';
        toggle.dataset.toggleThink = String(idx);
        const chev = this._makeSvgIcon([{ tag: 'polyline', attrs: { points: '9 18 15 12 9 6' } }], 13);
        chev.classList.add('ws-think-chevron');
        const lbl = document.createElement('span');
        lbl.dataset.thinkLabel = '1';
        toggle.append(chev, lbl);
        const body = document.createElement('div');
        body.className = 'ws-think-body';
        thinkBox.append(toggle, body);
        slot.replaceChildren(thinkBox);
      }
      thinkBox.classList.toggle('open', Boolean(m.thinkOpen));
      const lbl = thinkBox.querySelector('[data-think-label]');
      if (lbl) {
        lbl.textContent = m.thinkingLive
          ? 'Thinking…'
          : `Thought for ${Math.max(1, Math.round(m.thoughtSec || 1))}s`;
      }
      const body = thinkBox.querySelector('.ws-think-body');
      if (body && body.textContent !== m.thinking) {
        body.textContent = m.thinking;
      }
    }

    // Update ONLY the active assistant message node in-place (zero flicker, zero fade restarts).
    updateStreamingAssistant(idx, m) {
      const thread = this.el.wsChatThread;
      if (!thread) return;
      const nearBottom = (thread.scrollHeight - thread.scrollTop - thread.clientHeight) < 140;
      const thinkSlot = thread.querySelector(`[data-ws-think-slot="${idx}"]`);
      const bodySlot = thread.querySelector(`[data-ws-body-slot="${idx}"]`);
      if (!bodySlot) return;

      this._syncThinkSlot(thinkSlot, m, idx);
      const cleanText = String(m.content || '').trim();
      if (cleanText) {
        this.elucidator.renderToElement(cleanText, bodySlot);
      } else if (m.pending && !m.thinking) {
        if (!bodySlot.querySelector('.typing-dots')) {
          bodySlot.replaceChildren(this._createTypingDots());
        }
      } else {
        bodySlot.replaceChildren();
      }
      if (nearBottom) {
        thread.scrollTop = thread.scrollHeight;
      }
    }

    renderChat(messages, activeModel, isBusy, lastTrace, ttftMs = null) {
      const container = this.el.chatThread;
      container.replaceChildren();

      this.el.gatewaySendBtn.disabled = isBusy;
      this.el.gatewaySendBtn.textContent = isBusy ? 'Running…' : 'Send';
      this.el.gatewayStopBtn.classList.toggle('hidden', !isBusy);

      if (!messages.length) {
        const empty = document.createElement('div');
        empty.className = 'card-sub';
        empty.textContent = 'Response will appear here.';
        container.appendChild(empty);
        this.el.gwMetricTtft.textContent = '—';
        this.el.gwMetricLatency.textContent = '—';
        this.el.gwMetricTokens.textContent = '—';
        if (this.el.gwMetricCost) this.el.gwMetricCost.textContent = '—';
        return;
      }

      const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
      if (lastAssistant?.pending && !lastAssistant.content) {
        container.appendChild(this._createTypingDots());
      } else if (lastAssistant && lastAssistant.content) {
        this.elucidator.renderToElement(lastAssistant.content, container);
        container.scrollTop = container.scrollHeight;
      }

      if (lastTrace) {
        const ms = Number(lastTrace.latency_ms || 0);
        const pt = Number(lastTrace.prompt_tokens || 0);
        const ct = Number(lastTrace.completion_tokens || 0);
        const total = pt + ct;
        const measuredTtft = ttftMs !== null ? ttftMs : ms;
        this.el.gwMetricTtft.textContent = measuredTtft > 0 ? (measuredTtft >= 1000 ? `${(measuredTtft / 1000).toFixed(2)}s` : `${Math.round(measuredTtft)} ms`) : '—';
        this.el.gwMetricLatency.textContent = ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms} ms`;
        this.el.gwMetricTokens.textContent = total ? `${total} (${pt}/${ct})` : '—';
        if (this.el.gwMetricCost) this.el.gwMetricCost.textContent = '—';
      } else if (isBusy) {
        this.el.gwMetricTtft.textContent = ttftMs !== null ? (ttftMs >= 1000 ? `${(ttftMs / 1000).toFixed(2)}s` : `${Math.round(ttftMs)} ms`) : '…';
        this.el.gwMetricLatency.textContent = '…';
      }
    }

    renderTraceStep(index, detail, state = 'ok') {
      const cards = this.el.tracePanelBody?.querySelectorAll('.trace-step');
      if (!cards || !cards[index]) return;
      const badgeMap = { ok: 'Passed', warn: 'Action', bad: 'Blocked', info: 'Matched', running: 'Live', pending: 'Pending' };
      const safeState = badgeMap[state] ? state : 'ok';
      const card = cards[index];
      card.className = `trace-step ${safeState}`;
      const badge = card.querySelector('.trace-step-badge');
      const det = card.querySelector('.trace-step-detail');
      if (badge) badge.textContent = badgeMap[safeState];
      if (det) det.textContent = detail || '—';
    }

    renderTracePending(isRunning = false) {
      const defaults = [
        { num: '1', title: 'Classified', detail: isRunning ? 'Analyzing prompt sensitivity…' : 'Waiting for request…' },
        { num: '2', title: 'Protected', detail: isRunning ? 'Scanning for PII tokens…' : 'Waiting for request…' },
        { num: '3', title: 'Policy Check', detail: isRunning ? 'Evaluating LOCAL_ONLY rules…' : 'Waiting for request…' },
        { num: '4', title: 'Routed', detail: isRunning ? 'Selecting model…' : 'Waiting for request…' },
        { num: '5', title: 'Logged', detail: isRunning ? 'Saving audit entry…' : 'Waiting for request…' },
      ];
      this.el.traceStatusPill.className = `pill${isRunning ? ' warn' : ''}`;
      this.el.traceStatusPill.textContent = isRunning ? 'Running…' : 'Pending';
      const body = this.el.tracePanelBody;
      body.replaceChildren();
      for (const s of defaults) {
        const card = document.createElement('div');
        card.className = `trace-step ${isRunning ? 'running' : 'pending'}`;
        const head = document.createElement('div');
        head.className = 'trace-step-head';
        const num = document.createElement('span');
        num.className = 'trace-step-num';
        num.textContent = s.num;
        const title = document.createElement('span');
        title.className = 'trace-step-title';
        title.textContent = s.title;
        const badge = document.createElement('span');
        badge.className = 'trace-step-badge';
        badge.textContent = isRunning ? 'Live' : 'Pending';
        head.append(num, title, badge);
        const detail = document.createElement('div');
        detail.className = 'trace-step-detail';
        detail.textContent = s.detail;
        card.append(head, detail);
        body.appendChild(card);
      }
    }

    renderTrace(trace, shortHash = '') {
      if (!trace || !Array.isArray(trace.steps)) {
        this.renderTracePending(false);
        return;
      }
      const labels = ['Classified', 'Protected', 'Policy Check', 'Routed', 'Logged'];
      const badgeMap = { ok: 'Passed', warn: 'Action', bad: 'Blocked', info: 'Matched', pending: 'Pending' };
      const pillState = trace.steps.some((s) => s.state === 'bad') ? 'danger' : trace.steps.some((s) => s.state === 'warn') ? 'warn' : 'sov';
      this.el.traceStatusPill.className = `pill ${pillState}`;
      this.el.traceStatusPill.textContent = pillState === 'danger' ? 'Blocked / Error' : pillState === 'warn' ? 'Masked / Monitored' : 'Passed';

      const body = this.el.tracePanelBody;
      body.replaceChildren();
      labels.forEach((label, idx) => {
        const s = trace.steps[idx] || { detail: 'Pending', state: 'pending' };
        const state = ['ok', 'warn', 'bad', 'info'].includes(s.state) ? s.state : 'pending';
        const card = document.createElement('div');
        card.className = `trace-step ${state}`;
        const head = document.createElement('div');
        head.className = 'trace-step-head';
        const num = document.createElement('span');
        num.className = 'trace-step-num';
        num.textContent = String(idx + 1);
        const title = document.createElement('span');
        title.className = 'trace-step-title';
        title.textContent = label;
        const badge = document.createElement('span');
        badge.className = 'trace-step-badge';
        badge.textContent = badgeMap[state] || 'Done';
        head.append(num, title, badge);
        const detail = document.createElement('div');
        detail.className = 'trace-step-detail';
        let detailText = s.detail || '—';
        if (idx === 4 && shortHash && trace.audit_id) {
          detailText = `#${trace.audit_id} · ${shortHash} logged`;
        }
        detail.textContent = detailText;
        card.append(head, detail);
        body.appendChild(card);
      });
    }

    renderDependencies(deps, selectedId, query) {
      const q = (query || '').trim().toLowerCase();
      const filtered = deps.filter((d) => !q || String(d.name || '').toLowerCase().includes(q) || String(d.layer || '').toLowerCase().includes(q) || String(d.used_by || '').toLowerCase().includes(q));

      const tbody = this.el.depsTableBody;
      tbody.replaceChildren();
      if (!filtered.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 6;
        td.style.textAlign = 'center';
        td.style.color = 'var(--ink-3)';
        td.textContent = 'No matching dependencies.';
        tr.appendChild(td);
        tbody.appendChild(tr);
      } else {
        for (const d of filtered) {
          const riskCls = d.risk === 'High' ? 'danger' : d.risk === 'Medium' ? 'warn' : 'sov';
          const tr = document.createElement('tr');
          tr.className = `clickable${d.id === selectedId ? ' selected' : ''}`;
          tr.dataset.depId = String(d.id);

          const tdName = document.createElement('td');
          const strong = document.createElement('strong');
          strong.textContent = d.name;
          tdName.appendChild(strong);

          const tdLayer = document.createElement('td');
          tdLayer.textContent = d.layer;

          const tdReach = document.createElement('td');
          tdReach.textContent = d.foreign_reach;

          const tdExit = document.createElement('td');
          tdExit.textContent = Number(d.exit_time_days) === 0 ? 'Instant' : `${d.exit_time_days} days`;

          const tdPlan = document.createElement('td');
          const planPill = document.createElement('span');
          planPill.className = `pill ${d.exit_plan_ready ? 'sov' : 'warn'}`;
          planPill.textContent = d.exit_plan_ready ? 'Ready' : 'Missing';
          tdPlan.appendChild(planPill);

          const tdRisk = document.createElement('td');
          const riskPill = document.createElement('span');
          riskPill.className = `pill ${riskCls}`;
          riskPill.textContent = `● ${d.risk}`;
          tdRisk.appendChild(riskPill);

          tr.append(tdName, tdLayer, tdReach, tdExit, tdPlan, tdRisk);
          tbody.appendChild(tr);
        }
      }

      const detail = this.el.depDetailCard;
      detail.replaceChildren();
      const sel = deps.find((d) => d.id === selectedId) || filtered[0];
      if (!sel) {
        const empty = document.createElement('div');
        empty.className = 'card-sub';
        empty.textContent = 'Select a dependency to view details.';
        detail.appendChild(empty);
        return;
      }

      const riskCls = sel.risk === 'High' ? 'danger' : sel.risk === 'Medium' ? 'warn' : 'sov';
      const head = document.createElement('div');
      head.className = 'card-head';
      const headLeft = document.createElement('div');
      const layerSub = document.createElement('div');
      layerSub.className = 'card-sub';
      layerSub.textContent = sel.layer;
      const titleEl = document.createElement('h2');
      titleEl.className = 'card-title';
      titleEl.style.fontSize = '18px';
      titleEl.textContent = sel.name;
      headLeft.append(layerSub, titleEl);
      const badge = document.createElement('span');
      badge.className = `pill ${riskCls}`;
      badge.textContent = `${sel.risk} risk`;
      head.append(headLeft, badge);
      detail.appendChild(head);

      const kvPairs = [
        ['Used by', sel.used_by],
        ['Replacement', sel.replacement],
        ['Owner', sel.owner],
        ['Exit plan', sel.exit_plan_ready ? 'Verified' : 'Missing'],
      ];
      for (const [k, v] of kvPairs) {
        const row = document.createElement('div');
        row.className = 'detail-kv';
        const ke = document.createElement('span');
        ke.className = 'detail-k';
        ke.textContent = k;
        const ve = document.createElement('span');
        ve.className = 'detail-v';
        ve.textContent = v;
        row.append(ke, ve);
        detail.appendChild(row);
      }

      if (sel.exit_plan_note) {
        const note = document.createElement('p');
        note.className = 'card-sub';
        note.style.marginTop = '10px';
        note.textContent = sel.exit_plan_note;
        detail.appendChild(note);
      }

      const actions = document.createElement('div');
      actions.className = 'stack-actions';

      const exitBtn = document.createElement('button');
      exitBtn.className = 'btn-primary';
      exitBtn.dataset.createExit = String(sel.id);
      exitBtn.type = 'button';
      exitBtn.textContent = sel.exit_plan_ready ? 'Update Exit Plan' : 'Create Exit Plan';

      const cutoffBtn = document.createElement('button');
      cutoffBtn.className = 'btn-secondary';
      cutoffBtn.dataset.testCutoff = '1';
      cutoffBtn.type = 'button';
      cutoffBtn.textContent = 'Test Cutoff';

      const delBtn = document.createElement('button');
      delBtn.className = 'btn-danger btn-sm';
      delBtn.dataset.deleteDep = String(sel.id);
      delBtn.type = 'button';
      delBtn.textContent = 'Delete Dependency';

      actions.append(exitBtn, cutoffBtn, delBtn);
      detail.appendChild(actions);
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
      const listEl = this.el.scenarioList;
      const pill = this.el.scenarioActivePill;
      listEl.replaceChildren();
      if (pill) listEl.appendChild(pill);
      for (const s of scenarios) {
        const btn = document.createElement('button');
        btn.className = `scenario-btn${s.id === activeScenarioId ? ' active' : ''}`;
        btn.dataset.scenarioId = String(s.id);
        btn.type = 'button';

        const nameEl = document.createElement('span');
        nameEl.className = 'scenario-name';
        nameEl.textContent = s.name;

        const descEl = document.createElement('span');
        descEl.className = 'scenario-desc';
        descEl.textContent = s.description;

        btn.append(nameEl, descEl);
        listEl.appendChild(btn);
      }
      requestAnimationFrame(() => this.syncScenarioPill());

      const active = scenarios.find((s) => s.id === activeScenarioId) || scenarios[0];
      if (active) {
        this.el.activeScenarioTitle.textContent = active.name;
        this.el.activeScenarioDesc.textContent = active.description;
      }

      const logBody = this.el.simRunLogBody;
      const gapsEl = this.el.simGapsList;
      logBody.replaceChildren();
      gapsEl.replaceChildren();

      if (activeResult) {
        const gapCount = (activeResult.gaps || []).length;
        this.el.simRunningPct.textContent = `${activeResult.services_running_pct}%`;
        this.el.simRecovery.textContent = String(gapCount);
        this.el.simExposure.textContent = activeResult.risk_exposure === 'Low' ? 'Healthy' : activeResult.risk_exposure === 'Medium' ? 'Degraded' : 'Critical';

        for (const row of activeResult.run_log || []) {
          const cls = row.result === 'Passed' ? 'sov' : row.result === 'Warning' ? 'warn' : 'danger';
          const tr = document.createElement('tr');
          const tdTime = document.createElement('td');
          tdTime.textContent = row.time;
          const tdStep = document.createElement('td');
          const st = document.createElement('strong');
          st.textContent = row.step;
          tdStep.appendChild(st);
          const tdAct = document.createElement('td');
          tdAct.textContent = row.action;
          const tdRes = document.createElement('td');
          const pill = document.createElement('span');
          pill.className = `pill ${cls}`;
          pill.textContent = `● ${row.result}`;
          tdRes.appendChild(pill);
          tr.append(tdTime, tdStep, tdAct, tdRes);
          logBody.appendChild(tr);
        }

        if (gapCount) {
          for (const g of activeResult.gaps) {
            const item = document.createElement('div');
            item.className = 'alert-item';
            item.style.marginBottom = '8px';
            const left = document.createElement('div');
            const title = document.createElement('div');
            title.className = 'alert-title';
            title.textContent = `${g.name} — ${g.issue}`;
            const meta = document.createElement('div');
            meta.className = 'alert-meta';
            meta.textContent = `Used by: ${g.used_by}`;
            left.append(title, meta);
            const fixBtn = document.createElement('button');
            fixBtn.className = 'btn-secondary btn-sm';
            fixBtn.dataset.gotoDeps = '1';
            fixBtn.type = 'button';
            fixBtn.textContent = 'View Dependencies';
            item.append(left, fixBtn);
            gapsEl.appendChild(item);
          }
        } else {
          const ok = document.createElement('div');
          ok.className = 'pill sov';
          ok.textContent = 'All checks passed.';
          gapsEl.appendChild(ok);
        }
      } else {
        this.el.simRunningPct.textContent = '—';
        this.el.simRecovery.textContent = '—';
        this.el.simExposure.textContent = '—';
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 4;
        td.style.textAlign = 'center';
        td.style.color = 'var(--ink-3)';
        td.textContent = 'Select a scenario and click Run Check.';
        tr.appendChild(td);
        logBody.appendChild(tr);
        const hint = document.createElement('div');
        hint.className = 'card-sub';
        hint.textContent = 'Run a live check to inspect gaps.';
        gapsEl.appendChild(hint);
      }

      const histBody = this.el.simHistoryBody;
      histBody.replaceChildren();
      if (!(runs || []).length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.style.textAlign = 'center';
        td.style.color = 'var(--ink-3)';
        td.textContent = 'No check runs recorded yet.';
        tr.appendChild(td);
        histBody.appendChild(tr);
      } else {
        for (const r of runs) {
          const tr = document.createElement('tr');
          const tdTime = document.createElement('td');
          tdTime.textContent = String(r.created_at).replace('T', ' ').slice(0, 19);
          const tdName = document.createElement('td');
          const st = document.createElement('strong');
          st.textContent = r.scenario_name;
          tdName.appendChild(st);
          const tdPct = document.createElement('td');
          tdPct.textContent = `${r.services_running_pct}%`;
          const tdGaps = document.createElement('td');
          tdGaps.textContent = String((r.gaps || []).length);
          const tdExp = document.createElement('td');
          const pill = document.createElement('span');
          const healthy = r.risk_exposure === 'Low';
          const degraded = r.risk_exposure === 'Medium';
          pill.className = `pill ${healthy ? 'sov' : degraded ? 'warn' : 'danger'}`;
          pill.textContent = healthy ? 'Healthy' : degraded ? 'Degraded' : 'Critical';
          tdExp.appendChild(pill);
          tr.append(tdTime, tdName, tdPct, tdGaps, tdExp);
          histBody.appendChild(tr);
        }
      }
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
      this.dashRange = '7d';
      this.lastActivityEvents = [];
      this.searchQuery = '';
      this.modelsPayload = { models: [], ollama_host: '', models_txt_count: 0, auto_rules: [] };
      this.modelActivity = [];
      this.models = [];
      this.activeModel = 'auto';
      this.loadingModelName = '';
      this.lastGwTrace = null;
      this.wsSessionId = null;
      this.wsMessages = [];
      this.wsHistoryQuery = '';
      this.chatMessages = [];
      this.lastGwTtft = null;
      this.lastGwHash = '';
      this.wsAbort = null;
      this.gwAbort = null;
      this.chainMode = false;
      this.pendingDeleteChatId = null;
      this.pendingRenameChatId = null;
      this.slashCommands = [
        { cmd: '/code', desc: 'Route to qwen3.5:4b', model: 'qwen3.5:4b', prefix: '' },
        { cmd: '/think', desc: 'Route to deepseek-r1:1.5b', model: 'deepseek-r1:1.5b', prefix: '', allowThink: true },
        { cmd: '/summarize', desc: 'Concise bullet summary', model: null, prefix: 'Summarize the following concisely in clear bullet points:\n\n' },
        { cmd: '/explain', desc: 'Step-by-step explanation', model: null, prefix: 'Explain the following step by step in simple terms:\n\n' },
        { cmd: '/fix', desc: 'Debug & improve code', model: 'qwen3.5:4b', prefix: 'Find any bugs, fix them, and briefly explain what you improved:\n\n' },
      ];
      this.slashMatches = [];
      this.slashActiveIdx = 0;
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

    async _shortSha256(text) {
      try {
        if (!window.crypto?.subtle) return '';
        const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text || '')));
        return Array.from(new Uint8Array(buf)).slice(0, 5).map((b) => b.toString(16).padStart(2, '0')).join('');
      } catch {
        return '';
      }
    }

    async start() {
      this._bindEvents();
      this.view.showView('dashboard');
      this.view.renderPharmaMenu();
      this.view.renderWorkspaceFiles(this.attachments.items);
      this.view.renderTracePending(false);
      window.addEventListener('resize', () => {
        this.view.syncNavPill();
        this.view.syncDashRangePill();
        this.view.syncWsHistoryPill();
        this.view.syncScenarioPill();
        if (this.view.el.wsModelDrop?.classList.contains('open')) {
          this.view.syncWsDropDirection();
        }
        this.view.syncGwRouterPill();
      }, { passive: true });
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
        this.lastActivityEvents = dash.activity_events || [];
        this.view.dashRange = this.dashRange;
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
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
        this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
        this.view.renderChat(this.chatMessages, this.activeModel, Boolean(this.gwAbort), this.lastGwTrace, this.lastGwTtft);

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
        // Start Continuity Tests clean — do NOT auto-display prior runs until user clicks Run Check.
        this.view.renderContinuity(this.scenarios, this.simRuns, this.activeScenarioId, this.lastSimResult);
      } catch (err) {
        this.view.renderHealth({ ollama_online: false });
        this.view.toast(`Backend error: ${err.message} (start python3 backend/chimera_sovereign_service.py)`);
      }
    }

    _parseSlashCommand(rawText) {
      const trimmed = String(rawText || '').trim();
      const match = this.slashCommands.find((c) => trimmed === c.cmd || trimmed.startsWith(`${c.cmd} `));
      if (!match) return { text: trimmed, model: this.activeModel, allowThink: /deepseek-r1/i.test(this.activeModel) };
      const body = trimmed.slice(match.cmd.length).trim();
      const targetModel = match.model || this.activeModel;
      const allowThink = Boolean(match.allowThink) || /deepseek-r1/i.test(targetModel);
      return {
        text: body ? `${match.prefix}${body}` : match.prefix.trim(),
        model: targetModel,
        allowThink,
      };
    }

    _snapshotVersion(msg) {
      return {
        content: msg.content || '',
        thinking: msg.thinking || '',
        thoughtSec: msg.thoughtSec || 0,
        model: msg.model || this.activeModel,
        blocked: Boolean(msg.blocked),
        stopped: Boolean(msg.stopped),
      };
    }

    async _streamWorkspaceAssistant(targetMsg, historyMsgs, modelToUse, allowThink) {
      let rawBuffer = '';
      let separateThinking = '';
      let thinkStartedAt = null;
      let thinkEndedAt = null;
      let sawContent = false;

      const syncParsed = () => {
        // Parse inline <think>...</think> blocks cleanly even while streaming.
        let thinking = separateThinking;
        let finalText = '';
        let inThink = false;
        let idx = 0;
        while (idx < rawBuffer.length) {
          if (!inThink) {
            const openPos = rawBuffer.indexOf('<think>', idx);
            if (openPos === -1) {
              finalText += rawBuffer.slice(idx);
              break;
            }
            finalText += rawBuffer.slice(idx, openPos);
            inThink = true;
            if (thinkStartedAt === null) thinkStartedAt = performance.now();
            idx = openPos + 7;
          } else {
            const closePos = rawBuffer.indexOf('</think>', idx);
            if (closePos === -1) {
              thinking += rawBuffer.slice(idx);
              break;
            }
            thinking += rawBuffer.slice(idx, closePos);
            inThink = false;
            if (thinkEndedAt === null) thinkEndedAt = performance.now();
            idx = closePos + 8;
          }
        }

        const trimmedFinal = finalText.trimStart();
        const trimmedThink = thinking.trim();
        if (trimmedThink && thinkStartedAt === null) thinkStartedAt = performance.now();
        if (trimmedFinal && !sawContent) {
          sawContent = true;
          if (thinkEndedAt === null && thinkStartedAt !== null) thinkEndedAt = performance.now();
          // Auto-collapse once the final answer begins streaming.
          targetMsg.thinkOpen = false;
        }
        targetMsg.thinking = trimmedThink;
        targetMsg.thinkingLive = Boolean(trimmedThink && !sawContent && (inThink || separateThinking));
        if (thinkStartedAt !== null) {
          const end = thinkEndedAt || performance.now();
          targetMsg.thoughtSec = Math.max(1, (end - thinkStartedAt) / 1000);
        }
        targetMsg.content = trimmedFinal;
      };

      let streamRafId = null;
      const scheduleStreamPaint = () => {
        if (streamRafId !== null) return;
        streamRafId = requestAnimationFrame(() => {
          streamRafId = null;
          const idx = this.wsMessages.indexOf(targetMsg);
          if (idx >= 0) {
            this.view.updateStreamingAssistant(idx, targetMsg);
          }
        });
      };

      try {
        await this.api.streamGateway(
          {
            model: modelToUse,
            messages: historyMsgs,
            temperature: this.settings.current.temperature,
            system_prompt: this.settings.current.systemPrompt,
            allow_think: allowThink,
          },
          {
            signal: this.wsAbort.signal,
            onEvent: (eventName, data) => {
              if (eventName === 'thinking') {
                if (thinkStartedAt === null) thinkStartedAt = performance.now();
                separateThinking += String(data.text || '');
                syncParsed();
                scheduleStreamPaint();
              } else if (eventName === 'token') {
                rawBuffer += String(data.text || '');
                syncParsed();
                scheduleStreamPaint();
              } else if (eventName === 'done') {
                if (thinkStartedAt !== null && thinkEndedAt === null) thinkEndedAt = performance.now();
                syncParsed();
                targetMsg.thinkingLive = false;
                targetMsg.thinkOpen = false;
                targetMsg.pending = false;
                targetMsg.model = data.model || modelToUse;
                targetMsg.blocked = Boolean(data.blocked);
                targetMsg.latency_ms = data.trace?.latency_ms;
                this.lastGwTrace = data.trace || null;
                this.lastGwHash = data.short_hash || '';
                if (this.lastGwTrace) this.view.renderTrace(this.lastGwTrace, this.lastGwHash);
              } else if (eventName === 'error') {
                targetMsg.pending = false;
                targetMsg.thinkingLive = false;
                targetMsg.blocked = true;
                targetMsg.content = `**Workspace Error:** ${data.error || 'Streaming error'}`;
              }
            },
          }
        );
      } finally {
        if (streamRafId !== null) {
          cancelAnimationFrame(streamRafId);
          streamRafId = null;
        }
      }

      syncParsed();
      targetMsg.thinkingLive = false;
      targetMsg.thinkOpen = false;
    }

    _getActivePharmaChain() {
      try {
        const raw = JSON.parse(localStorage.getItem('chimera_pharma_chain_v1') || '{}');
        return {
          model_a: raw.model_a || 'llama3.2:3b',
          model_b: raw.model_b || 'llama3.2:3b',
          model_c: raw.model_c || 'llama3.2:3b',
        };
      } catch {
        return { model_a: 'llama3.2:3b', model_b: 'llama3.2:3b', model_c: 'llama3.2:3b' };
      }
    }

    async _streamWorkspaceChain(targetMsg, promptText) {
      const flow = (typeof pharmaGraphController !== 'undefined' && pharmaGraphController.flow)
        ? pharmaGraphController.flow
        : null;
      const agentModels = flow
        ? [...new Set((flow.nodes || []).filter((n) => n.type === 'agent').map((n) => n.config?.model || 'llama3.2:3b'))]
        : ['llama3.2:3b'];
      targetMsg.model = agentModels.join(' ∥ ') || 'agent-flow';
      targetMsg.content = '*Running agent flow…*';
      this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, true);

      const res = await fetch('/api/pharma/flows/run/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: promptText, graph: flow }),
        signal: this.wsAbort.signal,
      });
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const progress = new Map();

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';
        for (const frame of frames) {
          const eventLine = frame.split('\n').find((l) => l.startsWith('event:'));
          const dataLine = frame.split('\n').find((l) => l.startsWith('data:'));
          if (!eventLine || !dataLine) continue;
          const evName = eventLine.slice(6).trim();
          const evData = JSON.parse(dataLine.slice(5).trim());
          if (evName === 'node_start') {
            progress.set(evData.node_id, `- ⏳ **${evData.label}** (wave ${evData.wave + 1} · ${evData.model})…`);
            targetMsg.content = Array.from(progress.values()).join('\n');
            this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, true);
          } else if (evName === 'node_done') {
            const sec = ((evData.latency_ms || 0) / 1000).toFixed(1);
            const icon = evData.status === 'bad' ? '🔴' : evData.status === 'warn' ? '🟡' : '🟢';
            progress.set(evData.node_id, `- ${icon} **${evData.label}** (${evData.model} · ${sec}s)`);
            targetMsg.content = Array.from(progress.values()).join('\n');
            this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, true);
          } else if (evName === 'done' && evData.trace) {
            targetMsg.traceId = evData.trace.trace_id;
            targetMsg.content = evData.answer_text || `Completed (${evData.trace.trace_id})`;
            if (typeof pharmaGraphController !== 'undefined') {
              pharmaGraphController.loadTraces(evData.trace.trace_id);
            }
          } else if (evName === 'error') {
            throw new Error(evData.error || 'Flow execution error');
          }
        }
      }
    }

    async sendWorkspaceChat(rawText, options = {}) {
      if (this.isBusy) return;
      const cleanText = String(rawText || '').trim();
      if (!cleanText && !this.attachments.items.length) return;

      if (this.voice.isListening) this.voice.stop();
      this.view.renderSlashMenu([]);

      const parsedSlash = this._parseSlashCommand(cleanText);
      const effectiveText = options.rawPrompt ? cleanText : (parsedSlash.text || cleanText);
      const targetModel = options.modelOverride || parsedSlash.model;
      const allowThink = Boolean(options.allowThink) || parsedSlash.allowThink;

      const promptForModel = this.attachments.formatForPrompt(effectiveText);
      const displayText = options.displayLabel || this.attachments.formatDisplayLabel(cleanText);

      this.wsMessages.push({ role: 'user', content: promptForModel, display: displayText, _animateOnce: true });
      const pending = {
        role: 'assistant',
        model: targetModel,
        content: '',
        thinking: '',
        thinkOpen: true,
        thinkingLive: allowThink,
        thoughtSec: 0,
        pending: true,
        stopped: false,
        versions: [],
        activeVersion: 0,
        _animateOnce: true,
      };
      this.wsMessages.push(pending);
      if (!options.keepInput) {
        this.view.el.wsInput.value = '';
        this.view.el.wsSendBtn?.classList.remove('is-ready');
      }
      this.attachments.clear();
      this.view.renderWorkspaceFiles(this.attachments.items);

      this.isBusy = true;
      this.wsAbort = new AbortController();
      this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, true);

      try {
        const outbound = this.wsMessages
          .filter((m) => !m.pending)
          .map((m) => ({ role: m.role, content: m.content }));
        if (this.chainMode && !options.disableChain) {
          await this._streamWorkspaceChain(pending, promptForModel);
        } else {
          await this._streamWorkspaceAssistant(pending, outbound, targetModel, allowThink);
        }
        pending.pending = false;
        pending.versions = [this._snapshotVersion(pending)];
        pending.activeVersion = 0;
        this.wsSessionId = this.history.upsert(this.wsSessionId, this.wsMessages, 'chat');
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
        await this.refreshAll();
      } catch (err) {
        pending.pending = false;
        pending.thinkingLive = false;
        pending.thinkOpen = false;
        if (err.name === 'AbortError') {
          pending.stopped = true;
          this.view.toast('Generation stopped');
        } else {
          pending.blocked = true;
          pending.content = `**Workspace Error:** ${err.message}`;
        }
        pending.versions = [this._snapshotVersion(pending)];
        pending.activeVersion = 0;
        this.wsSessionId = this.history.upsert(this.wsSessionId, this.wsMessages, 'chat');
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
      } finally {
        this.wsAbort = null;
        this.isBusy = false;
        this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, false);
      }
    }

    async _rerunAssistantVersion(assistantIdx, userPromptOverride = null) {
      if (this.isBusy) return;
      const userIdx = assistantIdx - 1;
      const userMsg = this.wsMessages[userIdx];
      if (!userMsg || userMsg.role !== 'user') return;

      const existingAssistant = this.wsMessages[assistantIdx];
      const priorVersions = Array.isArray(existingAssistant?.versions) && existingAssistant.versions.length
        ? existingAssistant.versions.slice()
        : (existingAssistant && !existingAssistant.pending ? [this._snapshotVersion(existingAssistant)] : []);

      if (userPromptOverride !== null) {
        userMsg.display = userPromptOverride;
        userMsg.content = userPromptOverride;
      }

      const parsed = this._parseSlashCommand(userMsg.display || userMsg.content);
      const targetMsg = {
        role: 'assistant',
        model: parsed.model,
        content: '',
        thinking: '',
        thinkOpen: true,
        thinkingLive: parsed.allowThink,
        thoughtSec: 0,
        pending: true,
        stopped: false,
        versions: priorVersions,
        activeVersion: priorVersions.length,
      };
      this.wsMessages[assistantIdx] = targetMsg;
      this.wsMessages = this.wsMessages.slice(0, assistantIdx + 1);
      this.view.editingUserIdx = null;

      this.isBusy = true;
      this.wsAbort = new AbortController();
      this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, true);

      try {
        const outbound = this.wsMessages
          .slice(0, assistantIdx)
          .map((m) => ({ role: m.role, content: m.content }));
        await this._streamWorkspaceAssistant(targetMsg, outbound, parsed.model, parsed.allowThink);
        targetMsg.pending = false;
        targetMsg.versions = [...priorVersions, this._snapshotVersion(targetMsg)];
        targetMsg.activeVersion = targetMsg.versions.length - 1;
        this.wsSessionId = this.history.upsert(this.wsSessionId, this.wsMessages, 'chat');
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
      } catch (err) {
        targetMsg.pending = false;
        targetMsg.thinkingLive = false;
        targetMsg.thinkOpen = false;
        if (err.name === 'AbortError') {
          targetMsg.stopped = true;
          this.view.toast('Generation stopped');
        } else {
          targetMsg.blocked = true;
          targetMsg.content = `**Workspace Error:** ${err.message}`;
        }
        targetMsg.versions = [...priorVersions, this._snapshotVersion(targetMsg)];
        targetMsg.activeVersion = targetMsg.versions.length - 1;
      } finally {
        this.wsAbort = null;
        this.isBusy = false;
        this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, false);
      }
    }

    async regenerateWorkspaceReply(assistantIdx) {
      await this._rerunAssistantVersion(assistantIdx, null);
    }

    async sendChat(rawText) {
      if (this.isBusy) {
        this.view.toast('Another request is currently running. Please wait a moment.');
        return;
      }
      const text = rawText.trim();
      if (!text) return;

      const pending = { role: 'assistant', model: this.activeModel, content: '', pending: true };
      this.chatMessages = [{ role: 'user', content: text }, pending];
      this.lastGwTrace = null;
      this.lastGwTtft = null;
      this.lastGwHash = '';
      this.isBusy = true;
      this.gwAbort = new AbortController();
      this.view.renderTracePending(true);
      this.view.renderChat(this.chatMessages, this.activeModel, true, null, null);

      let streamFailed = false;
      try {
        await this.api.streamGateway(
          {
            model: this.activeModel,
            messages: [{ role: 'user', content: text }],
            temperature: this.settings.current.temperature,
            system_prompt: this.settings.current.systemPrompt,
          },
          {
            signal: this.gwAbort.signal,
            onEvent: (eventName, data) => {
              if (eventName === 'trace_step') {
                this.view.renderTraceStep(Number(data.index), data.detail, data.state || 'ok');
              } else if (eventName === 'token') {
                if (this.lastGwTtft === null && data.ttft_ms !== undefined) {
                  this.lastGwTtft = Number(data.ttft_ms);
                }
                pending.content += String(data.text || '');
                this.view.renderChat(this.chatMessages, this.activeModel, true, null, this.lastGwTtft);
              } else if (eventName === 'done') {
                pending.pending = false;
                pending.model = data.model || this.activeModel;
                pending.blocked = Boolean(data.blocked);
                this.lastGwTrace = data.trace || null;
                this.lastGwHash = data.short_hash || '';
                if (data.ttft_ms !== undefined) this.lastGwTtft = Number(data.ttft_ms);
                if (this.lastGwTrace) {
                  this.view.renderTrace(this.lastGwTrace, this.lastGwHash);
                }
              } else if (eventName === 'error') {
                streamFailed = true;
                pending.pending = false;
                pending.blocked = true;
                pending.content = `**Gateway Error:** ${data.error || 'Unknown streaming error'}`;
                if (data.trace) {
                  this.lastGwTrace = data.trace;
                  this.view.renderTrace(data.trace, '');
                }
              }
            },
          }
        );
        if (!streamFailed && pending.pending) {
          pending.pending = false;
        }
        await this.refreshAll();
      } catch (err) {
        pending.pending = false;
        if (err.name === 'AbortError') {
          if (!pending.content) pending.content = '_Request stopped._';
          this.view.renderTracePending(false);
          this.view.toast('Stopped');
        } else {
          pending.blocked = true;
          pending.content = `**Gateway Error:** ${err.message}`;
          this.view.renderTracePending(false);
        }
      } finally {
        this.gwAbort = null;
        this.isBusy = false;
        this.view.renderChat(this.chatMessages, this.activeModel, false, this.lastGwTrace, this.lastGwTtft);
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
      el.dashRangeSwitch?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-range]');
        if (!btn) return;
        this.dashRange = btn.dataset.range;
        this.view.renderActivityChart(this.lastActivityEvents, this.dashRange);
      });

      el.topbarActionBtn.addEventListener('click', () => {
        if (['workspace', 'gateway', 'models'].includes(this.activeView)) this.view.openModal('modelModal');
        else if (this.activeView === 'pharma') pharmaGraphController.refresh();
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

      // AI Workspace events (Collapsible drawer, search, + attach, segmented model switcher, voice, Stop, Copy, Regenerate)
      el.wsHistoryToggleBtn.addEventListener('click', () => {
        el.wsLayout.classList.add('rail-collapsed');
        el.wsHistoryToggleBtn.setAttribute('aria-expanded', 'false');
      });
      el.wsHistoryExpandBtn.addEventListener('click', () => {
        el.wsLayout.classList.remove('rail-collapsed');
        el.wsHistoryToggleBtn.setAttribute('aria-expanded', 'true');
      });
      el.wsHistorySearch.addEventListener('input', (e) => {
        this.wsHistoryQuery = e.target.value;
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
      });
      el.wsAttachBtn.addEventListener('click', () => el.wsFileInput.click());
      if (el.wsChainToggleBtn) {
        const syncChainBtn = () => {
          el.wsChainToggleBtn.classList.toggle('is-active', this.chainMode);
          el.wsChainToggleBtn.setAttribute('aria-pressed', String(this.chainMode));
        };
        syncChainBtn();
        el.wsChainToggleBtn.addEventListener('click', () => {
          this.chainMode = !this.chainMode;
          localStorage.setItem('chimera_ws_chain_mode_v1', this.chainMode ? '1' : '0');
          syncChainBtn();
          this.view.toast(this.chainMode ? 'Chain Mode ON (uses Pharma Graph models)' : 'Chain Mode OFF (direct chat)');
        });
      }
      el.wsChatThread?.addEventListener('click', (e) => {
        const traceBtn = e.target.closest('[data-open-trace]');
        if (!traceBtn) return;
        const tid = traceBtn.dataset.openTrace;
        this.activeView = 'pharma';
        this.view.showView('pharma');
        if (typeof pharmaGraphController !== 'undefined') pharmaGraphController.openTrace(tid);
      });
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
      el.wsStopBtn.addEventListener('click', () => {
        if (this.wsAbort) this.wsAbort.abort();
      });
      const closeWsModelDrop = () => {
        el.wsModelDrop?.classList.remove('open', 'open-up');
        el.wsModelDropBtn?.setAttribute('aria-expanded', 'false');
      };
      el.wsModelDropBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !el.wsModelDrop.classList.contains('open');
        if (willOpen) {
          this.view.syncWsDropDirection();
          el.wsModelDrop.classList.add('open');
          el.wsModelDropBtn.setAttribute('aria-expanded', 'true');
          requestAnimationFrame(() => this.view.syncWsDropPill());
        } else {
          closeWsModelDrop();
        }
      });
      el.wsModelDropMenu.addEventListener('mouseover', (e) => {
        const opt = e.target.closest('.ws-model-opt');
        if (opt) this.view.syncWsDropPill(opt);
      });
      el.wsModelDropMenu.addEventListener('mouseleave', () => {
        this.view.syncWsDropPill();
      });
      el.wsModelDropMenu.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ws-model]');
        if (!btn) return;
        this.activeModel = btn.dataset.wsModel;
        closeWsModelDrop();
        this.view.renderModels(this.models, this.activeModel, this.searchQuery);
        const mode = this.activeModel === 'auto' ? 'auto' : 'manual';
        el.gwRouterSwitch.querySelectorAll('.gw-router-btn').forEach((b) => b.classList.toggle('active', b.dataset.routeMode === mode));
        requestAnimationFrame(() => this.view.syncGwRouterPill());
        this.view.toast(this.activeModel === 'auto' ? 'Auto Smart Router enabled' : `Workspace model: ${this.activeModel}`);
      });
      document.addEventListener('click', (e) => {
        if (el.wsModelDrop && !el.wsModelDrop.contains(e.target)) closeWsModelDrop();
      });
      el.wsClearBtn.addEventListener('click', () => {
        this.wsSessionId = null;
        this.wsMessages = [];
        this.attachments.clear();
        this.view.renderWorkspaceFiles(this.attachments.items);
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
        this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, false);
        el.wsInput.focus();
      });
      el.wsHistoryList.addEventListener('click', (e) => {
        const pin = e.target.closest('[data-ws-pin]');
        if (pin) {
          e.stopPropagation();
          const nowPinned = this.history.togglePin(pin.dataset.wsPin);
          this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
          this.view.toast(nowPinned ? 'Chat pinned' : 'Chat unpinned');
          return;
        }
        const ren = e.target.closest('[data-ws-rename]');
        if (ren) {
          e.stopPropagation();
          const renId = ren.dataset.wsRename;
          const target = this.history.get(renId);
          this.pendingRenameChatId = renId;
          if (el.renameChatInput) el.renameChatInput.value = target?.title || '';
          this.view.openModal('renameChatModal');
          requestAnimationFrame(() => el.renameChatInput?.focus());
          return;
        }
        const del = e.target.closest('[data-ws-del]');
        if (del) {
          e.stopPropagation();
          const delId = del.dataset.wsDel;
          const target = this.history.get(delId);
          this.pendingDeleteChatId = delId;
          if (el.deleteChatDesc) {
            el.deleteChatDesc.textContent = target?.title
              ? `Remove "${target.title}" from your chat history?`
              : 'This conversation will be removed from your local chat history.';
          }
          this.view.openModal('deleteChatModal');
          return;
        }
        const row = e.target.closest('[data-ws-session]');
        if (!row) return;
        const found = this.history.get(row.dataset.wsSession);
        if (!found) return;
        this.wsSessionId = found.id;
        this.wsMessages = found.messages.map((m) => ({ ...m }));
        this.view.editingUserIdx = null;
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
        this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, false);
      });
      el.renameChatForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        const renId = this.pendingRenameChatId;
        this.pendingRenameChatId = null;
        const nextTitle = el.renameChatInput?.value || '';
        this.view.closeModal('renameChatModal');
        if (renId && this.history.rename(renId, nextTitle)) {
          this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
          this.view.toast('Chat renamed');
        }
      });

      // Side-by-side Canvas panel events
      el.wsCanvasCloseBtn?.addEventListener('click', () => this.view.closeCanvas());
      el.wsCanvasCopyBtn?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(el.wsCanvasEditor.value || '');
          el.wsCanvasCopyBtn.classList.add('copied');
          el.wsCanvasCopyBtn.textContent = 'Copied!';
          clearTimeout(el.wsCanvasCopyBtn._copyTimer);
          el.wsCanvasCopyBtn._copyTimer = setTimeout(() => {
            el.wsCanvasCopyBtn.classList.remove('copied');
            el.wsCanvasCopyBtn.textContent = 'Copy';
          }, 1600);
        } catch {}
      });
      el.wsCanvasDownloadBtn?.addEventListener('click', () => {
        this.view.downloadCanvas();
        this.view.toast(`Downloaded ${this.view.canvasFilename || 'snippet'}`);
      });
      el.wsCanvasModeSwitch?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-canvas-mode]');
        if (!btn) return;
        this.view.setCanvasMode(btn.dataset.canvasMode);
      });
      let canvasPreviewTimer = null;
      el.wsCanvasEditor?.addEventListener('input', () => {
        if (el.wsCanvasPreview?.classList.contains('hidden')) return;
        clearTimeout(canvasPreviewTimer);
        canvasPreviewTimer = setTimeout(() => {
          this.view._updateCanvasPreview(el.wsCanvasEditor.value, this.view.canvasLang || 'html');
        }, 220);
      });
      el.wsCanvasPanel?.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-canvas-action]');
        if (!chip) return;
        const lang = this.view.canvasLang || 'code';
        const code = el.wsCanvasEditor.value || '';
        const prompts = {
          comments: `Add clear, helpful inline comments to this ${lang} code:\n\n\`\`\`${lang}\n${code}\n\`\`\``,
          bugs: `Review this ${lang} code for bugs or edge cases, fix them, and return the improved code:\n\n\`\`\`${lang}\n${code}\n\`\`\``,
          explain: `Explain how this ${lang} code works step by step:\n\n\`\`\`${lang}\n${code}\n\`\`\``,
        };
        const msg = prompts[chip.dataset.canvasAction];
        if (msg) this.sendWorkspaceChat(msg, { rawPrompt: true, modelOverride: 'qwen3.5:4b' });
      });

      // Slash commands (/) popover inside composer
      const updateSlashMenu = () => {
        const val = el.wsInput.value;
        if (!val.startsWith('/') || val.includes('\n') || val.includes(' ')) {
          this.slashMatches = [];
          this.view.renderSlashMenu([]);
          return;
        }
        const q = val.toLowerCase();
        this.slashMatches = this.slashCommands.filter((c) => c.cmd.startsWith(q));
        this.slashActiveIdx = 0;
        this.view.renderSlashMenu(this.slashMatches, this.slashActiveIdx);
      };
      const applySlashCommand = (cmd) => {
        el.wsInput.value = `${cmd} `;
        this.slashMatches = [];
        this.view.renderSlashMenu([]);
        el.wsInput.focus();
      };
      el.wsInput.addEventListener('input', () => {
        el.wsSendBtn?.classList.toggle('is-ready', Boolean(el.wsInput.value.trim()) && !this.isBusy);
        updateSlashMenu();
      });
      el.wsSlashMenu?.addEventListener('mouseover', (e) => {
        const btn = e.target.closest('.ws-slash-item');
        if (btn) this.view.syncSlashPill(btn);
      });
      el.wsSlashMenu?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-slash-cmd]');
        if (btn) applySlashCommand(btn.dataset.slashCmd);
      });
      el.confirmDeleteChatBtn.addEventListener('click', () => {
        const delId = this.pendingDeleteChatId;
        this.pendingDeleteChatId = null;
        this.view.closeModal('deleteChatModal');
        if (!delId) return;
        this.history.remove(delId);
        if (this.wsSessionId === delId) {
          this.wsSessionId = null;
          this.wsMessages = [];
          this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, false);
        }
        this.view.renderWorkspaceHistory(this.history.sessions, this.wsSessionId, this.wsHistoryQuery);
        this.view.toast('Chat deleted');
      });
      el.wsChatThread.addEventListener('click', async (e) => {
        const openCanvasBtn = e.target.closest('[data-open-canvas]');
        if (openCanvasBtn) {
          const code = openCanvasBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
          this.view.openCanvas(openCanvasBtn.dataset.canvasLang || 'text', code);
          return;
        }
        const thinkToggle = e.target.closest('[data-toggle-think]');
        if (thinkToggle) {
          const idx = Number(thinkToggle.dataset.toggleThink);
          const msg = this.wsMessages[idx];
          if (msg) {
            msg.thinkOpen = !msg.thinkOpen;
            this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
          }
          return;
        }
        const editBtn = e.target.closest('[data-ws-edit]');
        if (editBtn) {
          this.view.editingUserIdx = Number(editBtn.dataset.wsEdit);
          this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
          return;
        }
        if (e.target.closest('[data-edit-cancel]')) {
          this.view.editingUserIdx = null;
          this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
          return;
        }
        const editSend = e.target.closest('[data-edit-send]');
        if (editSend) {
          const userIdx = Number(editSend.dataset.editSend);
          const ta = el.wsChatThread.querySelector(`[data-edit-ta="${userIdx}"]`);
          const nextText = (ta?.value || '').trim();
          if (!nextText) return;
          const nextMsg = this.wsMessages[userIdx + 1];
          if (nextMsg && nextMsg.role === 'assistant') {
            await this._rerunAssistantVersion(userIdx + 1, nextText);
          } else {
            this.view.editingUserIdx = null;
            this.wsMessages[userIdx].display = nextText;
            this.wsMessages[userIdx].content = nextText;
            this.wsMessages = this.wsMessages.slice(0, userIdx + 1);
            await this.sendWorkspaceChat(nextText, { rawPrompt: true });
          }
          return;
        }
        const verBtn = e.target.closest('[data-ws-ver-nav]');
        if (verBtn) {
          const idx = Number(verBtn.dataset.wsIdx);
          const msg = this.wsMessages[idx];
          if (!msg || !Array.isArray(msg.versions) || msg.versions.length < 2) return;
          const cur = Number.isInteger(msg.activeVersion) ? msg.activeVersion : msg.versions.length - 1;
          const nextIdx = verBtn.dataset.wsVerNav === 'prev' ? Math.max(0, cur - 1) : Math.min(msg.versions.length - 1, cur + 1);
          const snap = msg.versions[nextIdx];
          if (!snap) return;
          msg.activeVersion = nextIdx;
          msg.content = snap.content;
          msg.thinking = snap.thinking;
          msg.thoughtSec = snap.thoughtSec;
          msg.model = snap.model;
          msg.blocked = snap.blocked;
          msg.stopped = snap.stopped;
          if (this.wsSessionId) this.history.upsert(this.wsSessionId, this.wsMessages, 'chat');
          this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
          return;
        }
        const copyBtn = e.target.closest('[data-copy-code]');
        if (copyBtn) {
          const code = copyBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
          try {
            await navigator.clipboard.writeText(code);
            copyBtn.classList.add('copied');
            copyBtn.replaceChildren(
              this.view._makeSvgIcon([{ tag: 'polyline', attrs: { points: '20 6 9 17 4 12' } }], 13),
              document.createTextNode('Copied!')
            );
            clearTimeout(copyBtn._copyTimer);
            copyBtn._copyTimer = setTimeout(() => {
              copyBtn.classList.remove('copied');
              copyBtn.textContent = 'Copy';
            }, 1800);
          } catch {}
          return;
        }
        const wsCopy = e.target.closest('[data-ws-copy]');
        if (wsCopy) {
          const idx = Number(wsCopy.dataset.wsCopy);
          const content = this.wsMessages[idx]?.content || '';
          try {
            await navigator.clipboard.writeText(content);
            wsCopy.classList.add('copied');
            wsCopy.replaceChildren(
              this.view._makeSvgIcon([{ tag: 'polyline', attrs: { points: '20 6 9 17 4 12' } }], 15)
            );
            clearTimeout(wsCopy._copyTimer);
            wsCopy._copyTimer = setTimeout(() => {
              wsCopy.classList.remove('copied');
              wsCopy.replaceChildren(this.view._makeSvgIcon([
                { tag: 'rect', attrs: { x: 9, y: 9, width: 13, height: 13, rx: 2, ry: 2 } },
                { tag: 'path', attrs: { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' } },
              ]));
            }, 1600);
          } catch {}
          return;
        }
        const wsSpeak = e.target.closest('[data-ws-speak]');
        if (wsSpeak) {
          const idx = Number(wsSpeak.dataset.wsSpeak);
          const synth = window.speechSynthesis;
          if (!synth) {
            this.view.toast('Read aloud is not supported in this browser.');
            return;
          }
          if (this.view.speakingIdx === idx) {
            synth.cancel();
            this.view.speakingIdx = null;
            this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
            return;
          }
          synth.cancel();
          const text = (this.wsMessages[idx]?.content || '').replace(/```[\s\S]*?```/g, ' ').replace(/[*`#]/g, '').trim();
          if (!text) return;
          const utter = new SpeechSynthesisUtterance(text);
          utter.onend = () => {
            this.view.speakingIdx = null;
            this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
          };
          utter.onerror = () => {
            this.view.speakingIdx = null;
            this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
          };
          this.view.speakingIdx = idx;
          this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
          synth.speak(utter);
          return;
        }
        const wsVote = e.target.closest('[data-ws-vote]');
        if (wsVote) {
          const idx = Number(wsVote.dataset.wsIdx);
          const vote = wsVote.dataset.wsVote;
          const msg = this.wsMessages[idx];
          if (!msg) return;
          msg.rating = msg.rating === vote ? null : vote;
          if (this.wsSessionId) {
            this.history.upsert(this.wsSessionId, this.wsMessages, 'chat');
          }
          this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, this.isBusy);
          return;
        }
        const wsRegen = e.target.closest('[data-ws-regen]');
        if (wsRegen) {
          await this.regenerateWorkspaceReply(Number(wsRegen.dataset.wsRegen));
        }
      });
      el.wsInput.addEventListener('keydown', (e) => {
        if (this.slashMatches.length) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            this.slashActiveIdx = (this.slashActiveIdx + 1) % this.slashMatches.length;
            this.view.renderSlashMenu(this.slashMatches, this.slashActiveIdx);
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            this.slashActiveIdx = (this.slashActiveIdx - 1 + this.slashMatches.length) % this.slashMatches.length;
            this.view.renderSlashMenu(this.slashMatches, this.slashActiveIdx);
            return;
          }
          if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
            e.preventDefault();
            applySlashCommand(this.slashMatches[this.slashActiveIdx].cmd);
            return;
          }
          if (e.key === 'Escape') {
            this.slashMatches = [];
            this.view.renderSlashMenu([]);
            return;
          }
        }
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
        this.view.toast('Gateway settings saved');
      });

      // Dashboard alerts ack (guarded if alerts panel is absent in executive layout)
      el.alertsList?.addEventListener('click', async (e) => {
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
        requestAnimationFrame(() => this.view.syncGwRouterPill());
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

      el.gatewayStopBtn.addEventListener('click', () => {
        if (this.gwAbort) this.gwAbort.abort();
      });

      el.clearChatBtn.addEventListener('click', () => {
        this.chatMessages = [];
        this.lastGwTrace = null;
        this.lastGwTtft = null;
        this.lastGwHash = '';
        el.gatewayInput.value = '';
        this.view.renderChat(this.chatMessages, this.activeModel, false, null, null);
        this.view.renderTracePending(false);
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
          el.runScenarioBtn?.click();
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
          el.wsModelDrop?.classList.remove('open', 'open-up');
          el.wsModelDropBtn?.setAttribute('aria-expanded', 'false');
          document.querySelectorAll('.modal-overlay').forEach((m) => m.classList.add('hidden'));
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     ChimeraPharmaGraphController
     Clean executive controller for the Pharma Graph tab:
       - Compact status strip (dots, zero clutter)
       - Fast hot-RAM default chain + collapsible Model A/B/C pickers
       - Live 1s elapsed timer + AbortController Stop button
       - Human-readable Decision Banner + Key Facts grid (zero raw JSON dump)
       - Expandable 1-line step rows & collapsed Raw JSON toggle
     ------------------------------------------------------------------------ */
  class ChimeraPharmaGraphController {
    constructor() {
      this.flow = { id: 'pv_icsr_triage', name: 'Pharmacovigilance — ICSR AE Triage', nodes: [], edges: [] };
      this.availableModels = ['llama3.2:3b', 'qwen3.5:4b', 'deepseek-r1:1.5b', 'mistral:7b'];
      this.traces = [];
      this.selectedNodeId = null;
      this.selectedTraceId = null;
      this.draggingNode = null;
      this.connectingFrom = null;
      this.nodeStates = {};
      this.running = false;
      this.savedFlows = [];
      this.abortController = null;
      this.timerHandle = null;
      this.el = {
        workspace: document.getElementById('abWorkspace'),
        togglePaletteBtn: document.getElementById('abTogglePaletteBtn'),
        toggleInspectorBtn: document.getElementById('abToggleInspectorBtn'),
        flowSelect: document.getElementById('abFlowSelect'),
        flowName: document.getElementById('abFlowName'),
        counts: document.getElementById('abCounts'),
        datasetNote: document.getElementById('pharmaDatasetNote'),
        ingestBtn: document.getElementById('pharmaIngestBtn'),
        autoLayoutBtn: document.getElementById('abAutoLayoutBtn'),
        validateBtn: document.getElementById('abValidateBtn'),
        saveBtn: document.getElementById('abSaveBtn'),
        paletteSearch: document.getElementById('abPaletteSearch'),
        paletteList: document.getElementById('abPaletteList'),
        canvasWrap: document.getElementById('abCanvasWrap'),
        edgesSvg: document.getElementById('abEdgesSvg'),
        nodesLayer: document.getElementById('abNodesLayer'),
        tabs: Array.from(document.querySelectorAll('[data-ab-tab]')),
        panes: {
          playground: document.getElementById('abPanePlayground'),
          settings: document.getElementById('abPaneSettings'),
          traces: document.getElementById('abPaneTraces'),
        },
        playMessages: document.getElementById('abPlayMessages'),
        playInput: document.getElementById('abPlayInput'),
        playStatus: document.getElementById('abPlayStatus'),
        playRunBtn: document.getElementById('abPlayRunBtn'),
        playStopBtn: document.getElementById('abPlayStopBtn'),
        playClearBtn: document.getElementById('abPlayClearBtn'),
        settingsBody: document.getElementById('abSettingsBody'),
        kpiRuns: document.getElementById('abKpiRuns'),
        kpiLatency: document.getElementById('abKpiLatency'),
        kpiPass: document.getElementById('abKpiPass'),
        tracesList: document.getElementById('abTracesList'),
        traceWaterfall: document.getElementById('abTraceWaterfall'),
      };
    }

    _typeMeta(type) {
      const map = {
        input: { code: 'IN', tone: 'tone-blue', label: 'Query Input', role: 'Input' },
        output: { code: 'OUT', tone: 'tone-slate', label: 'Grounded Output', role: 'Output' },
        agent: { code: 'AI', tone: 'tone-orange', label: 'AI Agent', role: 'Agent / LLM' },
        router: { code: 'RT', tone: 'tone-amber', label: 'Semantic Router', role: 'Router' },
        rag: { code: 'RAG', tone: 'tone-teal', label: 'Dataset / RAG', role: 'Dataset / RAG' },
        system_prompt: { code: 'SYS', tone: 'tone-violet', label: 'System Prompt', role: 'Prompt' },
        guardrail: { code: 'GRD', tone: 'tone-green', label: 'Guardrail Gate', role: 'Guardrail' },
      };
      return map[type] || { code: 'ND', tone: 'tone-slate', label: type, role: type };
    }

    _defaultConfig(type) {
      if (type === 'agent') return { model: this.availableModels[0] || 'llama3.2:3b', temperature: 0.2, max_tokens: 384, system_prompt: 'Answer accurately and ground responses in connected context.' };
      if (type === 'rag') return { dataset: 'data/sovereign.db', top_k: 4 };
      if (type === 'system_prompt') return { system_prompt: 'Respond concisely with factual clinical evidence.' };
      if (type === 'guardrail') return { mode: 'auto', enforce: true };
      return {};
    }

    start() {
      if (!this.el.nodesLayer) return;

      // Tabs
      this.el.tabs.forEach((btn) => {
        btn.addEventListener('click', () => this.switchTab(btn.dataset.abTab));
      });

      // Top toolbar
      this.el.togglePaletteBtn?.addEventListener('click', () => {
        const collapsed = this.el.workspace?.classList.toggle('palette-collapsed');
        this.el.togglePaletteBtn.classList.toggle('active', !collapsed);
        this.el.togglePaletteBtn.setAttribute('aria-pressed', String(!collapsed));
        setTimeout(() => this.renderEdges(), 240);
      });
      this.el.toggleInspectorBtn?.addEventListener('click', () => {
        const collapsed = this.el.workspace?.classList.toggle('inspector-collapsed');
        this.el.toggleInspectorBtn.classList.toggle('active', !collapsed);
        this.el.toggleInspectorBtn.setAttribute('aria-pressed', String(!collapsed));
        setTimeout(() => this.renderEdges(), 240);
      });
      this.el.flowSelect?.addEventListener('change', (e) => {
        const picked = this.savedFlows.find((f) => String(f.id) === e.target.value || f.name === e.target.value);
        if (!picked) return;
        this.flow = JSON.parse(JSON.stringify(picked));
        this.selectedNodeId = null;
        this.nodeStates = {};
        if (this.el.flowName) this.el.flowName.value = this.flow.name || 'Pharmacovigilance — ICSR AE Triage';
        this.renderCanvas();
        requestAnimationFrame(() => this.renderEdges());
        this.renderSettings();
        app.view.toast(`Loaded flow: ${this.flow.name}`);
      });
      this.el.flowName?.addEventListener('input', (e) => { this.flow.name = e.target.value; });
      this.el.saveBtn?.addEventListener('click', () => this.saveFlow());
      this.el.validateBtn?.addEventListener('click', () => this.validateFlow());
      this.el.autoLayoutBtn?.addEventListener('click', () => this.autoLayout());
      this.el.ingestBtn?.addEventListener('click', () => this.triggerIngest());

      // Palette search, click-to-add, and drag-to-canvas
      this._draggingPaletteType = null;
      this._didDragPalette = false;
      this._addCount = 0;
      this.el.paletteSearch?.addEventListener('input', (e) => {
        const q = e.target.value.trim().toLowerCase();
        this.el.paletteList?.querySelectorAll('.ab-pal-item').forEach((item) => {
          const match = !q || item.textContent.toLowerCase().includes(q);
          item.classList.toggle('hidden', !match);
        });
      });
      this.el.paletteList?.querySelectorAll('.ab-pal-item').forEach((item) => {
        item.addEventListener('dragstart', (e) => {
          const t = item.dataset.nodeType || 'agent';
          this._draggingPaletteType = t;
          this._didDragPalette = true;
          try {
            e.dataTransfer.effectAllowed = 'copy';
            e.dataTransfer.setData('text/plain', t);
          } catch {}
        });
        item.addEventListener('dragend', () => {
          setTimeout(() => {
            this._draggingPaletteType = null;
            this._didDragPalette = false;
          }, 80);
        });
        item.addEventListener('click', () => {
          if (this._didDragPalette) return;
          const t = item.dataset.nodeType || 'agent';
          const wrap = this.el.canvasWrap;
          const offset = (this._addCount++ % 5) * 26;
          const baseX = wrap ? Math.max(40, Math.round(wrap.scrollLeft + (wrap.clientWidth - 220) / 2) + offset) : 260 + offset;
          const baseY = wrap ? Math.max(40, Math.round(wrap.scrollTop + (wrap.clientHeight - 100) / 2) + offset) : 140 + offset;
          this.addNode(t, baseX, baseY);
        });
      });

      // Drop onto dot-grid canvas
      this.el.canvasWrap?.addEventListener('dragover', (e) => {
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'copy'; } catch {}
      });
      this.el.canvasWrap?.addEventListener('drop', (e) => {
        e.preventDefault();
        let type = '';
        try { type = e.dataTransfer.getData('text/plain'); } catch {}
        type = type || this._draggingPaletteType || '';
        this._draggingPaletteType = null;
        if (!type) return;
        const wrap = this.el.canvasWrap;
        const rect = wrap.getBoundingClientRect();
        const x = Math.max(16, Math.round(e.clientX - rect.left + wrap.scrollLeft - 110));
        const y = Math.max(16, Math.round(e.clientY - rect.top + wrap.scrollTop - 36));
        this.addNode(type, x, y);
      });

      // Pointer drag for moving nodes and wiring ports
      window.addEventListener('pointermove', (e) => this._onPointerMove(e));
      window.addEventListener('pointerup', (e) => this._onPointerUp(e));
      window.addEventListener('resize', () => this.renderEdges());

      // Playground controls
      this._initialPlayEmptyHtml = this.el.playMessages?.innerHTML || '';
      this.el.playRunBtn?.addEventListener('click', () => this.runFlow());
      this.el.playStopBtn?.addEventListener('click', () => this.stopFlow());
      this.el.playClearBtn?.addEventListener('click', () => this.clearPlayground());
      this.el.playInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.runFlow();
        }
      });
      this.el.playMessages?.addEventListener('click', (e) => {
        const qp = e.target.closest('.ab-quick-prompt');
        if (qp && this.el.playInput) {
          this.el.playInput.value = qp.dataset.prompt || '';
          this.runFlow();
        }
      });

      this.refresh();
    }

    switchTab(tabName) {
      this.el.tabs.forEach((btn) => btn.classList.toggle('active', btn.dataset.abTab === tabName));
      Object.entries(this.el.panes).forEach(([k, pane]) => pane?.classList.toggle('hidden', k !== tabName));
      if (tabName === 'traces') this.loadTraces(this.selectedTraceId);
    }

    async refresh() {
      try {
        const [statusRes, flowsRes] = await Promise.all([
          fetch('/api/pharma/status'),
          fetch('/api/pharma/flows'),
        ]);
        if (statusRes.ok) {
          const st = await statusRes.json();
          if (st.available_models?.length) this.availableModels = st.available_models;
          const ds = st.dataset || {};
          if (this.el.datasetNote) {
            this.el.datasetNote.textContent = ds.record_count > 0
              ? `${Number(ds.record_count).toLocaleString()} trials · ${Number(ds.embedding_count || 0).toLocaleString()} vectors`
              : '0 CSV rows';
          }
        }
        if (flowsRes.ok) {
          const fl = await flowsRes.json();
          if (fl.flows?.length) {
            this.savedFlows = fl.flows;
            const currentMatch = this.savedFlows.find((f) => f.id && f.id === this.flow?.id);
            this.flow = JSON.parse(JSON.stringify(currentMatch || this.savedFlows[0]));
          }
        }
        this._renderFlowSelect();
      } catch {
        // Keep current graph on transient error.
      }
      if (this.el.flowName) this.el.flowName.value = this.flow.name || 'Pharmacovigilance — ICSR AE Triage';
      this.renderCanvas();
      this.renderSettings();
      await this.loadTraces();
    }

    _renderFlowSelect() {
      const sel = this.el.flowSelect;
      if (!sel) return;
      sel.replaceChildren();
      const list = this.savedFlows.length ? this.savedFlows : [this.flow];
      for (const f of list) {
        const opt = document.createElement('option');
        opt.value = String(f.id || f.name || 'default');
        opt.textContent = f.name || 'Untitled Flow';
        opt.selected = (f.id && f.id === this.flow?.id) || (!f.id && f.name === this.flow?.name);
        sel.appendChild(opt);
      }
    }

    addNode(type, x, y) {
      const meta = this._typeMeta(type);
      const id = `n_${type}_${Date.now().toString(36).slice(-4)}`;
      this.flow.nodes.push({ id, type, label: meta.label, x, y, config: this._defaultConfig(type) });
      this.selectedNodeId = id;
      this.renderCanvas();
      this.renderSettings();
      this.switchTab('settings');
    }

    deleteNode(nodeId) {
      this.flow.nodes = this.flow.nodes.filter((n) => n.id !== nodeId);
      this.flow.edges = this.flow.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      if (this.selectedNodeId === nodeId) this.selectedNodeId = null;
      this.renderCanvas();
      this.renderSettings();
    }

    _updateCounts() {
      if (this.el.counts) {
        this.el.counts.textContent = `${this.flow.nodes.length} nodes, ${this.flow.edges.length} connections`;
      }
    }

    renderCanvas() {
      if (!this.el.nodesLayer) return;
      this.el.nodesLayer.replaceChildren();
      this._updateCounts();

      for (const node of this.flow.nodes) {
        const meta = this._typeMeta(node.type);
        const card = document.createElement('div');
        const stateCls = this.nodeStates[node.id] ? ` is-${this.nodeStates[node.id]}` : '';
        card.className = `ab-node${this.selectedNodeId === node.id ? ' is-selected' : ''}${stateCls}`;
        card.dataset.nodeId = node.id;
        card.style.left = `${node.x}px`;
        card.style.top = `${node.y}px`;

        const head = document.createElement('div');
        head.className = 'ab-node-head';
        const icon = document.createElement('span');
        icon.className = `ab-pal-icon ${meta.tone}`;
        icon.textContent = meta.code;
        const textWrap = document.createElement('div');
        textWrap.style.minWidth = '0';
        const title = document.createElement('div');
        title.className = 'ab-node-title';
        title.textContent = node.label || meta.label;
        const sub = document.createElement('div');
        sub.className = 'ab-node-type';
        sub.textContent = meta.role;
        textWrap.append(title, sub);
        head.append(icon, textWrap);

        const body = document.createElement('div');
        body.className = 'ab-node-body';
        const cfg = node.config || {};
        const addKv = (k, v) => {
          const row = document.createElement('div');
          row.className = 'ab-node-kv';
          const ks = document.createElement('span');
          ks.textContent = k;
          const vs = document.createElement('span');
          vs.textContent = String(v);
          row.append(ks, vs);
          body.appendChild(row);
        };
        if (node.type === 'agent') {
          addKv('Model', cfg.model || 'llama3.2:3b');
          addKv('Temp', cfg.temperature ?? 0.2);
        } else if (node.type === 'rag') {
          addKv('Source', 'sovereign.db');
          addKv('Top-K', cfg.top_k ?? 4);
        } else if (node.type === 'guardrail') {
          addKv('Policy', 'Break-Stop');
          addKv('Mode', cfg.mode || 'auto');
        } else if (node.type === 'system_prompt') {
          const p = document.createElement('div');
          p.textContent = (cfg.system_prompt || '').slice(0, 56) || 'Reusable prompt';
          body.appendChild(p);
        } else if (node.type === 'input') {
          const p = document.createElement('div');
          p.textContent = 'Receives prompt from Playground or Workspace.';
          body.appendChild(p);
        } else if (node.type === 'output') {
          const p = document.createElement('div');
          p.textContent = 'Grounded answer returns here.';
          body.appendChild(p);
        } else {
          const p = document.createElement('div');
          p.textContent = 'Routes branch automatically.';
          body.appendChild(p);
        }

        const portIn = document.createElement('div');
        portIn.className = 'ab-port ab-port-in';
        portIn.dataset.portNode = node.id;
        portIn.dataset.portDir = 'in';
        portIn.title = 'Connect input here';

        const portOut = document.createElement('div');
        portOut.className = 'ab-port ab-port-out';
        portOut.dataset.portNode = node.id;
        portOut.dataset.portDir = 'out';
        portOut.title = 'Drag to connect output';

        portOut.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          this.connectingFrom = { nodeId: node.id, x: e.clientX, y: e.clientY };
        });

        card.addEventListener('pointerdown', (e) => {
          if (e.target.classList.contains('ab-port')) return;
          this.selectedNodeId = node.id;
          this.draggingNode = {
            nodeId: node.id,
            startX: e.clientX,
            startY: e.clientY,
            origX: node.x,
            origY: node.y,
            moved: false,
          };
          this.el.nodesLayer.querySelectorAll('.ab-node').forEach((n) => n.classList.toggle('is-selected', n.dataset.nodeId === node.id));
          this.renderSettings();
        });

        card.append(head, body, portIn, portOut);
        this.el.nodesLayer.appendChild(card);
      }

      // Dynamically expand scrollable canvas stage & SVG wire layer so no node ever clips.
      let maxRight = 840;
      let maxBottom = 460;
      for (const n of this.flow.nodes) {
        maxRight = Math.max(maxRight, (Number(n.x) || 0) + 280);
        maxBottom = Math.max(maxBottom, (Number(n.y) || 0) + 180);
      }
      const stageW = Math.max(this.el.canvasWrap?.clientWidth || 720, maxRight + 100);
      const stageH = Math.max(this.el.canvasWrap?.clientHeight || 500, maxBottom + 100);
      this.el.nodesLayer.style.width = `${stageW}px`;
      this.el.nodesLayer.style.height = `${stageH}px`;
      if (this.el.edgesSvg) {
        this.el.edgesSvg.style.width = `${stageW}px`;
        this.el.edgesSvg.style.height = `${stageH}px`;
        this.el.edgesSvg.setAttribute('viewBox', `0 0 ${stageW} ${stageH}`);
      }

      this.renderEdges();
    }

    renderEdges(tempPointer = null) {
      if (!this.el.edgesSvg) return;
      const svgNS = 'http://www.w3.org/2000/svg';
      this.el.edgesSvg.replaceChildren();
      const layerRect = this.el.nodesLayer.getBoundingClientRect();

      const getPortCenter = (nodeId, dir) => {
        const el = this.el.nodesLayer.querySelector(`[data-node-id="${nodeId}"] .ab-port-${dir}`);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left - layerRect.left + r.width / 2, y: r.top - layerRect.top + r.height / 2 };
      };

      for (const edge of this.flow.edges) {
        const p1 = getPortCenter(edge.source, 'out');
        const p2 = getPortCenter(edge.target, 'in');
        if (!p1 || !p2) continue;
        const dx = Math.max(48, Math.abs(p2.x - p1.x) * 0.5);
        const dStr = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
        const disconnect = () => {
          this.flow.edges = this.flow.edges.filter((e) => e.id !== edge.id);
          this._updateCounts();
          this.renderEdges();
          app.view.toast('Connection removed');
        };
        // Invisible wide hit path makes clicking thin wires effortless.
        const hitEl = document.createElementNS(svgNS, 'path');
        hitEl.setAttribute('d', dStr);
        hitEl.setAttribute('class', 'ab-edge-hit');
        const hitTitle = document.createElementNS(svgNS, 'title');
        hitTitle.textContent = 'Click to disconnect';
        hitEl.appendChild(hitTitle);
        hitEl.addEventListener('click', disconnect);

        const pathEl = document.createElementNS(svgNS, 'path');
        pathEl.setAttribute('d', dStr);
        const st = this.nodeStates[edge.target] || '';
        pathEl.setAttribute('class', `ab-edge-path${st ? ` is-${st}` : ''}`);
        const title = document.createElementNS(svgNS, 'title');
        title.textContent = 'Click to disconnect';
        pathEl.appendChild(title);
        pathEl.addEventListener('click', disconnect);
        this.el.edgesSvg.append(hitEl, pathEl);
      }

      if (this.connectingFrom && tempPointer) {
        const p1 = getPortCenter(this.connectingFrom.nodeId, 'out');
        if (p1) {
          const x2 = tempPointer.x - layerRect.left;
          const y2 = tempPointer.y - layerRect.top;
          const dx = Math.max(40, Math.abs(x2 - p1.x) * 0.5);
          const temp = document.createElementNS(svgNS, 'path');
          temp.setAttribute('d', `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${x2 - dx} ${y2}, ${x2} ${y2}`);
          temp.setAttribute('class', 'ab-edge-path is-temp');
          this.el.edgesSvg.appendChild(temp);
        }
      }
    }

    _onPointerMove(e) {
      if (this.draggingNode) {
        const node = this.flow.nodes.find((n) => n.id === this.draggingNode.nodeId);
        if (!node) return;
        const dx = e.clientX - this.draggingNode.startX;
        const dy = e.clientY - this.draggingNode.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) this.draggingNode.moved = true;
        node.x = Math.max(8, Math.round(this.draggingNode.origX + dx));
        node.y = Math.max(8, Math.round(this.draggingNode.origY + dy));
        const card = this.el.nodesLayer?.querySelector(`[data-node-id="${node.id}"]`);
        if (card) {
          card.style.left = `${node.x}px`;
          card.style.top = `${node.y}px`;
        }
        this.renderEdges();
      } else if (this.connectingFrom) {
        this.renderEdges({ x: e.clientX, y: e.clientY });
      }
    }

    _onPointerUp(e) {
      if (this.connectingFrom) {
        const targetEl = document.elementFromPoint(e.clientX, e.clientY);
        const port = targetEl?.closest?.('.ab-port-in');
        const targetId = port?.dataset?.portNode;
        const sourceId = this.connectingFrom.nodeId;
        if (targetId && targetId !== sourceId) {
          const exists = this.flow.edges.some((ed) => ed.source === sourceId && ed.target === targetId);
          if (!exists) {
            this.flow.edges.push({ id: `e_${Date.now().toString(36)}`, source: sourceId, target: targetId });
            this._updateCounts();
          }
        }
        this.connectingFrom = null;
        this.renderEdges();
      }
      if (this.draggingNode) {
        const wasClick = !this.draggingNode.moved;
        this.draggingNode = null;
        if (wasClick) this.switchTab('settings');
      }
    }

    renderSettings() {
      const box = this.el.settingsBody;
      if (!box) return;
      box.replaceChildren();

      // Always display a clean node-selector dropdown so any node can be picked without clicking the canvas.
      const pickerCard = document.createElement('div');
      pickerCard.className = 'ab-node-picker-card';
      const pickerLbl = document.createElement('label');
      pickerLbl.setAttribute('for', 'abNodeSelect');
      pickerLbl.textContent = 'Select Node to Edit';
      const pickerSel = document.createElement('select');
      pickerSel.id = 'abNodeSelect';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = this.flow.nodes.length ? 'Choose a node…' : 'No nodes in this flow';
      pickerSel.appendChild(placeholder);
      for (const n of this.flow.nodes) {
        const meta = this._typeMeta(n.type);
        const opt = document.createElement('option');
        opt.value = n.id;
        opt.textContent = `${n.label || meta.label} (${meta.role})`;
        opt.selected = n.id === this.selectedNodeId;
        pickerSel.appendChild(opt);
      }
      pickerSel.addEventListener('change', (e) => {
        this.selectedNodeId = e.target.value || null;
        this.el.nodesLayer?.querySelectorAll('.ab-node').forEach((card) => {
          card.classList.toggle('is-selected', card.dataset.nodeId === this.selectedNodeId);
        });
        const picked = this.el.nodesLayer?.querySelector(`[data-node-id="${this.selectedNodeId}"]`);
        picked?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        this.renderSettings();
      });
      pickerCard.append(pickerLbl, pickerSel);
      box.appendChild(pickerCard);

      const node = this.flow.nodes.find((n) => n.id === this.selectedNodeId);
      if (!node) {
        const empty = document.createElement('div');
        empty.className = 'ab-play-empty-sub';
        empty.style.padding = '16px 6px';
        empty.style.textAlign = 'center';
        empty.textContent = 'Select a node above or click one on the canvas to configure its model, prompt, or parameters.';
        box.appendChild(empty);
        return;
      }
      const mkField = (labelText, inputEl) => {
        const wrap = document.createElement('div');
        wrap.className = 'field';
        wrap.style.marginBottom = '0';
        const lbl = document.createElement('label');
        lbl.textContent = labelText;
        wrap.append(lbl, inputEl);
        return wrap;
      };

      const nameIn = document.createElement('input');
      nameIn.type = 'text';
      nameIn.value = node.label || '';
      nameIn.addEventListener('input', (e) => {
        node.label = e.target.value;
        const titleEl = this.el.nodesLayer?.querySelector(`[data-node-id="${node.id}"] .ab-node-title`);
        if (titleEl) titleEl.textContent = node.label;
      });
      box.appendChild(mkField('Node Label', nameIn));

      node.config = node.config || {};
      if (node.type === 'agent') {
        const sel = document.createElement('select');
        this.availableModels.forEach((m) => {
          const opt = document.createElement('option');
          opt.value = m;
          opt.textContent = m;
          sel.appendChild(opt);
        });
        sel.value = node.config.model || this.availableModels[0];
        sel.addEventListener('change', (e) => {
          node.config.model = e.target.value;
          this.renderCanvas();
        });
        box.appendChild(mkField('Local Ollama Model', sel));

        const temp = document.createElement('input');
        temp.type = 'number';
        temp.step = '0.1';
        temp.min = '0';
        temp.max = '1.5';
        temp.value = String(node.config.temperature ?? 0.2);
        temp.addEventListener('input', (e) => {
          node.config.temperature = parseFloat(e.target.value) || 0.2;
        });
        box.appendChild(mkField('Temperature', temp));

        const maxTok = document.createElement('input');
        maxTok.type = 'number';
        maxTok.min = '64';
        maxTok.max = '1024';
        maxTok.value = String(node.config.max_tokens ?? 384);
        maxTok.addEventListener('input', (e) => {
          node.config.max_tokens = parseInt(e.target.value, 10) || 384;
        });
        box.appendChild(mkField('Max Tokens', maxTok));

        const sys = document.createElement('textarea');
        sys.rows = 4;
        sys.value = node.config.system_prompt || '';
        sys.addEventListener('input', (e) => { node.config.system_prompt = e.target.value; });
        box.appendChild(mkField('System Prompt', sys));
      } else if (node.type === 'rag') {
        const topK = document.createElement('input');
        topK.type = 'number';
        topK.min = '1';
        topK.max = '10';
        topK.value = String(node.config.top_k ?? 4);
        topK.addEventListener('input', (e) => {
          node.config.top_k = Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 4));
          this.renderCanvas();
        });
        box.appendChild(mkField('Top-K Passages (data/sovereign.db)', topK));
      } else if (node.type === 'system_prompt') {
        const sys = document.createElement('textarea');
        sys.rows = 5;
        sys.value = node.config.system_prompt || '';
        sys.addEventListener('input', (e) => { node.config.system_prompt = e.target.value; });
        box.appendChild(mkField('Prompt Instructions', sys));
      } else if (node.type === 'guardrail') {
        const mode = document.createElement('select');
        [['auto', 'Auto-detect'], ['adverse_event_triage', 'Adverse Event Safety'], ['social_media_signal', 'Social Media Signal Detection'], ['patient_adherence', 'Patient Support & Adherence'], ['mir_routing', 'MIR Interaction Check'], ['mlr_compliance', 'MLR Compliance'], ['protocol_deviation', 'Protocol Deviation']].forEach(([v, lbl]) => {
          const opt = document.createElement('option');
          opt.value = v;
          opt.textContent = lbl;
          mode.appendChild(opt);
        });
        mode.value = node.config.mode || 'auto';
        mode.addEventListener('change', (e) => {
          node.config.mode = e.target.value;
          this.renderCanvas();
        });
        box.appendChild(mkField('Guardrail Policy Mode', mode));
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-secondary btn-sm';
      delBtn.style.marginTop = '8px';
      delBtn.style.color = '#dc2626';
      delBtn.textContent = 'Delete Node';
      delBtn.addEventListener('click', () => this.deleteNode(node.id));
      box.appendChild(delBtn);
    }

    async validateFlow() {
      try {
        const res = await fetch('/api/pharma/flows/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.flow),
        });
        const data = await res.json();
        if (data.valid) {
          app.view.toast(`Valid DAG · ${data.waves.length} parallel wave(s)`);
        } else {
          app.view.toast(`Invalid: ${(data.errors || []).join('; ')}`);
        }
        return data;
      } catch (err) {
        app.view.toast(`Validate error: ${err.message}`);
        return null;
      }
    }

    async autoLayout() {
      const val = await this.validateFlow();
      if (!val || !val.valid || !val.waves?.length) return;
      const maxRows = Math.max(1, ...val.waves.map((w) => w.length));
      const rowGap = 158;
      const colGap = 276;
      const totalH = maxRows * rowGap;
      const viewH = this.el.canvasWrap?.clientHeight || 520;
      const baseTop = Math.max(48, Math.round((viewH - totalH) * 0.5) + 12);

      val.waves.forEach((waveIds, wIdx) => {
        const waveH = waveIds.length * rowGap;
        const startY = baseTop + Math.max(0, Math.round((totalH - waveH) * 0.5));
        waveIds.forEach((nid, rIdx) => {
          const n = this.flow.nodes.find((x) => x.id === nid);
          if (n) {
            n.x = 52 + wIdx * colGap;
            n.y = startY + rIdx * rowGap;
          }
        });
      });
      this.renderCanvas();
      if (this.el.canvasWrap) {
        this.el.canvasWrap.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
      }
      app.view.toast(`Centered ${this.flow.nodes.length} nodes across ${val.waves.length} parallel wave(s)`);
    }

    async saveFlow() {
      if (this.el.flowName) this.flow.name = this.el.flowName.value.trim() || 'Pharma RAG Agent';
      try {
        const res = await fetch('/api/pharma/flows', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.flow),
        });
        const data = await res.json();
        if (data.flow) {
          this.flow = data.flow;
          const idx = this.savedFlows.findIndex((f) => f.id && f.id === data.flow.id);
          if (idx >= 0) this.savedFlows[idx] = data.flow;
          else this.savedFlows.unshift(data.flow);
          this._renderFlowSelect();
        }
        app.view.toast(`Saved "${this.flow.name}"`);
      } catch (err) {
        app.view.toast(`Save failed: ${err.message}`);
      }
    }

    async triggerIngest() {
      if (!this.el.ingestBtn) return;
      this.el.ingestBtn.disabled = true;
      this.el.ingestBtn.textContent = 'Indexing…';
      try {
        await fetch('/api/pharma/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        await this.refresh();
      } finally {
        this.el.ingestBtn.disabled = false;
        this.el.ingestBtn.textContent = 'Re-index CSV';
      }
    }

    _appendPlayMsg(role, text) {
      if (!this.el.playMessages) return null;
      const empty = this.el.playMessages.querySelector('.ab-play-empty');
      if (empty) empty.remove();
      const div = document.createElement('div');
      div.className = `ab-play-msg ${role === 'user' ? 'is-user' : 'is-ai'}`;
      div.textContent = text;
      this.el.playMessages.appendChild(div);
      this.el.playMessages.scrollTop = this.el.playMessages.scrollHeight;
      return div;
    }

    stopFlow() {
      if (this.abortController) {
        this.abortController.abort();
        this.abortController = null;
      }
    }

    clearPlayground() {
      this.stopFlow();
      if (this.el.playMessages && this._initialPlayEmptyHtml) {
        this.el.playMessages.innerHTML = this._initialPlayEmptyHtml;
      }
      if (this.el.playInput) this.el.playInput.value = '';
      if (this.el.playStatus) this.el.playStatus.textContent = 'Ready';
      this.el.playClearBtn?.classList.add('hidden');
      this.nodeStates = {};
      this.renderCanvas();
    }

    async runFlow() {
      if (this.running) return;
      const prompt = (this.el.playInput?.value || '').trim();
      if (!prompt) return;
      this.el.playInput.value = '';
      this._appendPlayMsg('user', prompt);
      const aiMsg = this._appendPlayMsg('ai', 'Starting parallel flow…');

      this.running = true;
      this.abortController = new AbortController();
      this.nodeStates = {};
      this.renderCanvas();
      this.el.playRunBtn.disabled = true;
      this.el.playClearBtn?.classList.add('hidden');
      this.el.playStopBtn?.classList.remove('hidden');
      const started = Date.now();
      this.timerHandle = setInterval(() => {
        if (this.el.playStatus) this.el.playStatus.textContent = `Running… ${Math.floor((Date.now() - started) / 1000)}s`;
      }, 1000);

      try {
        const res = await fetch('/api/pharma/flows/run/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input: prompt, graph: this.flow }),
          signal: this.abortController.signal,
        });
        if (!res.ok || !res.body) {
          const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
          throw new Error(err.error || `HTTP ${res.status}`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const evLine = frame.split('\n').find((l) => l.startsWith('event:'));
            const dLine = frame.split('\n').find((l) => l.startsWith('data:'));
            if (!evLine || !dLine) continue;
            const evName = evLine.slice(6).trim();
            const evData = JSON.parse(dLine.slice(5).trim());
            if (evName === 'node_start') {
              this.nodeStates[evData.node_id] = 'running';
              this.renderCanvas();
            } else if (evName === 'node_done') {
              this.nodeStates[evData.node_id] = evData.status || 'ok';
              this.renderCanvas();
            } else if (evName === 'done' && evData.trace) {
              if (aiMsg) aiMsg.textContent = evData.answer_text || `Completed (${evData.trace.break_stop_status})`;
              if (this.el.playStatus) this.el.playStatus.textContent = `Done · ${((evData.trace.total_latency_ms || 0) / 1000).toFixed(1)}s`;
              await this.loadTraces(evData.trace.trace_id);
            } else if (evName === 'error') {
              throw new Error(evData.error || 'Flow error');
            }
          }
        }
      } catch (err) {
        if (aiMsg) aiMsg.textContent = err.name === 'AbortError' ? 'Stopped.' : `Error: ${err.message}`;
        if (this.el.playStatus) this.el.playStatus.textContent = err.name === 'AbortError' ? 'Cancelled' : 'Error';
      } finally {
        clearInterval(this.timerHandle);
        this.timerHandle = null;
        this.running = false;
        this.abortController = null;
        this.el.playRunBtn.disabled = false;
        this.el.playStopBtn?.classList.add('hidden');
        this.el.playClearBtn?.classList.remove('hidden');
      }
    }

    async openTrace(traceId) {
      this.switchTab('traces');
      await this.loadTraces(traceId);
    }

    async loadTraces(focusId = null) {
      try {
        const res = await fetch('/api/pharma/traces?limit=25');
        if (!res.ok) return;
        const data = await res.json();
        this.traces = data.traces || [];
        this._renderObservability(focusId);
      } catch {
        // Keep last traces on transient error.
      }
    }

    _renderObservability(focusId = null) {
      if (!this._traceFilterBound) {
        this._traceFilterBound = true;
        this._traceFilter = 'ALL';
        this._traceQuery = '';
        const searchEl = document.getElementById('abTraceSearch');
        searchEl?.addEventListener('input', (e) => {
          this._traceQuery = e.target.value.trim().toLowerCase();
          this._renderObservability(this.selectedTraceId);
        });
        document.getElementById('abTraceFilters')?.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-tf]');
          if (!btn) return;
          this._traceFilter = btn.dataset.tf;
          document.querySelectorAll('#abTraceFilters .ab-tf-btn').forEach((b) => b.classList.toggle('active', b === btn));
          this._renderObservability(this.selectedTraceId);
        });
      }

      const all = this.traces || [];
      const total = all.length;
      const totalSpans = all.reduce((acc, t) => acc + (t.spans || []).length, 0);
      if (this.el.kpiRuns) this.el.kpiRuns.textContent = String(total);
      const kpiSpansEl = document.getElementById('abKpiSpans');
      if (kpiSpansEl) kpiSpansEl.textContent = String(totalSpans);
      if (this.el.kpiLatency) {
        if (total) {
          const avg = all.reduce((s, t) => s + (t.total_latency_ms || 0), 0) / total;
          this.el.kpiLatency.textContent = `${(avg / 1000).toFixed(1)}s`;
        } else this.el.kpiLatency.textContent = '—';
      }
      if (this.el.kpiPass) {
        if (total) {
          const passed = all.filter((t) => t.break_stop_status === 'PASS').length;
          this.el.kpiPass.textContent = `${Math.round((passed / total) * 100)}%`;
        } else this.el.kpiPass.textContent = '—';
      }

      const q = this._traceQuery || '';
      const f = this._traceFilter || 'ALL';
      const filtered = all.filter((t) => {
        if (f !== 'ALL' && t.break_stop_status !== f) return false;
        if (!q) return true;
        return `${t.use_case_label || ''} ${t.trace_id || ''} ${t.models_chain || ''} ${t.input_preview || ''}`.toLowerCase().includes(q);
      });

      if (!this.el.tracesList) return;
      this.el.tracesList.replaceChildren();
      if (!filtered.length) {
        const d = document.createElement('div');
        d.className = 'ab-play-empty-sub';
        d.style.padding = '16px';
        d.style.textAlign = 'center';
        d.textContent = total ? 'No matching traces.' : 'No traces yet. Run a flow to inspect span timings.';
        this.el.tracesList.appendChild(d);
        this.el.traceWaterfall?.classList.add('hidden');
        return;
      }

      const activeTrace = (focusId && filtered.find((t) => t.trace_id === focusId)) || filtered[0];
      this.selectedTraceId = activeTrace.trace_id;

      for (const tr of filtered) {
        const item = document.createElement('div');
        item.className = `ab-trace-item${tr.trace_id === this.selectedTraceId ? ' active' : ''}`;
        const top = document.createElement('div');
        top.className = 'ab-trace-item-top';
        const nm = document.createElement('span');
        nm.textContent = tr.use_case_label || tr.trace_id;
        const badge = document.createElement('span');
        badge.className = tr.break_stop_status === 'HARD_BLOCK' ? 'badge bad' : tr.break_stop_status === 'ESCALATE' ? 'badge warn' : 'badge ok';
        badge.textContent = tr.break_stop_status.replace('_', ' ');
        top.append(nm, badge);

        const metaRow = document.createElement('div');
        metaRow.className = 'ab-trace-meta-row';
        const timeStr = (tr.created_at || '').slice(11, 19);
        const spanCount = (tr.spans || []).length;
        metaRow.textContent = `${((tr.total_latency_ms || 0) / 1000).toFixed(1)}s · ${spanCount} spans${timeStr ? ` · ${timeStr}` : ''}`;

        const sub = document.createElement('div');
        sub.className = 'ab-trace-item-sub';
        sub.textContent = tr.input_preview || tr.models_chain || '';

        item.append(top, metaRow, sub);
        item.addEventListener('click', () => {
          this.selectedTraceId = tr.trace_id;
          this._renderWaterfall(tr);
          this.el.tracesList.querySelectorAll('.ab-trace-item').forEach((el) => el.classList.remove('active'));
          item.classList.add('active');
        });
        this.el.tracesList.appendChild(item);
      }

      this._renderWaterfall(activeTrace);
    }

    _renderWaterfall(trace) {
      const wf = this.el.traceWaterfall;
      if (!wf || !trace) return;
      wf.replaceChildren();
      const spans = trace.spans || [];
      const totalMs = Math.max(100, trace.total_latency_ms || 100);
      const maxWave = spans.reduce((m, s) => Math.max(m, s.wave ?? 0), 0) + 1;

      // Header summary with Copy JSON button
      const hdr = document.createElement('div');
      hdr.className = 'ab-wf-header';
      const title = document.createElement('span');
      title.className = 'ab-wf-title';
      title.textContent = `${trace.trace_id} · ${maxWave} wave(s) · ${(totalMs / 1000).toFixed(1)}s`;
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(JSON.stringify(trace, null, 2));
          copyBtn.textContent = 'Copied';
          setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1200);
        } catch {
          // Ignore clipboard errors in restricted contexts.
        }
      });
      hdr.append(title, copyBtn);
      wf.appendChild(hdr);

      // Referenced clinical trial citations
      if (trace.citations && trace.citations.length) {
        const cites = document.createElement('div');
        cites.className = 'ab-wf-cites';
        trace.citations.slice(0, 4).forEach((c) => {
          const pill = document.createElement('span');
          pill.className = 'ab-wf-cite-pill';
          pill.textContent = `${c.nct_id || 'N/A'}${c.score != null ? ` (${c.score})` : ''}`;
          cites.appendChild(pill);
        });
        wf.appendChild(cites);
      }

      // Time ruler
      const ruler = document.createElement('div');
      ruler.className = 'ab-wf-ruler';
      ['0s', `${(totalMs / 2000).toFixed(1)}s`, `${(totalMs / 1000).toFixed(1)}s`].forEach((lbl) => {
        const s = document.createElement('span');
        s.textContent = lbl;
        ruler.appendChild(s);
      });
      wf.appendChild(ruler);

      // Span cards with wave badge, input summary, timeline bar, and expandable JSON
      for (const sp of spans) {
        const card = document.createElement('div');
        card.className = 'ab-wf-card';

        const head = document.createElement('div');
        head.className = 'ab-wf-head';
        const l = document.createElement('span');
        const wavePill = document.createElement('span');
        wavePill.className = 'ab-wf-wave';
        wavePill.textContent = `W${(sp.wave ?? 0) + 1}`;
        l.append(wavePill, document.createTextNode(`${sp.label} · ${sp.model}`));
        const r = document.createElement('strong');
        r.textContent = `${((sp.latency_ms || 0) / 1000).toFixed(1)}s`;
        head.append(l, r);

        const track = document.createElement('div');
        track.className = 'ab-wf-track';
        const bar = document.createElement('div');
        const leftPct = Math.min(94, Math.max(0, ((sp.start_offset_ms || 0) / totalMs) * 100));
        const widthPct = Math.max(5, Math.min(100 - leftPct, ((sp.latency_ms || 0) / totalMs) * 100));
        bar.className = `ab-wf-bar${sp.status === 'bad' ? ' is-bad' : sp.status === 'warn' ? ' is-warn' : ''}`;
        bar.style.left = `${leftPct}%`;
        bar.style.width = `${widthPct}%`;
        track.appendChild(bar);

        const inp = document.createElement('div');
        inp.className = 'ab-wf-input';
        inp.textContent = sp.input_summary || '';

        const det = document.createElement('details');
        const sum = document.createElement('summary');
        sum.style.fontSize = '10.5px';
        sum.style.color = '#6b7280';
        sum.style.cursor = 'pointer';
        sum.textContent = 'View output JSON';
        const pre = document.createElement('pre');
        pre.className = 'ab-wf-json';
        pre.textContent = JSON.stringify(sp.output, null, 2);
        det.append(sum, pre);

        card.append(head, track, inp, det);
        wf.appendChild(card);
      }
      wf.classList.remove('hidden');
    }
  }

  /* ------------------------------------------------------------------------
     ChimeraProfileMenuController
     Manages left-bottom & top-right profile icons, local profile editing
     (stored in localStorage), dropdown popover, and working local logout.
     ------------------------------------------------------------------------ */
  class ChimeraProfileMenuController {
    constructor(workspaceApp) {
      this.workspaceApp = workspaceApp;
      this.storageKey = 'chimera_local_profile_v2';
      this.logoutKey = 'chimera_local_logged_out_v1';
      this.el = {
        sidebarBtn: document.getElementById('sidebarProfileBtn'),
        sidebarAvatar: document.getElementById('sidebarProfileAvatar'),
        sidebarName: document.getElementById('sidebarProfileName'),
        topbarWrap: document.getElementById('topbarProfileWrap'),
        topbarBtn: document.getElementById('topbarProfileBtn'),
        topbarAvatar: document.getElementById('topbarProfileAvatar'),
        topbarLogoutBtn: document.getElementById('topbarLogoutBtn'),
        popover: document.getElementById('profileMenuPopover'),
        menuAvatar: document.getElementById('menuProfileAvatar'),
        menuName: document.getElementById('menuProfileName'),
        menuEditBtn: document.getElementById('menuEditProfileBtn'),
        menuSettingsBtn: document.getElementById('menuSettingsBtn'),
        menuLogoutBtn: document.getElementById('menuLogoutBtn'),
        profileForm: document.getElementById('profileForm'),
        nameInput: document.getElementById('profileDisplayNameInput'),
        logoutOverlay: document.getElementById('logoutOverlay'),
        signBackInBtn: document.getElementById('signBackInBtn'),
      };
    }

    _readProfile() {
      try {
        const raw = JSON.parse(localStorage.getItem(this.storageKey) || '{}');
        const name = String(raw.name || '').trim();
        if (!name || name === 'Local Operator') return { name: 'Diviyan' };
        return { name };
      } catch {
        return { name: 'Diviyan' };
      }
    }

    _initials(name) {
      const clean = String(name || 'Diviyan').trim();
      if (clean.toLowerCase() === 'diviyan') return 'DV';
      const parts = clean.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
      return clean.slice(0, 2).toUpperCase();
    }

    _applyProfile() {
      const prof = this._readProfile();
      const initials = this._initials(prof.name);
      [this.el.sidebarAvatar, this.el.topbarAvatar, this.el.menuAvatar].forEach((el) => {
        if (el) el.textContent = initials;
      });
      if (this.el.sidebarName) this.el.sidebarName.textContent = prof.name;
      if (this.el.menuName) this.el.menuName.textContent = prof.name;
    }

    _closePopover() {
      this.el.popover?.classList.add('hidden');
      this.el.topbarBtn?.setAttribute('aria-expanded', 'false');
    }

    _openProfileModal() {
      this._closePopover();
      const prof = this._readProfile();
      if (this.el.nameInput) this.el.nameInput.value = prof.name;
      this.workspaceApp.view.openModal('profileModal');
    }

    _logout() {
      this._closePopover();
      localStorage.setItem(this.logoutKey, '1');
      this.el.logoutOverlay?.classList.remove('hidden');
    }

    _signIn() {
      localStorage.removeItem(this.logoutKey);
      this.el.logoutOverlay?.classList.add('hidden');
      this.workspaceApp.view.toast('Signed in');
    }

    start() {
      if (!this.el.topbarBtn && !this.el.sidebarBtn) return;
      this._applyProfile();
      if (localStorage.getItem(this.logoutKey) === '1') {
        this.el.logoutOverlay?.classList.remove('hidden');
      }

      this.el.topbarBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = this.el.popover?.classList.contains('hidden');
        this.el.popover?.classList.toggle('hidden', !willOpen);
        this.el.topbarBtn?.setAttribute('aria-expanded', String(Boolean(willOpen)));
      });

      this.el.sidebarBtn?.addEventListener('click', () => this._openProfileModal());
      this.el.menuEditBtn?.addEventListener('click', () => this._openProfileModal());
      this.el.menuSettingsBtn?.addEventListener('click', () => {
        this._closePopover();
        this.workspaceApp.view.openModal('settingsModal');
      });
      this.el.topbarLogoutBtn?.addEventListener('click', () => this._logout());
      this.el.menuLogoutBtn?.addEventListener('click', () => this._logout());
      this.el.signBackInBtn?.addEventListener('click', () => this._signIn());

      this.el.profileForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = (this.el.nameInput?.value || '').trim() || 'Diviyan';
        localStorage.setItem(this.storageKey, JSON.stringify({ name }));
        this._applyProfile();
        this.workspaceApp.view.closeModal('profileModal');
        this.workspaceApp.view.toast('Profile updated');
      });

      document.addEventListener('click', (e) => {
        if (this.el.topbarWrap && !this.el.topbarWrap.contains(e.target)) {
          this._closePopover();
        }
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this._closePopover();
      });
    }
  }

  const app = new ChimeraWorkspaceController();
  app.start();
  const pharmaGraphController = new ChimeraPharmaGraphController();
  pharmaGraphController.start();
  new ChimeraProfileMenuController(app).start();
})();
