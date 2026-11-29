import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("manifest is a loadable MV3 extension", () => {
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, "1.0.3");
  assert.equal(manifest.background.type, "module");
  assert.equal(manifest.action.default_popup, "src/popup.html");
  for (const file of [
    manifest.action.default_popup,
    manifest.background.service_worker,
    "src/quota.js",
    "src/ledger.js",
    "src/detect.js",
    "src/content-hook.js",
    "src/content.js",
    "src/popup.css",
    "icons/icon16.png",
    "icons/icon128.png",
    "README.md",
  ]) {
    readFileSync(new URL(file, root));
  }
  assert.ok(manifest.host_permissions.some((pattern) => pattern.includes("doubao.com")));
  assert.equal(manifest.permissions.includes("declarativeNetRequestWithHostAccess"), true);
  assert.equal(manifest.permissions.includes("webRequest"), true);
  assert.ok(manifest.content_scripts?.length >= 2);
});
