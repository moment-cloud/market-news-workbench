"use strict";

(() => {
  const storageKey = "finance-source-review.monitor.v1";
  const channels = ["site", "email"];

  function strings(values) {
    if (!Array.isArray(values)) return [];
    return [...new Set(values.filter((value) => typeof value === "string" && value.length > 0))];
  }

  function channelList(values) {
    const selected = strings(values);
    return channels.filter((channel) => selected.includes(channel));
  }

  function records(values, key) {
    if (!Array.isArray(values)) return [];
    return values.filter((item) => item && typeof item[key] === "string" && item[key]);
  }

  function stringValue(value) {
    return typeof value === "string" ? value : "";
  }

  function cadenceValue(value) {
    return value === "digest" ? "digest" : "instant";
  }

  function cleanRule(rule) {
    return {
      id: rule.id,
      name: stringValue(rule.name),
      targets: strings(rule.targets),
      sources: strings(rule.sources),
      topics: strings(rule.topics),
      sectorMode: rule.sectorMode === "sector-only" ? "sector-only" : "include-members",
      threshold: rule.threshold === "high" ? "high" : "normal",
      cadence: cadenceValue(rule.cadence),
      channels: channelList(rule.channels),
      active: rule.active !== false,
    };
  }

  function cleanAlert(alert) {
    return {
      eventId: alert.eventId,
      replayedAt: stringValue(alert.replayedAt),
      matches: records(alert.matches, "ruleId").map((match) => ({
        ruleId: match.ruleId,
        ruleName: stringValue(match.ruleName),
        reason: stringValue(match.reason),
      })),
      deliveries: records(alert.deliveries, "channel")
        .filter((delivery) => channels.includes(delivery.channel))
        .map((delivery) => ({
          channel: delivery.channel,
          cadence: cadenceValue(delivery.cadence),
        })),
    };
  }

  function publicBaseUrl(value) {
    const input = stringValue(value).trim();
    if (!input) return "";
    try {
      const url = new URL(input);
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      if (!url.username && !url.password && !url.search && !url.hash) return input;
      url.username = "";
      url.password = "";
      url.search = "";
      url.hash = "";
      return url.href;
    } catch {
      return "";
    }
  }

  function cleanState(state, defaultRules) {
    const settings = state?.settings;
    const rules = Array.isArray(state?.rules) ? state.rules : defaultRules;
    return {
      rules: records(rules, "id").map(cleanRule),
      alerts: records(state?.alerts, "eventId").map(cleanAlert),
      customTargets: cleanCustomTargets(state?.customTargets),
      settings: {
        provider: stringValue(settings?.provider),
        model: stringValue(settings?.model),
        baseUrl: publicBaseUrl(settings?.baseUrl),
        recipient: stringValue(settings?.recipient),
      },
    };
  }

  function cleanCustomTargets(values) {
    const securities = window.monitorSecurities;
    if (!securities || !Array.isArray(values)) return [];
    const targets = new Map();
    for (const entry of values) {
      const market = stringValue(entry?.market);
      const symbol = securities.normalizeSymbol(market, entry?.symbol);
      const id = securities.stockId(market, symbol);
      if (id && !targets.has(id)) {
        targets.set(id, { id, market, symbol, label: stringValue(entry.label).trim().slice(0, 70) });
      }
    }
    return [...targets.values()];
  }

  function createStore(data) {
    const defaultRules = data.defaultRule ? [{ ...data.defaultRule, id: "nvda-starter" }] : [];
    let snapshot = cleanState(null, defaultRules);
    let memoryOnly = false;

    function load() {
      if (!memoryOnly) {
        try {
          const stored = window.localStorage.getItem(storageKey);
          snapshot = cleanState(stored === null ? null : JSON.parse(stored), defaultRules);
        } catch {
          // Keep the latest snapshot when storage is unavailable or unreadable.
        }
      }
      return cleanState(snapshot, defaultRules);
    }

    function save(state) {
      snapshot = cleanState(state, defaultRules);
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(snapshot));
        memoryOnly = false;
        return true;
      } catch {
        memoryOnly = true;
        return false;
      }
    }

    return { load, save };
  }

  function targetReasons(rule, targetById, instruments, sectors) {
    const reasons = [];
    for (const targetId of strings(rule.targets)) {
      const target = targetById.get(targetId);
      if (!target) continue;
      if (target.kind !== "sector") {
        if (instruments.includes(target.id)) {
          const label = target.assetType === "stock" ? target.label + " · " + target.code : target.label;
          reasons.push("直接命中标的「" + label + "」");
        }
        continue;
      }
      if (sectors.includes(targetId)) reasons.push(`直接命中板块「${target.label}」`);
      if (rule.sectorMode !== "include-members") continue;
      const members = instruments
        .map((instrumentId) => targetById.get(instrumentId))
        .filter((instrument) => strings(instrument?.memberOf).includes(targetId));
      if (members.length > 0) {
        const memberLabels = members.map((instrument) => instrument.label).join("、");
        reasons.push(`命中板块「${target.label}」的成分股 ${memberLabels}`);
      }
    }
    return reasons;
  }

  function targetLookup(data) {
    return data.securityRegistry ?? window.monitorSecurities?.createRegistry(data) ??
      new Map(data.targets.map((target) => [target.id, target]));
  }

  function eventInstruments(event, lookup) {
    const stockIds = Array.isArray(event.securities)
      ? event.securities.map((entry) => window.monitorSecurities?.stockId(entry?.market, entry?.symbol)).filter(Boolean)
      : [];
    const otherIds = strings(event.targets)
      .map((id) => lookup.get(id))
      .filter((target) => target?.kind === "instrument" && target.assetType !== "stock")
      .map((target) => target.id);
    return [...new Set([...stockIds, ...otherIds])];
  }

  function matchReasons(data, rule, event, lookup, instruments, sectors) {
    if (!strings(rule.sources).includes(event.sourceId)) return [];
    if (rule.threshold === "high" && event.importance !== "high") return [];
    const topics = strings(rule.topics);
    if (topics.length > 0 && !topics.includes(event.topic)) return [];
    const reasons = targetReasons(rule, lookup, instruments, sectors);
    if (reasons.length === 0) return reasons;
    const topicLabel = data.topicLabels?.[event.topic];
    if (topicLabel && topics.length > 0) reasons.push("主题「" + topicLabel + "」");
    if (rule.threshold === "high") reasons.push("达到高重要性门槛");
    return reasons;
  }

  function matchingEvents(data, rule) {
    const lookup = targetLookup(data);
    const sourceIds = new Set(data.sources.filter((source) => source.selectable).map((source) => source.id));
    return data.events.filter((event) => sourceIds.has(event.sourceId) &&
      matchReasons(data, rule, event, lookup, eventInstruments(event, lookup), strings(event.sectors)).length > 0);
  }

  function replay(data, rules, alerts, eventId, replayedAt = new Date().toISOString()) {
    const event = data.events.find((entry) => entry.id === eventId);
    const emptyResult = { alerts, matchedCount: 0, createdCount: 0, duplicateCount: 0 };
    if (!event || !data.sources.some((source) => source.id === event.sourceId && source.selectable)) {
      return emptyResult;
    }

    const targetById = targetLookup(data);
    const instruments = eventInstruments(event, targetById);
    const sectors = strings(event.sectors);
    const matches = [];
    const plannedChannels = new Map();

    for (const rule of rules) {
      if (!rule.active) continue;
      const reasons = matchReasons(data, rule, event, targetById, instruments, sectors);
      if (reasons.length === 0) continue;
      matches.push({ ruleId: rule.id, ruleName: rule.name, reason: reasons.join("；") });

      const cadence = cadenceValue(rule.cadence);
      for (const channel of channelList(rule.channels)) {
        if (!plannedChannels.has(channel) || cadence === "instant") {
          plannedChannels.set(channel, cadence);
        }
      }
    }

    const alertIndex = alerts.findIndex((alert) => alert.eventId === eventId);
    const previous = alerts[alertIndex];
    const previousDeliveries = previous?.deliveries ?? [];
    const existingChannels = new Set(previousDeliveries.map((delivery) => delivery.channel));
    const newDeliveries = channels
      .filter((channel) => plannedChannels.has(channel) && !existingChannels.has(channel))
      .map((channel) => ({ channel, cadence: plannedChannels.get(channel) }));
    const result = {
      alerts,
      matchedCount: matches.length,
      createdCount: newDeliveries.length,
      duplicateCount: plannedChannels.size - newDeliveries.length,
    };

    const previousMatches = previous?.matches ?? [];
    const existingRuleIds = new Set(previousMatches.map((match) => match.ruleId));
    const newMatches = matches.filter((match) => !existingRuleIds.has(match.ruleId));
    if (newDeliveries.length === 0 && (!previous || newMatches.length === 0)) return result;

    const alert = {
      eventId,
      replayedAt: previous?.replayedAt ?? replayedAt,
      matches: [...previousMatches, ...newMatches],
      deliveries: [...previousDeliveries, ...newDeliveries],
    };
    result.alerts = previous
      ? alerts.map((entry, index) => index === alertIndex ? alert : entry)
      : [...alerts, alert];
    return result;
  }

  window.monitorCore = { createStore, matchingEvents, replay };
})();
