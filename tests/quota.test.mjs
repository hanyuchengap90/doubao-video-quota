import assert from "node:assert/strict";
import test from "node:test";
import { interpretQuota, parseAmount } from "../src/quota.js";

const authBody = {
  code: 710012001,
  msg: "登录已过期，请重新登录",
  message: "login invalid",
};

test("strips thousands separators before arithmetic", () => {
  assert.equal(parseAmount("1,000"), 1000);
  assert.equal(parseAmount("1，000"), 1000);
});

test("video remain_count is shown as a count and never invents a total", () => {
  const view = interpretQuota({
    videoInfo: {
      code: 0,
      data: { remain_count: 4, has_generating_task: true, is_beta_user: false },
    },
    summary: { code: 0, data: {} },
    overview: { code: 0, data: {} },
  });
  assert.equal(view.status, "ok");
  assert.equal(view.headline, "剩余 4 次");
  assert.match(view.subline, /没有返回总次数/);
  assert.equal(view.meter, null);
  assert.deepEqual(view.badges, ["有视频正在生成"]);
  assert.equal(view.remainValue, 4);
  assert.equal(view.additive, true);
});

test("credit windows beat remain_count as the headline", () => {
  const view = interpretQuota({
    videoInfo: { code: 0, data: { remain_count: 10, is_beta_user: true } },
    summary: {
      code: 0,
      data: {
        groups: [
          { window_name: "活动赠送额度", window_limits: [{ total_amount: "2,000", used_amount: "1,800" }] },
        ],
      },
    },
  });
  assert.equal(view.headline, "剩余 200 积分");
  assert.equal(view.remainValue, 200);
  assert.equal(view.remainUnit, "积分");
  assert.ok(Math.abs(view.meter - 200 / 2000) < 1e-9);
});

test("summaryAll windows are used when the video product line is empty", () => {
  const view = interpretQuota({
    videoInfo: { code: 0, data: { remain_count: 10 } },
    summary: { code: 0, data: {} },
    summaryAll: {
      code: 0,
      data: { window_name: "月度额度", window_limits: [{ total_amount: "150", used_amount: "90" }] },
    },
  });
  assert.equal(view.headline, "剩余 60 积分");
  assert.equal(view.remainValue, 60);
});

test("remain and total become a meter", () => {
  const view = interpretQuota({
    videoInfo: { code: 0, data: { remain_count: 4, total_count: 6, is_beta_user: true } },
    summary: { code: 0, data: {} },
  });
  assert.equal(view.headline, "剩余 4 次");
  assert.equal(view.subline, "共 6 次");
  assert.ok(Math.abs(view.meter - 4 / 6) < 1e-9);
  assert.deepEqual(view.badges, ["内测资格"]);
});

test("percent windows use the tighter window and say they are ratios", () => {
  const view = interpretQuota({
    summary: {
      code: 0,
      data: {
        window_limit_section: {
          usage_exhausted: false,
          window_limit_groups: [
            {
              feature_group: "general",
              window_limits: [
                { window_type: 1, used_percent: 0 },
                { window_type: 2, used_percent: 2, end_time: 1790791953877 },
              ],
            },
          ],
        },
      },
    },
    videoInfo: { code: 0, data: {} },
    overview: {
      code: 0,
      data: { current_subscription: { display: { short_name: "标准套餐" } } },
    },
  });
  assert.equal(view.headline, "已用 2%");
  assert.match(view.subline, /98%/);
  assert.match(view.subline, /用量比例/);
  assert.equal(view.plan, "标准套餐");
  assert.equal(view.windows.length, 2);
  assert.equal(view.windows[1].label, "当前周期");
  assert.match(view.windows[1].extra, /周期结束于/);
  assert.match(view.windows[1].extra, /北京时间/);
  assert.equal(view.additive, false);
  assert.equal(view.tone, "ok");
});

test("named amount windows are summed and commas are removed", () => {
  const view = interpretQuota({
    summary: {
      code: 0,
      data: {
        groups: [
          { window_name: "活动赠送额度", window_limits: [{ total_amount: "1,000", used_amount: "200" }] },
          { window_name: "月度额度", window_limits: [{ total_amount: "2,000", used_amount: "500" }] },
        ],
      },
    },
    videoInfo: { code: 0, data: {} },
  });
  assert.equal(view.headline, "剩余 2,300 积分");
  assert.match(view.subline, /2 个窗口合计/);
  assert.match(view.subline, /共 3,000/);
  assert.equal(view.remainValue, 2300);
  assert.equal(view.windows[0].value.includes("800"), true);
});

test("points in the window name keep the point unit", () => {
  const view = interpretQuota({
    summary: {
      code: 0,
      data: { window_name: "视频积分", window_limits: [{ total_amount: "1000", used_amount: "150" }] },
    },
    videoInfo: { code: 0, data: {} },
  });
  assert.equal(view.headline, "剩余 850 积分");
  assert.equal(view.remainUnit, "积分");
});

test("a total window and a rolling window are not added together", () => {
  const view = interpretQuota({
    summary: {
      code: 0,
      data: {
        window_limits: [
          { window_type: 1, total_amount: 100, used_amount: 10 },
          { window_type: 2, total_amount: 100, used_amount: 40 },
        ],
      },
    },
    videoInfo: { code: 0, data: {} },
  });
  assert.equal(view.headline, "剩余 60");
  assert.match(view.subline, /当前周期/);
  assert.equal(view.windows.length, 2);
});

test("login failure is not rendered as zero quota", () => {
  const view = interpretQuota({ summary: authBody, videoInfo: authBody, overview: authBody });
  assert.equal(view.status, "auth");
  assert.equal(view.headline, "登录已过期");
  assert.equal(view.remainValue, null);
  assert.doesNotMatch(view.headline, /\d/);
});

test("an empty success payload stays unrecognized", () => {
  const view = interpretQuota({
    summary: { code: 0, data: {} },
    videoInfo: { code: 0, data: { has_generating_task: false } },
  });
  assert.equal(view.status, "unrecognized");
  assert.equal(view.remainValue, null);
  assert.equal(view.meter, null);
  assert.doesNotMatch(view.headline, /剩余/);
});

test("usage_exhausted without numbers is an empty quota, not 100%", () => {
  const view = interpretQuota({
    summary: { code: 0, data: { window_limit_section: { usage_exhausted: true, window_limit_groups: [] } } },
    videoInfo: { code: 0, data: {} },
  });
  assert.equal(view.headline, "额度已用尽");
  assert.equal(view.tone, "bad");
  assert.equal(view.remainValue, null);
});

test("one live endpoint still shows when the other rejects the session", () => {
  const view = interpretQuota({
    videoInfo: { code: 0, data: { remain_count: 3, reset_time: 1790791953877 } },
    summary: authBody,
  });
  assert.equal(view.status, "ok");
  assert.equal(view.headline, "剩余 3 次");
  assert.match(view.subline, /重置于/);
  assert.ok(view.footnotes.some((line) => line.includes("拒绝")));
});

test("unrecognized numeric fields are listed for a future parser fix", () => {
  const view = interpretQuota({
    videoInfo: { code: 0, data: { video_left_count: 7 } },
    summary: { code: 0, data: {} },
  });
  assert.equal(view.status, "unrecognized");
  assert.ok(view.fields.some((field) => field.path.includes("video_left_count") && field.value === "7"));
});

test("low remaining count is marked low", () => {
  const view = interpretQuota({
    videoInfo: { code: 0, data: { remain_count: 1, total_count: 10 } },
    summary: { code: 0, data: {} },
  });
  assert.equal(view.tone, "low");
});

test("network failures do not look like a zero balance", () => {
  const view = interpretQuota({
    summary: { __networkError: true, message: "没有连上豆包" },
    videoInfo: { __networkError: true, message: "没有连上豆包" },
  });
  assert.equal(view.status, "error");
  assert.equal(view.remainValue, null);
});
