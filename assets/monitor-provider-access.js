(() => {
  "use strict";

  const panels = [...document.querySelectorAll("[data-provider-access]")];
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(window.location.origin)) {
    for (const panel of panels) panel.querySelector("form")?.remove();
    return;
  }

  const labels = {
    "needs-contact": "待填写联系邮箱",
    "needs-token": "待填写 Token",
    "needs-api-key": "待填写 API Key",
    "needs-authorization": "待确认使用授权",
    unverified: "待联通测试",
    failed: "验证未通过",
    available: "可订阅",
  };
  const dateFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short",
  });

  function safeError(message, privateInput = "") {
    if (typeof message !== "string") return "";
    return (privateInput ? message.split(privateInput).join("[已隐藏]") : message).trim().slice(0, 400);
  }

  async function request(path, body, privateInput = "") {
    let response;
    try {
      response = await fetch(path, {
        method: body ? "POST" : "GET",
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: body ? { Accept: "application/json", "Content-Type": "application/json" } : { Accept: "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new Error("无法连接本机工作台服务。");
    }
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(safeError(result?.error, privateInput) || "来源请求失败（HTTP " + response.status + "）。");
    if (result?.version !== 1 || result.source !== "sse" || !result.sourceAccess) {
      throw new Error("本机服务没有返回来源状态。请确认运行的是当前版本。");
    }
    return result;
  }

  function bind(panel) {
    const sourceId = panel.dataset.providerAccess;
    const sec = sourceId === "sec";
    const form = panel.querySelector("form");
    const credential = form.elements.namedItem(sec ? "contact" : "token");
    const permission = form.elements.namedItem(sec ? "allowContact" : "allowLocalUse");
    const probe = panel.querySelector("[data-access-probe]");
    const statusLine = panel.querySelector("[data-access-status]");
    const feedbackLine = panel.querySelector("[data-access-feedback]");
    let status;
    let browserReady = false;
    let busy = false;
    let editedPermission = false;

    function feedback(message, error = false) {
      feedbackLine.textContent = message;
      feedbackLine.classList.toggle("error", error);
    }

    function setControls() {
      const locked = busy || !status || !browserReady;
      for (const input of form.elements) input.disabled = locked;
      probe.disabled = locked || !status?.hasCredential || !status.authorized;
      credential.required = sec || !status?.hasCredential;
      panel.setAttribute("aria-busy", String(busy));
    }

    function render(next, keyStorage, privateInput = "") {
      if (!next || !Object.hasOwn(labels, next.state) ||
          !["available", "hasCredential", "authorized"].every((key) => typeof next[key] === "boolean")) return;
      status = next;
      browserReady = sec || keyStorage === true;
      const available = browserReady && next.state === "available" && next.available && next.hasCredential && next.authorized;
      const label = browserReady ? labels[next.state] : "需要 Windows 本机";
      const details = [label];
      if (available && next.verifiedAt) {
        const date = new Date(next.verifiedAt);
        if (Number.isFinite(date.getTime())) details.push("最近验证 " + dateFormat.format(date) + " 北京时间");
      }
      if (available && Number.isSafeInteger(next.count)) details.push("读取 " + next.count + " 条记录");
      if (next.state === "failed") details.push(safeError(next.error, privateInput));
      statusLine.textContent = details.filter(Boolean).join(" · ");
      credential.placeholder = next.hasCredential ? "已保存，填写可更换" : "";
      if (!sec && !editedPermission) permission.checked = next.authorized;

      const option = document.querySelector('#source-options input[value="' + sourceId + '"]');
      if (option) {
        option.disabled = !available;
        const optionLabel = option.closest("label");
        optionLabel?.classList.toggle("unavailable", !available);
        const hint = optionLabel?.querySelector("small");
        if (hint) hint.textContent = label;
      }
      const chip = document.querySelector('[data-source-id="' + sourceId + '"] .state-chip');
      if (chip) {
        chip.textContent = label;
        chip.classList.toggle("enabled", available);
      }
      panel.hidden = false;
      setControls();
    }

    async function perform(operation, body, privateInput = "") {
      if (!status || busy || !browserReady) return;
      busy = true;
      setControls();
      feedback(operation === "settings" ? "正在保存来源设置…" : "正在查询来源测试记录…");
      try {
        const result = await request("/api/sources/access/" + operation, { sourceId, ...body }, privateInput);
        if (operation === "settings") editedPermission = false;
        render(result.sourceAccess[sourceId], result.browserKeyStorage, privateInput);
        feedback(operation === "settings" ? "设置已保存。" : "联通测试已完成。");
      } catch (error) {
        feedback(error.message, true);
        const result = await request("/api/runtime").catch(() => null);
        if (result) render(result.sourceAccess[sourceId], result.browserKeyStorage, privateInput);
      } finally {
        busy = false;
        setControls();
      }
    }

    credential.value = "";
    permission.addEventListener("change", () => { editedPermission = true; });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (busy || !status || !browserReady) return;
      const value = credential.value.trim();
      const consent = permission.checked;
      credential.value = "";
      if (sec) permission.checked = false;
      perform("settings", sec ? { contact: value, allowContact: consent } : { token: value, allowLocalUse: consent }, value);
    });
    probe.addEventListener("click", () => {
      if (status?.hasCredential && status.authorized) perform("probe", {});
    });
    setControls();

    return (access, keyStorage) => {
      if (!busy) render(access?.[sourceId], keyStorage);
    };
  }

  const renderPanels = panels.map(bind);
  window.renderMonitorProviderAccess = (access, keyStorage) => {
    for (const render of renderPanels) render(access, keyStorage);
  };
})();
