"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createRuntime, AppError } = require("./runtime.cjs");

const host = "127.0.0.1";
const defaultPort = 8742;
const website = path.resolve(__dirname, "..");
const runtimeRoot = path.join(website, ".runtime");
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

function streamRuntime(res, subscribe) {
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", Connection: "keep-alive" });
  const sendUpdate = () => {
    if (!res.destroyed && !res.writableEnded && !res.writableNeedDrain) res.write("event: changed\ndata: {}\n\n");
  };
  const unsubscribe = subscribe(sendUpdate);
  const heartbeat = setInterval(() => {
    if (!res.writableNeedDrain) res.write(": keepalive\n\n");
  }, 20_000);
  heartbeat.unref();
  res.once("close", () => {
    unsubscribe();
    clearInterval(heartbeat);
  });
  sendUpdate();
}

async function input(req) {
  if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
    throw new AppError(415, "请求必须使用 JSON。");
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 160_000) throw new AppError(413, "请求过大。");
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new AppError(400, "请求内容格式不正确。");
}

function sendFile(res, route, method, demoSession) {
  let name;
  try { name = decodeURIComponent(route); } catch { throw new AppError(400, "无效地址。"); }
  if (["/sources", "/sources/", "/sources/index.html"].includes(name)) {
    res.writeHead(302, { Location: "/#sources" });
    res.end();
    return;
  }
  if (name === "/") name = "/index.html";
  if (name !== "/index.html" && !/^\/assets\/[A-Za-z0-9_./-]+$/.test(name)) {
    throw new AppError(404, "页面不存在。");
  }
  if (name.split("/").some((part) => part.startsWith("."))) throw new AppError(404, "页面不存在。");
  const mime = contentTypes[path.extname(name)];
  if (!mime) throw new AppError(404, "页面不存在。");
  const file = path.join(website, name);
  const contents = fs.readFileSync(file, { flag: "r" });
  const bytes = demoSession && name === "/index.html"
    ? Buffer.from(contents.toString("utf8").replace('<html lang="zh-CN">', `<html lang="zh-CN" data-demo-session="${demoSession}">`))
    : contents;
  res.writeHead(200, { "Content-Type": mime, "Content-Length": bytes.length });
  res.end(method === "HEAD" ? undefined : bytes);
}

function createServer({ port = defaultPort, stateDir = runtimeRoot, demoSession = "", ...runtimeOptions } = {}) {
  const runtime = createRuntime({ stateDir, ...runtimeOptions });
  const status = () => ({ ...runtime.status(), mode: demoSession ? "demo" : "local" });
  const routes = new Map([
    ["/api/models", runtime.saveModel],
    ["/api/models/test", runtime.testModel],
    ["/api/models/activate", runtime.activateModel],
    ["/api/sources/choice/inspect", runtime.inspectChoice],
    ["/api/sources/choice/settings", runtime.saveChoice],
    ["/api/sources/choice/probe", runtime.probeChoice],
    ["/api/sources/access/settings", runtime.saveSourceAccess],
    ["/api/sources/access/probe", runtime.probeSourceAccess],
    ["/api/agent/settings", runtime.updateAgent],
    ["/api/agent/sync", runtime.syncRules],
    ["/api/agent/scan", runtime.scanNow],
    ["/api/mail/settings", runtime.saveMail],
    ["/api/mail/test", runtime.testMail],
  ]);

  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const authority = host + ":" + server.address().port;
      const origin = "http://" + authority;
      if (req.headers.host !== authority || !req.url?.startsWith("/") || req.url.startsWith("//")) {
        throw new AppError(403, "只允许从本机指定地址打开工作台。");
      }
      const route = new URL(req.url, origin).pathname;
      const method = req.method;
      if (!route.startsWith("/api/")) {
        if (method !== "GET" && method !== "HEAD") throw new AppError(405, "请求方式不支持。");
        if (route === "/favicon.ico") { res.writeHead(204); res.end(); return; }
        sendFile(res, route, method, demoSession);
        return;
      }
      if (method === "GET" && route === "/api/runtime") {
        json(res, 200, status());
        return;
      }
      if (method === "GET" && route === "/api/runtime/events") {
        if ((req.headers.origin && req.headers.origin !== origin) ||
            (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")) {
          throw new AppError(403, "请从本机工作台页面查看采集状态。");
        }
        streamRuntime(res, runtime.subscribe);
        return;
      }
      if (method !== "POST" || !routes.has(route)) throw new AppError(404, "接口不存在。");
      if (req.headers.origin !== origin || (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")) {
        throw new AppError(403, "请从本机工作台页面发起操作。");
      }
      const body = await input(req);
      await routes.get(route)(body);
      json(res, 200, status());
    } catch (error) {
      const status = error instanceof AppError ? error.status : error.code === "ENOENT" ? 404 : 500;
      const message = error instanceof AppError ? error.message
        : status === 404 ? "页面不存在。" : "本机处理失败，请检查服务状态后重试。";
      if (!res.headersSent && !res.destroyed) json(res, status, { error: message });
    }
  });
  server.requestTimeout = 45_000;
  server.on("close", runtime.close);
  return { server, runtime, start: (callback) => server.listen(port, host, callback) };
}

function createDemo(root = runtimeRoot) {
  fs.mkdirSync(root, { recursive: true });
  const stateDir = fs.mkdtempSync(path.join(root, "demo-"));
  return createServer({ port: 0, stateDir, demoSession: path.basename(stateDir), env: {} });
}

if (require.main === module) {
  const demo = process.argv.includes("--demo");
  const monitor = demo ? createDemo() : createServer();
  monitor.server.on("error", (error) => {
    console.error(error.code === "EADDRINUSE" ? "工作台端口已在使用。" : "无法启动本机工作台。");
    process.exitCode = 1;
  });
  monitor.start(() => {
    const label = demo ? "独立体验已启动" : "本机资讯工作台已启动";
    console.log(`${label} http://${host}:${monitor.server.address().port}/#overview`);
  });
}

module.exports = { createDemo, createServer, defaultPort, host };
