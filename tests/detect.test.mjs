import assert from "node:assert/strict";
import test from "node:test";
import { analyzeGeneration, extractEventIds, isCompletionUrl, isIgnoredUrl } from "../src/detect.js";

const completion = "https://www.doubao.com/samantha/chat/completion?aid=497858";
const unified = "https://www.doubao.com/chat/completion?aid=497858";

test("completion urls are recognized and quota or poll urls are ignored", () => {
  assert.equal(isCompletionUrl(completion), true);
  assert.equal(isCompletionUrl(unified), true);
  assert.equal(isCompletionUrl("/chat/completion"), true);
  assert.equal(isIgnoredUrl("https://www.doubao.com/samantha/video/query_video_gen_info"), true);
  assert.equal(isIgnoredUrl("https://www.doubao.com/alice/commerce/sale/subscription/quota/summary/"), true);
  assert.equal(isIgnoredUrl("https://www.doubao.com/alice/conversation/latest_messagelist"), true);
  assert.equal(isIgnoredUrl("https://www.doubao.com/samantha/im/conversation/list"), true);
  assert.equal(analyzeGeneration({
    url: "https://www.doubao.com/samantha/video/query_video_gen_info",
    method: "POST",
    requestText: "{}",
    status: 200,
    responseText: '{"code":0,"data":{"remain_count":10}}',
  }).count, false);
});

test("samantha video launch_stage 2 is counted on a successful response", () => {
  const requestText = JSON.stringify({
    messages: [
      {
        local_message_id: "local-1",
        content_type: 2020,
        skill: { skill_type: 17 },
        content: { text: "生成视频", "video-model": "seedance_v2.0_mini", "video-duration": 10, "video-ratio": "16:9" },
      },
    ],
    completion_option: { launch_stage: 2, memory_type: 0 },
  });
  const result = analyzeGeneration({
    url: completion,
    method: "POST",
    requestText,
    status: 200,
    responseText: '{"code":0}',
  });
  assert.equal(result.count, true);
  assert.equal(result.reason, "samantha_launch");
  assert.ok(result.ids.includes("msg:local-1"));
});

test("samantha launch_stage 0 or 1 is not a real generation", () => {
  for (const launch_stage of [0, 1]) {
    const result = analyzeGeneration({
      url: completion,
      method: "POST",
      requestText: JSON.stringify({
        messages: [{ local_message_id: "local-q", content_type: 2020, skill: { skill_type: 17 } }],
        completion_option: { launch_stage },
      }),
      status: 200,
      responseText: '{"code":0}',
    });
    assert.equal(result.count, false);
  }
});

test("a video parameter confirmation card is not counted", () => {
  const result = analyzeGeneration({
    url: unified,
    method: "POST",
    requestText: JSON.stringify({
      messages: [{ local_message_id: "local-2", content_block: [] }],
      chat_ability: { ability_type: 17, ability_param: '{"ratio":"16:9","model":"seedance_v2.0_mini","duration":10}' },
      option: { unique_key: "uk-2", need_create_conversation: true },
    }),
    status: 200,
    responseText: 'event: STREAM_CHUNK\ndata: {"hint":"视频生成参数确认","code":0}\n\n',
  });
  assert.equal(result.count, false);
  assert.equal(result.reason, "confirm_card");
});

test("a confirmation reply that actually starts generation is counted", () => {
  const result = analyzeGeneration({
    url: unified,
    method: "POST",
    requestText: JSON.stringify({
      client_meta: { conversation_id: "conv-9" },
      messages: [{ local_message_id: "local-3", content_block: [{ content: { text_block: { text: "确认" } } }] }],
      option: { unique_key: "uk-3", need_create_conversation: false },
    }),
    status: 200,
    responseText: 'event: STREAM_CHUNK\ndata: {"block_type":10040,"text":"视频生成已提交"}\n\n',
  });
  assert.equal(result.count, true);
  assert.equal(result.reason, "submitted");
  assert.ok(result.ids.includes("msg:local-3"));
  assert.ok(result.ids.includes("key:uk-3"));
});

test("login failures and business errors are not counted", () => {
  const requestText = JSON.stringify({
    messages: [{ local_message_id: "local-x", content_type: 2020, skill: { skill_type: 17 } }],
    completion_option: { launch_stage: 2 },
  });
  assert.equal(analyzeGeneration({
    url: completion,
    method: "POST",
    requestText,
    status: 200,
    responseText: '{"code":710012001,"msg":"登录已过期，请重新登录","message":"login invalid"}',
  }).count, false);
  assert.equal(analyzeGeneration({
    url: completion,
    method: "POST",
    requestText,
    status: 401,
    responseText: '{"code":0}',
  }).count, false);
  assert.equal(analyzeGeneration({
    url: unified,
    method: "POST",
    requestText: JSON.stringify({ chat_ability: { ability_type: 17 }, messages: [{ local_message_id: "z" }] }),
    status: 200,
    responseText: "event: STREAM_ERROR\ndata: {\"error_code\":710022002}\n\n",
  }).count, false);
});

test("plain chat and image ability are not counted", () => {
  assert.equal(analyzeGeneration({
    url: unified,
    method: "POST",
    requestText: JSON.stringify({
      messages: [{ local_message_id: "chat-1", content_block: [{ content: { text_block: { text: "你好" } } }] }],
    }),
    status: 200,
    responseText: 'event: SSE_ACK\ndata: {"code":0}\n\n',
  }).count, false);
  assert.equal(analyzeGeneration({
    url: unified,
    method: "POST",
    requestText: JSON.stringify({
      chat_ability: { ability_type: 3 },
      messages: [{ local_message_id: "img-1" }],
    }),
    status: 200,
    responseText: 'event: SSE_ACK\ndata: {"code":0}\n\n你好，图片已生成',
  }).count, false);
});

test("event ids prefer a task id and keep the local message id", () => {
  const ids = extractEventIds(
    JSON.stringify({ messages: [{ local_message_id: "local-9" }], option: { unique_key: "uk-9" } }),
    JSON.stringify({ async_task: { id: "task-99" } }),
  );
  assert.deepEqual(ids, ["task:task-99", "msg:local-9", "key:uk-9"]);
});
