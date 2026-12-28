(function () {
  const { DOMAINS, CHALLENGES, STARTER_TEMPLATES } = window.PROMPT_DOJO_DATA;
  const SYNC = window.PROMPT_DOJO_SYNC;
  const STORAGE_KEY = "prompt_dojo_state_v1";

  const VAGUE_WORDS = [
    "高级感",
    "好看一点",
    "高大上",
    "大气",
    "炫酷",
    "随便",
    "差不多",
    "你看着办",
    "优化一下",
  ];

  // ---------- State ----------
  function createDefaultState() {
    return {
      updatedAt: new Date().toISOString(),
      drafts: {},
      submissions: [],
      vault: STARTER_TEMPLATES.map((t) => ({ ...t })),
      manualChecks: {},
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      return {
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        drafts: parsed.drafts && typeof parsed.drafts === "object" ? parsed.drafts : {},
        submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
        vault:
          Array.isArray(parsed.vault) && parsed.vault.length > 0
            ? parsed.vault
            : STARTER_TEMPLATES.map((t) => ({ ...t })),
        manualChecks:
          parsed.manualChecks && typeof parsed.manualChecks === "object"
            ? parsed.manualChecks
            : {},
      };
    } catch {
      return createDefaultState();
    }
  }

  let state = loadState();
  let gistConfig = SYNC ? SYNC.loadGistConfig() : { token: "", gistId: "", autoSync: true, lastSyncAt: null };
  let syncStatus = gistConfig.token && gistConfig.gistId ? "idle" : "unconfigured";
  let syncErrorMsg = "";
  let syncPushTimer = null;
  let draftDebounceTimer = null;

  const ui = {
    view: "arena",
    domainFilter: "all",
    difficultyFilter: "all",
    activeChallengeId: CHALLENGES[0].id,
    hintOpen: false,
    referenceOpen: false,
    gradeOpen: true,
    builderDomain: "web",
    builderValues: {},
    vaultDomainFilter: "all",
    vaultSearch: "",
    editingVaultId: null,
  };

  // ---------- Helpers ----------
  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function formatDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function dateKey(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function toast(message) {
    const container = $("toast-container");
    if (!container) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = message;
    container.appendChild(el);
    requestAnimationFrame(() => el.classList.add("is-show"));
    setTimeout(() => {
      el.classList.remove("is-show");
      setTimeout(() => el.remove(), 220);
    }, 2400);
  }

  function saveState(options) {
    const opts = options || {};
    state.updatedAt = opts.preserveTimestamp
      ? state.updatedAt
      : new Date().toISOString();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      toast("本地存储空间已满，请导出备份后清理");
    }
    if (!opts.skipSync && gistConfig.token && gistConfig.gistId && gistConfig.autoSync) {
      scheduleAutoPush();
    }
  }

  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        toast(successMsg || "已复制到剪贴板");
        return true;
      }
    } catch {
      // fall through
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) {
        toast(successMsg || "已复制到剪贴板");
        return true;
      }
    } catch {
      // fall through
    }
    // fallback modal
    const modal = $("copy-modal");
    const box = $("copy-modal-textarea");
    if (modal && box) {
      box.value = text;
      modal.classList.remove("is-hidden");
      box.focus();
      box.select();
    }
    return false;
  }

  function downloadJson(filename, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ---------- Domain Evaluation ----------
  function getActiveChallenge() {
    return CHALLENGES.find((c) => c.id === ui.activeChallengeId) || CHALLENGES[0];
  }

  function getBestTeacherScore(challengeId) {
    const scores = state.submissions
      .filter((s) => s.challengeId === challengeId && Number.isFinite(Number(s.teacherScore)))
      .map((s) => Number(s.teacherScore));
    if (scores.length === 0) return null;
    return Math.max(...scores);
  }

  function calculateStreak() {
    const days = new Set(
      state.submissions.map((s) => dateKey(s.createdAt)).filter(Boolean)
    );
    if (days.size === 0) return 0;
    const today = new Date();
    let streak = 0;
    const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const todayStr = dateKey(cursor.toISOString());
    if (!days.has(todayStr)) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (days.has(dateKey(cursor.toISOString()))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function evaluatePrompt(challengeId, domainId, text) {
    const domain = DOMAINS[domainId];
    const clean = String(text || "").trim();
    const manual = state.manualChecks[challengeId] || {};

    const dims = domain.dimensions.map((dim) => {
      const autoHit = clean.length > 0 && dim.patterns.some((re) => re.test(clean));
      const override = manual[dim.id];
      const hit = override !== undefined ? Boolean(override) : autoHit;
      return {
        ...dim,
        autoHit,
        manualOverride: override,
        hit,
      };
    });

    const hitCount = dims.filter((d) => d.hit).length;
    const baseScore = Math.round((hitCount / dims.length) * 80);
    let lengthBonus = 0;
    if (clean.length >= 40) lengthBonus = 5;
    if (clean.length >= 100) lengthBonus = 10;
    if (clean.length >= 180) lengthBonus = 15;
    const structureBonus = /\n|【|1\.|[-•]/.test(clean) ? 5 : 0;

    const foundVague = VAGUE_WORDS.filter((w) => clean.includes(w));
    const penalty = Math.min(10, foundVague.length * 4);
    const score = clean.length === 0 ? 0 : Math.max(0, Math.min(100, baseScore + lengthBonus + structureBonus - penalty));

    const warnings = [];
    if (clean.length > 0 && clean.length < 30) {
      warnings.push("提示词偏短（少于 30 字），AI 很容易自行脑补并输出平庸模板。");
    }
    if (foundVague.length > 0) {
      warnings.push(`检测到偏抽象表达：${foundVague.join("、")}。建议替换成具体的色彩/构图/动作/禁词。`);
    }
    const missingNames = dims.filter((d) => !d.hit).map((d) => d.name);
    if (clean.length > 0 && missingNames.length > 0) {
      warnings.push(`建议补充缺失维度：${missingNames.join("、")}。`);
    }

    return { dims, hitCount, total: dims.length, score, warnings, foundVague };
  }

  // ---------- Header & Navigation ----------
  function renderHeader() {
    const completedSet = new Set(state.submissions.map((s) => s.challengeId));
    $("header-completed").textContent = `${completedSet.size}/${CHALLENGES.length}`;
    $("header-streak").textContent = String(calculateStreak());
    renderSyncStatus();
  }

  function switchView(viewName) {
    ui.view = viewName;
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      const active = btn.dataset.view === viewName;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll(".view").forEach((sec) => {
      sec.classList.toggle("is-active", sec.id === `view-${viewName}`);
    });
    if (viewName === "progress") renderProgress();
    if (viewName === "vault") renderVault();
    if (viewName === "builder") renderBuilder();
  }

  // ---------- Arena View ----------
  function renderChallengeList() {
    const list = $("challenge-list");
    const filtered = CHALLENGES.filter((c) => {
      const okDomain = ui.domainFilter === "all" || c.domain === ui.domainFilter;
      const okDiff = ui.difficultyFilter === "all" || c.difficulty === ui.difficultyFilter;
      return okDomain && okDiff;
    });

    if (filtered.length === 0) {
      list.innerHTML = `<div class="empty-state">当前筛选下暂无题目</div>`;
      return;
    }

    if (!filtered.some((c) => c.id === ui.activeChallengeId)) {
      ui.activeChallengeId = filtered[0].id;
    }

    list.innerHTML = filtered
      .map((c) => {
        const domain = DOMAINS[c.domain];
        const best = getBestTeacherScore(c.id);
        const isActive = c.id === ui.activeChallengeId;
        return `
          <button class="challenge-item ${isActive ? "is-active" : ""}" data-id="${escapeHtml(c.id)}" type="button" role="listitem">
            <div class="challenge-item-top">
              <div class="challenge-item-tags">
                <span class="domain-dot" style="background:${escapeHtml(domain.color)}"></span>
                <span>${escapeHtml(domain.shortLabel)} · ${escapeHtml(c.type)} · ${escapeHtml(c.difficulty)}</span>
              </div>
              ${best !== null ? `<span class="challenge-item-status">✓ ${best}分</span>` : ""}
            </div>
            <div class="challenge-item-title">${escapeHtml(c.title)}</div>
          </button>
        `;
      })
      .join("");
  }

  function renderArenaWorkspace() {
    const ch = getActiveChallenge();
    const domain = DOMAINS[ch.domain];
    const best = getBestTeacherScore(ch.id);

    const domBadge = $("active-domain-badge");
    domBadge.textContent = domain.label;
    domBadge.dataset.domain = ch.domain;

    $("active-type-badge").textContent = ch.type;
    $("active-diff-badge").textContent = ch.difficulty;

    const scoreBadge = $("active-best-score");
    if (best !== null) {
      scoreBadge.textContent = `最佳 ${best} 分`;
      scoreBadge.classList.remove("is-hidden");
    } else {
      scoreBadge.classList.add("is-hidden");
    }

    $("active-title").textContent = ch.title;
    $("active-brief").textContent = ch.brief;

    const badBox = $("bad-prompt-box");
    if (ch.badPrompt) {
      badBox.classList.remove("is-hidden");
      $("active-bad-prompt").textContent = ch.badPrompt;
    } else {
      badBox.classList.add("is-hidden");
    }

    $("hint-body").textContent = ch.hint;
    $("hint-body").classList.toggle("is-hidden", !ui.hintOpen);
    $("toggle-hint-btn").textContent = ui.hintOpen ? "收起提示锦囊" : "展开提示锦囊";

    const draft = state.drafts[ch.id] || "";
    const editor = $("prompt-editor");
    if (editor.value !== draft) {
      editor.value = draft;
    }
    $("editor-char-count").textContent = `${draft.length} 字`;

    renderDiagnostic();
    renderReferenceCard();
  }

  function renderDiagnostic() {
    const ch = getActiveChallenge();
    const text = $("prompt-editor").value;
    const ev = evaluatePrompt(ch.id, ch.domain, text);

    const fill = $("readiness-fill");
    fill.style.width = `${ev.score}%`;
    fill.style.background =
      ev.score >= 75 ? "#1F6E66" : ev.score >= 45 ? "#B87424" : "#9E4630";

    $("readiness-score").textContent = `${ev.score} / 100`;
    $("readiness-summary").textContent = `命中 ${ev.hitCount} / ${ev.total} 个关键维度（点击卡片可手动切换）`;

    $("dimension-grid").innerHTML = ev.dims
      .map(
        (d) => `
        <button class="dim-card ${d.hit ? "is-hit" : ""}" data-dim-id="${escapeHtml(d.id)}" type="button">
          <div class="dim-card-head">
            <span class="dim-name">${escapeHtml(d.name)}</span>
            <span class="dim-status">${d.hit ? "已覆盖" : "待补充"}</span>
          </div>
          <div class="dim-tip">${escapeHtml(d.tip)}</div>
        </button>
      `
      )
      .join("");

    const warnBox = $("diagnostic-warnings");
    if (ev.warnings.length > 0) {
      warnBox.classList.remove("is-hidden");
      warnBox.textContent = ev.warnings.join(" ");
    } else {
      warnBox.classList.add("is-hidden");
      warnBox.textContent = "";
    }
  }

  function renderReferenceCard() {
    const ch = getActiveChallenge();
    const card = $("reference-card");
    card.classList.toggle("is-hidden", !ui.referenceOpen);
    $("toggle-reference-btn").textContent = ui.referenceOpen ? "隐藏参考示范" : "查看参考示范";
    if (!ui.referenceOpen) return;

    const userText = $("prompt-editor").value.trim() || "（尚未填写你的提示词）";
    $("compare-user-text").textContent = userText;
    $("compare-ref-text").textContent = ch.referencePrompt;
    $("reference-annotations").innerHTML = ch.annotations
      .map((a) => `<li>${escapeHtml(a)}</li>`)
      .join("");
  }

  function buildSubmissionPacket() {
    const ch = getActiveChallenge();
    const domain = DOMAINS[ch.domain];
    const userPrompt = $("prompt-editor").value.trim();
    const note = $("teacher-note-input").value.trim();
    const ev = evaluatePrompt(ch.id, ch.domain, userPrompt);
    const missing = ev.dims.filter((d) => !d.hit).map((d) => d.name);

    const lines = [
      "[PROMPT-DOJO 交卷]",
      `题目：${ch.title}（${ch.id}）`,
      `领域：${domain.label}｜题型：${ch.type}｜难度：${ch.difficulty}`,
      `场景目标：${ch.brief}`,
    ];
    if (ch.badPrompt) {
      lines.push(`原始模糊提示词：${ch.badPrompt}`);
    }
    lines.push(
      `本地自检：${ev.score} / 100（命中 ${ev.hitCount}/${ev.total}${missing.length ? `，疑似缺：${missing.join("、")}` : "，维度齐全"}）`
    );
    if (note) {
      lines.push(`我的疑问/备注：${note}`);
    }
    lines.push("", "我的提示词：", userPrompt);
    lines.push(
      "",
      "请老师按 prompt-coach 批卷模式评分、指出最关键的 2–3 个问题、给出保意升级版，并提供可登记回工作台的评分与一句核心收获。"
    );
    return lines.join("\n");
  }

  function handleSaveGrade() {
    const ch = getActiveChallenge();
    const scoreRaw = $("teacher-score-input").value.trim();
    const takeaway = $("teacher-takeaway-input").value.trim();
    const promptText = $("prompt-editor").value.trim();

    if (!scoreRaw) {
      toast("请填写老师评分（0–100）");
      return;
    }
    const score = Number(scoreRaw);
    if (!Number.isFinite(score) || score < 0 || score > 100) {
      toast("老师评分必须在 0 到 100 之间");
      return;
    }
    if (!promptText) {
      toast("提示词为空，请先写下你的提示词再登记");
      return;
    }

    const ev = evaluatePrompt(ch.id, ch.domain, promptText);
    const now = new Date().toISOString();
    state.submissions.unshift({
      id: uid("sub"),
      challengeId: ch.id,
      challengeTitle: ch.title,
      domain: ch.domain,
      localScore: ev.score,
      teacherScore: Math.round(score),
      takeaway: takeaway || "已完成批改登记",
      promptText,
      createdAt: now,
      updatedAt: now,
    });
    saveState();

    $("teacher-score-input").value = "";
    $("teacher-takeaway-input").value = "";
    renderHeader();
    renderChallengeList();
    renderArenaWorkspace();
    toast("已保存进成长档案");
  }

  // ---------- Builder View ----------
  function getBuilderDomainValues(domainId) {
    if (!ui.builderValues[domainId]) {
      ui.builderValues[domainId] = {};
    }
    return ui.builderValues[domainId];
  }

  function assembleBuilderPrompt() {
    const domain = DOMAINS[ui.builderDomain];
    const vals = getBuilderDomainValues(ui.builderDomain);
    const parts = [];
    for (const dim of domain.dimensions) {
      const v = String(vals[dim.id] || "").trim();
      if (v) {
        parts.push(`【${dim.name}】\n${v}`);
      }
    }
    if (parts.length === 0) {
      return `在左侧任意填写或点选词条，这里会实时拼装成一份结构清晰的「${domain.label}」提示词。`;
    }
    return parts.join("\n\n");
  }

  function renderBuilder() {
    const domain = DOMAINS[ui.builderDomain];
    const vals = getBuilderDomainValues(ui.builderDomain);

    document.querySelectorAll("#builder-domain-tabs .pill").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.domain === ui.builderDomain);
    });

    $("builder-blocks").innerHTML = domain.dimensions
      .map(
        (dim) => `
        <div class="builder-block">
          <div class="builder-block-head">
            <span class="builder-block-title">${escapeHtml(dim.name)}</span>
            <span class="builder-block-tip">${escapeHtml(dim.tip)}</span>
          </div>
          <textarea
            class="prompt-textarea"
            rows="2"
            style="min-height:68px;"
            data-builder-dim="${escapeHtml(dim.id)}"
            placeholder="输入${escapeHtml(dim.name)}……或点选下方常用表达"
          >${escapeHtml(vals[dim.id] || "")}</textarea>
          <div class="chip-row">
            ${dim.chips
              .map(
                (chip) =>
                  `<button class="chip" type="button" data-builder-chip="${escapeHtml(dim.id)}" data-chip-text="${escapeHtml(chip)}">+ ${escapeHtml(chip)}</button>`
              )
              .join("")}
          </div>
        </div>
      `
      )
      .join("");

    $("builder-preview-output").textContent = assembleBuilderPrompt();
  }

  function hasBuilderContent() {
    const vals = getBuilderDomainValues(ui.builderDomain);
    return Object.values(vals).some((v) => String(v || "").trim().length > 0);
  }

  // ---------- Vault View ----------
  function renderVault() {
    const q = ui.vaultSearch.trim().toLowerCase();
    const filtered = state.vault.filter((item) => {
      const okDomain =
        ui.vaultDomainFilter === "all" || item.domain === ui.vaultDomainFilter;
      const okQuery =
        !q ||
        String(item.title || "").toLowerCase().includes(q) ||
        String(item.content || "").toLowerCase().includes(q);
      return okDomain && okQuery;
    });

    const grid = $("vault-grid");
    if (filtered.length === 0) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">没有找到匹配的模板，试试换个关键词或新建一个模板。</div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((item) => {
        const domain = DOMAINS[item.domain] || DOMAINS.web;
        return `
          <article class="card vault-card" data-vault-id="${escapeHtml(item.id)}">
            <div class="vault-card-head">
              <h3 class="vault-card-title">${escapeHtml(item.title)}</h3>
              <span class="badge badge-domain" data-domain="${escapeHtml(domain.id)}">${escapeHtml(domain.shortLabel)}</span>
            </div>
            <pre class="vault-card-body">${escapeHtml(item.content)}</pre>
            <div class="vault-card-footer">
              <span class="vault-card-date">${escapeHtml(item.updatedAt || "")}</span>
              <div class="vault-card-btns">
                <button class="btn btn-secondary btn-sm" data-vault-action="copy" data-vault-id="${escapeHtml(item.id)}" type="button">复制</button>
                <button class="btn btn-ghost btn-sm" data-vault-action="edit" data-vault-id="${escapeHtml(item.id)}" type="button">编辑</button>
                <button class="btn btn-danger btn-sm" data-vault-action="delete" data-vault-id="${escapeHtml(item.id)}" type="button">删除</button>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function openVaultModal(opts) {
    const o = opts || {};
    ui.editingVaultId = o.id || null;
    $("vault-modal-title").textContent = ui.editingVaultId ? "编辑模板" : "新建模板";
    $("vault-title-input").value = o.title || "";
    $("vault-domain-select").value = o.domain || "web";
    $("vault-content-input").value = o.content || "";
    $("vault-modal").classList.remove("is-hidden");
    $("vault-title-input").focus();
  }

  function closeVaultModal() {
    $("vault-modal").classList.add("is-hidden");
    ui.editingVaultId = null;
  }

  function saveVaultModal() {
    const title = $("vault-title-input").value.trim();
    const domain = $("vault-domain-select").value;
    const content = $("vault-content-input").value.trim();
    if (!title || !content) {
      toast("请填写模板标题和内容");
      return;
    }
    const stamp = formatDate(new Date().toISOString()).slice(0, 10);
    if (ui.editingVaultId) {
      const idx = state.vault.findIndex((v) => v.id === ui.editingVaultId);
      if (idx !== -1) {
        state.vault[idx] = {
          ...state.vault[idx],
          title,
          domain,
          content,
          updatedAt: stamp,
        };
      }
      toast("模板已更新");
    } else {
      state.vault.unshift({
        id: uid("tpl"),
        title,
        domain,
        content,
        updatedAt: stamp,
      });
      toast("已存入武器库");
    }
    saveState();
    closeVaultModal();
    if (ui.view === "vault") renderVault();
    if (ui.view === "progress") renderProgress();
  }

  // ---------- Progress View ----------
  function renderProgress() {
    const subs = state.submissions;
    $("kpi-total-submissions").textContent = String(subs.length);
    $("kpi-vault-count").textContent = String(state.vault.length);

    if (subs.length > 0) {
      const avgTeacher = Math.round(
        subs.reduce((sum, s) => sum + Number(s.teacherScore || 0), 0) / subs.length
      );
      const avgLocal = Math.round(
        subs.reduce((sum, s) => sum + Number(s.localScore || 0), 0) / subs.length
      );
      $("kpi-avg-teacher").textContent = String(avgTeacher);
      $("kpi-avg-local").textContent = String(avgLocal);
    } else {
      $("kpi-avg-teacher").textContent = "—";
      $("kpi-avg-local").textContent = "—";
    }

    $("mastery-grid").innerHTML = Object.values(DOMAINS)
      .map((d) => {
        const domainChallenges = CHALLENGES.filter((c) => c.domain === d.id);
        const completedIds = new Set(
          subs.filter((s) => s.domain === d.id).map((s) => s.challengeId)
        );
        const domainSubs = subs.filter((s) => s.domain === d.id);
        const avg =
          domainSubs.length > 0
            ? Math.round(
                domainSubs.reduce((sum, s) => sum + Number(s.teacherScore || 0), 0) /
                  domainSubs.length
              )
            : null;
        const pct = Math.round((completedIds.size / domainChallenges.length) * 100);
        return `
          <div class="mastery-item">
            <div class="mastery-top">
              <span class="badge badge-domain" data-domain="${escapeHtml(d.id)}">${escapeHtml(d.label)}</span>
              <strong>${completedIds.size} / ${domainChallenges.length}</strong>
            </div>
            <div class="mastery-bar">
              <div class="mastery-fill" style="width:${pct}%;background:${escapeHtml(d.color)};"></div>
            </div>
            <div class="mastery-meta">
              <span>完成度 ${pct}%</span>
              <span>平均分：${avg !== null ? `${avg} 分` : "暂无"}</span>
            </div>
          </div>
        `;
      })
      .join("");

    const historyEl = $("history-list");
    if (subs.length === 0) {
      historyEl.innerHTML = `<div class="empty-state">还没有批改记录。去「训练场」完成第一题，发给老师批改后登记到这里吧。</div>`;
      return;
    }

    historyEl.innerHTML = subs
      .map((s) => {
        const domain = DOMAINS[s.domain] || DOMAINS.web;
        return `
          <div class="history-item">
            <div class="history-item-top">
              <div class="history-title-row">
                <span class="badge badge-domain" data-domain="${escapeHtml(domain.id)}">${escapeHtml(domain.shortLabel)}</span>
                <strong>${escapeHtml(s.challengeTitle)}</strong>
                <span class="section-hint" style="margin:0;">${escapeHtml(formatDate(s.createdAt))}</span>
              </div>
              <div class="history-scores">
                <span>自检 ${escapeHtml(s.localScore)}</span>
                <span class="badge badge-score">老师 ${escapeHtml(s.teacherScore)} 分</span>
              </div>
            </div>
            <p class="history-takeaway">收获：${escapeHtml(s.takeaway)}</p>
            <details class="history-details">
              <summary>展开当时提交的提示词</summary>
              <pre class="history-prompt-pre">${escapeHtml(s.promptText)}</pre>
            </details>
          </div>
        `;
      })
      .join("");
  }

  // ---------- Import / Export ----------
  function handleImportFile(file, mode) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || "{}"));
        if (mode === "vault") {
          const list = Array.isArray(data) ? data : data.vault;
          if (!Array.isArray(list)) {
            throw new Error("格式不正确");
          }
          const existingIds = new Set(state.vault.map((v) => v.id));
          let added = 0;
          for (const item of list) {
            if (!item || !item.title || !item.content) continue;
            if (!existingIds.has(item.id)) {
              state.vault.unshift({
                id: item.id || uid("tpl"),
                domain: DOMAINS[item.domain] ? item.domain : "web",
                title: String(item.title),
                content: String(item.content),
                updatedAt: item.updatedAt || formatDate(new Date().toISOString()).slice(0, 10),
              });
              added += 1;
            }
          }
          saveState();
          renderVault();
          toast(`已导入 ${added} 条模板`);
        } else {
          if (SYNC) {
            state = SYNC.mergeSyncState(state, data);
          } else {
            state = { ...state, ...data };
          }
          saveState();
          renderHeader();
          renderChallengeList();
          renderArenaWorkspace();
          renderVault();
          renderProgress();
          toast("已恢复并合并备份数据");
        }
      } catch {
        toast("导入失败：JSON 文件格式有误");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  // ---------- Cloud Sync ----------
  function renderSyncStatus() {
    const dot = $("sync-dot");
    const text = $("sync-status-text");
    const badge = $("sync-runtime-badge");
    const lastTime = $("sync-last-time");
    if (!dot || !text) return;

    dot.classList.remove("synced", "syncing", "error");
    if (syncStatus === "syncing") {
      dot.classList.add("syncing");
      text.textContent = "同步中…";
      if (badge) badge.textContent = "正在连接 GitHub Gist";
    } else if (syncStatus === "synced") {
      dot.classList.add("synced");
      text.textContent = "已云同步";
      if (badge) badge.textContent = "GitHub 私有 Gist 已连接";
    } else if (syncStatus === "error") {
      dot.classList.add("error");
      text.textContent = "同步失败";
      if (badge) badge.textContent = syncErrorMsg ? `同步异常：${syncErrorMsg}` : "同步失败";
    } else if (gistConfig.token && gistConfig.gistId) {
      dot.classList.add("synced");
      text.textContent = "已连接云端";
      if (badge) badge.textContent = "GitHub 私有 Gist 已连接";
    } else {
      text.textContent = "未配置云同步";
      if (badge) badge.textContent = "仅本地存储";
    }

    if (lastTime) {
      lastTime.textContent = gistConfig.lastSyncAt
        ? `上次同步：${formatDate(gistConfig.lastSyncAt)}`
        : "尚未同步";
    }
  }

  function openSyncModal() {
    $("input-gist-token").value = gistConfig.token || "";
    $("input-gist-id").value = gistConfig.gistId || "";
    $("input-auto-sync").checked = gistConfig.autoSync !== false;
    renderSyncStatus();
    $("sync-modal").classList.remove("is-hidden");
  }

  function closeSyncModal() {
    $("sync-modal").classList.add("is-hidden");
  }

  function scheduleAutoPush() {
    if (!SYNC || !gistConfig.token || !gistConfig.gistId || !gistConfig.autoSync) return;
    if (syncPushTimer) clearTimeout(syncPushTimer);
    syncPushTimer = setTimeout(() => {
      performPush(true);
    }, 1500);
  }

  async function performPull(silent) {
    if (!SYNC || !gistConfig.token || !gistConfig.gistId) {
      if (!silent) toast("请先连接 GitHub Token");
      return;
    }
    syncStatus = "syncing";
    syncErrorMsg = "";
    renderSyncStatus();
    try {
      const remote = await SYNC.pullFromGist({
        token: gistConfig.token,
        gistId: gistConfig.gistId,
      });
      if (remote) {
        state = SYNC.mergeSyncState(state, remote);
        saveState({ skipSync: true, preserveTimestamp: true });
        renderHeader();
        renderChallengeList();
        renderArenaWorkspace();
        if (ui.view === "vault") renderVault();
        if (ui.view === "progress") renderProgress();
      }
      gistConfig.lastSyncAt = new Date().toISOString();
      SYNC.saveGistConfig(gistConfig);
      syncStatus = "synced";
      renderSyncStatus();
      if (!silent) toast("已从云端拉取并合并最新数据");
    } catch (err) {
      syncStatus = "error";
      syncErrorMsg = err && err.message ? err.message : "网络或权限异常";
      renderSyncStatus();
      if (!silent) toast(`拉取失败：${syncErrorMsg}`);
    }
  }

  async function performPush(silent) {
    if (!SYNC || !gistConfig.token || !gistConfig.gistId) {
      if (!silent) toast("请先连接 GitHub Token");
      return;
    }
    syncStatus = "syncing";
    syncErrorMsg = "";
    renderSyncStatus();
    try {
      const payload = SYNC.buildSyncPayload(state);
      await SYNC.pushToGist({
        token: gistConfig.token,
        gistId: gistConfig.gistId,
        payload,
      });
      gistConfig.lastSyncAt = new Date().toISOString();
      SYNC.saveGistConfig(gistConfig);
      syncStatus = "synced";
      renderSyncStatus();
      if (!silent) toast("已推送到云端 Gist");
    } catch (err) {
      syncStatus = "error";
      syncErrorMsg = err && err.message ? err.message : "网络或权限异常";
      renderSyncStatus();
      if (!silent) toast(`推送失败：${syncErrorMsg}`);
    }
  }

  async function handleSyncConnect(e) {
    e.preventDefault();
    if (!SYNC) return;
    const token = $("input-gist-token").value.trim();
    const manualGistId = $("input-gist-id").value.trim();
    const autoSync = $("input-auto-sync").checked;
    if (!token) {
      toast("请输入 GitHub Personal Access Token");
      return;
    }

    syncStatus = "syncing";
    syncErrorMsg = "";
    renderSyncStatus();
    try {
      let targetGistId = manualGistId;
      let remotePayload = null;
      let created = false;

      if (targetGistId) {
        remotePayload = await SYNC.pullFromGist({ token, gistId: targetGistId });
      } else {
        const res = await SYNC.findOrCreateSyncGist({
          token,
          initialPayload: SYNC.buildSyncPayload(state),
        });
        targetGistId = res.gistId;
        remotePayload = res.remotePayload;
        created = res.created;
      }

      if (remotePayload) {
        state = SYNC.mergeSyncState(state, remotePayload);
        saveState({ skipSync: true, preserveTimestamp: true });
      }

      gistConfig = {
        token,
        gistId: targetGistId,
        autoSync,
        lastSyncAt: new Date().toISOString(),
      };
      SYNC.saveGistConfig(gistConfig);
      $("input-gist-id").value = targetGistId;

      if (!created) {
        await SYNC.pushToGist({
          token,
          gistId: targetGistId,
          payload: SYNC.buildSyncPayload(state),
        });
      }

      syncStatus = "synced";
      renderHeader();
      renderChallengeList();
      renderArenaWorkspace();
      if (ui.view === "vault") renderVault();
      if (ui.view === "progress") renderProgress();
      toast(created ? "已创建私有云空间并完成同步" : "已匹配现有云空间并完成双向同步");
    } catch (err) {
      syncStatus = "error";
      syncErrorMsg = err && err.message ? err.message : "连接失败";
      renderSyncStatus();
      toast(`连接失败：${syncErrorMsg}`);
    }
  }

  function handleSyncDisconnect() {
    if (!SYNC) return;
    if (syncPushTimer) clearTimeout(syncPushTimer);
    SYNC.clearGistConfig();
    gistConfig = { token: "", gistId: "", autoSync: true, lastSyncAt: null };
    syncStatus = "unconfigured";
    syncErrorMsg = "";
    $("input-gist-token").value = "";
    $("input-gist-id").value = "";
    renderSyncStatus();
    toast("已断开云同步（本地数据保留）");
  }

  // ---------- Event Binding ----------
  function bindEvents() {
    // Top navigation
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // Arena filters
    $("arena-domain-filters").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill");
      if (!btn) return;
      ui.domainFilter = btn.dataset.domain;
      document
        .querySelectorAll("#arena-domain-filters .pill")
        .forEach((p) => p.classList.toggle("is-active", p === btn));
      renderChallengeList();
      renderArenaWorkspace();
    });

    $("arena-difficulty-filters").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill");
      if (!btn) return;
      ui.difficultyFilter = btn.dataset.difficulty;
      document
        .querySelectorAll("#arena-difficulty-filters .pill")
        .forEach((p) => p.classList.toggle("is-active", p === btn));
      renderChallengeList();
      renderArenaWorkspace();
    });

    $("challenge-list").addEventListener("click", (e) => {
      const item = e.target.closest(".challenge-item");
      if (!item) return;
      ui.activeChallengeId = item.dataset.id;
      ui.hintOpen = false;
      ui.referenceOpen = false;
      renderChallengeList();
      renderArenaWorkspace();
    });

    // Hint toggle
    $("toggle-hint-btn").addEventListener("click", () => {
      ui.hintOpen = !ui.hintOpen;
      $("hint-body").classList.toggle("is-hidden", !ui.hintOpen);
      $("toggle-hint-btn").textContent = ui.hintOpen ? "收起提示锦囊" : "展开提示锦囊";
    });

    // Prompt editor
    $("prompt-editor").addEventListener("input", () => {
      const ch = getActiveChallenge();
      const val = $("prompt-editor").value;
      $("editor-char-count").textContent = `${val.length} 字`;
      state.drafts[ch.id] = val;
      if (draftDebounceTimer) clearTimeout(draftDebounceTimer);
      draftDebounceTimer = setTimeout(() => {
        saveState();
        renderDiagnostic();
        if (ui.referenceOpen) renderReferenceCard();
      }, 220);
    });

    $("clear-draft-btn").addEventListener("click", () => {
      const ch = getActiveChallenge();
      $("prompt-editor").value = "";
      state.drafts[ch.id] = "";
      delete state.manualChecks[ch.id];
      $("editor-char-count").textContent = "0 字";
      saveState();
      renderDiagnostic();
      if (ui.referenceOpen) renderReferenceCard();
    });

    $("run-check-btn").addEventListener("click", () => {
      renderDiagnostic();
      toast("已完成本地维度体检");
    });

    // Manual dimension toggle
    $("dimension-grid").addEventListener("click", (e) => {
      const card = e.target.closest(".dim-card");
      if (!card) return;
      const dimId = card.dataset.dimId;
      const ch = getActiveChallenge();
      const ev = evaluatePrompt(ch.id, ch.domain, $("prompt-editor").value);
      const current = ev.dims.find((d) => d.id === dimId);
      if (!state.manualChecks[ch.id]) state.manualChecks[ch.id] = {};
      state.manualChecks[ch.id][dimId] = current ? !current.hit : true;
      saveState();
      renderDiagnostic();
    });

    // Arena actions
    $("copy-submission-btn").addEventListener("click", () => {
      const text = $("prompt-editor").value.trim();
      if (!text) {
        toast("先写下你的提示词再交卷哦");
        $("prompt-editor").focus();
        return;
      }
      const packet = buildSubmissionPacket();
      copyText(packet, "交卷包已复制，直接粘贴到对话发给我批改即可");
    });

    $("toggle-reference-btn").addEventListener("click", () => {
      ui.referenceOpen = !ui.referenceOpen;
      renderReferenceCard();
    });

    $("copy-reference-btn").addEventListener("click", () => {
      copyText(getActiveChallenge().referencePrompt, "已复制参考示范提示词");
    });

    $("save-to-vault-btn").addEventListener("click", () => {
      const ch = getActiveChallenge();
      const text = $("prompt-editor").value.trim();
      if (!text) {
        toast("当前提示词为空");
        return;
      }
      openVaultModal({
        title: `${ch.title} · 我的版本`,
        domain: ch.domain,
        content: text,
      });
    });

    // Grade card
    $("toggle-grade-btn").addEventListener("click", () => {
      ui.gradeOpen = !ui.gradeOpen;
      $("grade-form").classList.toggle("is-hidden", !ui.gradeOpen);
      $("toggle-grade-btn").textContent = ui.gradeOpen ? "收起" : "展开";
    });
    $("save-grade-btn").addEventListener("click", handleSaveGrade);

    // Builder
    $("builder-domain-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill");
      if (!btn) return;
      ui.builderDomain = btn.dataset.domain;
      renderBuilder();
    });

    $("builder-blocks").addEventListener("input", (e) => {
      const dimId = e.target.dataset.builderDim;
      if (!dimId) return;
      getBuilderDomainValues(ui.builderDomain)[dimId] = e.target.value;
      $("builder-preview-output").textContent = assembleBuilderPrompt();
    });

    $("builder-blocks").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-builder-chip]");
      if (!chip) return;
      const dimId = chip.dataset.builderChip;
      const snippet = chip.dataset.chipText;
      const vals = getBuilderDomainValues(ui.builderDomain);
      const prev = String(vals[dimId] || "").trim();
      vals[dimId] = prev ? `${prev}\n${snippet}` : snippet;
      const ta = document.querySelector(`[data-builder-dim="${dimId}"]`);
      if (ta) ta.value = vals[dimId];
      $("builder-preview-output").textContent = assembleBuilderPrompt();
    });

    $("builder-clear-btn").addEventListener("click", () => {
      ui.builderValues[ui.builderDomain] = {};
      renderBuilder();
    });

    $("builder-copy-btn").addEventListener("click", () => {
      if (!hasBuilderContent()) {
        toast("请先填写或点选至少一块积木");
        return;
      }
      copyText(assembleBuilderPrompt(), "已复制拼装好的提示词");
    });

    $("builder-check-btn").addEventListener("click", () => {
      if (!hasBuilderContent()) {
        toast("请先填写或点选至少一块积木");
        return;
      }
      const domain = DOMAINS[ui.builderDomain];
      const packet = [
        "[PROMPT-DOJO 体检]",
        `领域：${domain.label}`,
        "",
        "待体检提示词：",
        assembleBuilderPrompt(),
        "",
        "请老师按 prompt-coach 干活前体检模式，先帮我找出最影响效果的 1–3 个缺失维度并给出改进建议。",
      ].join("\n");
      copyText(packet, "已复制体检包，发给老师即可在干活前把关");
    });

    $("builder-save-vault-btn").addEventListener("click", () => {
      if (!hasBuilderContent()) {
        toast("请先填写或点选至少一块积木");
        return;
      }
      const domain = DOMAINS[ui.builderDomain];
      openVaultModal({
        title: `${domain.label} · 拼装模板`,
        domain: ui.builderDomain,
        content: assembleBuilderPrompt(),
      });
    });

    // Vault
    $("vault-search-input").addEventListener("input", (e) => {
      ui.vaultSearch = e.target.value;
      renderVault();
    });

    $("vault-domain-filters").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill");
      if (!btn) return;
      ui.vaultDomainFilter = btn.dataset.domain;
      document
        .querySelectorAll("#vault-domain-filters .pill")
        .forEach((p) => p.classList.toggle("is-active", p === btn));
      renderVault();
    });

    $("vault-new-btn").addEventListener("click", () => openVaultModal({}));

    $("vault-export-btn").addEventListener("click", () => {
      downloadJson("prompt-dojo-vault.json", { vault: state.vault });
      toast("已导出武器库 JSON");
    });

    $("vault-import-input").addEventListener("change", (e) => {
      handleImportFile(e.target.files[0], "vault");
      e.target.value = "";
    });

    $("vault-grid").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-vault-action]");
      if (!btn) return;
      const action = btn.dataset.vaultAction;
      const id = btn.dataset.vaultId;
      const item = state.vault.find((v) => v.id === id);
      if (!item) return;

      if (action === "copy") {
        copyText(item.content, "已复制模板内容");
      } else if (action === "edit") {
        openVaultModal(item);
      } else if (action === "delete") {
        state.vault = state.vault.filter((v) => v.id !== id);
        saveState();
        renderVault();
        toast("已删除模板");
      }
    });

    // Vault modal
    $("vault-modal-close").addEventListener("click", closeVaultModal);
    $("vault-modal-cancel").addEventListener("click", closeVaultModal);
    $("vault-modal-save").addEventListener("click", saveVaultModal);
    $("vault-modal").addEventListener("click", (e) => {
      if (e.target === $("vault-modal")) closeVaultModal();
    });

    // Progress backup
    $("all-export-btn").addEventListener("click", () => {
      downloadJson("prompt-dojo-backup.json", state);
      toast("已导出全部训练备份");
    });
    $("all-import-input").addEventListener("change", (e) => {
      handleImportFile(e.target.files[0], "all");
      e.target.value = "";
    });

    // Copy fallback modal
    $("copy-modal-close").addEventListener("click", () => {
      $("copy-modal").classList.add("is-hidden");
    });
    $("copy-modal-select-btn").addEventListener("click", () => {
      const ta = $("copy-modal-textarea");
      ta.focus();
      ta.select();
    });
    $("copy-modal").addEventListener("click", (e) => {
      if (e.target === $("copy-modal")) $("copy-modal").classList.add("is-hidden");
    });

    // Cloud sync modal
    $("sync-status-btn").addEventListener("click", openSyncModal);
    $("sync-modal-close").addEventListener("click", closeSyncModal);
    $("sync-modal").addEventListener("click", (e) => {
      if (e.target === $("sync-modal")) closeSyncModal();
    });
    $("sync-config-form").addEventListener("submit", handleSyncConnect);
    $("sync-pull-btn").addEventListener("click", () => performPull(false));
    $("sync-push-btn").addEventListener("click", () => performPush(false));
    $("sync-disconnect-btn").addEventListener("click", handleSyncDisconnect);
  }

  // ---------- Init ----------
  function init() {
    bindEvents();
    renderHeader();
    renderChallengeList();
    renderArenaWorkspace();
    renderBuilder();
    renderVault();
    renderProgress();

    if (SYNC && gistConfig.token && gistConfig.gistId && gistConfig.autoSync) {
      performPull(true);
    }
  }

  init();
})();
