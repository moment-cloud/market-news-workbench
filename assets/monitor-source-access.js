(() => {
  "use strict";

  const get = (id) => document.getElementById(id);
  const panel = get("choice-access");
  const form = get("choice-key-form");
  const localService = window.location.origin === "http://127.0.0.1:8742";

  window.renderMonitorChoiceAccess = () => {};
  if (!localService) {
    if (panel) panel.hidden = true;
    form?.remove();
    return;
  }

  const statusLine = get("choice-access-status");
  const sdkCheck = get("choice-check-sdk");
  const newsCheck = get("choice-check-news");
  const testCode = get("choice-test-code");
  const feedbackLine = get("choice-access-feedback");
  const keyInput = form?.elements.namedItem("key");
  const allowLocalInput = form?.elements.namedItem("allowLocalUse");
  if (![panel, form, statusLine, sdkCheck, newsCheck, testCode, feedbackLine, keyInput, allowLocalInput].every(Boolean)) return;
  panel.hidden = false;
  keyInput.value = "";
  if (!testCode.value) testCode.value = "600162.SH";

  const states = {
    unchecked: ["等待检查", "尚未检查本机的 Choice SDK。"],
    "sdk-ready": ["已检测到 SDK", "已检测到 Choice SDK。可继续配置凭据并确认本机使用授权。"],
    "sdk-missing": ["未找到 SDK", "当前环境未检测到所需的 Choice SDK。请按官方说明安装，再重试。"],
    "awaiting-key": ["待填写凭据", "请填写 Choice 接口凭据。大模型的 API Key 不能用于 Choice。"],
    "awaiting-scope": ["待确认使用授权", "请确认你的 Choice 权限允许在本机使用所选资讯。"],
    "awaiting-test": ["待测试资讯接口", "可以用一个证券代码验证此账户能否读取个股资讯。"],
    verified: ["资讯接口已验证", "Choice 个股资讯接口已通过本机验证。"],
    "login-failed": ["登录失败", "Choice 登录失败。请核对接口凭据和账户权限。"],
    "news-unavailable": ["资讯接口未通过", "当前未能读取 Choice 个股资讯。请核对资讯权限、调用限制和接口状态。"],
    empty: ["测试未返回资讯", "本次测试没有返回资讯，尚未验证此账户的资讯覆盖。可换一个证券代码再试。"],
    "format-error": ["格式未通过", "测试代码或接口返回的数据格式无法识别。请核对代码后重试。"],
  };
  const timeFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short",
  });
  let status = null;
  let busy = false;
  let editedScope = false;

  function feedback(text, error = false) {
    feedbackLine.textContent = text;
    feedbackLine.classList.toggle("error", error);
  }

  function isStatus(value) {
    return value && Object.hasOwn(states, value.state) &&
      ["sdkReady", "hasKey", "allowLocalUse", "available"].every((key) => typeof value[key] === "boolean");
  }

  function setControls() {
    const locked = busy || !status;
    for (const input of form.elements) input.disabled = locked;
    sdkCheck.disabled = locked;
    newsCheck.disabled = locked || !status.sdkReady || !status.hasKey || !status.allowLocalUse;
    testCode.disabled = newsCheck.disabled;
    keyInput.required = Boolean(status && !status.hasKey);
    panel.setAttribute("aria-busy", String(busy));
  }

  function displayTime(value) {
    if (typeof value !== "string" || !value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : timeFormat.format(date) + " 北京时间";
  }

  function renderStatus(next) {
    status = next;
    const [label, message] = states[next.state];
    const details = [message];
    const verifiedAt = displayTime(next.verifiedAt);
    if (verifiedAt) details.push("最近通过验证 · " + verifiedAt);
    if (typeof next.lastCode === "string" && /^[A-Z0-9.:-]{1,24}$/.test(next.lastCode)) {
      details.push("最近测试 · " + next.lastCode + (Number.isInteger(next.count) && next.count >= 0 ? " · " + next.count + " 条" : ""));
    }
    const code = String(next.errorCode ?? "");
    if (code && /^[-A-Z0-9_]{1,32}$/i.test(code)) details.push("接口状态码 · " + code);
    statusLine.textContent = details.join(" ");

    if (!editedScope) allowLocalInput.checked = next.allowLocalUse;
    const option = document.querySelector('#source-options input[value="choice"]');
    if (option) {
      // Changing availability must not undo a checked choice during an open edit.
      option.disabled = !next.available;
      const optionLabel = option.closest("label");
      optionLabel?.classList.toggle("unavailable", !next.available);
      const hint = optionLabel?.querySelector("small");
      if (hint) hint.textContent = next.available ? "本机资讯接口已验证" : label;
    }
    for (const chip of document.querySelectorAll('[data-source-id="choice"] .state-chip')) {
      chip.textContent = label;
      chip.classList.toggle("enabled", next.available);
      const detail = chip.closest("article")?.querySelector(".source-kind");
      if (detail) detail.textContent = next.available ? "付费信息 · 本机定时查询可用" : "付费信息 · 尚未接通";
    }
    setControls();
  }

  function safeError(value, submittedKey) {
    if (typeof value !== "string") return "";
    const redacted = submittedKey ? value.split(submittedKey).join("[凭据已隐藏]") : value;
    return redacted.trim().slice(0, 400);
  }

  async function request(path, payload, submittedKey = "") {
    let response;
    try {
      response = await fetch(path, {
        method: payload === undefined ? "GET" : "POST",
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      });
    } catch {
      throw new Error("无法连接本机工作台服务。");
    }
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(safeError(body?.error, submittedKey) || "本机工作台返回错误（" + response.status + "）。");
    }
    const choice = body?.commercial?.choice;
    if (body?.version !== 1 || body.source !== "sse" || !isStatus(choice)) {
      throw new Error("本机服务没有返回 Choice 接入状态。请确认运行的是当前版本。");
    }
    return choice;
  }

  async function refresh() {
    try {
      const next = await request("/api/runtime");
      if (!status && !busy) {
        renderStatus(next);
        feedback("");
      }
    } catch (error) {
      if (!status) feedback(error.message, true);
    }
  }

  async function perform(operation, payload, waiting, success, submittedKey = "") {
    if (!status || busy) return;
    busy = true;
    setControls();
    feedback(waiting);
    try {
      const next = await request("/api/sources/choice/" + operation, payload, submittedKey);
      if (operation === "settings") editedScope = false;
      renderStatus(next);
      feedback(success);
    } catch (error) {
      feedback(error.message, true);
    } finally {
      busy = false;
      setControls();
    }
  }

  window.renderMonitorChoiceAccess = (next) => {
    if (!busy && isStatus(next)) renderStatus(next);
  };

  allowLocalInput.addEventListener("change", () => { editedScope = true; });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!status || busy) return;
    const key = keyInput.value.trim();
    keyInput.value = "";
    const allowLocalUse = allowLocalInput.checked;
    perform("settings", { key, allowLocalUse }, "正在保存本机 Choice 设置…", "已保存本机 Choice 设置。", key);
  });
  sdkCheck.addEventListener("click", () => {
    perform("inspect", {}, "正在检查本机 Choice SDK…", "已完成本机 SDK 检查。");
  });
  newsCheck.addEventListener("click", () => {
    if (!status?.sdkReady || !status.hasKey || !status.allowLocalUse) return;
    const code = testCode.value.normalize("NFKC").trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9.:-]{0,23}$/.test(code)) {
      feedback("请输入需要测试的证券代码，例如 600162.SH。", true);
      testCode.focus();
      return;
    }
    perform("probe", { code }, "正在验证 Choice 个股资讯接口…", "本次资讯接口测试已结束。");
  });
  testCode.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    if (!newsCheck.disabled) newsCheck.click();
  });

  setControls();
  feedback("正在读取本机 Choice 接入状态…");
  refresh();
})();
