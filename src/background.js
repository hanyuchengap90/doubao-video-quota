import { buildApiUrl, buildHeaders, PATHS, READ_URL_REGEX, ORIGIN } from "./endpoints.js";
import {
  buildCookieHeader,
  cookieApplyUrl,
  cookiesToMap,
  earliestSessionExpiry,
  hasSession,
  parseCookieText,
  pickStoredFields,
} from "./cookies.js";
import { defaultAccountName, parseProfile } from "./profile.js";
import { LEDGER_KEY, presentLedger, recordGeneration, removeAccountLedger } from "./ledger.js";
import { analyzeGeneration, decodeRequestBody, isCompletionUrl } from "./detect.js";

const RULE_ID = 8411;
const MAX_ACCOUNTS = 20;

let chain = Promise.resolve();
let swapActive = 0;

function exclusive(task) {
  const run = chain.then(task, task);
  chain = run.then(
    () => {},
    () => {},
  );
  return run;
}

async function withSwap(task) {
  swapActive += 1;
  try {
    return await task();
  } finally {
    swapActive -= 1;
  }
}

async function loadStore() {
  return chrome.storage.local.get({ accounts: [], quotaCache: {}, [LEDGER_KEY]: {} });
}

function toView(account, ledger) {
  return {
    id: account.id,
    name: account.name,
    screenName: account.screenName || "",
    userId: account.userId || "",
    avatarUrl: account.avatarUrl || "",
    addedAt: account.addedAt,
    sessionExpiresAt: account.sessionExpiresAt || null,
    quota: presentLedger(ledger, account.id),
  };
}

async function state() {
  const { accounts, [LEDGER_KEY]: ledger } = await loadStore();
  return {
    ok: true,
    accounts: accounts.map((account) => toView(account, ledger || {})),
  };
}

const DOUBAO_COOKIE_URLS = [
  "https://www.doubao.com/",
  "https://www.doubao.com/chat/",
  "https://doubao.com/",
];

async function hasHostAccess() {
  try {
    return await chrome.permissions.contains({ origins: ["https://www.doubao.com/*"] });
  } catch {
    return false;
  }
}

async function cookieStoreIds(tabId) {
  try {
    const stores = await chrome.cookies.getAllCookieStores();
    const ids = [];
    if (Number.isInteger(tabId)) {
      const matched = stores.find((store) => store.tabIds?.includes(tabId));
      if (matched?.id) ids.push(matched.id);
    }
    for (const store of stores) {
      if (store.id && !ids.includes(store.id)) ids.push(store.id);
    }
    return ids.length ? ids : [undefined];
  } catch {
    return [undefined];
  }
}

async function getCookies(filter) {
  try {
    return await chrome.cookies.getAll(filter);
  } catch {
    return [];
  }
}

async function collectBrowserCookies(tabUrl, tabId) {
  const storeIds = await cookieStoreIds(tabId);
  const queries = [];
  const urls = [...DOUBAO_COOKIE_URLS];
  if (typeof tabUrl === "string" && /^https?:\/\/([^/]*\.)?doubao\.com\b/i.test(tabUrl)) {
    urls.unshift(tabUrl);
  }
  for (const storeId of storeIds) {
    const store = storeId ? { storeId } : {};
    for (const url of urls) queries.push(getCookies({ url, ...store }));
    queries.push(getCookies({ domain: "doubao.com", ...store }));
    queries.push(getCookies({ domain: "www.doubao.com", ...store }));
    queries.push(getCookies({ domain: "bytedance.com", name: "msToken", ...store }));
  }
  const groups = await Promise.all(queries);
  const seen = new Set();
  const merged = [];
  for (const cookie of groups.flat()) {
    if (!cookie?.name) continue;
    const partition = cookie.partitionKey?.topLevelSite || "";
    const key = [cookie.storeId || "", cookie.domain, cookie.path, cookie.name, partition].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(cookie);
  }
  return merged.map(pickStoredFields).filter(Boolean);
}

async function readBrowserCookies(tabUrl, tabId) {
  return collectBrowserCookies(tabUrl, tabId);
}

function sessionKeys(map) {
  return [map.sessionid, map.sessionid_ss, map.sid_tt].filter(Boolean);
}

function sameSession(left, right) {
  const a = new Set(sessionKeys(left));
  const b = sessionKeys(right);
  return b.some((value) => a.has(value));
}

async function accountForTab(tabId, tabUrl) {
  const cookies = await collectBrowserCookies(tabUrl, tabId);
  const live = cookiesToMap(cookies);
  if (!sessionKeys(live).length) return null;
  const { accounts } = await loadStore();
  return accounts.find((account) => sameSession(cookiesToMap(account.cookies), live)) || null;
}

async function clearSessionCookies() {
  const doubao = await chrome.cookies.getAll({ domain: "doubao.com" });
  const tokens = await chrome.cookies.getAll({ domain: "bytedance.com", name: "msToken" });
  await Promise.all(
    [...doubao, ...tokens].map((cookie) => chrome.cookies.remove({ url: cookieApplyUrl(cookie), name: cookie.name })),
  );
}

async function applyCookies(list) {
  for (const cookie of list || []) {
    const details = {
      url: cookieApplyUrl(cookie),
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path || "/",
      secure: cookie.secure !== false,
      httpOnly: Boolean(cookie.httpOnly),
    };
    if (cookie.expirationDate) details.expirationDate = cookie.expirationDate;
    if (cookie.sameSite && cookie.sameSite !== "unspecified") details.sameSite = cookie.sameSite;
    try {
      await chrome.cookies.set(details);
    } catch {
      /* 某一条写不进去时继续写其余的，避免登录态只恢复一半。 */
    }
  }
}

async function restoreSwapBackup() {
  const stored = await chrome.storage.session.get("cookieSwapBackup");
  if (!Array.isArray(stored.cookieSwapBackup)) return;
  await withSwap(async () => {
    await clearSessionCookies();
    await applyCookies(stored.cookieSwapBackup);
    await chrome.storage.session.remove("cookieSwapBackup");
  });
}

async function installRule(cookies) {
  const header = buildCookieHeader(cookies);
  if (!header) return;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [RULE_ID],
    addRules: [
      {
        id: RULE_ID,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "cookie", operation: "set", value: header },
            { header: "origin", operation: "set", value: ORIGIN },
            { header: "referer", operation: "set", value: `${ORIGIN}/chat/` },
          ],
        },
        condition: {
          regexFilter: READ_URL_REGEX,
          tabIds: [-1],
          requestMethods: ["get", "post"],
        },
      },
    ],
  });
}

async function clearRule() {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE_ID] });
  } catch {
    /* 规则可能已经不在了。 */
  }
}

async function fetchText(url, { method, headers, body, credentials }) {
  const init = {
    method,
    headers,
    credentials,
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  };
  if (body != null) init.body = JSON.stringify(body);
  try {
    const response = await fetch(url, init);
    const text = await response.text();
    return { text, status: response.status };
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
    return { __networkError: true, message: timedOut ? "读取账号资料超时" : "没有连上豆包" };
  }
}

function profileFromPayload(payload) {
  if (!payload || payload.__networkError) {
    return { ok: false, auth: false, message: payload?.message || "没有连上豆包" };
  }
  let body;
  try {
    body = JSON.parse(payload.text || "");
  } catch {
    return { ok: false, auth: false, message: "账号资料不是 JSON" };
  }
  return parseProfile(body, payload.text || "");
}

function profileRequest(cookies) {
  const map = cookiesToMap(cookies);
  return {
    url: buildApiUrl(PATHS.profile, map),
    headers: buildHeaders(map, { json: false }),
  };
}

async function profileViaInclude(cookies) {
  const { url, headers } = profileRequest(cookies);
  return profileFromPayload(await fetchText(url, { method: "GET", headers, credentials: "include" }));
}

async function profileViaHeader(cookies) {
  const { url, headers } = profileRequest(cookies);
  const payload = await exclusive(async () => {
    try {
      await installRule(cookies);
    } catch {
      return { __networkError: true, message: "浏览器不允许扩展改写 Cookie 请求头" };
    }
    try {
      return await fetchText(url, { method: "GET", headers, credentials: "omit" });
    } finally {
      await clearRule();
    }
  });
  return profileFromPayload(payload);
}

async function profileViaSwap(cookies) {
  const { url, headers } = profileRequest(cookies);
  const backup = await readBrowserCookies();
  await chrome.storage.session.set({ cookieSwapBackup: backup });
  try {
    return await withSwap(async () => {
      await clearSessionCookies();
      await applyCookies(cookies);
      return profileFromPayload(await fetchText(url, { method: "GET", headers, credentials: "include" }));
    });
  } finally {
    await withSwap(async () => {
      await clearSessionCookies();
      await applyCookies(backup);
    });
    await chrome.storage.session.remove("cookieSwapBackup");
  }
}

async function sessionFingerprint(sessionid) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sessionid));
  return [...new Uint8Array(digest)].slice(0, 8).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function upsertAccount(cookies, profile) {
  const { accounts } = await loadStore();
  const fingerprint = await sessionFingerprint(cookiesToMap(cookies).sessionid || profile.userId);
  const existing = accounts.find(
    (account) => (profile.userId && account.userId === profile.userId) || account.fingerprint === fingerprint,
  );
  const now = new Date().toISOString();
  const expirySeconds = earliestSessionExpiry(cookies);
  const sessionExpiresAt = expirySeconds ? new Date(expirySeconds * 1000).toISOString() : null;
  if (existing) {
    existing.cookies = cookies;
    existing.userId = profile.userId || existing.userId;
    existing.screenName = profile.screenName || existing.screenName;
    existing.avatarUrl = profile.avatarUrl || existing.avatarUrl;
    existing.updatedAt = now;
    existing.sessionExpiresAt = sessionExpiresAt;
    existing.fingerprint = fingerprint;
    if (!existing.nameCustom) existing.name = defaultAccountName(profile);
    await chrome.storage.local.set({ accounts });
    return { ok: true, updated: true, name: existing.name };
  }
  if (accounts.length >= MAX_ACCOUNTS) {
    return { ok: false, message: "最多保存 20 个账号。先移除一个再添加。" };
  }
  const name = defaultAccountName(profile);
  accounts.push({
    id: crypto.randomUUID(),
    name,
    nameCustom: false,
    screenName: profile.screenName || "",
    userId: profile.userId || "",
    fingerprint,
    avatarUrl: profile.avatarUrl || "",
    cookies,
    addedAt: now,
    updatedAt: now,
    sessionExpiresAt,
  });
  await chrome.storage.local.set({ accounts });
  return { ok: true, updated: false, name };
}

async function importCurrent({ tabUrl, tabId } = {}) {
  await restoreSwapBackup();
  const cookies = await readBrowserCookies(tabUrl, tabId);
  if (!hasSession(cookies)) {
    const allowed = await hasHostAccess();
    if (!cookies.length && !allowed) {
      return {
        ok: false,
        message:
          "扩展还没有读取豆包网站数据的权限，所以看不到登录态。请打开 chrome://extensions，点「豆包视频额度」的「详情」，把「网站访问权限」设为允许 doubao.com（或「在所有网站上」），再回到已登录的豆包页面点导入。",
      };
    }
    if (!cookies.length) {
      return {
        ok: false,
        message:
          "扩展没有读到任何豆包 Cookie。请确认当前窗口打开的是已登录的 doubao.com 页面，刷新后再点导入；或改用「粘贴 Cookie」。",
      };
    }
    return { ok: false, message: "当前浏览器没有豆包登录态。请先打开豆包网页并登录，再回来导入。" };
  }
  let profile = await profileViaInclude(cookies);
  if (!profile.ok) profile = await profileViaHeader(cookies);
  if (!profile.ok) return { ok: false, message: profile.message || "读不到当前账号的资料" };
  const saved = await upsertAccount(cookies, profile);
  if (!saved.ok) return saved;
  const next = await state();
  return {
    ...next,
    message: saved.updated ? `已更新「${saved.name}」的登录态` : `已添加「${saved.name}」`,
  };
}

async function importPasted(text) {
  await restoreSwapBackup();
  if (String(text || "").length > 100000) return { ok: false, message: "Cookie 文本过长" };
  const cookies = parseCookieText(text);
  if (!hasSession(cookies)) {
    return { ok: false, message: "没有找到 sessionid。请粘贴 doubao.com 的 Cookie，而不是密码。" };
  }
  let profile = await profileViaHeader(cookies);
  if (!profile.ok && (profile.auth || /改写 Cookie/.test(profile.message || ""))) {
    profile = await profileViaSwap(cookies);
  }
  if (!profile.ok) return { ok: false, message: profile.message || "这份 Cookie 无法登录" };
  const saved = await upsertAccount(cookies, profile);
  if (!saved.ok) return saved;
  const next = await state();
  return {
    ...next,
    message: saved.updated ? `已更新「${saved.name}」的登录态` : `已添加「${saved.name}」`,
  };
}

async function refreshAccounts(ids) {
  await restoreSwapBackup();
  const { accounts } = await loadStore();
  const targets = Array.isArray(ids) && ids.length ? accounts.filter((account) => ids.includes(account.id)) : accounts;
  const notices = [];
  for (const account of targets) {
    try {
      const profile = await profileViaHeader(account.cookies);
      if (profile.ok) {
        if (profile.userId) account.userId = profile.userId;
        if (profile.screenName) account.screenName = profile.screenName;
        if (profile.avatarUrl) account.avatarUrl = profile.avatarUrl;
        if (!account.nameCustom && profile.screenName) account.name = defaultAccountName(profile);
      } else if (profile.auth) {
        notices.push(`「${account.name}」登录已过期`);
      }
    } catch {
      /* 刷新时资料读失败不影响本地台账数字。 */
    }
  }
  await chrome.storage.local.set({ accounts });
  const next = await state();
  if (notices.length) next.message = notices.join("。");
  return next;
}

async function renameAccount(id, name) {
  const trimmed = String(name || "").trim().slice(0, 40);
  if (!trimmed) return { ok: false, message: "名称不能为空" };
  const { accounts } = await loadStore();
  const account = accounts.find((item) => item.id === id);
  if (!account) return { ok: false, message: "找不到这个账号" };
  account.name = trimmed;
  account.nameCustom = true;
  await chrome.storage.local.set({ accounts });
  return state();
}

async function removeAccount(id) {
  const { accounts, quotaCache, [LEDGER_KEY]: ledger } = await loadStore();
  const next = accounts.filter((account) => account.id !== id);
  if (next.length === accounts.length) return { ok: false, message: "找不到这个账号" };
  delete quotaCache[id];
  await chrome.storage.local.set({
    accounts: next,
    quotaCache,
    [LEDGER_KEY]: removeAccountLedger(ledger, id),
  });
  return state();
}

async function recordObservedGeneration(message, sender) {
  if (swapActive) return { ok: true, recorded: false, ignored: "swap" };
  const tabId = Number.isInteger(sender?.tab?.id) ? sender.tab.id : message.tabId;
  if (!Number.isInteger(tabId) || tabId < 0) return { ok: true, recorded: false, ignored: "no_tab" };
  const tabUrl = sender?.tab?.url || message.tabUrl || "";
  const account = await accountForTab(tabId, tabUrl);
  if (!account) return { ok: true, recorded: false, ignored: "unknown_account" };
  const stored = await chrome.storage.local.get({ [LEDGER_KEY]: {} });
  const result = recordGeneration(stored[LEDGER_KEY], {
    accountId: account.id,
    ids: message.ids,
    at: message.at || Date.now(),
  });
  if (result.recorded) {
    await chrome.storage.local.set({ [LEDGER_KEY]: result.ledger });
  }
  return { ok: true, recorded: result.recorded, remain: result.remain, reason: result.reason };
}

async function handle(message, sender) {
  switch (message?.type) {
    case "getState":
      return state();
    case "refresh":
      return refreshAccounts(message.accountId ? [message.accountId] : null);
    case "importCurrent":
      return importCurrent({ tabUrl: message.tabUrl, tabId: message.tabId });
    case "importCookieText":
      return importPasted(message.text);
    case "rename":
      return renameAccount(message.accountId, message.name);
    case "remove":
      return removeAccount(message.accountId);
    case "openLogin":
      await chrome.tabs.create({ url: `${ORIGIN}/chat/` });
      return { ok: true };
    case "videoGeneration":
      return recordObservedGeneration(message, sender);
    default:
      return { ok: false, message: "不认识的请求" };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handle(message, sender).then(sendResponse, (error) => {
    sendResponse({ ok: false, message: error?.message || "扩展内部出错" });
  });
  return true;
});

const pendingRequests = new Map();

function isExtensionInitiator(details) {
  const initiator = details?.initiator || "";
  return initiator.startsWith("chrome-extension://") || details.tabId < 0;
}

function rememberGenerateRequest(details) {
  if (swapActive || isExtensionInitiator(details) || !isCompletionUrl(details.url)) return;
  pendingRequests.set(details.requestId, {
    url: details.url,
    method: details.method,
    text: decodeRequestBody(details),
    tabId: details.tabId,
    tabUrl: details.originUrl || details.initiator || "",
    at: Date.now(),
  });
}

function finishGenerateRequest(details) {
  const pending = pendingRequests.get(details.requestId);
  pendingRequests.delete(details.requestId);
  if (!pending || swapActive || isExtensionInitiator(details)) return;
  const result = analyzeGeneration({
    url: pending.url,
    method: pending.method,
    requestText: pending.text,
    status: details.statusCode,
    responseText: "",
  });
  // 没有响应体时，只接受旧通道 launch_stage=2 这种从请求就能判断的提交。
  if (!result.count || result.reason !== "samantha_launch") return;
  recordObservedGeneration(
    { ids: result.ids, at: pending.at, tabId: pending.tabId, tabUrl: pending.tabUrl },
    { tab: { id: pending.tabId, url: pending.tabUrl } },
  );
}

try {
  chrome.webRequest.onBeforeRequest.addListener(
    rememberGenerateRequest,
    { urls: ["https://www.doubao.com/*", "https://*.doubao.com/*", "https://doubao.com/*"], types: ["xmlhttprequest"] },
    ["requestBody"],
  );
  chrome.webRequest.onCompleted.addListener(finishGenerateRequest, {
    urls: ["https://www.doubao.com/*", "https://*.doubao.com/*", "https://doubao.com/*"],
    types: ["xmlhttprequest"],
  });
  chrome.webRequest.onErrorOccurred.addListener((details) => {
    pendingRequests.delete(details.requestId);
  }, {
    urls: ["https://www.doubao.com/*", "https://*.doubao.com/*", "https://doubao.com/*"],
    types: ["xmlhttprequest"],
  });
} catch {
  /* 未授予 webRequest 时，内容脚本仍然可以记账。 */
}

restoreSwapBackup();
