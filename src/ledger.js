/**
 * 每个导入账号每天 3 次的本地台账。
 * 日界是 Asia/Shanghai（北京时间）零点。剩余次数 = max(0, 3 - 当日已记录次数)。
 * 不使用接口里的 remain_count 或积分窗口作为显示余额。
 */

import { formatNumber } from "./quota.js";

export const DAILY_CAP = 3;
export const TIMEZONE = "Asia/Shanghai";
export const LEDGER_KEY = "generationLedger";
const RETAIN_DAYS = 14;

export function shanghaiDateKey(at = Date.now()) {
  const millis = toMillis(at);
  if (!Number.isFinite(millis)) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(millis));
}

export function remainingUses(usedToday, cap = DAILY_CAP) {
  const used = Number(usedToday);
  const limit = Number(cap);
  if (!Number.isFinite(used) || !Number.isFinite(limit)) return cap;
  return Math.max(0, limit - used);
}

export function meterFromRemaining(remain, cap = DAILY_CAP) {
  const left = Number(remain);
  const limit = Number(cap);
  if (!Number.isFinite(left) || !Number.isFinite(limit) || limit <= 0) return 0;
  return Math.min(1, Math.max(0, left / limit));
}

export function uniqueIds(ids) {
  const out = [];
  const seen = new Set();
  for (const raw of ids || []) {
    const id = String(raw || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function usedOnDate(ledger, accountId, dateKey) {
  const events = ledger?.[accountId]?.[dateKey]?.events;
  return Array.isArray(events) ? events.length : 0;
}

function toMillis(at) {
  if (typeof at === "number") return at;
  if (at instanceof Date) return at.getTime();
  if (typeof at === "string") return Date.parse(at);
  return Date.now();
}

function eventIds(event) {
  if (!event) return [];
  if (Array.isArray(event.ids) && event.ids.length) return uniqueIds(event.ids);
  return uniqueIds([event.id]);
}

function pruneAccount(account, todayKey) {
  const keepAfter = shiftDateKey(todayKey, 1 - RETAIN_DAYS);
  const next = {};
  for (const [key, value] of Object.entries(account || {})) {
    if (key >= keepAfter) next[key] = value;
  }
  return next;
}

export function shiftDateKey(dateKey, days) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ""));
  if (!match) return dateKey;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(utc));
}

export function recordGeneration(ledger, { accountId, ids, at } = {}) {
  const dateKey = shanghaiDateKey(at);
  const idList = uniqueIds(ids);
  if (!accountId || !dateKey || idList.length === 0) {
    return { ledger: ledger || {}, recorded: false, reason: "missing", dateKey, used: 0, remain: DAILY_CAP };
  }
  const current = ledger && typeof ledger === "object" ? ledger : {};
  const account = current[accountId] && typeof current[accountId] === "object" ? current[accountId] : {};
  const day = account[dateKey] && Array.isArray(account[dateKey].events) ? account[dateKey] : { events: [] };
  const existing = new Set(day.events.flatMap(eventIds));
  if (idList.some((id) => existing.has(id))) {
    const used = day.events.length;
    return { ledger: current, recorded: false, reason: "duplicate", dateKey, used, remain: remainingUses(used) };
  }
  const events = [
    ...day.events,
    {
      id: idList[0],
      ids: idList,
      at: new Date(toMillis(at)).toISOString(),
    },
  ];
  const nextAccount = pruneAccount({ ...account, [dateKey]: { events } }, dateKey);
  const next = { ...current, [accountId]: nextAccount };
  const used = events.length;
  return { ledger: next, recorded: true, reason: "recorded", dateKey, used, remain: remainingUses(used) };
}

export function removeAccountLedger(ledger, accountId) {
  if (!ledger || !accountId || !(accountId in ledger)) return ledger || {};
  const next = { ...ledger };
  delete next[accountId];
  return next;
}

export function presentLedger(ledger, accountId, at = Date.now(), cap = DAILY_CAP) {
  const dateKey = shanghaiDateKey(at);
  const used = usedOnDate(ledger, accountId, dateKey);
  const remain = remainingUses(used, cap);
  const meter = meterFromRemaining(remain, cap);
  const tone = remain <= 0 ? "bad" : remain <= 1 ? "low" : "ok";
  return {
    status: "ok",
    tone,
    headline: `剩余 ${formatNumber(remain)} 次`,
    subline: "",
    meter,
    remainValue: remain,
    remainUnit: "次",
    usedToday: used,
    cap,
    dateKey,
  };
}
