/**
 * 运行在页面主世界，挂钩 fetch / XHR，观察用户是否开始了视频生成。
 * 不改写请求，只克隆响应用于判断。
 */
import { analyzeGeneration, isCompletionUrl, hasDecisionSignal } from "./detect.js";

const SOURCE = "doubao-video-quota";

function post(payload) {
  try {
    window.postMessage({ source: SOURCE, type: "videoGeneration", payload }, location.origin);
  } catch {
    /* 页面上下文异常时不要影响豆包本身。 */
  }
}

function asText(body) {
  if (body == null) return "";
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (typeof ArrayBuffer !== "undefined" && body instanceof ArrayBuffer) {
    return new TextDecoder().decode(body);
  }
  if (ArrayBuffer.isView(body)) return new TextDecoder().decode(body);
  if (typeof body === "object") {
    try {
      return JSON.stringify(body);
    } catch {
      return "";
    }
  }
  return String(body);
}

function requestUrl(input, init) {
  let url = "";
  if (typeof input === "string") url = input;
  else if (typeof URL !== "undefined" && input instanceof URL) url = input.href;
  else if (input && typeof input === "object" && typeof input.url === "string") url = input.url;
  else if (init?.url) url = String(init.url);
  if (!url) return "";
  try {
    return new URL(url, location.href).href;
  } catch {
    return url;
  }
}

function requestMethod(input, init) {
  if (init?.method) return String(init.method);
  if (input && typeof input === "object" && input.method) return String(input.method);
  return "GET";
}

async function requestBody(input, init) {
  if (init && "body" in init) return asText(init.body);
  if (input && typeof input === "object" && typeof input.clone === "function") {
    try {
      const cloned = input.clone();
      if (typeof cloned.text === "function") return await cloned.text();
    } catch {
      /* Request.body 可能已消费，忽略失败。 */
    }
  }
  return "";
}

async function readResponseSample(response) {
  try {
    const clone = response.clone();
    if (!clone.body || !clone.body.getReader) {
      return await clone.text();
    }
    const reader = clone.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const started = Date.now();
    while (true) {
      const { done, value } = await reader.read();
      if (value) text += decoder.decode(value, { stream: true });
      if (done) break;
      if (text.length >= 120000) break;
      if (hasDecisionSignal(text) && text.length > 80) break;
      if (Date.now() - started > 8000 && text.length > 0) break;
    }
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
    return text;
  } catch {
    return "";
  }
}

function consider(url, method, bodyText, status, responseText) {
  const result = analyzeGeneration({
    url,
    method,
    requestText: bodyText,
    status,
    responseText,
  });
  if (!result.count) return;
  post({
    ids: result.ids,
    reason: result.reason,
    url,
    at: Date.now(),
  });
}

const originalFetch = window.fetch;
if (typeof originalFetch === "function") {
  window.fetch = function patchedFetch(input, init) {
    const url = requestUrl(input, init);
    const method = requestMethod(input, init);
    const run = originalFetch.apply(this, arguments);
    if (!isCompletionUrl(url)) return run;
    const bodyPromise = requestBody(input, init);
    return run.then((response) => {
      Promise.all([bodyPromise, readResponseSample(response)]).then(([bodyText, text]) => {
        consider(url, method, bodyText, response.status, text);
      });
      return response;
    });
  };
}

const originalOpen = XMLHttpRequest.prototype.open;
const originalSend = XMLHttpRequest.prototype.send;

XMLHttpRequest.prototype.open = function patchedOpen(method, url) {
  this.__doubaoQuota = { method: String(method || "GET"), url: String(url || "") };
  return originalOpen.apply(this, arguments);
};

XMLHttpRequest.prototype.send = function patchedSend(body) {
  const meta = this.__doubaoQuota;
  if (meta && isCompletionUrl(meta.url)) {
    meta.body = asText(body);
    this.addEventListener("load", function onLoad() {
      consider(meta.url, meta.method, meta.body, this.status, this.responseText || "");
    });
  }
  return originalSend.apply(this, arguments);
};
