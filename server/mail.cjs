"use strict";

const nodemailer = require("nodemailer");

const hostnameLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const mailboxAtom = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/i;
const sendTimeoutMs = 20_000;

function mailError(code, message, retryable = false) {
  return Object.assign(new Error(message), { code, retryable });
}

function isHostname(host) {
  return host.length <= 253 && host.includes(".") && host.split(".").every((part) => hostnameLabel.test(part));
}

function normalizeAddress(value) {
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) return null;
  const email = value.trim();
  const [local, domain, extra] = email.split("@");
  if (email.length > 254 || !local || local.length > 64 || !domain || extra !== undefined || !isHostname(domain)) return null;
  if (!local.split(".").every((part) => mailboxAtom.test(part))) return null;
  return `${local}@${domain.toLowerCase()}`;
}

function validateMailSettings({ host, port, username, recipient } = {}) {
  const smtpHost = typeof host === "string" && !/[\x00-\x1f\x7f]/.test(host) ? host.trim().toLowerCase() : "";
  if (!isHostname(smtpHost)) throw mailError("SMTP_CONFIG", "请填写 SMTP 服务器地址，例如 smtp.qq.com。");
  const smtpPort = [465, "465", 587, "587"].includes(port) ? Number(port) : null;
  if (!smtpPort) throw mailError("SMTP_CONFIG", "请选择 SMTP 端口 465（TLS）或 587（STARTTLS）。");
  const sender = normalizeAddress(username);
  if (!sender) throw mailError("SMTP_CONFIG", "请填写完整的发信邮箱地址。");
  const destination = normalizeAddress(recipient);
  if (!destination) throw mailError("SMTP_CONFIG", "请填写一个有效的收件邮箱地址。");
  return { host: smtpHost, port: smtpPort, username: sender, recipient: destination };
}

function smtpFailure(error) {
  switch (error?.code) {
    case "EAUTH":
    case "ENOAUTH":
      return mailError("SMTP_AUTH", "SMTP 认证失败。请检查发信邮箱、SMTP 服务及授权码。");
    case "ETLS":
      return mailError("SMTP_TLS", "SMTP 加密连接失败。请检查服务器地址、端口和证书。");
    case "ETIMEOUT":
    case "SMTP_TIMEOUT":
      return mailError("SMTP_TIMEOUT", "SMTP 未在时限内确认接收。请核对发件与收件记录。");
    case "EENVELOPE":
      return mailError("SMTP_ENVELOPE", "SMTP 未接受发件人或收件人地址。请检查邮箱地址和发信权限。", error.responseCode >= 400 && error.responseCode < 500);
    default:
      if (error?.responseCode >= 400 && error.responseCode < 500) {
        return mailError("SMTP_TEMPORARY", "SMTP 服务器暂时无法接受邮件。", true);
      }
      return mailError("SMTP_FAILED", "SMTP 发信失败。请检查服务器地址、网络连接和发信权限。");
  }
}

async function smtpSend(settings, password, { subject, text }, transportFactory = nodemailer.createTransport) {
  const { host, port, username, recipient } = validateMailSettings(settings);
  if (typeof password !== "string" || !password.trim() || password.length > 512 || /[\r\n\0]/.test(password)) {
    throw mailError("SMTP_CONFIG", "请填写发信邮箱的 SMTP 授权码或应用密码。");
  }
  const title = typeof subject === "string" ? subject.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 200) : "";
  if (!title || typeof text !== "string" || !text.trim() || text.length > 120_000) {
    throw mailError("SMTP_MESSAGE", "邮件主题或正文无效。");
  }

  let transport;
  let timeout;
  let info;
  try {
    transport = transportFactory({
      host, port,
      secure: port === 465,
      requireTLS: port === 587,
      tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
      auth: { user: username, pass: password },
      connectionTimeout: 8_000,
      greetingTimeout: 6_000,
      socketTimeout: 10_000,
      // Pool close can cancel a delivery whose server stalls without becoming idle.
      pool: true,
      maxConnections: 1,
      maxMessages: 1,
      maxRequeues: 0,
      disableFileAccess: true,
      disableUrlAccess: true,
      logger: false,
      debug: false,
    });
    const deadline = new Promise((_, reject) => {
      timeout = setTimeout(() => reject({ code: "SMTP_TIMEOUT" }), sendTimeoutMs);
    });
    info = await Promise.race([
      transport.sendMail({ from: { address: username }, to: { address: recipient }, envelope: { from: username, to: [recipient] }, subject: title, text }),
      deadline,
    ]);
  } catch (error) {
    throw smtpFailure(error);
  } finally {
    clearTimeout(timeout);
    try { transport?.close?.({ force: true }); } catch { /* Preserve the delivery result. */ }
  }

  const accepted = Array.isArray(info?.accepted) && info.accepted.some((address) => normalizeAddress(address) === recipient);
  if (!accepted) throw mailError("SMTP_ENVELOPE", "SMTP 服务器未确认接收此收件地址。");
  const messageId = typeof info.messageId === "string" && /^<[a-z0-9._+@-]{1,253}>$/i.test(info.messageId) && !info.messageId.includes(password)
    ? info.messageId
    : null;
  return { messageId };
}

module.exports = { validateMailSettings, smtpSend };
