(() => {
  "use strict";

  const searchCopy = {
    stock: ["股票代码或名称", "输入证券代码或公司名称"],
    other: ["期货或现货名称、代码", "输入名称或代码"],
    sector: ["板块名称", "输入板块名称"],
  };

  function createMonitorTargetPicker(data, initialCustomTargets) {
    const securities = window.monitorSecurities;
    const get = (id) => document.getElementById(id);
    const tabs = [...document.querySelectorAll("[data-target-kind]")];
    const search = get("target-search");
    const marketFilter = get("target-market");
    const manual = get("manual-stock");
    const customMarket = get("custom-market");
    const customSymbol = get("custom-symbol");
    const customName = get("custom-name");
    const selection = new Set();
    let customTargets = [...initialCustomTargets];
    let registry = securities.createRegistry(data, customTargets);
    let kind = "stock";
    let displayed = [];

    const marketNames = new Map(securities.markets.map(({ id, label }) => [id, label]));
    for (const [id, name] of marketNames) {
      marketFilter.add(new Option(name, id));
      customMarket.add(new Option(name, id));
    }

    function renderSelection() {
      const selectedTargets = [...selection].map((id) => ({ id, target: registry.get(id) }));
      const list = get("selected-targets");
      const sector = selectedTargets.some(({ target }) => target?.kind === "sector");
      get("sector-mode-control").hidden = !sector;
      get("target-count").textContent = selectedTargets.length ? "(" + selectedTargets.length + ")" : "";
      list.replaceChildren();
      if (!selectedTargets.length) {
        const empty = document.createElement("li");
        empty.className = "empty-copy";
        empty.textContent = "搜索并添加至少一个标的。";
        list.append(empty);
        return;
      }

      for (const { id, target } of selectedTargets) {
        const entry = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = target ? target.label + " · " + target.code : id;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.setAttribute("aria-label", "移除 " + label.textContent);
        remove.textContent = "×";
        remove.addEventListener("click", () => {
          selection.delete(id);
          render();
          search.focus();
        });
        entry.append(label, remove);
        list.append(entry);
      }
    }

    function addTarget(target) {
      selection.add(target.id);
      render();
      search.focus();
    }

    function renderResults() {
      const term = search.value.trim();
      const { items, total } = registry.search(term, kind, kind === "stock" ? marketFilter.value : "", term ? 10 : 0);
      displayed = items;
      const output = get("target-results");
      const status = get("target-search-status");
      output.replaceChildren();

      if (!term) {
        status.textContent = kind === "stock"
          ? "输入名称或代码查找。当前市场范围内有 " + total.toLocaleString("zh-CN") + " 只股票。"
          : "输入名称" + (kind === "other" ? "或代码" : "") + "查找。";
        return;
      }

      if (!total) {
        status.textContent = kind === "stock"
          ? "本地名录没有匹配项。可换个名称，或按交易所和代码手动添加。"
          : "当前名录没有匹配项。";
        return;
      }

      status.textContent = total > items.length
        ? "找到 " + total + " 项，显示前 " + items.length + " 项。可输入更多字符缩小范围。"
        : "找到 " + total + " 项。";

      for (const target of items) {
        const result = document.createElement("button");
        result.type = "button";
        result.className = "target-choice";
        const selected = selection.has(target.id);
        result.disabled = selected;
        const text = document.createElement("span");
        const title = document.createElement("strong");
        const meta = document.createElement("small");
        const action = document.createElement("span");
        title.textContent = target.label;
        const market = marketNames.get(target.market);
        meta.textContent = [target.code, market, target.custom ? "手动录入" : ""].filter(Boolean).join(" · ");
        action.className = "target-choice-action";
        action.textContent = selected ? "已选" : "添加";
        text.append(title, meta);
        result.append(text, action);
        result.addEventListener("click", () => addTarget(target));
        output.append(result);
      }
    }

    function render() {
      renderResults();
      renderSelection();
    }

    function changeKind(value) {
      kind = value;
      const [label, placeholder] = searchCopy[kind];
      document.querySelector('label[for="target-search"]').textContent = label;
      search.placeholder = placeholder;
      search.value = "";
      get("target-market-control").hidden = kind !== "stock";
      manual.hidden = kind !== "stock";
      for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.targetKind === kind));
      render();
    }

    function registerCustomStock() {
      const status = get("custom-stock-status");
      const { target, error, existing } = registry.createStock({
        market: customMarket.value, symbol: customSymbol.value, name: customName.value,
      });
      status.classList.toggle("error", Boolean(error));
      if (error) {
        status.textContent = error;
        return;
      }
      if (!existing) {
        customTargets.push(target);
        registry = securities.createRegistry(data, customTargets);
      }
      addTarget(target);
      status.textContent = target.code + " 已选中";
      customSymbol.value = "";
      customName.value = "";
      status.focus();
    }

    function handleLookupEnter(event) {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      if (search.value.trim() && displayed.length === 1 && !selection.has(displayed[0].id)) {
        addTarget(displayed[0]);
      } else if (search.value.trim()) {
        const first = get("target-results").querySelector("button:not(:disabled)");
        first?.focus();
      }
    }

    for (const tab of tabs) tab.addEventListener("click", () => changeKind(tab.dataset.targetKind));
    search.addEventListener("input", renderResults);
    search.addEventListener("keydown", handleLookupEnter);
    marketFilter.addEventListener("change", renderResults);
    get("add-custom-stock").addEventListener("click", registerCustomStock);
    for (const field of [customSymbol, customName]) {
      field.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        registerCustomStock();
      });
    }

    return {
      get: (id) => registry.get(id),
      registry: () => registry,
      selectedIds: () => [...selection],
      customTargets: () => [...customTargets],
      replaceCustomTargets(values) {
        customTargets = [...values];
        registry = securities.createRegistry(data, customTargets);
        render();
      },
      setSelection(ids) {
        selection.clear();
        for (const id of ids) selection.add(registry.get(id)?.id ?? id);
        marketFilter.value = "";
        manual.open = false;
        get("custom-stock-status").textContent = "";
        changeKind("stock");
      },
    };
  }

  window.createMonitorTargetPicker = createMonitorTargetPicker;
})();
