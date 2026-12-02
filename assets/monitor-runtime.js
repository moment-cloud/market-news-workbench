(() => {
  "use strict";

  const get = (id) => document.getElementById(id);
  const panel = get("runtime-panel");
  const inboxPanel = get("runtime-inbox-panel");
  const help = get("runtime-file-help");
  const form = get("runtime-model-form");
  const mailPanel = get("runtime-mail");
  const localService = /^http:\/\/127\.0\.0\.1:\d+$/.test(window.location.origin);
  const sourceHelpLink = get("runtime-source-help-link");

  if (help) help.hidden = localService;
  if (panel) panel.hidden = !localService;
  if (inboxPanel) inboxPanel.hidden = !localService;
  if (sourceHelpLink) sourceHelpLink.hidden = localService;
  if (!localService) {
    form?.remove();
    return;
  }
  if (!panel || !form) return;
  get("settings-form").hidden = true;
  mailPanel.hidden = false;

  const modelList = get("runtime-model-list");
  const modelFeedback = get("runtime-model-feedback");
  const evidence = get("runtime-model-evidence");
  const evidenceRecords = get("runtime-model-evidence-records");
  const cancelEdit = get("runtime-model-cancel");
  const agentToggle = get("runtime-agent-toggle");
  const scanNow = get("runtime-scan-now");
  const agentSync = get("runtime-agent-sync");
  const interval = get("runtime-agent-interval");
  const agentStatus = get("runtime-agent-status");
  const agentFeedback = get("runtime-agent-feedback");
  const inbox = get("runtime-inbox");
  const inboxCount = get("runtime-inbox-count");
  const inboxFilter = get("runtime-inbox-filter");
  const inboxAge = get("runtime-inbox-age");
  const scopeScan = get("runtime-scope-scan");
  const scopeFeedback = get("runtime-scope-feedback");
  const mailForm = get("runtime-mail-form");
  const mailFeedback = get("runtime-mail-feedback");
  const mailTest = get("runtime-mail-test");
  const sourceLabels = new Map([
    ["sse", "上交所公告"], ["nvidia", "NVIDIA 新闻室"], ["choice", "Choice 资讯"], ["cninfo", "巨潮资讯公告"],
    ["gd-policy", "广东省政务服务和数据管理局"], ["gov-policy", "中国政府网"],
    ["sec", "SEC EDGAR"], ["shfe", "上海期货交易所"], ["sato", "SATO Technologies"], ["jin10", "金十数据"],
    ["ap", "美联社"], ["techmeme", "Techmeme"], ["fxstreet", "FXStreet"], ["silver-institute", "白银协会"], ["cme", "CME Group"], ["weibo", "微博"],
  ]);
  const sectorLabels = new Map((window.monitorData?.targets ?? [])
    .filter((target) => target.kind === "sector").map(({ id, label }) => [id, label]));
  const field = (name) => form.elements.namedItem(name);
  const mailField = (name) => mailForm.elements.namedItem(name);
  const timeFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short",
  });
  const localDate = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium" });
  const receiptTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "medium",
  });
  const analysisStates = {
    pending: "待进行模型分析",
    skipped: "未使用模型分析",
    failed: "模型分析暂不可用",
    "local-only": "只在本机显示",
  };

  let runtime;
  let mutating = false;
  let refreshing = false;
  let refreshPending = false;
  let requestVersion = 0;
  let connected = false;
  let streamConnected = false;
  let lastInboxRender = "";
  let lastOverviewRender = "";
  let intervalDirty = false;
  const demoSession = document.documentElement.dataset.demoSession;
  const ruleSyncStorageKey = "market-news-workbench:rules-sync-pending" + (demoSession ? ":" + demoSession : "");
  let rulesSyncPending = false;
  let ruleSyncRetryAfter = 0;
  try { rulesSyncPending = localStorage.getItem(ruleSyncStorageKey) === "1"; } catch {}
  let mailDirty = false;

  function node(tag, className = "", text = "") {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    return element;
  }

  function button(label, listener, disabled) {
    const control = node("button", "m-button secondary", label);
    control.type = "button";
    control.disabled = disabled;
    control.addEventListener("click", listener);
    return control;
  }

  function feedback(element, text, error = false) {
    element.textContent = text;
    element.classList.toggle("error", error);
  }

  function displayTime(value) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : timeFormat.format(date) + " 北京时间";
  }

  function publicationTimestamp(event) {
    const time = Date.parse(event?.timestamp);
    return Number.isFinite(time) ? time : 0;
  }

  function mainOriginal(value) {
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
      const link = node("a", "", "打开来源原文 ↗");
      link.href = url.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      return link;
    } catch {
      return null;
    }
  }

  function redact(value, secret = "") {
    if (typeof value !== "string") return "";
    const text = secret ? value.split(secret).join("[凭据已隐藏]") : value;
    return text.trim().slice(0, 500);
  }

  function persistRuleSync(pending) {
    try {
      if (pending) localStorage.setItem(ruleSyncStorageKey, "1");
      else localStorage.removeItem(ruleSyncStorageKey);
    } catch {}
  }

  async function fetchRuntime(path, payload, submittedKey = "") {
    let response;
    try {
      response = await fetch(path, {
        method: payload ? "POST" : "GET",
        headers: payload ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
      });
    } catch {
      throw new Error("连接不到本机服务，请重新启动本机监控台。");
    }
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      throw Object.assign(new Error(redact(body?.error, submittedKey) || "本机服务返回错误（" + response.status + "）。"),
        { status: response.status });
    }
    if (body?.version !== 1 || body.source !== "sse" || !Array.isArray(body.models) || !body.agent || !Array.isArray(body.inbox)) {
      throw new Error("本机服务返回了无法读取的运行状态。");
    }
    return body;
  }

  function editModel(model) {
    field("id").value = model?.id ?? "";
    field("label").value = model?.label ?? "";
    field("provider").value = model?.provider ?? "";
    renderModelOptions(model?.model);
    field("key").value = "";
    field("key").required = !model?.hasKey;
    cancelEdit.hidden = !model;
    const heading = get("runtime-model-heading");
    const submit = get("runtime-model-submit");
    if (heading) heading.textContent = model ? "编辑模型" : "添加模型";
    if (submit) submit.textContent = model ? "保存修改" : "保存新模型";
  }

  function renderModelOptions(selected = "") {
    const select = field("model");
    const provider = runtime?.modelProviders?.[field("provider").value];
    const available = Array.isArray(provider?.models) ? provider.models : [];
    const entries = new Map(available.map(({ id, label }) => [id, label || id]));
    if (!entries.size && provider?.defaultModel) entries.set(provider.defaultModel, provider.defaultModel);
    if (selected && !entries.has(selected)) entries.set(selected, selected + "（已有配置）");
    const placeholder = new Option(provider ? "请选择模型" : "请先选择提供商", "");
    select.replaceChildren(placeholder, ...Array.from(entries, ([id, label]) => new Option(label, id)));
    select.value = selected;
  }

  function renderModels() {
    const locked = mutating || !connected;
    for (const input of form.elements) input.disabled = locked;
    if (!runtime) return;
    form.hidden = !runtime.browserKeyStorage;
    get("runtime-env-help").hidden = runtime.browserKeyStorage;
    const modelCards = runtime.models.map((model) => {
      const active = runtime.activeModelId === model.id;
      const card = node("article", "runtime-model-card");
      const title = node("div", "rule-row-title");
      title.append(node("strong", "", model.label || model.model));
      if (active) title.append(node("span", "state-chip enabled", "当前检索与摘要模型"));
      const tested = displayTime(model.testedAt);
      const state = tested ? "测试通过 · " + tested :
        model.environment ? "从启动环境读取" : !model.hasKey ? "未保存 API Key" : "还未通过连接测试";
      const actions = node("div", "runtime-actions");
      actions.append(
        button("编辑", () => {
          editModel(model);
          feedback(modelFeedback, "");
          field("label").focus();
        }, locked || model.environment),
        button("测试连接（消耗 API 额度）", () => mutate(
          "/api/models/test", { id: model.id }, modelFeedback, "正在发送一条测试请求…", "模型连接测试通过。"
        ), locked || !model.hasKey),
        button("启用此模型", () => mutate(
          "/api/models/activate", { id: model.id }, modelFeedback, "正在切换模型…", "已切换检索与摘要模型。"
        ), locked || active || !model.hasKey || !tested)
      );
      card.append(title, node("p", "", model.provider + " · " + model.model), node("p", "", state));
      if (model.lastError) card.append(node("p", "runtime-error", redact(model.lastError)));
      card.append(actions);
      return card;
    });
    modelList.replaceChildren(...modelCards);
    if (!modelCards.length) modelList.append(node("p", "empty-copy", "还没有保存模型。"));
  }

  function statusEntry(label, value) {
    const entry = node("div");
    entry.append(node("dt", "", label), node("dd", "", String(value)));
    return entry;
  }

  function renderModelEvidence() {
    if (!evidence || !evidenceRecords || !runtime) return;
    evidence.hidden = false;
    const purposes = [["search", "最近检索请求"], ["summary", "最近摘要请求"], ["test", "最近连接测试"]];
    const cards = [];
    for (const [kind, label] of purposes) {
      const receipt = runtime.modelReceipts?.[kind];
      if (!receipt) continue;
      const card = node("article", "model-receipt");
      const title = node("div", "rule-row-title");
      const matched = Boolean(receipt.returnedModel && receipt.returnedModel === receipt.requestedModel);
      const matchLabel = matched ? "模型 ID 一致" :
        receipt.returnedModel ? "服务商返回不同 ID" : "服务商未返回模型 ID";
      title.append(node("strong", "", label), node("span", matched ? "state-chip enabled" : "state-chip", matchLabel));
      const fields = node("dl", "runtime-facts");
      fields.append(
        statusEntry("服务商", receipt.provider),
        statusEntry("官方 API", receipt.endpoint),
        statusEntry("请求模型 ID", receipt.requestedModel),
        statusEntry("响应模型 ID", receipt.returnedModel || "未返回"),
        statusEntry(receipt.requestIdSource === "body.id" ? "响应编号" : "请求编号", receipt.requestId || "未返回")
      );
      const timestamp = new Date(receipt.receivedAt);
      if (Number.isFinite(timestamp.valueOf())) fields.append(statusEntry("响应时间", receiptTime.format(timestamp) + " 北京时间"));
      card.append(title, fields);
      cards.push(card);
    }
    evidenceRecords.replaceChildren(...cards);
    if (!cards.length) evidenceRecords.append(node("p", "empty-copy", "完成一次模型调用后，这里会显示服务商返回的凭证。"));
  }

  function searchStatus(search) {
    if (search?.status === "model") {
      const model = search.returnedModel ? "响应 " + search.returnedModel : "请求 " + search.model;
      return "已调用检索工具 · " + model + " · 成功查询 " + search.successfulJobs + " 项";
    }
    if (search?.status === "fallback") return "模型检索失败，已尝试直接查询来源";
    if (search?.status === "source-only") return "直接查询来源";
    return "";
  }

  function renderAgent() {
    const state = runtime?.agent;
    const locked = mutating || !connected || state?.running;
    const activeModel = runtime?.models.find((model) => model.id === runtime.activeModelId);
    const testedModel = activeModel?.hasKey && activeModel.testedAt;
    agentToggle.disabled = mutating || !connected;
    scanNow.disabled = locked;
    interval.disabled = mutating || !connected;
    if (agentSync) agentSync.disabled = locked || !state?.enabled;
    if (!state) return;
    if (!intervalDirty) interval.value = String(state.intervalMinutes);

    agentToggle.textContent = state.enabled ? "停止持续采集" : "开启持续采集";
    const status = state.running ? "正在扫描" : state.enabled ? "持续采集已开启" : "持续采集已停止";
    const facts = node("dl", "runtime-facts");
    facts.append(statusEntry("采集状态", status));
    if (state.intervalMinutes) facts.append(statusEntry("检查间隔", String(state.intervalMinutes) + " 分钟"));
    if (Number.isFinite(state.configuredRules)) facts.append(statusEntry("持续采集订阅", state.configuredRules));
    if (displayTime(state.lastScan)) facts.append(statusEntry("最近检查", displayTime(state.lastScan)));
    if (state.enabled && displayTime(state.nextScan)) facts.append(statusEntry("下次检查", displayTime(state.nextScan)));
    const symbolCount = Array.isArray(state.scannedSymbols) ? state.scannedSymbols.length : state.scannedSymbols;
    if (Number.isFinite(symbolCount)) facts.append(statusEntry("最近检查标的", symbolCount));
    if (Number.isFinite(Date.parse(state.latestPublication))) {
      facts.append(statusEntry("来源最新发布日期", localDate.format(new Date(state.latestPublication))));
    }
    if (state.lastResult) facts.append(statusEntry("检查结果", redact(state.lastResult)));
    const search = searchStatus(state.lastSearch);
    if (search) facts.append(statusEntry("最近检索方式", search));
    agentStatus.replaceChildren(facts);
    if (state.lastError) agentStatus.append(node("p", "runtime-error", redact(state.lastError)));
    if (state.lastSearch?.error) agentStatus.append(node("p", "runtime-error", redact(state.lastSearch.error)));
    if (!testedModel && !activeModel?.environment) {
      agentStatus.append(node("p", "field-help", "启用模型后，模型会发起检索，并为查到的公开资讯生成摘要和核对点。"));
    }
  }

  function renderMail() {
    const state = runtime?.mail;
    const available = Boolean(runtime?.browserKeyStorage && state);
    const status = get("runtime-mail-status");
    status.textContent = !runtime ? "正在读取" : !available ? "本机不可配置" : state.configured ? "发信设置已保存" : "尚未配置发件账号";
    status.classList.toggle("enabled", available && state.configured);
    const locked = mutating || !connected || !available;
    for (const input of mailForm.elements) input.disabled = locked;
    mailTest.disabled = locked || !state.configured || mailDirty;

    if (state && !mailDirty) {
      mailField("host").value = state.host || "smtp.qq.com";
      mailField("port").value = String(state.port || 465);
      mailField("username").value = state.username || "";
      mailField("recipient").value = state.recipient || window.getMonitorMailRecipient?.() || "";
    }
    const credentialsChanged = mailField("host").value.trim().toLowerCase() !== (state?.host || "smtp.qq.com") ||
      Number(mailField("port").value) !== (state?.port || 465) ||
      mailField("username").value.trim().toLowerCase() !== (state?.username ?? "").toLowerCase();
    mailField("password").required = !state?.hasPassword || credentialsChanged;
    get("runtime-mail-password-help").textContent = "使用 QQ 邮箱发信时，请填写开通 SMTP 服务后生成的授权码。" +
      (mailField("password").required ? "" : "沿用现有发件设置时，可留空保留已保存的凭据。");

    const delivery = get("runtime-mail-delivery");
    if (!available) {
      const message = !runtime ? "正在读取邮件发送状态。" :
        "请在 Windows 本机运行版配置发件账号，凭据由当前 Windows 账户加密保存。";
      delivery.replaceChildren(node("p", "empty-copy", message));
      return;
    }
    const facts = node("dl", "runtime-facts");
    facts.append(
      statusEntry("最近成功测试", displayTime(state.lastTestAt) || "尚无"),
      statusEntry("最近成功发送", displayTime(state.lastSentAt) || "尚无"),
      statusEntry("待处理通知", state.pending ?? 0),
      statusEntry("发送失败的通知", state.failed ?? 0),
      statusEntry("邮件服务器已接受的通知", state.sent ?? 0)
    );
    delivery.replaceChildren(facts);
    if (state.lastError) delivery.append(node("p", "runtime-error", redact(state.lastError)));
    if (!state.configured) delivery.append(node("p", "empty-copy", "请保存发信设置并发送测试邮件，确认能在收件邮箱收到。"));
    else if (mailDirty) delivery.append(node("p", "empty-copy", "保存修改后可测试投递。"));
  }

  function resetInboxFilters() {
    inboxFilter.value = "";
    inboxAge.value = "all";
  }

  function eventSectorLabels(event) {
    return Array.isArray(event.sectors) ? event.sectors.map((id) => sectorLabels.get(id)).filter(Boolean) : [];
  }

  function renderInbox() {
    if (!inbox || !runtime) return;
    const terms = inboxFilter.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const records = runtime.inbox.filter((item) => item?.event);
    const scope = window.getMonitorAlertScope?.(records.map(({ event }) => event));
    const matches = new Set(scope?.events.map((event) => event.id));
    const age = inboxAge?.value ?? "all";
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    if (scopeScan) {
      scopeScan.hidden = false;
      scopeScan.disabled = !connected || mutating || runtime.agent.running || !scope?.rule;
      scopeScan.textContent = scope?.rule && !scope.rule.active ? "单次检索该订阅" : "立即检索该订阅";
    }
    const visible = records.filter(({ event }) => {
      if (scope?.rule && !matches.has(event.id)) return false;
      if (age !== "all") {
        const timestamp = Date.parse(event.timestamp);
        if (!Number.isFinite(timestamp) || (age === "recent" ? timestamp < cutoff : timestamp >= cutoff)) return false;
      }
      const text = [event.title, event.summary, sourceLabels.get(event.sourceId), ...eventSectorLabels(event),
        ...(event.securities ?? []).flatMap(({ market, symbol }) => [symbol, symbol + "." + market, market + ":" + symbol]),
      ].join(" ").toLowerCase();
      return terms.every((term) => text.includes(term));
    }).sort((left, right) => publicationTimestamp(right.event) - publicationTimestamp(left.event));
    const signature = JSON.stringify([scope?.rule?.id, scope?.rule?.name, terms, age, visible]);
    if (signature === lastInboxRender) return;
    lastInboxRender = signature;
    inboxCount.textContent = "共 " + visible.length + " 条" + (scope?.rule ? "匹配资讯" : "联网资讯") + " · 按发布时间从新到旧";
    const cards = visible.map((item) => {
      const event = item.event ?? {};
      const sectors = eventSectorLabels(event);
      const article = node("article", "monitor-panel alert-card");
      const published = event.displayTime || displayTime(event.timestamp || item.publishedAt);
      const headline = node("div", "alert-top");
      const securities = Array.isArray(event.securities) ? event.securities
        .filter((security) => security?.market && security?.symbol)
        .map((security) => security.market === "TSXV" ? "TSXV:" + security.symbol : String(security.symbol) + "." + String(security.market)) : [];
      headline.append(node("span", "state-chip enabled", sourceLabels.get(event.sourceId) ?? "联网资讯"));
      if (securities.length) headline.append(node("span", "", securities.join("、")));
      article.append(headline, node("h3", "", event.title || "来源记录"));
      if (sectors.length) article.append(node("p", "", "涉及板块 · " + sectors.join("、")));
      if (published) article.append(node("p", "", (event.sourceId === "cme" || event.sourceId === "techmeme" ? "来源时间" : "发布时间") + " · " + published));
      if (displayTime(item.addedAt)) article.append(node("p", "", "采集时间 · " + displayTime(item.addedAt)));
      if (event.summary) article.append(node("p", "", event.summary));
      if (scope?.rule) {
        article.append(node("p", "", "符合当前订阅 · " + scope.rule.name));
      } else if (Array.isArray(item.hits) && item.hits.length) {
        const hits = item.hits.filter((value) => typeof value === "string");
        if (hits.length) article.append(node("p", "", "命中订阅 · " + hits.join("、")));
      }
      if (item.searchModel) {
        const model = item.searchReturnedModel ? "响应 " + item.searchReturnedModel : "请求 " + item.searchModel;
        article.append(node("p", "field-help", "模型调用检索 · " + model));
      }
      const analysis = typeof item.analysis === "string" ? item.analysis.trim() : "";
      if (analysis) {
        const summary = node("div", "runtime-analysis");
        const model = item.analysisReturnedModel ? "响应 " + item.analysisReturnedModel : item.modelUsed ? "请求 " + item.modelUsed : "";
        summary.append(node("strong", "", "模型摘要" + (model ? " · " + model : "")), node("p", "", analysis));
        if (item.analysisVerify) summary.append(node("p", "", "原文核对点 · " + item.analysisVerify));
        article.append(summary);
      }
      if (item.analysisError) {
        article.append(node("p", "runtime-error", "模型分析 · " + redact(item.analysisError)));
      } else if (!analysis && analysisStates[item.analysisStatus]) {
        article.append(node("p", "field-help", analysisStates[item.analysisStatus]));
      }
      const original = mainOriginal(event.url);
      if (original) {
        if (event.sourceId === "shfe") original.textContent = "打开上期所官网 ↗";
        if (event.sourceId === "techmeme") original.textContent = "打开 Techmeme 索引 ↗";
        const links = node("p", "alert-links");
        links.append(original);
        article.append(links);
      }
      return article;
    });
    const selectedOriginal = inbox.contains(document.activeElement) ? document.activeElement.href : "";
    inbox.replaceChildren(...cards);
    if (selectedOriginal) Array.from(inbox.querySelectorAll("a")).find((link) => link.href === selectedOriginal)?.focus({ preventScroll: true });
    if (!cards.length) {
      const message = terms.length || age !== "all" ? "没有符合搜索条件的联网资讯。" :
        scope?.rule ? "该订阅暂无匹配的联网资讯。可检查上方选中的订阅。" :
          "暂无联网资讯。请先启用订阅，再在「模型与通知」立即检查。";
      inbox.append(node("p", "monitor-panel empty-copy", message));
    }
  }

  function renderSourceHealth() {
    for (const id of ["sse", "nvidia", "cninfo", "gd-policy", "gov-policy", "shfe", "sato", "sec", "jin10", "ap", "techmeme", "fxstreet", "silver-institute", "cme", "weibo"]) {
      const card = document.querySelector('[data-source-id="' + id + '"]');
      if (!card) continue;
      const check = runtime.agent.sourceHealth?.[id];
      if (!Object.hasOwn(runtime.sourceAccess ?? {}, id)) {
        const status = card.querySelector(".state-chip");
        status.textContent = !check ? "可联网" : !check.succeeded ? "最近检查失败" :
          check.error || check.succeeded < check.checked ? "部分检查失败" : "最近检查成功";
        status.classList.toggle("enabled", !check || (!check.error && check.succeeded === check.checked));
      }
      const line = card.querySelector(".source-check");
      line.textContent = check ? [
        "最近检查 " + displayTime(check.lastAttempt),
        "读取 " + check.records + " 条来源记录",
        check.error,
        !check.succeeded && check.lastSuccess ? "最近成功 " + displayTime(check.lastSuccess) : "",
      ].filter(Boolean).join(" · ") : "";
    }
  }

  function renderCountdown() {
    const state = runtime?.agent;
    const next = Date.parse(state?.nextScan);
    let label = "";
    if (connected && state?.enabled && (!state.running || state.scanMode === "manual") && Number.isFinite(next)) {
      const seconds = Math.max(0, Math.ceil((next - Date.now()) / 1000));
      label = seconds > 0 ? "约 " + Math.floor(seconds / 60) + " 分 " + String(seconds % 60).padStart(2, "0") + " 秒后" : "等待后台开始检索";
    }
    const countdown = get("overview-countdown");
    if (countdown.textContent !== label) countdown.textContent = label;
  }

  function renderOverviewStatus() {
    const state = runtime?.agent;
    const runningLabel = state?.scanMode === "manual" ? "正在单次检索" :
      state?.scanMode === "scheduled" ? "正在定时检索" : "正在检索";
    get("overview-agent").textContent = !connected ? (runtime ? "本机服务暂不可达" : "正在连接本机服务") :
      state.running ? runningLabel : state.enabled ? "每 " + state.intervalMinutes + " 分钟检索" : "定时检索已停止";
    get("overview-last-check").textContent = displayTime(state?.lastAutomaticScan) || "尚无记录";
    get("overview-next-check").textContent = !connected ? "—" : !state.enabled ? "未安排" :
      state.running && state.scanMode !== "manual" ? "本轮完成后安排" : displayTime(state.nextScan) || "等待后台调度";
    get("overview-sync-state").textContent = !connected ? "等待本机服务响应" :
      streamConnected ? "资讯自动更新已连接" : "通过定时同步自动更新资讯";
    get("overview-last-result").textContent = [redact(state?.lastAutomaticResult),
      state?.lastAutomaticError ? "最近定时检索出现异常 · " + redact(state.lastAutomaticError) : ""].filter(Boolean).join(" ");
    renderCountdown();
  }

  function renderOverview() {
    renderOverviewStatus();
    if (!runtime) return;
    const events = runtime.inbox.map((item) => item?.event).filter(Boolean);
    const latest = window.getMonitorLatestBySubscription?.(events) ?? [];
    const signature = JSON.stringify(latest.map(({ rule, event }) => [rule.id, rule.name, rule.active,
      event?.id, event?.title, event?.sourceId, event?.timestamp, event?.displayTime]));
    if (signature === lastOverviewRender) return;
    lastOverviewRender = signature;

    const list = get("overview-latest-list");
    const focusedRule = list.contains(document.activeElement) ? document.activeElement.dataset.ruleId : "";
    const rows = latest.map(({ rule, event }) => {
      const row = node("li", "overview-latest-row");
      const content = node("div");
      const details = node("div", "overview-latest-details");
      details.append(node("span", "state-chip", rule.name));
      if (!rule.active) details.append(node("span", "", "已暂停"));
      content.append(details);

      if (event) {
        const published = event.displayTime || displayTime(event.timestamp);
        const time = node("time", "", published);
        if (event.timestamp) time.dateTime = event.timestamp;
        details.append(node("span", "", sourceLabels.get(event.sourceId) ?? "联网资讯"));
        if (published) details.append(time);
        content.append(node("h3", "", event.title || "来源记录"));
      } else {
        content.append(node("p", "empty-copy", "暂无匹配消息"));
      }
      const link = node("a", "", "查看订阅资讯 →");
      link.href = "#alerts";
      link.dataset.ruleId = rule.id;
      link.setAttribute("aria-label", "查看「" + rule.name + "」的资讯");
      link.addEventListener("click", (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        resetInboxFilters();
        window.showMonitorRuleAlerts(rule.id);
      });
      row.append(content, link);
      if (rule.id === focusedRule) link.dataset.restoreFocus = "true";
      return row;
    });
    list.replaceChildren(...rows);
    const link = list.querySelector('[data-restore-focus="true"]');
    if (link) {
      delete link.dataset.restoreFocus;
      link.focus({ preventScroll: true });
    }
    const empty = get("overview-empty");
    empty.textContent = "还没有订阅。请前往「我的订阅」添加要关注的标的或板块。";
    empty.hidden = latest.length > 0;
  }

  function render() {
    renderModels();
    renderModelEvidence();
    renderAgent();
    renderMail();
    renderInbox();
    renderOverview();
    if (runtime) {
      window.renderMonitorChoiceAccess?.(runtime.commercial?.choice);
      window.renderMonitorProviderAccess?.(runtime.sourceAccess, runtime.browserKeyStorage);
      renderSourceHealth();
      const active = runtime.models.find((model) => model.id === runtime.activeModelId);
      get("workspace-mode").textContent = runtime.mode === "demo" ? "独立体验" : "本机运行版";
      get("overview-model").textContent = active ? active.provider + " · " + active.model : "待测试并启用";
    }
  }

  async function refresh() {
    if (refreshing) {
      refreshPending = true;
      return;
    }
    refreshing = true;
    refreshPending = false;
    const version = requestVersion;
    try {
      const next = await fetchRuntime("/api/runtime");
      if (version !== requestVersion) return;
      if (!runtime || modelFeedback.dataset.connection === "failed") {
        feedback(modelFeedback, "");
        delete modelFeedback.dataset.connection;
      }
      // Keep the current controls and keyboard focus when a poll returns unchanged data.
      if (!connected || JSON.stringify(runtime) !== JSON.stringify(next)) {
        runtime = next;
        connected = true;
        render();
      }
    } catch (error) {
      if (version !== requestVersion) return;
      connected = false;
      modelFeedback.dataset.connection = "failed";
      feedback(modelFeedback, error.message, true);
      render();
    } finally {
      refreshing = false;
      processPendingRuleSync();
      if (refreshPending) refresh();
    }
  }

  async function mutate(path, payload, message, waiting, success, afterSuccess, submittedKey = "", afterFailure) {
    if (mutating || !runtime) return;
    mutating = true;
    requestVersion++;
    feedback(message, waiting);
    render();
    try {
      runtime = await fetchRuntime(path, payload, submittedKey);
      connected = true;
      requestVersion++;
      afterSuccess?.();
      feedback(message, typeof success === "function" ? success(runtime) : success);
    } catch (error) {
      feedback(message, afterFailure?.(error) || error.message, true);
    } finally {
      mutating = false;
      render();
      processPendingRuleSync();
    }
  }

  function processPendingRuleSync() {
    if (!rulesSyncPending || mutating || !connected || Date.now() < ruleSyncRetryAfter) return;
    if (!runtime.agent.enabled) {
      rulesSyncPending = false;
      persistRuleSync(false);
      return;
    }
    const snapshot = window.getMonitorSubscriptions?.();
    const message = get("rule-feedback");
    if (!snapshot || !message) return;
    rulesSyncPending = false;
    mutate("/api/agent/sync", snapshot, message, "订阅已保存，正在同步给后台…", (state) => state.agent.enabled
      ? "订阅已保存并同步给后台。" : "订阅已保存。当前没有可采集的启用订阅，已停止后台采集。", () => {
      if (!rulesSyncPending) persistRuleSync(false);
    }, "", (error) => {
      if (error.status >= 400 && error.status < 500 && error.status !== 409) {
        if (!rulesSyncPending) persistRuleSync(false);
        return "订阅已保存，后台同步失败。" + error.message;
      }
      rulesSyncPending = true;
      ruleSyncRetryAfter = Date.now() + 15_000;
      return "订阅已保存，后台暂未同步。工作台会重试。";
    });
  }

  function scanSelectedRule() {
    const rule = window.getMonitorAlertScope?.([]).rule;
    const customTargets = window.getMonitorSubscriptions?.().customTargets;
    if (!rule || !Array.isArray(customTargets)) return;
    resetInboxFilters();
    mutate("/api/agent/scan", { rules: [rule], customTargets, allowPaused: true }, scopeFeedback, "正在检查「" + rule.name + "」…", ({ agent }) => {
      const current = window.getMonitorAlertScope?.([]).rule;
      if (current?.id !== rule.id) return "";
      return [searchStatus(agent.lastSearch), agent.lastResult, agent.lastError].filter(Boolean).join(" · ");
    });
  }

  function withSubscriptions(action, enabled) {
    const subscribe = window.getMonitorSubscriptions;
    const snapshot = typeof subscribe === "function" ? subscribe() : null;
    if (!Array.isArray(snapshot?.rules) || !Array.isArray(snapshot.customTargets)) {
      feedback(agentFeedback, "无法读取当前浏览器的订阅。请刷新页面。", true);
      return;
    }
    const { rules, customTargets } = snapshot;
    const intervalMinutes = Number(interval.value);
    if (action === "scan") {
      mutate("/api/agent/scan", { rules, customTargets }, agentFeedback, "正在检查已接通的资讯来源…", "本次检查已完成。");
    } else if (action === "sync") {
      mutate("/api/agent/sync", { rules, customTargets, intervalMinutes }, agentFeedback, "正在同步订阅…", "订阅和间隔已同步。", () => { intervalDirty = false; });
    } else {
      const success = enabled ? "已保存当前订阅并开启持续采集。" : "已停止持续采集。";
      mutate("/api/agent/settings", { enabled, rules, customTargets, intervalMinutes }, agentFeedback, "正在保存采集状态…", success, () => { intervalDirty = false; });
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const { id, label, provider, model, key } = Object.fromEntries(new FormData(form));
    field("key").value = "";
    const payload = { ...(id ? { id } : {}), label: label.trim(), provider, model: model.trim(), key: key.trim() };
    mutate("/api/models", payload, modelFeedback, "正在保存模型…", "模型配置已保存。", () => editModel(), payload.key);
  });
  cancelEdit.addEventListener("click", () => {
    editModel();
    feedback(modelFeedback, "");
    field("label").focus();
  });
  field("provider").addEventListener("change", () => renderModelOptions());
  agentToggle.addEventListener("click", () => withSubscriptions("settings", !runtime?.agent.enabled));
  scanNow.addEventListener("click", () => withSubscriptions("scan"));
  agentSync?.addEventListener("click", () => withSubscriptions("sync"));
  interval.addEventListener("change", () => { intervalDirty = true; });
  inboxFilter.addEventListener("input", renderInbox);
  inboxAge?.addEventListener("change", renderInbox);
  get("overview-all-records").addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    resetInboxFilters();
    const select = get("replay-rule");
    select.value = "";
    select.dispatchEvent(new Event("change"));
  });
  mailForm.addEventListener("input", () => {
    mailDirty = true;
    feedback(mailFeedback, "");
    renderMail();
  });
  mailForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const { host, port, username, recipient, password } = Object.fromEntries(new FormData(mailForm));
    const subscriptions = window.getMonitorSubscriptions?.();
    const payload = { host: host.trim().toLowerCase(), port: Number(port), username: username.trim(),
      recipient: recipient.trim(), password, ...(subscriptions ? { subscriptions } : {}) };
    mailField("password").value = "";
    mutate("/api/mail/settings", payload, mailFeedback, "正在保存发信设置…", "发信设置已保存，可发送一封测试邮件。",
      () => { mailDirty = false; }, password);
  });
  mailTest.addEventListener("click", () => mutate("/api/mail/test", {}, mailFeedback, "正在向已保存的收件邮箱发送一封测试邮件…",
    "邮件服务器已接受测试邮件，请检查收件箱和垃圾邮件文件夹。"));
  if (scopeScan && scopeFeedback) scopeScan.addEventListener("click", scanSelectedRule);
  window.addEventListener("monitor-alert-scope-change", () => {
    if (scopeFeedback) feedback(scopeFeedback, "");
    renderInbox();
  });
  window.addEventListener("monitor-subscriptions-change", () => {
    renderOverview();
    rulesSyncPending = true;
    ruleSyncRetryAfter = 0;
    persistRuleSync(true);
    processPendingRuleSync();
  });

  editModel();
  render();
  feedback(modelFeedback, "正在连接本机服务…");
  refresh();
  if (typeof EventSource === "function") {
    const events = new EventSource("/api/runtime/events");
    events.addEventListener("open", () => {
      streamConnected = true;
      renderOverviewStatus();
      refresh();
    });
    events.addEventListener("changed", () => refresh());
    events.addEventListener("error", () => {
      streamConnected = false;
      renderOverviewStatus();
    });
  }
  window.setInterval(renderCountdown, 1000);
  window.setInterval(() => {
    if (!document.hidden) refresh();
  }, 15000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
})();
