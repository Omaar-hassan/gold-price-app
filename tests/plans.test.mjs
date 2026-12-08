import test from "node:test";
import assert from "node:assert/strict";
import {
  planFromSubscription,
  planInfo,
  planSettings,
  variantLimitProblem,
} from "../app/lib/plans.js";

test("plan comes from the subscription's plan handles", () => {
  assert.equal(planFromSubscription(null), "free");
  assert.equal(planFromSubscription({ items: [{ handle: "free" }] }), "free");
  assert.equal(
    planFromSubscription({ items: [{ handle: "starter-monthly" }] }),
    "starter",
  );
  assert.equal(planFromSubscription({ items: [{ handle: "pro" }] }), "pro");
  assert.equal(
    planFromSubscription({ items: [{ handle: "test-plan" }] }),
    "pro",
  );
  assert.equal(planFromSubscription({ items: [] }), "pro");
});

test("each plan's features", () => {
  const free = planInfo("free");
  const starter = planInfo("starter");
  const pro = planInfo("pro");
  assert.equal(free.variantLimit, 25);
  assert.equal(starter.variantLimit, 2000);
  assert.equal(pro.variantLimit, null);
  assert.deepEqual(
    [free.canChooseSource, starter.canChooseSource, pro.canChooseSource],
    [false, true, true],
  );
  assert.deepEqual(
    [free.canAuto, starter.canAuto, pro.canAuto],
    [false, false, true],
  );
  assert.deepEqual(
    [free.canConnect, starter.canConnect, pro.canConnect],
    [false, false, true],
  );
  assert.equal(planInfo("nonsense").key, "pro");
});

test("variant limit", () => {
  assert.equal(variantLimitProblem(planInfo("free"), 25), null);
  assert.match(variantLimitProblem(planInfo("free"), 26), /up to 25 variants/);
  assert.equal(variantLimitProblem(planInfo("starter"), 2000), null);
  assert.match(variantLimitProblem(planInfo("starter"), 2001), /2,000/);
  assert.equal(variantLimitProblem(planInfo("pro"), 999999), null);
});

test("downgraded stores price with the built-in source and a ready-made formula", () => {
  const saved = { priceSource: "goldapi", activeFormulaId: "custom-abc", x: 1 };
  const free = planSettings(saved, planInfo("free"));
  assert.equal(free.priceSource, "default");
  assert.equal(free.activeFormulaId, "classic");
  assert.equal(free.x, 1);
  assert.equal(saved.priceSource, "goldapi");
  assert.equal(planSettings(saved, planInfo("starter")), saved);
  const tpl = { priceSource: "default", activeFormulaId: "wastage" };
  assert.equal(planSettings(tpl, planInfo("free")), tpl);
});
