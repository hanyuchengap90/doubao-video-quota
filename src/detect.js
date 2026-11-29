/**
 * 判断一次网络请求是否是「用户在本页真正开始了视频生成」。
 *
 * 依据公开逆向记录（sanshidi/doubao-web-mcp 等，2026-10）：
 * - 官方网页走 POST /chat/completion，chat_ability.ability_type = 17 为视频；
 *   有时先回「视频生成参数确认」卡，用户再发「确认」后才真正提交，
 *   成功响应里会出现「视频生成已提交」/「视频生成中」。
 * - 旧通道 POST /samantha/chat/completion，content_type 2020、skill_type 17，
 *   且 completion_option.launch_stage = 2 才会进入生成；0/1 只是追问参数。
 *
 * 这里只识别，不发起生成。额度查询、会话列表、轮询、登录失败都不计数。
 */

const VIDEO_ABILITY = 17;
const VIDEO_CONTENT_TYPE = 2020;
const CONFIRM_CARD = /视频生成参数确认/;
const SUBMITTED = /视频生成已提交|视频生成中/;
const AUTH_FAIL = /登录已过期|login invalid|会话过期/;
const ERROR_CODES = new Set([
  710012001, // 登录过期
  710022002, // 频控
  710022004, // 验证码
  710020702, // 会话续接失败
]);

export const COMPLETION_PATHS = ["/chat/completion", "/samantha/chat/completion"];

export function toMillisNow(at) {
  if (typeof at === "number" && Number.isFinite(at)) return at;
  if (at instanceof Date) return at.getTime();
  if (typeof at === "string") {
    const parsed = Date.parse(at);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

export function pathnameOf(url) {
  try {
    const parsed = new URL(String(url || ""), "https://www.doubao.com");
    return parsed.pathname.replace(/\/+$/, "") || "/";
  } catch {
    return "";
  }
}

export function isDoubaoHost(url) {
  try {
    const host = new URL(String(url || ""), "https://www.doubao.com").hostname.toLowerCase();
    return host === "doubao.com" || host.endsWith(".doubao.com");
  } catch {
    return false;
  }
}

export function isCompletionUrl(url) {
  if (!isDoubaoHost(url)) return false;
  const path = pathnameOf(url);
  return path === "/chat/completion" || path === "/samantha/chat/completion";
}

export function isIgnoredUrl(url) {
  if (!isDoubaoHost(url)) return true;
  const path = pathnameOf(url);
  return (
    path.includes("/query_video_gen_info") ||
    path.includes("/quota/summary") ||
    path.includes("/subscription/overview") ||
    path.includes("/passport/account/info") ||
    path.includes("/latest_messagelist") ||
    path.includes("/conversation/list") ||
    path.includes("/get_play_info") ||
    path.includes("/mget_play_status") ||
    path.includes("/async/stream") ||
    path.includes("/async/chunk_stream") ||
    path.includes("/get_item_conf")
  );
}

export function parseJson(text) {
  if (text && typeof text === "object" && !Array.isArray(text)) return text;
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const start = trimmed.search(/[{\[]/);
  if (start < 0) return null;
  try {
    return JSON.parse(trimmed.slice(start));
  } catch {
    return null;
  }
}

function maybeParse(value) {
  if (typeof value === "string") {
    const parsed = parseJson(value);
    return parsed ?? value;
  }
  return value;
}

function walk(node, visit, depth = 0, seen = new Set()) {
  if (!node || typeof node !== "object" || depth > 8 || seen.has(node)) return;
  seen.add(node);
  visit(node);
  const values = Array.isArray(node) ? node : Object.values(node);
  for (const value of values) {
    const next = maybeParse(value);
    if (next && typeof next === "object") walk(next, visit, depth + 1, seen);
  }
}

function collect(node) {
  const found = {
    abilityType: null,
    contentType: null,
    skillType: null,
    launchStage: null,
    localMessageId: null,
    uniqueKey: null,
    taskIds: [],
    conversationId: null,
    hasVideoFields: false,
    needCreateConversation: null,
  };
  walk(node, (obj) => {
    if (obj.ability_type != null && found.abilityType == null) found.abilityType = Number(obj.ability_type);
    if (obj.content_type != null && found.contentType == null) found.contentType = Number(obj.content_type);
    if (obj.skill_type != null && found.skillType == null) found.skillType = Number(obj.skill_type);
    if (obj.skill && obj.skill.skill_type != null && found.skillType == null) {
      found.skillType = Number(obj.skill.skill_type);
    }
    if (obj.launch_stage != null && found.launchStage == null) found.launchStage = Number(obj.launch_stage);
    if (obj.local_message_id && !found.localMessageId) found.localMessageId = String(obj.local_message_id);
    if (obj.unique_key && !found.uniqueKey) found.uniqueKey = String(obj.unique_key);
    if (obj.conversation_id && !found.conversationId) found.conversationId = String(obj.conversation_id);
    if (obj.need_create_conversation != null && found.needCreateConversation == null) {
      found.needCreateConversation = Boolean(obj.need_create_conversation);
    }
    if (obj["video-model"] != null || obj["video-duration"] != null || obj["video-ratio"] != null) {
      found.hasVideoFields = true;
    }
    if (obj.model && typeof obj.model === "string" && /seedance|video/i.test(obj.model)) {
      found.hasVideoFields = true;
    }
    for (const key of ["id", "task_id", "taskId", "vid"]) {
      if (obj.async_task && obj.async_task[key]) found.taskIds.push(String(obj.async_task[key]));
    }
    if (obj.async_task?.id) found.taskIds.push(String(obj.async_task.id));
    if (obj.task_id) found.taskIds.push(String(obj.task_id));
    if (obj.taskId) found.taskIds.push(String(obj.taskId));
  });
  return found;
}

export function fallbackEventId(text) {
  const input = String(text || "");
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `body:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function extractEventIds(requestText, responseText) {
  const request = collect(parseJson(requestText) || {});
  const response = collect(parseJson(responseText) || {});
  const ids = [];
  for (const id of response.taskIds) ids.push(`task:${id}`);
  if (request.localMessageId) ids.push(`msg:${request.localMessageId}`);
  if (request.uniqueKey) ids.push(`key:${request.uniqueKey}`);
  if (!ids.length && request.conversationId) {
    // 会话 ID 本身会复用，不能单独当作一次生成的稳定 ID。
  }
  if (!ids.length) ids.push(fallbackEventId(String(requestText || "")));
  const seen = new Set();
  return ids.filter((id) => {
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function responseLooksAuthOrError(status, responseText) {
  if (Number(status) && (status < 200 || status >= 300)) return true;
  const text = String(responseText || "");
  if (AUTH_FAIL.test(text)) return true;
  if (/\bSTREAM_ERROR\b/.test(text)) return true;
  if (/"unavailable_reason"/.test(text)) return true;
  const json = parseJson(text);
  if (json && typeof json === "object") {
    const code = json.code ?? json.error?.code ?? json.error_code ?? json.data?.error_code;
    if (code != null && Number(code) !== 0) return true;
    if (ERROR_CODES.has(Number(code))) return true;
  }
  // SSE 里可能夹着业务错误码
  if (/"error_code"\s*:\s*(?!0\b)\d+/.test(text) || /"code"\s*:\s*7100\d+/.test(text)) return true;
  return false;
}

function isSamanthaVideoLaunch(fields) {
  const videoish =
    fields.contentType === VIDEO_CONTENT_TYPE ||
    fields.skillType === VIDEO_ABILITY ||
    fields.hasVideoFields;
  if (!videoish) return false;
  if (fields.launchStage != null && fields.launchStage !== 2) return false;
  return fields.launchStage === 2;
}

function isNewVideoAbility(fields) {
  return fields.abilityType === VIDEO_ABILITY;
}

function hasSubmittedSignal(text) {
  return SUBMITTED.test(String(text || ""));
}

function hasConfirmCard(text) {
  return CONFIRM_CARD.test(String(text || ""));
}

export function hasDecisionSignal(responseText) {
  const text = String(responseText || "");
  return (
    hasSubmittedSignal(text) ||
    hasConfirmCard(text) ||
    AUTH_FAIL.test(text) ||
    /\bSTREAM_ERROR\b/.test(text) ||
    /"unavailable_reason"/.test(text) ||
    /"error_code"\s*:\s*(?!0\b)\d+/.test(text) ||
    /视频生成参数/.test(text)
  );
}

/**
 * 综合请求与成功响应，决定要不要记一次生成。
 */
export function analyzeGeneration({ url, method, requestText, status, responseText } = {}) {
  const verb = String(method || "POST").toUpperCase();
  if (verb !== "POST") return { count: false, ids: [], reason: "method" };
  if (isIgnoredUrl(url) || !isCompletionUrl(url)) {
    return { count: false, ids: [], reason: "url" };
  }
  if (responseLooksAuthOrError(status, responseText)) {
    return { count: false, ids: extractEventIds(requestText, responseText), reason: "error" };
  }
  const fields = collect(parseJson(requestText) || {});
  const bodyText = String(responseText || "");
  const ids = extractEventIds(requestText, responseText);

  if (hasConfirmCard(bodyText) && !hasSubmittedSignal(bodyText)) {
    return { count: false, ids, reason: "confirm_card" };
  }
  if (hasSubmittedSignal(bodyText)) {
    return { count: true, ids, reason: "submitted" };
  }
  if (isSamanthaVideoLaunch(fields)) {
    return { count: true, ids, reason: "samantha_launch" };
  }
  if (isNewVideoAbility(fields)) {
    // 没有「已提交」也没有确认卡：可能是网页一次点发生成。
    // 仅在响应看起来已成功（有 ACK / code 0 文本）时计数，避免空响应误计。
    if (bodyText.includes("SSE_ACK") || bodyText.includes("STREAM_CHUNK") || /"code"\s*:\s*0\b/.test(bodyText)) {
      return { count: true, ids, reason: "ability_success" };
    }
    return { count: false, ids, reason: "ability_pending" };
  }
  return { count: false, ids, reason: "not_video" };
}

export function decodeRequestBody(details) {
  const body = details?.requestBody;
  if (!body) return "";
  if (Array.isArray(body.raw)) {
    const parts = [];
    for (const part of body.raw) {
      if (!part?.bytes) continue;
      parts.push(new TextDecoder().decode(part.bytes));
    }
    return parts.join("");
  }
  if (body.formData) {
    try {
      return JSON.stringify(body.formData);
    } catch {
      return "";
    }
  }
  return "";
}
