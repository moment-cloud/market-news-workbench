"use strict";

const { spawnSync } = require("node:child_process");
const { join } = require("node:path");

function modelOptions(...entries) {
    return Object.freeze(entries.map(([id, label]) => Object.freeze({ id, label })));
}

const providers = Object.freeze({
    OpenAI: Object.freeze({
        label: "OpenAI",
        baseUrl: "https://api.openai.com/v1",
        endpoint: "https://api.openai.com/v1/responses",
        defaultModel: "gpt-6.2-sol",
        models: modelOptions(
            ["gpt-6.2-sol", "GPT-6.2 Sol"],
            ["gpt-6-luna", "GPT-6 Luna"],
            ["gpt-6.2-astra", "GPT-6.2 Astra"]
        )
    }),
    智谱: Object.freeze({
        label: "智谱",
        baseUrl: "https://open.bigmodel.cn/api/paas/v4",
        endpoint: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        defaultModel: "glm-5.3",
        models: modelOptions(
            ["glm-5.3-flash", "GLM-5.3-Flash"],
            ["glm-5.3-flashx", "GLM-5.3-FlashX"],
            ["glm-5.3", "GLM-5.3"]
        )
    })
});

const MAX_KEY_LENGTH = 4096;
const MAX_OUTPUT_LENGTH = 6000;
const DPAPI_PREFIX = "dpapi:v1:";

const httpErrors = Object.freeze({
    400: "请求参数无效。请检查模型名称及其接口兼容性。",
    401: "API 密钥验证失败。请检查密钥是否有效。",
    402: "账户额度不足。请检查账户余额或计费设置。",
    403: "当前账户无权访问此接口或模型。请检查账户权限。",
    404: "未找到模型或当前账户无权访问。请检查模型名称。",
    408: "服务请求超时。请稍后重试。",
    422: "服务无法处理请求。请检查模型名称及其接口兼容性。",
    429: "达到调用频率或账户额度限制。请稍后重试或检查额度。"
});

function isKey(value) {
    return typeof value === "string" && value.length <= MAX_KEY_LENGTH && /^[\x21-\x7e]+$/.test(value);
}

function requestBody(provider, model, prompt, instructions) {
    if (provider === "OpenAI") {
        const body = { model, input: prompt, max_output_tokens: 512, store: false };
        if (instructions) body.instructions = instructions;
        if (/^gpt-(?:6\.2-(?:sol|astra)|6-luna)(?:-|$)/i.test(model)) {
            body.reasoning = { effort: "low" };
        }
        return body;
    }

    const body = {
        model,
        messages: [
            ...(instructions ? [{ role: "system", content: instructions }] : []),
            { role: "user", content: prompt }
        ],
        max_tokens: 1024,
        stream: false
    };
    if (/^glm-5\.3(?:-|$)/i.test(model)) {
        body.reasoning_effort = "low";
    }
    return body;
}

function responseText(provider, data) {
    if (provider === "OpenAI") {
        const items = Array.isArray(data?.output) ? data.output : [];
        const output = items
            .filter(item => item?.type === "message" && item.role === "assistant" && Array.isArray(item.content))
            .flatMap(item => item.content)
            .filter(part => part?.type === "output_text" && typeof part.text === "string")
            .map(part => part.text)
            .join("");
        return output || (typeof data?.output_text === "string" ? data.output_text : "");
    }

    const content = data?.choices?.[0]?.message?.content;
    return typeof content === "string" ? content : "";
}

function validateModelRequest(provider, model, key, prompt) {
    if (!Object.hasOwn(providers, provider)) {
        throw new Error("请选择受支持的模型服务。");
    }
    if (typeof model !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(model)) {
        throw new Error("请输入有效的模型名称。");
    }
    if (!isKey(key)) {
        throw new Error("请输入有效的 API 密钥。");
    }
    if (typeof prompt !== "string" || !prompt.trim()) {
        throw new Error("模型请求内容为空。");
    }
}

function responseReceipt(provider, endpoint, model, key, data, headers) {
    const safeId = value => typeof value === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(value)
        && !value.includes(key) ? value : "";
    const ids = [
        ["body.request_id", safeId(data.request_id)],
        ["header.x-request-id", safeId(headers?.get?.("x-request-id"))],
        ["body.id", safeId(data.id)]
    ];
    const [requestIdSource, requestId] = ids.find(([, value]) => value) ?? ["", ""];
    return {
        provider,
        endpoint,
        requestedModel: model,
        returnedModel: safeId(data.model),
        requestId,
        requestIdSource,
        receivedAt: new Date().toISOString()
    };
}

async function requestJson(provider, key, body, fetchImpl, onReceipt) {
    const { label, endpoint } = providers[provider];
    const signal = AbortSignal.timeout(25_000);
    const timeoutError = `${label} 25 秒内未完成请求。请稍后重试。`;
    let response;
    try {
        response = await fetchImpl(endpoint, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${key}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(body),
            redirect: "manual",
            signal
        });
    } catch {
        throw new Error(signal.aborted ? timeoutError : `无法连接 ${label}。请检查网络后重试。`);
    }

    if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if (response.status >= 300 && response.status < 400) {
            throw new Error(`${label} 返回了重定向，连接已停止。`);
        }
        const message = httpErrors[response.status] || "服务暂时无法处理请求。请稍后重试。";
        throw new Error(`${label} ${message}`);
    }

    let data;
    try {
        data = await response.json();
    } catch {
        throw new Error(signal.aborted ? timeoutError : `${label} 返回的数据无法读取。请稍后重试。`);
    }
    if (typeof onReceipt === "function" && data && typeof data === "object" && !Array.isArray(data)) {
        onReceipt(responseReceipt(provider, endpoint, body.model, key, data, response.headers));
    }
    return data;
}

async function requestModel({ provider, model, key, prompt, instructions, onReceipt }, fetchImpl = fetch) {
    validateModelRequest(provider, model, key, prompt);
    const data = await requestJson(provider, key, requestBody(provider, model, prompt, instructions), fetchImpl, onReceipt);
    const output = responseText(provider, data).trim();
    if (!output) {
        throw new Error(`${providers[provider].label} 未返回可显示的文本。请重试或更换模型。`);
    }
    return output.slice(0, MAX_OUTPUT_LENGTH).toWellFormed();
}

async function requestSearchPlan({ provider, model, key, instructions, prompt, tool, onReceipt }, fetchImpl = fetch) {
    validateModelRequest(provider, model, key, prompt);
    const { name, description, parameters } = tool ?? {};
    if (typeof name !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(name) ||
        typeof description !== "string" || !description.trim() || parameters?.type !== "object") {
        throw new Error("资讯检索工具配置无效。");
    }

    const body = requestBody(provider, model, prompt, instructions);
    const definition = { name, description, parameters };
    if (provider === "OpenAI") {
        body.max_output_tokens = 1024;
        body.tools = [{ type: "function", ...definition, strict: true }];
        body.tool_choice = { type: "function", name };
        body.parallel_tool_calls = false;
    } else {
        body.tools = [{ type: "function", function: definition }];
        body.tool_choice = "auto";
    }
    const data = await requestJson(provider, key, body, fetchImpl, onReceipt);
    const calls = provider === "OpenAI"
        ? (Array.isArray(data?.output) ? data.output.filter(item => item?.type === "function_call") : [])
        : data?.choices?.[0]?.message?.tool_calls;
    if (!Array.isArray(calls) || calls.length !== 1) {
        throw new Error("模型未发起一次有效的资讯检索工具调用。");
    }
    const [call] = calls;
    const result = provider === "OpenAI" ? call : call?.type === "function" ? call.function : null;
    if (result?.name !== name || typeof result.arguments !== "string" || !result.arguments.trim() ||
        result.arguments.length > MAX_OUTPUT_LENGTH) {
        throw new Error("模型返回的资讯检索工具参数无效。");
    }
    return result.arguments;
}

function isBase64(value) {
    return /^[A-Za-z0-9+/]+={0,2}$/.test(value)
        && Buffer.from(value, "base64").toString("base64") === value;
}

function runDpapi(operation, input, errorMessage) {
    if (process.platform !== "win32") {
        throw new Error("密钥保存与读取需要 Windows DPAPI。");
    }

    const executable = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const script = [
        "$ErrorActionPreference = 'Stop'",
        "Add-Type -AssemblyName System.Security",
        "$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())",
        "$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser",
        `$result = [System.Security.Cryptography.ProtectedData]::${operation}($bytes, $null, $scope)`,
        "[Console]::Out.Write([Convert]::ToBase64String($result))"
    ].join("; ");

    let result;
    try {
        result = spawnSync(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
            input,
            encoding: "utf8",
            windowsHide: true,
            timeout: 8000,
            maxBuffer: 16_384,
            stdio: ["pipe", "pipe", "ignore"]
        });
    } catch {
        throw new Error(errorMessage);
    }

    if (result.error || result.status !== 0 || !result.stdout || !isBase64(result.stdout)) {
        throw new Error(errorMessage);
    }
    return result.stdout;
}

function protectKey(key) {
    if (!isKey(key)) {
        throw new Error("请输入有效的 API 密钥。");
    }
    const input = Buffer.from(key, "utf8").toString("base64");
    const message = "Windows 无法保护 API 密钥。请确认服务以当前登录账户运行。";
    return DPAPI_PREFIX + runDpapi("Protect", input, message);
}

function unprotectKey(cipher) {
    const message = "Windows 无法读取已保存的 API 密钥。请在当前账户下重新保存密钥。";
    if (typeof cipher !== "string" || !cipher.startsWith(DPAPI_PREFIX) || cipher.length > 8192) {
        throw new Error(message);
    }
    const input = cipher.slice(DPAPI_PREFIX.length);
    if (!isBase64(input)) {
        throw new Error(message);
    }
    const plaintext = Buffer.from(runDpapi("Unprotect", input, message), "base64").toString("utf8");
    if (!isKey(plaintext)) {
        throw new Error(message);
    }
    return plaintext;
}

module.exports = { providers, requestModel, requestSearchPlan, protectKey, unprotectKey };
