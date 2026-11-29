import assert from "node:assert/strict";
import test from "node:test";
import { buildCookieHeader, hasSession, parseCookieText } from "../src/cookies.js";
import { parseProfile } from "../src/profile.js";

test("parses a cookie header and duplicates sessionid_ss", () => {
  const cookies = parseCookieText("sessionid=abc; ttwid=def");
  assert.equal(hasSession(cookies), true);
  assert.equal(cookies.find((cookie) => cookie.name === "ttwid").domain, ".doubao.com");
  const header = buildCookieHeader(cookies);
  assert.match(header, /sessionid=abc/);
  assert.match(header, /sessionid_ss=abc/);
  assert.match(header, /ttwid=def/);
});

test("drops passwords and newline injection", () => {
  const cookies = parseCookieText("sessionid=abc; password=hunter2");
  assert.equal(cookies.some((cookie) => cookie.name === "password"), false);
  assert.equal(hasSession(cookies), true);
  const injected = parseCookieText(JSON.stringify([{ name: "sessionid", value: "a\nb" }]));
  assert.equal(injected.length, 0);
  assert.equal(buildCookieHeader([{ name: "sessionid", value: "a\r\nb" }]), "");
});

test("parses a cookie-editor json array and keeps msToken on bytedance", () => {
  const cookies = parseCookieText(
    JSON.stringify([
      { name: "sessionid", value: "abc", domain: "www.doubao.com" },
      { name: "msToken", value: "tok", domain: "www.doubao.com" },
    ]),
  );
  assert.equal(cookies.find((cookie) => cookie.name === "msToken").domain, ".bytedance.com");
});

test("profile keeps the string user id and drops the phone", () => {
  const raw = '{"data":{"user_id":9007199254740993,"user_id_str":"9007199254740993","screen_name":"小豆","mobile":"13800000000","email":"a@b.c","avatar_url":"https://img.example/a.png"},"message":"success"}';
  const profile = parseProfile(JSON.parse(raw), raw);
  assert.equal(profile.ok, true);
  assert.equal(profile.userId, "9007199254740993");
  assert.equal(profile.screenName, "小豆");
  assert.equal(JSON.stringify(profile).includes("13800000000"), false);
  assert.equal(JSON.stringify(profile).includes("a@b.c"), false);
});

test("passport expiry is an auth failure", () => {
  const profile = parseProfile({
    data: { description: "会话过期，请重新登录", error_code: 13, user_id: 0 },
    message: "error",
  });
  assert.equal(profile.ok, false);
  assert.equal(profile.auth, true);
});

test("sid_tt or sessionid_ss without sessionid still counts as a session", () => {
  assert.equal(hasSession(parseCookieText("sid_tt=abc; ttwid=def")), true);
  assert.equal(hasSession(parseCookieText("sessionid_ss=abc")), true);
  assert.equal(hasSession(parseCookieText("ttwid=def; passport_csrf_token=ghi")), false);
});
