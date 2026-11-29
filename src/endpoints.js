/**
 * 豆包网页版读取接口。
 *
 * 2026-11-28 在未登录状态下实测：下面四个地址都会响应，
 * 不会 404。未带会话时业务码是 710012001（登录已过期），
 * 或 passport 的 error_code 13。本环境没有可用登录态，
 * 所以登录后的响应体没有在这里抓到。
 *
 * 字段来源见 src/quota.js 顶部注释。这里不发起视频生成。
 */

export const ORIGIN = "https://www.doubao.com";
export const AID = "497858";

export const PATHS = {
  videoInfo: "/samantha/video/query_video_gen_info",
  quotaSummary: "/alice/commerce/sale/subscription/quota/summary/",
  overview: "/alice/commerce/sale/subscription/overview/",
  profile: "/passport/account/info/v2/",
};

const READ_PATH =
  "^https://www\\.doubao\\.com/(samantha/video/query_video_gen_info|alice/commerce/sale/subscription/quota/summary/|alice/commerce/sale/subscription/overview/|passport/account/info/v2/)";

export const READ_URL_REGEX = READ_PATH;

export function buildApiUrl(path, cookies = {}) {
  const url = new URL(path, ORIGIN);
  const params = {
    aid: AID,
    real_aid: AID,
    device_platform: "web",
    language: "zh",
    pkg_type: "release_version",
    version_code: "20800",
    samantha_web: "1",
    "use-olympus-account": "1",
  };
  if (cookies.s_v_web_id) params.fp = cookies.s_v_web_id;
  if (cookies.device_id) {
    params.device_id = cookies.device_id;
    params.tea_uuid = cookies.device_id;
  }
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

export function buildHeaders(cookies = {}, { json = true } = {}) {
  const headers = {
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "agw-js-conv": "str, str",
  };
  if (json) headers["Content-Type"] = "application/json";
  const csrf = cookies.passport_csrf_token || cookies.passport_csrf_token_default;
  if (csrf) headers["x-tt-passport-csrf-token"] = csrf;
  return headers;
}

export const VIDEO_QUOTA_BODY = { product_lines: ["video"] };
