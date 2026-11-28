(() => {
  "use strict";

  const data = window.monitorData;
  const core = window.monitorCore;
  const get = (id) => document.getElementById(id);
  const legacyViews = new Map([
    ["nvda-positive", "subscriptions"],
    ["nvda-trial", "subscriptions"],
    ["nvda-risk-review", "subscriptions"],
    ["directory", "sources"],
    ["evidence", "subscriptions"],
  ]);
  if (!data || !core || !window.monitorSecurities || !window.createMonitorTargetPicker) return;

  const store = core.createStore(document.documentElement.dataset.demoSession);
  const sources = new Map(data.sources.map((source) => [source.id, source]));
  const views = [...document.querySelectorAll(".workspace-view")];
  const nav = [...document.querySelectorAll(".workspace-nav a")];
  const ruleForm = get("rule-form");
  const alertRule = get("replay-rule");
  const settingsForm = get("settings-form");

  let state = store.load();
  let editingRule = null;
  const targetPicker = window.createMonitorTargetPicker(data, state.customTargets);
  window.getMonitorSubscriptions = () => ({ rules: state.rules, customTargets: state.customTargets });
  window.getMonitorMailRecipient = () => state.settings.recipient;

  function exportSubscriptions() {
    const exportData = { format: "finance-monitor-subscriptions-v1", ...window.getMonitorSubscriptions() };
    const objectUrl = URL.createObjectURL(new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" }));
    const download = link("", objectUrl);
    download.download = "finance-monitor-subscriptions.json";
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  async function importSubscriptions(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > 160_000) throw new Error();
      const incoming = JSON.parse(await file.text());
      if (incoming?.format !== "finance-monitor-subscriptions-v1" ||
          !Array.isArray(incoming.rules) || !Array.isArray(incoming.customTargets) ||
          incoming.rules.length > 100 || incoming.customTargets.length > 60 ||
          incoming.rules.some((rule) => typeof rule?.id !== "string" || !rule.id.trim())) throw new Error();
      const merged = new Map(state.rules.map((rule) => [rule.id, rule]));
      for (const rule of incoming.rules) merged.set(rule.id, rule);
      const saved = saveStateWithImport([...merged.values()], [...state.customTargets, ...incoming.customTargets]);
      targetPicker.replaceCustomTargets(state.customTargets);
      openEditor(null, false);
      renderRules();
      feedback("runtime-import-feedback", saved);
      window.dispatchEvent(new Event("monitor-subscriptions-change"));
    } catch {
      feedback("runtime-import-feedback", "无法导入。请选择文件版工作台导出的订阅 JSON。", true);
    }
  }

  function saveStateWithImport(rules, customTargets) {
    const persisted = store.save({ ...state, rules, customTargets });
    state = store.load();
    return persisted ? "订阅已导入。运行中的采集可点击「同步当前订阅」。" : "订阅已导入当前页面，本机浏览器无法保留设置。";
  }

  function scopedData() {
    return { ...data, securityRegistry: targetPicker.registry() };
  }

  function recordScope(scope, rule, events) {
    const archiveSources = data.sources.filter((source) => rule.sources.includes(source.id))
      .map((source) => ({ ...source, selectable: true }));
    return { ...scope, sources: archiveSources, events };
  }

  window.getMonitorAlertScope = (events) => {
    const rule = state.rules.find((entry) => entry.id === alertRule.value) ?? null;
    return { rule, events: rule ? core.matchingEvents(recordScope(scopedData(), rule, events), rule) : events };
  };

  function publicationTime(event) {
    const timestamp = Date.parse(event?.timestamp);
    return Number.isFinite(timestamp) ? timestamp : -Infinity;
  }

  window.getMonitorLatestBySubscription = (events) => {
    const scope = scopedData();
    const sorted = [...events].sort((a, b) => publicationTime(b) - publicationTime(a));
    return state.rules.map((rule) => ({
      rule,
      event: core.firstMatchingEvent(recordScope(scope, rule, sorted), rule),
    })).sort((a, b) => publicationTime(b.event) - publicationTime(a.event));
  };

  window.showMonitorRuleAlerts = (ruleId) => {
    if (!state.rules.some((rule) => rule.id === ruleId)) return;
    alertRule.value = ruleId;
    renderAlertScope();
    activateView("alerts");
  };

  function node(tag, className, text) {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) result.textContent = text;
    return result;
  }

  function link(label, href, external = false) {
    const anchor = node("a", "", label);
    anchor.href = href;
    if (external) {
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    }
    return anchor;
  }

  function button(label, action) {
    const control = node("button", "m-button secondary", label);
    control.type = "button";
    control.addEventListener("click", action);
    return control;
  }

  function feedback(id, text, error = false) {
    const status = get(id);
    status.textContent = text;
    status.classList.toggle("error", error);
  }

  function saveState(text) {
    return store.save(state) ? text : (text + "。浏览器存储不可用，本次更改仅在当前页面有效");
  }

  function showView(focus = false) {
    const requested = location.hash.slice(1);
    const id = legacyViews.get(requested) ?? requested;
    if (id === "main") return;
    const current = views.find((view) => view.id === id) ?? views[0];
    for (const view of views) view.hidden = view !== current;
    for (const entry of nav) {
      if (entry.hash === "#" + current.id) entry.setAttribute("aria-current", "page");
      else entry.removeAttribute("aria-current");
    }
    if (focus) {
      current.querySelector("h1").focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }

  function activateView(id) {
    if (location.hash !== "#" + id) location.hash = id;
    showView(true);
  }

  function makeOption(group, id, title, subtitle = "", enabled = true) {
    const label = node("label", enabled ? "monitor-option" : "monitor-option unavailable");
    const input = node("input");
    input.type = "checkbox";
    input.name = group;
    input.value = id;
    input.disabled = !enabled;
    const caption = node("span", "", title);
    if (subtitle) caption.append(node("small", "", subtitle));
    label.append(input, caption);
    return label;
  }

  function renderFormOptions() {
    get("source-options").append(...data.sources.map((source) => makeOption(
      "sources", source.id, source.name, source.type + " · " + source.status, source.selectable
    )));
    get("topic-options").append(...data.topics.map((topic) => makeOption("topics", topic.id, topic.label)));
  }

  function renderOptionSelection(group, selected) {
    for (const input of ruleForm.querySelectorAll('input[name="' + group + '"]')) {
      input.checked = selected.includes(input.value);
    }
  }

  function openEditor(rule = null, focus = true) {
    editingRule = rule?.id ?? null;
    const draft = rule ?? {
      name: "", targets: [], sources: [], topics: [],
      sectorMode: "include-members", threshold: "high", cadence: "instant", channels: ["site"],
    };
    get("editor-heading").textContent = rule ? "编辑订阅" : "新建订阅";
    for (const key of ["name", "sectorMode", "threshold", "cadence"]) {
      ruleForm.elements.namedItem(key).value = draft[key];
    }
    targetPicker.setSelection(draft.targets);
    for (const key of ["sources", "topics", "channels"]) {
      renderOptionSelection(key, draft[key]);
    }
    feedback("rule-feedback", "");
    if (focus) {
      if (location.hash !== "#subscriptions") {
        activateView("subscriptions");
        requestAnimationFrame(() => get("rule-name").focus());
      } else {
        get("rule-name").focus();
      }
    }
  }

  function confirmDeleteRule(rule, row, controls, trigger) {
    const confirmation = node("div", "rule-delete-confirm");
    const question = "删除订阅「" + rule.name + "」？";
    confirmation.setAttribute("role", "group");
    confirmation.setAttribute("aria-label", question);
    const actions = node("div", "rule-controls");
    const cancel = button("取消", () => {
      confirmation.remove();
      controls.hidden = false;
      trigger.focus();
    });
    const confirm = button("确认删除", () => {
      const index = state.rules.findIndex((entry) => entry.id === rule.id);
      if (index === -1) return;
      state.rules = state.rules.filter((entry) => entry.id !== rule.id);
      if (editingRule === rule.id) openEditor(null, false);
      renderRules();
      const nextIndex = Math.min(index, state.rules.length - 1);
      const nextRule = get("rule-list").children[nextIndex]?.querySelector(".rule-controls button");
      (nextRule ?? get("add-rule")).focus();
      feedback("rule-feedback", saveState("已删除订阅「" + rule.name + "」"));
      window.dispatchEvent(new Event("monitor-subscriptions-change"));
    });
    confirm.classList.add("danger");
    actions.append(cancel, confirm);
    confirmation.append(node("p", "field-help", question), actions);
    controls.hidden = true;
    row.append(confirmation);
    cancel.focus();
  }

  function renderRule(rule) {
    const row = node("article", "rule-row");
    const heading = node("div", "rule-row-title");
    heading.append(
      node("strong", "", rule.name),
      node("span", rule.active ? "state-chip enabled" : "state-chip", rule.active ? "已启用" : "已暂停")
    );
    const targetNames = rule.targets.map((id) => {
      const target = targetPicker.get(id);
      if (!target) return id;
      return target.assetType === "stock" ? target.label + " " + target.code : target.label;
    });
    row.append(heading, node("p", "", targetNames.join("、") + " · " + rule.sources.length + " 个来源"));
    const controls = node("div", "rule-controls");
    const remove = button("删除", () => confirmDeleteRule(rule, row, controls, remove));
    remove.classList.add("danger");
    remove.setAttribute("aria-label", "删除订阅 " + rule.name);
    controls.append(
      button("编辑", () => openEditor(rule)),
      button(rule.active ? "暂停" : "启用", () => {
        state.rules = state.rules.map((entry) => entry.id === rule.id ? { ...entry, active: !entry.active } : entry);
        renderRules();
        const ruleIndex = state.rules.findIndex((entry) => entry.id === rule.id);
        get("rule-list").children[ruleIndex]?.querySelector(".rule-controls button:nth-child(2)")?.focus();
        feedback("rule-feedback", saveState(rule.active ? "订阅已暂停" : "订阅已启用"));
        window.dispatchEvent(new Event("monitor-subscriptions-change"));
      }),
      button("查看匹配", () => window.showMonitorRuleAlerts(rule.id)),
      remove
    );
    row.append(controls);
    return row;
  }

  function renderRules() {
    const list = get("rule-list");
    list.replaceChildren(...state.rules.map(renderRule));
    if (state.rules.length === 0) list.append(node("p", "empty-copy", "还没有订阅。"));
    const selectedRule = alertRule.value;
    alertRule.replaceChildren(new Option("全部订阅", ""));
    for (const rule of state.rules) {
      alertRule.add(new Option(rule.name + (rule.active ? "" : " · 已暂停"), rule.id));
    }
    alertRule.value = state.rules.some((rule) => rule.id === selectedRule) ? selectedRule : "";
    renderAlertScope();
  }

  function saveRule(event) {
    event.preventDefault();
    const fields = new FormData(ruleForm);
    const name = String(fields.get("name") ?? "").trim();
    const selectedTargets = targetPicker.selectedIds();
    const existing = state.rules.find((rule) => rule.id === editingRule);
    const selectedSources = [...ruleForm.querySelectorAll('input[name="sources"]:checked')]
      .filter((input) => !input.disabled || existing?.sources.includes(input.value))
      .map((input) => input.value);
    const channels = fields.getAll("channels");
    if (!name || !selectedTargets.length || !selectedSources.length || !channels.length) {
      let missing = "请输入订阅名称";
      if (name) missing = !selectedTargets.length ? "至少选择一个标的或板块" :
        !selectedSources.length ? "至少选择一个可用来源" : "至少选择一个提醒渠道";
      feedback("rule-feedback", missing, true);
      return;
    }

    const rule = {
      id: existing?.id ?? (globalThis.crypto?.randomUUID?.() ?? ("rule-" + Date.now() + "-" + Math.random().toString(36).slice(2))),
      name, targets: selectedTargets, sources: selectedSources, channels, topics: fields.getAll("topics"),
      sectorMode: fields.get("sectorMode"), threshold: fields.get("threshold"), cadence: fields.get("cadence"),
      active: existing?.active ?? true,
    };
    state.customTargets = targetPicker.customTargets();
    state.rules = existing ? state.rules.map((entry) => entry.id === rule.id ? rule : entry) : [...state.rules, rule];
    openEditor(rule, false);
    renderRules();
    feedback("rule-feedback", saveState("订阅已保存"));
    window.dispatchEvent(new Event("monitor-subscriptions-change"));
  }

  function renderAlertScope() {
    const scope = get("replay-scope");
    const { rule } = window.getMonitorAlertScope([]);
    scope.hidden = !rule;
    scope.replaceChildren();
    if (rule) {
      const list = node("ul", "replay-targets");
      for (const id of rule.targets) {
        const target = targetPicker.get(id);
        const item = node("li", "", target ? target.label + " · " + target.code : id);
        const original = window.monitorSecurities.officialLookup(target);
        if (original) item.append(" ", link(original.label + " ↗", original.url, true));
        list.append(item);
      }
      const names = rule.sources.map((id) => sources.get(id)?.name ?? id);
      scope.append(node("strong", "", "订阅标的"), list);
      if (names.length) scope.append(node("p", "", "已选来源 · " + names.join("、")));
    }
    window.dispatchEvent(new Event("monitor-alert-scope-change"));
  }

  function renderSources() {
    const health = get("source-health");
    for (const source of data.sources) {
      const card = node("article", "monitor-panel");
      card.dataset.sourceId = source.id;
      const heading = node("div", "panel-heading");
      heading.append(node("h2", "", source.name), node("span", "state-chip", source.status));
      const actions = node("div", "source-actions");
      actions.append(link((source.linkLabel ?? "查看来源") + " ↗", source.url, true));
      for (const entry of source.accessLinks ?? []) actions.append(link(entry.label + " ↗", entry.url, true));
      card.append(
        heading,
        node("p", "source-kind", source.type),
        node("p", "source-detail", source.detail),
        node("p", "source-check"),
        actions
      );
      health.append(card);
    }
  }

  function renderSettings() {
    for (const key of ["provider", "model", "baseUrl", "recipient"]) {
      settingsForm.elements.namedItem(key).value = state.settings[key];
    }
    get("overview-model").textContent = state.settings.provider
      ? state.settings.provider + " · 待接通"
      : "待配置";
  }

  function saveSettings(event) {
    event.preventDefault();
    const fields = new FormData(settingsForm);
    const provider = String(fields.get("provider") ?? "").trim();
    const model = String(fields.get("model") ?? "").trim();
    const baseUrl = String(fields.get("baseUrl") ?? "").trim();
    const recipient = String(fields.get("recipient") ?? "").trim();
    if (Boolean(provider) !== Boolean(model) || (!provider && baseUrl)) {
      feedback("settings-feedback", "配置模型时，请同时填写提供商和模型 ID", true);
      return;
    }
    if (provider === "自定义兼容接口" && !baseUrl) {
      feedback("settings-feedback", "请填写自定义接口的 API 地址", true);
      return;
    }
    if (baseUrl) {
      try {
        const candidate = new URL(baseUrl);
        if (!["https:", "http:"].includes(candidate.protocol) || candidate.username || candidate.password ||
            candidate.search || candidate.hash) throw new Error();
      } catch {
        feedback("settings-feedback", "请输入不含凭据、查询参数或片段的 HTTP(S) 接口地址", true);
        return;
      }
    }
    state.settings = { provider, model, baseUrl, recipient };
    renderSettings();
    feedback("settings-feedback", saveState("本机设置已保存"));
  }

  renderFormOptions();
  renderRules();
  openEditor(null, false);
  renderSources();
  renderSettings();
  showView();

  window.addEventListener("hashchange", () => showView(true));
  ruleForm.addEventListener("submit", saveRule);
  settingsForm.addEventListener("submit", saveSettings);
  get("add-rule").addEventListener("click", () => openEditor());
  get("export-monitor-rules").addEventListener("click", exportSubscriptions);
  get("import-monitor-rules").addEventListener("change", importSubscriptions);
  alertRule.addEventListener("change", renderAlertScope);
})();
