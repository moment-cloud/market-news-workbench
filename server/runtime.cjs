"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");
const { providers, requestModel, requestSearchPlan, protectKey, unprotectKey } = require("./providers.cjs");
const { fetchSseAnnouncements } = require("./sse.cjs");
const { fetchSzseAnnouncements } = require("./szse.cjs");
const { fetchNvidiaNews } = require("./nvidia.cjs");
const { fetchPolicyAnnouncements } = require("./policy.cjs");
const { fetchSecFilings, validSecContact } = require("./sec.cjs");
const { fetchShfeNotices } = require("./shfe.cjs");
const { fetchSatoNews } = require("./sato.cjs");
const { fetchJin10Flash } = require("./jin10.cjs");
const { fetchApNews } = require("./ap.cjs");
const { fetchMediaFeed } = require("./media-feeds.cjs");
const { fetchMetalsFeed } = require("./metals-feeds.cjs");
const { fetchWeiboPosts } = require("./weibo.cjs");
const { runChoiceSdk, choiceError, toChoiceEvents } = require("./choice.cjs");
const { enrichmentPrompt, parseEnrichment } = require("./enrichment.cjs");
const { searchPlanRequest, orderedJobs } = require("./search-plan.cjs");
const { smtpSend, validateMailSettings } = require("./mail.cjs");
const { blankMail, createMailQueue } = require("./mail-queue.cjs");

const intervals = [5, 15, 30, 60];
const defaultInterval = 15;
const inboxLimit = 2000;
const supportedSymbol = /^(?:60[0135]|68[89])[0-9]{3}$/;
const shenzhenSymbol = /^(?:00[0-3]|30[01])[0-9]{3}$/;
const choiceCodePattern = /^(?:(?:60[0135]|688)\d{3}\.SH|(?:00[0-3]|30[01])\d{3}\.SZ)$/;
const choiceKeyPattern = /^[A-Za-z0-9._~+/-]{8,510}={0,2}$/;
const modelIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const assetDir = path.resolve(__dirname, "../assets");
const context = vm.createContext({ window: {} });
for (const asset of ["monitor-data", "monitor-security-rows", "monitor-sh-rows", "monitor-sz-rows", "monitor-securities", "monitor-core"]) {
  vm.runInContext(fs.readFileSync(path.join(assetDir, asset + ".js"), "utf8"), context, { filename: asset + ".js" });
}
const { monitorData: data, monitorSecurities: securities, monitorCore: core } = context.window;
const publicSources = new Map([
  ["sse", "上交所公告"], ["cninfo", "巨潮资讯公告"], ["nvidia", "NVIDIA 新闻室"],
  ["gd-policy", "广东省政务服务和数据管理局"], ["gov-policy", "中国政府网"],
  ["sec", "SEC EDGAR"],
]);
const localSourceNames = new Map([
  ["shfe", "上海期货交易所"], ["sato", "SATO Technologies"], ["choice", "东方财富 Choice"],
  ["jin10", "金十数据"], ["ap", "美联社"], ["techmeme", "Techmeme"], ["fxstreet", "FXStreet"],
  ["silver-institute", "白银协会"], ["cme", "CME Group"], ["weibo", "微博"],
]);
const tokenSources = new Map([["jin10", "金十"], ["ap", "美联社"], ["weibo", "微博"]]);
const scopedCoverage = new Map([
  ["gd-policy", ["semiconductors", "ai-chips"]],
  ["gov-policy", ["a-share-market"]],
  ["shfe", ["shfe-ag", "nonferrous"]],
  ["jin10", ["a-share-market"]],
  ["ap", ["a-share-market", "semiconductors"]],
  ["techmeme", ["semiconductors", "ai-chips"]],
  ["fxstreet", ["xag-usd", "nonferrous"]],
  ["silver-institute", ["xag-usd", "nonferrous"]],
  ["cme", ["cme-notices"]],
  ["weibo", ["semiconductors"]],
]);

const blankTokenAccess = { cipher: "", allowLocalUse: false, verifiedAt: "", count: 0, error: "" };
const blankAccess = { sec: { contact: "", verifiedAt: "", count: 0, error: "" },
  ...Object.fromEntries([...tokenSources.keys()].map((id) => [id, blankTokenAccess])) };

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function text(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function byLatestPublication(a, b) {
  return Date.parse(b.event.timestamp) - Date.parse(a.event.timestamp) ||
    Date.parse(b.addedAt) - Date.parse(a.addedAt);
}

function rememberReceipt(next, purpose, receipt) {
  if (receipt && (!next.modelReceipts[purpose] || next.modelReceipts[purpose].receivedAt <= receipt.receivedAt)) {
    next.modelReceipts[purpose] = receipt;
  }
}

function selectedValues(values, allowed) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.filter((value) => allowed.includes(value)))];
}

function scopedTargets(job) {
  return job.targetIds ?? job.sectorIds;
}

function prepareRules(body, available, allowPaused = false) {
  const customTargets = Array.isArray(body.customTargets) ? body.customTargets.slice(0, 60) : [];
  const registry = securities.createRegistry(data, customTargets.filter((target) =>
    choiceCodePattern.test(target?.symbol + "." + target?.market) ||
      (["NASDAQ", "NYSE", "NYSEAMERICAN"].includes(target?.market) && /^[A-Z0-9.-]{1,12}$/.test(target.symbol))
  ).map((target) => ({ market: target.market, symbol: target.symbol, label: text(target.label, 70) })));
  const picked = Array.isArray(body.rules) ? body.rules.slice(0, 100) : [];
  const rules = [];
  const jobs = new Map();
  for (const request of picked) {
    if (!Array.isArray(request?.sources) || (!request.active && !allowPaused)) continue;
    const possibleTargets = Array.isArray(request.targets) ? request.targets : [];
    const targets = new Set();
    const sources = new Set();
    for (const id of possibleTargets) {
      const target = registry.get(id);
      if (!target) continue;
      for (const [sourceId, targetIds] of scopedCoverage) {
        if (!request.sources.includes(sourceId) || !targetIds.includes(id) ||
            (Object.hasOwn(available, sourceId) && !available[sourceId])) continue;
        const key = (publicSources.has(sourceId) ? "policy:" : "source:") + sourceId;
        jobs.set(key, { key, sourceId, targetIds, code: publicSources.get(sourceId) || localSourceNames.get(sourceId) });
        targets.add(target.id);
        sources.add(sourceId);
      }
      const { symbol, market } = target;
      const code = symbol + "." + market;
      if (request.sources.includes("sse") && market === "SH" && supportedSymbol.test(symbol)) {
        jobs.set(symbol, { key: symbol, sourceId: "sse", symbol, market, code });
        targets.add(target.id);
        sources.add("sse");
      }
      if (request.sources.includes("cninfo") && market === "SZ" && shenzhenSymbol.test(symbol)) {
        const key = "cninfo:" + code;
        jobs.set(key, { key, sourceId: "cninfo", symbol, market, code });
        targets.add(target.id);
        sources.add("cninfo");
      }
      if (request.sources.includes("nvidia") && market === "NASDAQ" && symbol === "NVDA") {
        jobs.set("nvidia:NVDA", { key: "nvidia:NVDA", sourceId: "nvidia", symbol, market, code: "NASDAQ:NVDA" });
        targets.add(target.id);
        sources.add("nvidia");
      }
      if (available.sec && request.sources.includes("sec") && ["NASDAQ", "NYSE", "NYSEAMERICAN"].includes(market) && /^[A-Z0-9.-]{1,12}$/.test(symbol)) {
        const key = `sec:${market}:${symbol}`;
        jobs.set(key, { key, sourceId: "sec", symbol, market, code: `${market}:${symbol}` });
        targets.add(target.id);
        sources.add("sec");
      }
      if (request.sources.includes("sato") && market === "TSXV" && symbol === "SATO") {
        jobs.set("sato:TSXV:SATO", { key: "sato:TSXV:SATO", sourceId: "sato", symbol, market, code: "TSXV:SATO" });
        targets.add(target.id);
        sources.add("sato");
      }
      if (available.choice && request.sources.includes("choice") && choiceCodePattern.test(code)) {
        const key = "choice:" + code;
        jobs.set(key, { key, sourceId: "choice", symbol, market, code });
        targets.add(target.id);
        sources.add("choice");
      }
    }
    if (!targets.size) continue;
    rules.push({
      id: text(request.id, 100),
      name: text(request.name, 60) || "资讯订阅",
      targets: [...targets],
      sources: [...sources],
      sectorMode: request.sectorMode === "include-members" ? "include-members" : "sector-only",
      threshold: request.threshold === "high" ? "high" : "normal",
      topics: selectedValues(request.topics, data.topics.map((topic) => topic.id)),
      channels: selectedValues(request.channels, ["site", "email"]),
      cadence: request.cadence === "digest" ? "digest" : "instant",
    });
  }
  return { rules, jobs: [...jobs.values()], customTargets: registry.list().filter((target) => target.custom) };
}

function createRuntime({
  stateDir,
  fetchAnnouncements = fetchSseAnnouncements,
  fetchShenzhenAnnouncements = fetchSzseAnnouncements,
  fetchPressReleases = fetchNvidiaNews,
  fetchPolicies = fetchPolicyAnnouncements,
  fetchSec = fetchSecFilings,
  fetchShfe = fetchShfeNotices,
  fetchSato = fetchSatoNews,
  fetchJin10 = fetchJin10Flash,
  fetchAp = fetchApNews,
  fetchMedia = fetchMediaFeed,
  fetchMetals = fetchMetalsFeed,
  fetchWeibo = fetchWeiboPosts,
  choiceSdk = runChoiceSdk,
  callModel = requestModel,
  planSearch = requestSearchPlan,
  encrypt = protectKey,
  decrypt = unprotectKey,
  sendMail = smtpSend,
  env = process.env,
} = {}) {
  if (!stateDir) throw Error("Missing local state directory");
  fs.mkdirSync(stateDir, { recursive: true });
  const statePath = path.join(stateDir, "runtime.json");
  const blankAgent = {
    enabled: false, rules: [], jobs: [], customTargets: [], lastScan: "", scannedSymbols: [],
    latestPublication: "", lastError: "", lastResult: "", cursors: {}, sourceHealth: {}, intervalMinutes: defaultInterval,
    lastSearch: null, lastAutomaticScan: "", lastAutomaticResult: "", lastAutomaticError: "",
  };
  const blankChoice = { cipher: "", sdkReady: null, allowLocalUse: false, state: "", verifiedAt: "", count: 0, lastCode: "" };
  let state = { models: [], activeModelId: "", modelReceipts: {}, inbox: [], agent: blankAgent, choice: blankChoice, mail: blankMail, access: blankAccess };
  if (fs.existsSync(statePath)) {
    const read = JSON.parse(fs.readFileSync(statePath, "utf8"));
    state = { ...state, ...read, agent: { ...blankAgent, ...read.agent }, choice: { ...blankChoice, ...read.choice },
      mail: { ...blankMail, ...read.mail },
      access: Object.fromEntries(Object.entries(blankAccess).map(([id, defaults]) => [id, { ...defaults, ...read.access?.[id] }])) };
    if (!Array.isArray(read.agent?.jobs) && Array.isArray(read.agent?.symbols)) {
      state.agent.jobs = read.agent.symbols.filter((symbol) => supportedSymbol.test(symbol)).map((symbol) => ({
        key: symbol, sourceId: "sse", symbol, market: "SH", code: symbol + ".SH",
      }));
    }
  }
  if (!intervals.includes(state.agent.intervalMinutes)) state.agent.intervalMinutes = defaultInterval;
  const envProvider = { openai: "OpenAI", zhipu: "智谱", "智谱": "智谱" }[String(env.NEWS_AGENT_MODEL_PROVIDER || "").toLowerCase()];
  const envModelId = text(env.NEWS_AGENT_MODEL_ID, 101);
  const envKey = env.NEWS_AGENT_MODEL_API_KEY;
  const environmentModel = typeof envProvider === "string" && modelIdPattern.test(envModelId) && /^[!-~]{8,512}$/.test(envKey || "")
    ? { id: "environment", provider: envProvider, model: envModelId, environment: true,
      label: "环境变量配置", testedAt: "", lastError: "" }
    : null;
  let running = false;
  let scanMode = "";
  let cmeInbox = [];
  let cmeExpires = 0;
  let closed = false;
  let timer;
  let nextScan = "";
  let choiceBusy = false;
  const testingSources = new Set();
  const listeners = new Set();
  const mail = createMailQueue({ current: () => state, change: changeState, decrypt, sendMail });

  function notify() {
    for (const listener of listeners) listener();
  }

  function changeState(edit) {
    const next = structuredClone(state);
    edit(next);
    const temporary = statePath + ".tmp";
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temporary, statePath);
    state = next;
    notify();
  }

  function status() {
    const { enabled, lastScan, lastError, lastResult, scannedSymbols, latestPublication, rules, intervalMinutes, sourceHealth, lastSearch,
      lastAutomaticScan, lastAutomaticResult, lastAutomaticError } = state.agent;
    return {
      version: 1,
      source: "sse",
      commercial: { choice: choiceStatus() },
      sourceAccess: Object.fromEntries(Object.keys(blankAccess).map((id) => [id, sourceStatus(id)])),
      mail: mail.status(),
      modelProviders: Object.fromEntries(Object.entries(providers).map(([id, provider]) => [id, {
        baseUrl: provider.baseUrl, defaultModel: provider.defaultModel, models: provider.models,
      }])),
      browserKeyStorage: process.platform === "win32",
      models: allModels().map(({ id, provider, model, label, cipher, testedAt, lastError, environment }) => ({
        id, provider, model, label, hasKey: Boolean(cipher || environment), testedAt, lastError, environment: Boolean(environment),
      })),
      activeModelId: modelReady()?.id ?? "",
      modelReceipts: { ...state.modelReceipts },
      agent: {
        enabled, intervalMinutes, lastScan, lastError, lastResult, scannedSymbols, latestPublication, nextScan,
        configuredRules: rules.length, running, scanMode, sourceHealth, lastSearch,
        lastAutomaticScan, lastAutomaticResult, lastAutomaticError,
      },
      inbox: [...state.inbox, ...(Date.now() < cmeExpires ? cmeInbox : [])].sort(byLatestPublication),
    };
  }

  function choiceStatus() {
    const { sdkReady, cipher, allowLocalUse, state: result, verifiedAt, count, lastCode, errorCode } = state.choice;
    const hasKey = Boolean(cipher);
    const available = sdkReady === true && hasKey && allowLocalUse && result === "verified";
    const step = sdkReady === false ? "sdk-missing" : sdkReady === null ? "unchecked"
      : !hasKey ? "awaiting-key" : !allowLocalUse ? "awaiting-scope" : result || "awaiting-test";
    return {
      state: step, sdkReady: sdkReady === true, hasKey, allowLocalUse, available, verifiedAt, count, lastCode, errorCode,
    };
  }

  function sourceStatus(id) {
    const access = state.access[id];
    const hasCredential = Boolean(id === "sec" ? access.contact : access.cipher);
    const authorized = id === "sec" || access.allowLocalUse;
    const result = !hasCredential ? (id === "sec" ? "needs-contact" : id === "ap" ? "needs-api-key" : "needs-token") :
      !authorized ? "needs-authorization" : access.verifiedAt ? "available" : access.error ? "failed" : "unverified";
    return { state: result, available: result === "available", hasCredential, authorized, verifiedAt: access.verifiedAt,
      count: access.count, error: access.error };
  }

  function sourceAvailability() {
    return { choice: choiceStatus().available,
      ...Object.fromEntries(Object.keys(blankAccess).map((id) => [id, sourceStatus(id).available])) };
  }

  function sourceIdFrom(body) {
    if (!Object.hasOwn(blankAccess, body.sourceId)) throw new AppError(400, "此来源的联通设置不可用。");
    if (testingSources.has(body.sourceId)) throw new AppError(409, "该来源正在验证，请稍后再试。");
    return body.sourceId;
  }

  function saveSourceAccess(body) {
    const id = sourceIdFrom(body);
    if (id === "sec") {
      const contact = typeof body.contact === "string" ? body.contact.trim() : "";
      if (!validSecContact(contact) || body.allowContact !== true) throw new AppError(400, "请填写有效联系邮箱，并确认按 SEC 规则用在请求标识中。");
      if (contact !== state.access.sec.contact) changeState((next) => { next.access.sec = { ...blankAccess.sec, contact }; });
      return;
    }
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const prior = state.access[id];
    const label = tokenSources.get(id);
    if (!token && !prior.cipher) throw new AppError(400, `请填写${label}官方凭据。`);
    if (token && !/^[!-~]{8,2048}$/.test(token)) throw new AppError(400, `${label}凭据格式不正确。`);
    const allowLocalUse = body.allowLocalUse === true;
    if (!token && allowLocalUse === prior.allowLocalUse) return;
    let cipher = prior.cipher;
    if (token) {
      try { cipher = encrypt(token); } catch { throw new AppError(500, "本机无法加密保存来源凭据。"); }
    }
    changeState((next) => { next.access[id] = { ...blankAccess[id], cipher, allowLocalUse }; });
  }

  function fetchTokenSource(id) {
    const task = { jin10: fetchJin10, ap: fetchAp, weibo: fetchWeibo }[id];
    const token = decrypt(state.access[id].cipher);
    return task(token);
  }

  async function probeSourceAccess(body) {
    const id = sourceIdFrom(body);
    const access = state.access[id];
    const status = sourceStatus(id);
    if (!status.hasCredential || !status.authorized) throw new AppError(400, "请先完成来源联通设置，并确认请求或资料使用权限。");
    testingSources.add(id);
    let count = 0;
    let error = "";
    try {
      count = id === "sec" ? (await fetchSec({ market: "NASDAQ", symbol: "NVDA", contact: access.contact })).length
        : (await fetchTokenSource(id)).sourceCount;
      if (!Number.isSafeInteger(count) || count < 1) throw new Error("来源未返回可核验的样本记录。");
    } catch (failure) {
      error = text(failure.message, 180) || "来源测试失败。";
    } finally { testingSources.delete(id); }
    changeState((next) => Object.assign(next.access[id], {
      verifiedAt: error ? "" : new Date().toISOString(), count: error ? 0 : count, error,
    }));
    if (error) throw new AppError(502, error);
  }

  async function inspectChoice() {
    return withChoiceSession(async () => {
      const result = await choiceSdk({ action: "inspect" });
      changeState((next) => {
        if (typeof result.sdkReady === "boolean") next.choice.sdkReady = result.sdkReady;
      });
      if (result.state === "format-error") throw new AppError(502, choiceError(result));
    });
  }

  function saveChoice(body) {
    if (choiceBusy) throw new AppError(409, "Choice 正在检查，请稍后再试。");
    const key = typeof body.key === "string" ? body.key.trim() : "";
    if (key && !choiceKeyPattern.test(key)) throw new AppError(400, "请输入官方量化接口 API Key。");
    if (!key && !state.choice.cipher) throw new AppError(400, "请填写 Choice 量化接口 API Key。");
    let cipher = state.choice.cipher;
    if (key) {
      try { cipher = encrypt(key); } catch (error) { throw new AppError(500, error.message); }
    }
    changeState((next) => {
      next.choice.cipher = cipher;
      next.choice.allowLocalUse = body.allowLocalUse === true;
      if (key) Object.assign(next.choice, { state: "", verifiedAt: "", count: 0, lastCode: "", errorCode: null });
    });
  }

  async function withChoiceSession(task) {
    if (choiceBusy) throw new AppError(409, "Choice 已有一项请求正在执行，请稍后再试。");
    choiceBusy = true;
    try { return await task(); }
    finally { choiceBusy = false; }
  }

  async function probeChoice(body) {
    const code = text(body.code, 12).toUpperCase();
    if (!choiceCodePattern.test(code)) throw new AppError(400, "请填写沪深 A 股证券代码及交易所后缀。");
    if (!state.choice.cipher) throw new AppError(400, "请先保存 Choice 量化接口 API Key。");
    if (!state.choice.allowLocalUse) throw new AppError(400, "请先确认该账号的资讯可用于本机应用。");
    return withChoiceSession(async () => {
      const result = await choiceSdk({ action: "probe", key: decrypt(state.choice.cipher), code, count: 5 });
      if (result.state === "verified" && (!Array.isArray(result.rows) || !result.rows.length)) result.state = "format-error";
      changeState((next) => {
        if (typeof result.sdkReady === "boolean") next.choice.sdkReady = result.sdkReady;
        next.choice.state = result.state;
        next.choice.lastCode = code;
        next.choice.errorCode = Number.isSafeInteger(result.errorCode) ? result.errorCode : null;
        next.choice.count = result.state === "verified" ? result.rows.length : 0;
        next.choice.verifiedAt = result.state === "verified" ? new Date().toISOString() : "";
      });
    });
  }

  async function fetchJob(job) {
    if (job.sourceId === "sse") return fetchAnnouncements(job.symbol);
    if (job.sourceId === "cninfo") return fetchShenzhenAnnouncements(job.symbol);
    if (job.sourceId === "nvidia") return fetchPressReleases(job.symbol);
    if (job.sourceId === "gd-policy" || job.sourceId === "gov-policy") return fetchPolicies(job.sourceId);
    if (job.sourceId === "shfe") return fetchShfe();
    if (job.sourceId === "sato") return fetchSato(job.symbol);
    if (job.sourceId === "techmeme" || job.sourceId === "fxstreet") return fetchMedia(job.sourceId);
    if (job.sourceId === "silver-institute" || job.sourceId === "cme") return fetchMetals(job.sourceId);
    if (job.sourceId === "sec") {
      if (!sourceStatus("sec").available) throw new Error("请在来源状态重新验证 SEC 联系信息。");
      return fetchSec({ symbol: job.symbol, market: job.market, contact: state.access.sec.contact });
    }
    if (tokenSources.has(job.sourceId)) {
      if (!sourceStatus(job.sourceId).available) throw new Error(`请在来源状态验证${tokenSources.get(job.sourceId)}凭据与使用权限。`);
      return fetchTokenSource(job.sourceId);
    }
    if (!choiceStatus().available) throw new Error("Choice 尚未验证资讯权限。");
    return withChoiceSession(async () => {
      const result = await choiceSdk({ action: "query", key: decrypt(state.choice.cipher), code: job.code, count: 20 });
      if (result.state === "empty") return [];
      if (result.state === "sdk-missing" || result.state === "login-failed") {
        changeState((next) => {
          if (typeof result.sdkReady === "boolean") next.choice.sdkReady = result.sdkReady;
          next.choice.state = result.state;
          next.choice.errorCode = Number.isSafeInteger(result.errorCode) ? result.errorCode : null;
          next.choice.verifiedAt = "";
        });
      }
      if (result.state !== "verified" || !Array.isArray(result.rows)) throw new Error(choiceError(result));
      if (!choiceStatus().available) return [];
      return toChoiceEvents(result.rows, job.market, job.symbol);
    });
  }

  function allModels() {
    return environmentModel ? [environmentModel, ...state.models] : state.models;
  }

  function findModel(id) {
    const found = allModels().find((model) => model.id === id);
    if (!found) throw new AppError(404, "没有找到这条模型配置。");
    return found;
  }

  function modelReady() {
    return state.models.find((model) => model.id === state.activeModelId && model.testedAt) ?? environmentModel;
  }

  function modelKey(configured) {
    return configured.environment ? envKey : decrypt(configured.cipher);
  }

  function saveModel(body) {
    const previous = body.id ? findModel(body.id) : null;
    if (previous?.environment) throw new AppError(400, "请在启动环境中修改这一模型配置。");
    const provider = text(body.provider, 30);
    const model = text(body.model, 100);
    if (!Object.hasOwn(providers, provider) || !modelIdPattern.test(model)) {
      throw new AppError(400, "请选择本地服务支持的提供商并填写有效模型 ID。");
    }
    const key = typeof body.key === "string" ? body.key.trim() : "";
    if (key && !/^[!-~]{8,512}$/.test(key)) throw new AppError(400, "API Key 的格式不正确。");
    if (!key && (!previous || previous.provider !== provider)) {
      throw new AppError(400, "新增配置或更换提供商时需要填写该提供商的 API Key。");
    }
    if (!previous && state.models.length >= 30) throw new AppError(400, "已达到本机配置数量上限。");
    const changed = !previous || Boolean(key) || previous.provider !== provider || previous.model !== model;
    let cipher = previous?.cipher;
    if (key) {
      try { cipher = encrypt(key); } catch (error) { throw new AppError(500, error.message); }
    }
    const updated = {
      id: previous?.id ?? randomUUID(), label: text(body.label, 60) || model, provider, model, cipher,
      testedAt: changed ? "" : previous.testedAt,
      lastError: changed ? "" : previous.lastError,
    };
    changeState((next) => {
      next.models = next.models.filter((entry) => entry.id !== updated.id);
      next.models.push(updated);
      if (changed && updated.id === next.activeModelId) {
        next.activeModelId = "";
      }
    });
    if (!state.agent.enabled) schedule();
  }

  async function testModel(body) {
    const configured = findModel(body.id);
    let errorMessage = "";
    let receipt;
    try {
      await callModel({
        provider: configured.provider, model: configured.model, key: modelKey(configured),
        prompt: "这是 API 连接测试。请只回复「连接成功」。",
        onReceipt: (response) => { receipt = response; },
      });
    } catch (error) {
      errorMessage = text(error.message, 240) || "模型调用失败。";
    }
    const current = findModel(body.id);
    if (current.cipher !== configured.cipher || current.provider !== configured.provider || current.model !== configured.model) {
      throw new AppError(409, "测试期间配置已更改，请重新测试。");
    }
    if (configured.environment) {
      configured.lastError = errorMessage;
      configured.testedAt = errorMessage ? "" : new Date().toISOString();
    }
    changeState((next) => {
      rememberReceipt(next, "test", receipt);
      if (configured.environment) return;
      const tested = next.models.find((entry) => entry.id === configured.id);
      tested.lastError = errorMessage;
      tested.testedAt = errorMessage ? "" : new Date().toISOString();
      if (errorMessage && configured.id === next.activeModelId) {
        next.activeModelId = "";
      }
    });
    if (errorMessage) {
      if (!state.agent.enabled) schedule();
      throw new AppError(502, errorMessage);
    }
  }

  function activateModel(body) {
    const configured = findModel(body.id);
    if (!configured.testedAt) throw new AppError(400, "请先测试该配置，成功后再设为自动分析所用模型。");
    changeState((next) => { next.activeModelId = configured.id; });
  }

  function validateScope(scope) {
    if (!scope.rules.length || !scope.jobs.length) {
      throw new AppError(400, "请启用订阅，并选择覆盖该标的或板块的联网来源。可在「来源状态」查看覆盖范围。");
    }
    if (scope.jobs.length > 10) throw new AppError(400, "本机试运行每轮最多检查 10 个来源与标的组合，请缩小订阅范围。");
  }

  function updateAgent(body) {
    const enabled = body.enabled === true;
    const scope = enabled ? prepareRules(body, sourceAvailability()) : null;
    if (enabled) validateScope(scope);
    const intervalMinutes = body.intervalMinutes ?? state.agent.intervalMinutes;
    if (!intervals.includes(intervalMinutes)) throw new AppError(400, "请从支持的采集间隔中选择。");
    const startNow = enabled && !state.agent.enabled;
    changeState((next) => {
      next.agent.enabled = enabled;
      next.agent.intervalMinutes = intervalMinutes;
      if (scope) Object.assign(next.agent, scope);
      if (scope) mail.prune(next.mail, scope.rules);
    });
    schedule(startNow);
    mail.schedule();
  }

  function syncRules(body) {
    if (!state.agent.enabled) return;
    const scope = prepareRules(body, sourceAvailability());
    if (scope.rules.length) validateScope(scope);
    const intervalMinutes = body.intervalMinutes ?? state.agent.intervalMinutes;
    if (!intervals.includes(intervalMinutes)) throw new AppError(400, "请从支持的采集间隔中选择。");
    const intervalChanged = intervalMinutes !== state.agent.intervalMinutes;
    const previousKeys = new Set(state.agent.jobs.map(({ key }) => key));
    const hasNewJob = scope.jobs.some(({ key }) => !previousKeys.has(key));
    changeState((next) => {
      Object.assign(next.agent, scope);
      mail.prune(next.mail, scope.rules);
      next.agent.intervalMinutes = intervalMinutes;
      if (!scope.rules.length) next.agent.enabled = false;
    });
    if (hasNewJob || intervalChanged || !state.agent.enabled) schedule(hasNewJob);
    if (!scope.jobs.some((job) => job.sourceId === "cme")) cmeInbox = [];
    mail.schedule();
  }

  function saveMail(body) {
    if (mail.busy()) throw new AppError(409, "正在发送邮件，请稍后保存。");
    let settings;
    try { settings = validateMailSettings(body); }
    catch (error) { throw new AppError(400, error.message); }
    const previous = state.mail;
    const password = typeof body.password === "string" ? body.password.trim() : "";
    if (password && (password.length > 512 || /[\r\n\0]/.test(password))) {
      throw new AppError(400, "SMTP 密码或邮箱授权码格式不正确。");
    }
    const sameAccount = ["host", "port", "username"].every((key) => settings[key] === previous[key]);
    if (!password && (!previous.cipher || !sameAccount)) {
      throw new AppError(400, "请填写发件账号的 SMTP 密码或邮箱授权码。");
    }
    const scope = state.agent.enabled && body.subscriptions?.rules?.length
      ? prepareRules(body.subscriptions, sourceAvailability()) : null;
    if (scope) validateScope(scope);
    let cipher = previous.cipher;
    if (password) {
      try { cipher = encrypt(password); }
      catch { throw new AppError(500, "本机无法加密保存 SMTP 凭据，请检查 Windows 账户环境。"); }
    }
    const changed = Boolean(password) || !sameAccount || settings.recipient !== previous.recipient;
    const hasNewJob = scope?.jobs.some((job) => !state.agent.jobs.some(({ key }) => key === job.key));
    changeState((next) => {
      Object.assign(next.mail, settings, { cipher });
      if (changed) Object.assign(next.mail, { lastTestAt: "", lastError: "" });
      if (settings.recipient !== previous.recipient) {
        next.mail.outbox = next.mail.outbox.filter((entry) => entry.status !== "pending");
      }
      if (scope) {
        Object.assign(next.agent, scope);
        mail.prune(next.mail, scope.rules);
      }
    });
    if (hasNewJob) schedule(true);
    mail.schedule();
  }

  async function testMail() {
    if (mail.busy()) throw new AppError(409, "正在发送邮件，请稍后测试。");
    if (!mail.status().configured) throw new AppError(400, "请先保存发件账号、授权码和收件地址。");
    const error = await mail.test();
    if (error) throw new AppError(502, error);
  }

  async function analyzeInbox(limit, manual, matchesRule) {
    const pending = state.inbox.filter((item) =>
      publicSources.has(item.event.sourceId) && matchesRule(item.event).length &&
      (["pending", "skipped"].includes(item.analysisStatus) ||
        (item.analysisStatus === "failed" && (item.analysisAttempts ?? 1) < 3))
    ).sort(byLatestPublication).slice(0, limit);
    for (const item of pending) {
      if (!manual && !state.agent.enabled) break;
      const configured = modelReady();
      if (!configured) break;
      let analysis = "";
      let analysisVerify = "";
      let analysisError = "";
      let receipt;
      try {
        const result = parseEnrichment(await callModel({
          provider: configured.provider, model: configured.model, key: modelKey(configured),
          onReceipt: (response) => { receipt = response; },
          ...enrichmentPrompt(item.event, publicSources.get(item.event.sourceId)),
        }));
        analysis = result.summary;
        analysisVerify = result.verify;
      } catch (error) {
        analysisError = text(error.message, 240) || "模型未完成该条分析。";
      }
      changeState((next) => {
        rememberReceipt(next, "summary", receipt);
        const record = next.inbox.find((entry) => entry.id === item.id);
        if (record) Object.assign(record, {
          analysis, analysisVerify, analysisError, analysisStatus: analysis ? "processed" : "failed",
          modelUsed: configured.model, analysisReturnedModel: receipt?.returnedModel || "",
          analysisAttempts: (record.analysisAttempts ?? 0) + 1,
        });
      });
      if (analysisError) break;
    }
  }

  async function searchJobs(jobs) {
    const scope = jobs.filter((job) => publicSources.has(job.sourceId));
    const configured = modelReady();
    if (!configured || !scope.length) {
      return { jobs, status: "source-only", model: "", modelJobs: new Set(), error: "" };
    }
    let receipt;
    try {
      const order = orderedJobs(await planSearch({
        provider: configured.provider, model: configured.model, key: modelKey(configured),
        onReceipt: (response) => { receipt = response; },
        ...searchPlanRequest(scope, publicSources),
      }), scope);
      return {
        jobs: [...order, ...jobs.filter((job) => !publicSources.has(job.sourceId))],
        status: "model", model: configured.model, modelJobs: new Set(order.map(({ key }) => key)), error: "", receipt,
      };
    } catch (error) {
      return {
        jobs, status: "fallback", model: configured.model, modelJobs: new Set(),
        error: text(error.message, 180) || "模型未发出有效的检索工具调用。", receipt,
      };
    }
  }

  async function scan(scope, manual = false) {
    validateScope(scope);
    if (running) throw new AppError(409, "正在执行另一轮采集。");
    running = true;
    scanMode = manual ? "manual" : "scheduled";
    notify();
    const refreshed = new Map();
    const errors = [];
    const observations = new Map();
    try {
      const plan = await searchJobs(scope.jobs);
      for (const job of plan.jobs) {
        if (closed || (!manual && !state.agent.enabled)) break;
        const health = observations.get(job.sourceId) ?? { checked: 0, succeeded: 0, records: 0, error: "" };
        observations.set(job.sourceId, health);
        health.checked += 1;
        try {
          const response = await fetchJob(job);
          const targetIds = scopedTargets(job);
          const found = targetIds ? response?.events : response;
          if (!Array.isArray(found)) throw new Error("来源未返回有效记录。");
          const rows = found.filter((event) => event.sourceId === job.sourceId && (targetIds
            ? [...(event.sectors ?? []), ...(event.targets ?? [])].some((id) => targetIds.includes(id))
            : event.securities?.some(({ symbol, market }) => symbol === job.symbol && market === job.market)));
          if (found.length && !rows.length) throw new Error("来源返回的证券代码或板块与订阅范围不符。");
          refreshed.set(job.key, { job, rows });
          health.succeeded += 1;
          health.records += rows.length;
          const warning = targetIds ? text(response.warning, 180) : "";
          if (warning) {
            health.error = warning;
            errors.push(job.code + "：" + warning);
          }
        } catch (error) {
          health.error = text(error.message, 180) || "来源请求失败。";
          errors.push(job.code + "：" + health.error);
        }
      }
      if (closed) return;
      const currentScope = manual ? scope : state.agent;
      const currentJobs = new Set(currentScope.jobs.map((job) => job.key));
      const requestedTargets = new Set(currentScope.rules.flatMap(({ targets }) => targets));
      const registry = securities.createRegistry(data, currentScope.customTargets);
      const seen = new Set(state.inbox.map(({ id }) => id));
      const reconfirmed = new Set();
      const candidates = new Map();
      const notices = new Map();
      const available = sourceAvailability();
      const enabledSources = data.sources.map((source) => Object.hasOwn(available, source.id)
        ? { ...source, selectable: available[source.id] } : source);
      const matchesRule = (event) => currentScope.rules.filter((rule) =>
        core.matchingEvents({ ...data, sources: enabledSources, events: [event], securityRegistry: registry }, rule).length
      );
      const interrupted = !manual && !state.agent.enabled;
      const addedAt = new Date().toISOString();
      let newCme = 0;
      if (observations.has("cme")) {
        const current = [...refreshed.values()].find(({ job }) => job.sourceId === "cme" && currentJobs.has(job.key));
        const previous = new Map((Date.now() < cmeExpires ? cmeInbox : []).map((record) => [record.id, record]));
        // CME permits personal RSS readership. Keep these rows in memory while the feed is current.
        cmeInbox = interrupted ? [] : (current?.rows ?? []).flatMap((event) => {
          const hits = matchesRule(event).map((rule) => rule.name);
          if (!hits.length) return [];
          if (!previous.has(event.id)) newCme++;
          const observed = previous.get(event.id)?.addedAt ?? addedAt;
          return [{ id: event.id, event: { ...event, sourceTimestamp: event.timestamp, timestamp: observed }, hits, addedAt: observed,
            publishedAt: event.displayTime, analysisStatus: "local-only" }];
        });
        cmeExpires = Date.now() + (state.agent.intervalMinutes + 2) * 60_000;
      }
      let firstBaseline = false;
      for (const [key, { job, rows }] of refreshed) {
        if (!currentJobs.has(key) || job.sourceId === "cme") continue;
        const baseline = state.agent.cursors[key];
        if (!baseline) firstBaseline = true;
        if (interrupted) continue;
        const searchModel = plan.modelJobs.has(key) ? plan.model : "";
        let firstHits = 0;
        for (const event of rows) {
          if (!manual && !baseline && firstHits >= 3) break;
          const matching = matchesRule(event);
          if (!matching.length) continue;
          if (seen.has(event.id)) {
            if (searchModel) reconfirmed.add(event.id);
            continue;
          }
          if (!manual && baseline?.includes(event.id)) continue;
          if (!manual && baseline && publicSources.has(event.sourceId)) {
            const recipients = [...(notices.get(event.id) ?? []), ...matching.filter((rule) => rule.id && rule.channels?.includes("email"))];
            if (recipients.length) notices.set(event.id, recipients);
          }
          firstHits += 1;
          const hits = matching.map((rule) => rule.name);
          const prior = candidates.get(event.id);
          if (prior) {
            prior.hits = [...new Set([...prior.hits, ...hits])];
            prior.securities = [...prior.securities, ...event.securities];
          } else {
            candidates.set(event.id, { ...event, hits, searchModel });
          }
        }
      }
      const rows = [...candidates.values()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
      const latest = [...refreshed.values()].filter(({ job }) => job.sourceId !== "cme")
        .flatMap(({ rows }) => rows.map((event) => event.timestamp))
        .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
      changeState((next) => {
        rememberReceipt(next, "search", plan.receipt);
        for (const [key, { job, rows: events }] of refreshed) {
          if (!currentJobs.has(key) || job.sourceId === "cme") continue;
          if (!manual && !interrupted) {
            next.agent.cursors[key] = [...new Set([
              ...events.map((event) => event.id),
              ...(next.agent.cursors[key] ?? []),
            ])].slice(0, 240);
          }
        }
        const searchReturnedModel = plan.receipt?.returnedModel || "";
        for (const record of next.inbox) {
          if (reconfirmed.has(record.id)) {
            record.searchModel = plan.model;
            record.searchReturnedModel = searchReturnedModel;
          }
        }
        for (const { hits, searchModel, ...event } of [...rows].reverse()) {
          next.inbox.push({
            id: event.id, event, hits, searchModel, searchReturnedModel: searchModel ? searchReturnedModel : "",
            addedAt, publishedAt: event.displayTime, analysis: "", analysisError: "",
            analysisStatus: localSourceNames.has(event.sourceId) ? "local-only" : modelReady() ? "pending" : "skipped",
          });
          if (notices.has(event.id)) mail.enqueue(next.mail, event, notices.get(event.id), Date.parse(addedAt));
        }
        next.inbox = next.inbox.slice(-inboxLimit);
        for (const [sourceId, observation] of observations) {
          next.agent.sourceHealth[sourceId] = {
            ...observation, lastAttempt: addedAt,
            lastSuccess: observation.succeeded ? addedAt : next.agent.sourceHealth[sourceId]?.lastSuccess ?? "",
          };
        }
        next.agent.lastScan = addedAt;
        next.agent.lastSearch = {
          status: plan.status, model: plan.model, at: addedAt, jobs: plan.modelJobs.size,
          returnedModel: plan.receipt?.returnedModel || "",
          successfulJobs: [...refreshed.keys()].filter((key) => plan.modelJobs.has(key)).length, error: plan.error,
        };
        next.agent.scannedSymbols = [...new Set([...refreshed.values()].flatMap(({ job }) =>
          scopedTargets(job) ? scopedTargets(job).filter((id) => requestedTargets.has(id)).map((id) => registry.get(id).label) : [job.code]
        ))];
        next.agent.latestPublication = latest ?? "";
        next.agent.lastError = errors.join(" · ").slice(0, 700);
        next.agent.lastResult = "成功读取 " + refreshed.size + " 个来源与标的组合，新增 " + (rows.length + newCme) + " 条命中。";
        if (!manual && firstBaseline && !interrupted) next.agent.lastResult += " 首轮每个来源与标的组合最多收录三条，后续跟踪新增。";
        if (manual && !rows.length && !newCme && refreshed.size) next.agent.lastResult += " 暂无符合条件且未收录的资讯。";
        if (!manual) Object.assign(next.agent, {
          lastAutomaticScan: addedAt, lastAutomaticError: next.agent.lastError, lastAutomaticResult: next.agent.lastResult,
        });
      });
      mail.schedule();
      if (!interrupted) await analyzeInbox(3, manual, matchesRule);
    } finally {
      running = false;
      scanMode = "";
      notify();
    }
  }

  function schedule(startNow = false, lastStarted = Date.now()) {
    clearTimeout(timer);
    timer = undefined;
    nextScan = "";
    if (closed || !state.agent.enabled) { notify(); return; }
    const wait = startNow ? 1000 : Math.max(1000, lastStarted + state.agent.intervalMinutes * 60_000 - Date.now());
    nextScan = new Date(Date.now() + wait).toISOString();
    timer = setTimeout(async () => {
      const owned = timer;
      const started = Date.now();
      if (running) {
        schedule(true);
        return;
      }
      try { await scan(state.agent); }
      catch {
        changeState((next) => {
          next.agent.lastError = "定时采集未完成。";
          next.agent.lastAutomaticError = next.agent.lastError;
          next.agent.lastAutomaticScan = new Date().toISOString();
          next.agent.lastAutomaticResult = "";
        });
      } finally { if (timer === owned) schedule(false, started); }
    }, wait);
    timer.unref();
    notify();
  }

  function close() {
    closed = true;
    clearTimeout(timer);
    mail.close();
    listeners.clear();
  }

  if (state.agent.enabled) schedule(true);
  mail.resume();
  return {
    status, saveModel, testModel, activateModel, inspectChoice, saveChoice, probeChoice, updateAgent, syncRules, close,
    saveMail, testMail, saveSourceAccess, probeSourceAccess,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    scanNow: (body) => scan(prepareRules(body, sourceAvailability(), body.allowPaused === true && body.rules?.length === 1), true),
  };
}

module.exports = { createRuntime, AppError };
