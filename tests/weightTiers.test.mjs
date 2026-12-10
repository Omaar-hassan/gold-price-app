// Making charge by weight tier (bars, coins). Made-up sample data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPlan,
  cleanTiers,
  karatPrices,
  makingCharge,
  normalizeSettings,
  tierFor,
} from "../app/lib/pricing.js";

const LIVE = { usdPerOunce: 3110.34768, usdRate: 1, silverUsdPerOunce: 31.1 };
// 24K = 100 per gram with this live price.

const TIERS = [
  { from: 100, rate: 10 },
  { from: 0, rate: 20 },
  { from: 10, rate: 15 },
];

const settingsWith = (group = {}) =>
  normalizeSettings({
    currency: "USD",
    rounding: "0.01",
    makingDefault: {
      rates: { 24: 50, 21: 40 },
      discount: { type: "pct", value: 0 },
    },
    makingGroups: [
      {
        id: "bars",
        name: "Bars",
        tag: "making:bars",
        rates: {},
        discount: { type: "pct", value: "" },
        tiered: true,
        tiers: TIERS,
        ...group,
      },
    ],
  });

const bar = (grams, tags = ["making:bars"], meta = []) => ({
  id: `gid://shopify/Product/${grams}`,
  title: `Gold bar 24k ${grams}g`,
  productType: "",
  tags,
  metafields: meta,
  variants: [
    {
      id: `gid://shopify/ProductVariant/${grams}`,
      title: "",
      sku: "",
      price: "1",
      weightGrams: grams,
    },
  ],
});

test("cleanTiers sorts, drops blanks and repeats", () => {
  assert.deepEqual(
    cleanTiers([
      ...TIERS,
      { from: "", rate: 5 },
      { from: 10, rate: 99 },
      { from: "-3", rate: 1 },
    ]),
    [
      { from: 0, rate: 20 },
      { from: 10, rate: 15 },
      { from: 100, rate: 10 },
    ],
  );
  assert.deepEqual(cleanTiers(null), []);
});

test("tierFor uses 'from X grams and up'", () => {
  const t = cleanTiers(TIERS);
  assert.equal(tierFor(t, 1).rate, 20);
  assert.equal(tierFor(t, 7.5).rate, 20);
  assert.equal(tierFor(t, 10).rate, 15);
  assert.equal(tierFor(t, 99.99).rate, 15);
  assert.equal(tierFor(t, 250).rate, 10);
  // lighter than the first tier -> first (dearest) tier
  assert.equal(
    tierFor(
      cleanTiers([
        { from: 5, rate: 30 },
        { from: 50, rate: 12 },
      ]),
      2,
    ).rate,
    30,
  );
  assert.equal(tierFor([], 5), null);
});

test("normalizeSettings keeps tiers and the switch", () => {
  const s = settingsWith();
  assert.equal(s.makingGroups[0].tiered, true);
  assert.equal(s.makingGroups[0].tiers.length, 3);
  const off = settingsWith({ tiered: false });
  assert.equal(off.makingGroups[0].tiered, undefined);
  assert.equal(off.makingGroups[0].tiers.length, 3, "kept for later");
  const empty = settingsWith({ tiers: [] });
  assert.equal(
    empty.makingGroups[0].tiered,
    undefined,
    "no tiers = not tiered",
  );
});

test("making charge follows the tier, for every karat in the group", () => {
  const s = settingsWith();
  const g = s.makingGroups[0];
  assert.equal(makingCharge(s, "24", g, null, 7.5).perGram, 20);
  assert.equal(makingCharge(s, "21", g, null, 50).perGram, 15);
  assert.equal(makingCharge(s, "24", g, null, 1000).perGram, 10);
  assert.equal(makingCharge(s, "24", g, null, 1000).tier.from, 100);
});

test("group discount applies to the tier charge; product metafield still wins", () => {
  const s = settingsWith({ discount: { type: "pct", value: 10 } });
  const g = s.makingGroups[0];
  const mc = makingCharge(s, "24", g, null, 250);
  assert.equal(mc.rate, 10);
  assert.equal(mc.perGram, 9);
  const own = makingCharge(s, "24", g, 3, 250);
  assert.equal(own.perGram, 3);
  assert.equal(own.tier, null);
});

test("buildPlan prices bars by tier and leaves other products alone", () => {
  const s = settingsWith();
  const prices = karatPrices(LIVE, s);
  assert.ok(Math.abs(prices.byKarat["24"].price - 100) < 1e-9);
  const plan = buildPlan(
    [
      bar(5),
      bar(10),
      bar(250),
      bar(20, []),
      bar(
        20,
        ["making:bars"],
        [{ namespace: "custom", key: "making_charge", value: "1" }],
      ),
    ],
    s,
    prices,
  );
  assert.equal(plan.skipped.length, 0);
  const byW = plan.rows.map((r) => [r.weight, r.newPrice]);
  assert.deepEqual(byW, [
    [5, 5 * 100 + 5 * 20],
    [10, 10 * 100 + 10 * 15],
    [250, 250 * 100 + 250 * 10],
    [20, 20 * 100 + 20 * 50], // untagged -> Default
    [20, 20 * 100 + 20 * 1], // product override
  ]);
  assert.equal(plan.rows[2].makingTier.from, 100);
  assert.equal(plan.rows[3].makingTier, null);
});

test("a group without the switch keeps its old per-karat rates", () => {
  const s = settingsWith({ tiered: false, rates: { 24: 33 } });
  const plan = buildPlan([bar(250)], s, karatPrices(LIVE, s));
  assert.equal(plan.rows[0].newPrice, 250 * 100 + 250 * 33);
});
