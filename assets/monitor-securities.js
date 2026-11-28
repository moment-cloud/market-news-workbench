(() => {
  "use strict";

  const markets = [
    { id: "SH", label: "上交所" },
    { id: "SZ", label: "深交所" },
    { id: "BJ", label: "北交所" },
    { id: "HK", label: "港交所" },
    { id: "NASDAQ", label: "纳斯达克" },
    { id: "NYSE", label: "纽约证券交易所" },
    { id: "NYSEAMERICAN", label: "NYSE American" },
  ];
  const mainlandMarkets = ["SH", "SZ", "BJ"];
  const usMarkets = ["NASDAQ", "NYSE", "NYSEAMERICAN"];
  const marketAliases = new Map([
    ["SH", "SH"], ["SSE", "SH"], ["XSHG", "SH"],
    ["SZ", "SZ"], ["SZSE", "SZ"], ["XSHE", "SZ"],
    ["BJ", "BJ"], ["BSE", "BJ"], ["XBEI", "BJ"],
    ["HK", "HK"], ["HKEX", "HK"], ["SEHK", "HK"], ["XHKG", "HK"],
    ["NASDAQ", "NASDAQ"], ["NASD", "NASDAQ"], ["XNAS", "NASDAQ"],
    ["NYSE", "NYSE"], ["XNYS", "NYSE"],
    ["NYSEAMERICAN", "NYSEAMERICAN"], ["AMEX", "NYSEAMERICAN"], ["XASE", "NYSEAMERICAN"],
  ]);
  const legacyStocks = new Map([
    ["NASDAQ:NVDA", { id: "nvda", aliases: ["NVIDIA", "NVIDIA Corporation", "英偉達"], cik: "1045810" }],
    ["SZ:300750", { id: "catl", aliases: ["宁德时代", "寧德時代", "CATL"] }],
    ["HK:03750", { id: "catl-hk", aliases: ["宁德时代", "寧德時代", "CATL"] }],
  ]);
  const legacyCodes = new Map([...legacyStocks].map(([code, stock]) => [stock.id, code]));
  const listedCiks = new Map([["NASDAQ:NVDA", "1045810"]]);
  const hkexListingIds = new Map([["00700", "7609"], ["01211", "2696"]]);

  function text(value) {
    return (typeof value === "string" || typeof value === "number") ? String(value).normalize("NFKC").trim() : "";
  }

  function searchText(value) {
    return text(value).toUpperCase().replace(/\s+/g, "");
  }

  function marketId(value) {
    return marketAliases.get(searchText(value)) ?? "";
  }

  function parseTicker(value) {
    const compact = searchText(value);
    const prefix = compact.match(/^([A-Z]+)[:./-](.+)$/) ?? compact.match(/^([A-Z]+)([0-9]{1,6})$/);
    const prefixMarket = marketId(prefix?.[1]);
    if (prefixMarket) return { market: prefixMarket, symbol: prefix[2] };

    const suffix = compact.match(/^(.+)[.:/-]([A-Z]+)$/) ?? compact.match(/^([0-9]{1,6})([A-Z]+)$/);
    const suffixMarket = marketId(suffix?.[2]);
    if (suffixMarket) return { market: suffixMarket, symbol: suffix[1] };
    if (suffix?.[2] === "US") return { market: "US", symbol: suffix[1] };

    const spaced = text(value).toUpperCase().match(/^([A-Z]+(?:\s+AMERICAN)?)\s+([A-Z0-9.-]+)$/);
    const spacedMarket = marketId(spaced?.[1]);
    if (spacedMarket) return { market: spacedMarket, symbol: spaced[2] };
    return { market: "", symbol: compact };
  }

  function marketSymbol(market, ticker) {
    const eligibleMarket = !ticker.market || ticker.market === market ||
      (ticker.market === "US" && usMarkets.includes(market));
    if (!market || !eligibleMarket) return "";

    const { symbol } = ticker;
    if (mainlandMarkets.includes(market)) return /^\d{6}$/.test(symbol) ? symbol : "";
    if (market === "HK") return /^\d{1,5}$/.test(symbol) && Number(symbol) > 0 ? symbol.padStart(5, "0") : "";
    if (usMarkets.includes(market)) {
      return /^[A-Z][A-Z0-9]{0,9}(?:[.-][A-Z0-9]{1,4})?$/.test(symbol) ? symbol.replace(".", "-") : "";
    }
    return "";
  }

  function normalizeSymbol(market, value) {
    return marketSymbol(marketId(market), parseTicker(value));
  }

  function stockId(market, value) {
    const normalizedMarket = marketId(market);
    const symbol = normalizeSymbol(normalizedMarket, value);
    if (!symbol) return "";
    const key = normalizedMarket + ":" + symbol;
    return legacyStocks.get(key)?.id ?? "stock:" + key;
  }

  function aliases(values) {
    return Array.isArray(values) ? values.map(text).filter(Boolean) : [];
  }

  function makeStock(market, symbol, name, extra = {}) {
    const key = market + ":" + symbol;
    const legacy = legacyStocks.get(key);
    const code = usMarkets.includes(market) ? key : symbol + "." + market;
    return {
      id: legacy?.id ?? "stock:" + key,
      label: text(name) || code,
      code,
      kind: "instrument",
      assetType: "stock",
      market,
      symbol,
      aliases: [...new Set([...aliases(legacy?.aliases), ...aliases(extra.aliases)])],
      ...(extra.cik ? { cik: extra.cik } : {}),
      ...(extra.memberOf?.length ? { memberOf: extra.memberOf } : {}),
      ...(extra.custom ? { custom: true } : {}),
    };
  }

  function registerCik(market, symbol, value) {
    const cik = text(value).replace(/^0+/, "");
    if (!usMarkets.includes(market) || !/^\d{1,10}$/.test(cik)) return "";
    listedCiks.set(market + ":" + symbol, cik);
    return cik;
  }

  function createRegistry(data, customTargets = []) {
    const entries = new Map();
    for (const target of data.targets) {
      const legacyCode = legacyCodes.get(target.id);
      if (!legacyCode) {
        entries.set(target.id, target);
        continue;
      }
      const [market, symbol] = legacyCode.split(":");
      const legacy = legacyStocks.get(legacyCode);
      entries.set(target.id, {
        ...target,
        ...makeStock(market, symbol, target.label, { ...target, cik: legacy.cik }),
      });
    }

    const catalogs = [window.monitorSecurityRows ?? [], window.monitorShRows ?? [], window.monitorSzRows ?? []];
    for (const catalog of catalogs) {
      for (const [rawMarket, rawSymbol, name, rowAliases, rawCik] of catalog) {
        const market = marketId(rawMarket);
        const symbol = normalizeSymbol(market, rawSymbol);
        if (!symbol || !text(name)) continue;
        const id = stockId(market, symbol);
        const current = entries.get(id);
        const rowCik = rawCik ?? (Array.isArray(rowAliases) ? "" : rowAliases);
        const cik = current?.cik || registerCik(market, symbol, rowCik);
        const target = makeStock(market, symbol, current?.label ?? name, {
          ...current,
          aliases: [...aliases(current?.aliases), ...aliases(rowAliases), ...(current ? [name] : [])],
          cik,
        });
        entries.set(id, target);
      }
    }

    for (const custom of customTargets) {
      const market = marketId(custom?.market);
      const symbol = normalizeSymbol(market, custom?.symbol);
      const id = stockId(market, symbol);
      if (!id || entries.has(id)) continue;
      entries.set(id, makeStock(market, symbol, custom.label, { custom: true }));
    }

    const indexed = [...entries.values()].map((target) => ({
      target,
      names: [target.label, target.code, ...(target.aliases ?? [])].map(searchText).filter(Boolean),
    }));

    function get(id) {
      return entries.get(id) ?? entries.get(legacyStocks.get(text(id).replace(/^stock:/, ""))?.id);
    }

    function search(query, kind = "instrument", market = "", limit = 12) {
      const term = searchText(query);
      const parsed = parseTicker(query);
      const selectedMarket = marketId(market);
      const symbols = new Map(markets.map(({ id }) => [id, marketSymbol(id, parsed)]));
      const results = [];

      for (const { target, names } of indexed) {
        const isStock = target.assetType === "stock";
        if (kind === "stock" && !isStock) continue;
        if (kind === "other" && (isStock || target.kind !== "instrument")) continue;
        if ((kind === "instrument" || kind === "sector") && target.kind !== kind) continue;
        if (selectedMarket && target.market !== selectedMarket) continue;

        let rank = 0;
        const exactCode = target.symbol && target.symbol === symbols.get(target.market);
        if (parsed.market && !exactCode) continue;
        if (term) {
          if (exactCode) rank = 4;
          else if (names.includes(term)) rank = 3;
          else if (names.some((name) => name.startsWith(term)) || target.symbol?.startsWith(term)) rank = 2;
          else if (names.some((name) => name.includes(term))) rank = 1;
          else continue;
        }
        results.push({ target, rank });
      }

      const exactMatches = results.filter(({ rank }) => rank === 4);
      const matches = exactMatches.length ? exactMatches : results.sort((left, right) => right.rank - left.rank);
      const pageSize = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 12;
      return { items: matches.slice(0, pageSize).map(({ target }) => target), total: matches.length };
    }

    function createStock({ market, symbol, name }) {
      const normalizedMarket = marketId(market);
      if (!normalizedMarket) return { target: null, error: "请选择股票所在市场" };
      const normalizedSymbol = normalizeSymbol(normalizedMarket, symbol);
      if (!normalizedSymbol) return { target: null, error: "请输入符合所选市场的股票代码" };
      const id = stockId(normalizedMarket, normalizedSymbol);
      const existing = get(id);
      if (existing) return { target: existing, error: "", existing: true };
      return { target: makeStock(normalizedMarket, normalizedSymbol, name, { custom: true }), error: "" };
    }

    return { get, search, createStock, list: () => [...entries.values()] };
  }

  function officialLookup(target) {
    if (target?.assetType !== "stock") return null;
    const market = marketId(target.market);
    const symbol = normalizeSymbol(market, target.symbol);
    if (!symbol) return null;
    if (market === "SH") {
      return {
        label: "上交所公司公告",
        url: "https://www.sse.com.cn/assortment/stock/list/info/announcement/index.shtml?productId=" + symbol,
      };
    }
    if (market === "SZ" && symbol === "300750") {
      return {
        label: "巨潮资讯公司公告",
        url: "https://www.cninfo.com.cn/new/disclosure/stock?orgId=GD165627&stockCode=300750#latestAnnouncement",
      };
    }
    const listingId = market === "HK" ? hkexListingIds.get(symbol) : "";
    if (listingId) {
      return {
        label: "披露易公司公告",
        url: "https://www1.hkexnews.hk/search/titlesearch.xhtml?category=0&market=SEHK&stockId=" + listingId,
      };
    }
    const cik = listedCiks.get(market + ":" + symbol);
    if (cik) return { label: "SEC EDGAR 公司申报", url: "https://www.sec.gov/edgar/browse/?CIK=" + cik };
    return null;
  }

  window.monitorSecurities = { markets, normalizeSymbol, stockId, createRegistry, officialLookup };
})();
