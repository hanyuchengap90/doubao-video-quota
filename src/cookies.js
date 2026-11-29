/**
 * 会话 Cookie 的解析与拼装。只处理 Cookie，不接受密码。
 */

export const SESSION_COOKIE_NAMES = [
  "sessionid",
  "sessionid_ss",
  "sid_guard",
  "sid_tt",
  "sid_ucp_v1",
  "ssid_ucp_v1",
  "uid_tt",
  "uid_tt_ss",
  "ttwid",
  "odin_tt",
  "s_v_web_id",
  "passport_csrf_token",
  "passport_csrf_token_default",
  "msToken",
  "store-idc",
  "store-country-code",
  "locale",
];

const SESSION_NAME_SET = new Set(SESSION_COOKIE_NAMES);

export function domainFor(name, domain) {
  const trimmed = typeof domain === "string" ? domain.trim().toLowerCase() : "";
  if (name === "msToken") {
    if (trimmed.includes("bytedance.com")) return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
    return ".bytedance.com";
  }
  return trimmed || ".doubao.com";
}

function normalizeRecord(record) {
  const name = String(record.name || "").trim();
  if (!name || record.value == null) return null;
  if (/password|passwd|pwd/i.test(name)) return null;
  const value = String(record.value);
  if (/[\r\n]/.test(name) || /[\r\n]/.test(value)) return null;
  return {
    name,
    value,
    domain: domainFor(name, record.domain),
    path: typeof record.path === "string" && record.path.startsWith("/") ? record.path : "/",
    secure: record.secure !== false,
    httpOnly: Boolean(record.httpOnly),
    expirationDate: Number.isFinite(record.expirationDate) ? record.expirationDate : undefined,
    sameSite: record.sameSite || "unspecified",
  };
}

export function parseCookieText(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const json = JSON.parse(trimmed);
      if (Array.isArray(json)) {
        return json.map(normalizeRecord).filter(Boolean);
      }
      if (json && typeof json === "object") {
        return Object.entries(json)
          .filter(([, value]) => value != null && typeof value !== "object")
          .map(([name, value]) => normalizeRecord({ name, value }))
          .filter(Boolean);
      }
    } catch {
      /* 继续按 Cookie 头解析 */
    }
  }
  const line = trimmed.replace(/^cookie\s*:\s*/i, "").replace(/\r?\n/g, "; ");
  const records = [];
  for (const part of line.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    const record = normalizeRecord({ name, value });
    if (record) records.push(record);
  }
  return records;
}

export function cookiesToMap(list) {
  const map = {};
  for (const cookie of list || []) {
    if (cookie && cookie.name && cookie.value != null) map[cookie.name] = String(cookie.value);
  }
  return map;
}

export function buildCookieHeader(list) {
  const map = new Map();
  for (const cookie of list || []) {
    if (!cookie?.name || cookie.value == null) continue;
    const name = String(cookie.name);
    const value = String(cookie.value);
    if (/[\r\n]/.test(name) || /[\r\n]/.test(value)) continue;
    map.set(name, value);
  }
  if (map.has("sessionid") && !map.has("sessionid_ss")) {
    map.set("sessionid_ss", map.get("sessionid"));
  }
  const preferred = SESSION_COOKIE_NAMES.filter((name) => map.has(name));
  const extras = [...map.keys()].filter((name) => !SESSION_NAME_SET.has(name) && map.get(name).length <= 512);
  const names = [...preferred, ...extras];
  let header = "";
  for (const name of names) {
    const piece = `${name}=${map.get(name)}`;
    if (header.length + piece.length + 2 > 3800) break;
    header = header ? `${header}; ${piece}` : piece;
  }
  return header;
}

const LOGIN_COOKIE_NAMES = new Set([
  "sessionid",
  "sessionid_ss",
  "sid_tt",
  "sid_guard",
  "uid_tt",
  "uid_tt_ss",
  "sid_ucp_v1",
  "ssid_ucp_v1",
]);

export function hasSession(list) {
  return (list || []).some((cookie) => LOGIN_COOKIE_NAMES.has(cookie.name) && cookie.value);
}

export function earliestSessionExpiry(list) {
  const names = new Set(["sessionid", "sessionid_ss", "sid_tt", "sid_guard"]);
  let min = null;
  for (const cookie of list || []) {
    if (!names.has(cookie.name) || !Number.isFinite(cookie.expirationDate)) continue;
    if (min == null || cookie.expirationDate < min) min = cookie.expirationDate;
  }
  return min;
}

export function cookieApplyUrl(cookie) {
  const host = String(cookie.domain || "www.doubao.com").replace(/^\./, "");
  return `https://${host}/`;
}

export function pickStoredFields(cookie) {
  return normalizeRecord(cookie);
}
