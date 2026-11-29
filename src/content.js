/**
 * 隔离世界：把主世界挂钩到的生成事件转给后台。
 * 后台再用当前标签页的登录 Cookie 归属到已导入账号。
 */

const SOURCE = "doubao-video-quota";

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  if (event.origin !== location.origin) return;
  const data = event.data;
  if (!data || data.source !== SOURCE || data.type !== "videoGeneration") return;
  const payload = data.payload;
  if (!payload || !Array.isArray(payload.ids) || payload.ids.length === 0) return;
  try {
    chrome.runtime.sendMessage({
      type: "videoGeneration",
      ids: payload.ids.slice(0, 8).map((id) => String(id).slice(0, 200)),
      reason: String(payload.reason || "").slice(0, 40),
      url: String(payload.url || "").slice(0, 300),
      at: Number(payload.at) || Date.now(),
    });
  } catch {
    /* 扩展被禁用或正在重载时忽略。 */
  }
});
