(() => {
  "use strict";

  const data = window.monitorData;
  const core = window.monitorCore;
  const get = (id) => document.getElementById(id);
  const legacyPages = new Map([
    ["#nvda-positive", "markets/us-equities/nvda/index.html"],
    ["#nvda-trial", "markets/us-equities/nvda/index.html"],
    ["#nvda-risk-review", "markets/us-equities/nvda/index.html"],
    ["#directory", "sources/index.html"],
    ["#evidence", "markets/a-shares/catl/index.html"],
  ]);
  if (legacyPages.has(location.hash)) {
    location.replace(legacyPages.get(location.hash) + location.hash);
    return;
  }
  if (!data || !core || !window.monitorSecurities || !window.createMonitorTargetPicker) return;

  const store = core.createStore(data);
  const events = new Map(data.events.map((event) => [event.id, event]));
  const sources = new Map(data.sources.map((source) => [source.id, source]));
  const selectableSourceIds = data.sources.filter((source) => source.selectable).map((source) => source.id);
  const sourceSampleCounts = countBySource(data.events);
  const views = [...document.querySelectorAll(".workspace-view")];
  const nav = [...document.querySelectorAll(".workspace-nav a")];
  const ruleForm = get("rule-form");
  const replayRule = get("replay-rule");
  const replaySelect = get("replay-select");
  const replayBrowse = get("replay-browse");
  const settingsForm = get("settings-form");
  const formatTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });

  let state = store.load();
  let editingRule = null;
  const targetPicker = window.createMonitorTargetPicker(data, state.customTargets);
  window.getMonitorSubscriptions = () => ({ rules: state.rules, customTargets: state.customTargets });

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

  window.getMonitorAlertScope = (candidateEvents) => {
    const rule = state.rules.find((entry) => entry.id === replayRule.value) ?? null;
    if (!rule) return { rule, events: candidateEvents };
    const archiveSources = data.sources.filter((source) => rule.sources.includes(source.id))
      .map((source) => ({ ...source, selectable: true }));
    const matched = core.matchingEvents({ ...scopedData(), sources: archiveSources, events: candidateEvents }, rule);
    return { rule, events: matched };
  };

  function countBySource(samples) {
    const counts = new Map();
    for (const { sourceId } of samples) counts.set(sourceId, (counts.get(sourceId) ?? 0) + 1);
    return counts;
  }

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
    const id = location.hash.slice(1);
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
      "sources", source.id, source.name, source.selectable
        ? source.type + " · " + (sourceSampleCounts.get(source.id) ?? 0) + " 条本地样本"
        : source.status, source.selectable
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

  function renderRule(rule, editable) {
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
    if (editable) {
      const controls = node("div", "rule-controls");
      controls.append(
        button("编辑", () => openEditor(rule)),
        button(rule.active ? "暂停" : "启用", () => {
          state.rules = state.rules.map((entry) => entry.id === rule.id ? { ...entry, active: !entry.active } : entry);
          renderRules();
          const ruleIndex = state.rules.findIndex((entry) => entry.id === rule.id);
          get("rule-list").children[ruleIndex]?.querySelector(".rule-controls button:last-child")?.focus();
          feedback("rule-feedback", saveState(rule.active ? "订阅已暂停" : "订阅已启用"));
          window.dispatchEvent(new Event("monitor-subscriptions-change"));
        }),
        button("查看匹配", () => {
          replayRule.value = rule.id;
          replayBrowse.checked = false;
          renderReplayOptions();
          activateView("alerts");
        })
      );
      row.append(controls);
    }
    return row;
  }

  function renderRules() {
    const list = get("rule-list");
    const overview = get("overview-rule-list");
    const active = state.rules.filter((rule) => rule.active);
    list.replaceChildren(...state.rules.map((rule) => renderRule(rule, true)));
    overview.replaceChildren(...active.slice(0, 3).map((rule) => renderRule(rule, false)));
    if (state.rules.length === 0) list.append(node("p", "empty-copy", "还没有订阅。"));
    if (active.length === 0) overview.append(node("p", "empty-copy", "当前没有启用的订阅。"));
    if (active.length > 3) overview.append(link("查看全部 " + active.length + " 条已启用订阅", "#subscriptions"));
    const selectedRule = replayRule.value;
    replayRule.replaceChildren(new Option("全部资讯与回放", ""));
    for (const rule of state.rules) {
      replayRule.add(new Option(rule.name + (rule.active ? "" : " · 已暂停"), rule.id));
    }
    replayRule.value = state.rules.some((rule) => rule.id === selectedRule) ? selectedRule : "";
    renderReplayOptions();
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
    feedback("rule-feedback", saveState("订阅已保存，可查看本机样本或同步给联网采集"));
    window.dispatchEvent(new Event("monitor-subscriptions-change"));
  }

  function information(label, value) {
    const item = node("div");
    item.append(node("dt", "", label), node("dd", "", value));
    return item;
  }

  function renderAlert(record, event) {
    const source = sources.get(event.sourceId);
    const article = node("article", "monitor-panel alert-card");
    const header = node("div", "alert-top");
    header.append(
      node("span", event.importance === "high" ? "state-chip important" : "state-chip", event.importance === "high" ? "重要" : "普通"),
      node("span", "", source.name + " · " + data.topicLabels[event.topic])
    );
    const links = node("p", "alert-links");
    links.append(link("打开原文 ↗", event.url, true));
    if (event.relatedPage) links.append(link("查看试采资料 ↗", event.relatedPage));
    const time = new Date(record.replayedAt);
    const track = node("dl", "alert-track");
    track.append(
      information(event.timeLabel ?? "来源发布时间", event.displayTime),
      information("本机回放时间", Number.isFinite(time.valueOf()) ? formatTime.format(time) + " 北京时间" : "未记录"),
      information("通知状态", record.deliveries.map(({ channel, cadence }) => {
        const method = channel === "site" ? "站内" : "邮件";
        return method + (cadence === "digest" ? "汇总预览" : "即时预览");
      }).join(" · "))
    );
    const reasons = node("ul", "match-list");
    for (const match of record.matches) {
      const reason = node("li");
      reason.append(node("strong", "", match.ruleName + " · "), document.createTextNode(match.reason));
      reasons.append(reason);
    }
    article.append(header, node("h2", "", event.title), node("p", "", event.summary), links, track,
      node("strong", "", "命中订阅"), reasons);
    const email = record.deliveries.find((delivery) => delivery.channel === "email");
    if (email) {
      const details = node("details", "email-preview");
      const original = node("p");
      original.append(link("打开原文 ↗", event.url, true));
      details.append(
        node("summary", "", email.cadence === "digest" ? "展开每晚 20:00 邮件汇总预览" : "展开即时邮件预览"),
        node("p", "", "收件人 · " + (state.settings.recipient || "预览收件地址待填")),
        node("p", "", (email.cadence === "digest" ? "汇总条目 · " : "主题 · ") + event.title),
        node("p", "", event.summary),
        original
      );
      article.append(details);
    }
    return article;
  }

  function renderAlerts() {
    const list = get("alert-list");
    const records = [...state.alerts].reverse().filter((record) => events.has(record.eventId));
    const count = get("nav-count");
    count.textContent = String(records.length);
    count.hidden = !records.length;
    const scope = window.getMonitorAlertScope(records.map((record) => events.get(record.eventId)));
    const matchedIds = new Set(scope.events.map((event) => event.id));
    const visible = records.flatMap((record) => {
      if (!scope.rule) return [record];
      if (!matchedIds.has(record.eventId)) return [];
      const matches = record.matches.filter((match) => match.ruleId === scope.rule.id)
        .map((match) => ({ ...match, ruleName: scope.rule.name }));
      return matches.length ? [{ ...record, matches }] : [];
    });
    list.replaceChildren(...visible.map((record) => renderAlert(record, events.get(record.eventId))));
    if (!visible.length) {
      const message = scope.rule ? "该订阅暂无回放通知。可回放上方匹配的历史样本。" : "暂无通知。回放一条历史样本，查看订阅命中结果。";
      list.append(node("p", "monitor-panel empty-copy", message));
    }
  }

  function renderReplayScope(rule, localCounts, matchedCounts) {
    const scope = get("replay-scope");
    scope.hidden = !rule;
    scope.replaceChildren();
    if (!rule) return;

    const list = node("ul", "replay-targets");
    for (const id of rule.targets) {
      const target = targetPicker.get(id);
      const item = node("li", "", target ? target.label + " · " + target.code : id);
      const original = window.monitorSecurities.officialLookup(target);
      if (original) item.append(" ", link(original.label + " ↗", original.url, true));
      if (target?.market === "SH" && target.symbol === "600162") {
        item.append(" ", link("巨潮公告 ↗", "https://www.cninfo.com.cn/new/disclosure/stock?orgId=gssh0600162&stockCode=600162", true));
      }
      list.append(item);
    }
    const details = node("details", "replay-breakdown");
    const bySource = node("ul");
    for (const id of rule.sources) {
      const available = localCounts.get(id) ?? 0;
      const matched = matchedCounts.get(id) ?? 0;
      const description = available ? "命中 " + matched + " / " + available + " 条标的样本" : "本地暂无该标的样本";
      bySource.append(node("li", "", (sources.get(id)?.name ?? id) + " · " + description));
    }
    details.append(node("summary", "", "查看 " + rule.sources.length + " 个已选来源的匹配情况"), bySource);
    scope.append(node("strong", "", "标的与证券代码"), list, details);
  }

  function renderReplayOriginal() {
    const item = events.get(replaySelect.value);
    const reference = get("replay-original");
    reference.hidden = !item;
    reference.replaceChildren();
    if (!item) return;
    const source = sources.get(item.sourceId);
    const metadata = node("div");
    metadata.append(
      node("span", "", source.name + " · " + item.displayTime),
      link(item.topic === "community" ? "查看讨论原帖 ↗" : "打开来源记录 ↗", item.url, true)
    );
    reference.append(metadata, node("p", "", item.summary));
  }

  function renderReplayOptions() {
    const rule = state.rules.find((entry) => entry.id === replayRule.value);
    const coverage = get("replay-coverage");
    const currentEvent = replaySelect.value;
    const scopeData = scopedData();
    const matched = rule ? core.matchingEvents(scopeData, rule) : data.events;
    const allTargetSamples = rule ? core.matchingEvents(scopeData, {
      ...rule, sources: selectableSourceIds, threshold: "normal", topics: [],
    }) : data.events;
    const matchedCounts = countBySource(matched);
    const browse = Boolean(rule && replayBrowse.checked);
    get("replay-browse-control").hidden = !rule;
    renderReplayScope(rule, countBySource(allTargetSamples), matchedCounts);

    const samples = [...(browse ? allTargetSamples : matched)].sort(
      (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
    );
    replaySelect.replaceChildren();
    for (const event of samples) {
      replaySelect.add(new Option(sources.get(event.sourceId).name + " · " + event.title, event.id));
    }
    if (samples.some((sample) => sample.id === currentEvent)) replaySelect.value = currentEvent;
    if (!samples.length) replaySelect.add(new Option("暂无匹配样本", ""));
    replaySelect.disabled = !samples.length;
    get("run-replay").disabled = !samples.length;
    coverage.textContent = rule
      ? "已选 " + rule.sources.length + " 个来源，" + matchedCounts.size + " 个来源有命中，匹配 " +
        matched.length + " 条。该订阅标的共 " + allTargetSamples.length + " 条本地样本。" +
        (browse ? " 当前显示全部样本，回放仍按已启用订阅匹配。" : "") +
        (rule.active ? "" : " 该订阅已暂停。")
      : samples.length + " 条本地历史样本";
    renderReplayOriginal();
    feedback("replay-feedback", "");
    renderAlerts();
    window.dispatchEvent(new Event("monitor-alert-scope-change"));
  }

  function runReplay(eventId) {
    if (!eventId) return;
    const outcome = core.replay(scopedData(), state.rules, state.alerts, eventId);
    let message;
    if (!outcome.matchedCount) message = "未命中已启用订阅。可检查标的、来源、类型或重要性条件。";
    else if (!outcome.createdCount) message = "命中 " + outcome.matchedCount + " 条订阅。已有对应渠道记录，重复回放未新增通知。";
    else message = "命中 " + outcome.matchedCount + " 条订阅，生成 " + outcome.createdCount + " 个渠道预览。";

    if (state.alerts !== outcome.alerts) {
      state.alerts = outcome.alerts;
      message = saveState(message.replace(/。$/, "")) + "。";
    }
    renderAlerts();
    feedback("replay-feedback", message);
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
        node("p", "source-kind", source.type + " · " + (sourceSampleCounts.get(source.id) ?? 0) + " 条历史样本"),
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
    renderAlerts();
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
  get("new-rule").addEventListener("click", () => openEditor());
  get("export-monitor-rules").addEventListener("click", exportSubscriptions);
  get("import-monitor-rules").addEventListener("change", importSubscriptions);
  replayRule.addEventListener("change", () => {
    replayBrowse.checked = false;
    renderReplayOptions();
  });
  replayBrowse.addEventListener("change", renderReplayOptions);
  replaySelect.addEventListener("change", renderReplayOriginal);
  get("replay-form").addEventListener("submit", (event) => {
    event.preventDefault();
    runReplay(replaySelect.value);
  });
})();
