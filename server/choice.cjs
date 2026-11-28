"use strict";

const path = require("node:path");
const { spawn } = require("node:child_process");

const localSdk = path.resolve(__dirname, "../.runtime/choice-sdk/2.7.9.0");
const prefix = "FINANCE_CHOICE_JSON:";
const permittedStates = new Set([
  "sdk-missing", "sdk-ready", "login-failed", "news-unavailable", "empty", "format-error", "verified",
]);

function runChoiceSdk(request) {
  return new Promise((resolve) => {
    const worker = spawn(process.env.FINANCE_CHOICE_PYTHON || "python", [
      "-B", "-X", "utf8", path.join(__dirname, "choice.py"),
    ], {
      env: { ...process.env, PYTHONPATH: [localSdk, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) },
      stdio: ["pipe", "pipe", "ignore"], windowsHide: true, timeout: 20_000,
    });
    const chunks = [];
    let length = 0;
    worker.on("error", () => resolve({ state: "sdk-missing", sdkReady: false }));
    worker.stdin.on("error", () => {});
    worker.stdout.on("data", (data) => {
      length += data.length;
      if (length <= 2_000_000) chunks.push(data);
      else worker.kill();
    });
    worker.on("close", (code) => {
      if (code === 0 && length <= 2_000_000) {
        const output = Buffer.concat(chunks).toString("utf8").trimEnd().split(/\r?\n/).at(-1);
        try {
          const payload = output.startsWith(prefix) && JSON.parse(output.slice(prefix.length));
          if (permittedStates.has(payload?.state)) { resolve(payload); return; }
        } catch {}
      }
      resolve({ state: "format-error" });
    });
    worker.stdin.end(JSON.stringify(request), "utf8");
  });
}

function choiceError(result) {
  const messages = {
    "sdk-missing": "本机 Python 尚无法加载 Choice 官方 SDK。",
    "login-failed": "Choice 登录失败，请核对量化 API Key 和账号权限。",
    "news-unavailable": "Choice 新闻接口未返回可用结果，请核对公司资讯权限或配额。",
    "format-error": "Choice SDK 未返回可识别的结果，可能是超时、版本或数据格式问题。",
  };
  const code = Number.isSafeInteger(result.errorCode) ? "（Choice 错误码 " + result.errorCode + "）" : "";
  return (messages[result.state] || "Choice 资讯尚未验证。") + code;
}

function classification(title) {
  if (/立案|处罚|风险提示|终止上市|债务逾期|停牌/.test(title)) return { topic: "risk", importance: "high" };
  if (/财报|年报|半年报|季报|业绩预告|业绩快报|季度报告/.test(title)) return { topic: "earnings", importance: "high" };
  if (/中标|重大合同|签订.{0,30}(?:合同|协议)|重大重组/.test(title)) return { topic: "operations", importance: "high" };
  return { topic: "market", importance: "normal" };
}

function toChoiceEvents(rows, market, symbol) {
  return rows.map((row) => ({
    id: "choice-" + row.id,
    title: row.title,
    summary: "原始媒体：" + row.media,
    media: row.media,
    sourceId: "choice",
    securities: [{ market, symbol }],
    targets: [],
    sectors: [],
    ...classification(row.title),
    timestamp: row.publishedAt,
    displayTime: row.publishedAt.slice(0, row.datePrecision === "day" ? 10 : 16).replace("T", " ") + " · Choice",
    url: row.url,
  }));
}

module.exports = { runChoiceSdk, choiceError, toChoiceEvents };
