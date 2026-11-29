/**
 * 只取昵称、头像和用户 ID，用来给账号命名、去重。
 * 不保留手机号、邮箱、session_key。
 */

function authMessage(body) {
  return (
    body?.data?.description ||
    body?.error?.message ||
    body?.msg ||
    body?.message ||
    "登录已过期，请重新登录"
  );
}

export function parseProfile(body, rawText = "") {
  const idFromText = typeof rawText === "string" ? rawText.match(/"user_id_str"\s*:\s*"(\d+)"/) : null;
  const data = body?.data;
  const errorCode = data?.error_code;
  const message = String(body?.message || "");
  if (!data || message === "error" || errorCode === 13 || data.user_id === 0) {
    return {
      ok: false,
      auth: errorCode === 13 || data?.user_id === 0 || /登录|过期|login/i.test(authMessage(body)),
      message: authMessage(body),
    };
  }
  const userId = idFromText?.[1] || String(data.user_id_str || data.user_id || "");
  if (!userId || userId === "0") {
    return { ok: false, auth: true, message: authMessage(body) };
  }
  const screenName = String(data.screen_name || data.name || "").trim();
  const avatar = typeof data.avatar_url === "string" ? data.avatar_url : "";
  return {
    ok: true,
    userId,
    screenName,
    avatarUrl: avatar.startsWith("https://") ? avatar : "",
  };
}

export function defaultAccountName(profile) {
  if (profile.screenName) return profile.screenName.slice(0, 40);
  const tail = profile.userId.length > 4 ? profile.userId.slice(-4) : profile.userId;
  return `豆包账号 ···${tail}`;
}
