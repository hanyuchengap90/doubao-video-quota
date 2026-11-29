import { formatNumber } from "./quota.js";

const list = document.querySelector("#list");
const notice = document.querySelector("#notice");
const refreshButton = document.querySelector("#refresh");
const importButton = document.querySelector("#import-current");
const openButton = document.querySelector("#open-login");
const pasteButton = document.querySelector("#import-paste");
const cookieText = document.querySelector("#cookie-text");

let accounts = [];
const refreshing = new Set();

function send(message) {
  return chrome.runtime.sendMessage(message);
}

const HOST_ORIGINS = [
  "https://www.doubao.com/*",
  "https://*.doubao.com/*",
  "https://doubao.com/*",
  "https://*.bytedance.com/*",
  "https://bytedance.com/*",
];

async function ensureHostAccess() {
  try {
    if (await chrome.permissions.contains({ origins: ["https://www.doubao.com/*"] })) return true;
    return await chrome.permissions.request({ origins: HOST_ORIGINS });
  } catch {
    return false;
  }
}

async function activeDoubaoTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return { tabUrl: tab?.url || "", tabId: tab?.id };
  } catch {
    return {};
  }
}


function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function renderEmpty() {
  const wrap = el("div", "empty");
  wrap.append(el("strong", "", "还没有账号"));
  wrap.append(el("p", "", "先在网页登录豆包，再点「导入当前登录」。"));
  return wrap;
}

function remainLabel(quota) {
  if (!quota) return "尚未查询";
  if (quota.status === "ok" && quota.remainValue != null) {
    const unit = quota.remainUnit ? ` ${quota.remainUnit}` : "";
    return `剩余 ${formatNumber(quota.remainValue)}${unit}`;
  }
  return quota.headline || "尚未查询";
}

function renderCard(account) {
  const quota = account.quota;
  const tone = quota?.tone || "neutral";
  const card = el("article", "card");
  card.dataset.tone = tone;
  if (refreshing.has(account.id) || refreshing.has("*")) card.classList.add("refreshing");

  const head = el("div", "card-head");
  const nameButton = el("button", "name", account.name || "未命名账号");
  nameButton.type = "button";
  nameButton.title = "重命名";
  nameButton.addEventListener("click", () => startRename(head, account, nameButton));
  head.append(nameButton, el("span", "remain", remainLabel(quota)));
  card.append(head);

  const meter = el("div", "meter");
  const fill = document.createElement("span");
  if (quota?.meter != null) {
    fill.style.setProperty("--p", String(Math.min(1, Math.max(0, quota.meter))));
  } else {
    meter.classList.add("unknown");
  }
  meter.append(fill);
  card.append(meter);

  const actions = el("div", "card-actions");
  const one = el("button", "", "刷新");
  one.type = "button";
  one.addEventListener("click", () => refresh(account.id));
  const remove = el("button", "danger", "移除");
  remove.type = "button";
  remove.addEventListener("click", () => confirmRemove(remove, account));
  actions.append(one, remove);
  card.append(actions);
  return card;
}

function startRename(who, account, nameButton) {
  const input = el("input", "name-input");
  input.value = account.name || "";
  input.maxLength = 40;
  nameButton.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const commit = async () => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (!name || name === account.name) {
      render();
      return;
    }
    const response = await send({ type: "rename", accountId: account.id, name });
    apply(response);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") input.blur();
    if (event.key === "Escape") {
      done = true;
      render();
    }
  });
  input.addEventListener("blur", () => {
    who.contains(input) && commit();
  });
}

async function confirmRemove(button, account) {
  if (button.dataset.confirm !== "1") {
    button.dataset.confirm = "1";
    button.textContent = "确认移除";
    return;
  }
  const response = await send({ type: "remove", accountId: account.id });
  if (!response?.ok) {
    setNotice(response?.message || "没有移除", "bad");
    return;
  }
  apply(response);
  setNotice(`已移除「${account.name}」。网页上的登录没有退出。`, "ok");
}

function render() {
  list.replaceChildren();
  if (!accounts.length) list.append(renderEmpty());
  else list.append(...accounts.map(renderCard));
}

function apply(response) {
  if (!response?.ok && response?.message && !response.accounts) {
    setNotice(response.message, "bad");
    return;
  }
  if (response?.accounts) accounts = response.accounts;
  render();
  if (response?.message) setNotice(response.message, "ok");
}

function setNotice(text, kind) {
  notice.textContent = text || "";
  notice.dataset.kind = kind || "";
}

function setBusy(busy) {
  refreshButton.disabled = busy;
  importButton.disabled = busy;
  pasteButton.disabled = busy;
}

async function refresh(accountId) {
  refreshing.add(accountId || "*");
  render();
  setBusy(true);
  try {
    const response = await send(accountId ? { type: "refresh", accountId } : { type: "refresh" });
    apply(response);
  } finally {
    refreshing.clear();
    setBusy(false);
    render();
  }
}

refreshButton.addEventListener("click", () => refresh(null));
importButton.addEventListener("click", async () => {
  setBusy(true);
  setNotice("正在读取当前登录…", "");
  try {
    const allowed = await ensureHostAccess();
    if (!allowed) {
      setNotice(
        "扩展还没有读取豆包网站数据的权限。请打开 chrome://extensions，点「豆包视频额度」的「详情」，把「网站访问权限」设为允许 doubao.com（或「在所有网站上」），再回来导入。",
        "bad",
      );
      return;
    }
    const tab = await activeDoubaoTab();
    apply(await send({ type: "importCurrent", ...tab }));
  } finally {
    setBusy(false);
  }
});
openButton.addEventListener("click", () => send({ type: "openLogin" }));
pasteButton.addEventListener("click", async () => {
  setBusy(true);
  setNotice("正在验证这份 Cookie…", "");
  try {
    const response = await send({ type: "importCookieText", text: cookieText.value });
    apply(response);
    if (response?.ok) cookieText.value = "";
  } finally {
    setBusy(false);
  }
});

const initial = await send({ type: "getState" });
apply(initial);
if (accounts.length) refresh(null);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (!changes.generationLedger && !changes.accounts) return;
  send({ type: "getState" }).then((response) => {
    if (response?.accounts) {
      accounts = response.accounts;
      render();
    }
  });
});

