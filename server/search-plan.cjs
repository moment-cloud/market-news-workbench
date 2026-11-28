"use strict";

const toolName = "search_public_disclosures";

function searchPlanRequest(jobs, sources) {
  const lookups = jobs.map(({ key, code, sourceId }) => ({
    job_id: key, security_code: code, source: sources.get(sourceId),
  }));
  return {
    instructions: [
      "你是证券资讯采集 Agent。必须调用 search_public_disclosures 执行本轮检索。",
      "从输入的已授权查询列表复制每个 job_id，全部传入一次工具调用。不得修改证券代码或引入其他来源。",
      "工具会读取来源的最新及可回查记录。不要凭记忆回答，也不要直接生成标题或原文链接。",
    ].join("\n"),
    prompt: JSON.stringify({ task: "检索这些订阅证券的最新资讯和可回查记录", lookups }),
    tool: {
      name: toolName,
      description: "按指定证券代码读取已选公开来源的最新及可回查记录，每个 job_id 对应一个已批准的来源与证券组合。",
      parameters: {
        type: "object",
        properties: { job_ids: { type: "array", items: { type: "string", enum: lookups.map(({ job_id }) => job_id) } } },
        required: ["job_ids"],
        additionalProperties: false,
      },
    },
  };
}

function orderedJobs(args, jobs) {
  let data;
  try { data = typeof args === "string" && args.length <= 8000 ? JSON.parse(args) : null; }
  catch { data = null; }
  const ids = data?.job_ids;
  const byId = new Map(jobs.map((job) => [job.key, job]));
  if (!Array.isArray(ids) || Object.keys(data).length !== 1 || ids.length !== jobs.length ||
      new Set(ids).size !== ids.length || ids.some((id) => !byId.has(id))) {
    throw new Error("模型返回的搜索范围与已启用订阅不符。");
  }
  return ids.map((id) => byId.get(id));
}

module.exports = { searchPlanRequest, orderedJobs };
