import assert from "node:assert/strict";
import test from "node:test";
import {
  DAILY_CAP,
  meterFromRemaining,
  presentLedger,
  recordGeneration,
  remainingUses,
  shanghaiDateKey,
  usedOnDate,
} from "../src/ledger.js";

test("Shanghai day key flips at Beijing midnight", () => {
  // 2026-11-28 23:59:59 北京时间
  assert.equal(shanghaiDateKey("2026-11-28T15:59:59.000Z"), "2026-11-28");
  // 2026-11-29 00:00:00 北京时间
  assert.equal(shanghaiDateKey("2026-11-28T16:00:00.000Z"), "2026-11-29");
  assert.equal(shanghaiDateKey("2026-11-28T16:00:00+08:00"), "2026-11-28");
});

test("remaining is cap minus used and floors at zero", () => {
  assert.equal(remainingUses(0), 3);
  assert.equal(remainingUses(1), 2);
  assert.equal(remainingUses(3), 0);
  assert.equal(remainingUses(4), 0);
  assert.equal(remainingUses(0, 3), DAILY_CAP);
});

test("energy-bar meter is remain/3 for 0/3, 2/3 and 3/3", () => {
  assert.equal(meterFromRemaining(0, 3), 0);
  assert.ok(Math.abs(meterFromRemaining(2, 3) - 2 / 3) < 1e-12);
  assert.equal(meterFromRemaining(3, 3), 1);
  assert.equal(meterFromRemaining(-1, 3), 0);
  assert.equal(meterFromRemaining(4, 3), 1);
});

test("a fourth use stays at remaining 0 but is still recorded", () => {
  let ledger = {};
  const at = "2026-11-29T04:00:00+08:00";
  for (let i = 1; i <= 4; i += 1) {
    const result = recordGeneration(ledger, { accountId: "a1", ids: [`msg:${i}`], at });
    ledger = result.ledger;
    assert.equal(result.recorded, true);
    assert.equal(result.used, i);
    assert.equal(result.remain, remainingUses(i));
  }
  const view = presentLedger(ledger, "a1", at);
  assert.equal(view.remainValue, 0);
  assert.equal(view.usedToday, 4);
  assert.equal(view.headline, "剩余 0 次");
  assert.equal(view.meter, 0);
  assert.equal(view.tone, "bad");
  assert.equal(view.cap, 3);
});

test("the same generation id is not counted twice", () => {
  const at = "2026-11-29T10:00:00+08:00";
  const first = recordGeneration({}, { accountId: "a1", ids: ["msg:abc", "task:1"], at });
  const second = recordGeneration(first.ledger, { accountId: "a1", ids: ["task:1"], at });
  const third = recordGeneration(first.ledger, { accountId: "a1", ids: ["msg:abc"], at });
  assert.equal(first.recorded, true);
  assert.equal(second.recorded, false);
  assert.equal(second.reason, "duplicate");
  assert.equal(third.recorded, false);
  assert.equal(usedOnDate(second.ledger, "a1", first.dateKey), 1);
  assert.equal(presentLedger(second.ledger, "a1", at).remainValue, 2);
  assert.ok(Math.abs(presentLedger(second.ledger, "a1", at).meter - 2 / 3) < 1e-12);
});

test("uses from yesterday do not count after Shanghai midnight", () => {
  const before = recordGeneration(
    {},
    { accountId: "a1", ids: ["msg:late"], at: "2026-11-28T15:59:59.000Z" },
  );
  assert.equal(before.dateKey, "2026-11-28");
  assert.equal(presentLedger(before.ledger, "a1", "2026-11-28T15:59:59.000Z").remainValue, 2);

  const afterMidnight = presentLedger(before.ledger, "a1", "2026-11-28T16:00:00.000Z");
  assert.equal(afterMidnight.dateKey, "2026-11-29");
  assert.equal(afterMidnight.remainValue, 3);
  assert.equal(afterMidnight.usedToday, 0);
  assert.equal(afterMidnight.meter, 1);
  assert.equal(afterMidnight.headline, "剩余 3 次");

  const next = recordGeneration(before.ledger, {
    accountId: "a1",
    ids: ["msg:late"],
    at: "2026-11-28T16:00:00.000Z",
  });
  assert.equal(next.recorded, true);
  assert.equal(next.used, 1);
  assert.equal(presentLedger(next.ledger, "a1", "2026-11-29T08:00:00+08:00").remainValue, 2);
});

test("presentLedger starts at 3/3 for an unknown account", () => {
  const view = presentLedger({}, "missing", "2026-11-29T12:00:00+08:00");
  assert.equal(view.remainValue, 3);
  assert.equal(view.meter, 1);
  assert.equal(view.tone, "ok");
});

test("one remaining use is marked low", () => {
  let ledger = {};
  const at = "2026-11-29T12:00:00+08:00";
  ledger = recordGeneration(ledger, { accountId: "a1", ids: ["m1"], at }).ledger;
  ledger = recordGeneration(ledger, { accountId: "a1", ids: ["m2"], at }).ledger;
  const view = presentLedger(ledger, "a1", at);
  assert.equal(view.remainValue, 1);
  assert.equal(view.tone, "low");
  assert.ok(Math.abs(view.meter - 1 / 3) < 1e-12);
});
