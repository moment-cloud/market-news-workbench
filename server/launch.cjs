"use strict";

const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const baseUrl = "http://127.0.0.1:8742";
const stateDir = path.join(__dirname, "..", ".runtime");

async function isRunning() {
  try {
    const response = await fetch(baseUrl + "/api/runtime", {
      redirect: "error",
      signal: AbortSignal.timeout(600),
    });
    const info = response.ok ? await response.json() : null;
    return info?.version === 1 && info?.source === "sse";
  } catch { return false; }
}

async function start() {
  if (!await isRunning()) {
    try { require.resolve("nodemailer"); }
    catch { throw new Error("缺少运行依赖，请先在仓库目录执行 npm ci。"); }
    fs.mkdirSync(stateDir, { recursive: true });
    const log = fs.openSync(path.join(stateDir, "startup.log"), "a");
    try {
      const server = spawn(process.execPath, [path.join(__dirname, "index.cjs")], {
        detached: true, windowsHide: true, stdio: ["ignore", log, log],
      });
      server.unref();
    } finally { fs.closeSync(log); }
    for (let i = 0; i < 24 && !await isRunning(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (!await isRunning()) throw new Error("本机服务启动失败，请检查 8742 端口。");
  }
  if (!process.argv.includes("--no-browser")) {
    execFile("cmd.exe", ["/d", "/c", "start", "", baseUrl + "/#settings"], { windowsHide: true });
  }
  console.log(baseUrl + "/#settings");
}

start().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
