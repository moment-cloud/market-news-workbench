"use strict";

const blankMail = {
  host: "smtp.qq.com", port: 465, username: "", recipient: "", cipher: "",
  lastTestAt: "", lastSentAt: "", lastError: "", sent: 0, failed: 0, outbox: [],
};
const hour = 3_600_000;

function digestTime(now) {
  const beijingDay = new Date(now + 8 * hour);
  const evening = Date.UTC(beijingDay.getUTCFullYear(), beijingDay.getUTCMonth(), beijingDay.getUTCDate(), 12);
  return evening > now ? evening : evening + 24 * hour;
}

function createMailQueue({ current, change, decrypt, sendMail }) {
  let timer;
  let busy = false;
  let closed = false;

  function status() {
    const { cipher, host, port, username, recipient, lastTestAt, lastSentAt, lastError, outbox, sent, failed } = current().mail;
    return { configured: Boolean(cipher && username && recipient), host, port, username, recipient, hasPassword: Boolean(cipher),
      lastTestAt, lastSentAt, lastError, sent, failed, pending: outbox.length };
  }

  function enqueue(mail, event, rules, now) {
    if (!mail.cipher || !mail.recipient || mail.outbox.some(({ id }) => id === event.id)) return;
    const instant = rules.some(({ cadence }) => cadence !== "digest");
    mail.outbox.push({
      id: event.id, title: event.title, url: event.url, publishedAt: event.displayTime || event.timestamp,
      ruleIds: [...new Set(rules.map(({ id }) => id))], recipient: mail.recipient,
      dueAt: instant ? now : digestTime(now), kind: instant ? "instant" : "digest", status: "pending",
    });
  }

  function prune(mail, rules) {
    const enabled = new Set(rules.filter((rule) => rule.channels?.includes("email")).map(({ id }) => id));
    mail.outbox = mail.outbox.filter((entry) => entry.status === "sending" || entry.ruleIds.some((id) => enabled.has(id)));
  }

  async function deliver(config, message) {
    let password;
    try { password = decrypt(config.cipher); }
    catch { return "本机无法读取 SMTP 凭据。请在当前 Windows 账户重新保存授权码。"; }
    try { await sendMail(config, password, message); }
    catch (error) {
      return /^SMTP_/.test(error?.code || "") ? error.message : "发信失败，请检查 SMTP 设置和网络连接。";
    }
    return "";
  }

  async function test() {
    busy = true;
    try {
      const error = await deliver(current().mail, {
        subject: "[市场资讯工作台] 测试邮件",
        text: "这是你在市场资讯工作台发起的测试邮件。收到本邮件表示该收件地址可以接收工作台的邮件。",
      });
      change((next) => {
        next.mail.lastError = error;
        if (!error) next.mail.lastTestAt = new Date().toISOString();
      });
      return error;
    } finally {
      busy = false;
      schedule();
    }
  }

  async function flush() {
    if (closed || busy || !current().agent.enabled || !status().configured) return;
    busy = true;
    try {
      const { agent, mail } = current();
      const rules = new Map(agent.rules.filter((rule) => rule.channels?.includes("email")).map((rule) => [rule.id, rule.name]));
      const overdue = mail.outbox.filter((entry) => entry.status === "pending" && entry.dueAt <= Date.now());
      const canceled = new Set(overdue.filter((entry) => entry.recipient !== mail.recipient ||
        !entry.ruleIds.some((id) => rules.has(id))).map(({ id }) => id));
      const available = overdue.filter(({ id }) => !canceled.has(id));
      const kind = available[0]?.kind;
      const batch = available.filter((entry) => entry.kind === kind).slice(0, 50);
      const ids = new Set(batch.map(({ id }) => id));
      if (batch.length || canceled.size) change((next) => {
        next.mail.outbox = next.mail.outbox.filter(({ id }) => !canceled.has(id));
        for (const entry of next.mail.outbox) if (ids.has(entry.id)) entry.status = "sending";
      });
      if (!batch.length) return;
      const text = batch.map((entry) => [entry.title, entry.publishedAt,
        "命中订阅 · " + entry.ruleIds.filter((id) => rules.has(id)).map((id) => rules.get(id)).join("、"),
        entry.url,
      ].join("\n")).join("\n\n");
      const error = await deliver(mail, {
        subject: `[市场资讯工作台] ${kind === "digest" ? "每日汇总" : "订阅更新"} · ${batch.length} 条`, text,
      });
      change((next) => {
        next.mail.outbox = next.mail.outbox.filter(({ id }) => !ids.has(id));
        next.mail.lastError = error;
        if (error) next.mail.failed += batch.length;
        else {
          next.mail.sent += batch.length;
          next.mail.lastSentAt = new Date().toISOString();
        }
      });
    } finally {
      busy = false;
    }
  }

  function schedule() {
    clearTimeout(timer);
    const { agent, mail } = current();
    if (closed || busy || !agent.enabled || !mail.cipher || !mail.recipient) return;
    const dueAt = mail.outbox.reduce((earliest, entry) => entry.status === "pending" ? Math.min(earliest, entry.dueAt) : earliest, Infinity);
    if (!Number.isFinite(dueAt)) return;
    timer = setTimeout(async () => {
      try { await flush(); }
      catch (error) {
        console.error("无法写入邮件队列状态，请检查本机运行目录。", error.code || "");
        return;
      }
      schedule();
    }, Math.max(0, dueAt - Date.now()));
    timer.unref();
  }

  function resume() {
    const uncertain = current().mail.outbox.filter(({ status }) => status === "sending").length;
    if (uncertain) change((next) => {
      next.mail.outbox = next.mail.outbox.filter(({ status }) => status !== "sending");
      next.mail.failed += uncertain;
      next.mail.lastError = "上轮邮件发送结果未确认，请核对收件记录。";
    });
    schedule();
  }

  function close() {
    closed = true;
    clearTimeout(timer);
  }

  return { enqueue, prune, schedule, status, resume, close, test, busy: () => busy };
}

module.exports = { blankMail, createMailQueue, digestTime };
