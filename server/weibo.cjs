"use strict";

const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");

const runFile = promisify(execFile);
const cli = path.join(__dirname, "../node_modules/@weibo-ai/weibo-cli/dist/index.js");
const dateFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short" });

async function fetchWeiboPosts(token, run = runFile) {
  if (typeof token !== "string" || !/^[!-~]{8,2048}$/.test(token)) throw new Error("请填写有效的微博 CLI Token。");
  let stdout;
  try {
    ({ stdout } = await run(process.execPath, [cli, "search", "statuses/limited", "--q", "半导体", "--output", "json"], {
      env: { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), WEIBO_CLI_TOKEN: token },
      timeout: 18_000, maxBuffer: 1_000_000, encoding: "utf8", windowsHide: true,
    }));
  } catch (error) {
    if (/401|unauthoriz|invalid token|未登录/i.test(error?.stderr ?? "")) throw new Error("微博 Token 无效或已过期，请重新授权。");
    if (/403|forbidden|credit|余额|权限|认证/i.test(error?.stderr ?? "")) throw new Error("微博拒绝搜索，请核对开发者认证、博文检索权限和积分。");
    throw new Error("微博官方 CLI 搜索失败，请核对联通状态、服务权限和额度。");
  }
  let response;
  try { response = JSON.parse(stdout); }
  catch { throw new Error("微博官方 CLI 未返回有效的 JSON 搜索结果。"); }
  const payload = response?.data ?? response;
  const posts = Array.isArray(payload) ? payload : payload?.statuses;
  if (!Array.isArray(posts)) throw new Error("微博搜索结果格式未通过验证。");
  const events = new Map();
  let verified = 0;
  for (const post of posts.slice(0, 40)) {
    const id = post?.idstr ?? post?.id;
    const publicPost = post?.visible?.type == null || post.visible.type === 0;
    const time = post?.created_at;
    if (!publicPost || typeof id !== "string" || !/^\d{6,24}$/.test(id) || typeof time !== "string" ||
        !/(?:[+-]\d\d:?\d\d|GMT|UTC|Z$)/i.test(time)) continue;
    const instant = Date.parse(time);
    if (!Number.isFinite(instant) || typeof post.text !== "string") continue;
    verified++;
    if (!/半导体|集成电路/u.test(post.text)) continue;
    events.set(id, { id: `weibo-${id}`, sourceId: "weibo", title: `微博公开博文 · 半导体 · ${id}`,
      topic: "community", importance: "normal", timestamp: new Date(instant).toISOString(),
      displayTime: `${dateFormat.format(instant)} 北京时间 · 微博`, url: `https://weibo.com/detail/${id}`,
      securities: [], targets: [], sectors: ["semiconductors"] });
  }
  if (posts.length && !verified) throw new Error("微博未返回带有效编号和时间的公开博文。");
  return { events: [...events.values()], warning: "", sourceCount: verified };
}

module.exports = { fetchWeiboPosts };
