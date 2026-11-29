/**
 * 把豆包「视频额度」响应整理成弹窗用的结构。
 *
 * 不发明数字：解析不到就标成未识别，并列出响应里真正出现的数字字段。
 *
 * 证据（本仓库没有登录态，登录后的正文没有在这里复现）：
 * 1. POST /samantha/video/query_video_gen_info  body {}
 *    2026-11-28 未登录实测：HTTP 200，code 710012001「登录已过期」。
 *    公开逆向记录（2026-10）写这个接口在登录后给出
 *    remain_count、has_generating_task、is_beta_user。总量和重置时间
 *    没有第二份独立样例，所以只有响应里真有这些字段才显示。
 * 2. POST /alice/commerce/sale/subscription/quota/summary/
 *    官方视频消耗的是积分，不是「还能生成几次」。这个接口就是积分/额度
 *    窗口的来源。会各请求一次 { "product_lines": ["video"] } 和空正文 {}，
 *    再合并窗口：只筛 video 时，免费账号有时给不出积分池；用单数
 *    product_line 时服务端会静默返回空结构。
 *    2026-11-28 未登录实测同样返回 710012001。
 *    登录后的两种形状都来自独立客户端的实测，不是猜测：
 *    - 2026-09 标准套餐样例：data.window_limit_section.window_limit_groups[]
 *      .window_limits[] 里有 used_percent（0–100）、window_type
 *      （1 总额度，2 当前周期）、start_time/end_time（毫秒）。
 *    - 2026-11 网页/工作客户端：window_limits[] 里是带千分位的
 *      total_amount、used_amount，窗口名如「活动赠送额度」「月度额度」。
 *      没有现成的 remaining，剩余 = total - used，且不小于 0。
 *      这是官方「我的-积分」同一类数字，优先作为弹窗主数字。
 * 3. POST /alice/commerce/sale/subscription/overview/
 *    同一套正文。用于套餐名，不是额度本身。
 *
 * 判断顺序：额度摘要窗口（积分/用量）优先；只有摘要里没有可用数字时，
 * 才回退到 query_video_gen_info 的 remain_count（显示为「次」）。
 * remain_count 不是官方积分余额，可能和实际可消耗额度不一致。
 */

const REMAIN_KEYS = [
  "remain_count",
  "remaining_count",
  "left_count",
  "rest_count",
  "available_count",
  "remain_quota",
  "left_quota",
  "remaining_quota",
  "remain",
  "remaining",
];
const TOTAL_KEYS = [
  "total_count",
  "max_count",
  "limit_count",
  "all_count",
  "total_quota",
  "quota_total",
  "total",
];
const RESET_KEYS = ["reset_time", "next_reset_time", "reset_at", "refresh_time"];
const END_KEYS = ["expire_time", "expired_at", "end_time", "expire_at"];
const AMOUNT_REMAIN_KEYS = ["remain_amount", "remaining_amount", "left_amount", "available_amount", "balance"];
const NAME_KEYS = ["window_name", "name", "title", "display_name", "quota_name", "limit_name"];
const IGNORE_GROUP = new Set(["general", "default", "video", "all", "common", "unknown", ""]);

const TYPE_LABELS = {
  1: "总额度",
  2: "当前周期",
  4: "套餐额度",
};

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

export function isAuthFailure(body) {
  if (!asObject(body)) return false;
  const code = body.code ?? body.error?.code ?? body.data?.error_code;
  if (code === 710012001) return true;
  const text = `${body.msg || ""} ${body.message || ""} ${body.error?.message || ""} ${body.data?.description || ""}`;
  if (code === 13 && /登录|过期|login/i.test(text)) return true;
  return /登录已过期|login invalid|会话过期/.test(text);
}

function authText(body) {
  return body?.error?.message || body?.data?.description || body?.msg || body?.message || "登录已过期，请重新登录";
}

function callState(body) {
  if (body == null) return { kind: "missing" };
  if (body.__networkError) return { kind: "network", message: body.message || "没有连上豆包" };
  if (isAuthFailure(body)) return { kind: "auth", message: authText(body) };
  const code = body.code ?? body.error?.code;
  if (code != null && Number(code) !== 0) {
    return {
      kind: "business",
      message: body.msg || body.error?.message || body.message || `接口返回错误 ${code}`,
      body,
    };
  }
  return { kind: "ok", body };
}

export function parseAmount(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const cleaned = value.replace(/[,，\s]/g, "");
    if (!cleaned) return null;
    const number = Number(cleaned);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

export function formatNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  const rounded = Math.abs(number - Math.round(number)) < 1e-6 ? Math.round(number) : Math.round(number * 10) / 10;
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 }).format(rounded);
}

export function formatPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  const rounded = Math.round(number * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatBeijing(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return "";
  const millis = number < 1e12 ? number * 1000 : number;
  const date = new Date(millis);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function firstKey(source, keys) {
  for (const key of keys) {
    if (source[key] != null && source[key] !== "") return { key, value: source[key] };
  }
  return null;
}

function findKeyed(node, keys, depth = 0, seen = new Set()) {
  if (!node || typeof node !== "object" || depth > 6 || seen.has(node)) return null;
  seen.add(node);
  if (!Array.isArray(node)) {
    const hit = firstKey(node, keys);
    if (hit && parseAmount(hit.value) != null) return { ...hit, amount: parseAmount(hit.value) };
  }
  const entries = Array.isArray(node) ? node.entries() : Object.entries(node);
  for (const [, value] of entries) {
    const found = findKeyed(value, keys, depth + 1, seen);
    if (found) return found;
  }
  return null;
}

function findBoolean(node, key, depth = 0, seen = new Set()) {
  if (!node || typeof node !== "object" || depth > 6 || seen.has(node)) return null;
  seen.add(node);
  if (!Array.isArray(node) && Object.prototype.hasOwnProperty.call(node, key)) {
    const value = node[key];
    if (typeof value === "boolean") return value;
    if (value === 0 || value === 1 || value === "0" || value === "1") return value === 1 || value === "1";
  }
  const entries = Array.isArray(node) ? node.entries() : Object.entries(node);
  for (const [, value] of entries) {
    const found = findBoolean(value, key, depth + 1, seen);
    if (found != null) return found;
  }
  return null;
}

function labelFrom(source) {
  const named = firstKey(source, NAME_KEYS);
  if (named && typeof named.value === "string" && named.value.trim()) return named.value.trim();
  return "";
}

function unitFrom(label, source) {
  const explicit = source?.unit || source?.amount_unit || source?.quota_unit;
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
  if (label.includes("次")) return "次";
  if (label.includes("积分") || (label.includes("额度") && !label.includes("次"))) return "积分";
  return "";
}

function dedupeWindows(windows) {
  const out = [];
  const seen = new Set();
  for (const window of windows) {
    const key = [
      window.label,
      window.windowType,
      window.remain,
      window.total,
      window.usedPercent,
      window.resetAt,
      window.endAt,
    ].join("\0");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(window);
  }
  return out;
}

function windowsFrom(state) {
  return state.kind === "ok" ? collectWindows(state.body?.data ?? state.body) : [];
}

function collectWindows(root) {
  const windows = [];
  const seen = new Set();
  function visit(node, parentLabel) {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node.window_limits)) {
      const groupLabel = labelFrom(node) || (IGNORE_GROUP.has(String(node.feature_group || "").toLowerCase()) ? "" : String(node.feature_group || ""));
      for (const limit of node.window_limits) {
        if (!limit || typeof limit !== "object") continue;
        const label = labelFrom(limit) || groupLabel || TYPE_LABELS[Number(limit.window_type)] || "额度窗口";
        const total = parseAmount(limit.total_amount ?? limit.total_quota ?? limit.quota);
        const used = parseAmount(limit.used_amount ?? limit.used_quota);
        const explicitRemain = firstKey(limit, AMOUNT_REMAIN_KEYS);
        let remain = explicitRemain ? parseAmount(explicitRemain.value) : null;
        if (remain == null && total != null && used != null) remain = Math.max(0, total - used);
        const usedPercent = parseAmount(limit.used_percent);
        const reset = firstKey(limit, RESET_KEYS);
        const end = firstKey(limit, END_KEYS);
        windows.push({
          label,
          unit: unitFrom(label, limit) || unitFrom(groupLabel, node),
          remain,
          total,
          usedPercent,
          windowType: Number(limit.window_type) || 0,
          exhausted: Boolean(limit.usage_exhausted),
          resetAt: reset ? parseAmount(reset.value) : null,
          endAt: end ? parseAmount(end.value) : null,
        });
      }
    }
    const entries = Array.isArray(node) ? node.entries() : Object.entries(node);
    for (const [key, value] of entries) {
      if (key === "window_limits") continue;
      visit(value, parentLabel);
    }
  }
  visit(root, "");
  return windows;
}

function videoCounts(body) {
  const root = asObject(body?.data) || asObject(body) || {};
  const remain = findKeyed(root, REMAIN_KEYS);
  const total = findKeyed(root, TOTAL_KEYS);
  const reset = findKeyed(root, RESET_KEYS);
  const end = findKeyed(root, END_KEYS);
  return {
    remain: remain?.amount ?? null,
    total: total?.amount ?? null,
    resetAt: reset?.amount ?? null,
    endAt: end?.amount ?? null,
    generating: findBoolean(root, "has_generating_task"),
    beta: findBoolean(root, "is_beta_user"),
  };
}

function planName(body) {
  const data = asObject(body?.data);
  if (!data) return null;
  const current = asObject(data.current_subscription);
  const display = asObject(current?.display);
  const named = display?.short_name || display?.product_name || data.membership_display_name;
  if (typeof named === "string" && named.trim()) return named.trim();
  const member = asObject(data.member_info);
  if (member && member.hasActiveSubscription === false) return "未订阅";
  return null;
}

function sectionExhausted(body) {
  let exhausted = false;
  const seen = new Set();
  function visit(node) {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (!Array.isArray(node) && node.usage_exhausted === true) exhausted = true;
    for (const value of Object.values(node)) visit(value);
  }
  visit(body?.data);
  return exhausted;
}

const FIELD_KEY = /remain|total|used|quota|count|limit|amount|percent|credit|balance|reset|expire|end_time|start_time|window/i;
const SKIP_FIELD = new Set(["code", "error_code", "status_code", "user_id", "app_id"]);

function collectFields(label, body) {
  const fields = [];
  const seen = new Set();
  function visit(node, path, depth) {
    if (fields.length >= 10 || !node || typeof node !== "object" || depth > 6 || seen.has(node)) return;
    seen.add(node);
    const entries = Array.isArray(node) ? node.entries() : Object.entries(node);
    for (const [key, value] of entries) {
      const name = String(key);
      if (SKIP_FIELD.has(name)) continue;
      const next = path ? `${path}.${name}` : name;
      if (!Array.isArray(node) && FIELD_KEY.test(name)) {
        const amount = parseAmount(value);
        if (amount != null) {
          fields.push({ path: `${label}.${next}`, value: formatNumber(amount) });
          if (fields.length >= 10) return;
        }
      }
      if (value && typeof value === "object") visit(value, next, depth + 1);
    }
  }
  visit(body?.data ?? body, "", 0);
  return fields;
}

function meterOf(remain, total, usedPercent) {
  if (remain != null && total != null && total > 0) return Math.min(1, Math.max(0, remain / total));
  if (usedPercent != null) return Math.min(1, Math.max(0, 1 - usedPercent / 100));
  return null;
}

function windowLine(window) {
  const bits = [];
  if (window.remain != null && window.total != null) {
    const unit = window.unit ? ` ${window.unit}` : "";
    bits.push(`剩余 ${formatNumber(window.remain)} / 共 ${formatNumber(window.total)}${unit}`);
  } else if (window.remain != null) {
    bits.push(`剩余 ${formatNumber(window.remain)}${window.unit ? ` ${window.unit}` : ""}`);
  }
  if (window.usedPercent != null) bits.push(`已用 ${formatPercent(window.usedPercent)}%`);
  if (window.exhausted) bits.push("已用尽");
  let extra = "";
  if (window.resetAt) extra = `重置于 ${formatBeijing(window.resetAt)}（北京时间）`;
  else if (window.endAt) {
    extra = `${window.windowType === 2 ? "周期结束于" : "截止"} ${formatBeijing(window.endAt)}（北京时间）`;
  }
  return {
    label: window.label,
    value: bits.join(" · ") || "接口没有给出数量",
    extra,
  };
}

function sharedUnit(windows) {
  const units = [...new Set(windows.map((window) => window.unit))];
  return units.length === 1 ? units[0] : "";
}

function amountHeadline(window, summed) {
  const unit = window.unit ? ` ${window.unit}` : "";
  const headline = `剩余 ${formatNumber(window.remain)}${unit}`.trim();
  let subline = "";
  if (window.total != null) {
    subline = `共 ${formatNumber(window.total)}${unit}`.trim();
    if (window.label && !summed) subline += ` · ${window.label}`;
  } else if (window.label) {
    subline = `${window.label} · 接口没有返回总量`;
  } else {
    subline = "接口没有返回总量";
  }
  return {
    headline,
    subline,
    meter: meterOf(window.remain, window.total, window.usedPercent),
    remainValue: window.remain,
    remainUnit: window.unit || (summed ? "" : "额度"),
    additive: true,
  };
}

function headlineFromWindows(windows) {
  const amountWindows = windows.filter((window) => window.remain != null);
  if (amountWindows.length === 0) {
    const withPercent = windows.filter((window) => window.usedPercent != null);
    if (withPercent.length === 0) return null;
    const worst = withPercent.reduce((best, window) => (window.usedPercent > best.usedPercent ? window : best));
    const remainRatio = Math.max(0, 100 - worst.usedPercent);
    return {
      headline: worst.exhausted || worst.usedPercent >= 100 ? "额度已用尽" : `已用 ${formatPercent(worst.usedPercent)}%`,
      subline: `剩余比例约 ${formatPercent(remainRatio)}% · 接口给的是用量比例，不是剩余次数`,
      meter: meterOf(null, null, worst.usedPercent),
      remainValue: null,
      remainUnit: null,
      additive: false,
    };
  }
  const generic = new Set(["总额度", "当前周期", "套餐额度", "额度窗口"]);
  const samePool =
    amountWindows.length <= 2 &&
    amountWindows.every((window) => generic.has(window.label)) &&
    amountWindows.some((window) => window.windowType === 1) &&
    amountWindows.some((window) => window.windowType === 2);
  if (samePool) {
    const rolling = amountWindows.find((window) => window.windowType === 2) || amountWindows[0];
    return amountHeadline(rolling, false);
  }
  if (amountWindows.length === 1) return amountHeadline(amountWindows[0], false);
  const unit = sharedUnit(amountWindows);
  const remain = amountWindows.reduce((sum, window) => sum + window.remain, 0);
  const totals = amountWindows.every((window) => window.total != null)
    ? amountWindows.reduce((sum, window) => sum + window.total, 0)
    : null;
  return {
    headline: `剩余 ${formatNumber(remain)}${unit ? ` ${unit}` : ""}`,
    subline: `${amountWindows.length} 个窗口合计${totals != null ? ` · 共 ${formatNumber(totals)}${unit ? ` ${unit}` : ""}` : ""}，分项见下方`,
    meter: meterOf(remain, totals, null),
    remainValue: remain,
    remainUnit: unit,
    additive: true,
  };
}

function toneFor({ remain, total, usedPercent, exhausted }) {
  if (exhausted || remain === 0 || (usedPercent != null && usedPercent >= 100)) return "bad";
  if (total != null && total > 0 && remain != null && remain / total <= 0.2) return "low";
  if (usedPercent != null && usedPercent >= 80) return "low";
  return "ok";
}

function worseTone(left, right) {
  const rank = { ok: 0, low: 1, bad: 2 };
  return rank[right] > rank[left] ? right : left;
}

export function interpretQuota({ summary, summaryAll, videoInfo, overview, overviewAll } = {}) {
  const summaryState = callState(summary);
  const summaryAllState = callState(summaryAll);
  const videoState = callState(videoInfo);
  const overviewState = callState(overview);
  const overviewAllState = callState(overviewAll);
  const footnotes = [];

  const quotaStates = [summaryState, summaryAllState, videoState].filter((state) => state.kind !== "missing");
  const checked = quotaStates.length ? quotaStates : [summaryState, videoState];
  if (checked.every((state) => state.kind === "network")) {
    return blank("error", "warn", "没有连上豆包", summaryState.message || summaryAllState.message || videoState.message, footnotes);
  }
  if (checked.every((state) => state.kind === "auth" || state.kind === "missing")) {
    const message = summaryState.message || summaryAllState.message || videoState.message || "登录已过期，请重新登录";
    return blank("auth", "warn", "登录已过期", message, [
      "在网页重新登录这个账号，再点「导入当前登录」覆盖它。扩展里的其他账号还会留着。",
    ]);
  }

  for (const state of checked) {
    if (state.kind === "business" && state.message) footnotes.push(state.message);
    if (state.kind === "auth") footnotes.push("有一个额度接口拒绝了这份登录态，另一个接口的结果仍然显示在上面。");
    if (state.kind === "network" && state.message) footnotes.push(state.message);
  }

  const counts = videoState.kind === "ok" ? videoCounts(videoState.body) : {
    remain: null,
    total: null,
    resetAt: null,
    endAt: null,
    generating: null,
    beta: null,
  };
  const windows = dedupeWindows([...windowsFrom(summaryState), ...windowsFrom(summaryAllState)]);
  const summaryOk = summaryState.kind === "ok" || summaryAllState.kind === "ok";
  const exhausted = summaryOk && (sectionExhausted(summaryState.body) || sectionExhausted(summaryAllState.body)) && windows.length === 0 && counts.remain == null;
  const plan = (overviewState.kind === "ok" && planName(overviewState.body)) || (overviewAllState.kind === "ok" && planName(overviewAllState.body)) || null;
  const badges = [];
  if (counts.generating) badges.push("有视频正在生成");
  if (counts.beta) badges.push("内测资格");
  if (exhausted) badges.push("额度已用尽");

  const hasCount = counts.remain != null;
  const windowHead = headlineFromWindows(windows);
  const hasWindow = windowHead != null;

  if (!hasCount && !hasWindow && !exhausted) {
    const fields = [
      ...(videoState.kind === "ok" ? collectFields("视频次数接口", videoState.body) : []),
      ...(summaryState.kind === "ok" ? collectFields("额度摘要接口", summaryState.body) : []),
      ...(summaryAllState.kind === "ok" ? collectFields("额度摘要接口", summaryAllState.body) : []),
    ].slice(0, 10);
    const recognizedNothing = quotaStates.some((state) => state.kind === "ok");
    if (!recognizedNothing) {
      return blank("error", "warn", "没有读到额度", footnotes[0] || "两个额度接口都没有成功", footnotes);
    }
    return {
      status: "unrecognized",
      tone: "neutral",
      headline: "没有读到额度数字",
      subline: fields.length
        ? "接口有响应，但字段和目前的解析不一致。下面是响应里的数字，可按 src/quota.js 补上。"
        : "接口有响应，但没有额度数字。免费账号可能暂时没有视频额度，或返回结构已变。",
      meter: null,
      badges,
      plan,
      windows: [],
      fields,
      footnotes: unique(footnotes),
      remainValue: null,
      remainUnit: null,
      additive: false,
      message: null,
    };
  }

  let headline;
  let subline;
  let meter;
  let remainValue = null;
  let remainUnit = null;
  let additive = false;
  let tone = "ok";

  if (hasWindow) {
    headline = windowHead.headline;
    subline = windowHead.subline;
    meter = windowHead.meter;
    remainValue = windowHead.remainValue;
    remainUnit = windowHead.remainUnit;
    additive = windowHead.additive;
    const worstPercent = windows.reduce((max, window) => Math.max(max, window.usedPercent ?? -1), -1);
    const worstRemain = windows.reduce((min, window) => (window.remain == null ? min : Math.min(min, window.remain)), Infinity);
    tone = toneFor({
      remain: Number.isFinite(worstRemain) ? worstRemain : null,
      total: null,
      usedPercent: worstPercent >= 0 ? worstPercent : null,
      exhausted: windows.some((window) => window.exhausted),
    });
  } else if (exhausted) {
    headline = "额度已用尽";
    subline = "额度摘要标记了 usage_exhausted，没有附带剩余次数";
    meter = 0;
    tone = "bad";
  } else {
    const unit = "次";
    headline = `剩余 ${formatNumber(counts.remain)} ${unit}`;
    subline = counts.total != null ? `共 ${formatNumber(counts.total)} ${unit}` : "接口没有返回总次数";
    if (counts.resetAt) subline += ` · 重置于 ${formatBeijing(counts.resetAt)}（北京时间）`;
    else if (counts.endAt) subline += ` · 截止 ${formatBeijing(counts.endAt)}（北京时间）`;
    meter = meterOf(counts.remain, counts.total, null);
    remainValue = counts.remain;
    remainUnit = unit;
    additive = true;
    tone = toneFor({ remain: counts.remain, total: counts.total, usedPercent: null, exhausted: false });
  }

  return {
    status: "ok",
    tone,
    headline,
    subline,
    meter,
    badges,
    plan,
    windows: windows.map(windowLine).filter((line) => line.value),
    fields: [],
    footnotes: unique(footnotes),
    remainValue,
    remainUnit,
    additive,
    message: null,
  };
}

function unique(list) {
  return [...new Set(list.filter(Boolean))];
}

function blank(status, tone, headline, subline, footnotes) {
  return {
    status,
    tone,
    headline,
    subline: subline || "",
    meter: null,
    badges: [],
    plan: null,
    windows: [],
    fields: [],
    footnotes: unique(footnotes),
    remainValue: null,
    remainUnit: null,
    additive: false,
    message: subline || null,
  };
}
