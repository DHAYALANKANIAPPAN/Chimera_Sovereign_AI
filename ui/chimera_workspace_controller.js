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
    dashboard: { title: 'Dashboard', sub: 'Real host telemetry, Ollama inventory, and SQLite audit state', cta: '+ Add Dependency' },
    workspace: { title: 'AI Workspace', sub: 'Calm local chat with file insert, inline model switcher, and voice input', cta: '+ Register Model' },
    gateway: { title: 'Model Gateway', sub: 'Local Ollama Playground with live 5-step policy trace', cta: '+ Register Model' },
    pharma: { title: 'Pharma Graph', sub: 'Sequential LangChain + LangGraph Break-Stop pipeline with offline trace inspector', cta: 'Refresh Status' },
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
        snowToggleBtn: document.getElementById('snowToggleBtn'),
        snowCanvas: document.getElementById('snowCanvas'),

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
      requestAnimationFrame(() => {
        this.syncNavPill();
        if (viewName === 'dashboard') this.syncDashRangePill();
        if (viewName === 'workspace') this.syncWsHistoryPill();
        if (viewName === 'gateway') this.syncGwRouterPill();
        if (viewName === 'continuity') this.syncScenarioPill();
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
      this.el.kpiLatencyNote.textContent = avgMs ? 'Mean non-blocked local latency' : 'No completed requests yet';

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
        ['Ollama Endpoint', (data.ollama_host || 'http://127.0.0.1:11434').replace('http://', '')],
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
            desc: roleHints[m.name] || (m.installed ? 'Local model' : 'Not pulled yet'),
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
        empty.appendChild(document.createTextNode('Click a preset above or write a prompt and press '));
        const strong = document.createElement('strong');
        strong.textContent = 'Send';
        empty.append(strong, document.createTextNode(' to see the governed response here.'));
        container.appendChild(empty);
        this.el.gwMetricTtft.textContent = '—';
        this.el.gwMetricLatency.textContent = '—';
        this.el.gwMetricTokens.textContent = '—';
        this.el.gwMetricCost.textContent = '₹0.00';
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
        this.el.gwMetricCost.textContent = '₹0.00';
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
        { num: '4', title: 'Routed', detail: isRunning ? 'Selecting local Ollama model…' : 'Waiting for request…' },
        { num: '5', title: 'Logged', detail: isRunning ? 'Awaiting SQLite audit commit…' : 'Waiting for request…' },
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
          detailText = `#${trace.audit_id} · ${shortHash} saved to SQLite`;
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
          ok.textContent = 'All live local checks passed — zero gaps found.';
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
        td.textContent = 'Select a scenario and click Run Check to test local resilience.';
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
      this.chainMode = localStorage.getItem('chimera_ws_chain_mode_v1') === '1';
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
        this.view.renderChat(this.chatMessages, this.activeModel, this.isBusy, this.lastGwTrace, this.lastGwTtft);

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
      const chain = this._getActivePharmaChain();
      targetMsg.model = `${chain.model_a} → ${chain.model_b} → ${chain.model_c}`;
      targetMsg.content = '*Starting LangGraph chain…*';
      this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, true);

      const res = await fetch('/api/pharma/graph/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: promptText,
          use_case: 'auto',
          model_a: chain.model_a,
          model_b: chain.model_b,
          model_c: chain.model_c,
        }),
        signal: this.wsAbort.signal,
      });
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const progress = [];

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
            progress.push(`- ⏳ **${evData.label}** (${evData.model})…`);
            targetMsg.content = progress.join('\n');
            this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, true);
          } else if (evName === 'node_done') {
            const sec = ((evData.latency_ms || 0) / 1000).toFixed(1);
            const icon = evData.status === 'bad' ? '🔴' : evData.status === 'warn' ? '🟡' : '🟢';
            if (progress.length) progress[progress.length - 1] = `- ${icon} **${evData.label}** (${evData.model} · ${sec}s)`;
            targetMsg.content = progress.join('\n');
            this.view.renderWorkspaceChat(this.wsMessages, this.activeModel, true);
          } else if (evName === 'done' && evData.trace) {
            targetMsg.traceId = evData.trace.trace_id;
            targetMsg.content = evData.answer_text || `Decision: **${evData.trace.break_stop_status}** (${evData.trace.trace_id})`;
            if (typeof pharmaGraphController !== 'undefined') {
              pharmaGraphController.loadTraces(evData.trace.trace_id);
            }
          } else if (evName === 'error') {
            throw new Error(evData.error || 'Chain error');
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
      if (this.isBusy) return;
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
              ? `Remove "${target.title}" from your local chat history?`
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
        this.view.toast('Gateway settings saved locally');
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
     6. ChimeraSnowEffectHandler
     Interactive icy-blue canvas snowfall (Chimera palette: #7CC4FA / #BAE6FD / #E0F2FE):
       - Gentle ambient snowflakes that deflect sideways/downward near cursor
       - Soft bottom snowbank that naturally grows and spreads over time
       - Sweeping mouse over the drift brushes, parts, and clears it smoothly
       - Clicking near the drift triggers a soft icy-blue snow splash
       - Smooth fade-in/out when toggled On/Off
     ------------------------------------------------------------------------ */
  class ChimeraSnowEffectHandler {
    constructor(canvas, toggleBtn) {
      this.canvas = canvas;
      this.ctx = canvas ? canvas.getContext('2d') : null;
      this.toggleBtn = toggleBtn;
      this.storageKey = 'chimera_snow_enabled';
      this.flakes = [];
      this.particles = [];
      this.snowballs = [];
      this.maxParticles = 140;
      this.maxSnowballs = 14;
      this.binSize = 6;
      this.drift = [];
      this.maxDrift = 48;
      this.startedAt = 0;
      this.capOpacity = 0;
      this.cursor = { x: -999, y: -999, vx: 0, vy: 0, active: false, lastAt: 0 };
      this.lastBrushAt = 0;
      this.fadeTimer = null;
      this.rafId = null;
      this.width = 0;
      this.height = 0;
      this.enabled = this._readPreference();

      this._onResize = () => this._resize();
      this._onPointerMove = (e) => this._handleMove(e);
      this._onPointerLeave = () => { this.cursor.active = false; };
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
      window.addEventListener('mousemove', this._onPointerMove, { passive: true });
      document.addEventListener('mouseleave', this._onPointerLeave, { passive: true });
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
      // Spread slightly wider so accumulated drifts grow organically.
      for (let off = -3; off <= 3; off += 1) {
        const j = idx + off;
        if (j < 0 || j >= this.drift.length) continue;
        const w = Math.max(0.18, 1 - Math.abs(off) * 0.24);
        this.drift[j] = Math.min(this.maxDrift, this.drift[j] + amount * w);
      }
    }

    _disturbSnowbank(clientX, radiusBins, force, puffCount, pushDir = 0) {
      const center = Math.floor(clientX / this.binSize);
      let scooped = 0;

      for (let off = -radiusBins; off <= radiusBins; off += 1) {
        const j = center + off;
        if (j < 0 || j >= this.drift.length) continue;
        const falloff = Math.cos((off / (radiusBins + 1)) * (Math.PI / 2));
        const take = Math.min(this.drift[j], force * falloff);
        this.drift[j] = Math.max(0, this.drift[j] - take);
        scooped += take;
      }

      // Roll the brushed snow into soft round snowball clumps (instead of splitting water/waves).
      if (scooped > 1.8) {
        const dir = pushDir >= 0 ? 1 : -1;
        const existing = this.snowballs.find((b) => Math.abs(b.x - clientX) < 38);
        if (existing) {
          existing.r = Math.min(13, existing.r + Math.min(1.6, scooped * 0.08));
          existing.vx = Math.max(-4.5, Math.min(4.5, existing.vx * 0.5 + dir * (1.2 + Math.min(2.2, Math.abs(pushDir) * 0.14))));
          existing.life = Math.min(480, existing.life + 140);
        } else {
          if (this.snowballs.length >= this.maxSnowballs) this.snowballs.shift();
          this.snowballs.push({
            x: clientX + dir * (radiusBins * this.binSize * 0.45),
            y: this.height - Math.max(4, this._driftHeightAt(clientX)),
            vx: dir * (1.0 + Math.min(2.6, Math.abs(pushDir) * 0.15)),
            vy: -0.9 - Math.random() * 0.8,
            r: Math.max(4.5, Math.min(10, 3.8 + scooped * 0.18)),
            rot: Math.random() * Math.PI * 2,
            life: 420,
          });
        }
      }

      // Tiny powdery wisps that float up gently from the brushed path.
      for (let i = 0; i < Math.min(puffCount, 5); i += 1) {
        const spread = (Math.random() - 0.5) * radiusBins * this.binSize * 0.9;
        this._pushParticle({
          x: clientX + spread,
          y: this.height - Math.max(3, this._driftHeightAt(clientX + spread)),
          vx: (Math.random() - 0.5) * 1.6 + Math.max(-1.8, Math.min(1.8, pushDir * 0.1)),
          vy: -(0.9 + Math.random() * 1.5),
          r: 1.4 + Math.random() * 1.8,
          alpha: 0.6 + Math.random() * 0.25,
          gravity: 0.08,
          sparkle: false,
        });
      }
    }

    _handleMove(event) {
      if (!this.enabled || document.hidden) return;
      const now = performance.now();
      const dt = Math.max(1, now - (this.cursor.lastAt || now));
      const dx = this.cursor.active ? event.clientX - this.cursor.x : 0;
      const dy = this.cursor.active ? event.clientY - this.cursor.y : 0;
      this.cursor.vx = (dx / dt) * 16;
      this.cursor.vy = (dy / dt) * 16;
      this.cursor.x = event.clientX;
      this.cursor.y = event.clientY;
      this.cursor.lastAt = now;
      this.cursor.active = true;

      if (!this.drift.length) return;
      const surfaceY = this.height - this._driftHeightAt(event.clientX);
      if (event.clientY < surfaceY - 18) return;

      if (now - this.lastBrushAt < 22) return;
      this.lastBrushAt = now;
      this._disturbSnowbank(event.clientX, 7, 5.2, 5, this.cursor.vx);
    }

    _handleBurst(event) {
      if (!this.enabled || document.hidden || !this.drift.length) return;
      if (this.toggleBtn && this.toggleBtn.contains(event.target)) return;
      const surfaceY = this.height - this._driftHeightAt(event.clientX);
      if (event.clientY < surfaceY - 28) return;
      this._disturbSnowbank(event.clientX, 11, 10.5, 20, 0);
    }

    _pushParticle(p) {
      if (this.particles.length >= this.maxParticles) {
        this.particles.shift();
      }
      this.particles.push(p);
    }

    _applyState() {
      clearTimeout(this.fadeTimer);
      document.body.classList.toggle('snow-active', this.enabled);
      if (this.toggleBtn) {
        this.toggleBtn.classList.toggle('active', this.enabled);
        this.toggleBtn.setAttribute('aria-pressed', String(this.enabled));
        this.toggleBtn.title = this.enabled ? 'Turn off winter snow' : 'Turn on winter snow';
      }
      if (this.enabled) {
        if (!this.startedAt) this.startedAt = performance.now();
        if (!this.flakes.length) this._seedFlakes();
        if (!this.drift.length) this._seedDrift();
        this._startLoop();
      } else {
        document.documentElement.style.setProperty('--snow-cap-opacity', '0');
        // Wait for the CSS opacity fade-out before halting rAF and clearing.
        this.fadeTimer = setTimeout(() => {
          if (!this.enabled) {
            this._stopLoop();
            this.particles = [];
            this.snowballs = [];
            this.capOpacity = 0;
            this.startedAt = 0;
            this._seedDrift();
            this.ctx.clearRect(0, 0, this.width, this.height);
          }
        }, 440);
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
      // Start completely clear on page load — snow accumulates gradually over time.
      this.drift = new Array(bins).fill(0);
      this.snowballs = [];
      this.capOpacity = 0;
      document.documentElement.style.setProperty('--snow-cap-opacity', '0');
    }

    _seedFlakes() {
      const count = Math.min(105, Math.max(48, Math.round(this.width / 17)));
      this.flakes = Array.from({ length: count }, () => ({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        r: 1.4 + Math.random() * 2.8,
        vx: 0,
        vy: 0.42 + Math.random() * 0.92,
        boostY: 0,
        drift: 0.28 + Math.random() * 0.52,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.45 + Math.random() * 0.45,
        sparkle: Math.random() < 0.24,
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
      // Only relax very steep cliffs so cleared paths stay calm (no water/wave sloshing).
      for (let i = 1; i < this.drift.length - 1; i += 1) {
        const leftDiff = this.drift[i] - this.drift[i - 1];
        const rightDiff = this.drift[i] - this.drift[i + 1];
        if (leftDiff > 2.2) {
          const shift = (leftDiff - 2.2) * 0.08;
          this.drift[i] -= shift;
          this.drift[i - 1] += shift;
        }
        if (rightDiff > 2.2) {
          const shift = (rightDiff - 2.2) * 0.08;
          this.drift[i] -= shift;
          this.drift[i + 1] += shift;
        }
      }
    }

    _drawSnowballs() {
      const ctx = this.ctx;
      for (let i = this.snowballs.length - 1; i >= 0; i -= 1) {
        const b = this.snowballs[i];
        b.x += b.vx;
        b.vx *= 0.965;
        b.rot += b.vx * 0.08;
        b.vy += 0.14;
        b.y += b.vy;
        const groundY = this.height - Math.max(0, this._driftHeightAt(b.x)) - b.r * 0.65;
        if (b.y > groundY) {
          b.y = groundY;
          b.vy = 0;
        }
        b.life -= 1;
        if (b.life < 120) b.r *= 0.992;
        if (b.life <= 0 || b.r < 1.8 || b.x < -30 || b.x > this.width + 30) {
          if (b.x >= 0 && b.x <= this.width) this._depositSnow(b.x, 0.9);
          this.snowballs.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot);
        ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
        ctx.shadowBlur = 7;
        ctx.shadowOffsetY = 2;
        const g = ctx.createRadialGradient(-b.r * 0.3, -b.r * 0.3, b.r * 0.15, 0, 0, b.r);
        g.addColorStop(0, 'rgba(255, 255, 255, 1)');
        g.addColorStop(0.75, 'rgba(248, 250, 252, 0.96)');
        g.addColorStop(1, 'rgba(226, 232, 240, 0.92)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, b.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    _drawSnowbank() {
      const ctx = this.ctx;
      const n = this.drift.length;
      if (n < 2) return;

      // Crisp realistic soft white snowbank with subtle neutral depth shadow (zero blue tint).
      const grad = ctx.createLinearGradient(0, this.height - this.maxDrift, 0, this.height);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
      grad.addColorStop(0.55, 'rgba(248, 250, 252, 0.95)');
      grad.addColorStop(1, 'rgba(236, 240, 243, 0.92)');

      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.10)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = -2;
      ctx.beginPath();
      ctx.moveTo(0, this.height);
      for (let i = 0; i < n; i += 1) {
        ctx.lineTo(i * this.binSize, this.height - this.drift[i]);
      }
      ctx.lineTo(this.width, this.height);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Delicate neutral shadow rim so the white drift reads cleanly on light backgrounds.
      ctx.shadowColor = 'transparent';
      ctx.beginPath();
      for (let i = 0; i < n; i += 1) {
        const x = i * this.binSize;
        const y = this.height - this.drift[i];
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
      ctx.lineWidth = 1.25;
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
        ctx.shadowColor = 'rgba(100, 116, 139, 0.25)';
        ctx.shadowBlur = 2.5;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.lineWidth = 1.25;
        const arm = r * 1.48;
        for (let i = 0; i < 3; i += 1) {
          ctx.beginPath();
          ctx.moveTo(-arm, 0);
          ctx.lineTo(arm, 0);
          ctx.stroke();
          ctx.rotate(Math.PI / 3);
        }
      } else {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.beginPath();
        ctx.arc(x, y + 0.6, r + 0.75, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.beginPath();
        ctx.arc(x, y, r * 0.92, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    _drawFrame(t) {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.width, this.height);

      const repulseRadius = 110;
      const repulseSq = repulseRadius * repulseRadius;

      // 1. Falling icy-blue snowflakes with gentle mouse deflection and natural accumulation.
      for (const f of this.flakes) {
        if (this.cursor.active) {
          const dx = f.x - this.cursor.x;
          const dy = f.y - this.cursor.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < repulseSq && distSq > 1) {
            const dist = Math.sqrt(distSq);
            const strength = (1 - dist / repulseRadius) * 0.55;
            f.vx += (dx / dist) * strength + Math.max(-1.2, Math.min(1.2, this.cursor.vx * 0.04));
            f.boostY += Math.abs(dy / dist) * strength * 0.65 + 0.15;
          }
        }

        f.vx *= 0.94;
        f.boostY *= 0.93;
        f.x += Math.sin(t * f.drift + f.phase) * 0.45 + f.vx;
        f.y += f.vy + Math.min(3.5, f.boostY);

        const floorY = this.height - this._driftHeightAt(f.x);
        if (f.y >= floorY) {
          this._depositSnow(f.x, 0.26);
          f.y = -8;
          f.x = Math.random() * this.width;
          f.vx = 0;
          f.boostY = 0;
        }
        if (f.x > this.width + 8) f.x = -8;
        if (f.x < -8) f.x = this.width + 8;

        this._drawSnowItem(f.x, f.y, f.r, f.alpha, f.sparkle, t * 0.35 + f.phase);
      }

      // Decay cursor velocity gently so stationary pointer stops pushing.
      this.cursor.vx *= 0.85;
      this.cursor.vy *= 0.85;

      // 2. Smooth bottom white snow drift + gradually build composer cap opacity over ~45s.
      if (this.startedAt) {
        const elapsedSec = (performance.now() - this.startedAt) * 0.001;
        const targetCap = Math.min(1, Math.max(0, (elapsedSec - 6) / 40));
        if (Math.abs(targetCap - this.capOpacity) > 0.02) {
          this.capOpacity = targetCap;
          document.documentElement.style.setProperty('--snow-cap-opacity', targetCap.toFixed(2));
        }
      }
      this._smoothDrift();
      if (this.drift.some((h) => h > 0.4)) {
        this._drawSnowbank();
      }
      this._drawSnowballs();

      // 3. Displaced icy-blue snow puffs from brushing or clicking the drift.
      for (let i = this.particles.length - 1; i >= 0; i -= 1) {
        const p = this.particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        p.vx *= 0.985;

        const floorY = this.height - this._driftHeightAt(p.x);
        if (p.vy > 0 && p.y >= floorY) {
          this._depositSnow(p.x, 0.58);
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
      this.traces = [];
      this.nodeSpans = {};
      this.selectedNode = null;
      this.selectedTraceId = null;
      this.nodeOrder = [
        'retrieve_evidence',
        'extract_facts',
        'evaluate_rules_and_verify',
        'guard_schema_and_finalize',
      ];
      this.el = {
        statusPills: document.getElementById('pharmaStatusPills'),
        datasetNote: document.getElementById('pharmaDatasetNote'),
        ingestBtn: document.getElementById('pharmaIngestBtn'),
        chainSummary: document.getElementById('pharmaChainSummary'),
        modelA: document.getElementById('pharmaModelA'),
        modelB: document.getElementById('pharmaModelB'),
        modelC: document.getElementById('pharmaModelC'),
        askWorkspaceBtn: document.getElementById('pharmaAskWorkspaceBtn'),
        selectedPromptWrap: document.getElementById('pharmaSelectedPromptWrap'),
        selectedPrompt: document.getElementById('pharmaSelectedPrompt'),
        graphFlow: document.getElementById('pharmaGraphFlow'),
        nodeInspector: document.getElementById('pharmaNodeInspector'),
        niTitle: document.getElementById('pharmaNiTitle'),
        niJson: document.getElementById('pharmaNiJson'),
        niClose: document.getElementById('pharmaNiClose'),
        gnMeta: {
          retrieve_evidence: document.getElementById('pharmaGnMeta1'),
          extract_facts: document.getElementById('pharmaGnMeta2'),
          evaluate_rules_and_verify: document.getElementById('pharmaGnMeta3'),
          guard_schema_and_finalize: document.getElementById('pharmaGnMeta4'),
        },
        decisionBanner: document.getElementById('pharmaDecisionBanner'),
        decisionKicker: document.getElementById('pharmaDecisionKicker'),
        decisionTitle: document.getElementById('pharmaDecisionTitle'),
        overallBadge: document.getElementById('pharmaOverallBadge'),
        factsGrid: document.getElementById('pharmaFactsGrid'),
        citationsStrip: document.getElementById('pharmaCitationsStrip'),
        citationsHead: document.getElementById('pharmaCitationsHead'),
        citationsList: document.getElementById('pharmaCitationsList'),
        citationsSub: document.getElementById('pharmaCitationsSub'),
        toggleJsonBtn: document.getElementById('pharmaToggleJsonBtn'),
        copyGoldenBtn: document.getElementById('pharmaCopyGoldenBtn'),
        goldenJson: document.getElementById('pharmaGoldenJson'),
        refreshTracesBtn: document.getElementById('pharmaRefreshTracesBtn'),
        tracesBody: document.getElementById('pharmaTracesBody'),
        traceDetail: document.getElementById('pharmaTraceDetail'),
      };
    }

    start() {
      if (!this.el.graphFlow) return;
      this.el.ingestBtn?.addEventListener('click', () => this.triggerIngest());
      this.el.refreshTracesBtn?.addEventListener('click', () => this.loadTraces(this.selectedTraceId));
      this.el.copyGoldenBtn?.addEventListener('click', () => this.copyGolden());
      this.el.toggleJsonBtn?.addEventListener('click', () => this.toggleRawJson());
      this.el.niClose?.addEventListener('click', () => this.closeInspector());
      this.el.askWorkspaceBtn?.addEventListener('click', () => {
        app.chainMode = true;
        localStorage.setItem('chimera_ws_chain_mode_v1', '1');
        if (app.view.el.wsChainToggleBtn) {
          app.view.el.wsChainToggleBtn.classList.add('is-active');
          app.view.el.wsChainToggleBtn.setAttribute('aria-pressed', 'true');
        }
        app.activeView = 'workspace';
        app.view.showView('workspace');
        app.view.el.wsInput?.focus();
      });
      this.el.graphFlow.querySelectorAll('.pharma-graph-node').forEach((btn) => {
        btn.addEventListener('click', () => this.inspectNode(btn.dataset.node));
      });
      [this.el.modelA, this.el.modelB, this.el.modelC].forEach((sel) => {
        sel?.addEventListener('change', () => this._saveChainSelection());
      });
      this.refresh();
    }

    _badgeClass(status) {
      if (status === 'HARD_BLOCK' || status === 'bad' || status === 'error') return 'badge bad';
      if (status === 'ESCALATE' || status === 'warn') return 'badge warn';
      if (status === 'PASS' || status === 'ok') return 'badge ok';
      return 'badge neutral';
    }

    _bannerTone(status) {
      if (status === 'HARD_BLOCK' || status === 'bad' || status === 'error') return 'is-bad';
      if (status === 'ESCALATE' || status === 'warn') return 'is-warn';
      if (status === 'PASS' || status === 'ok') return 'is-ok';
      return 'is-idle';
    }

    _humanLabel(val) {
      return String(val || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    }

    _makeDot(label, tone) {
      const span = document.createElement('span');
      span.className = `pharma-meta-dot is-${tone}`;
      span.textContent = label;
      return span;
    }

    _makePill(label, cls) {
      const span = document.createElement('span');
      span.className = cls;
      span.textContent = label;
      return span;
    }

    _saveChainSelection() {
      const cfg = {
        model_a: this.el.modelA?.value || 'llama3.2:3b',
        model_b: this.el.modelB?.value || 'llama3.2:3b',
        model_c: this.el.modelC?.value || 'llama3.2:3b',
      };
      localStorage.setItem('chimera_pharma_chain_v1', JSON.stringify(cfg));
      if (this.el.chainSummary) {
        this.el.chainSummary.textContent = (cfg.model_a === cfg.model_b && cfg.model_b === cfg.model_c)
          ? `${cfg.model_a} (fast hot-RAM)`
          : `${cfg.model_a} → ${cfg.model_b} → ${cfg.model_c}`;
      }
    }

    toggleRawJson() {
      if (!this.el.goldenJson) return;
      const isHidden = this.el.goldenJson.classList.toggle('hidden');
      this.el.copyGoldenBtn?.classList.toggle('hidden', isHidden);
      if (this.el.toggleJsonBtn) this.el.toggleJsonBtn.textContent = isHidden ? 'Raw JSON' : 'Hide JSON';
    }

    closeInspector() {
      this.selectedNode = null;
      this.el.nodeInspector?.classList.add('hidden');
      this.el.graphFlow?.querySelectorAll('.pharma-graph-node').forEach((n) => n.classList.remove('is-selected'));
    }

    inspectNode(nodeName) {
      if (!nodeName || !this.el.nodeInspector) return;
      if (this.selectedNode === nodeName && !this.el.nodeInspector.classList.contains('hidden')) {
        this.closeInspector();
        return;
      }
      this.selectedNode = nodeName;
      this.el.graphFlow?.querySelectorAll('.pharma-graph-node').forEach((n) => {
        n.classList.toggle('is-selected', n.dataset.node === nodeName);
      });
      const span = this.nodeSpans[nodeName];
      if (this.el.niTitle) {
        this.el.niTitle.textContent = span
          ? `${span.label} · ${span.model} · ${((span.latency_ms || 0) / 1000).toFixed(1)}s`
          : `${this._humanLabel(nodeName)} · No trace loaded`;
      }
      if (this.el.niJson) {
        this.el.niJson.textContent = span
          ? JSON.stringify(span.output, null, 2)
          : 'Turn on Chain Mode in AI Workspace and ask a question to populate this graph.';
      }
      this.el.nodeInspector.classList.remove('hidden');
    }

    async refresh() {
      try {
        const res = await fetch('/api/pharma/status');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        this._renderStatus(data);
        this._populateModels(data.available_models || [], data.default_models || {});
      } catch (err) {
        if (this.el.statusPills) {
          this.el.statusPills.replaceChildren(this._makeDot(`Offline (${err.message})`, 'bad'));
        }
      }
      await this.loadTraces(this.selectedTraceId);
    }

    _renderStatus(data) {
      const sdk = data.sdk || {};
      const ds = data.dataset || {};
      if (this.el.statusPills) {
        this.el.statusPills.replaceChildren(
          this._makeDot(sdk.langchain && sdk.langgraph ? 'LangGraph Ready' : 'SDK Missing', sdk.langchain && sdk.langgraph ? 'ok' : 'bad'),
          this._makeDot(sdk.langfuse_configured ? 'Langfuse Connected' : 'Local SQLite Traces', sdk.langfuse_configured ? 'ok' : 'info')
        );
      }
      if (this.el.datasetNote) {
        this.el.datasetNote.textContent = ds.record_count > 0
          ? `${Number(ds.record_count).toLocaleString()} trials · ${Number(ds.embedding_count || 0).toLocaleString()} vectors`
          : 'No CSV loaded yet';
      }
      if (this.el.gnMeta.retrieve_evidence && ds.embedding_count > 0 && !this.nodeSpans.retrieve_evidence) {
        this.el.gnMeta.retrieve_evidence.textContent = `${Number(ds.embedding_count).toLocaleString()} vectors`;
      }
    }

    _populateModels(models, defaults) {
      const list = models.length ? models : ['llama3.2:3b', 'deepseek-r1:1.5b', 'qwen3.5:4b'];
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem('chimera_pharma_chain_v1') || '{}'); } catch { saved = {}; }
      const targets = [
        [this.el.modelA, saved.model_a || defaults.model_a || list[0]],
        [this.el.modelB, saved.model_b || defaults.model_b || list[0]],
        [this.el.modelC, saved.model_c || defaults.model_c || list[0]],
      ];
      for (const [select, preferred] of targets) {
        if (!select) continue;
        select.replaceChildren();
        for (const name of list) {
          const opt = document.createElement('option');
          opt.value = name;
          opt.textContent = name;
          select.appendChild(opt);
        }
        select.value = list.includes(preferred) ? preferred : list[0];
      }
      this._saveChainSelection();
    }

    _displayTrace(item) {
      if (!item) return;
      this.selectedTraceId = item.trace_id;
      this.nodeSpans = {};
      this.closeInspector();
      this.el.graphFlow?.querySelectorAll('.pharma-graph-node').forEach((n) => n.classList.remove('is-running', 'is-ok', 'is-warn', 'is-bad'));
      this.el.graphFlow?.querySelectorAll('.pharma-graph-edge').forEach((e) => e.classList.remove('is-active', 'is-ok', 'is-warn', 'is-bad'));

      (item.spans || []).forEach((span) => {
        this.nodeSpans[span.node] = span;
        const status = span.status || 'ok';
        const nodeEl = this.el.graphFlow?.querySelector(`[data-node="${span.node}"]`);
        if (nodeEl) nodeEl.classList.add(`is-${status}`);
        const sec = ((span.latency_ms || 0) / 1000).toFixed(1);
        if (this.el.gnMeta[span.node]) {
          this.el.gnMeta[span.node].textContent = span.node === 'retrieve_evidence'
            ? `${span.output?.hits || 0} hits · ${sec}s`
            : `${span.model} · ${sec}s`;
        }
        const idx = this.nodeOrder.indexOf(span.node);
        if (idx >= 0 && idx < 3) {
          const edge = this.el.graphFlow?.querySelector(`[data-edge="${idx + 1}"]`);
          if (edge) edge.classList.add(`is-${status}`);
        }
      });

      if (this.el.selectedPromptWrap && this.el.selectedPrompt) {
        this.el.selectedPrompt.textContent = item.input_preview || '';
        this.el.selectedPromptWrap.classList.toggle('hidden', !item.input_preview);
      }

      const g = item.golden_output || {};
      const status = item.break_stop_status || g.break_stop_status || 'PASS';
      if (this.el.decisionBanner) this.el.decisionBanner.className = `pharma-decision-banner ${this._bannerTone(status)}`;
      if (this.el.decisionKicker) this.el.decisionKicker.textContent = item.use_case_label || this._humanLabel(item.use_case_id);
      if (this.el.overallBadge) {
        this.el.overallBadge.className = this._badgeClass(status);
        this.el.overallBadge.textContent = status.replace('_', ' ');
      }

      let headline = 'Completed';
      const tiles = [];
      if (g.use_case === 'adverse_event_triage') {
        headline = `${this._humanLabel(g.event_classification)} · ${this._humanLabel(g.regulatory_reporting)}`;
        tiles.push(['Drug / Product', g.extracted_drug || 'Unspecified']);
        tiles.push(['Reporting', this._humanLabel(g.regulatory_reporting)]);
        tiles.push(['Symptoms', (g.symptoms || []).join(', ') || 'None extracted']);
        tiles.push(['Triggers', (g.seriousness_triggers || []).map((t) => this._humanLabel(t)).join(', ') || 'None (non-serious)']);
      } else if (g.use_case === 'mlr_compliance') {
        headline = `${this._humanLabel(g.compliance)} (Risk ${g.risk_score ?? 0}/2)`;
        tiles.push(['Drug / Product', g.extracted_drug || 'Unspecified']);
        tiles.push(['Risk Score', `${g.risk_score ?? 0} / 2`]);
        tiles.push(['Flagged Phrases', (g.flagged_phrases || []).join(', ') || 'None']);
        tiles.push(['Action', g.recommended_action || 'Standard review']);
      } else if (g.use_case === 'protocol_deviation') {
        headline = `${this._humanLabel(g.deviation_category)} · ${this._humanLabel(g.required_capa)}`;
        tiles.push(['Site', g.site_reference || 'Unspecified']);
        tiles.push(['Delay', g.detected_delay || 'Not specified']);
        tiles.push(['CAPA', this._humanLabel(g.required_capa)]);
        tiles.push(['Endpoint', g.compromised_endpoint || 'None identified']);
      } else {
        headline = `Route to ${this._humanLabel(g.department)} (Urgency ${g.urgency_score ?? 1}/2)`;
        tiles.push(['Drug / Product', g.extracted_drug || 'Unspecified']);
        tiles.push(['Department', this._humanLabel(g.department)]);
        tiles.push(['Urgency', `${g.urgency_score ?? 1} / 2`]);
        tiles.push(['Risk Factors', (g.key_risk_factors || []).map((t) => this._humanLabel(t)).join(', ') || 'Routine']);
      }
      if (this.el.decisionTitle) this.el.decisionTitle.textContent = headline;
      if (this.el.factsGrid) {
        this.el.factsGrid.replaceChildren();
        for (const [lbl, val] of tiles) {
          const tile = document.createElement('div');
          tile.className = 'pharma-fact-tile';
          const l = document.createElement('div');
          l.className = 'pharma-fact-label';
          l.textContent = lbl;
          const v = document.createElement('div');
          v.className = 'pharma-fact-value';
          v.textContent = String(val);
          tile.append(l, v);
          this.el.factsGrid.appendChild(tile);
        }
        this.el.factsGrid.classList.remove('hidden');
      }
      if (this.el.goldenJson) this.el.goldenJson.textContent = JSON.stringify(g, null, 2);
      if (this.el.citationsSub) this.el.citationsSub.textContent = `${item.trace_id} · ${((item.total_latency_ms || 0) / 1000).toFixed(1)}s`;
      this._renderCitations(item.citations || []);
    }

    _renderCitations(citations) {
      if (!this.el.citationsStrip || !this.el.citationsList) return;
      this.el.citationsList.replaceChildren();
      if (!citations.length) {
        this.el.citationsStrip.classList.add('hidden');
        return;
      }
      if (this.el.citationsHead) this.el.citationsHead.textContent = `Matched Clinical Trials (${citations.length})`;
      for (const c of citations) {
        const row = document.createElement('div');
        row.className = 'pharma-cs-item';
        const left = document.createElement('div');
        left.style.minWidth = '0';
        const title = document.createElement('div');
        title.className = 'pharma-cs-title';
        title.textContent = `${c.nct_id || 'N/A'} · ${c.sponsor || 'Sponsor N/A'} · ${c.phase || 'Phase N/A'}`;
        const meta = document.createElement('div');
        meta.className = 'pharma-cs-meta';
        meta.textContent = `${c.condition ? `${c.condition} — ` : ''}${(c.title || '').slice(0, 120)}`;
        left.append(title, meta);
        const badge = this._makePill(
          c.score !== null && c.score !== undefined ? `sim ${c.score}` : (c.status || 'match'),
          'badge neutral'
        );
        row.append(left, badge);
        this.el.citationsList.appendChild(row);
      }
      this.el.citationsStrip.classList.remove('hidden');
    }

    async openTrace(traceId) {
      await this.loadTraces(traceId);
    }

    async triggerIngest() {
      if (!this.el.ingestBtn) return;
      this.el.ingestBtn.disabled = true;
      this.el.ingestBtn.textContent = 'Indexing…';
      try {
        const res = await fetch('/api/pharma/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const data = await res.json();
        if (this.el.datasetNote) this.el.datasetNote.textContent = data.ok ? 'Re-index finished' : (data.error || 'No CSV found');
        await this.refresh();
      } catch (err) {
        if (this.el.datasetNote) this.el.datasetNote.textContent = `Error: ${err.message}`;
      } finally {
        this.el.ingestBtn.disabled = false;
        this.el.ingestBtn.textContent = 'Re-index CSV';
      }
    }

    async copyGolden() {
      const txt = this.el.goldenJson?.textContent || '';
      if (!txt) return;
      try {
        await navigator.clipboard.writeText(txt);
        const old = this.el.copyGoldenBtn.textContent;
        this.el.copyGoldenBtn.textContent = 'Copied';
        setTimeout(() => { this.el.copyGoldenBtn.textContent = old; }, 1200);
      } catch {
        // Ignore clipboard errors in restricted contexts.
      }
    }

    async loadTraces(focusTraceId = null) {
      if (!this.el.tracesBody) return;
      try {
        const res = await fetch('/api/pharma/traces?limit=20');
        if (!res.ok) return;
        const data = await res.json();
        this.traces = data.traces || [];
        this._renderTraces();
        if (this.traces.length) {
          const target = (focusTraceId && this.traces.find((t) => t.trace_id === focusTraceId)) || this.traces[0];
          this._displayTrace(target);
        }
      } catch {
        // Keep existing trace view on transient failure.
      }
    }

    _renderTraces() {
      if (!this.el.tracesBody) return;
      this.el.tracesBody.replaceChildren();
      if (!this.traces.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.className = 'card-sub';
        td.textContent = 'No chained runs yet. Turn on Chain Mode in AI Workspace and send a question.';
        tr.appendChild(td);
        this.el.tracesBody.appendChild(tr);
        return;
      }
      for (const item of this.traces) {
        const tr = document.createElement('tr');
        tr.className = 'pharma-trace-row';

        const caseTd = document.createElement('td');
        caseTd.textContent = this._humanLabel(item.use_case_id);
        tr.appendChild(caseTd);

        const resTd = document.createElement('td');
        resTd.appendChild(this._makePill(item.break_stop_status.replace('_', ' '), this._badgeClass(item.break_stop_status)));
        tr.appendChild(resTd);

        const chainTd = document.createElement('td');
        chainTd.textContent = item.models_chain;
        tr.appendChild(chainTd);

        const timeTd = document.createElement('td');
        timeTd.textContent = `${((item.total_latency_ms || 0) / 1000).toFixed(1)}s`;
        tr.appendChild(timeTd);

        const idTd = document.createElement('td');
        idTd.textContent = item.trace_id;
        tr.appendChild(idTd);

        tr.addEventListener('click', () => this._displayTrace(item));
        this.el.tracesBody.appendChild(tr);
      }
    }
  }

  const app = new ChimeraWorkspaceController();
  app.start();
  const pharmaGraphController = new ChimeraPharmaGraphController();
  pharmaGraphController.start();
  new ChimeraSnowEffectHandler(app.view.el.snowCanvas, app.view.el.snowToggleBtn).start();
})();
